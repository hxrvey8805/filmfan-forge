import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { matchesRule } from "../src/lib/home-lists";
import type { StoredListFacts } from "../src/lib/list-metadata-store";

const disk = vi.hoisted(() => new Map<string, StoredListFacts>());
vi.mock("../src/lib/list-metadata-store", () => ({
  readStoredListFacts: async (keys: string[]) => keys.flatMap(key => { const row = disk.get(key); return row && row.until > Date.now() ? [row] : []; }),
  writeStoredListFacts: async (rows: StoredListFacts[]) => { for (const row of rows) disk.set(row.key, structuredClone(row)); },
}));
const movie = (id: number) => ({ id, type: "movie" as const, title: "Film", posterPath: "" });
const signal = () => new AbortController().signal;
const result = (ids: number[], fields = ["topic"]) => Response.json({ results: { bindings: ids.flatMap(id => fields.map(field => ({
  id: { value: String(id) }, field: { value: field }, value: { value: field === "topic" ? "Christmas film" : "Comedy" },
}))) } });
const idsFrom = (url: string) => [...new URL(url).searchParams.get("query")!.match(/VALUES \?id \{([^}]+)\}/)![1].matchAll(/"(\d+)"/g)].map(match => Number(match[1]));
beforeEach(() => { vi.resetModules(); disk.clear(); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it("reuses fields across different rules and fetches only the newly required details", async () => {
  const { listMetadata } = await import("../src/lib/list-metadata");
  const fetch = vi.fn().mockResolvedValueOnce(result([1], ["topic", "director"])).mockResolvedValueOnce(result([1], ["genre"]));
  vi.stubGlobal("fetch", fetch);
  await listMetadata([movie(1)], signal(), ["topic", "director"]);
  expect((await listMetadata([movie(1)], signal(), ["topic"])).facts.get("movie:1")?.topics).toEqual(["Christmas film"]);
  const combined = await listMetadata([movie(1)], signal(), ["topic", "genre"]);
  expect(combined.facts.get("movie:1")).toMatchObject({ topics: ["Christmas film"], genres: ["Comedy"] });
  expect(fetch).toHaveBeenCalledTimes(2);
  const query = new URL(fetch.mock.calls[1][0]).searchParams.get("query")!;
  expect(query).toContain('BIND("genre"'); expect(query).not.toContain('BIND("topic"');
});

it("restores a 2,000-title scan after an app restart without any catalogue requests, then checks only an addition", async () => {
  const fetch = vi.fn((url: string) => Promise.resolve(result(idsFrom(url))));
  vi.stubGlobal("fetch", fetch);
  const titles = Array.from({ length: 2000 }, (_, i) => movie(i + 1));
  const first = await import("../src/lib/list-metadata");
  expect((await first.listMetadata(titles, signal(), ["topic"])).facts.size).toBe(2000);
  expect(fetch).toHaveBeenCalledTimes(100);
  vi.resetModules(); fetch.mockClear();
  const restarted = await import("../src/lib/list-metadata");
  const restored = await restarted.listMetadata(titles, signal(), ["topic"]);
  expect(restored.facts.size).toBe(2000); expect(restored.failed).toBe(false);
  expect(fetch).not.toHaveBeenCalled();
  await restarted.listMetadata([...titles, movie(2001)], signal(), ["topic"]);
  expect(fetch).toHaveBeenCalledTimes(1); expect(idsFrom(fetch.mock.calls[0][0])).toEqual([2001]);
});

it("preserves completed batches after a failed large scan and retries only missing titles after restart", async () => {
  const fetch = vi.fn((url: string) => {
    const ids = idsFrom(url);
    return Promise.resolve(ids[0] === 21 ? new Response("unavailable", { status: 503 }) : result(ids));
  });
  vi.stubGlobal("fetch", fetch);
  const titles = Array.from({ length: 65 }, (_, i) => movie(i + 1));
  const first = await import("../src/lib/list-metadata");
  const partial = await first.listMetadata(titles, signal(), ["topic"]);
  expect(partial.failed).toBe(true); expect(partial.facts.size).toBe(45);
  vi.resetModules(); fetch.mockClear(); fetch.mockImplementation(url => Promise.resolve(result(idsFrom(url))));
  const restarted = await import("../src/lib/list-metadata");
  const complete = await restarted.listMetadata(titles, signal(), ["topic"]);
  expect(complete.failed).toBe(false); expect(complete.facts.size).toBe(65);
  expect(fetch).toHaveBeenCalledTimes(1); expect(idsFrom(fetch.mock.calls[0][0])).toEqual(Array.from({ length: 20 }, (_, i) => i + 21));
});

it("keeps absent catalogue data unknown and rechecks it without waiting an hour or restarting", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const { listMetadata } = await import("../src/lib/list-metadata");
  const fetch = vi.fn().mockResolvedValueOnce(result([])).mockResolvedValueOnce(result([1]));
  vi.stubGlobal("fetch", fetch);
  const first = await listMetadata([movie(1)], signal(), ["topic"]);
  const rule = { kind: "topic" as const, scope: "all" as const, value: "Christmas" };
  expect(matchesRule(movie(1), first.facts.get("movie:1"), rule)).toBeNull();
  expect(matchesRule(movie(1), first.facts.get("movie:1"), { kind: "not", scope: "all", rule })).toBeNull();
  vi.setSystemTime(Date.now() + 300_001);
  const next = await listMetadata([movie(1)], signal(), ["topic"]);
  expect(matchesRule(movie(1), next.facts.get("movie:1"), rule)).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it.each(["client", "server"])("recovers an expensive %s-timed-out batch in smaller pieces without discarding verified results", async timeout => {
  const { listMetadata } = await import("../src/lib/list-metadata");
  const fetch = vi.fn((url: string) => {
    const ids = idsFrom(url);
    return ids.length <= 5 ? Promise.resolve(result(ids)) : timeout === "client"
      ? Promise.reject(new DOMException("Timed out", "AbortError")) : Promise.resolve(new Response("timeout", {status:504}));
  });
  vi.stubGlobal("fetch", fetch);
  const checked = await listMetadata(Array.from({ length: 17 }, (_, i) => movie(i + 1)), signal(), ["topic"]);
  expect(checked.failed).toBe(false); expect(checked.facts.size).toBe(17);
  expect(fetch.mock.calls.map(([url]) => idsFrom(url).length)).toEqual([17, 5, 5, 5, 2]);
});

it("does not cache a malformed response as an empty successful result", async () => {
  const { listMetadata } = await import("../src/lib/list-metadata");
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ results: {} })).mockResolvedValueOnce(result([1]));
  vi.stubGlobal("fetch", fetch);
  const failed = await listMetadata([movie(1)], signal(), ["topic"]);
  expect(failed.failed).toBe(true); expect(failed.facts.size).toBe(0); expect(disk.size).toBe(0);
  expect((await listMetadata([movie(1)], signal(), ["topic"])).facts.size).toBe(1);
});
