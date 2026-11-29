import type { NativeWatchFocus } from "./watch-focus";

/** Failed cleanup remains queued. A later room must release it before starting. */
export class FocusReleases {
  private pending = new Map<string | symbol, () => Promise<void>>();
  private flushing: Promise<void> | null = null;
  constructor(private native: Pick<NativeWatchFocus, "finish">, private initialization?: Promise<boolean | void>) {}
  async ready() {
    await this.flush();
    if (await this.initialization === false) throw new Error("Focus startup cleanup needs retrying.");
  }
  release(session: string) {
    this.pending.set(session, () => this.native.finish({ session }));
    return this.flush();
  }
  reset(reset: () => Promise<void>) {
    this.pending.set(Symbol("reset"), async () => {
      await reset();
      this.initialization = Promise.resolve(true);
    });
    return this.flush();
  }
  flush(): Promise<void> {
    if (this.flushing) return this.flushing.then(() => this.pending.size ? this.flush() : undefined);
    this.flushing = (async () => {
      for (const [key, finish] of this.pending) {
        await finish();
        this.pending.delete(key);
      }
    })().finally(() => { this.flushing = null; });
    return this.flushing;
  }
}
