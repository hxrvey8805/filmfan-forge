import Capacitor
import StoreKit

enum CineGeekStoreError: Error { case disabled, unverified, wrongAccount, unknownProduct, missingTransaction, sandboxReceiptUnavailable, sandboxReceiptUnverified, sandboxEnvironment }

// Fixed messages only: never expose receipts, account tokens or Apple's userInfo.
func cineGeekPurchaseFailure(_ error: Error) -> (code: String, message: String) {
    switch error {
    case CineGeekStoreError.wrongAccount:
        return ("purchase_account_mismatch", "This Apple purchase belongs to a different CineGeek account. Sign in to that account to restore it.")
    case CineGeekStoreError.unknownProduct:
        return ("purchase_product_unavailable", "Apple could not load this plan. Please try again shortly.")
    case CineGeekStoreError.unverified, CineGeekStoreError.sandboxReceiptUnverified, CineGeekStoreError.sandboxEnvironment:
        return ("purchase_unverified", "Apple could not verify this purchase. Your CineGeek plan has not changed.")
    case CineGeekStoreError.disabled:
        return ("purchase_unavailable", "Purchases are not available in this build.")
    default:
        return ("purchase_store_error", "Apple could not complete this purchase. Please try again or use Restore purchases.")
    }
}

private func cineGeekSandboxDiagnostic(_ stage: String, product: String, error: Error? = nil) {
    #if DEBUG
    let plan = product == "app.cinegeek.mobile.pro.monthly" ? "monthly" : product == "app.cinegeek.mobile.pro.annual" ? "annual" : "unknown"
    var detail = ""
    if let error {
        detail = " reason=\(cineGeekPurchaseFailure(error).code)"
        // Domain and numeric code only; descriptions/userInfo may contain private data.
        var current: NSError? = error as NSError
        for _ in 0..<3 {
            guard let item = current else { break }
            let domain = item.domain.filter { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "." || $0 == "_") }.prefix(80)
            detail += " domain=\(domain) code=\(item.code)"
            current = item.userInfo[NSUnderlyingErrorKey] as? NSError
        }
    }
    print("[CineGeekPurchase] plan=\(plan) stage=\(stage)\(detail)")
    #endif
}

// Xcode simulations only. A release build cannot open a purchase sheet.
// The separate Sandbox adapter below requires server acknowledgement.
@available(iOS 16.0, *)
enum CineGeekTestStore {
    static let products: Set<String> = [
        "app.cinegeek.mobile.pro.monthly", "app.cinegeek.mobile.pro.annual",
        "app.cinegeek.mobile.test.questions5"
    ]
    static var optedIn: Bool {
        #if DEBUG
        return ProcessInfo.processInfo.arguments.contains("--cinegeek-storekit-tests")
        #else
        return false
        #endif
    }
    static func requireLocalStore() async throws {
        guard optedIn else { throw CineGeekStoreError.disabled }
        let result = try await AppTransaction.shared
        guard case .verified(let app) = result, app.bundleID == "app.cinegeek.mobile",
              app.environment == .xcode else { throw CineGeekStoreError.disabled }
    }
    static func verified(_ result: VerificationResult<StoreKit.Transaction>, account: UUID) throws -> StoreKit.Transaction {
        guard case .verified(let t) = result, t.environment == .xcode else { throw CineGeekStoreError.unverified }
        guard t.appAccountToken == account else { throw CineGeekStoreError.wrongAccount }
        guard products.contains(t.productID) else { throw CineGeekStoreError.unknownProduct }
        return t
    }
    static func payload(_ t: StoreKit.Transaction) -> [String: Any] {
        func ms(_ date: Date) -> Int64 { Int64((date.timeIntervalSince1970 * 1000).rounded()) }
        return ["id": String(t.id), "originalId": String(t.originalID), "productId": t.productID,
                "accountToken": t.appAccountToken!.uuidString.lowercased(), "environment": "Xcode",
                "purchasedAt": ms(t.purchaseDate), "signedAt": ms(t.signedDate),
                "expiresAt": t.expirationDate.map { ms($0) as Any } ?? NSNull(),
                "revokedAt": t.revocationDate.map { ms($0) as Any } ?? NSNull(), "upgraded": t.isUpgraded]
    }
    static func history(account: UUID) async throws -> [[String: Any]] {
        try await requireLocalStore()
        var records: [[String: Any]] = []
        for await result in StoreKit.Transaction.all {
            // Restores must not transfer purchases from another CineGeek account.
            guard let t = try? verified(result, account: account) else { continue }
            records.append(payload(t))
        }
        return records
    }
    @MainActor static func purchase(productId: String, account: UUID) async throws -> [String: Any] {
        try await requireLocalStore()
        guard products.contains(productId), let product = try await Product.products(for: [productId]).first else {
            throw CineGeekStoreError.unknownProduct
        }
        switch try await product.purchase(options: [.appAccountToken(account)]) {
        case .success(let result):
            return ["state": "purchased", "transaction": payload(try verified(result, account: account))]
        case .pending: return ["state": "pending"]
        case .userCancelled: return ["state": "cancelled"]
        @unknown default: throw CineGeekStoreError.unverified
        }
    }
    static func finish(id: String, account: UUID) async throws {
        try await requireLocalStore()
        for await result in StoreKit.Transaction.all {
            guard let t = try? verified(result, account: account), String(t.id) == id else { continue }
            await t.finish(); return
        }
        throw CineGeekStoreError.missingTransaction
    }
}

