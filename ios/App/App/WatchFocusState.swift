import Foundation
import CryptoKit

enum WatchFocusSelectionError: LocalizedError {
    case tooManyApps(Int), noAppsInGroup, websitesOnly, empty
    var errorDescription: String? {
        switch self {
        case .tooManyApps(let count): return "You’ve selected \(count) apps. Choose 50 or fewer to save."
        case .noAppsInGroup: return "Expand the selected group and tick the individual apps you want to pause."
        case .websitesOnly: return "Choose an app to pause. Websites stay available in this version of Focus."
        case .empty: return "Choose at least one app to start Focus."
        }
    }
}

/// Apple's picker can return categories and websites alongside application
/// tokens. Those extra tokens must not invalidate a usable app selection, and
/// must never be promoted into whole-category or website shields.
struct WatchFocusPickerSelection<Token: Hashable> {
    let applications: Set<Token>
    let categoryCount: Int
    let websiteCount: Int

    func applicationsToSave(allowEmpty: Bool) throws -> Set<Token> {
        guard applications.count <= 50 else { throw WatchFocusSelectionError.tooManyApps(applications.count) }
        if applications.isEmpty {
            // Don't mistake an unsupported selection for an intentional clear.
            guard categoryCount == 0 else { throw WatchFocusSelectionError.noAppsInGroup }
            guard websiteCount == 0 else { throw WatchFocusSelectionError.websitesOnly }
            guard allowEmpty else { throw WatchFocusSelectionError.empty }
        }
        return applications
    }
}

enum WatchFocusError: LocalizedError {
    case cancelled, alreadyRunning, invalidSelection, releaseFailed
    var errorDescription: String? {
        switch self {
        case .cancelled: return "This Focus request has ended. Start again."
        case .alreadyRunning: return "End the current Focus session first."
        case .invalidSelection: return "Choose up to 50 individual apps to pause."
        case .releaseFailed: return "Couldn’t confirm your apps are available again. Try restoring app access."
        }
    }
}

enum WatchFocusAuthorization {
    case unresolved, approved, denied
    var canProtect: Bool { self == .approved }
}

/// Only opaque Apple tokens are stored; never app names, on the server or in backups.
struct WatchFocusChoices<Token: Codable & Hashable> {
    let directory: URL
    private func file(_ viewer: String) -> URL {
        let hash = SHA256.hash(data: Data(viewer.utf8)).map { String(format: "%02x", $0) }.joined()
        return directory.appendingPathComponent(hash)
    }
    func read(_ viewer: String) -> Set<Token>? {
        guard !viewer.isEmpty, let data = try? Data(contentsOf: file(viewer)),
              let tokens = try? JSONDecoder().decode(Set<Token>.self, from: data), tokens.count <= 50 else { return nil }
        return tokens
    }
    func save(_ tokens: Set<Token>, viewer: String) throws {
        guard !viewer.isEmpty, tokens.count <= 50 else { throw WatchFocusError.invalidSelection }
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        var folder = directory
        var values = URLResourceValues(); values.isExcludedFromBackup = true
        try folder.setResourceValues(values)
        try JSONEncoder().encode(tokens).write(to: file(viewer), options: [.atomic, .completeFileProtection])
    }
    func forget(_ viewer: String) throws {
        guard !viewer.isEmpty else { throw WatchFocusError.invalidSelection }
        let target = file(viewer)
        if FileManager.default.fileExists(atPath: target.path) { try FileManager.default.removeItem(at: target) }
    }
    func discardIfRevoked(_ authorization: WatchFocusAuthorization) throws {
        // Apple's initial status is notDetermined on every new process. It is
        // not evidence of revocation and must never erase persisted choices.
        guard authorization == .denied else { return }
        try forgetRevokedChoices()
    }
    func forgetRevokedChoices() throws {
        if FileManager.default.fileExists(atPath: directory.path) { try FileManager.default.removeItem(at: directory) }
    }
}

/// Main-queue ownership prevents a late permission/picker result from reviving an
/// ended session. Injected shield operations let us test real lifecycle code
/// without pretending that a simulator can exercise iOS Screen Time enforcement.
@MainActor final class WatchFocusState<Token: Hashable> {
    private(set) var owner: String?
    private(set) var active = false
    private var cancelled = Set<String>()
    let apply: (Set<Token>) throws -> Void
    let clear: () throws -> Void

    init(apply: @escaping (Set<Token>) throws -> Void, clear: @escaping () throws -> Void) {
        self.apply = apply; self.clear = clear
    }
    func begin(_ session: String) throws {
        guard !session.isEmpty, !cancelled.contains(session) else { throw WatchFocusError.cancelled }
        guard owner == nil else { throw WatchFocusError.alreadyRunning }
        owner = session
    }
    func owns(_ session: String) -> Bool { owner == session && !cancelled.contains(session) }
    func activate(_ tokens: Set<Token>, session: String) throws {
        guard owns(session) else { throw WatchFocusError.cancelled }
        guard !tokens.isEmpty, tokens.count <= 50 else { throw WatchFocusError.invalidSelection }
        do { try apply(tokens); active = true }
        catch {
            // Keep ownership if release fails so End/Reset can retry safely.
            try end(session)
            throw error
        }
    }
    func end(_ session: String) throws {
        cancelled.insert(session)
        // Old callbacks must never remove a newer session's shields.
        guard owner == session || owner == nil else { return }
        try clear()
        owner = nil; active = false
    }
    func reset() throws {
        if let owner { cancelled.insert(owner) }
        try clear()
        owner = nil; active = false
    }
}
