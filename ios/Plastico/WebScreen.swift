import SwiftUI
import WebKit
import QuickLook
import UIKit

/// The whole of Plastico runs from the files inside the app: nothing is loaded from a web site.
/// This screen shows them and gives them what only an app can do: the share sheet, AR Quick Look,
/// and requests to the live sources that a web page is not allowed to read.
struct WebScreen: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> WebController { WebController() }
    func updateUIViewController(_ controller: WebController, context: Context) {}
}

final class WebController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandlerWithReply, QLPreviewControllerDataSource {
    private var web: WKWebView!
    private var arFile: URL?
    /// The only hosts the page may ask through the app.
    private let liveHosts: Set<String> = ["api.adsb.lol", "api.open-meteo.com", "romamobilita.it", "percorsieorari.gtt.to.it"]
    private let paper = UIColor(red: 0.929, green: 0.941, blue: 0.918, alpha: 1)

    override func viewDidLoad() {
        super.viewDidLoad()
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(BundleFiles(), forURLScheme: "plastico")
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "plastico")
        config.allowsInlineMediaPlayback = true

        web = WKWebView(frame: view.bounds, configuration: config)
        web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        web.navigationDelegate = self
        web.uiDelegate = self
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.bounces = false
        web.allowsBackForwardNavigationGestures = false
        web.isOpaque = false
        web.backgroundColor = paper
        web.scrollView.backgroundColor = paper
        view.backgroundColor = paper
        #if DEBUG
        if #available(iOS 16.4, *) { web.isInspectable = true }
        #endif
        view.addSubview(web)
        web.load(URLRequest(url: URL(string: "plastico://local/app/index.html")!))
    }

    // MARK: - What the page asks of the app

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard let body = message.body as? [String: Any], let op = body["op"] as? String else {
            replyHandler(nil, "bad message")
            return
        }
        switch op {
        case "fetch":
            guard let text = body["url"] as? String, let url = URL(string: text), url.scheme == "https",
                  let host = url.host, liveHosts.contains(host) else {
                replyHandler(nil, "host not allowed")
                return
            }
            var request = URLRequest(url: url)
            request.timeoutInterval = 12
            URLSession.shared.dataTask(with: request) { data, response, _ in
                let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                let payload: [String: Any] = ["status": status, "body": (data ?? Data()).base64EncodedString()]
                DispatchQueue.main.async { replyHandler(payload, nil) }
            }.resume()

        case "share":
            guard let file = write(body) else { replyHandler(nil, "could not write the file"); return }
            let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
            sheet.popoverPresentationController?.sourceView = view
            sheet.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.maxY - 90, width: 1, height: 1)
            present(sheet, animated: true)
            replyHandler(true, nil)

        case "ar":
            guard let file = write(body) else { replyHandler(nil, "could not write the file"); return }
            arFile = file
            let preview = QLPreviewController()
            preview.dataSource = self
            present(preview, animated: true)
            replyHandler(true, nil)

        case "tap":
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            replyHandler(true, nil)

        default:
            replyHandler(nil, "unknown request")
        }
    }

    /// Writes what the page sends ({ name, body: base64 }) to a temporary file and returns where it is.
    private func write(_ body: [String: Any]) -> URL? {
        guard let name = body["name"] as? String, let text = body["body"] as? String, let data = Data(base64Encoded: text) else { return nil }
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("out", isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let file = folder.appendingPathComponent((name as NSString).lastPathComponent)
        do { try data.write(to: file, options: .atomic) } catch { return nil }
        return file
    }

    // MARK: - AR Quick Look

    func numberOfPreviewItems(in controller: QLPreviewController) -> Int { arFile == nil ? 0 : 1 }

    func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
        (arFile ?? FileManager.default.temporaryDirectory) as NSURL
    }

    // MARK: - Links and dialogs

    /// Links to the outside (credits, licences) open in Safari; the app itself never leaves its own files.
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let url = navigationAction.request.url, url.scheme == "https" || url.scheme == "http" || url.scheme == "mailto",
           navigationAction.targetFrame?.isMainFrame != false {
            UIApplication.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        present(alert, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: NSLocalizedString("Annulla", comment: ""), style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "OK", style: .destructive) { _ in completionHandler(true) })
        present(alert, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let alert = UIAlertController(title: prompt, message: nil, preferredStyle: .alert)
        alert.addTextField { field in field.text = defaultText }
        alert.addAction(UIAlertAction(title: NSLocalizedString("Annulla", comment: ""), style: .cancel) { _ in completionHandler(nil) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(alert.textFields?.first?.text) })
        present(alert, animated: true)
    }
}

/// Serves the files of the app (the folders `app` and `assets` inside the bundle) under plastico://local/.
final class BundleFiles: NSObject, WKURLSchemeHandler {
    private let types: [String: String] = [
        "html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8", "mjs": "text/javascript; charset=utf-8",
        "css": "text/css; charset=utf-8", "json": "application/json", "wasm": "application/wasm", "svg": "image/svg+xml",
        "png": "image/png", "jpg": "image/jpeg", "webp": "image/webp", "woff2": "font/woff2", "ttf": "font/ttf", "txt": "text/plain; charset=utf-8",
    ]

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url, let root = Bundle.main.resourceURL?.standardizedFileURL else {
            urlSchemeTask.didFailWithError(URLError(.badURL))
            return
        }
        var path = url.path
        if path.isEmpty || path.hasSuffix("/") { path += "index.html" }
        let file = root.appendingPathComponent(path).standardizedFileURL
        guard file.path.hasPrefix(root.path), let data = try? Data(contentsOf: file) else {
            urlSchemeTask.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        let type = types[file.pathExtension.lowercased()] ?? "application/octet-stream"
        let headers = ["Content-Type": type, "Content-Length": String(data.count), "Cache-Control": "no-cache", "Access-Control-Allow-Origin": "*"]
        guard let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers) else {
            urlSchemeTask.didFailWithError(URLError(.unknown))
            return
        }
        urlSchemeTask.didReceive(response)
        urlSchemeTask.didReceive(data)
        urlSchemeTask.didFinish()
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}
}
