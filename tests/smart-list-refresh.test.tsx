// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HomeLists } from "../src/components/HomeLists";
import { homeListKey, writeLists } from "../src/lib/home-list-storage";
import type { HomeList, LibraryTitle } from "../src/lib/home-lists";
import type { LibraryShelf } from "../src/lib/list-sources";
import { planFixture } from "./pro-access-fixture";

vi.mock("@/hooks/use-pro-access", () => ({ useProAccess: () => planFixture("annual") }));
vi.mock("../src/components/SearchModal", () => ({ default: () => null }));
vi.mock("../src/components/PosterRow", () => ({ default: ({ items }: { items: LibraryTitle[] }) => <div>{items.map(t => <button key={t.type + t.id}>{t.title}</button>)}</div> }));

let id = 20000;
const title = (name: string, type: "movie" | "tv" = "movie"): LibraryTitle => ({ id: id++, title: name, type, posterPath: "" });
const source = (titles: LibraryTitle[], extras: LibraryTitle[] = []): LibraryShelf[] => [
  { id: "watch", name: "Watch list", mode: "shelf", titles },
  { id: "favourites", name: "Favourites", mode: "shelf", titles: extras },
];
const christmas: HomeList = { id: "christmas", name: "Christmas", mode: "smart", sources: ["watch"], rule: { kind: "topic", value: "Christmas", scope: "all" } };
const tap = (name: string) => fireEvent.click(screen.getByRole("button", { name, exact: true }));
let requests: { ids: number[]; query: string; resolve: (response: Response) => void }[];
beforeEach(() => {
  requests = [];
  localStorage.clear();
  localStorage.setItem(homeListKey("test"), JSON.stringify([christmas]));
  vi.stubGlobal("fetch", vi.fn((url: string) => new Promise<Response>(resolve => {
    const query = new URL(url).searchParams.get("query")!;
    const values = query.match(/VALUES \?id \{([^}]+)\}/)![1];
    requests.push({ ids: [...values.matchAll(/"(\d+)"/g)].map(m => Number(m[1])), query, resolve });
  })));
});
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); vi.useRealTimers(); });
async function finish(index: number, field = "topic", value = "Christmas film") {
  await act(async () => { await vi.waitFor(() => expect(requests[index]).toBeTruthy()); });
  const request = requests[index];
  await act(async () => request.resolve(Response.json({ results: { bindings: request.ids.map(id => ({ id: { value: String(id) }, field: { value: field }, value: { value } })) } })));
}
const present = (t: LibraryTitle) => screen.getByRole("button", { name: t.title, exact: true });
const absent = (t: LibraryTitle) => expect(screen.queryByRole("button", { name: t.title, exact: true })).toBeNull();

it("keeps verified posters visible, adds a movie before a slow TV lookup finishes, and removes titles immediately", async () => {
  const old = title("Existing Christmas film"), film = title("New Christmas film"), show = { ...title("New Christmas series", "tv"), id: film.id };
  const view = render(<HomeLists viewer="test" shelves={source([old])} onOpen={() => {}} />);
  tap("Christmas"); await finish(0); expect(present(old)).toBeTruthy();
  view.rerender(<HomeLists viewer="test" shelves={source([old, film, show])} onOpen={() => {}} />);
  expect(present(old)).toBeTruthy();
  expect(screen.getByText("Checking new matches…")).toBeTruthy();
  await waitFor(() => expect(requests.slice(1).map(r => r.ids)).toEqual([[film.id], [show.id]]));
  await finish(1);
  expect(present(old)).toBeTruthy(); expect(present(film)).toBeTruthy(); absent(show);
  // Membership changes are synchronous even while metadata is still arriving.
  view.rerender(<HomeLists viewer="test" shelves={source([old, show])} onOpen={() => {}} />);
  absent(film); expect(present(old)).toBeTruthy();
  await finish(2);
  expect(present(show)).toBeTruthy(); absent(film);
  expect(requests).toHaveLength(3);
});

it("prepares saved lists on launch while closed, ignores unrelated shelves, and checks only additions", async () => {
  const old = title("Older film"), film = title("New film"), unrelated = title("Outside the source");
  const view = render(<HomeLists viewer="test" shelves={source([old])} onOpen={() => {}} />);
  await finish(0); expect(requests[0].ids).toEqual([old.id]);
  view.rerender(<HomeLists viewer="test" shelves={source([old], [unrelated])} onOpen={() => {}} />);
  await act(async () => {}); expect(requests).toHaveLength(1);
  view.rerender(<HomeLists viewer="test" shelves={source([old, film], [unrelated])} onOpen={() => {}} />);
  await finish(1); expect(requests[1].ids).toEqual([film.id]);
  tap("Christmas");
  expect(present(old)).toBeTruthy(); expect(present(film)).toBeTruthy(); absent(unrelated);
  tap("Christmas"); tap("Christmas");
  await act(async () => {}); expect(requests).toHaveLength(2);
});

