import XCTest
import StoreKit
import StoreKitTest
@testable import App

@available(iOS 17.0, *)
final class StoreKitTests: XCTestCase {
    var session: SKTestSession!
    let account = UUID(uuidString: "00000000-0000-4000-8000-000000000001")!
    let monthly = "app.cinegeek.mobile.pro.monthly"
    let annual = "app.cinegeek.mobile.pro.annual"
    let pack = "app.cinegeek.mobile.test.questions5"
    override func setUpWithError() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "CineGeek", withExtension: "storekit"))
        session = try SKTestSession(contentsOf: url)
        session.resetToDefaultState(); session.clearTransactions()
        session.disableDialogs = true; session.timeRate = .realTime
    }
    override func tearDownWithError() throws { session.clearTransactions(); session = nil }
    func testPurchaseFailureExplainsAccountMismatchWithoutPrivateDetails() {
        let mismatch = cineGeekPurchaseFailure(CineGeekStoreError.wrongAccount)
        XCTAssertEqual(mismatch.code, "purchase_account_mismatch")
        XCTAssertTrue(mismatch.message.contains("different CineGeek account"))
        let raw = NSError(domain: "Test", code: 123, userInfo: [NSLocalizedDescriptionKey: "PRIVATE_RECEIPT"])
        let failure = cineGeekPurchaseFailure(raw)
        XCTAssertEqual(failure.code, "purchase_store_error")
        XCTAssertFalse(failure.message.contains("PRIVATE_RECEIPT"))
        XCTAssertEqual(cineGeekPurchaseFailure(CineGeekStoreError.unverified).code, "purchase_unverified")
        XCTAssertEqual(cineGeekPurchaseFailure(CineGeekStoreError.disabled).code, "purchase_unavailable")
    }
    func buy(_ product: String) async throws -> StoreKit.Transaction {
        try await session.buyProduct(identifier: product, options: [.appAccountToken(account)])
    }
    func waitForUnfinished(_ id: String, present: Bool) async throws -> Bool {
        // StoreKit publishes transaction cache updates asynchronously.
        for _ in 0..<40 {
            var found = false
            for await item in StoreKit.Transaction.unfinished {
                if case .verified(let t) = item, String(t.id) == id { found = true }
            }
            if found == present { return true }
            try await Task.sleep(nanoseconds: 50_000_000)
        }
        return false
    }
    func testReleaseCandidateStillRejectsNonProductionInstallation() async throws {
        XCTAssertTrue(CineGeekProductionStore.optedIn)
        do { try await CineGeekProductionStore.requireProduction(); XCTFail("Production enabled") }
        catch CineGeekStoreError.unverified { }
        XCTAssertFalse(CineGeekProductionStore.products.contains(pack))
    }
    func testProductionGateRejectsSandboxXcodeAndWrongBundle() {
        XCTAssertTrue(CineGeekProductionStore.allowed(configured: true, environment: .production, bundleID: "app.cinegeek.mobile"))
        XCTAssertFalse(CineGeekProductionStore.allowed(configured: false, environment: .production, bundleID: "app.cinegeek.mobile"))
        XCTAssertFalse(CineGeekProductionStore.allowed(configured: true, environment: .sandbox, bundleID: "app.cinegeek.mobile"))
        XCTAssertFalse(CineGeekProductionStore.allowed(configured: true, environment: .xcode, bundleID: "app.cinegeek.mobile"))
        XCTAssertFalse(CineGeekProductionStore.allowed(configured: true, environment: .production, bundleID: "other.app"))
    }
    func testProductionRejectsRealXcodeReceipt() async throws {
        _ = try await buy(monthly)
        for await result in StoreKit.Transaction.all {
            XCTAssertThrowsError(try CineGeekProductionStore.verified(result, account: account))
        }
    }
    func testProductsAndAnnualMonthlyEquivalent() async throws {
        let products = try await Product.products(for: CineGeekTestStore.products)
        XCTAssertEqual(products.count, 3)
        XCTAssertEqual(products.first { $0.id == monthly }?.price, Decimal(string: "5.99"))
        let price = try XCTUnwrap(products.first { $0.id == annual }?.price)
        XCTAssertEqual(price, Decimal(string: "49.99"))
        XCTAssertTrue((price / 12).formatted(products.first { $0.id == annual }!.priceFormatStyle).contains("4.17"))
    }
    func testSandboxGateRejectsReleaseProductionXcodeAndMissingOptIn() {
        let args = ["--cinegeek-apple-sandbox-tests"]
        XCTAssertTrue(CineGeekSandboxStore.allowed(debug: true, arguments: args, environment: .sandbox, bundleID: "app.cinegeek.mobile"))
        XCTAssertFalse(CineGeekSandboxStore.allowed(debug: false, arguments: args, environment: .sandbox, bundleID: "app.cinegeek.mobile"))
        XCTAssertFalse(CineGeekSandboxStore.allowed(debug: true, arguments: args, environment: .production, bundleID: "app.cinegeek.mobile"))
        XCTAssertFalse(CineGeekSandboxStore.allowed(debug: true, arguments: args, environment: .xcode, bundleID: "app.cinegeek.mobile"))
        XCTAssertFalse(CineGeekSandboxStore.allowed(debug: true, arguments: [], environment: .sandbox, bundleID: "app.cinegeek.mobile"))
        XCTAssertFalse(CineGeekSandboxStore.allowed(debug: true, arguments: args + ["--cinegeek-storekit-tests"], environment: .sandbox, bundleID: "app.cinegeek.mobile"))
        XCTAssertFalse(CineGeekSandboxStore.allowed(debug: true, arguments: args, environment: .sandbox, bundleID: "another.app"))
    }
    func testSandboxAdapterRejectsActualXcodeReceipt() async throws {
        _ = try await buy(monthly)
        for await result in StoreKit.Transaction.all {
            XCTAssertThrowsError(try CineGeekSandboxStore.verified(result, account: account))
        }
        do { try await CineGeekSandboxStore.requireSandbox(); XCTFail("Xcode enabled Sandbox adapter") }
        catch CineGeekStoreError.disabled { }
    }
    @MainActor func testNativePurchaseAndFinishAfterDelivery() async throws {
        let result = try await CineGeekTestStore.purchase(productId: pack, account: account)
        XCTAssertEqual(result["state"] as? String, "purchased")
        let t = try XCTUnwrap(result["transaction"] as? [String: Any])
        let id = try XCTUnwrap(t["id"] as? String)
        XCTAssertEqual(t["accountToken"] as? String, account.uuidString.lowercased())
        let awaitingDelivery = try await waitForUnfinished(id, present: true)
        XCTAssertTrue(awaitingDelivery)
        try await CineGeekTestStore.finish(id: id, account: account)
        let acknowledged = try await waitForUnfinished(id, present: false)
        XCTAssertTrue(acknowledged)
    }
    func testRestoreDoesNotTransferAccounts() async throws {
        _ = try await buy(monthly)
        let own = try await CineGeekTestStore.history(account: account)
        let other = try await CineGeekTestStore.history(account: UUID())
        XCTAssertEqual(own.count, 1); XCTAssertTrue(other.isEmpty)
    }
    func testRepeatedPacksHaveSeparateTransactions() async throws {
        let one = try await buy(pack)
        let firstPublished = try await waitForUnfinished(String(one.id), present: true)
        XCTAssertTrue(firstPublished)
        // StoreKit won't sell the same consumable again until delivery of the
        // first is acknowledged; the JS tests verify durable save-before-finish.
        try await CineGeekTestStore.finish(id: String(one.id), account: account)
        let firstFinished = try await waitForUnfinished(String(one.id), present: false)
        XCTAssertTrue(firstFinished)
        let two = try await buy(pack)
        XCTAssertNotEqual(one.id, two.id)
        let secondPublished = try await waitForUnfinished(String(two.id), present: true)
        XCTAssertTrue(secondPublished)
        var history = try await CineGeekTestStore.history(account: account)
        // Transaction.all and unfinished publish on separate asynchronous paths.
        for _ in 0..<40 where !history.contains(where: { $0["id"] as? String == String(two.id) }) {
            try await Task.sleep(nanoseconds: 50_000_000)
            history = try await CineGeekTestStore.history(account: account)
        }
        XCTAssertTrue(history.contains { $0["id"] as? String == String(two.id) })
        if #available(iOS 18.0, *) { XCTAssertEqual(history.count, 2) }
        // A restore can acknowledge the first delivery again harmlessly.
        if #available(iOS 18.0, *) { try await CineGeekTestStore.finish(id: String(one.id), account: account) }
    }
    func testRefundAppearsInVerifiedHistory() async throws {
        let t = try await buy(monthly)
        try session.refundTransaction(identifier: UInt(t.id))
        var latest = try await CineGeekTestStore.history(account: account)
        // StoreKit publishes the signed revocation asynchronously after the
        // test session accepts the refund. Wait for that receipt, not a delay
        // that assumes the first history read has already caught up.
        for _ in 0..<40 where latest.first?["revokedAt"] as? Int64 == nil {
            try await Task.sleep(nanoseconds: 50_000_000)
            latest = try await CineGeekTestStore.history(account: account)
        }
        XCTAssertEqual(latest.count, 1)
        XCTAssertNotNil(latest.first?["revokedAt"] as? Int64)
    }
    func testCancellationKeepsPaidPeriod() async throws {
        let t = try await buy(annual)
        try session.disableAutoRenewForTransaction(identifier: UInt(t.id))
        let latest = try await CineGeekTestStore.history(account: account)
        XCTAssertTrue(latest.first?["revokedAt"] is NSNull)
        XCTAssertGreaterThan(try XCTUnwrap(latest.first?["expiresAt"] as? Int64), Int64(Date().timeIntervalSince1970 * 1000))
    }
    func testExpirationRemovesCurrentEntitlement() async throws {
        // Use Apple's supported accelerated clock. On iOS27.1 the immediate
        // expireSubscription fixture changes SKTestSession but leaves the
        // StoreKit2 receipt cache at its old date (private diagnostic retained).
        session.timeRate = .oneRenewalEveryTenSeconds
        let transaction = try await buy(monthly)
        try session.disableAutoRenewForTransaction(identifier: UInt(transaction.id))
        func waitForMonthly(present: Bool) async throws -> Bool {
            for _ in 0..<150 {
                var active = false
                for await item in StoreKit.Transaction.currentEntitlements {
                    if case .verified(let t) = item, t.productID == monthly { active = true }
                }
                if active == present { return true }
                try await Task.sleep(nanoseconds: 100_000_000)
            }
            return false
        }
        let purchased = try await waitForMonthly(present: true)
        XCTAssertTrue(purchased, "Prove Monthly is active before checking expiry")
        await transaction.finish()
        let expired = try await waitForMonthly(present: false)
        XCTAssertTrue(expired, "Expired Monthly must leave current entitlements")
        XCTAssertLessThanOrEqual(try XCTUnwrap(transaction.expirationDate), Date())
        XCTAssertFalse(try XCTUnwrap(session.allTransactions().first).autoRenewingEnabled)
    }
    @MainActor func testUnknownProductCannotOpenPurchase() async throws {
        do { _ = try await CineGeekTestStore.purchase(productId: "unapproved", account: account); XCTFail("Unknown product purchased") }
        catch CineGeekStoreError.unknownProduct { }
    }
    @MainActor func testAskToBuyStaysPendingUntilApproval() async throws {
        session.askToBuyEnabled = true
        let result = try await CineGeekTestStore.purchase(productId: monthly, account: account)
        XCTAssertEqual(result["state"] as? String, "pending")
        XCTAssertNil(result["transaction"])
        let pending = try XCTUnwrap(session.allTransactions().first)
        try session.approveAskToBuyTransaction(identifier: pending.identifier)
        // Approval is synchronous in SKTestSession, but the app's StoreKit
        // transaction cache receives that approval asynchronously.
        var restored = try await CineGeekTestStore.history(account: account)
        for _ in 0..<40 where restored.isEmpty {
            try await Task.sleep(nanoseconds: 50_000_000)
            restored = try await CineGeekTestStore.history(account: account)
        }
        XCTAssertEqual(restored.count, 1)
    }
    func testRenewalHistoryRetainsOriginalOwner() async throws {
        // Apple simulates renewals up to now from this historical purchase.
        _ = try await session.buyProduct(identifier: monthly, options: [
            .appAccountToken(account), .purchaseDate(Date().addingTimeInterval(-40 * 86400))
        ])
        // The generated renewals reach the app's StoreKit cache asynchronously.
        // Wait for the required history; retain every ownership/count assertion.
        var records = try await CineGeekTestStore.history(account: account)
        for _ in 0..<40 where records.count < 2 {
            try await Task.sleep(nanoseconds: 50_000_000)
            records = try await CineGeekTestStore.history(account: account)
        }
        XCTAssertGreaterThanOrEqual(records.count, 2)
        XCTAssertEqual(Set(records.compactMap { $0["originalId"] as? String }).count, 1)
        XCTAssertTrue(records.allSatisfy { $0["accountToken"] as? String == account.uuidString.lowercased() })
    }
    func testReviewGateAllowsOnlyConfiguredAppleSandboxInRelease() {
        XCTAssertTrue(CineGeekSandboxStore.reviewAllowed(configured: true, environment: .sandbox, bundleID: "app.cinegeek.mobile"))
        XCTAssertFalse(CineGeekSandboxStore.reviewAllowed(configured: false, environment: .sandbox, bundleID: "app.cinegeek.mobile"))
        XCTAssertFalse(CineGeekSandboxStore.reviewAllowed(configured: true, environment: .production, bundleID: "app.cinegeek.mobile"))
        XCTAssertFalse(CineGeekSandboxStore.reviewAllowed(configured: true, environment: .xcode, bundleID: "app.cinegeek.mobile"))
        XCTAssertFalse(CineGeekSandboxStore.reviewAllowed(configured: true, environment: .sandbox, bundleID: "other.app"))
    }

}
