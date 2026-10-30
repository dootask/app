package expo.modules.sharedwebview

import android.Manifest
import android.app.Activity
import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.Parcelable
import android.provider.MediaStore
import android.util.Log
import android.webkit.CookieManager
import android.webkit.MimeTypeMap
import android.webkit.PermissionRequest
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.widget.Toast
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import expo.modules.interfaces.permissions.PermissionsStatus
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.events.OnActivityResultPayload
import java.io.File
import java.io.IOException
import java.lang.ref.WeakReference
import java.net.URL

private const val TAG = "SharedWebView"

/** 拍照/录像临时文件的 FileProvider，独立 authority，不依赖 react-native-webview 的 provider */
class SharedWebViewFileProvider : FileProvider()

/**
 * 原生能力补齐（行为对齐 react-native-webview + 本项目补丁）：
 * 运行时权限、网页相机/麦克风、定位、文件选择、下载。所有方法都在主线程调用。
 */
internal object SharedWebViewMedia {
  private const val FILE_CHOOSER_REQUEST = 0x5357
  private val INVALID_FILE_NAME = Regex("[\\\\/%\"]")

  var appContext: WeakReference<AppContext>? = null
  private val mainHandler = Handler(Looper.getMainLooper())

  private val activity: Activity?
    get() = appContext?.get()?.currentActivity

  /** 申请运行时权限，已授予的直接回调；结果按权限名给出是否授予 */
  fun requestPermissions(permissions: List<String>, onResult: (Map<String, Boolean>) -> Unit) {
    val context = activity
    val service = appContext?.get()?.permissions
    if (permissions.isEmpty() || context == null) {
      onResult(permissions.associateWith { false })
      return
    }
    val missing = permissions.filter { ContextCompat.checkSelfPermission(context, it) != PackageManager.PERMISSION_GRANTED }
    if (missing.isEmpty() || service == null) {
      onResult(permissions.associateWith { it !in missing })
      return
    }
    service.askForPermissions({ responses ->
      val result = permissions.associateWith { it !in missing || responses[it]?.status == PermissionsStatus.GRANTED }
      mainHandler.post { onResult(result) }
    }, *missing.toTypedArray())
  }

  // region 相机/麦克风

  private var pendingPermission: PermissionRequest? = null

  fun onPermissionRequest(webView: WebView, request: PermissionRequest) {
    val mapped = request.resources.mapNotNull { resource ->
      when (resource) {
        PermissionRequest.RESOURCE_AUDIO_CAPTURE -> resource to Manifest.permission.RECORD_AUDIO
        PermissionRequest.RESOURCE_VIDEO_CAPTURE -> resource to Manifest.permission.CAMERA
        else -> null
      }
    }
    pendingPermission = request
    requestPermissions(mapped.map { it.second }.distinct()) { results ->
      if (pendingPermission !== request) return@requestPermissions
      pendingPermission = null
      val granted = mapped.filter { results[it.second] == true }.map { it.first }
      if (granted.isEmpty()) request.deny() else request.grant(granted.toTypedArray())
      notifyPermissionRequest(webView, request, granted)
    }
  }

  fun onPermissionRequestCanceled(request: PermissionRequest) {
    if (pendingPermission === request) pendingPermission = null
  }

  /** 补丁行为：旧 eeui 只看第一个音视频资源，摄像头也回传 recordAudio；拒绝同样回传 false，网页据此取消录音 */
  private fun notifyPermissionRequest(webView: WebView, request: PermissionRequest, granted: List<String>) {
    val resource = request.resources.firstOrNull {
      it == PermissionRequest.RESOURCE_AUDIO_CAPTURE || it == PermissionRequest.RESOURCE_VIDEO_CAPTURE
    } ?: return
    webView.evaluateJavascript(
      "if(typeof window.__onPermissionRequest===\"function\"){window.__onPermissionRequest(\"recordAudio\",${resource in granted});}",
      null,
    )
  }

  // endregion

  // region 定位

