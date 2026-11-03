import ExpoModulesCore
import WebKit

/**
 * 全局唯一 WebView
 *
 * WebView 由 SharedWebViewManager 单例持有，不随任何 RN 组件销毁；
 * 页面只放 SharedWebViewHost 占位，setActiveHost 决定 WebView 当前挂在哪个占位上。
 * 目标占位未注册时停到 park 占位（根布局中、处于窗口内但被页面盖住），保证切路由时仍能正常渲染。
 */
public class DooTaskSharedWebViewModule: Module {
  public func definition() -> ModuleDefinition {
    Name("DooTaskSharedWebView")

    Events("onMessage", "onLoadStart", "onLoadEnd", "onUrlChange", "onOpenWindow", "onAttach")

    OnCreate {
      SharedWebViewManager.shared.emit = { [weak self] name, body in
        self?.sendEvent(name, body)
      }
    }

    AsyncFunction("load") { (url: String) in
      SharedWebViewManager.shared.load(url: url)
    }.runOnQueue(.main)

    AsyncFunction("loadHtml") { (html: String, baseUrl: String?) in
      SharedWebViewManager.shared.loadHtml(html, baseUrl: baseUrl)
    }.runOnQueue(.main)

    AsyncFunction("evaluate") { (js: String) in
      SharedWebViewManager.shared.evaluate(js)
    }.runOnQueue(.main)

    AsyncFunction("setUserAgentSuffix") { (suffix: String) in
      SharedWebViewManager.shared.setUserAgentSuffix(suffix)
    }.runOnQueue(.main)

    AsyncFunction("setDocumentStartScript") { (js: String?) in
      SharedWebViewManager.shared.setDocumentStartScript(js)
    }.runOnQueue(.main)

    AsyncFunction("reload") {
      SharedWebViewManager.shared.webView?.reload()
    }.runOnQueue(.main)

    AsyncFunction("goBack") {
      SharedWebViewManager.shared.webView?.goBack()
    }.runOnQueue(.main)

    AsyncFunction("goForward") {
      SharedWebViewManager.shared.webView?.goForward()
    }.runOnQueue(.main)

    AsyncFunction("setContentInset") { (inset: [String: Double]) in
      SharedWebViewManager.shared.setContentInset(UIEdgeInsets(
        top: inset["top"] ?? 0, left: inset["left"] ?? 0, bottom: inset["bottom"] ?? 0, right: inset["right"] ?? 0
      ))
    }.runOnQueue(.main)

    AsyncFunction("setScrollEnabled") { (enabled: Bool) in
      SharedWebViewManager.shared.setScrollEnabled(enabled)
    }.runOnQueue(.main)

    AsyncFunction("setHideKeyboardAccessoryView") { (hidden: Bool) in
      SharedWebViewManager.shared.setHideKeyboardAccessoryView(hidden)
    }.runOnQueue(.main)

    AsyncFunction("setKeyboardDisplayRequiresUserAction") { (required: Bool) in
      SharedWebViewManager.shared.setKeyboardDisplayRequiresUserAction(required)
    }.runOnQueue(.main)

    AsyncFunction("setActiveHost") { (hostId: String) in
      SharedWebViewManager.shared.setActiveHost(hostId)
    }.runOnQueue(.main)

    AsyncFunction("getState") { () -> [String: Any] in
      SharedWebViewManager.shared.state()
    }.runOnQueue(.main)

    View(SharedWebViewHostView.self) {
      Prop("hostId") { (view: SharedWebViewHostView, hostId: String) in
        view.setHostId(hostId)
      }
    }
  }
}

private let parkHostId = "__park__"
// 两个消息通道，与 Android 的 addJavascriptInterface 同名：
// ReactNativeWebView 承载 eeui 桥（沿用 react-native-webview 的对象名，注入脚本无需改动），SharedWebView 承载壳导航协议
private let channels = ["ReactNativeWebView": "bridge", "SharedWebView": "shell"]
private let bridgeShim = channels.keys.map {
  "window.\($0)={postMessage:function(m){window.webkit.messageHandlers.\($0).postMessage(String(m));}};"
}.joined()
private let webSchemes: Set<String> = ["http", "https", "about", "data", "blob", "file"]

private final class WeakHost {
  weak var view: SharedWebViewHostView?
  init(_ view: SharedWebViewHostView) { self.view = view }
}

/** 所有方法都在主线程调用 */
final class SharedWebViewManager: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate, WKHTTPCookieStoreObserver {
  static let shared = SharedWebViewManager()

  var emit: ((String, [String: Any?]) -> Void)?
  private var hosts: [String: WeakHost] = [:]
  private var activeHostId: String?
  private(set) var webView: WKWebView?
  private var userAgentSuffix: String?
  private var documentStartScript: String?
  private var urlObservation: NSKeyValueObservation?
  // 以下外观/键盘设置可能在 WebView 创建前下发，创建时补上
  private var contentInset = UIEdgeInsets.zero
  private var scrollEnabled = true
  private var hideKeyboardAccessoryView = false
  private var keyboardDisplayRequiresUserAction = true
  private var cookiesSynced = false

