import { expect, it, vi } from "vitest";
import { FocusReleases } from "../src/lib/focus-release";

it("retains a failed unmount cleanup and retries it before another session", async () => {
  const finish = vi.fn().mockRejectedValueOnce(new Error("offline bridge")).mockResolvedValue(undefined);
  const releases = new FocusReleases({finish});
  await expect(releases.release("old")).rejects.toThrow("offline bridge");
  await releases.flush();
  expect(finish.mock.calls).toEqual([[{session:"old"}], [{session:"old"}]]);
  await releases.flush(); expect(finish).toHaveBeenCalledTimes(2);
});

it("awaits all queued releases, including one added while a previous release is finishing", async () => {
  let done!: () => void;
  const finish = vi.fn().mockImplementationOnce(() => new Promise<void>(resolve => {done = resolve;})).mockResolvedValue(undefined);
  const releases = new FocusReleases({finish});
  const first = releases.release("one");
  const second = releases.release("two");
  done(); await Promise.all([first,second]);
  expect(finish.mock.calls).toEqual([[{session:"one"}], [{session:"two"}]]);
});

it("a new room waits for an older recovery reset before it can start blocking", async () => {
  let done!: () => void;
  const releases = new FocusReleases({finish:vi.fn().mockResolvedValue(undefined)});
  const reset = releases.reset(() => new Promise<void>(resolve => {done=resolve;}));
  const start = vi.fn();
  const ready = releases.flush().then(start);
  await Promise.resolve(); expect(start).not.toHaveBeenCalled();
  done(); await Promise.all([reset,ready]); expect(start).toHaveBeenCalledTimes(1);
});

it("a successful reset repairs startup readiness for subsequent rooms too", async () => {
  const releases = new FocusReleases({finish:vi.fn().mockResolvedValue(undefined)}, Promise.resolve(false));
  await expect(releases.ready()).rejects.toThrow("cleanup");
  await releases.reset(async () => {});
  await expect(releases.ready()).resolves.toBeUndefined();
  await expect(releases.ready()).resolves.toBeUndefined();
});
