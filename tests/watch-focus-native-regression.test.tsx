// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FocusRoom } from "../src/components/FocusRoom";
import { GeekViewer } from "../src/hooks/use-geek-outfit";
import type { FocusStatus } from "../src/lib/watch-focus";

const native = vi.hoisted(() => ({
  getStatus: vi.fn(), startWithApps: vi.fn(), finish: vi.fn(), reset: vi.fn(), addListener: vi.fn(),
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
  native.reset.mockResolvedValue(undefined);
  native.addListener.mockImplementation(async (_, cb) => { notify = cb; return { remove: vi.fn() }; });
});
afterEach(async () => { cleanup(); await act(async () => {}); localStorage.clear(); });

function deferred<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(done=>{resolve=done;});return {promise,resolve};}
it("ignores a legacy Timer-only preference and always starts with saved app blocking", async () => {
  native.getStatus.mockResolvedValue({ ...unlocked, saved: 2 });
  native.startWithApps.mockResolvedValue({ started: true, paused: 2, saved: 2 });
  localStorage.setItem("cinegeek.focus-mode.v1.viewer",JSON.stringify("timer"));
  const view = render(room());
  await screen.findByText("2 apps ready to pause");
  expect(screen.queryByRole("button",{name:"Timer only"})).toBeNull();
  expect(native.startWithApps).not.toHaveBeenCalled();
  view.rerender(room(true)); fireEvent.click(action("Start focus"));
  await screen.findByText("2 apps paused");
  expect(native.startWithApps).toHaveBeenCalledWith(expect.objectContaining({ editOnly: false }));
  fireEvent.click(action("End focus")); await screen.findByRole("button", {name:"Start again"});
  view.unmount(); render(room());
  await screen.findByText("2 apps ready to pause");
});

it("loads saved choices even when the startup reset emits a status event", async () => {
  native.getStatus.mockResolvedValue({ ...unlocked, saved:2, authorized:true });
  render(room());
  // Reset/foreground notifications can arrive while startup cleanup is awaited.
  act(() => notify({ ...unlocked, saved:undefined, authorized:true }));
  await screen.findByText("2 apps ready to pause");
  expect(action("Edit apps")).toBeTruthy();
});
it("requires an authorized app selection before entering the room", async () => {
  native.getStatus.mockResolvedValue({...unlocked,saved:0,authorized:false});
  native.startWithApps.mockResolvedValue({started:false,saved:2,paused:0});
  render(<FocusRoom title="Movie" episodeLabel="Movie" active={false} validPosition
    setup={(options, disabled)=><>{options}<button disabled={disabled}>Enter room</button></>} />);
  fireEvent.click(await screen.findByRole("button",{name:"Choose apps"}));
  expect(action("Enter room").disabled).toBe(true);
  await waitFor(()=>expect(action("Enter room").disabled).toBe(false));
  expect(native.startWithApps).toHaveBeenCalledWith(expect.objectContaining({editOnly:true}));
  expect(screen.getByText("2 apps ready to pause")).toBeTruthy();
  expect(screen.queryByRole("button",{name:"End focus"})).toBeNull();
});

it("cancels a pending start on episode switch and ignores its late completion", async () => {
  const pending = deferred<{started:boolean; paused:number; saved:number}>();
  native.getStatus.mockResolvedValue({ ...unlocked, saved: 2 });
  native.startWithApps.mockReturnValue(pending.promise);
  const view = render(room(true));
  await waitFor(() => expect(action("Start focus").disabled).toBe(false));
  const start = action("Start focus");
  fireEvent.click(start); fireEvent.click(start);
  expect(action("Starting…").disabled).toBe(true);
  await waitFor(() => expect(native.startWithApps).toHaveBeenCalledTimes(1));
  const scope = {session:native.startWithApps.mock.lastCall![0].session};
  view.rerender(room(true,"2"));
  await waitFor(() => expect(native.finish).toHaveBeenCalledWith(scope));
  await act(async () => { pending.resolve({started:true,paused:2,saved:2}); });
  expect(screen.queryByRole("button", {name:"End focus"})).toBeNull();
  expect(screen.getByRole("timer").getAttribute("aria-label")).toBe("Focus time: 00:00");
  expect(native.finish.mock.calls.filter(([value]) => value.session === scope.session).length).toBeGreaterThanOrEqual(2);
});

it("keeps pending picker results and preferences with their original account", async () => {
  const pending = deferred<{started:boolean; saved:number}>();
  native.getStatus.mockImplementation(async ({viewer}) => ({ ...unlocked, saved: viewer === "other" ? 1 : -1 }));
  native.startWithApps.mockReturnValue(pending.promise);
  const view = render(room());
  fireEvent.click(await screen.findByRole("button", {name:"Choose apps"}));
  await waitFor(() => expect(native.startWithApps).toHaveBeenCalledTimes(1));
  view.rerender(<GeekViewer.Provider value="other"><FocusRoom title="A Series" episodeLabel="Episode 1" active={false} validPosition /></GeekViewer.Provider>);
  await screen.findByText("1 app ready to pause");
  await act(async () => { pending.resolve({started:false,saved:4}); });
  expect(screen.queryByText("4 apps ready to pause")).toBeNull();
  expect(localStorage.getItem("cinegeek.focus-mode.v1.other")).toBeNull();
});

