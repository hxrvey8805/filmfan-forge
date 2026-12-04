import Darwin
import Capacitor
import Combine
import FamilyControls
import ManagedSettings
import SwiftUI
import UIKit

final class CineGeekViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(WatchFocusPlugin())
        bridge?.registerPluginInstance(CineGeekPurchasesPlugin())
    }
}

@available(iOS 16.0, *)
private struct FocusAppPicker: View {
    @State var selection: FamilyActivitySelection
    @State private var selectionError: String?
    let editing: Bool
    let cancel: () -> Void
    let start: (Set<ApplicationToken>) -> Void

    private func save() {
        do {
            let selected = WatchFocusPickerSelection(applications: selection.applicationTokens,
                categoryCount: selection.categoryTokens.count, websiteCount: selection.webDomainTokens.count)
            start(try selected.applicationsToSave(allowEmpty: editing))
        } catch { selectionError = error.localizedDescription }
    }

    var body: some View {
        let count = selection.applicationTokens.count
        NavigationView {
            FamilyActivityPicker(
                headerText: "Choose apps to pause, or expand a group to pick individual apps. Leave CineGeek and your video player available.",
                footerText: "Choose at least one distracting app. End Focus to unpause; if CineGeek closes unexpectedly, reopen it.",
                selection: $selection
            )
            .navigationTitle("Apps to pause")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: cancel) }
                ToolbarItem(placement: .confirmationAction) {
                    // Validate on tap so an unsupported selection explains what
                    // to change instead of trapping the viewer behind grey Save.
                    Button(editing ? "Save" : "Start focus", action: save)
                }
            }
            .safeAreaInset(edge: .bottom) {
                VStack(spacing: 6) {
                    Text(count == 1 ? "1 app selected" : "\(count) apps selected")
                        .font(.subheadline.weight(.semibold))
                    Text("Apps only · websites stay available").font(.footnote).foregroundStyle(.secondary)
                    if let selectionError {
                        Text(selectionError).font(.footnote).foregroundStyle(.red)
                            .accessibilityIdentifier("focus-selection-error")
                    }
                }.multilineTextAlignment(.center).padding().frame(maxWidth: .infinity)
                    .background(.regularMaterial)
            }
            .onChange(of: selection) { _ in selectionError = nil }
        }.navigationViewStyle(.stack)
    }
}

