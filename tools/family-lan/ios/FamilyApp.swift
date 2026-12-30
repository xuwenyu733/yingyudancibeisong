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
        // Only the previous process can have left a pending share at launch.
        let manager = FileManager.default
        let keys: Set<URLResourceKey> = [.isRegularFileKey, .isSymbolicLinkKey]
        let items = try? manager.contentsOfDirectory(at: manager.temporaryDirectory, includingPropertiesForKeys: Array(keys))
        for file in items ?? [] {
            let name = file.lastPathComponent
            guard name.hasPrefix("WordQuest-"), name.hasSuffix(".json"),
                  let id = UUID(uuidString: String(name.dropFirst("WordQuest-".count).dropLast(5))),
                  name == "WordQuest-" + id.uuidString + ".json",
                  let values = try? file.resourceValues(forKeys: keys),
                  values.isRegularFile == true, values.isSymbolicLink == false else {continue}
            try? manager.removeItem(at: file)
        }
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
    private let connectionNotice = UITextView()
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
        help.accessibilityIdentifier = "family.settings"
        help.setTitleColor(pine, for: .normal)
        help.titleLabel?.font = .preferredFont(forTextStyle: .footnote)
        help.titleLabel?.adjustsFontForContentSizeCategory = true
        help.titleLabel?.numberOfLines = 0
        help.titleLabel?.lineBreakMode = .byWordWrapping
        help.titleLabel?.setContentCompressionResistancePriority(.required,for:.vertical)
        help.titleLabel?.textAlignment = .center
        connectionNotice.adjustsFontForContentSizeCategory = true
        help.addTarget(self, action: #selector(editAddress), for: .touchUpInside)
        help.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(help)
        connectionNotice.font = .preferredFont(forTextStyle: .body)
        connectionNotice.textColor = pine
        connectionNotice.isEditable = false
        connectionNotice.isSelectable = false
        connectionNotice.backgroundColor = background
        connectionNotice.contentInsetAdjustmentBehavior = .never
        connectionNotice.textContainerInset = UIEdgeInsets(top:20, left:5, bottom:20, right:5)
        connectionNotice.accessibilityIdentifier = "family.status"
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
            connectionNotice.topAnchor.constraint(equalTo: help.bottomAnchor, constant: 8),
            connectionNotice.bottomAnchor.constraint(equalTo: safe.bottomAnchor)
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
              parts.scheme?.lowercased()=="https", let ip=parts.host, Self.isPrivate(ip),
              !raw.hasSuffix(":"),!raw.hasSuffix(":/"),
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
            input.accessibilityLabel = "家庭电脑地址和端口"
            input.accessibilityIdentifier = "family.address"
            input.adjustsFontForContentSizeCategory = true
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
        let previous=UserDefaults.standard.string(forKey:"family-ip") ?? ""
        let previousPort=UserDefaults.standard.integer(forKey:"family-port")
        if Self.isPrivate(previous), (1025...65535).contains(previousPort),
           suggested != previous+":"+String(previousPort) {
            dialog.addAction(UIAlertAction(title:"连接上次地址 \(previous):\(previousPort)",style:.default){[weak self] _ in
                guard let self=self else{return}
                self.attemptedAddress=previous+":"+String(previousPort)
                self.port=previousPort
                self.connect(previous)
            })
        }
        dialog.addAction(UIAlertAction(title: "取消", style: .cancel))
        present(dialog, animated: true)
    }

    private var roomGeneration = 0
    private var documentGeneration = 0

    private func showAddressBar(_ visible: Bool) {
        guard let browser=web else { help.isHidden = !visible; return }
        if help.isHidden == (!visible) && bookTop?.isActive == true {return}
        help.isHidden = !visible
        bookTop?.isActive=false
        let edge=visible ? help.bottomAnchor : view.safeAreaLayoutGuide.topAnchor
        bookTop=browser.topAnchor.constraint(equalTo:edge)
        bookTop?.isActive=true
    }

    private func checkRoom(_ browser:WKWebView, generation:Int) {
        guard generation==roomGeneration, web===browser, inRoom, view.window != nil else{return}
        // A frame may exist before the first authenticated room response.
        // Restore the address button if the page cannot answer at all.
        var received=false
        DispatchQueue.main.asyncAfter(deadline:.now()+2){[weak self,weak browser] in
            guard let self=self, self.web===browser, self.roomGeneration==generation, !received else{return}
            self.showAddressBar(true)
        }
        let check="!!document.querySelector('.room-page[data-entry-state=ready] iframe')"
        browser.evaluateJavaScript(check) { [weak self,weak browser] result,_ in
            guard let self=self,let browser=browser,self.web===browser,self.roomGeneration==generation,self.inRoom else{return}
            received=true
            let ready = (result as? Bool)==true
            self.showAddressBar(!ready)
            if !ready {
                DispatchQueue.main.asyncAfter(deadline:.now()+5){[weak self,weak browser] in
                    if let browser=browser {self?.checkRoom(browser,generation:generation)}
                }
            }
        }
    }

    private func setRoom(_ value: Bool) {
        guard inRoom != value else { return }
        inRoom = value
        roomGeneration += 1
        let generation=roomGeneration
        showAddressBar(!value)
        if value, let browser=web {
            DispatchQueue.main.asyncAfter(deadline:.now()+12){[weak self,weak browser] in
                if let browser=browser {self?.checkRoom(browser,generation:generation)}
            }
        }
        setNeedsUpdateOfSupportedInterfaceOrientations()
        if !value && traitCollection.userInterfaceIdiom != .pad {
            view.window?.windowScene?.requestGeometryUpdate(.iOS(interfaceOrientations: .portrait))
        }
    }

    private func connect(_ ip: String) {
        guard Self.isPrivate(ip), (1025...65535).contains(port),
              let target = URL(string: "https://\(ip):\(port)/") else { return }
        host = ip
        lastAcceptedHost = ""
        lastAcceptedPort = 0
        observer = nil
        documentGeneration += 1
        web?.navigationDelegate = nil
        web?.uiDelegate = nil
        web?.stopLoading()
        setRoom(false)
        bookTop?.isActive=false
        bookTop=nil
        web?.removeFromSuperview()
        web=nil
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

    private func exportFeedback(_ message:String) {
        // Do not replace the connection notice or cover a newly opened sheet.
        guard view.window != nil else {return}
        UIAccessibility.post(notification:.announcement, argument:message)
        let notice=UILabel()
        notice.text=message
        notice.textColor = .white
        notice.backgroundColor = pine
        notice.textAlignment = .center
        notice.numberOfLines = 0
        notice.font = .preferredFont(forTextStyle:.body)
        notice.adjustsFontForContentSizeCategory = true
        notice.translatesAutoresizingMaskIntoConstraints=false
        view.addSubview(notice)
        let safe=view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            notice.leadingAnchor.constraint(equalTo:safe.leadingAnchor),
            notice.trailingAnchor.constraint(equalTo:safe.trailingAnchor),
            notice.heightAnchor.constraint(greaterThanOrEqualToConstant:44),
            notice.bottomAnchor.constraint(equalTo:safe.bottomAnchor)
        ])
        DispatchQueue.main.asyncAfter(deadline:.now()+4){notice.removeFromSuperview()}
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
        let room=source.path.hasPrefix("/room/") && inRoom
        let report=action.sourceFrame.isMainFrame && webView.url?.fragment?.split(separator:"?").first=="/pages/report/index"
        guard room || (report && prefix.hasPrefix("data:image/png;")) else {return}
        guard url.absoluteString.utf8.count < (archive ? 11200000 : 2200000),
              let bytes=Data(base64Encoded:String(url.absoluteString.dropFirst(prefix.count))) else {
            exportFeedback("文件没有生成，请重新导出。");return
        }
        let share:UIActivityViewController
        var temporary:URL?
        if archive {
            guard bytes.count <= 8 * 1024 * 1024, source.path.hasPrefix("/room/"),
                  let root=(try? JSONSerialization.jsonObject(with:bytes)) as? [String:Any],
                  root["format"] as? String=="pet-estate-save", root["profile"] is [String:Any], root["estate"] is [String:Any] else {
                exportFeedback("小屋备份格式不完整，请重新导出。");return
            }
            let file=FileManager.default.temporaryDirectory.appendingPathComponent("WordQuest-"+UUID().uuidString+".json")
            do {try bytes.write(to:file,options:[.atomic,.completeFileProtection])} catch {
                exportFeedback("无法准备备份，请检查设备空间。");return
            }
            share=UIActivityViewController(activityItems:[file],applicationActivities:nil)
            temporary=file
        } else {
            guard let image=UIImage(data:bytes) else{exportFeedback("图片未能打开，请重新生成。");return}
            share=UIActivityViewController(activityItems:[image],applicationActivities:nil)
        }
        share.completionWithItemsHandler={ [weak self,weak webView,temporary] _,done,_,error in
            if let file=temporary{try? FileManager.default.removeItem(at:file)}
            let status=error != nil ? "导出未完成，请重试。" : (done ? "系统已完成本次导出。" : "已取消，原内容还在。")
            DispatchQueue.main.async {
                guard let self=self,let browser=webView,self.web===browser else{return}
                self.exportFeedback(status)
            }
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
        documentGeneration += 1
        lastAcceptedHost=""
        lastAcceptedPort=0
        setRoom(false)
        showAddressBar(true)
        web?.isHidden=true
        connectionNotice.text=text
        connectionNotice.isHidden=false
        view.bringSubviewToFront(connectionNotice)
        ask(text)
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        guard web===webView else {return}
        documentGeneration += 1
        lastAcceptedHost=""
        lastAcceptedPort=0
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView===web, let url=webView.url, ours(url), lastAcceptedHost==host, lastAcceptedPort==port else {return}
        let request=documentGeneration
        let check="document.contentType==='text/html' && !!(document.querySelector('form#form input#pair') || (document.getElementById('app') && document.querySelector('meta[name=wq-family-paired]')))"
        webView.evaluateJavaScript(check) { [weak self,weak webView] result, _ in
            guard let self=self,let browser=webView,self.web===browser,self.documentGeneration==request else{return}
            guard (result as? Bool)==true else{
                self.reportConnectionFailure("电脑没有返回配对页或学习页。请核对电脑地址和端口。")
                return
            }
            browser.isHidden=false
            self.connectionNotice.isHidden=true
            UserDefaults.standard.set(self.host,forKey:"family-ip")
            UserDefaults.standard.set(self.port,forKey:"family-port")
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
