import AppKit
import WebKit

let configuredPort = Int(ProcessInfo.processInfo.environment["RELAYWRIGHT_PORT"] ?? "") ?? 4399
let port = (1024...65535).contains(configuredPort) ? configuredPort : 4399
let local = URL(string: "http://127.0.0.1:\(port)")!

@main
final class Workbench: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate,
  NSWindowDelegate, WKScriptMessageHandler, WKScriptMessageHandlerWithReply
{
  var window: NSWindow!
  var web: WKWebView!
  var server: Process?
  var attempts = 0
  var useChinese =
    ((UserDefaults.standard.string(forKey: "language") ?? Locale.preferredLanguages.first ?? "en")
      .hasPrefix("zh"))
  func text(_ en: String, _ zh: String) -> String { useChinese ? zh : en }
  func userContentController(
    _ userContentController: WKUserContentController, didReceive message: WKScriptMessage
  ) {
    guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.host == "127.0.0.1",
      let language = message.body as? String, ["en", "zh"].contains(language)
    else { return }
    useChinese = language == "zh"
    UserDefaults.standard.set(language, forKey: "language")
    updateMenu()
    window.title = text("Relaywright · Engineering workbench", "Relaywright · 研发工作台")
  }
  func userContentController(
    _ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
    replyHandler: @escaping (Any?, String?) -> Void
  ) {
    guard message.frameInfo.isMainFrame,
      message.frameInfo.securityOrigin.host == "127.0.0.1",
      message.frameInfo.securityOrigin.port == port
    else {
      replyHandler(nil, "Invalid origin")
      return
    }
    if message.name == "linearBrowser" {
      guard let address = message.body as? String, let url = URL(string: address),
        url.scheme == "https", ["mcp.linear.app", "linear.app"].contains(url.host ?? ""),
        url.user == nil, url.password == nil,
        let chrome = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.google.Chrome")
      else { replyHandler(nil, "Unable to open Linear in Chrome"); return }
      NSWorkspace.shared.open([url], withApplicationAt: chrome, configuration: NSWorkspace.OpenConfiguration()) { _, error in
        replyHandler(error == nil ? true : nil, error?.localizedDescription)
      }
      return
    }
    guard message.name == "directory" else { replyHandler(nil, "Unknown action"); return }
    let panel = NSOpenPanel()
    panel.canChooseDirectories = true
    panel.canChooseFiles = false
    panel.beginSheetModal(for: window) { result in
      replyHandler(result == .OK ? panel.url?.path : nil, nil)
    }
  }
  static func main() {
    let app = NSApplication.shared
    let delegate = Workbench()
    app.delegate = delegate
    app.setActivationPolicy(.regular)
    withExtendedLifetime(delegate) { app.run() }
  }
  func updateMenu() {
    let menu = NSMenu()
    let appMenu = NSMenu()
    appMenu.addItem(
      withTitle: text("Quit Relaywright", "退出 Relaywright"),
      action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
    let first = NSMenuItem()
    first.submenu = appMenu
    menu.addItem(first)
    let edit = NSMenu(title: text("Edit", "编辑"))
    for (title, action, key) in [
      (text("Undo", "撤销"), "undo:", "z"), (text("Cut", "剪切"), "cut:", "x"),
      (text("Copy", "复制"), "copy:", "c"), (text("Paste", "粘贴"), "paste:", "v"),
      (text("Select all", "全选"), "selectAll:", "a"),
    ] {
      edit.addItem(withTitle: title, action: NSSelectorFromString(action), keyEquivalent: key)
    }
    let editItem = NSMenuItem()
    editItem.submenu = edit
    menu.addItem(editItem)
    NSApp.mainMenu = menu
  }
  func applicationDidFinishLaunching(_ notification: Notification) {
    updateMenu()
    window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 1300, height: 840),
      styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false
    )
    window.title = text("Relaywright · Engineering workbench", "Relaywright · 研发工作台")
    window.minSize = NSSize(width: 600, height: 440)
    window.setFrameAutosaveName("RelaywrightWorkspace")
    window.center()
    window.delegate = self
    let configuration = WKWebViewConfiguration()
    configuration.userContentController.add(self, name: "locale")
    configuration.userContentController.addScriptMessageHandler(
      self, contentWorld: .page, name: "directory")
    configuration.userContentController.addScriptMessageHandler(
      self, contentWorld: .page, name: "linearBrowser")
    web = WKWebView(frame: .zero, configuration: configuration)
    web.navigationDelegate = self
    web.uiDelegate = self
    web.allowsBackForwardNavigationGestures = true
    window.contentView = web
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    connect()
  }
  func connect() {
    var request = URLRequest(url: local.appendingPathComponent("health"))
    request.timeoutInterval = 1
    URLSession.shared.dataTask(with: request) { data, _, _ in
      let json = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
      DispatchQueue.main.async {
        if json?["app"] as? String == "relaywright" {
          self.web.load(URLRequest(url: local))
          return
        }
        if self.attempts == 0 { self.startServer() }
        self.attempts += 1
        if self.attempts < 35 {
          DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { self.connect() }
        } else {
          let alert = NSAlert()
          alert.messageText = self.text("The local service could not start", "本机工作台未能启动")
          alert.informativeText = self.text(
            "Check that port 4399 is free and your project directory is accessible.",
            "请确认 4399 端口可用，且项目目录可访问。")
          alert.addButton(withTitle: self.text("Retry", "重试"))
          alert.addButton(withTitle: self.text("Quit", "退出"))
          if alert.runModal() == .alertFirstButtonReturn {
            self.attempts = 0
            self.connect()
          } else {
            NSApp.terminate(nil)
          }
        }
      }
    }.resume()
  }
  func startServer() {
    guard let resource = Bundle.main.resourceURL else { return }
    let root = resource.appendingPathComponent("app")
    let process = Process()
    process.executableURL = resource.appendingPathComponent("runtime/node")
    process.currentDirectoryURL = root
    process.environment = ProcessInfo.processInfo.environment.merging(["PORT": String(port)]) {
      _, new in new
    }
    process.arguments = [root.appendingPathComponent("server.mjs").path]
    process.standardOutput = FileHandle.nullDevice
    process.standardError = FileHandle.nullDevice
    do {
      try process.run()
      self.server = process
    } catch {}
  }
  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool
  {
    window.makeKeyAndOrderFront(nil)
    return true
  }
  func application(_ application: NSApplication, open urls: [URL]) {
    guard urls.contains(where: { $0.absoluteString == "relaywright://connections" }) else { return }
    window?.makeKeyAndOrderFront(nil)
    application.activate(ignoringOtherApps: true)
    web?.evaluateJavaScript("window.dispatchEvent(new Event('focus'))")
  }
  func windowShouldClose(_ sender: NSWindow) -> Bool {
    sender.orderOut(nil)
    return false
  }
  func applicationWillTerminate(_ notification: Notification) {
    if let owned = server, owned.isRunning { kill(owned.processIdentifier, SIGHUP) }
  }
  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    guard ProcessInfo.processInfo.arguments.contains("--smoke-test"),
      webView.url?.host == local.host
    else { return }
    checkPage(30)
  }
  func checkPage(_ remaining: Int) {
    let script =
      "Boolean(document.querySelector('main h1') && document.querySelector('#language') && window.webkit.messageHandlers.directory)"
    web.evaluateJavaScript(script) { result, error in
      if result as? Bool == true {
        guard let path = ProcessInfo.processInfo.environment["RELAYWRIGHT_SMOKE_SNAPSHOT"] else {
          print("Relaywright WKWebView ready")
          NSApp.terminate(nil)
          return
        }
        let config = WKSnapshotConfiguration()
        config.afterScreenUpdates = true
        self.web.takeSnapshot(with: config) { image, _ in
          guard let tiff = image?.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
            let png = rep.representation(using: .png, properties: [:])
          else {
            if let owned = self.server, owned.isRunning { owned.terminate() }
            exit(1)
          }
          do {
            try png.write(to: URL(fileURLWithPath: path))
            print("Relaywright WKWebView ready")
            NSApp.terminate(nil)
          } catch {
            if let owned = self.server, owned.isRunning { owned.terminate() }
            exit(1)
          }
        }
      } else if remaining > 0 {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { self.checkPage(remaining - 1) }
      } else {
        if let owned = self.server, owned.isRunning { owned.terminate() }
        FileHandle.standardError.write(Data("WKWebView UI did not load\n".utf8))
        exit(1)
      }
    }
  }
  func inChrome(_ url: URL) {
    guard ["https", "http"].contains(url.scheme?.lowercased() ?? ""),
      let chrome = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.google.Chrome")
    else { return }
    NSWorkspace.shared.open(
      [url], withApplicationAt: chrome, configuration: NSWorkspace.OpenConfiguration())
  }
  func webView(
    _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    guard let url = action.request.url else {
      decisionHandler(.cancel)
      return
    }
    let own = url.scheme == "http" && url.host == local.host && url.port == local.port
    if own || url.absoluteString == "about:blank" {
      decisionHandler(.allow)
      return
    }
    if action.navigationType == .linkActivated && action.sourceFrame.isMainFrame { inChrome(url) }
    decisionHandler(.cancel)
  }
  func webView(
    _ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
    for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    if navigationAction.sourceFrame.isMainFrame, let url = navigationAction.request.url {
      inChrome(url)
    }
    return nil
  }
  func webView(
    _ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
    initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void
  ) {
    guard frame.isMainFrame else {
      completionHandler(nil)
      return
    }
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    panel.canChooseDirectories = false
    panel.beginSheetModal(for: window) { response in
      completionHandler(response == .OK ? panel.urls : nil)
    }
  }
}
