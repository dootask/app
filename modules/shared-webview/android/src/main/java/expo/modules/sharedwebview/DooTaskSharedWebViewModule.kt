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
import java.lang.ref.WeakReference

/**
 * 全局唯一 WebView
 *
 * WebView 由 SharedWebViewManager 单例持有，不随任何 RN 组件销毁；
 * 页面只放 SharedWebViewHost 占位，setActiveHost 决定 WebView 当前挂在哪个占位上。
 * 目标占位未注册时停到 park 占位（根布局中、处于窗口内但被页面盖住），保证切路由时仍能正常渲染。
 */
class DooTaskSharedWebViewModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("DooTaskSharedWebView")

    Events("onMessage", "onLoadStart", "onLoadEnd", "onUrlChange", "onOpenWindow", "onAttach")

    OnCreate {
      SharedWebViewManager.emit = { name, body -> sendEvent(name, body) }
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

    AsyncFunction("load") { url: String ->
      SharedWebViewManager.load(requireContext(), url)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("loadHtml") { html: String, baseUrl: String? ->
      SharedWebViewManager.ensureWebView(requireContext())
        .loadDataWithBaseURL(baseUrl, html, "text/html", "utf-8", null)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("evaluate") { js: String ->
      SharedWebViewManager.webView?.evaluateJavascript(js, null)
      Unit
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("setUserAgentSuffix") { suffix: String ->
      SharedWebViewManager.setUserAgentSuffix(suffix)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("setDocumentStartScript") { js: String? ->
      SharedWebViewManager.setDocumentStartScript(js)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("reload") {
      SharedWebViewManager.webView?.reload()
      Unit
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("goBack") {
      SharedWebViewManager.webView?.goBack()
      Unit
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("goForward") {
      SharedWebViewManager.webView?.goForward()
      Unit
    }.runOnQueue(Queues.MAIN)

    // 以下两项仅 Android：消费原生长按（禁止内容选择，含跨域 iframe）、长按振动，同 react-native-webview 补丁
    AsyncFunction("setLongClickSelectDisabled") { disabled: Boolean ->
      SharedWebViewManager.setLongClickSelectDisabled(disabled)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("setHapticFeedbackEnabled") { enabled: Boolean ->
      SharedWebViewManager.setHapticFeedbackEnabled(enabled)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("setActiveHost") { hostId: String ->
      SharedWebViewManager.setActiveHost(hostId)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("getState") {
      SharedWebViewManager.state()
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

/** 所有方法都在主线程调用 */
object SharedWebViewManager {
  const val PARK_HOST_ID = "__park__"

  private val WEB_SCHEMES = setOf("http", "https", "about", "data", "blob", "file")

  var emit: ((String, Map<String, Any?>) -> Unit)? = null
  var webView: WebView? = null
    private set

  private val hosts = HashMap<String, WeakReference<SharedWebViewHostView>>()
  private var activeHostId: String? = null
  // Activity 重建时替换 baseContext，WebView 实例本身保留
  private var contextWrapper: MutableContextWrapper? = null
  private val mainHandler = Handler(Looper.getMainLooper())
  private var userAgentSuffix: String? = null
  private var documentStartScript: String? = null
  private var scriptHandler: ScriptHandler? = null
  // 渲染进程丢失后重建 WebView 时恢复用
  private var lastUrl: String? = null
  private var longClickSelectDisabled = false
  private var hapticFeedbackEnabled = true

  private val supportsDocumentStart: Boolean
    get() = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)

  fun ensureWebView(context: Context): WebView {
    webView?.let {
      if (contextWrapper?.baseContext !== context) contextWrapper?.baseContext = context
      return it
    }
    val wrapper = contextWrapper?.also { it.baseContext = context } ?: MutableContextWrapper(context).also { contextWrapper = it }
    val created = createWebView(wrapper)
    webView = created
    applyUserAgent()
    applyDocumentStartScript()
    attachToActive()
    return created
  }

  @SuppressLint("SetJavaScriptEnabled")
  private fun createWebView(context: Context) = WebView(context).apply {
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
    // ReactNativeWebView 承载 eeui 桥（沿用 react-native-webview 的对象名），SharedWebView 承载壳导航协议
    addJavascriptInterface(JsBridge("bridge"), "ReactNativeWebView")
    addJavascriptInterface(JsBridge("shell"), "SharedWebView")
    webViewClient = Client()
    webChromeClient = ChromeClient()
    setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
      SharedWebViewMedia.download(context, url, userAgent, contentDisposition, mimeType)
    }
    setOnLongClickListener { longClickSelectDisabled }
    isHapticFeedbackEnabled = hapticFeedbackEnabled
    val debuggable = (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
    WebView.setWebContentsDebuggingEnabled(debuggable)
  }

  fun load(context: Context, url: String) {
    lastUrl = url
    ensureWebView(context).loadUrl(url)
  }

  /** UA 后缀（后端据此识别 App），拼接方式同 react-native-webview */
  fun setUserAgentSuffix(suffix: String) {
    userAgentSuffix = suffix
    applyUserAgent()
  }

  fun setLongClickSelectDisabled(disabled: Boolean) {
    longClickSelectDisabled = disabled
  }

  fun setHapticFeedbackEnabled(enabled: Boolean) {
    hapticFeedbackEnabled = enabled
    webView?.isHapticFeedbackEnabled = enabled
  }

  private fun applyUserAgent() {
    val view = webView ?: return
    val suffix = userAgentSuffix ?: return
    view.settings.userAgentString = "${WebSettings.getDefaultUserAgent(view.context)} $suffix"
  }

  /** 文档开始脚本（eeui 桥，仅主框架）；不支持 DOCUMENT_START_SCRIPT 的旧 WebView 回退到 onPageStarted 注入 */
  fun setDocumentStartScript(js: String?) {
    if (documentStartScript == js) return
    documentStartScript = js
    applyDocumentStartScript()
  }

  private fun applyDocumentStartScript() {
    val view = webView ?: return
    if (!supportsDocumentStart) return
    scriptHandler?.remove()
    scriptHandler = null
    val js = documentStartScript?.takeIf { it.isNotEmpty() } ?: return
    scriptHandler = WebViewCompat.addDocumentStartJavaScript(
      view,
      "(function(){if(window.top!==window)return;\n$js\n})();",
      setOf("*"),
    )
  }

  /** 渲染进程丢失后原实例不可再用：销毁重建，挂回当前占位并重新加载 */
  private fun recreateAfterRenderProcessGone(dead: WebView) {
    if (dead !== webView) return
    (dead.parent as? ViewGroup)?.let { parent ->
      parent.endViewTransition(dead)
      parent.removeView(dead)
    }
    scriptHandler = null
    webView = null
    dead.destroy()
    val wrapper = contextWrapper ?: return
    val created = ensureWebView(wrapper.baseContext)
    lastUrl?.let { created.loadUrl(it) }
  }

  private fun openExternal(context: Context, url: Uri) {
    try {
      context.startActivity(Intent(Intent.ACTION_VIEW, url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: Exception) {
      // 没有可处理的应用时忽略，与 Linking.openURL 失败时一致
    }
  }

  private class Client : WebViewClient() {
    private var mainFrameFailed = false

    /** 非网页协议（tel:/mailto:/第三方 App scheme）交给系统处理 */
    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
      val scheme = request.url.scheme?.lowercase()
      if (scheme == null || scheme in WEB_SCHEMES) return false
      openExternal(view.context, request.url)
      return true
    }

    override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
      mainFrameFailed = false
      if (!supportsDocumentStart) documentStartScript?.let { view.evaluateJavascript(it, null) }
      emit?.invoke("onLoadStart", mapOf("url" to url))
    }

    override fun onPageFinished(view: WebView, url: String?) {
      emit?.invoke("onLoadEnd", mapOf("url" to url, "success" to !mainFrameFailed))
    }

    override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
      if (request.isForMainFrame) mainFrameFailed = true
    }

    override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
      if (view === webView) lastUrl = url
      emit?.invoke("onUrlChange", mapOf("url" to url))
    }

    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
      mainHandler.post { recreateAfterRenderProcessGone(view) }
      return true
    }
  }

  private class ChromeClient : WebChromeClient() {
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

    /** target=_blank / window.open：用临时 WebView 截获目标地址后交给 JS 转 __onCreateTarget（同 react-native-webview） */
    override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
      val temp = WebView(view.context)
      temp.webViewClient = object : WebViewClient() {
        private var handled = false

        private fun handle(subview: WebView, url: String?) {
          if (handled || url.isNullOrEmpty() || url == "about:blank") return
          handled = true
          emit?.invoke("onOpenWindow", mapOf("targetUrl" to url))
          mainHandler.post { subview.destroy() }
        }

        override fun shouldOverrideUrlLoading(subview: WebView, request: WebResourceRequest): Boolean {
          handle(subview, request.url.toString())
          return true
        }

        override fun onPageStarted(subview: WebView, url: String?, favicon: android.graphics.Bitmap?) {
          handle(subview, url)
          subview.stopLoading()
        }
      }
      (resultMsg.obj as WebView.WebViewTransport).webView = temp
      resultMsg.sendToTarget()
      return true
    }
  }

  fun setActiveHost(hostId: String) {
    activeHostId = hostId
    attachToActive()
  }

  fun register(view: SharedWebViewHostView, hostId: String) {
    hosts[hostId] = WeakReference(view)
    attachToActive()
  }

  /** 占位注销（换 id 或销毁）；WebView 正挂在它上面时退回 park */
  fun unregister(view: SharedWebViewHostView, hostId: String) {
    val current = hosts[hostId]?.get()
    if (current == null || current === view) hosts.remove(hostId)
    webView?.let { if (it.parent === view) detach(it) }
    attachToActive()
  }

  private fun targetHost(): Pair<String, SharedWebViewHostView>? {
    activeHostId?.let { id -> hosts[id]?.get()?.let { return id to it } }
    return hosts[PARK_HOST_ID]?.get()?.let { PARK_HOST_ID to it }
  }

  private fun attachToActive() {
    val view = webView ?: return
    val (hostId, host) = targetHost() ?: return
    if (view.parent === host) return
    detach(view)
    host.clearSnapshot()
    host.addView(view, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    // RN 不会为原生子视图做布局，挂上后立即按占位尺寸布局，避免首帧 0 尺寸
    host.layoutWebView()
    emit?.invoke("onAttach", mapOf("hostId" to hostId))
  }

  /**
   * 从当前父视图取下 WebView。
   * 返回动画期间 react-native-screens 会对滑出页面的子视图逐层 startViewTransition 保持绘制，
   * 此时 removeView 只会把 WebView 转为"消失中"而不清 parent，再 addView 会抛 IllegalStateException，
   * 所以先 endViewTransition 结束保留；取下前把画面截图贴回原占位，滑出过程不空白。
   */
  private fun detach(view: WebView) {
    val parent = view.parent as? ViewGroup ?: return
    (parent as? SharedWebViewHostView)?.takeIf { it.hostId != PARK_HOST_ID }?.showSnapshot(view)
    parent.endViewTransition(view)
    parent.removeView(view)
    // 仍挂在 parent 上说明处于消失动画中，再结束一次
    if (view.parent === parent) parent.endViewTransition(view)
  }

  fun state(): Map<String, Any?> = mapOf(
    "created" to (webView != null),
    "activeHostId" to activeHostId,
    "attachedHostId" to hosts.entries.firstOrNull { it.value.get()?.let { h -> h === webView?.parent } == true }?.key,
    "hosts" to hosts.keys.toList(),
  )

  private class JsBridge(private val channel: String) {
    @JavascriptInterface
    fun postMessage(data: String) {
      // JS 接口回调在 WebView 后台线程，切回主线程保证事件顺序
      mainHandler.post { emit?.invoke("onMessage", mapOf("data" to data, "channel" to channel)) }
    }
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
    hostId?.let { SharedWebViewManager.unregister(this, it) }
    hostId = id
    SharedWebViewManager.register(this, id)
  }

  fun release() {
    hostId?.let { SharedWebViewManager.unregister(this, it) }
    hostId = null
  }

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

  fun layoutWebView() {
    val child = SharedWebViewManager.webView?.takeIf { it.parent === this } ?: return
    if (width == 0 || height == 0) return
    child.measure(
      View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
      View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY),
    )
    child.layout(0, 0, width, height)
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
    layoutWebView()
  }
}
