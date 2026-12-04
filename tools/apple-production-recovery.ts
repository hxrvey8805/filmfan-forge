interface RecoveryService {
  claimRecovery(): Promise<{lease: string; cursor: string} | null>;
  reconcileBatch(cursor: string, limit: number): Promise<{cursor: string; completed: number; complete: boolean; error?: string}>;
  finishRecovery(lease: string, previous: string, cursor: string, complete: boolean, successful: boolean): Promise<boolean>;
}

// Called by an authenticated, durable scheduler on the chosen billing host.
// No public cron endpoint or in-memory cursor. One bounded batch per job;
// expired worker leases are recoverable and every receipt write is idempotent.
export async function runProductionRecovery(service: RecoveryService) {
  const claim = await service.claimRecovery();
  if (!claim) return {state: 'busy' as const, completed: 0};
  try {
    const result = await service.reconcileBatch(claim.cursor, 5);
    const saved = await service.finishRecovery(claim.lease, claim.cursor, result.cursor, result.complete, !result.error);
    return {state: !saved || result.error ? 'retry' as const : 'saved' as const, completed: result.completed};
  } catch {
    await service.finishRecovery(claim.lease, claim.cursor, claim.cursor, false, false).catch(() => false);
    return {state: 'retry' as const, completed: 0};
  }
}