  private func ensureWebView() -> WKWebView {
    if let webView { return webView }
    let controller = WKUserContentController()
    // 用弱代理避免 WKUserContentController 强引用单例形成循环（单例本身常驻，主要为规范）
    for name in channels.keys {
      controller.add(WeakScriptMessageHandler(self), name: name)
    }
    let config = WKWebViewConfiguration()
    config.userContentController = controller
    config.allowsInlineMediaPlayback = true
    // 对齐 BridgeWebView：iOS 媒体播放需用户手势
    config.mediaTypesRequiringUserActionForPlayback = .all
    if let suffix = userAgentSuffix {
      config.applicationNameForUserAgent = "\(config.applicationNameForUserAgent ?? "") \(suffix)"
    }
    let created = WKWebView(frame: .zero, configuration: config)
    created.navigationDelegate = self
    created.uiDelegate = self
    created.isOpaque = false
    created.backgroundColor = .clear
    created.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    created.scrollView.bounces = false
    created.scrollView.contentInsetAdjustmentBehavior = .never
    created.allowsBackForwardNavigationGestures = false
    #if DEBUG
    if #available(iOS 16.4, *) {
      created.isInspectable = true
    }
    #endif
    urlObservation = created.observe(\.url, options: [.new]) { [weak self] view, _ in
      self?.emit?("onUrlChange", ["url": view.url?.absoluteString])
    }
    webView = created
    applyUserScripts()
    created.scrollView.contentInset = contentInset
    created.scrollView.isScrollEnabled = scrollEnabled
    if hideKeyboardAccessoryView { KeyboardTweaks.hideAccessoryView(of: created, true) }
    if !keyboardDisplayRequiresUserAction { KeyboardTweaks.allowProgrammaticFocus(of: created) }
    // 对齐 react-native-webview sharedCookiesEnabled：WebView 内的 Cookie 回写系统 Cookie 存储
    config.websiteDataStore.httpCookieStore.add(self)
    attachToActive()
    return created
  }

  func setContentInset(_ inset: UIEdgeInsets) {
    contentInset = inset
    webView?.scrollView.contentInset = inset
  }

  /** 只关手势滚动，不钉 bounds（对齐 react-native-webview 补丁行为） */
  func setScrollEnabled(_ enabled: Bool) {
    scrollEnabled = enabled
    webView?.scrollView.isScrollEnabled = enabled
  }

  func setHideKeyboardAccessoryView(_ hidden: Bool) {
    hideKeyboardAccessoryView = hidden
    if let webView { KeyboardTweaks.hideAccessoryView(of: webView, hidden) }
  }

  /** 关闭后网页 focus() 可直接弹键盘；与 react-native-webview 一样改的是 WKContentView 类方法，无法单独恢复 */
  func setKeyboardDisplayRequiresUserAction(_ required: Bool) {
    keyboardDisplayRequiresUserAction = required
    if !required, let webView { KeyboardTweaks.allowProgrammaticFocus(of: webView) }
  }

  /** UA 后缀（后端据此识别 App）；创建前设置走 applicationNameForUserAgent，创建后替换旧后缀写入 customUserAgent */
  func setUserAgentSuffix(_ suffix: String) {
    let previous = userAgentSuffix
    userAgentSuffix = suffix
    guard let webView, previous != suffix else { return }
    webView.evaluateJavaScript("navigator.userAgent") { [weak webView] result, _ in
      guard let webView, var agent = result as? String else { return }
      if let previous, let range = agent.range(of: " \(previous)", options: .backwards) {
        agent.removeSubrange(range)
      }
      webView.customUserAgent = "\(agent) \(suffix)"
    }
  }

  /** 文档开始脚本（eeui 桥，仅主框架）；只替换 WKUserScript，消息通道保持不动，替换期间的桥接调用不会丢 */
  func setDocumentStartScript(_ js: String?) {
    documentStartScript = js
    applyUserScripts()
  }

  private func applyUserScripts() {
    guard let controller = webView?.configuration.userContentController else { return }
    controller.removeAllUserScripts()
    controller.addUserScript(WKUserScript(source: bridgeShim, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    if let js = documentStartScript, !js.isEmpty {
      controller.addUserScript(WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }
  }

  func load(url: String) {
    guard let target = URL(string: url) else { return }
    let view = ensureWebView()
    if cookiesSynced {
      view.load(URLRequest(url: target))
      return
    }
    // 首次加载前把系统 Cookie 写入 WebView（对齐 react-native-webview sharedCookiesEnabled）
    cookiesSynced = true
    let store = view.configuration.websiteDataStore.httpCookieStore
    let group = DispatchGroup()
    for cookie in HTTPCookieStorage.shared.cookies ?? [] {
      group.enter()
      store.setCookie(cookie) { group.leave() }
    }
    group.notify(queue: .main) { [weak view] in
      view?.load(URLRequest(url: target))
    }
  }

  func loadHtml(_ html: String, baseUrl: String?) {
    ensureWebView().loadHTMLString(html, baseURL: baseUrl.flatMap { URL(string: $0) })
  }

  func evaluate(_ js: String) {
    webView?.evaluateJavaScript(js, completionHandler: nil)
  }

  func setActiveHost(_ hostId: String) {
    activeHostId = hostId
    attachToActive()
  }

  func register(_ view: SharedWebViewHostView, hostId: String) {
    hosts[hostId] = WeakHost(view)
    attachToActive()
  }

  /** 占位注销（换 id 或销毁）；WebView 正挂在它上面时退回 park */
  func unregister(hostId: String, view: SharedWebViewHostView?) {
    if let current = hosts[hostId], current.view == nil || current.view === view {
      hosts.removeValue(forKey: hostId)
    }
    if let webView, let view, webView.superview === view {
      webView.removeFromSuperview()
    }
    attachToActive()
  }

  private func targetHost() -> (String, SharedWebViewHostView)? {
    if let id = activeHostId, let view = hosts[id]?.view { return (id, view) }
    if let view = hosts[parkHostId]?.view { return (parkHostId, view) }
    return nil
  }

  private func attachToActive() {
    guard let webView, let target = targetHost() else { return }
    let (hostId, host) = target
    if webView.superview === host { return }
    // 从 H5 层搬走时留截图占住画面：返回（含侧滑）时下层页面先露出来，WebView 要等出栈后才搬回
    if let from = webView.superview as? SharedWebViewHostView, !from.isPark {
      from.showSnapshot(of: webView)
    }
    webView.removeFromSuperview()
    host.clearSnapshot()
    webView.frame = host.bounds
    host.addSubview(webView)
    emit?("onAttach", ["hostId": hostId])
  }

  func state() -> [String: Any] {
    let attached = hosts.first(where: { $0.value.view != nil && $0.value.view === webView?.superview })?.key
    return [
      "created": webView != nil,
      "activeHostId": activeHostId ?? NSNull(),
      "attachedHostId": attached ?? NSNull(),
      "hosts": Array(hosts.keys),
    ]
  }

  // MARK: - WKScriptMessageHandler

  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    emit?("onMessage", [
      "data": message.body as? String ?? String(describing: message.body),
      "channel": channels[message.name] ?? "bridge",
    ])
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
    emit?("onLoadStart", ["url": webView.url?.absoluteString])
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    emit?("onLoadEnd", ["url": webView.url?.absoluteString, "success": true])
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    emit?("onLoadEnd", ["url": webView.url?.absoluteString, "success": false])
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    emit?("onLoadEnd", ["url": webView.url?.absoluteString, "success": false])
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    webView.reload()
  }

  // MARK: - WKHTTPCookieStoreObserver

  func cookiesDidChange(in cookieStore: WKHTTPCookieStore) {
    cookieStore.getAllCookies { cookies in
      cookies.forEach { HTTPCookieStorage.shared.setCookie($0) }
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

  /** target=_blank / window.open：不新建 WebView，交给 JS 转 __onCreateTarget */
  func webView(
    _ webView: WKWebView,
    createWebViewWith configuration: WKWebViewConfiguration,
    for navigationAction: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    if let url = navigationAction.request.url?.absoluteString, !url.isEmpty {
      emit?("onOpenWindow", ["targetUrl": url])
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

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
  }

  private var snapshot: UIView?

  var isPark: Bool { hostId == parkHostId }

  /** WebView 被搬走时用截图占住画面；须在仍处于窗口内时调用，否则截不到内容 */
  func showSnapshot(of webView: UIView) {
    guard webView.window != nil, let image = webView.snapshotView(afterScreenUpdates: false) else { return }
    clearSnapshot()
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
      SharedWebViewManager.shared.unregister(hostId: old, view: self)
    }
    hostId = id
    SharedWebViewManager.shared.register(self, hostId: id)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    if let webView = SharedWebViewManager.shared.webView, webView.superview === self {
      webView.frame = bounds
    }
  }

  deinit {
    guard let id = hostId else { return }
    let manager = SharedWebViewManager.shared
    // deinit 期间弱引用已为 nil，只能按 superview 判断 WebView 是否挂在自己身上
    let holding = manager.webView?.superview === self
    DispatchQueue.main.async {
      manager.unregister(hostId: id, view: nil)
    }
    if holding {
      manager.webView?.removeFromSuperview()
    }
  }
}