  /** 精确与大致位置一起申请（Android 12 起只申请精确位置可能被系统忽略），任一授予即允许 */
  fun onGeolocationPrompt(origin: String, callback: android.webkit.GeolocationPermissions.Callback) {
    requestPermissions(listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)) { results ->
      callback.invoke(origin, results.values.any { it }, false)
    }
  }

  // endregion

  // region 文件选择

  private var fileCallback: ValueCallback<Array<Uri>>? = null
  private var outputImage: File? = null
  private var outputVideo: File? = null

  fun onShowFileChooser(callback: ValueCallback<Array<Uri>>, params: WebChromeClient.FileChooserParams): Boolean {
    // 上一次未回调的选择先取消，否则 WebView 不会再弹出选择
    fileCallback?.onReceiveValue(null)
    cleanupOutputs()
    fileCallback = callback
    val acceptTypes = acceptedMimeTypes(params.acceptTypes)
    val allowMultiple = params.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE
    if (params.isCaptureEnabled) {
      // capture 直接拍摄：先申请相机权限（react-native-webview 未申请时什么也不弹）
      requestPermissions(listOf(Manifest.permission.CAMERA)) { results ->
        if (fileCallback !== callback) return@requestPermissions
        val intent = if (results.values.all { it }) {
          if (acceptsType(acceptTypes, "image/")) photoIntent() else if (acceptsType(acceptTypes, "video/")) videoIntent() else null
        } else {
          null
        }
        launch(intent)
      }
      return true
    }
    val extraIntents = ArrayList<Parcelable>()
    if (!needsCameraPermission()) {
      if (acceptsType(acceptTypes, "image/")) photoIntent()?.let { extraIntents.add(it) }
      if (acceptsType(acceptTypes, "video/")) videoIntent()?.let { extraIntents.add(it) }
    }
    val chooser = Intent(Intent.ACTION_CHOOSER)
      .putExtra(Intent.EXTRA_INTENT, fileChooserIntent(acceptTypes, allowMultiple))
      .putExtra(Intent.EXTRA_INITIAL_INTENTS, extraIntents.toTypedArray())
    launch(chooser)
    return true
  }

  private fun launch(intent: Intent?) {
    val current = activity
    if (intent == null || current == null || intent.resolveActivity(current.packageManager) == null) {
      Log.w(TAG, "no activity to handle file chooser intent")
      finishFileChooser(null)
      return
    }
    try {
      current.startActivityForResult(intent, FILE_CHOOSER_REQUEST)
    } catch (e: Exception) {
      Log.w(TAG, "failed to start file chooser", e)
      finishFileChooser(null)
    }
  }

  fun onActivityResult(payload: OnActivityResultPayload) {
    if (payload.requestCode != FILE_CHOOSER_REQUEST || fileCallback == null) return
    if (payload.resultCode != Activity.RESULT_OK) {
      finishFileChooser(null)
      return
    }
    val image = outputImage?.takeIf { it.length() > 0 }
    val video = outputVideo?.takeIf { it.length() > 0 }
    val result = when {
      image != null -> arrayOf(outputUri(image))
      video != null -> arrayOf(outputUri(video))
      else -> selectedFiles(payload.data, payload.resultCode)
    }
    if (image != null) outputImage = null
    if (video != null) outputVideo = null
    finishFileChooser(result)
  }

  private fun finishFileChooser(result: Array<Uri>?) {
    fileCallback?.onReceiveValue(result)
    fileCallback = null
    cleanupOutputs()
  }

  /** 删除未被使用的拍摄临时文件 */
  private fun cleanupOutputs() {
    outputImage?.delete()
    outputVideo?.delete()
    outputImage = null
    outputVideo = null
  }

  private fun selectedFiles(data: Intent?, resultCode: Int): Array<Uri>? {
    data ?: return null
    data.clipData?.let { clip -> return Array(clip.itemCount) { clip.getItemAt(it).uri } }
    if (data.data != null) return WebChromeClient.FileChooserParams.parseResult(resultCode, data)
    return null
  }

  /** 清单声明了相机权限但未授予时，系统不允许直接调相机，选择器里不提供拍摄项（同 react-native-webview） */
  private fun needsCameraPermission(): Boolean {
    val current = activity ?: return true
    return try {
      val requested = current.packageManager.getPackageInfo(current.packageName, PackageManager.GET_PERMISSIONS).requestedPermissions
      requested?.contains(Manifest.permission.CAMERA) == true &&
        ContextCompat.checkSelfPermission(current, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED
    } catch (_: PackageManager.NameNotFoundException) {
      true
    }
  }

  private fun photoIntent(): Intent? = captureIntent(MediaStore.ACTION_IMAGE_CAPTURE, "image-", ".jpg")?.let { (intent, file) ->
    outputImage = file
    intent
  }

  private fun videoIntent(): Intent? = captureIntent(MediaStore.ACTION_VIDEO_CAPTURE, "video-", ".mp4")?.let { (intent, file) ->
    outputVideo = file
    intent
  }

  private fun captureIntent(action: String, prefix: String, suffix: String): Pair<Intent, File>? {
    val context = activity ?: return null
    return try {
      val file = File.createTempFile(prefix, suffix, context.getExternalFilesDir(null))
      Intent(action).putExtra(MediaStore.EXTRA_OUTPUT, outputUri(file)) to file
    } catch (e: IOException) {
      Log.w(TAG, "failed to create capture file", e)
      null
    } catch (e: IllegalArgumentException) {
      Log.w(TAG, "failed to create capture file", e)
      null
    }
  }

  private fun outputUri(file: File): Uri {
    val context = requireNotNull(activity ?: appContext?.get()?.reactContext)
    return FileProvider.getUriForFile(context, "${context.packageName}.sharedwebview.fileprovider", file)
  }

  private fun fileChooserIntent(acceptTypes: Array<String>, allowMultiple: Boolean) = Intent(Intent.ACTION_GET_CONTENT)
    .addCategory(Intent.CATEGORY_OPENABLE)
    .setType("*/*")
    .putExtra(Intent.EXTRA_MIME_TYPES, acceptTypes)
    .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, allowMultiple)

  private fun acceptsType(mimeTypes: Array<String>, prefix: String) =
    mimeTypes.any { it.contains("*/*") || it.contains(prefix) }

  // accept 里的扩展名（.pdf）转 MIME，未设置时接受任意类型
  private fun acceptedMimeTypes(types: Array<String>?): Array<String> {
    val list = types?.filter { it.isNotEmpty() }.orEmpty()
    if (list.isEmpty()) return arrayOf("*/*")
    return list.map { type ->
      if (type.matches(Regex("\\.\\w+"))) MimeTypeMap.getSingleton().getMimeTypeFromExtension(type.substring(1)) ?: type else type
    }.toTypedArray()
  }

  // endregion

  // region 下载

  /** 交给系统 DownloadManager，带上 Cookie 与 UA，存到公共下载目录（同 react-native-webview） */
  fun download(context: Context, url: String, userAgent: String?, contentDisposition: String?, mimeType: String?) {
    val request = try {
      DownloadManager.Request(Uri.parse(url))
    } catch (e: IllegalArgumentException) {
      Log.w(TAG, "unsupported download uri", e)
      return
    }
    val fileName = URLUtil.guessFileName(url, contentDisposition, mimeType).replace(INVALID_FILE_NAME, "_")
    try {
      val parsed = URL(url)
      CookieManager.getInstance().getCookie("${parsed.protocol}://${parsed.host}")?.let { request.addRequestHeader("Cookie", it) }
    } catch (e: Exception) {
      Log.w(TAG, "failed to read cookie for download", e)
    }
    userAgent?.let { request.addRequestHeader("User-Agent", it) }
    request.setTitle(fileName)
    request.setDescription("Downloading $fileName")
    request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
    request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName)
    val appContext = context.applicationContext
    val enqueue = {
      try {
        (appContext.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager).enqueue(request)
        Toast.makeText(appContext, "Downloading", Toast.LENGTH_LONG).show()
      } catch (e: Exception) {
        Log.w(TAG, "failed to enqueue download", e)
      }
    }
    // Android 10 起写公共下载目录无需存储权限
    if (Build.VERSION.SDK_INT > Build.VERSION_CODES.P) {
      enqueue()
      return
    }
    @Suppress("DEPRECATION")
    requestPermissions(listOf(Manifest.permission.WRITE_EXTERNAL_STORAGE)) { results ->
      if (results.values.all { it }) {
        enqueue()
      } else {
        Toast.makeText(
          appContext,
          "Cannot download files as permission was denied. Please provide permission to write to storage, in order to download files.",
          Toast.LENGTH_LONG,
        ).show()
      }
    }
  }

  // endregion
}
