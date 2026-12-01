// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FocusRoom } from "../src/components/FocusRoom";
import { GeekViewer } from "../src/hooks/use-geek-outfit";
import type { FocusStatus } from "../src/lib/watch-focus";

const native = vi.hoisted(() => ({
  getStatus: vi.fn(), startWithApps: vi.fn(), finish: vi.fn(), addListener: vi.fn(),
}));
const protection=vi.hoisted(()=>({session:'',paused:0}));
vi.mock("../src/lib/watch-focus", () => ({ iosWatchFocus: {
 ...native,
 getStatus:async(options:unknown)=>{const state=await native.getStatus(options);return state.authorized===false?state:{...state,...protection};},
 startWithApps:async(options:{session:string})=>{const result=await native.startWithApps(options);if(result.started){protection.session=options.session;protection.paused=result.paused??0;}return result;},
 finish:async(options:{session:string})=>{await native.finish(options);if(protection.session===options.session){protection.session='';protection.paused=0;}}
}, watchFocusReady: Promise.resolve() }));
const unlocked: FocusStatus = { locked: false, selectiveAvailable: true, paused: 0, session: "", saved: -1, authorized:true };
let notify: (status: FocusStatus) => void;
const room = (active = false, episode = "1") => <GeekViewer.Provider value="viewer">
  <FocusRoom key={episode} title="A Series" episodeLabel={"Episode " + episode} active={active} validPosition />
</GeekViewer.Provider>;
const action = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const chooseApps = "Choose at least one app to block during Focus.";
beforeEach(() => {
  vi.resetAllMocks();protection.session="";protection.paused=0;
  native.getStatus.mockResolvedValue(unlocked);
  native.finish.mockResolvedValue(undefined);
  native.addListener.mockImplementation(async (_, cb) => { notify = cb; return { remove: vi.fn() }; });
});
afterEach(() => { cleanup(); localStorage.clear(); });

it("requires app-blocking support and reports Guided Access separately", async () => {
  native.getStatus.mockResolvedValue({ ...unlocked, selectiveAvailable: false });
  const view = render(room());
  await act(async () => {});
  expect(screen.getByText(/Use CineGeek on iPhone or iPad/)).toBeTruthy();
  expect(screen.queryByRole("button", {name:"Choose apps"})).toBeNull();
  view.rerender(room(true)); fireEvent.click(action("Start focus"));
  expect(action("Start focus").disabled).toBe(true);
  expect(action("Start focus with lamp cord").disabled).toBe(true);
  expect(screen.queryByRole("button",{name:"End focus"})).toBeNull();
  view.rerender(room());
  act(() => notify({ ...unlocked, selectiveAvailable: false, locked: true }));
  expect(screen.getByText("Turn off Guided Access to choose apps")).toBeTruthy();
  expect(native.startWithApps).not.toHaveBeenCalled();
});

it("prepares the app selection before entry without starting the timer or shielding apps", async () => {
  native.startWithApps.mockRejectedValueOnce(new Error("Screen Time access was not granted."))
    .mockResolvedValueOnce({started:false}).mockResolvedValueOnce({started:false,saved:2})
    .mockResolvedValueOnce({started:true,saved:2,paused:2});
  const view = render(room());
  fireEvent.click(await screen.findByRole("button", {name:"Choose apps"}));
  expect((await screen.findByRole("alert")).textContent).toContain("not granted");
  fireEvent.click(action("Choose apps"));
  await waitFor(() => expect(action("Choose apps").disabled).toBe(false));
  expect(screen.queryByRole("button",{name:"Timer only"})).toBeNull();
  fireEvent.click(action("Choose apps")); await screen.findByText("2 apps ready to pause");
  expect(native.startWithApps.mock.calls.every(([arg]) => arg.editOnly)).toBe(true);
  view.rerender(room(true));
  expect(screen.queryByRole("button", {name:"Edit apps"})).toBeNull();
  expect(native.startWithApps).toHaveBeenCalledTimes(3);
  fireEvent.click(action("Start focus")); await screen.findByRole("button", {name:"End focus"});
  expect(native.startWithApps.mock.lastCall?.[0]).toMatchObject({ viewer:"viewer", editOnly:false });
});

it("keeps app blocking as the only path when revisiting with saved apps", async () => {
  native.getStatus.mockResolvedValue({ ...unlocked, saved: 3 });
  native.startWithApps.mockResolvedValue({started:true,paused:3,saved:3});
  localStorage.setItem("cinegeek.focus-mode.v1.viewer", "timer");
  const view=render(room());await screen.findByText("3 apps ready to pause");view.unmount();
  const next=render(room());await screen.findByText("3 apps ready to pause");
  expect(screen.queryByRole("button",{name:"Timer only"})).toBeNull();
  next.rerender(room(true));fireEvent.click(action("Start focus"));
  await screen.findByRole("button",{name:"End focus"});expect(native.startWithApps).toHaveBeenCalledTimes(1);
});

it("clearing the selection cannot start an unprotected session", async () => {
  native.getStatus.mockResolvedValue({ ...unlocked, saved: 1 });
  native.startWithApps.mockResolvedValue({ started:false, saved:0 });
  const view = render(room());
  fireEvent.click(await screen.findByRole("button", {name:"Edit apps"}));
  await screen.findByText(chooseApps); view.rerender(room(true)); fireEvent.click(action("Start focus"));
  await screen.findByRole("alert");
  expect(screen.queryByRole("button",{name:"End focus"})).toBeNull();
  expect(native.startWithApps).toHaveBeenCalledTimes(2);
});

it("retries a failed release and cancels protection when leaving the room or changing episode", async () => {
  native.getStatus.mockResolvedValue({ ...unlocked, saved: 2 });
  native.startWithApps.mockResolvedValue({ started:true, paused:2, saved:2 });
  const view = render(room());
  await screen.findByText("2 apps ready to pause");
  view.rerender(room(true)); fireEvent.click(action("Start focus"));
  await screen.findByRole("button", {name:"End focus"});
  const scope = { session:native.startWithApps.mock.calls[0][0].session };
  expect(native.finish).not.toHaveBeenCalled();
  native.finish.mockRejectedValueOnce(new Error("bridge busy"));
  fireEvent.click(action("End focus")); await screen.findByRole("alert");
  fireEvent.click(action("Restore app access")); await screen.findByRole("button", {name:"Start again"});
  expect(native.finish).toHaveBeenLastCalledWith(scope);
  fireEvent.click(action("Start again")); await screen.findByRole("button", {name:"End focus"});
  const nextScope={session:native.startWithApps.mock.lastCall?.[0].session};
  native.finish.mockClear(); view.rerender(room());
  expect(native.finish).toHaveBeenCalledWith(nextScope);
  expect(screen.getByText("2 apps ready to pause")).toBeTruthy();
  view.rerender(room(false,"2"));
  await screen.findByText("2 apps ready to pause"); expect(native.finish).toHaveBeenCalledWith(nextScope);
  act(() => notify({ ...unlocked,...scope,paused:2 }));
  expect(screen.queryByText("2 apps paused")).toBeNull();
  view.rerender(room(true,"2")); expect(action("Start focus")).toBeTruthy();
});
