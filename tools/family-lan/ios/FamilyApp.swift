import UIKit
import WebKit
import Security

// Separate bundle identifier from the old local-only trial. This app uses
// the same family server, pairing step and child-scoped API as Android.
@main
final class FamilyApp: UIResponder, UIApplicationDelegate {
    var window: UIWindow?

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let window = UIWindow(frame: UIScreen.main.bounds)
        window.rootViewController = FamilyView()
        window.makeKeyAndVisible()
        self.window = window
        return true
    }
}

final class FamilyView: UIViewController, WKNavigationDelegate, WKUIDelegate {
    private var web: WKWebView?
    private var observer: NSKeyValueObservation?
    private var host = ""
    private var port = Bundle.main.object(forInfoDictionaryKey: "WQPort") as? Int ?? 5944
    private var attemptedAddress = ""
    private var lastAcceptedHost = ""
    private var lastAcceptedPort = 0
    private let initial = Bundle.main.object(forInfoDictionaryKey: "WQHost") as? String ?? ""
    private var inRoom = false
    private var opened = false
    private let help = UIButton(type: .system)
    private let connectionNotice = UILabel()
    private var bookTop: NSLayoutConstraint?
    private let background = UIColor(red: 1, green: 0.976, blue: 0.937, alpha: 1)
    private let pine = UIColor(red: 0.06, green: 0.32, blue: 0.27, alpha: 1)

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
        return inRoom ? .allButUpsideDown : .portrait
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = background
        help.setTitle("家庭联调  ·  更换电脑地址", for: .normal)
        help.setTitleColor(pine, for: .normal)
        help.titleLabel?.font = .preferredFont(forTextStyle: .footnote)
        help.titleLabel?.adjustsFontForContentSizeCategory = true
        help.titleLabel?.numberOfLines = 0
        help.titleLabel?.textAlignment = .center
        connectionNotice.adjustsFontForContentSizeCategory = true
        help.addTarget(self, action: #selector(editAddress), for: .touchUpInside)
        help.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(help)
        connectionNotice.font = .preferredFont(forTextStyle: .body)
        connectionNotice.textColor = pine
        connectionNotice.numberOfLines = 0
        connectionNotice.textAlignment = .center
        connectionNotice.text = "请在上方填写家庭电脑地址"
        connectionNotice.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(connectionNotice)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            help.topAnchor.constraint(equalTo: safe.topAnchor),
            help.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            help.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            help.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
            connectionNotice.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 24),
            connectionNotice.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -24),
            connectionNotice.centerYAnchor.constraint(equalTo: safe.centerYAnchor)
        ])
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if !opened {
            opened = true
            if let ip = UserDefaults.standard.string(forKey: "family-ip"), Self.isPrivate(ip) {
                let savedPort=UserDefaults.standard.integer(forKey: "family-port")
                if (1025...65535).contains(savedPort) { port=savedPort }
                connect(ip)
            } else {
                editAddress()
            }
        }
    }

    static func isPrivate(_ address: String) -> Bool {
        let values = address.split(separator: ".", omittingEmptySubsequences: false)
        guard values.count == 4 else { return false }
        let bytes = values.compactMap { UInt8($0) }
        guard bytes.count == 4, bytes.map({ String($0) }).joined(separator: ".") == address else { return false }
        return bytes[0] == 10 || (bytes[0] == 192 && bytes[1] == 168) ||
            (bytes[0] == 172 && (16...31).contains(bytes[1]))
    }

    private func parsed(_ value:String) -> (String,Int)? {
        let raw=value.trimmingCharacters(in:.whitespacesAndNewlines)
        guard let parts=URLComponents(string:raw.contains("://") ? raw : "https://"+raw),
              parts.scheme=="https", let ip=parts.host, Self.isPrivate(ip),
              parts.user==nil,parts.password==nil,parts.query==nil,parts.fragment==nil,
              parts.path=="" || parts.path=="/", (1025...65535).contains(parts.port ?? port) else { return nil }
        return (ip,parts.port ?? port)
    }

    @objc private func editAddress() {
        ask("和电脑连同一个 Wi-Fi。可粘贴家庭电脑的完整 HTTPS 地址或填写 IPv4 和端口。换地址前请先在原设备确认已同步。")
    }

    private func ask(_ message: String) {
        guard presentedViewController == nil else { return }
        let dialog = UIAlertController(title: "连接家庭电脑", message: message, preferredStyle: .alert)
        let suggested = attemptedAddress.isEmpty ? (host.isEmpty ? initial : host) + ":" + String(port) : attemptedAddress
        dialog.addTextField { input in
            input.text = suggested
            input.accessibilityLabel = "电脑的 IPv4 地址"
            input.keyboardType = .URL
            input.autocorrectionType = .no
            input.autocapitalizationType = .none
            input.clearButtonMode = .whileEditing
        }
        let submit=UIAlertAction(title:"连接",style:.default) { [weak self, weak dialog] _ in
            guard let self=self,let text=dialog?.textFields?.first?.text,let (ip,chosenPort)=self.parsed(text) else {return}
            self.attemptedAddress=text
            self.port=chosenPort
            self.connect(ip)
        }
        if let field=dialog.textFields?.first {
            let check:()->Void = { [weak self, weak field, weak dialog, weak submit] in
                let valid=self?.parsed(field?.text ?? "") != nil
                submit?.isEnabled=valid
                dialog?.message=valid ? message : "请在这里核对局域网地址和端口，例如 192.168.1.20:5944。"
            }
            field.addAction(UIAction { _ in check() }, for:.editingChanged)
            check()
        }
        dialog.addAction(submit)
        dialog.addAction(UIAlertAction(title: "取消", style: .cancel))
        present(dialog, animated: true)
    }

    private func setRoom(_ value: Bool) {
        guard inRoom != value else { return }
        inRoom = value
        help.isHidden = value
        bookTop?.isActive=false
        if let browser=web {
            if value {
                DispatchQueue.main.asyncAfter(deadline:.now()+12){ [weak self,weak browser] in
                    guard let self=self,let browser=browser,self.web===browser,self.inRoom,self.view.window != nil else{return}
                    browser.evaluateJavaScript("!!document.querySelector('.room-page iframe')") { [weak self,weak browser] result,error in
                        guard let self=self,self.web===browser,self.inRoom else{return}
                        if error != nil || (result as? Bool) != true {
                            self.setRoom(false)
                            self.connectionNotice.text="小屋正在恢复。可从上方更换电脑地址。"
                            self.connectionNotice.isHidden=false
                        }
                    }
                }
            }
            let edge=value ? view.safeAreaLayoutGuide.topAnchor : help.bottomAnchor
            bookTop=browser.topAnchor.constraint(equalTo:edge)
            bookTop?.isActive=true
        }
        setNeedsUpdateOfSupportedInterfaceOrientations()
        if !value { view.window?.windowScene?.requestGeometryUpdate(.iOS(interfaceOrientations: .portrait)) }
    }

    private func connect(_ ip: String) {
        guard Self.isPrivate(ip), (1025...65535).contains(port),
              let target = URL(string: "https://\(ip):\(port)/") else { return }
        host = ip
        lastAcceptedHost = ""
        lastAcceptedPort = 0
        observer = nil
        web?.navigationDelegate = nil
        web?.stopLoading()
        web?.removeFromSuperview()
        setRoom(false)
        let settings = WKWebViewConfiguration()
        settings.preferences.javaScriptCanOpenWindowsAutomatically = false
        settings.allowsInlineMediaPlayback = true
        settings.mediaTypesRequiringUserActionForPlayback = []
        let browser = WKWebView(frame: .zero, configuration: settings)
        web = browser
        browser.navigationDelegate = self
        browser.uiDelegate = self
        browser.scrollView.contentInsetAdjustmentBehavior = .never
        browser.scrollView.bounces = false
        browser.translatesAutoresizingMaskIntoConstraints = false
        view.insertSubview(browser, belowSubview: help)
        let safe = view.safeAreaLayoutGuide
        let top = browser.topAnchor.constraint(equalTo: help.bottomAnchor)
        bookTop = top
        NSLayoutConstraint.activate([top, browser.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            browser.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            browser.bottomAnchor.constraint(equalTo: safe.bottomAnchor)])
        observer = browser.observe(\.url, options: [.new]) { [weak self] observed, _ in
            DispatchQueue.main.async {
                guard let self = self, self.web === observed, let url = observed.url, self.ours(url) else { return }
                let route = url.fragment?.split(separator: "?").first
                self.setRoom(route == "/pages/room/index")
            }
        }
        view.bringSubviewToFront(connectionNotice)
        connectionNotice.text = "正在连接家庭电脑…"
        connectionNotice.isHidden = false
        DispatchQueue.main.asyncAfter(deadline: .now() + 6) { [weak self, weak browser] in
            guard let self = self, let browser = browser, self.web === browser,
                  !self.connectionNotice.isHidden, browser.isLoading else { return }
            self.connectionNotice.text = "还没连上电脑。请确认家庭联调已启动，或点上方按钮重新连接。"
        }
        browser.load(URLRequest(url: target, timeoutInterval: 20))
    }

    private func ours(_ url: URL) -> Bool {
        url.scheme == "https" && url.host == host && url.port == port && url.user == nil && url.password == nil
    }

    // Only this app trusts this installation's public CA. The certificate
    // still has to pass chain, host name, expiry and TLS server validation.
    func webView(_ webView: WKWebView, didReceive challenge: URLAuthenticationChallenge,
                 completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        let space = challenge.protectionSpace
        guard webView === web, space.authenticationMethod == NSURLAuthenticationMethodServerTrust,
              space.host == host, space.port == port, challenge.previousFailureCount == 0,
              let trust = space.serverTrust,
              let file = Bundle.main.url(forResource: "Family", withExtension: "cer"),
              let bytes = try? Data(contentsOf: file),
              let anchor = SecCertificateCreateWithData(nil, bytes as CFData),
              SecTrustSetPolicies(trust, SecPolicyCreateSSL(true, host as CFString)) == errSecSuccess,
              SecTrustSetAnchorCertificates(trust, [anchor] as CFArray) == errSecSuccess,
              SecTrustSetAnchorCertificatesOnly(trust, true) == errSecSuccess,
              SecTrustSetNetworkFetchAllowed(trust, false) == errSecSuccess,
              SecTrustEvaluateWithError(trust, nil) else {
            completionHandler(.cancelAuthenticationChallenge, nil)
            return
        }
        completionHandler(.useCredential, URLCredential(trust: trust))
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard webView === web, let url = action.request.url else { decisionHandler(.cancel); return }
        if ours(url), let frame = action.targetFrame, !frame.isMainFrame || ["/","/connect","/index.html"].contains(url.path) {
            decisionHandler(.allow)
            return
        }
        if url.absoluteString == "about:blank", action.targetFrame?.isMainFrame == false {
            decisionHandler(.allow)
            return
        }
        decisionHandler(.cancel)
        guard let source = action.sourceFrame.request.url, ours(source), presentedViewController == nil,
              let prefix=["data:image/jpeg;base64,","data:image/png;base64,","data:application/json;base64,"].first(where:{url.absoluteString.hasPrefix($0)}) else {return}
        let archive=prefix.contains("application/json")
        guard url.absoluteString.utf8.count < (archive ? 11200000 : 2200000),
              let bytes=Data(base64Encoded:String(url.absoluteString.dropFirst(prefix.count))) else {return}
        let share:UIActivityViewController
        if archive {
            guard source.path.hasPrefix("/room/"),
                  let root=(try? JSONSerialization.jsonObject(with:bytes)) as? [String:Any],
                  root["format"] as? String=="pet-estate-save", root["profile"] != nil, root["estate"] != nil else {return}
            let file=FileManager.default.temporaryDirectory.appendingPathComponent("WordQuest-"+UUID().uuidString+".json")
            do {try bytes.write(to:file,options:[.atomic,.completeFileProtection])} catch {return}
            share=UIActivityViewController(activityItems:[file],applicationActivities:nil)
            share.completionWithItemsHandler={_,_,_,_ in try? FileManager.default.removeItem(at:file)}
        } else {
            guard let image=UIImage(data:bytes) else{return}
            share=UIActivityViewController(activityItems:[image],applicationActivities:nil)
        }
        share.popoverPresentationController?.sourceView = view
        share.popoverPresentationController?.sourceRect = view.bounds
        present(share, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard webView === web, let source = frame.request.url, ours(source),
              view.window != nil, presentedViewController == nil else { completionHandler(false); return }
        let dialog = UIAlertController(title: "单词闯关", message: message, preferredStyle: .alert)
        dialog.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in completionHandler(false) })
        dialog.addAction(UIAlertAction(title: "确定", style: .default) { [weak self, weak webView] _ in
            guard let self = self, let webView = webView else { completionHandler(false); return }
            completionHandler(self.web === webView && self.ours(source))
        })
        present(dialog, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        guard webView === web, let source = frame.request.url, ours(source),
              view.window != nil, presentedViewController == nil else { completionHandler(); return }
        let dialog = UIAlertController(title: "单词闯关", message: message, preferredStyle: .alert)
        dialog.addAction(UIAlertAction(title: "知道了", style: .default) { _ in completionHandler() })
        present(dialog, animated: true)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy)->Void) {
        guard webView===web else {decisionHandler(.cancel);return}
        if response.isForMainFrame {
            guard let http=response.response as? HTTPURLResponse,
                  let url=http.url,ours(url),(200...299).contains(http.statusCode),
                  http.mimeType=="text/html",response.canShowMIMEType else {
                decisionHandler(.cancel)
                reportConnectionFailure("电脑没能返回学习页面。请检查地址后重试。")
                return
            }
            lastAcceptedHost=host
            lastAcceptedPort=port
        }
        decisionHandler(.allow)
    }
    private func reportConnectionFailure(_ text:String) {
        setRoom(false)
        connectionNotice.text=text
        connectionNotice.isHidden=false
        view.bringSubviewToFront(connectionNotice)
        ask(text)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if webView === web, let url = webView.url, ours(url), lastAcceptedHost==host, lastAcceptedPort==port {
            connectionNotice.isHidden = true
            UserDefaults.standard.set(host, forKey:"family-ip")
            UserDefaults.standard.set(port,forKey:"family-port")
        }
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        guard web === webView, (error as NSError).code != NSURLErrorCancelled else { return }
        reportConnectionFailure("暂时无法验证或连接家庭电脑。请检查 Wi-Fi、家庭联调地址和安装包。请勿在其他页面输入密码。")
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        self.webView(webView, didFailProvisionalNavigation: navigation, withError: error)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        guard web === webView else { return }
        reportConnectionFailure("页面被系统回收了，可以重新打开并接着上次同步的进度学习。")
    }
}