it("finishes a closed large list after its source changes during a scan, without losing the unstarted batches", async () => {
  const titles = Array.from({length: 65}, (_, i) => title(`Christmas film ${i}`));
  const added = title("Newest Christmas film");
  const view = render(<HomeLists viewer="test" shelves={source(titles)} onOpen={() => {}} />);
  await waitFor(() => expect(requests).toHaveLength(2));
  view.rerender(<HomeLists viewer="test" shelves={source([...titles, added])} onOpen={() => {}} />);
  // Both in-flight chunks still finish; every remaining title is then checked.
  let completed = 0, index = 0;
  while (completed < 66) {
    await finish(index);
    completed += requests[index++].ids.length;
    await act(async () => {});
  }
  expect(new Set(requests.flatMap(request => request.ids)).size).toBe(66);
  expect(requests.flatMap(request => request.ids)).toHaveLength(66);
  tap("Christmas");
  for (const film of [...titles, added]) expect(present(film)).toBeTruthy();
});

it("retries a failed batch while the folder is closed and opens with all matches ready", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const film = title("Recovered in background");
  render(<HomeLists viewer="test" shelves={source([film])} onOpen={() => {}} />);
  await act(async () => {});
  await act(async () => requests[0].resolve(new Response("busy", { status: 503 })));
  await act(async () => vi.advanceTimersByTimeAsync(3000));
  await finish(1);
  tap("Christmas"); expect(present(film)).toBeTruthy();
  expect(requests).toHaveLength(2);
});

it("updates through a handpicked source and a parent Smart List without duplicate lookups", async () => {
  const first = title("First film"), added = title("Added film");
  const manual: HomeList = { id: "handpicked", name: "Winter", mode: "manual", titles: [first] };
  const parent: HomeList = { ...christmas, sources: [manual.id] };
  const child: HomeList = { id: "child", name: "Movie night", mode: "smart", sources: [parent.id], rule: { kind: "year", from: 2020, to: 2030, scope: "movie" } };
  first.year = 2025; added.year = 2026;
  localStorage.setItem(homeListKey("test"), JSON.stringify([manual, parent, child]));
  render(<HomeLists viewer="test" shelves={[]} onOpen={() => {}} />);
  tap("Movie night"); await finish(0);
  expect(present(first)).toBeTruthy();
  await act(async () => writeLists(homeListKey("test"), [{ ...manual, titles: [first, added] }, parent, child]));
  expect(requests).toHaveLength(2); expect(requests[1].ids).toEqual([added.id]);
  expect(present(first)).toBeTruthy();
  await finish(1); expect(present(added)).toBeTruthy();
  await act(async () => writeLists(homeListKey("test"), [{ ...manual, titles: [added] }, parent, child]));
  absent(first); expect(present(added)).toBeTruthy();
});

it("does not restart a pending lookup for poster reordering or let an old rule response replace a new rule", async () => {
  const a = title("Film A"), b = title("Film B");
  const view = render(<HomeLists viewer="test" shelves={source([a, b])} onOpen={() => {}} />);
  tap("Christmas");
  view.rerender(<HomeLists viewer="test" shelves={source([b, a])} onOpen={() => {}} />);
  await waitFor(() => expect(requests).toHaveLength(1));
  await act(async () => writeLists(homeListKey("test"), [{ ...christmas, mode: "smart", sources: ["watch"], rule: { kind: "actor", value: "Tom Hanks", scope: "all" } }]));
  expect(requests).toHaveLength(2);
  expect(requests[1].query).toContain("wdt:P161");
  await finish(0); absent(a); absent(b);
  await finish(1, "actor", "Someone else"); absent(a); absent(b);
  expect(screen.getByText("No matches in the selected lists yet.")).toBeTruthy();
});

it("retries a temporary failure once, then waits for a manual retry or connection recovery", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const film = title("Retry film");
  render(<HomeLists viewer="test" shelves={source([film])} onOpen={() => {}} />);
  tap("Christmas");
  await act(async () => {});
  await act(async () => requests[0].resolve(new Response("busy", { status: 503 })));
  expect(screen.getByText("Couldn’t finish checking your titles.")).toBeTruthy();
  expect(screen.queryByText("No confirmed matches yet.")).toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(3000));
  expect(requests).toHaveLength(2);
  await act(async () => requests[1].resolve(new Response("busy", { status: 503 })));
  await act(async () => vi.advanceTimersByTimeAsync(60000));
  expect(requests).toHaveLength(2);
  expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  await act(async () => window.dispatchEvent(new Event("online")));
  await act(async () => {});
  expect(requests).toHaveLength(3);
  await finish(2); expect(present(film)).toBeTruthy();
});

it("waits for catalogue rate-limit recovery, including across focus events, before its single automatic retry", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  const film = title("Rate-limited film");
  render(<HomeLists viewer="test" shelves={source([film])} onOpen={() => {}} />);
  tap("Christmas");
  expect(screen.queryByText("No confirmed matches yet.")).toBeNull();
  await act(async () => {});
  await act(async () => requests[0].resolve(new Response("busy", { status: 429, headers: { "Retry-After": "120" } })));
  expect(screen.getByText("Couldn’t finish checking your titles.")).toBeTruthy();
  await act(async () => vi.advanceTimersByTimeAsync(3000));
  await act(async () => window.dispatchEvent(new Event("focus")));
  await act(async () => window.dispatchEvent(new Event("online")));
  expect(requests).toHaveLength(1);
  await act(async () => vi.advanceTimersByTimeAsync(116999));
  expect(requests).toHaveLength(1);
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(requests).toHaveLength(2);
  await finish(1); expect(present(film)).toBeTruthy();
  expect(screen.queryByText("Couldn’t finish checking your titles.")).toBeNull();
});
