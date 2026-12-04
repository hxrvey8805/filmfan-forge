import XCTest
@testable import App

final class WatchFocusTests: XCTestCase {
    func testAccountDeletionForgetsOnlyThatViewersChoices() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let choices = WatchFocusChoices<String>(directory: folder)
        try choices.save(["social"], viewer: "one")
        try choices.save(["game"], viewer: "two")
        try choices.forget("one")
        XCTAssertNil(choices.read("one"))
        XCTAssertEqual(choices.read("two"), ["game"])
        XCTAssertNoThrow(try choices.forget("one"))
    }

    @MainActor func testMixedPickerSelectionSavesAndBlocksOnlyChosenApps() throws {
        let selected = WatchFocusPickerSelection(applications: Set(["social-app", "game-app"]),
                                                 categoryCount: 1, websiteCount: 2)
        let apps = try selected.applicationsToSave(allowEmpty: true)
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let choices = WatchFocusChoices<String>(directory: folder)
        try choices.save(apps, viewer: "viewer")
        var shielded = Set<String>()
        let focus = WatchFocusState<String>(apply: { shielded = $0 }, clear: { shielded = [] })
        XCTAssertTrue(shielded.isEmpty, "Saving must not block apps")
        try focus.begin("one")
        try focus.activate(try XCTUnwrap(choices.read("viewer")), session: "one")
        XCTAssertEqual(shielded, ["social-app", "game-app"])
        try focus.end("one"); XCTAssertTrue(shielded.isEmpty)
        XCTAssertEqual(choices.read("viewer"), apps, "End must keep the saved apps")
    }
    func testGroupOrWebsiteOnlySelectionDoesNotSilentlyClearSavedApps() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let choices = WatchFocusChoices<String>(directory: folder)
        try choices.save(["saved-app"], viewer: "viewer")
        for (categories, websites) in [(1, 0), (0, 1)] {
            let selected = WatchFocusPickerSelection<String>(applications: [], categoryCount: categories, websiteCount: websites)
            XCTAssertThrowsError(try choices.save(selected.applicationsToSave(allowEmpty: true), viewer: "viewer")) { error in
                XCTAssertTrue(error is WatchFocusSelectionError)
                XCTAssertFalse(error.localizedDescription.isEmpty)
            }
            XCTAssertEqual(choices.read("viewer"), ["saved-app"])
        }
    }
    func testIntentionalEmptyPickerSelectionCanClearButCannotStart() throws {
        let selected = WatchFocusPickerSelection<String>(applications: [], categoryCount: 0, websiteCount: 0)
        XCTAssertTrue(try selected.applicationsToSave(allowEmpty: true).isEmpty)
        XCTAssertThrowsError(try selected.applicationsToSave(allowEmpty: false))
    }
    func testPickerExplainsOversizedSelectionAndAcceptsLimit() throws {
        let selected = WatchFocusPickerSelection(applications: Set((0...50).map(String.init)), categoryCount: 1, websiteCount: 0)
        XCTAssertThrowsError(try selected.applicationsToSave(allowEmpty: true)) { error in
            XCTAssertTrue(error.localizedDescription.contains("51"))
            XCTAssertTrue(error.localizedDescription.contains("50 or fewer"))
        }
        let allowed = WatchFocusPickerSelection(applications: Set((0..<50).map(String.init)), categoryCount: 1, websiteCount: 1)
        XCTAssertEqual(try allowed.applicationsToSave(allowEmpty: false).count, 50)
    }
    @MainActor func testBeginDoesNotBlockUntilStartAndEndRestores() throws {
        var shielded = Set<String>()
        let focus = WatchFocusState<String>(apply: { shielded = $0 }, clear: { shielded = [] })
        try focus.begin("one"); XCTAssertTrue(shielded.isEmpty); XCTAssertFalse(focus.active)
        try focus.activate(["social", "games"], session: "one")
        XCTAssertEqual(shielded.count, 2); XCTAssertTrue(focus.active)
        try focus.end("one"); XCTAssertTrue(shielded.isEmpty); XCTAssertNil(focus.owner)
    }
    @MainActor func testCancelledPermissionCannotApplyLateSelection() throws {
        var shielded = Set<String>()
        let focus = WatchFocusState<String>(apply: { shielded = $0 }, clear: { shielded = [] })
        try focus.begin("permission"); try focus.end("permission")
        XCTAssertThrowsError(try focus.activate(["app"], session: "permission"))
        XCTAssertThrowsError(try focus.begin("permission")); XCTAssertTrue(shielded.isEmpty)
    }
    @MainActor func testEndDeliveredBeforeStartCancelsIt() throws {
        let focus = WatchFocusState<String>(apply: { _ in XCTFail("Late request shielded apps") }, clear: {})
        try focus.end("late")
        XCTAssertThrowsError(try focus.begin("late"))
    }
    @MainActor func testOldEndCannotUnblockNewerSession() throws {
        var shielded = Set<String>()
        let focus = WatchFocusState<String>(apply: { shielded = $0 }, clear: { shielded = [] })
        try focus.begin("old"); try focus.activate(["first"], session: "old"); try focus.end("old")
        try focus.begin("new"); try focus.activate(["second"], session: "new")
        try focus.end("old")
        XCTAssertEqual(shielded, ["second"]); XCTAssertEqual(focus.owner, "new")
    }
    @MainActor func testReleaseFailureRetainsOwnershipForRetry() throws {
        var failed = true
        let focus = WatchFocusState<String>(apply: { _ in }, clear: { if failed { throw WatchFocusError.releaseFailed } })
        try focus.begin("one"); try focus.activate(["app"], session: "one")
        XCTAssertThrowsError(try focus.end("one")); XCTAssertEqual(focus.owner, "one")
        XCTAssertThrowsError(try focus.begin("two")); XCTAssertTrue(focus.active)
        failed = false; try focus.end("one")
        XCTAssertNil(focus.owner); XCTAssertFalse(focus.active)
    }
    @MainActor func testPartialStartFailureRollsBackShields() throws {
        var shielded = Set<String>()
        let focus = WatchFocusState<String>(apply: { shielded = $0; throw WatchFocusError.invalidSelection }, clear: { shielded = [] })
        try focus.begin("one")
        XCTAssertThrowsError(try focus.activate(["app"], session: "one"))
        XCTAssertTrue(shielded.isEmpty); XCTAssertNil(focus.owner)
    }
    @MainActor func testPartialStartAndRollbackFailureCanBeRecovered() throws {
        var failed = true
        let focus = WatchFocusState<String>(apply: { _ in throw WatchFocusError.invalidSelection },
                                           clear: { if failed { throw WatchFocusError.releaseFailed } })
        try focus.begin("one")
        XCTAssertThrowsError(try focus.activate(["app"], session: "one"))
        XCTAssertEqual(focus.owner, "one")
        failed = false; try focus.reset(); XCTAssertNil(focus.owner)
    }
    @MainActor func testColdLaunchResetReleasesOldStoreWithoutLosingChoices() throws {
        var shielded: Set<String> = ["persisted restriction"]
        let focus = WatchFocusState<String>(apply: { shielded = $0 }, clear: { shielded = [] })
        try focus.reset(); XCTAssertTrue(shielded.isEmpty)
    }
    @MainActor func testResetInvalidatesPendingResult() throws {
        let focus = WatchFocusState<String>(apply: { _ in XCTFail("Reset revived old apps") }, clear: {})
        try focus.begin("one"); try focus.reset()
        XCTAssertThrowsError(try focus.activate(["app"], session: "one"))
    }
    @MainActor func testDuplicateStartsAndInvalidSelectionsCannotApply() throws {
        let focus = WatchFocusState<String>(apply: { _ in XCTFail("Invalid selection applied") }, clear: {})
        XCTAssertThrowsError(try focus.begin(""))
        try focus.begin("one"); XCTAssertThrowsError(try focus.begin("two"))
        XCTAssertThrowsError(try focus.activate([], session: "one"))
        XCTAssertThrowsError(try focus.activate(Set((0...50).map(String.init)), session: "one"))
    }
    func testChoicesSurviveNewStoreAndStaySeparateByViewer() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let one = WatchFocusChoices<String>(directory: folder)
        try one.save(["private-token-a", "private-token-b"], viewer: "one")
        try one.save(["other-token"], viewer: "two")
        let reopened = WatchFocusChoices<String>(directory: folder)
        XCTAssertEqual(reopened.read("one"), ["private-token-a", "private-token-b"])
        XCTAssertEqual(reopened.read("two"), ["other-token"]); XCTAssertNil(reopened.read("three"))
        XCTAssertEqual(try folder.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
        XCTAssertFalse(try FileManager.default.contentsOfDirectory(atPath: folder.path).contains("one"))
    }
    func testInitialPermissionResolutionPreservesSavedChoicesAcrossColdLaunch() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let choices = WatchFocusChoices<String>(directory: folder)
        try choices.save(["saved-app"], viewer: "viewer")
        let reopened = WatchFocusChoices<String>(directory: folder)
        try reopened.discardIfRevoked(.unresolved)
        XCTAssertFalse(WatchFocusAuthorization.unresolved.canProtect)
        XCTAssertEqual(reopened.read("viewer"), ["saved-app"])
        try reopened.discardIfRevoked(.approved)
        XCTAssertTrue(WatchFocusAuthorization.approved.canProtect)
        XCTAssertEqual(reopened.read("viewer"), ["saved-app"])
        try reopened.discardIfRevoked(.denied)
        XCTAssertFalse(WatchFocusAuthorization.denied.canProtect)
        XCTAssertNil(reopened.read("viewer"))
    }
    func testClearSelectionIsRememberedButRevocationForgetsAllTokens() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let choices = WatchFocusChoices<String>(directory: folder)
        try choices.save([], viewer: "one"); try choices.save(["app"], viewer: "two")
        XCTAssertEqual(choices.read("one"), [])
        try choices.forgetRevokedChoices()
        XCTAssertNil(choices.read("one")); XCTAssertNil(choices.read("two"))
    }
    func testCorruptSelectionAndWriteFailureCannotLookLikeSuccessfulSave() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let choices = WatchFocusChoices<String>(directory: folder)
        try choices.save(["app"], viewer: "one")
        let file = try XCTUnwrap(FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil).first)
        try Data("bad json".utf8).write(to: file)
        XCTAssertNil(choices.read("one"))
        XCTAssertThrowsError(try choices.save(Set((0...50).map(String.init)), viewer: "one"))
        XCTAssertThrowsError(try WatchFocusChoices<String>(directory: file).save(["app"], viewer: "one"))
    }
}