// Real Apple Sandbox, deliberately separate from Xcode's simulated receipts.
// Debug lab remains isolated. The explicit review adapter also works in Release,
// but only with Apple-verified Sandbox environment and server-enrolled accounts.
@available(iOS 16.0, *)
enum CineGeekSandboxStore {
    static let products: Set<String> = ["app.cinegeek.mobile.pro.monthly", "app.cinegeek.mobile.pro.annual"]
    static var optedIn: Bool {
        #if DEBUG
        return ProcessInfo.processInfo.arguments.contains("--cinegeek-apple-sandbox-tests")
            && !ProcessInfo.processInfo.arguments.contains("--cinegeek-storekit-tests")
        #else
        return false
        #endif
    }
    static func allowed(debug: Bool, arguments: [String], environment: AppStore.Environment, bundleID: String) -> Bool {
        debug && arguments.contains("--cinegeek-apple-sandbox-tests")
            && !arguments.contains("--cinegeek-storekit-tests")
            && environment == .sandbox && bundleID == "app.cinegeek.mobile"
    }
    static var reviewOptedIn: Bool { Bundle.main.object(forInfoDictionaryKey: "CineGeekReviewPurchasesEnabled") as? Bool == true }
    static func reviewAllowed(configured: Bool, environment: AppStore.Environment, bundleID: String) -> Bool {
        configured && environment == .sandbox && bundleID == "app.cinegeek.mobile"
    }
    static func requireSandbox(refresh: Bool = false, review: Bool = false) async throws {
        if review {
            guard reviewOptedIn else { throw CineGeekStoreError.disabled }
            let result = try await AppTransaction.shared
            guard case .verified(let app) = result,
                  reviewAllowed(configured: reviewOptedIn, environment: app.environment, bundleID: app.bundleID)
            else { throw CineGeekStoreError.unverified }
            return
        }
        #if DEBUG
        guard optedIn else {
            throw CineGeekStoreError.disabled
        }
        let result: VerificationResult<AppTransaction>
        do {
            // refresh() may prompt for Apple sign-in: only the explicit UI
            // "Connect Apple Sandbox" action opts into it, never startup.
            if refresh { result = try await AppTransaction.refresh() }
            else { result = try await AppTransaction.shared }
        }
        catch { throw CineGeekStoreError.sandboxReceiptUnavailable }
        guard case .verified(let app) = result else { throw CineGeekStoreError.sandboxReceiptUnverified }
        guard allowed(debug: true, arguments: ProcessInfo.processInfo.arguments,
                      environment: app.environment, bundleID: app.bundleID) else { throw CineGeekStoreError.sandboxEnvironment }
        #else
        throw CineGeekStoreError.disabled
        #endif
    }
    static func verified(_ result: VerificationResult<StoreKit.Transaction>, account: UUID) throws -> StoreKit.Transaction {
        guard case .verified(let t) = result, t.environment == .sandbox else { throw CineGeekStoreError.unverified }
        guard t.appAccountToken == account else { throw CineGeekStoreError.wrongAccount }
        guard products.contains(t.productID) else { throw CineGeekStoreError.unknownProduct }
        return t
    }
    static func payload(_ result: VerificationResult<StoreKit.Transaction>, account: UUID) throws -> [String: Any] {
        let t = try verified(result, account: account)
        return ["id": String(t.id), "accountToken": account.uuidString.lowercased(),
                "environment": "Sandbox", "signedTransactionInfo": result.jwsRepresentation]
    }
    @MainActor static func purchase(productId: String, account: UUID, review: Bool = false) async throws -> [String: Any] {
        try await requireSandbox(review: review)
        guard products.contains(productId), let product = try await Product.products(for: [productId]).first else {
            throw CineGeekStoreError.unknownProduct
        }
        cineGeekSandboxDiagnostic("requesting_apple", product: productId)
        switch try await product.purchase(options: [.appAccountToken(account)]) {
        case .success(let result):
            cineGeekSandboxDiagnostic("apple_returned_transaction", product: productId)
            return ["state": "purchased", "receipt": try payload(result, account: account)]
        case .pending: return ["state": "pending"]
        case .userCancelled: return ["state": "cancelled"]
        @unknown default: throw CineGeekStoreError.unverified
        }
    }
    static func history(account: UUID, review: Bool = false) async throws -> [[String: Any]] {
        try await requireSandbox(review: review)
        // Send the latest receipt for each subscription plus unfinished deliveries.
        // The server re-reads Apple state, including expiry and refunds.
        var latest: [UInt64: (StoreKit.Transaction, VerificationResult<StoreKit.Transaction>)] = [:]
        var pending: [UInt64: VerificationResult<StoreKit.Transaction>] = [:]
        for await result in StoreKit.Transaction.all {
            guard let t = try? verified(result, account: account) else { continue }
            if latest[t.originalID] == nil || latest[t.originalID]!.0.signedDate < t.signedDate {
                latest[t.originalID] = (t, result)
            }
        }
        for item in latest.values { pending[item.0.id] = item.1 }
        for await result in StoreKit.Transaction.unfinished {
            if let t = try? verified(result, account: account) { pending[t.id] = result }
        }
        guard pending.count <= 50 else { throw CineGeekStoreError.unverified }
        return try pending.sorted { $0.key < $1.key }.map { try payload($0.value, account: account) }
    }
    // Only explicit Restore asks Apple for receipts belonging to a lost guest.
    // Server verification and the transactional owner check decide eligibility.
    static func restorable(account: UUID, review: Bool = false) async throws -> [[String: Any]] {
        var receipts = try await history(account: account, review: review)
        for await result in StoreKit.Transaction.currentEntitlements {
            guard case .verified(let t) = result, t.environment == .sandbox,
                  let originalAccount = t.appAccountToken, originalAccount != account,
                  products.contains(t.productID), t.ownershipType == .purchased,
                  t.revocationDate == nil, !t.isUpgraded else { continue }
            receipts.append(try payload(result, account: originalAccount))
        }
        guard receipts.count <= 50 else { throw CineGeekStoreError.unverified }
        return receipts
    }
    static func finish(id: String, account: UUID, review: Bool = false) async throws {
        try await requireSandbox(review: review)
        for await result in StoreKit.Transaction.all {
            guard let t = try? verified(result, account: account), String(t.id) == id else { continue }
            await t.finish(); return
        }
        throw CineGeekStoreError.missingTransaction
    }
}

