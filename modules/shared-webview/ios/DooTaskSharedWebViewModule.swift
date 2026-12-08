import ExpoModulesCore
import WebKit

/**
 * 常驻的多个 WebView，按 id 区分（主页面 main、每个打开的应用 app:<name>、外部应用宿主 host:<name>）
 *
 * WebView 由 SharedWebViewRegistry 持有，不随任何 RN 组件销毁，只有 destroy(id) 才销毁；
 * 页面只放 SharedWebViewHost 占位，setActiveHost(id, hostId) 决定这个 WebView 当前挂在哪个占位上。
 * 目标占位未注册时停到 park 占位（根布局中、处于窗口内但被页面盖住），保证切路由、浮窗时仍能正常运行。
 * 没有 create 过的 id 第一次用到时按默认选项创建（带 eeui 桥和壳通道）。
 */
public class DooTaskSharedWebViewModule: Module {
  public func definition() -> ModuleDefinition {
    Name("DooTaskSharedWebView")

    Events("onMessage", "onLoadStart", "onLoadEnd", "onUrlChange", "onOpenWindow", "onAttach", "onProcessTerminate")

    OnCreate {
      SharedWebViewRegistry.shared.emit = { [weak self] name, body in
        self?.sendEvent(name, body)
      }
    }

    AsyncFunction("create") { (id: String, options: [String: Any]) in
      SharedWebViewRegistry.shared.create(id, options: SharedWebViewOptions(
        bridge: options["bridge"] as? Bool ?? true,
        hostOrigins: options["hostOrigins"] as? [String] ?? []
      ))
    }.runOnQueue(.main)

    AsyncFunction("destroy") { (id: String) in
      SharedWebViewRegistry.shared.destroy(id)
    }.runOnQueue(.main)

    AsyncFunction("load") { (id: String, url: String) in
      SharedWebViewRegistry.shared.instance(id).load(url: url)
    }.runOnQueue(.main)

    AsyncFunction("loadHtml") { (id: String, html: String, baseUrl: String?) in
      SharedWebViewRegistry.shared.instance(id).loadHtml(html, baseUrl: baseUrl)
    }.runOnQueue(.main)

    AsyncFunction("evaluate") { (id: String, js: String) in
      SharedWebViewRegistry.shared.existing(id)?.evaluate(js)
    }.runOnQueue(.main)

    AsyncFunction("setUserAgentSuffix") { (id: String, suffix: String) in
      SharedWebViewRegistry.shared.instance(id).setUserAgentSuffix(suffix)
    }.runOnQueue(.main)

    AsyncFunction("setDocumentStartScript") { (id: String, js: String?) in
      SharedWebViewRegistry.shared.instance(id).setDocumentStartScript(js)
    }.runOnQueue(.main)

    AsyncFunction("reload") { (id: String) in
      SharedWebViewRegistry.shared.existing(id)?.webView.reload()
    }.runOnQueue(.main)

    AsyncFunction("goBack") { (id: String) in
      SharedWebViewRegistry.shared.existing(id)?.webView.goBack()
    }.runOnQueue(.main)

    AsyncFunction("goForward") { (id: String) in
      SharedWebViewRegistry.shared.existing(id)?.webView.goForward()
    }.runOnQueue(.main)

    AsyncFunction("setContentInset") { (id: String, inset: [String: Double]) in
      SharedWebViewRegistry.shared.instance(id).webView.scrollView.contentInset = UIEdgeInsets(
        top: inset["top"] ?? 0, left: inset["left"] ?? 0, bottom: inset["bottom"] ?? 0, right: inset["right"] ?? 0
      )
    }.runOnQueue(.main)

    /** 只关手势滚动，不钉 bounds（对齐 react-native-webview 补丁行为） */
    AsyncFunction("setScrollEnabled") { (id: String, enabled: Bool) in
      SharedWebViewRegistry.shared.instance(id).webView.scrollView.isScrollEnabled = enabled
    }.runOnQueue(.main)

    AsyncFunction("setHideKeyboardAccessoryView") { (id: String, hidden: Bool) in
      KeyboardTweaks.hideAccessoryView(of: SharedWebViewRegistry.shared.instance(id).webView, hidden)
    }.runOnQueue(.main)

    /** 关闭后网页 focus() 可直接弹键盘；与 react-native-webview 一样改的是 WKContentView 类方法，无法单独恢复 */
    AsyncFunction("setKeyboardDisplayRequiresUserAction") { (id: String, required: Bool) in
      if !required {
        KeyboardTweaks.allowProgrammaticFocus(of: SharedWebViewRegistry.shared.instance(id).webView)
      }
    }.runOnQueue(.main)

    AsyncFunction("setActiveHost") { (id: String, hostId: String) in
      SharedWebViewRegistry.shared.instance(id).setActiveHost(hostId)
    }.runOnQueue(.main)

    AsyncFunction("getState") { (id: String) -> [String: Any] in
      SharedWebViewRegistry.shared.state(id)
    }.runOnQueue(.main)

    View(SharedWebViewHostView.self) {
      Prop("hostId") { (view: SharedWebViewHostView, hostId: String) in
        view.setHostId(hostId)
      }
    }
  }
}

