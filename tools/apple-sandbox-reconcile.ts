type BatchResult = {cursor: string; completed: number; complete: boolean};

// Sandbox-only fallback for missing Apple webhooks. Reuses the same fresh
// Apple verification + allowlisted, atomic delivery as the request handlers.
// No public admin route, keep-alive traffic, or unverified entitlement writes.
export function startSandboxReconciliation(
  reconcile: (after: string, limit: number) => Promise<BatchResult>,
  report: (result: {completed: number; complete: boolean}) => void = () => {},
) {
  let stopped = false, running = false, cursor = '';
  const tick = async () => {
    if (stopped || running) return;
    running = true;
    try {
      const result = await reconcile(cursor, 10);
      if (stopped) return;
      cursor = result.complete ? '' : result.cursor;
      report({completed: result.completed, complete: result.complete});
    } catch {
      // A failed Apple check cannot revoke or extend access. Retry from the
      // last durable cursor on the next tick; never overlap slow requests.
      if (!stopped) report({completed: 0, complete: false});
    } finally { running = false; }
  };
  const timer = setInterval(() => { void tick(); }, 60_000);
  timer.unref?.();
  void tick();
  return () => { stopped = true; clearInterval(timer); };
}