// Release-capable adapter. The app must be verified as Production, and the
// authenticated server sales policy is checked by the client before purchase.
// TestFlight/App Review continue to use the separate verified Sandbox adapter.
@available(iOS 16.0, *)
enum CineGeekProductionStore {
    static let products: Set<String> = ["app.cinegeek.mobile.pro.monthly", "app.cinegeek.mobile.pro.annual"]
    // Missing configuration is OFF in every build. JS/local storage cannot
    // enable this flag. The release candidate opts in; server sales stay off
    // until launch is approved. Restore remains independent of new sales.
    static var optedIn: Bool { Bundle.main.object(forInfoDictionaryKey: "CineGeekProductionPurchasesEnabled") as? Bool == true }
    static func allowed(configured: Bool, environment: AppStore.Environment, bundleID: String) -> Bool {
        configured && environment == .production && bundleID == "app.cinegeek.mobile"
    }
    static func requireProduction() async throws {
        guard optedIn else { throw CineGeekStoreError.disabled }
        let result = try await AppTransaction.shared
        guard case .verified(let app) = result,
              allowed(configured: optedIn, environment: app.environment, bundleID: app.bundleID)
        else { throw CineGeekStoreError.unverified }
    }
    static func verified(_ result: VerificationResult<StoreKit.Transaction>, account: UUID) throws -> StoreKit.Transaction {
        guard case .verified(let t) = result, t.environment == .production else { throw CineGeekStoreError.unverified }
        guard t.appAccountToken == account else { throw CineGeekStoreError.wrongAccount }
        guard products.contains(t.productID) else { throw CineGeekStoreError.unknownProduct }
        return t
    }
    static func payload(_ result: VerificationResult<StoreKit.Transaction>, account: UUID) throws -> [String: Any] {
        let t = try verified(result, account: account)
        return ["id": String(t.id), "accountToken": account.uuidString.lowercased(),
                "environment": "Production", "signedTransactionInfo": result.jwsRepresentation]
    }
    @MainActor static func purchase(productId: String, account: UUID) async throws -> [String: Any] {
        try await requireProduction()
        guard products.contains(productId), let product = try await Product.products(for: [productId]).first else {
            throw CineGeekStoreError.unknownProduct
        }
        switch try await product.purchase(options: [.appAccountToken(account)]) {
        case .success(let result): return ["state": "purchased", "receipt": try payload(result, account: account)]
        case .pending: return ["state": "pending"]
        case .userCancelled: return ["state": "cancelled"]
        @unknown default: throw CineGeekStoreError.unverified
        }
    }
    static func history(account: UUID) async throws -> [[String: Any]] {
        try await requireProduction()
        // Send the latest receipt for each subscription plus unfinished deliveries.
        // The server re-reads Apple state, including expiry and refunds.
        var latest: [UInt64: (StoreKit.Transaction, VerificationResult<StoreKit.Transaction>)] = [:]
        var pending: [UInt64: VerificationResult<StoreKit.Transaction>] = [:]
        for await result in StoreKit.Transaction.all {
            guard let t = try? verified(result, account: account) else { continue }
            if latest[t.originalID] == nil || latest[t.originalID]!.0.signedDate < t.signedDate {
                latest[t.originalID] = (t, result)
            }
        }
        for item in latest.values { pending[item.0.id] = item.1 }
        for await result in StoreKit.Transaction.unfinished {
            if let t = try? verified(result, account: account) { pending[t.id] = result }
        }
        guard pending.count <= 50 else { throw CineGeekStoreError.unverified }
        return try pending.sorted { $0.key < $1.key }.map { try payload($0.value, account: account) }
    }
    // Only explicit Restore asks Apple for receipts belonging to a lost guest.
    // Server verification and the transactional owner check decide eligibility.
    static func restorable(account: UUID) async throws -> [[String: Any]] {
        var receipts = try await history(account: account)
        for await result in StoreKit.Transaction.currentEntitlements {
            guard case .verified(let t) = result, t.environment == .production,
                  let originalAccount = t.appAccountToken, originalAccount != account,
                  products.contains(t.productID), t.ownershipType == .purchased,
                  t.revocationDate == nil, !t.isUpgraded else { continue }
            receipts.append(try payload(result, account: originalAccount))
        }
        guard receipts.count <= 50 else { throw CineGeekStoreError.unverified }
        return receipts
    }
    static func finish(id: String, account: UUID) async throws {
        try await requireProduction()
        for await result in StoreKit.Transaction.all {
            guard let t = try? verified(result, account: account), String(t.id) == id else { continue }
            await t.finish(); return
        }
        throw CineGeekStoreError.missingTransaction
    }
}

