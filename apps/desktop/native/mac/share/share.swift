// AirVite in the Share menu (Finder, Photos, …). Takes the files shared and opens AirVite with them, exactly as
// Finder's Open With does, so the app's own open-file route picks a chat or makes a share link. Files keep their
// own paths. Only items with no file behind them (Photos can hand over just the picture) are written out first.
import Cocoa

@objc(ShareViewController)
final class ShareViewController: NSViewController {
  override func loadView() {
    view = NSView(frame: .zero)
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    let providers = (extensionContext?.inputItems as? [NSExtensionItem] ?? []).flatMap { $0.attachments ?? [] }
    let group = DispatchGroup()
    let lock = NSLock()
    var urls: [URL] = []
    let add = { (url: URL?) in
      guard let url, url.isFileURL else { return }
      lock.lock(); urls.append(url); lock.unlock()
    }
    for provider in providers {
      group.enter()
      if provider.hasItemConformingToTypeIdentifier("public.file-url") {
        _ = provider.loadObject(ofClass: URL.self) { url, _ in add(url); group.leave() }
      } else if let type = provider.registeredTypeIdentifiers.first {
        // No file to point at: a copy in this extension's own temporary folder, which AirVite reads from.
        provider.loadFileRepresentation(forTypeIdentifier: type) { url, _ in
          defer { group.leave() }
          guard let url else { return }
          let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
          let copy = dir.appendingPathComponent(url.lastPathComponent)
          do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            try FileManager.default.copyItem(at: url, to: copy)
            add(copy)
          } catch {}
        }
      } else {
        group.leave()
      }
    }
    group.notify(queue: .main) { [weak self] in
      if !urls.isEmpty {
        // This extension lives in AirVite.app/Contents/PlugIns.
        let app = Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        NSWorkspace.shared.open(urls, withApplicationAt: app, configuration: NSWorkspace.OpenConfiguration())
      }
      self?.extensionContext?.completeRequest(returningItems: nil)
    }
  }
}
