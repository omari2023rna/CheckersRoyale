import UIKit
import WebKit

class ViewController: UIViewController, WKNavigationDelegate, WKUIDelegate {
  private var webView: WKWebView!

  override var preferredStatusBarStyle: UIStatusBarStyle {
    return .lightContent
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    let bgColor = UIColor(red: 0.122, green: 0.118, blue: 0.106, alpha: 1.0)
    view.backgroundColor = bgColor

    let config = WKWebViewConfiguration()
    config.allowsInlineMediaPlayback = true
    config.preferences.setValue(true, forKey: "allowFileAccessFromFileURLs")
    if #available(iOS 14.0, *) {
      config.defaultWebpagePreferences.allowsContentJavaScript = true
    }

    webView = WKWebView(frame: .zero, configuration: config)
    webView.translatesAutoresizingMaskIntoConstraints = false
    webView.navigationDelegate = self
    webView.uiDelegate = self
    webView.isOpaque = false
    webView.backgroundColor = bgColor
    webView.scrollView.backgroundColor = bgColor
    webView.scrollView.bounces = false
    webView.scrollView.contentInsetAdjustmentBehavior = .never

    view.addSubview(webView)
    NSLayoutConstraint.activate([
      webView.topAnchor.constraint(equalTo: view.topAnchor),
      webView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
      webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      webView.trailingAnchor.constraint(equalTo: view.trailingAnchor)
    ])

    loadGameBundle()
  }

  private func loadGameBundle() {
    if let wwwURL = Bundle.main.url(forResource: "www", withExtension: nil) {
      let indexURL = wwwURL.appendingPathComponent("index.html")
      if FileManager.default.fileExists(atPath: indexURL.path) {
        webView.loadFileURL(indexURL, allowingReadAccessTo: wwwURL)
        return
      }
    }
    if let indexURL = Bundle.main.url(forResource: "index", withExtension: "html") {
      webView.loadFileURL(indexURL, allowingReadAccessTo: indexURL.deletingLastPathComponent())
      return
    }
    let fallback = "<html><body style='background:#1f1e1b;color:#f5f2eb;font-family:-apple-system;padding:24px'><h2>Checkers Royale 2.0</h2><p>Web assets missing from bundle. Run <code>node ios/sync_assets.js</code> before building.</p></body></html>"
    webView.loadHTMLString(fallback, baseURL: nil)
  }

  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    guard let url = navigationAction.request.url else {
      decisionHandler(.allow)
      return
    }
    if url.isFileURL || url.scheme == "about" || url.scheme == "data" || url.scheme == "blob" {
      decisionHandler(.allow)
      return
    }
    if let scheme = url.scheme?.lowercased(), (scheme == "http" || scheme == "https") {
      // Allow API/WS origins in-app when targeted, open external links in Safari
      if navigationAction.targetFrame == nil {
        UIApplication.shared.open(url, options: [:], completionHandler: nil)
        decisionHandler(.cancel)
        return
      }
      decisionHandler(.allow)
      return
    }
    decisionHandler(.cancel)
  }
}