it("releases an active session on account change and does not reuse its timer", async () => {
  native.getStatus.mockResolvedValue({ ...unlocked, saved: 2 });
  native.startWithApps.mockResolvedValue({ started:true, paused:2, saved:2 });
  const view = render(room(true));
  await waitFor(() => expect(action("Start focus").disabled).toBe(false));
  fireEvent.click(action("Start focus")); await screen.findByRole("button", {name:"End focus"});
  const scope = {session:native.startWithApps.mock.lastCall![0].session};
  native.getStatus.mockResolvedValue(unlocked);
  view.rerender(<GeekViewer.Provider value="other"><FocusRoom title="A Series" episodeLabel="Episode 1" active validPosition /></GeekViewer.Provider>);
  await waitFor(() => expect(native.finish).toHaveBeenCalledWith(scope));
  expect(action("Start focus")).toBeTruthy();
  expect(screen.getByRole("timer").getAttribute("aria-label")).toBe("Focus time: 00:00");
});

it("stops claiming protection when Screen Time access is revoked", async () => {
  native.getStatus.mockResolvedValue({ ...unlocked, saved: 2, authorized:true });
  native.startWithApps.mockResolvedValue({ started:true, paused:2, saved:2 });
  const view = render(room(true));
  await waitFor(() => expect(action("Start focus").disabled).toBe(false));
  fireEvent.click(action("Start focus")); await screen.findByRole("button", {name:"End focus"});
  // Native notifications do not carry a viewer-specific saved count.
  act(() => notify({ ...unlocked, authorized:false, saved:undefined }));
  await screen.findByRole("button", {name:"Start again"});
  expect(screen.getByRole("alert").textContent).toContain("App blocking has ended");
  expect(screen.queryByText("2 apps paused")).toBeNull();
  view.rerender(room()); expect(screen.getByText(chooseApps)).toBeTruthy();
  expect(action("Choose apps")).toBeTruthy();
});

it("offers recovery when status cannot be read instead of silently starting an unprotected timer", async () => {
  native.getStatus.mockRejectedValueOnce(new Error("bridge unavailable")).mockResolvedValue(unlocked);
  const view = render(room());
  await screen.findByText("App access needs checking");
  expect(screen.queryByText(chooseApps)).toBeNull();
  view.rerender(room(true));
  fireEvent.click(await screen.findByRole("button", {name:"Restore app access"}));
  await screen.findByRole("button", {name:"Start focus"});
  expect(native.reset).toHaveBeenCalledTimes(1);
  expect(native.startWithApps).not.toHaveBeenCalled();
});

it("does not start the timer when app blocking fails, and releases a partial start", async () => {
  native.getStatus.mockResolvedValue({ ...unlocked, saved:2 });
  native.startWithApps.mockRejectedValue(new Error("Screen Time access is off."));
  render(room(true));
  await waitFor(() => expect(action("Start focus").disabled).toBe(false));
  fireEvent.click(action("Start focus"));
  expect((await screen.findByRole("alert")).textContent).toContain("Screen Time access is off");
  expect(screen.getByRole("region", {name:"Your screening room"}).getAttribute("data-session")).toBe("idle");
  expect(action("Start focus")).toBeTruthy();
  expect(native.finish).toHaveBeenCalledWith({session:native.startWithApps.mock.lastCall![0].session});
});

it("does not let a delayed foreground status overwrite a newer permission event", async () => {
  const old = deferred<FocusStatus>();
  native.getStatus.mockResolvedValueOnce({ ...unlocked, saved:2 }).mockResolvedValueOnce({ ...unlocked, saved:2 }).mockReturnValueOnce(old.promise);
  native.startWithApps.mockResolvedValue({ started:true, paused:2, saved:2 });
  const view = render(room(true));
  await waitFor(() => expect(action("Start focus").disabled).toBe(false));
  fireEvent.click(action("Start focus")); await screen.findByRole("button", {name:"End focus"});
  const id = native.startWithApps.mock.lastCall![0].session;
  Object.defineProperty(document, "hidden", {configurable:true, value:false});
  document.dispatchEvent(new Event("visibilitychange"));
  await waitFor(() => expect(native.getStatus).toHaveBeenCalledTimes(3));
  act(() => notify({ ...unlocked, saved:-1, authorized:false }));
  await act(async () => { old.resolve({ ...unlocked, saved:2, authorized:true, paused:2, session:id }); });
  expect(screen.queryByRole("button", {name:"End focus"})).toBeNull();
  view.rerender(room()); expect(screen.getByText(chooseApps)).toBeTruthy();
});