private let parkHostId = "__park__"
// 消息通道，与 Android 的 addJavascriptInterface 同名：
// ReactNativeWebView 承载 eeui 桥（沿用 react-native-webview 的对象名，注入脚本无需改动），SharedWebView 承载壳通道
private let bridgeChannels = ["ReactNativeWebView": "bridge", "SharedWebView": "shell"]
private let bridgeShim = bridgeChannels.keys.map {
  "window.\($0)={postMessage:function(m){window.webkit.messageHandlers.\($0).postMessage(String(m));}};"
}.joined()
// 外部应用通道：只在顶层页面、且页面 origin 属于登记范围时定义 window.__dootaskHost（原生收消息时再核对一次）
private let hostChannel = "DooTaskHost"
private let webSchemes: Set<String> = ["http", "https", "about", "data", "blob", "file"]

struct SharedWebViewOptions {
  /** eeui 桥和壳通道（内置网页用）；外部页面不给 */
  var bridge = true
  /** 外部应用通道 window.__dootaskHost 的 origin 范围，空表示不开 */
  var hostOrigins: [String] = []
}

private final class WeakHost {
  weak var view: SharedWebViewHostView?
  init(_ view: SharedWebViewHostView) { self.view = view }
}

/** 所有方法都在主线程调用 */
final class SharedWebViewRegistry: NSObject, WKHTTPCookieStoreObserver {
  static let shared = SharedWebViewRegistry()

  var emit: ((String, [String: Any?]) -> Void)?
  private var hosts: [String: WeakHost] = [:]
  private var instances: [String: SharedWebViewInstance] = [:]
  private var cookiesObserved = false
  private(set) var cookiesSynced = false

  func create(_ id: String, options: SharedWebViewOptions) {
    if instances[id] != nil { return }
    let created = SharedWebViewInstance(id: id, options: options, registry: self)
    instances[id] = created
    // 所有 WebView 共用默认数据存储；对齐 react-native-webview sharedCookiesEnabled：WebView 内的 Cookie 回写系统 Cookie 存储
    if !cookiesObserved {
      cookiesObserved = true
      created.webView.configuration.websiteDataStore.httpCookieStore.add(self)
    }
    created.attachToActive()
  }

  func instance(_ id: String) -> SharedWebViewInstance {
    if instances[id] == nil { create(id, options: SharedWebViewOptions()) }
    return instances[id]!
  }

  func existing(_ id: String) -> SharedWebViewInstance? { instances[id] }

  func destroy(_ id: String) {
    instances.removeValue(forKey: id)?.teardown()
  }

  /** 首次加载前把系统 Cookie 写入 WebView 数据存储（共用，只做一次） */
  func syncCookies(into store: WKHTTPCookieStore, then done: @escaping () -> Void) {
    if cookiesSynced {
      done()
      return
    }
    cookiesSynced = true
    let group = DispatchGroup()
    for cookie in HTTPCookieStorage.shared.cookies ?? [] {
      group.enter()
      store.setCookie(cookie) { group.leave() }
    }
    group.notify(queue: .main, execute: done)
  }

  func register(_ view: SharedWebViewHostView, hostId: String) {
    hosts[hostId] = WeakHost(view)
    attachAll()
  }

  /** 占位注销（换 id 或销毁）；挂在它上面的 WebView 退回 park */
  func unregister(hostId: String, view: SharedWebViewHostView?) {
    if let current = hosts[hostId], current.view == nil || current.view === view {
      hosts.removeValue(forKey: hostId)
    }
    if let view {
      view.subviews.filter { $0 is WKWebView }.forEach { $0.removeFromSuperview() }
    }
    attachAll()
  }