@objc(WatchFocusPlugin)
final class WatchFocusPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "WatchFocusPlugin"
    let jsName = "WatchFocus"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "readClock", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startWithApps", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "finish", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "forgetViewer", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "reset", returnType: CAPPluginReturnPromise)
    ]

    // Accessed on the main queue. The web view only receives a count, never app identities.
    private var pending: CAPPluginCall?
    private weak var picker: UIViewController?
    private var authorizationChanges: AnyCancellable?
    @MainActor private var statusViewer: String?
    private var supportsSelection: Bool {
        guard #available(iOS 16.0, *) else { return false }
        return Bundle.main.object(forInfoDictionaryKey: "CineGeekFocusEntitlements") as? String == "App/WatchFocus.entitlements"
    }
    @available(iOS 16.0, *)
    private var store: ManagedSettingsStore { ManagedSettingsStore(named: .init("CineGeekWatchFocus")) }
    @MainActor private lazy var lifecycle = WatchFocusState<ApplicationToken>(
        apply: { [unowned self] apps in
            guard #available(iOS 16.0, *) else { throw WatchFocusError.invalidSelection }
            store.shield.applications = apps
            guard store.shield.applications == apps else { throw WatchFocusError.invalidSelection }
        }, clear: { [unowned self] in
            guard #available(iOS 16.0, *) else { return }
            // This named store belongs only to CineGeek. Do not touch other apps' restrictions.
            store.clearAllSettings()
            guard store.shield.applications?.isEmpty != false else { throw WatchFocusError.releaseFailed }
        })
    @available(iOS 16.0, *) private func choices() throws -> WatchFocusChoices<ApplicationToken> {
        let folder = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                                 appropriateFor: nil, create: true)
        return WatchFocusChoices(directory: folder.appendingPathComponent("WatchFocusChoices", isDirectory: true))
    }
    @MainActor private var releaseIssue: String?

    override func load() {
        // A cold launch has no surviving Focus timer, even if the web bundle fails to boot.
        Task { @MainActor in
            do { try clearSession() } catch { releaseIssue = error.localizedDescription }
            if #available(iOS 16.0, *), supportsSelection {
                authorizationChanges = AuthorizationCenter.shared.$authorizationStatus
                    .receive(on: RunLoop.main).sink { [weak self] _ in self?.changed() }
            }
        }
        NotificationCenter.default.addObserver(self, selector: #selector(changed), name: UIAccessibility.guidedAccessStatusDidChangeNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(changed), name: UIApplication.didBecomeActiveNotification, object: nil)
    }
    deinit { NotificationCenter.default.removeObserver(self) }

    @MainActor private func status(viewer: String? = nil) -> [String: Any] {
        var pausedCount = 0
        var session = ""
        if #available(iOS 16.0, *), supportsSelection {
            if !authorized {
                try? choices().discardIfRevoked(authorization)
                // Do not cancel the permission prompt itself.
                if pending == nil {
                    do { try clearSession() } catch { releaseIssue = error.localizedDescription }
                }
            }
            if lifecycle.active {
                pausedCount = store.shield.applications?.count ?? 0
                session = lifecycle.owner ?? ""
            }
        }
        var result: [String: Any] = ["locked": UIAccessibility.isGuidedAccessEnabled,
                "selectiveAvailable": supportsSelection, "paused": pausedCount, "session": session]
        if let releaseIssue { result["releaseIssue"] = releaseIssue }
        if #available(iOS 16.0, *), supportsSelection {
            result["authorized"] = authorized
            if let viewer { result["saved"] = (try? choices().read(viewer))?.count ?? -1 }
        }
        return result
    }
    @available(iOS 16.0, *) @MainActor private var authorization: WatchFocusAuthorization {
        let status = AuthorizationCenter.shared.authorizationStatus
        if #available(iOS 26.4, *), status == .approvedWithDataAccess { return .approved }
        if status == .approved { return .approved }
        return status == .denied ? .denied : .unresolved
    }
    @available(iOS 16.0, *) @MainActor private var authorized: Bool { authorization.canProtect }
    @objc private func changed() {
        Task { @MainActor in self.notifyListeners("statusChanged", data: self.status(viewer: self.statusViewer)) }
    }
    // Continuous monotonic time includes device sleep and ignores wall-clock edits.
    @objc func readClock(_ call: CAPPluginCall) {
        var scale = mach_timebase_info_data_t()
        mach_timebase_info(&scale)
        let milliseconds = Double(mach_continuous_time()) * Double(scale.numer) / Double(scale.denom) / 1_000_000
        call.resolve(["milliseconds": milliseconds])
    }

    @objc func getStatus(_ call: CAPPluginCall) {
        Task { @MainActor in
            self.statusViewer = call.getString("viewer")
            call.resolve(self.status(viewer: self.statusViewer))
        }
    }

    @MainActor private func dismissPending() {
        picker?.dismiss(animated: false)
        picker = nil
        pending?.resolve(["started": false])
        pending = nil
    }
    @MainActor private func clearSession() throws {
        dismissPending()
        if #available(iOS 16.0, *), supportsSelection { try lifecycle.reset() }
        releaseIssue = nil
    }

    // A fresh JS runtime has lost its timer. Also clear persisted shields after a force quit.
    @objc func reset(_ call: CAPPluginCall) {
        Task { @MainActor in
            do { try self.clearSession(); self.changed(); call.resolve() }
            catch { self.releaseIssue = error.localizedDescription; call.reject(error.localizedDescription) }
        }
    }
    @objc func forgetViewer(_ call: CAPPluginCall) {
        Task { @MainActor in
            do {
                guard let viewer = call.getString("viewer"), !viewer.isEmpty else { throw WatchFocusError.invalidSelection }
                try self.clearSession()
                if #available(iOS 16.0, *) { try self.choices().forget(viewer) }
                self.changed(); call.resolve()
            } catch { call.reject(error.localizedDescription) }
        }
    }
    @objc func finish(_ call: CAPPluginCall) {
        Task { @MainActor in
            do {
                if #available(iOS 16.0, *), self.supportsSelection, let session = call.getString("session") {
                    if self.lifecycle.owner == session { self.dismissPending() }
                    try self.lifecycle.end(session)
                    self.releaseIssue = nil
                    self.changed()
                }
                call.resolve()
            } catch { self.releaseIssue = error.localizedDescription; call.reject(error.localizedDescription) }
        }
    }

    @objc func startWithApps(_ call: CAPPluginCall) {
        Task { @MainActor [self] in
            guard #available(iOS 16.0, *), supportsSelection else {
                call.reject("App selection is unavailable on this device."); return
            }
            guard let session = call.getString("session"), !session.isEmpty else {
                call.reject("Open the room again to start Focus."); return
            }
            guard let viewer = call.getString("viewer"), !viewer.isEmpty else {
                call.reject("Open the title again to choose your focus apps."); return
            }
            let editing = call.getBool("editOnly") == true
            // Selection and permission belong to viewing setup. Never open a picker mid-scene.
            if !editing, !authorized || (try? choices().read(viewer))?.isEmpty != false {
                call.reject("Go back to viewing setup to choose at least one app to block."); return
            }
            do { try lifecycle.begin(session) }
            catch { call.reject(error.localizedDescription); return }
            pending = call
            if !authorized {
                do {
                    try choices().discardIfRevoked(authorization)
                    try await AuthorizationCenter.shared.requestAuthorization(for: .individual)
                }
                catch {
                    guard pending === call else { return }
                    pending = nil; try? clearSession()
                    call.reject("Screen Time access is needed to block distractions during Focus."); return
                }
            }
            guard pending === call, lifecycle.owns(session) else { return }
            guard authorized else {
                pending = nil; try? clearSession(); call.reject("Screen Time access is off."); return
            }
            @MainActor func complete(_ selected: Set<ApplicationToken>, remember: Bool) {
                guard pending === call, lifecycle.owns(session) else { return }
                pending = nil
                var apps = selected
                if let id = Bundle.main.bundleIdentifier, let own = Application(bundleIdentifier: id).token { apps.remove(own) }
                guard authorized, apps.count <= 50, editing || !apps.isEmpty else {
                    try? clearSession(); call.reject("Choose a distracting app to pause."); return
                }
                do {
                    if remember { try choices().save(apps, viewer: viewer) }
                    if editing { try lifecycle.end(session) }
                    else { try lifecycle.activate(apps, session: session) }
                } catch {
                    do { try clearSession() } catch { releaseIssue = error.localizedDescription }
                    call.reject(error.localizedDescription); return
                }
                picker?.dismiss(animated: true); picker = nil
                call.resolve(["started": !editing, "paused": editing ? 0 : apps.count, "saved": apps.count])
                changed()
            }
            let saved = try? choices().read(viewer)
            if !editing, let saved, !saved.isEmpty { complete(saved, remember: false); return }
            guard let controller = bridge?.viewController, controller.viewIfLoaded?.window != nil,
                  controller.presentedViewController == nil else {
                pending = nil; try? clearSession(); call.reject("Couldn’t open the app picker. Try again."); return
            }
            // Include the currently selected apps when a user ticks a group.
            // Only the returned application tokens are saved, never the group.
            var initial = FamilyActivitySelection(includeEntireCategory: true)
            initial.applicationTokens = saved ?? []
            let view = FocusAppPicker(selection: initial, editing: editing, cancel: { [weak self] in
                guard let self, self.lifecycle.owns(session) else { return }
                do { try self.clearSession() } catch { self.releaseIssue = error.localizedDescription }
                self.changed()
            },
                                      start: { complete($0, remember: true) })
            let host = UIHostingController(rootView: view)
            host.isModalInPresentation = true
            picker = host
            controller.present(host, animated: true)
        }
    }
}
