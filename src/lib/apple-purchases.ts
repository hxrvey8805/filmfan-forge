export interface ProductionReceipt {
  id: string; accountToken: string; environment: 'Production'; signedTransactionInfo: string;
}
export interface PurchaseConfiguration {environment: 'Production'; salesEnabled: boolean; restoreEnabled: boolean}
export type PurchaseEnvironment = 'Production' | 'Sandbox';
export interface AppPurchaseConfiguration {environment: PurchaseEnvironment; salesEnabled: boolean; restoreEnabled: boolean; purchaseAccountToken?: string}
export type AppReceipt = Omit<ProductionReceipt, 'environment'> & {environment: PurchaseEnvironment};
export function readPurchaseConfiguration(value: unknown): PurchaseConfiguration | null {
  return readAppPurchaseConfiguration(value, 'Production') as PurchaseConfiguration | null;
}
export function readAppPurchaseConfiguration(value: unknown, environment: PurchaseEnvironment): AppPurchaseConfiguration | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (v.environment !== environment || typeof v.salesEnabled !== 'boolean' || typeof v.restoreEnabled !== 'boolean'
    || (v.purchaseAccountToken !== undefined && (typeof v.purchaseAccountToken !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v.purchaseAccountToken)))
    || (v.salesEnabled && !v.restoreEnabled)) return null;
  return v as unknown as AppPurchaseConfiguration;
}
type Account = {id: string; token: string};
type DeliveryDependencies = {
  account(): Promise<Account | null>;
  send(jws: string, token: string, restoring?: boolean): Promise<unknown>;
  finish(id: string, account: string): Promise<void>;
};
export function deliverProductionReceipt(receipt: ProductionReceipt, deps: DeliveryDependencies) {
  return deliverAppReceipt(receipt, 'Production', deps);
}
export async function deliverAppReceipt(receipt: AppReceipt, environment: PurchaseEnvironment, deps: DeliveryDependencies, restoring = false, purchaseAccountToken?: string) {
  const account = await deps.account();
  if (!account || receipt.environment !== environment || (!restoring && receipt.accountToken !== (purchaseAccountToken ?? account.id))
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(receipt.accountToken)
    || !/^\d{1,30}$/.test(receipt.id) || typeof receipt.signedTransactionInfo !== 'string'
    || receipt.signedTransactionInfo.length < 10 || receipt.signedTransactionInfo.length > 24000) {
    throw Error('The purchase belongs to a different account or environment.');
  }
  const value = restoring ? await deps.send(receipt.signedTransactionInfo, account.token, true) : await deps.send(receipt.signedTransactionInfo, account.token);
  const ack = value as Record<string, unknown> | null;
  if (!ack || ack.acknowledged !== true || ack.environment !== environment
    || typeof ack.transactionId !== 'string' || !/^\d{1,30}$/.test(ack.transactionId)
    || !['free', 'monthly', 'annual'].includes(String(ack.plan))
    || typeof ack.purchasesEnabled !== 'boolean' || (environment === 'Sandbox' && ack.purchasesEnabled !== false)
    || (await deps.account())?.id !== account.id) {
    throw Error('Purchase verification is pending. Restore to retry.');
  }
  // Finish the submitted receipt after the server has durably reconciled its
  // lineage (which can now contain a newer renewal). Never grant from this ack.
  await deps.finish(receipt.id, receipt.accountToken);
  return {plan: ack.plan as 'free' | 'monthly' | 'annual'};
}