  func host(_ hostId: String?) -> (String, SharedWebViewHostView)? {
    if let hostId, let view = hosts[hostId]?.view { return (hostId, view) }
    if let view = hosts[parkHostId]?.view { return (parkHostId, view) }
    return nil
  }

  private func attachAll() {
    instances.values.forEach { $0.attachToActive() }
  }

  func attachedHostId(of instance: SharedWebViewInstance) -> String? {
    hosts.first(where: { $0.value.view != nil && $0.value.view === instance.webView.superview })?.key
  }

  func state(_ id: String) -> [String: Any] {
    let instance = instances[id]
    let attached = instance.flatMap { attachedHostId(of: $0) }
    return [
      "created": instance != nil,
      "activeHostId": instance?.activeHostId ?? NSNull(),
      "attachedHostId": attached ?? NSNull(),
      "hosts": Array(hosts.keys),
    ]
  }

  // MARK: - WKHTTPCookieStoreObserver

  func cookiesDidChange(in cookieStore: WKHTTPCookieStore) {
    cookieStore.getAllCookies { cookies in
      cookies.forEach { HTTPCookieStorage.shared.setCookie($0) }
    }
  }
}

/** 一个 WebView 及其设置；所有方法都在主线程调用 */
final class SharedWebViewInstance: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
  let id: String
  let webView: WKWebView
  private let options: SharedWebViewOptions
  private weak var registry: SharedWebViewRegistry?
  private(set) var activeHostId: String?
  private var userAgentSuffix: String?
  private var documentStartScript: String?
  private var lastUrl: String?
  private var urlObservation: NSKeyValueObservation?

  init(id: String, options: SharedWebViewOptions, registry: SharedWebViewRegistry) {
    self.id = id
    self.options = options
    self.registry = registry
    let config = WKWebViewConfiguration()
    config.allowsInlineMediaPlayback = true
    // 对齐 BridgeWebView：iOS 媒体播放需用户手势
    config.mediaTypesRequiringUserActionForPlayback = .all
    webView = WKWebView(frame: .zero, configuration: config)
    super.init()
    let controller = config.userContentController
    // 用弱代理避免 WKUserContentController 强引用自己形成循环
    if options.bridge {
      for name in bridgeChannels.keys {
        controller.add(WeakScriptMessageHandler(self), name: name)
      }
    }
    if !options.hostOrigins.isEmpty {
      controller.add(WeakScriptMessageHandler(self), name: hostChannel)
    }
    webView.navigationDelegate = self
    webView.uiDelegate = self
    webView.isOpaque = false
    webView.backgroundColor = .clear
    webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    webView.scrollView.bounces = false
    webView.scrollView.contentInsetAdjustmentBehavior = .never
    webView.allowsBackForwardNavigationGestures = false
    #if DEBUG
    if #available(iOS 16.4, *) {
      webView.isInspectable = true
    }
    #endif
    urlObservation = webView.observe(\.url, options: [.new]) { [weak self] view, _ in
      let next = view.url?.absoluteString
      if let scheme = view.url?.scheme?.lowercased(), scheme == "http" || scheme == "https" {
        self?.lastUrl = next
      }
      self?.emit("onUrlChange", ["url": next])
    }
    applyUserScripts()
  }

  private func emit(_ name: String, _ body: [String: Any?]) {
    var payload = body
    payload["id"] = id
    registry?.emit?(name, payload)
  }

  func teardown() {
    urlObservation?.invalidate()
    webView.stopLoading()
    webView.configuration.userContentController.removeAllScriptMessageHandlers()
    webView.navigationDelegate = nil
    webView.uiDelegate = nil
    webView.removeFromSuperview()
  }

  /** UA 后缀（后端据此识别 App）：在系统 UA 后面追加，替换旧后缀 */
  func setUserAgentSuffix(_ suffix: String) {
    let previous = userAgentSuffix
    if previous == suffix { return }
    userAgentSuffix = suffix
    webView.evaluateJavaScript("navigator.userAgent") { [weak webView] result, _ in
      guard let webView, var agent = result as? String else { return }
      if let previous, let range = agent.range(of: " \(previous)", options: .backwards) {
        agent.removeSubrange(range)
      }
      webView.customUserAgent = "\(agent) \(suffix)"
    }
  }

  /** 文档开始脚本（仅主框架）；只替换 WKUserScript，消息通道保持不动，替换期间的桥接调用不会丢 */
  func setDocumentStartScript(_ js: String?) {
    documentStartScript = js
    applyUserScripts()
  }

  private func applyUserScripts() {
    let controller = webView.configuration.userContentController
    controller.removeAllUserScripts()
    if options.bridge {
      controller.addUserScript(WKUserScript(source: bridgeShim, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }
    if !options.hostOrigins.isEmpty, let data = try? JSONSerialization.data(withJSONObject: options.hostOrigins),
       let origins = String(data: data, encoding: .utf8) {
      let shim = "(function(){if(window.top!==window||\(origins).indexOf(location.origin)<0)return;"
        + "var h=window.webkit.messageHandlers.\(hostChannel);"
        + "window.__dootaskHost={channel:'app',postMessage:function(m){h.postMessage(String(m));}};})();"
      controller.addUserScript(WKUserScript(source: shim, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }
    if let js = documentStartScript, !js.isEmpty {
      controller.addUserScript(WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }
  }

  func load(url: String) {
    guard let target = URL(string: url) else { return }
    lastUrl = url
    guard let registry else { return }
    registry.syncCookies(into: webView.configuration.websiteDataStore.httpCookieStore) { [weak webView] in
      webView?.load(URLRequest(url: target))
    }
  }

  func loadHtml(_ html: String, baseUrl: String?) {
    webView.loadHTMLString(html, baseURL: baseUrl.flatMap { URL(string: $0) })
  }

  func evaluate(_ js: String) {
    webView.evaluateJavaScript(js, completionHandler: nil)
  }

  func setActiveHost(_ hostId: String) {
    activeHostId = hostId
    attachToActive()
  }

  func attachToActive() {
    guard let target = registry?.host(activeHostId) else { return }
    let (hostId, host) = target
    if webView.superview === host {
      host.clearSnapshot()
      return
    }
    // 从页面占位搬走时留截图占住画面：返回（含侧滑）时下层页面先露出来，WebView 要等出栈后才搬回
    if let from = webView.superview as? SharedWebViewHostView, !from.isPark {
      from.showSnapshot(of: webView)
    }
    webView.removeFromSuperview()
    host.clearSnapshot()
    webView.frame = host.bounds
    host.addSubview(webView)
    emit("onAttach", ["hostId": hostId])
  }

  // MARK: - WKScriptMessageHandler

  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    let data = message.body as? String ?? String(describing: message.body)
    if message.name == hostChannel {
      // 只收顶层页面、且 origin 在登记范围内的
      let origin = message.frameInfo.securityOrigin
      let value = "\(origin.protocol)://\(origin.host)" + (origin.port > 0 ? ":\(origin.port)" : "")
      guard message.frameInfo.isMainFrame, options.hostOrigins.contains(value) else { return }
      emit("onMessage", ["data": data, "channel": "host", "origin": value])
      return
    }
    emit("onMessage", ["data": data, "channel": bridgeChannels[message.name] ?? "bridge"])
  }

  // MARK: - WKNavigationDelegate

  /** 非网页协议（tel:/mailto:/第三方 App scheme）交给系统处理 */
  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    guard let url = navigationAction.request.url, let scheme = url.scheme?.lowercased(), !webSchemes.contains(scheme) else {
      decisionHandler(.allow)
      return
    }
    UIApplication.shared.open(url)
    decisionHandler(.cancel)
  }

  func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
    emit("onLoadStart", ["url": webView.url?.absoluteString])
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    emit("onLoadEnd", ["url": webView.url?.absoluteString, "success": true])
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    NSLog("[DooTaskSharedWebView] didFail id=%@ url=%@ error=%@", id, webView.url?.absoluteString ?? lastUrl ?? "nil", error.localizedDescription)
    emit("onLoadEnd", ["url": webView.url?.absoluteString, "success": false])
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    NSLog("[DooTaskSharedWebView] didFailProvisionalNavigation id=%@ url=%@ error=%@", id, webView.url?.absoluteString ?? lastUrl ?? "nil", error.localizedDescription)
    emit("onLoadEnd", ["url": webView.url?.absoluteString, "success": false])
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    let targetUrl = webView.url?.absoluteString ?? lastUrl
    let attachedHost = registry?.attachedHostId(of: self)
    NSLog(
      "[DooTaskSharedWebView] WebContent 进程终止 id=%@ activeHost=%@ attachedHost=%@ url=%@",
      id,
      activeHostId ?? "nil",
      attachedHost ?? "nil",
      targetUrl ?? "nil"
    )
    emit("onProcessTerminate", ["url": targetUrl, "activeHostId": activeHostId, "attachedHostId": attachedHost])
    // 内置本地服务页面（带 bridge 且加载 localhost/127.0.0.1）交由 JS 侧先确认本地 NWListener 就绪后再重载，
    // 避免后台回收 socket 后立即 reload() 失败导致页面僵死。
    let host = targetUrl.flatMap { URL(string: $0)?.host?.lowercased() }
    let isLocalWeb = options.bridge && (host == "localhost" || host == "127.0.0.1")
    if isLocalWeb { return }
    if webView.url != nil {
      webView.reload()
    } else if let targetUrl {
      load(url: targetUrl)
    }
  }

  // MARK: - WKUIDelegate

  // WKWebView 不实现这三个代理时 alert/confirm/prompt 不会弹出；按钮文案与 react-native-webview 一致
  func webView(
    _ webView: WKWebView,
    runJavaScriptAlertPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping () -> Void
  ) {
    let alert = UIAlertController(title: "", message: message, preferredStyle: .alert)
    alert.addAction(UIAlertAction(title: "Ok", style: .default) { _ in completionHandler() })
    present(alert) { completionHandler() }
  }

  func webView(
    _ webView: WKWebView,
    runJavaScriptConfirmPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping (Bool) -> Void
  ) {
    let alert = UIAlertController(title: "", message: message, preferredStyle: .alert)
    alert.addAction(UIAlertAction(title: "Ok", style: .default) { _ in completionHandler(true) })
    alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
    present(alert) { completionHandler(false) }
  }

  func webView(
    _ webView: WKWebView,
    runJavaScriptTextInputPanelWithPrompt prompt: String,
    defaultText: String?,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping (String?) -> Void
  ) {
    let alert = UIAlertController(title: "", message: prompt, preferredStyle: .alert)
    alert.addTextField { $0.text = defaultText }
    let ok = UIAlertAction(title: "Ok", style: .default) { [weak alert] _ in
      completionHandler(alert?.textFields?.last?.text)
    }
    alert.addAction(ok)
    alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
    alert.preferredAction = ok
    present(alert) { completionHandler(nil) }
  }

  /** 对齐 mediaCapturePermissionGrantType="grant"：网页申请相机/麦克风时直接授予（系统权限仍会单独询问） */
  @available(iOS 15.0, *)
  func webView(
    _ webView: WKWebView,
    requestMediaCapturePermissionFor origin: WKSecurityOrigin,
    initiatedByFrame frame: WKFrameInfo,
    type: WKMediaCaptureType,
    decisionHandler: @escaping (WKPermissionDecision) -> Void
  ) {
    decisionHandler(.grant)
  }

  /** 从最上层控制器弹出；找不到可用控制器时直接按取消回调，避免网页 JS 一直阻塞 */
  private func present(_ alert: UIAlertController, fallback: () -> Void) {
    guard let top = topViewController() else {
      fallback()
      return
    }
    top.present(alert, animated: true)
  }

  private func topViewController() -> UIViewController? {
    let window = UIApplication.shared.connectedScenes
      .compactMap { ($0 as? UIWindowScene)?.windows.first(where: \.isKeyWindow) }
      .first
    var top = window?.rootViewController
    while let presented = top?.presentedViewController, !presented.isBeingDismissed {
      top = presented
    }
    return top
  }

  /** target=_blank / window.open：不新建 WebView，交给 JS 处理 */
  func webView(
    _ webView: WKWebView,
    createWebViewWith configuration: WKWebViewConfiguration,
    for navigationAction: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    if let url = navigationAction.request.url?.absoluteString, !url.isEmpty {
      emit("onOpenWindow", ["targetUrl": url])
    }
    return nil
  }
}

/**
 * 键盘相关的 WKContentView 运行时调整，做法同 react-native-webview（hideKeyboardAccessoryView / keyboardDisplayRequiresUserAction）
 */
private enum KeyboardTweaks {
  private static let helperSuffix = "_SharedWebViewNoAccessory"
  private static var focusPatched = false

  /** WKWebView 里实际接收输入的 WKContentView */
  private static func contentView(of webView: WKWebView) -> UIView? {
    webView.scrollView.subviews.last { String(describing: type(of: $0)).hasPrefix("WK") }
  }

  /** 把 WKContentView 换成重写了 inputAccessoryView 的动态子类；恢复时换回父类 */
  static func hideAccessoryView(of webView: WKWebView, _ hidden: Bool) {
    guard let view = contentView(of: webView) else { return }
    let current: AnyClass = type(of: view)
    let isHelper = NSStringFromClass(current).hasSuffix(helperSuffix)
    if !hidden {
      if isHelper, let original = class_getSuperclass(current) { object_setClass(view, original) }
      return
    }
    if isHelper { return }
    let name = NSStringFromClass(current) + helperSuffix
    var helper: AnyClass? = NSClassFromString(name)
    if helper == nil, let created = objc_allocateClassPair(current, name, 0) {
      let block: @convention(block) (AnyObject) -> AnyObject? = { [weak webView] _ in
        // 同时清空 iPad 键盘上方的快捷按钮组
        webView?.inputAssistantItem.leadingBarButtonGroups = []
        webView?.inputAssistantItem.trailingBarButtonGroups = []
        return nil
      }
      class_addMethod(created, #selector(getter: UIResponder.inputAccessoryView), imp_implementationWithBlock(block), "@@:")
      objc_registerClassPair(created)
      helper = created
    }
    if let helper { object_setClass(view, helper) }
  }

  /** 让网页 focus() 也视为用户交互，从而直接弹出键盘（iOS 13+ 私有方法，参数原样透传，只改 userIsInteracting） */
  static func allowProgrammaticFocus(of webView: WKWebView) {
    if focusPatched { return }
    guard let view = contentView(of: webView) else { return }
    var cls: AnyClass = type(of: view)
    if NSStringFromClass(cls).hasSuffix(helperSuffix), let original = class_getSuperclass(cls) { cls = original }
    let selector = sel_getUid("_elementDidFocus:userIsInteracting:blurPreviousNode:activityStateChanges:userObject:")
    guard let method = class_getInstanceMethod(cls, selector) else { return }
    typealias Original = @convention(c) (AnyObject, Selector, UnsafeRawPointer?, Bool, Bool, UInt64, AnyObject?) -> Void
    let original = unsafeBitCast(method_getImplementation(method), to: Original.self)
    let block: @convention(block) (AnyObject, UnsafeRawPointer?, Bool, Bool, UInt64, AnyObject?) -> Void = {
      me, node, _, blurPrevious, changes, userObject in
      original(me, selector, node, true, blurPrevious, changes, userObject)
    }
    method_setImplementation(method, imp_implementationWithBlock(block))
    focusPatched = true
  }
}

private final class WeakScriptMessageHandler: NSObject, WKScriptMessageHandler {
  weak var target: WKScriptMessageHandler?
  init(_ target: WKScriptMessageHandler) { self.target = target }

  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    target?.userContentController(userContentController, didReceive: message)
  }
}

final class SharedWebViewHostView: ExpoView {
  private var hostId: String?
  private var snapshot: UIView?

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
  }

  /** park 上可以同时停多个 WebView，其余占位同一时间只挂一个 */
  var isPark: Bool { hostId == parkHostId }

  /** WebView 被搬走时用截图占住画面；须在仍处于窗口内时调用，否则截不到内容 */
  func showSnapshot(of webView: UIView) {
    guard webView.window != nil, let image = webView.snapshotView(afterScreenUpdates: false) else { return }
    clearSnapshot()
    image.isUserInteractionEnabled = false
    image.frame = bounds
    image.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    addSubview(image)
    snapshot = image
  }

  func clearSnapshot() {
    snapshot?.removeFromSuperview()
    snapshot = nil
  }

  func setHostId(_ id: String) {
    if hostId == id { return }
    if let old = hostId {
      SharedWebViewRegistry.shared.unregister(hostId: old, view: self)
    }
    hostId = id
    SharedWebViewRegistry.shared.register(self, hostId: id)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    for case let webView as WKWebView in subviews {
      webView.frame = bounds
    }
  }

  deinit {
    guard let id = hostId else { return }
    // deinit 期间弱引用已为 nil，先摘下挂在自己身上的 WebView，再异步注销并让它们回到 park
    subviews.filter { $0 is WKWebView }.forEach { $0.removeFromSuperview() }
    DispatchQueue.main.async {
      SharedWebViewRegistry.shared.unregister(hostId: id, view: nil)
    }
  }
}
