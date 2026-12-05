import { afterEach, beforeEach, expect, it, vi } from "vitest";

const movie = (id: number) => ({ id, type: "movie" as const, title: "Film", posterPath: "" });
const details = (id: number) => Response.json({ results: { bindings: [{ id: { value: String(id) }, field: { value: "topic" }, value: { value: "James Bond" } }] } });
beforeEach(() => { vi.resetModules(); vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-01T12:00:00Z")); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it.each([
  [429, "120", 120000],
  [429, "Tue, 01 Dec 2026 12:02:00 GMT", 120000],
  [429, null, 60000],
  [429, "invalid", 60000],
  [503, "120", 120000],
  [504, "120", 120000],
] as const)("respects %s Retry-After %s across lists and recovers without caching the failure", async (status, header, delay) => {
  const { listMetadata, cachedListMetadata } = await import("../src/lib/list-metadata");
  const fetch = vi.fn().mockResolvedValueOnce(details(1))
    .mockResolvedValueOnce(new Response("busy", { status, headers: header ? { "Retry-After": header } : {} }))
    .mockResolvedValueOnce(details(2));
  vi.stubGlobal("fetch", fetch);
  const signal = new AbortController().signal;
  await listMetadata([movie(1)], signal, ["topic"]);
  const failed = await listMetadata([movie(1), movie(2)], signal, ["topic"]);
  expect(failed).toMatchObject({ failed: true, retryAt: Date.now() + delay });
  expect([...failed.facts.keys()]).toEqual(["movie:1"]);
  expect(cachedListMetadata([movie(2)], ["topic"]).size).toBe(0);
  expect((await listMetadata([movie(1)], signal, ["topic"])).failed).toBe(false);
  expect((await listMetadata([movie(3)], signal, ["actor"])).failed).toBe(true);
  await vi.advanceTimersByTimeAsync(delay - 1);
  await listMetadata([movie(2)], signal, ["topic"]);
  expect(fetch).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  const recovered = await listMetadata([movie(2)], signal, ["topic"]);
  expect(recovered.failed).toBe(false);
  expect(recovered.facts.get("movie:2")?.topics).toEqual(["James Bond"]);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("stops queued requests after rate limiting while allowing an already-running successful request to finish", async () => {
  const { listMetadata } = await import("../src/lib/list-metadata");
  const requests: ((value: Response) => void)[] = [];
  const fetch = vi.fn(() => new Promise<Response>(resolve => requests.push(resolve)));
  vi.stubGlobal("fetch", fetch);
  const work = [1, 2, 3].map(id => listMetadata([movie(id)], new AbortController().signal, ["topic"]));
  await vi.waitFor(()=>expect(fetch).toHaveBeenCalledTimes(2));
  requests[0](new Response("busy", { status: 429, headers: { "Retry-After": "1000" } }));
  expect((await work[0]).failed).toBe(true);
  expect((await work[2]).retryAt).toBe(Date.now() + 1000000);
  requests[1](details(2));
  expect((await work[1]).failed).toBe(false);
  expect(fetch).toHaveBeenCalledTimes(2);
});