it("recovers persisted choices when cold-start permission resolves after the first read", async () => {
  native.getStatus.mockResolvedValue({ ...unlocked, saved:2, authorized:false });
  render(room());
  await screen.findByRole("button", {name:"Choose apps"});
  act(() => notify({ ...unlocked, saved:2, authorized:true }));
  await screen.findByText("2 apps ready to pause");
  expect(action("Edit apps")).toBeTruthy();
  expect(native.startWithApps).not.toHaveBeenCalled();
});

it("uses the lamp for both directions and waits for native blocking and release confirmation", async () => {
  const pending = deferred<{started:boolean; paused:number; saved:number}>();
  native.getStatus.mockResolvedValue({ ...unlocked, saved:2, authorized:true });
  native.startWithApps.mockReturnValue(pending.promise);
  render(room(true));
  const lamp = action("Start focus with lamp cord");
  await waitFor(() => expect(lamp.disabled).toBe(false));
  fireEvent.click(lamp);
  await waitFor(() => expect(native.startWithApps).toHaveBeenCalledTimes(1));
  expect(lamp.disabled).toBe(true);
  expect(action("Starting…").disabled).toBe(true);
  expect(screen.queryByRole("button", {name:"End focus"})).toBeNull();
  expect(screen.getByRole("region", {name:"Your screening room"}).getAttribute("data-session")).toBe("starting");
  expect(screen.getByRole("group", {name:/Your geek settles in/})).toBeTruthy();
  expect(screen.getByRole("timer").getAttribute("aria-label")).toBe("Focus time: 00:00");
  expect(screen.queryByText("2 apps paused")).toBeNull();
  expect(native.startWithApps).toHaveBeenCalledWith(expect.objectContaining({ viewer:"viewer", editOnly:false }));
  await act(async () => pending.resolve({started:true,paused:2,saved:2}));
  await screen.findByRole("button", {name:"End focus"});
  const paused = screen.getByText("2 apps paused");
  expect(paused.closest('[role="status"]')?.textContent).toContain("End focus to restore access");
  expect(paused.closest('figure')).toBeTruthy();
  const release = deferred<void>();
  native.finish.mockReturnValue(release.promise);
  const endLamp = action("End focus with lamp cord");
  expect(endLamp.disabled).toBe(false);
  fireEvent.click(endLamp);
  await waitFor(() => expect(native.finish).toHaveBeenCalledWith({session:native.startWithApps.mock.lastCall![0].session}));
  expect(endLamp.disabled).toBe(true);
  expect(screen.getByRole("region", {name:"Your screening room"}).getAttribute("data-session")).toBe("active");
  await act(async () => release.resolve());
  await screen.findByRole("button", {name:"Start again"});
  expect(screen.getByRole("region", {name:"Your screening room"}).getAttribute("data-session")).toBe("idle");
  expect(action("Start focus with lamp cord").disabled).toBe(false);
});
it("does not allow the lamp to bypass an invalid timestamp or app-access recovery", async () => {
  const view = render(<FocusRoom title="Movie" episodeLabel="Movie" active validPosition={false} />);
  await act(async () => {});
  expect(action("Start focus with lamp cord").disabled).toBe(true);
  view.unmount();
  native.getStatus.mockRejectedValue(new Error("unavailable"));
  render(room(true));
  await screen.findByRole("button", {name:"Restore app access"});
  const lamp=action("Start focus with lamp cord");
  expect(lamp.disabled).toBe(true);fireEvent.click(lamp);
  expect(native.startWithApps).not.toHaveBeenCalled();
  expect(screen.getByRole("timer").getAttribute("aria-label")).toBe("Focus time: 00:00");
});

it("keeps Focus active if a cord-triggered app release fails, until recovery succeeds", async () => {
  native.getStatus.mockResolvedValue({ ...unlocked, saved:2, authorized:true });
  native.startWithApps.mockResolvedValue({started:true,paused:2,saved:2});
  render(room(true));
  await waitFor(() => expect(action("Start focus with lamp cord").disabled).toBe(false));
  fireEvent.click(action("Start focus with lamp cord"));
  await screen.findByRole("button", {name:"End focus with lamp cord"});
  native.finish.mockRejectedValueOnce(new Error("bridge busy"));
  fireEvent.click(action("End focus with lamp cord"));
  await screen.findByRole("button", {name:"Restore app access"});
  expect(screen.getByRole("region", {name:"Your screening room"}).getAttribute("data-session")).toBe("active");
  expect(action("End focus with lamp cord").disabled).toBe(true);
  fireEvent.click(action("Restore app access"));
  await screen.findByRole("button", {name:"Start again"});
  expect(screen.getByRole("region", {name:"Your screening room"}).getAttribute("data-session")).toBe("idle");
});