@objc(CineGeekPurchasesPlugin)
public class CineGeekPurchasesPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "CineGeekPurchasesPlugin"
    public let jsName = "CineGeekPurchases"
    public let pluginMethods: [CAPPluginMethod] = ["status", "products", "purchase", "restore", "history", "finish", "manageSubscriptions",
        "sandboxStatus", "sandboxProducts", "sandboxPurchase", "sandboxRestore", "sandboxHistory", "sandboxFinish", "productionStatus", "productionProducts", "productionPurchase", "productionHistory", "productionRestore", "productionFinish", "reviewStatus", "reviewProducts", "reviewPurchase", "reviewHistory", "reviewRestore", "reviewFinish", "reviewTestRefund"].map {
        CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise)
    }
    private var updates: Task<Void, Never>?
    @objc func manageSubscriptions(_ call: CAPPluginCall) {
        Task { @MainActor in
            do {
                guard #available(iOS 16.0, *), let scene = self.bridge?.viewController?.view.window?.windowScene
                else { throw CineGeekStoreError.disabled }
                switch call.getString("environment") {
                case "Sandbox": try await CineGeekSandboxStore.requireSandbox(review: true)
                case "Production": try await CineGeekProductionStore.requireProduction()
                default: throw CineGeekStoreError.disabled
                }
                try await AppStore.showManageSubscriptions(in: scene)
                call.resolve()
            } catch { call.reject("Apple subscription management is unavailable.") }
        }
    }
    deinit { updates?.cancel() }
    private func startUpdates() {
        guard updates == nil, #available(iOS 16.0, *), (CineGeekTestStore.optedIn || CineGeekProductionStore.optedIn || CineGeekSandboxStore.optedIn || CineGeekSandboxStore.reviewOptedIn) else { return }
        updates = Task { @MainActor [weak self] in
            for await _ in StoreKit.Transaction.updates {
                if Task.isCancelled { return }
                self?.notifyListeners("transactionsChanged", data: [:])
            }
        }
    }
    @objc func status(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard #available(iOS 16.0, *) else { call.resolve(["enabled": false, "environment": "disabled"]); return }
            do { try await CineGeekTestStore.requireLocalStore(); startUpdates(); call.resolve(["enabled": true, "environment": "Xcode"]) }
            catch { call.resolve(["enabled": false, "environment": "disabled"]) }
        }
    }
    @objc func products(_ call: CAPPluginCall) {
        Task { @MainActor in
            do {
                guard #available(iOS 16.0, *) else { throw CineGeekStoreError.disabled }
                try await CineGeekTestStore.requireLocalStore()
                let products = try await Product.products(for: CineGeekTestStore.products)
                call.resolve(["products": products.map { product -> [String: Any] in
                    var item: [String: Any] = ["id": product.id, "name": product.displayName, "price": product.displayPrice]
                    if product.id == "app.cinegeek.mobile.pro.annual" {
                        item["monthlyEquivalent"] = (product.price / 12).formatted(product.priceFormatStyle)
                        if let monthly = products.first(where: { $0.id == "app.cinegeek.mobile.pro.monthly" }),
                           monthly.price > 0, product.price > 0,
                           monthly.priceFormatStyle.currencyCode == product.priceFormatStyle.currencyCode {
                            let saving = NSDecimalNumber(decimal: (1 - product.price / (monthly.price * 12)) * 100).doubleValue.rounded()
                            if saving > 0 && saving < 100 { item["annualSavingPercent"] = Int(saving) }
                        }
                    }
                    return item
                }])
            } catch { call.reject("Local purchase testing is unavailable.") }
        }
    }
    @objc func purchase(_ call: CAPPluginCall) {
        Task { @MainActor in
            do {
                guard #available(iOS 16.0, *), let account = UUID(uuidString: call.getString("accountToken") ?? ""),
                      let id = call.getString("productId") else { throw CineGeekStoreError.disabled }
                call.resolve(try await CineGeekTestStore.purchase(productId: id, account: account))
            } catch { call.reject("The test purchase could not complete. No live access was changed.") }
        }
    }
    @objc func history(_ call: CAPPluginCall) { readHistory(call, restoring: false) }
    @objc func restore(_ call: CAPPluginCall) { readHistory(call, restoring: true) }
    private func readHistory(_ call: CAPPluginCall, restoring: Bool) {
        Task { @MainActor in
            do {
                guard #available(iOS 16.0, *), let account = UUID(uuidString: call.getString("accountToken") ?? "") else {
                    throw CineGeekStoreError.disabled
                }
                try await CineGeekTestStore.requireLocalStore()
                if restoring { try await AppStore.sync() }
                call.resolve(["transactions": try await CineGeekTestStore.history(account: account)])
            } catch { call.reject("Test purchases could not be restored. Try again.") }
        }
    }
    @objc func finish(_ call: CAPPluginCall) {
        Task { @MainActor in
            do {
                guard #available(iOS 16.0, *), let account = UUID(uuidString: call.getString("accountToken") ?? ""),
                      let id = call.getString("id") else { throw CineGeekStoreError.disabled }
                try await CineGeekTestStore.finish(id: id, account: account)
                call.resolve()
            } catch { call.reject("Test purchase saved; acknowledgement will be retried.") }
        }
    }
    @objc func sandboxStatus(_ call: CAPPluginCall) {
        Task { @MainActor in
            do {
                guard #available(iOS 16.0, *) else { throw CineGeekStoreError.disabled }
                try await CineGeekSandboxStore.requireSandbox(refresh: call.getBool("refresh") == true)
                call.resolve(["configured": true, "enabled": true, "environment": "Sandbox"])
            } catch {
                var configured = false
                if #available(iOS 16.0, *) { configured = CineGeekSandboxStore.optedIn }
                let reason: String
                switch error {
                case CineGeekStoreError.sandboxReceiptUnavailable: reason = "apple_receipt_unavailable"
                case CineGeekStoreError.sandboxReceiptUnverified: reason = "apple_receipt_unverified"
                case CineGeekStoreError.sandboxEnvironment: reason = "apple_environment_unconfirmed"
                default: reason = "test_launch_required"
                }
                // Only a non-sensitive diagnostic; never logs receipt/account data.
                print("[CineGeekSandbox] \(reason)")
                call.resolve(["configured": configured, "enabled": false, "environment": "disabled", "reason": reason])
            }
        }
    }
    @objc func sandboxProducts(_ call: CAPPluginCall) {
        Task { @MainActor in
            do {
                guard #available(iOS 16.0, *) else { throw CineGeekStoreError.disabled }
                try await CineGeekSandboxStore.requireSandbox()
                let products = try await Product.products(for: CineGeekSandboxStore.products)
                call.resolve(["products": products.map { product -> [String: Any] in
                    var item: [String: Any] = ["id": product.id, "name": product.displayName, "price": product.displayPrice]
                    if product.id == "app.cinegeek.mobile.pro.annual" {
                        item["monthlyEquivalent"] = (product.price / 12).formatted(product.priceFormatStyle)
                        if let monthly = products.first(where: { $0.id == "app.cinegeek.mobile.pro.monthly" }),
                           monthly.price > 0, product.price > 0,
                           monthly.priceFormatStyle.currencyCode == product.priceFormatStyle.currencyCode {
                            let saving = NSDecimalNumber(decimal: (1 - product.price / (monthly.price * 12)) * 100).doubleValue.rounded()
                            if saving > 0 && saving < 100 { item["annualSavingPercent"] = Int(saving) }
                        }
                    }
                    return item
                }])
            } catch { call.reject("Apple Sandbox products are unavailable.") }
        }
    }
    @objc func sandboxPurchase(_ call: CAPPluginCall) {
        Task { @MainActor in
            do {
                guard #available(iOS 16.0, *), let account = UUID(uuidString: call.getString("accountToken") ?? ""),
                      let id = call.getString("productId") else { throw CineGeekStoreError.disabled }
                call.resolve(try await CineGeekSandboxStore.purchase(productId: id, account: account))
            } catch { call.reject("The Sandbox purchase did not complete. No live access was changed.") }
        }
    }
    @objc func sandboxHistory(_ call: CAPPluginCall) { sandboxRead(call, restoring: false) }
    @objc func sandboxRestore(_ call: CAPPluginCall) { sandboxRead(call, restoring: true) }
    private func sandboxRead(_ call: CAPPluginCall, restoring: Bool) {
        Task { @MainActor in
            do {
                guard #available(iOS 16.0, *), let account = UUID(uuidString: call.getString("accountToken") ?? "") else {
                    throw CineGeekStoreError.disabled
                }
                try await CineGeekSandboxStore.requireSandbox()
                if restoring { try await AppStore.sync() }
                call.resolve(["receipts": try await CineGeekSandboxStore.history(account: account)])
            } catch { call.reject("Sandbox purchases could not be restored. Try again.") }
        }
    }
    @objc func sandboxFinish(_ call: CAPPluginCall) {
        Task { @MainActor in
            do {
                guard #available(iOS 16.0, *), let account = UUID(uuidString: call.getString("accountToken") ?? ""),
                      let id = call.getString("id") else { throw CineGeekStoreError.disabled }
                try await CineGeekSandboxStore.finish(id: id, account: account)
                call.resolve()
            } catch { call.reject("Sandbox delivery will be acknowledged on the next restore.") }
        }
    }
    @objc func productionStatus(_ call: CAPPluginCall) {
        Task { @MainActor in
            do {
                guard #available(iOS 16.0, *) else { throw CineGeekStoreError.disabled }
                try await CineGeekProductionStore.requireProduction()
                startUpdates()
                call.resolve(["enabled": true, "environment": "Production"])
            } catch { call.resolve(["enabled": false, "environment": "disabled"]) }
        }
    }
    @objc func productionProducts(_ call: CAPPluginCall) {
        Task { @MainActor in
            do {
                guard #available(iOS 16.0, *) else { throw CineGeekStoreError.disabled }
                try await CineGeekProductionStore.requireProduction()
                let products = try await Product.products(for: CineGeekProductionStore.products)
                call.resolve(["products": products.map { product -> [String: Any] in
                    var item: [String: Any] = ["id": product.id, "name": product.displayName, "price": product.displayPrice]
                    if product.id == "app.cinegeek.mobile.pro.annual" {
                        item["monthlyEquivalent"] = (product.price / 12).formatted(product.priceFormatStyle)
                        if let monthly = products.first(where: { $0.id == "app.cinegeek.mobile.pro.monthly" }),
                           monthly.price > 0, product.price > 0,
                           monthly.priceFormatStyle.currencyCode == product.priceFormatStyle.currencyCode {
                            let saving = NSDecimalNumber(decimal: (1 - product.price / (monthly.price * 12)) * 100).doubleValue.rounded()
                            if saving > 0 && saving < 100 { item["annualSavingPercent"] = Int(saving) }
                        }
                    }
                    return item
                }])
            } catch { call.reject("Apple Production products are unavailable.") }
        }
    }
    @objc func productionPurchase(_ call: CAPPluginCall) {
        Task { @MainActor in
            do {
                guard #available(iOS 16.0, *), let account = UUID(uuidString: call.getString("accountToken") ?? ""),
                      let id = call.getString("productId") else { throw CineGeekStoreError.disabled }
                call.resolve(try await CineGeekProductionStore.purchase(productId: id, account: account))
            } catch { call.reject("The Production purchase did not complete. No live access was changed.") }
        }
    }
    @objc func productionHistory(_ call: CAPPluginCall) { productionRead(call, restoring: false) }
    @objc func productionRestore(_ call: CAPPluginCall) { productionRead(call, restoring: true) }
    private func productionRead(_ call: CAPPluginCall, restoring: Bool) {
        Task { @MainActor in
            do {
                guard #available(iOS 16.0, *), let account = UUID(uuidString: call.getString("accountToken") ?? "") else {
                    throw CineGeekStoreError.disabled
                }
                try await CineGeekProductionStore.requireProduction()
                if restoring { try await AppStore.sync() }
                call.resolve(["receipts": restoring ? try await CineGeekProductionStore.restorable(account: account) : try await CineGeekProductionStore.history(account: account)])
            } catch { call.reject("Production purchases could not be restored. Try again.") }
        }
    }
    @objc func productionFinish(_ call: CAPPluginCall) {
        Task { @MainActor in
            do {
                guard #available(iOS 16.0, *), let account = UUID(uuidString: call.getString("accountToken") ?? ""),
                      let id = call.getString("id") else { throw CineGeekStoreError.disabled }
                try await CineGeekProductionStore.finish(id: id, account: account)
                call.resolve()
            } catch { call.reject("Production delivery will be acknowledged on the next restore.") }
        }
    }
    @objc func reviewStatus(_ call: CAPPluginCall) {
        Task { @MainActor in
            do {
                guard #available(iOS 16.0, *) else { throw CineGeekStoreError.disabled }
                try await CineGeekSandboxStore.requireSandbox(review: true)
                startUpdates()
                #if DEBUG
                let refundTesting = true
                #else
                let refundTesting = false
                #endif
                call.resolve(["enabled": true, "environment": "Sandbox", "refundTestingEnabled": refundTesting])
            } catch { call.resolve(["enabled": false, "environment": "disabled"]) }
        }
    }
    // Private development build only. Never routes to a real purchase or refund.
    @objc func reviewTestRefund(_ call: CAPPluginCall) {
        #if DEBUG
        Task { @MainActor in
            do {
                guard #available(iOS 16.0, *), let account = UUID(uuidString: call.getString("accountToken") ?? ""),
                      let scene = self.bridge?.viewController?.view.window?.windowScene
                else { throw CineGeekStoreError.disabled }
                try await CineGeekSandboxStore.requireSandbox(review: true)
                var latest: StoreKit.Transaction?
                for await result in StoreKit.Transaction.currentEntitlements {
                    guard let t = try? CineGeekSandboxStore.verified(result, account: account),
                          t.revocationDate == nil, !t.isUpgraded else { continue }
                    if latest == nil || t.purchaseDate > latest!.purchaseDate { latest = t }
                }
                guard let transaction = latest else { throw CineGeekStoreError.missingTransaction }
                switch try await transaction.beginRefundRequest(in: scene) {
                case .success: call.resolve(["state": "submitted"])
                case .userCancelled: call.resolve(["state": "cancelled"])
                @unknown default: throw CineGeekStoreError.unverified
                }
            } catch { call.reject("Could not open the Sandbox refund test. An active test subscription on this CineGeek account is required.") }
        }
        #else
        call.reject("Sandbox refund tests are unavailable in release builds.")
        #endif
    }
    @objc func reviewProducts(_ call: CAPPluginCall) {
        Task { @MainActor in
            do {
                guard #available(iOS 16.0, *) else { throw CineGeekStoreError.disabled }
                try await CineGeekSandboxStore.requireSandbox(review: true)
                let products = try await Product.products(for: CineGeekSandboxStore.products)
                call.resolve(["products": products.map { product -> [String: Any] in
                    var item: [String: Any] = ["id": product.id, "name": product.displayName, "price": product.displayPrice]
                    if product.id == "app.cinegeek.mobile.pro.annual" {
                        item["monthlyEquivalent"] = (product.price / 12).formatted(product.priceFormatStyle)
                        if let monthly = products.first(where: { $0.id == "app.cinegeek.mobile.pro.monthly" }),
                           monthly.price > 0, product.price > 0,
                           monthly.priceFormatStyle.currencyCode == product.priceFormatStyle.currencyCode {
                            let saving = NSDecimalNumber(decimal: (1 - product.price / (monthly.price * 12)) * 100).doubleValue.rounded()
                            if saving > 0 && saving < 100 { item["annualSavingPercent"] = Int(saving) }
                        }
                    }
                    return item
                }])
            } catch { call.reject("Apple Sandbox products are unavailable.") }
        }
    }
    @objc func reviewPurchase(_ call: CAPPluginCall) {
        Task { @MainActor in
            do {
                guard #available(iOS 16.0, *), let account = UUID(uuidString: call.getString("accountToken") ?? ""),
                      let id = call.getString("productId") else { throw CineGeekStoreError.disabled }
                call.resolve(try await CineGeekSandboxStore.purchase(productId: id, account: account, review: true))
            } catch {
                cineGeekSandboxDiagnostic("failed", product: call.getString("productId") ?? "", error: error)
                let failure = cineGeekPurchaseFailure(error)
                call.reject(failure.message, failure.code)
            }
        }
    }
    @objc func reviewHistory(_ call: CAPPluginCall) { reviewRead(call, restoring: false) }
    @objc func reviewRestore(_ call: CAPPluginCall) { reviewRead(call, restoring: true) }
    private func reviewRead(_ call: CAPPluginCall, restoring: Bool) {
        Task { @MainActor in
            do {
                guard #available(iOS 16.0, *), let account = UUID(uuidString: call.getString("accountToken") ?? "") else {
                    throw CineGeekStoreError.disabled
                }
                try await CineGeekSandboxStore.requireSandbox(review: true)
                if restoring { try await AppStore.sync() }
                call.resolve(["receipts": restoring ? try await CineGeekSandboxStore.restorable(account: account, review: true) : try await CineGeekSandboxStore.history(account: account, review: true)])
            } catch { call.reject("Sandbox purchases could not be restored. Try again.") }
        }
    }
    @objc func reviewFinish(_ call: CAPPluginCall) {
        Task { @MainActor in
            do {
                guard #available(iOS 16.0, *), let account = UUID(uuidString: call.getString("accountToken") ?? ""),
                      let id = call.getString("id") else { throw CineGeekStoreError.disabled }
                try await CineGeekSandboxStore.finish(id: id, account: account, review: true)
                call.resolve()
            } catch { call.reject("Sandbox delivery will be acknowledged on the next restore.") }
        }
    }
}
