package expo.modules.sharedwebview

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.MutableContextWrapper
import android.content.pm.ApplicationInfo
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.drawable.BitmapDrawable
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.ScriptHandler
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.views.ExpoView
import org.json.JSONArray
import java.lang.ref.WeakReference

/**
 * 常驻的多个 WebView，按 id 区分（主页面 main、每个打开的应用 app:<name>、外部应用宿主 host:<name>）
 *
 * WebView 由 SharedWebViewRegistry 持有，不随任何 RN 组件销毁，只有 destroy(id) 才销毁；
 * 页面只放 SharedWebViewHost 占位，setActiveHost(id, hostId) 决定这个 WebView 当前挂在哪个占位上。
 * 目标占位未注册时停到 park 占位（根布局中、处于窗口内但被页面盖住），保证切路由、浮窗时仍能正常运行。
 * 没有 create 过的 id 第一次用到时按默认选项创建（带 eeui 桥和壳通道）。
 */
class DooTaskSharedWebViewModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("DooTaskSharedWebView")

    Events("onMessage", "onLoadStart", "onLoadEnd", "onUrlChange", "onOpenWindow", "onAttach", "onProcessTerminate")

    OnCreate {
      SharedWebViewRegistry.emit = { name, body -> sendEvent(name, body) }
      SharedWebViewMedia.appContext = WeakReference(appContext)
    }

    // 网页 <input type=file> 的选择结果
    OnActivityResult { _, payload ->
      SharedWebViewMedia.onActivityResult(payload)
    }

    // 对齐 react-native-webview：进后台把 Cookie 落盘，避免被系统杀进程后登录态丢失
    OnActivityEntersBackground {
      CookieManager.getInstance().flush()
    }

    AsyncFunction("create") { id: String, options: Map<String, Any?> ->
      @Suppress("UNCHECKED_CAST")
      SharedWebViewRegistry.create(requireContext(), id, SharedWebViewOptions(
        bridge = options["bridge"] as? Boolean ?: true,
        hostOrigins = (options["hostOrigins"] as? List<String>).orEmpty(),
      ))
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("destroy") { id: String ->
      SharedWebViewRegistry.destroy(id)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("load") { id: String, url: String ->
      SharedWebViewRegistry.instance(requireContext(), id).load(url)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("loadHtml") { id: String, html: String, baseUrl: String? ->
      SharedWebViewRegistry.instance(requireContext(), id).webView
        ?.loadDataWithBaseURL(baseUrl, html, "text/html", "utf-8", null)
      Unit
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("evaluate") { id: String, js: String ->
      SharedWebViewRegistry.existing(id)?.webView?.evaluateJavascript(js, null)
      Unit
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("setUserAgentSuffix") { id: String, suffix: String ->
      SharedWebViewRegistry.instance(requireContext(), id).setUserAgentSuffix(suffix)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("setDocumentStartScript") { id: String, js: String? ->
      SharedWebViewRegistry.instance(requireContext(), id).setDocumentStartScript(js)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("reload") { id: String ->
      SharedWebViewRegistry.existing(id)?.webView?.reload()
      Unit
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("goBack") { id: String ->
      SharedWebViewRegistry.existing(id)?.webView?.goBack()
      Unit
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("goForward") { id: String ->
      SharedWebViewRegistry.existing(id)?.webView?.goForward()
      Unit
    }.runOnQueue(Queues.MAIN)

    // 以下两项仅 Android：消费原生长按（禁止内容选择，含跨域 iframe）、长按振动，同 react-native-webview 补丁
    AsyncFunction("setLongClickSelectDisabled") { id: String, disabled: Boolean ->
      SharedWebViewRegistry.instance(requireContext(), id).longClickSelectDisabled = disabled
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("setHapticFeedbackEnabled") { id: String, enabled: Boolean ->
      SharedWebViewRegistry.instance(requireContext(), id).setHapticFeedbackEnabled(enabled)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("setActiveHost") { id: String, hostId: String ->
      SharedWebViewRegistry.instance(requireContext(), id).setActiveHost(hostId)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("getState") { id: String ->
      SharedWebViewRegistry.state(id)
    }.runOnQueue(Queues.MAIN)

    View(SharedWebViewHostView::class) {
      Prop("hostId") { view: SharedWebViewHostView, hostId: String ->
        view.updateHostId(hostId)
      }
      OnViewDestroys { view: SharedWebViewHostView ->
        view.release()
      }
    }
  }

  private fun requireContext(): Context =
    appContext.currentActivity ?: requireNotNull(appContext.reactContext) { "原生上下文尚未就绪" }
}

data class SharedWebViewOptions(
  /** eeui 桥和壳通道（内置网页用）；外部页面不给 */
  val bridge: Boolean = true,
  /** 外部应用通道 window.__dootaskHost 的 origin 范围，空表示不开 */
  val hostOrigins: List<String> = emptyList(),
)

/** 所有方法都在主线程调用 */
object SharedWebViewRegistry {
  const val PARK_HOST_ID = "__park__"

  var emit: ((String, Map<String, Any?>) -> Unit)? = null
  val mainHandler = Handler(Looper.getMainLooper())

  private val hosts = HashMap<String, WeakReference<SharedWebViewHostView>>()
  private val instances = HashMap<String, SharedWebViewInstance>()
  // Activity 重建时替换 baseContext，WebView 实例本身保留；所有 WebView 共用
  private var contextWrapper: MutableContextWrapper? = null

  private fun wrap(context: Context): MutableContextWrapper {
    val wrapper = contextWrapper ?: MutableContextWrapper(context).also { contextWrapper = it }
    if (wrapper.baseContext !== context) wrapper.baseContext = context
    return wrapper
  }

  fun create(context: Context, id: String, options: SharedWebViewOptions) {
    if (instances.containsKey(id)) {
      wrap(context)
      return
    }
    instances[id] = SharedWebViewInstance(id, options, wrap(context)).also { it.attachToActive() }
  }

  fun instance(context: Context, id: String): SharedWebViewInstance {
    create(context, id, SharedWebViewOptions())
    return instances.getValue(id)
  }

  fun existing(id: String): SharedWebViewInstance? = instances[id]

  fun destroy(id: String) {
    instances.remove(id)?.teardown()
  }

  fun register(view: SharedWebViewHostView, hostId: String) {
    hosts[hostId] = WeakReference(view)
    attachAll()
  }

  /** 占位注销（换 id 或销毁）；挂在它上面的 WebView 退回 park */
  fun unregister(view: SharedWebViewHostView, hostId: String) {
    val current = hosts[hostId]?.get()
    if (current == null || current === view) hosts.remove(hostId)
    view.webViews().forEach { detach(it) }
    attachAll()
  }

  fun host(hostId: String?): Pair<String, SharedWebViewHostView>? {
    hostId?.let { id -> hosts[id]?.get()?.let { return id to it } }
    return hosts[PARK_HOST_ID]?.get()?.let { PARK_HOST_ID to it }
  }

  private fun attachAll() {
    instances.values.forEach { it.attachToActive() }
  }

  /**
   * 从当前父视图取下 WebView。
   * 返回动画期间 react-native-screens 会对滑出页面的子视图逐层 startViewTransition 保持绘制，
   * 此时 removeView 只会把 WebView 转为"消失中"而不清 parent，再 addView 会抛 IllegalStateException，
   * 所以先 endViewTransition 结束保留；取下前把画面截图贴回原占位，滑出过程不空白。
   */
  fun detach(view: WebView) {
    val parent = view.parent as? ViewGroup ?: return
    (parent as? SharedWebViewHostView)?.takeIf { it.hostId != PARK_HOST_ID }?.showSnapshot(view)
    parent.endViewTransition(view)
    parent.removeView(view)
    // 仍挂在 parent 上说明处于消失动画中，再结束一次
    if (view.parent === parent) parent.endViewTransition(view)
  }

  fun state(id: String): Map<String, Any?> {
    val instance = instances[id]
    val parent = instance?.webView?.parent
    return mapOf(
      "created" to (instance != null),
      "activeHostId" to instance?.activeHostId,
      "attachedHostId" to hosts.entries.firstOrNull { parent != null && it.value.get() === parent }?.key,
      "hosts" to hosts.keys.toList(),
    )
  }
}

/** 一个 WebView 及其设置；所有方法都在主线程调用 */
class SharedWebViewInstance(
  private val id: String,
  private val options: SharedWebViewOptions,
  private val context: MutableContextWrapper,
) {
  var webView: WebView? = null
    private set
  var activeHostId: String? = null
    private set
  var longClickSelectDisabled = false
  private var hapticFeedbackEnabled = true
  private var userAgentSuffix: String? = null
  private var documentStartScript: String? = null
  private val scriptHandlers = ArrayList<ScriptHandler>()
  // 渲染进程丢失后重建 WebView 时恢复用
  private var lastUrl: String? = null

  init {
    webView = createWebView()
  }

  private fun emit(name: String, body: Map<String, Any?>) {
    SharedWebViewRegistry.emit?.invoke(name, body + ("id" to id))
  }

  @SuppressLint("SetJavaScriptEnabled")
  private fun createWebView() = WebView(context).apply {
    setBackgroundColor(Color.TRANSPARENT)
    overScrollMode = View.OVER_SCROLL_NEVER
    settings.javaScriptEnabled = true
    settings.domStorageEnabled = true
    settings.allowFileAccess = true
    // 以下三项对齐 react-native-webview 的固定默认：网页允许时可双指缩放（不显示缩放按钮）、禁止加载 content://
    settings.builtInZoomControls = true
    settings.displayZoomControls = false
    settings.allowContentAccess = false
    settings.mediaPlaybackRequiresUserGesture = false
    settings.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
    settings.setSupportMultipleWindows(true)
    settings.javaScriptCanOpenWindowsAutomatically = true
    settings.setGeolocationEnabled(true)
    // 原生页里聚焦的输入框随页面移除时，Android 把焦点顺延给 WebView；默认会聚焦网页第一个输入框并弹出键盘
    settings.setNeedInitialFocus(false)
    CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
    if (options.bridge) {
      // ReactNativeWebView 承载 eeui 桥（沿用 react-native-webview 的对象名），SharedWebView 承载壳通道
      addJavascriptInterface(JsBridge("bridge"), "ReactNativeWebView")
      addJavascriptInterface(JsBridge("shell"), "SharedWebView")
    }
    webViewClient = Client()
    webChromeClient = ChromeClient()
    setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
      SharedWebViewMedia.download(context, url, userAgent, contentDisposition, mimeType)
    }
    setOnLongClickListener { longClickSelectDisabled }
    isHapticFeedbackEnabled = hapticFeedbackEnabled
    val debuggable = (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
    WebView.setWebContentsDebuggingEnabled(debuggable)
    userAgentSuffix?.let { settings.userAgentString = "${WebSettings.getDefaultUserAgent(context)} $it" }
    addHostChannel(this)
    applyDocumentStartScript(this)
  }

  /**
   * 外部应用通道：WebMessageListener 只注入到登记范围内的 origin，回调带来源 origin 和是否主框架，原生再核对一次；
   * window.__dootaskHost 只在顶层页面定义。旧 WebView 不支持 WEB_MESSAGE_LISTENER 时不开通道
   */
  private fun addHostChannel(view: WebView) {
    if (options.hostOrigins.isEmpty() || !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
    val rules = options.hostOrigins.toSet()
    try {
      WebViewCompat.addWebMessageListener(view, HOST_CHANNEL, rules) { _, message, sourceOrigin, isMainFrame, _ ->
        val origin = sourceOrigin.toString()
        val data = message.data
        if (isMainFrame && origin in rules && data != null) {
          emit("onMessage", mapOf("data" to data, "channel" to "host", "origin" to origin))
        }
      }
    } catch (_: IllegalArgumentException) {
      // origin 写法不合规（含路径等）时不开通道
      return
    }
    if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return
    val shim = "(function(){if(window.top!==window||${JSONArray(rules)}.indexOf(location.origin)<0)return;" +
      "var h=window.$HOST_CHANNEL;window.__dootaskHost={channel:'app',postMessage:function(m){h.postMessage(String(m));}};})();"
    WebViewCompat.addDocumentStartJavaScript(view, shim, rules)
  }

  fun teardown() {
    val view = webView ?: return
    webView = null
    SharedWebViewRegistry.detach(view)
    view.stopLoading()
    view.destroy()
  }

  fun load(url: String) {
    lastUrl = url
    webView?.loadUrl(url)
  }

  /** UA 后缀（后端据此识别 App），拼接方式同 react-native-webview */
  fun setUserAgentSuffix(suffix: String) {
    userAgentSuffix = suffix
    webView?.let { it.settings.userAgentString = "${WebSettings.getDefaultUserAgent(it.context)} $suffix" }
  }

  fun setHapticFeedbackEnabled(enabled: Boolean) {
    hapticFeedbackEnabled = enabled
    webView?.isHapticFeedbackEnabled = enabled
  }

  /** 文档开始脚本（仅主框架）；不支持 DOCUMENT_START_SCRIPT 的旧 WebView 回退到 onPageStarted 注入 */
  fun setDocumentStartScript(js: String?) {
    if (documentStartScript == js) return
    documentStartScript = js
    webView?.let { applyDocumentStartScript(it) }
  }

  private fun applyDocumentStartScript(view: WebView) {
    if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return
    scriptHandlers.forEach { it.remove() }
    scriptHandlers.clear()
    val js = documentStartScript?.takeIf { it.isNotEmpty() } ?: return
    scriptHandlers += WebViewCompat.addDocumentStartJavaScript(
      view,
      "(function(){if(window.top!==window)return;\n$js\n})();",
      setOf("*"),
    )
  }

  fun setActiveHost(hostId: String) {
    activeHostId = hostId
    attachToActive()
  }

  fun attachToActive() {
    val view = webView ?: return
    val (hostId, host) = SharedWebViewRegistry.host(activeHostId) ?: return
    if (view.parent === host) return
    SharedWebViewRegistry.detach(view)
    host.clearSnapshot()
    host.addView(view, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    // RN 不会为原生子视图做布局，挂上后立即按占位尺寸布局，避免首帧 0 尺寸
    host.layoutWebViews()
    emit("onAttach", mapOf("hostId" to hostId))
  }

  /** 渲染进程丢失后原实例不可再用：销毁重建，挂回当前占位并重新加载 */
  private fun recreateAfterRenderProcessGone(dead: WebView) {
    if (dead !== webView) return
    android.util.Log.w("DooTaskSharedWebView", "渲染进程丢失，重建 WebView id=$id activeHost=$activeHostId url=$lastUrl")
    emit("onProcessTerminate", mapOf("url" to lastUrl, "activeHostId" to activeHostId, "attachedHostId" to null))
    SharedWebViewRegistry.detach(dead)
    scriptHandlers.clear()
    dead.destroy()
    val created = createWebView()
    webView = created
    attachToActive()
    lastUrl?.let { created.loadUrl(it) }
  }

  private fun openExternal(context: Context, url: Uri) {
    try {
      context.startActivity(Intent(Intent.ACTION_VIEW, url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: Exception) {
      // 没有可处理的应用时忽略，与 Linking.openURL 失败时一致
    }
  }

  private inner class Client : WebViewClient() {
    private var mainFrameFailed = false

    /** 非网页协议（tel:/mailto:/第三方 App scheme）交给系统处理 */
    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
      val scheme = request.url.scheme?.lowercase()
      if (scheme == null || scheme in WEB_SCHEMES) return false
      openExternal(view.context, request.url)
      return true
    }

    override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
      mainFrameFailed = false
      if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
        documentStartScript?.let { view.evaluateJavascript(it, null) }
      }
      emit("onLoadStart", mapOf("url" to url))
    }

    override fun onPageFinished(view: WebView, url: String?) {
      emit("onLoadEnd", mapOf("url" to url, "success" to !mainFrameFailed))
    }

    override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
      if (request.isForMainFrame) mainFrameFailed = true
    }

    override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
      if (view === webView) lastUrl = url
      emit("onUrlChange", mapOf("url" to url))
    }

    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
      SharedWebViewRegistry.mainHandler.post { recreateAfterRenderProcessGone(view) }
      return true
    }
  }

  private inner class ChromeClient : WebChromeClient() {
    override fun onPermissionRequest(request: PermissionRequest) {
      val view = webView ?: return request.deny()
      SharedWebViewMedia.onPermissionRequest(view, request)
    }

    override fun onPermissionRequestCanceled(request: PermissionRequest) {
      SharedWebViewMedia.onPermissionRequestCanceled(request)
    }

    override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) {
      SharedWebViewMedia.onGeolocationPrompt(origin, callback)
    }

    override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean =
      SharedWebViewMedia.onShowFileChooser(callback, params)

    /** target=_blank / window.open：用临时 WebView 截获目标地址后交给 JS 处理（同 react-native-webview） */
    override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
      val temp = WebView(view.context)
      temp.webViewClient = object : WebViewClient() {
        private var handled = false

        private fun handle(subview: WebView, url: String?) {
          if (handled || url.isNullOrEmpty() || url == "about:blank") return
          handled = true
          emit("onOpenWindow", mapOf("targetUrl" to url))
          SharedWebViewRegistry.mainHandler.post { subview.destroy() }
        }

        override fun shouldOverrideUrlLoading(subview: WebView, request: WebResourceRequest): Boolean {
          handle(subview, request.url.toString())
          return true
        }

        override fun onPageStarted(subview: WebView, url: String?, favicon: Bitmap?) {
          handle(subview, url)
          subview.stopLoading()
        }
      }
      (resultMsg.obj as WebView.WebViewTransport).webView = temp
      resultMsg.sendToTarget()
      return true
    }
  }

  private inner class JsBridge(private val channel: String) {
    @JavascriptInterface
    fun postMessage(data: String) {
      // JS 接口回调在 WebView 后台线程，切回主线程保证事件顺序
      SharedWebViewRegistry.mainHandler.post { emit("onMessage", mapOf("data" to data, "channel" to channel)) }
    }
  }

  private companion object {
    val WEB_SCHEMES = setOf("http", "https", "about", "data", "blob", "file")
    const val HOST_CHANNEL = "DooTaskHost"
  }
}

class SharedWebViewHostView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  var hostId: String? = null
    private set

  init {
    clipChildren = true
  }

  fun updateHostId(id: String) {
    if (hostId == id) return
    hostId?.let { SharedWebViewRegistry.unregister(this, it) }
    hostId = id
    SharedWebViewRegistry.register(this, id)
  }

  fun release() {
    hostId?.let { SharedWebViewRegistry.unregister(this, it) }
    hostId = null
  }

  /** park 上可以同时停多个 WebView，其余占位同一时间只挂一个 */
  fun webViews(): List<WebView> = (0 until childCount).mapNotNull { getChildAt(it) as? WebView }

  /** WebView 被搬走时用截图占住画面（返回滑出动画、被覆盖时） */
  fun showSnapshot(webView: WebView) {
    if (webView.width == 0 || webView.height == 0) return
    val bitmap = try {
      Bitmap.createBitmap(webView.width, webView.height, Bitmap.Config.ARGB_8888)
    } catch (_: OutOfMemoryError) {
      return
    }
    webView.draw(Canvas(bitmap))
    clearSnapshot()
    foreground = BitmapDrawable(resources, bitmap)
  }

  // 不主动 recycle：占位销毁后仍可能在滑出动画里被绘制，交给 GC 回收
  fun clearSnapshot() {
    if (foreground is BitmapDrawable) foreground = null
  }

  fun layoutWebViews() {
    if (width == 0 || height == 0) return
    for (child in webViews()) {
      child.measure(
        View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
        View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY),
      )
      child.layout(0, 0, width, height)
    }
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
    layoutWebViews()
  }
}
