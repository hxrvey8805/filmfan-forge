// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SearchModal from "../src/components/SearchModal";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke } } }));
class Viewport extends EventTarget {
  height = 844;
  width = 390;
  offsetTop = 0;
  offsetLeft = 0;
}
let viewport: Viewport;
beforeEach(() => {
  viewport = new Viewport();
  vi.stubGlobal("visualViewport", viewport);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  invoke.mockReset();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const input = () => screen.getByRole("textbox", { name: "Search movies and TV shows" });
const dialog = () => screen.getByRole("dialog");
const props = () => ({ open: true, onOpenChange: vi.fn(), onSelect: vi.fn(), listType: "watchlist" as const });

it("focuses the search field without asking iOS to scroll the page or the panel", () => {
  const focus = vi.spyOn(HTMLInputElement.prototype, "focus");
  render(<SearchModal {...props()} />);
  expect(document.activeElement).toBe(input());
  expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  expect(input().hasAttribute("autofocus")).toBe(false);
  expect(dialog().style.getPropertyValue("--dialog-viewport-height")).toBe("844px");
});

it("tracks keyboard resize and viewport panning without losing the text or focus, then restores on dismissal", () => {
  render(<SearchModal {...props()} />);
  fireEvent.change(input(), { target: { value: "B" } });
  act(() => { viewport.height = 430; viewport.dispatchEvent(new Event("resize")); });
  act(() => { viewport.offsetTop = 185; viewport.dispatchEvent(new Event("scroll")); });
  expect(dialog().style.getPropertyValue("--dialog-viewport-height")).toBe("430px");
  expect(dialog().style.getPropertyValue("--dialog-viewport-top")).toBe("185px");
  expect((input() as HTMLInputElement).value).toBe("B");
  expect(document.activeElement).toBe(input());
  act(() => { viewport.height = 844; viewport.offsetTop = 0; viewport.dispatchEvent(new Event("resize")); });
  expect(dialog().style.getPropertyValue("--dialog-viewport-height")).toBe("844px");
  expect(dialog().style.getPropertyValue("--dialog-viewport-top")).toBe("0px");
  expect(invoke).not.toHaveBeenCalled();
});

it("adapts to a short landscape or split-screen viewport and horizontal panning", () => {
  render(<SearchModal {...props()} />);
  act(() => {
    Object.assign(viewport, { height: 250, width: 600, offsetLeft: 30 });
    viewport.dispatchEvent(new Event("resize"));
  });
  expect(dialog().dataset.compact).toBe("true");
  expect(dialog().style.getPropertyValue("--dialog-viewport-width")).toBe("600px");
  expect(dialog().style.getPropertyValue("--dialog-viewport-left")).toBe("30px");
  expect(document.activeElement).toBe(input());
});

it("stops listening when closed and reads the current keyboard size before reopening", () => {
  const remove = vi.spyOn(viewport, "removeEventListener"), p = props();
  const view = render(<SearchModal {...p} />);
  view.rerender(<SearchModal {...p} open={false} />);
  expect(remove).toHaveBeenCalledWith("resize", expect.any(Function));
  expect(remove).toHaveBeenCalledWith("scroll", expect.any(Function));
  Object.assign(viewport, { height: 390, offsetTop: 110 });
  view.rerender(<SearchModal {...p} />);
  expect(dialog().style.getPropertyValue("--dialog-viewport-height")).toBe("390px");
  expect(dialog().style.getPropertyValue("--dialog-viewport-top")).toBe("110px");
});

it("uses the window size when VisualViewport is unavailable", () => {
  vi.stubGlobal("visualViewport", undefined);
  vi.stubGlobal("innerHeight", 720);
  vi.stubGlobal("innerWidth", 1280);
  render(<SearchModal {...props()} />);
  expect(dialog().style.getPropertyValue("--dialog-viewport-height")).toBe("720px");
  act(() => { window.innerHeight = 360; window.dispatchEvent(new Event("resize")); });
  expect(dialog().style.getPropertyValue("--dialog-viewport-height")).toBe("360px");
});

it("keeps results scrollable separately and preserves search, selection and close actions", async () => {
  const p = props();
  const result = { id: 658, title: "Goldfinger", type: "movie", posterPath: "", year: 1964 };
  invoke.mockResolvedValue({ data: { results: [result] }, error: null });
  render(<SearchModal {...p} />);
  fireEvent.change(input(), { target: { value: "Gold" } });
  expect(invoke).toHaveBeenCalledWith("search-content", { body: { query: "Gold", type: "both" } });
  const match = await screen.findByRole("button", { name: /Goldfinger/ });
  const results = dialog().querySelector("[data-radix-scroll-area-viewport]")!;
  expect(results.contains(match)).toBe(true);
  expect(results.contains(input())).toBe(false);
  expect(results.contains(screen.getByRole("heading", { name: "Add to Watch List" }))).toBe(false);
  fireEvent.click(match);
  expect(p.onSelect).toHaveBeenCalledWith(result);
  expect(p.onOpenChange).toHaveBeenCalledWith(false);
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(p.onOpenChange).toHaveBeenCalledTimes(2);
});
