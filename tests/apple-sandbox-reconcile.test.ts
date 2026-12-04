import {afterEach, expect, it, vi} from 'vitest';
import {startSandboxReconciliation} from '../tools/apple-sandbox-reconcile';
afterEach(() => { vi.useRealTimers(); });
it('recovers at startup and periodically rescans without exposing a grant route', async () => {
  vi.useFakeTimers();
  const work = vi.fn(async () => ({cursor: '10', completed: 1, complete: true}));
  const stop = startSandboxReconciliation(work);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(work.mock.calls).toEqual([['', 10], ['', 10]]);
  stop(); await vi.advanceTimersByTimeAsync(120_000);
  expect(work).toHaveBeenCalledTimes(2);
});
it('does not overlap a slow verification or start work after shutdown', async () => {
  vi.useFakeTimers();
  let finish!: (r: {cursor: string; completed: number; complete: boolean}) => void;
  const work = vi.fn(() => new Promise<{cursor: string; completed: number; complete: boolean}>(r => { finish = r; }));
  const report = vi.fn(); const stop = startSandboxReconciliation(work, report);
  await vi.advanceTimersByTimeAsync(180_000);
  expect(work).toHaveBeenCalledOnce(); stop();
  finish({cursor: '10', completed: 1, complete: true});
  await vi.advanceTimersByTimeAsync(60_000);
  expect(report).not.toHaveBeenCalled(); expect(work).toHaveBeenCalledOnce();
});
it('retries from the durable cursor after a partial failure', async () => {
  vi.useFakeTimers();
  const work = vi.fn().mockResolvedValueOnce({cursor: '10', completed: 1, complete: false})
    .mockRejectedValueOnce(new Error('network failure'))
    .mockResolvedValue({cursor: '20', completed: 1, complete: true});
  const stop = startSandboxReconciliation(work);
  await vi.advanceTimersByTimeAsync(180_000);
  expect(work.mock.calls).toEqual([['', 10], ['10', 10], ['10', 10], ['', 10]]);
  stop();
});
