import { useContext, type ReactNode } from "react";
import { CircleStop, Play, Zap } from "lucide-react";
import { GeekViewer, useGeekOutfit } from "@/hooks/use-geek-outfit";
import { useViewerPreference } from "@/hooks/use-viewer-preference";
import { decodeRoomStyle, defaultRoomStyle, roomStyles } from "@/lib/room-styles";
import { FocusRoomScene } from "./FocusRoomScene";
import { FocusProtection } from "./FocusProtection";
import { useWatchFocus } from "@/hooks/use-watch-focus";
import { RoomStylePicker } from "./RoomStylePicker";
import "./focus-room.css";

import type {FocusTarget} from '@/lib/focus-rewards';
interface FocusRoomProps {
  target?:FocusTarget;
  runtimeMinutes?:number|null;
  title: string;
  episodeLabel: string;
  active: boolean;
  validPosition: boolean;
  chatting?: boolean;
  setup?: (options: ReactNode, preparing: boolean) => ReactNode;
  children?: (focusAction: ReactNode) => ReactNode;
}

function sessionTime(seconds: number) {
  return Math.floor(seconds / 60).toString().padStart(2, "0") + ":" + (seconds % 60).toString().padStart(2, "0");
}

export function FocusRoom(props: FocusRoomProps) {
  const viewer = useContext(GeekViewer) ?? "guest";
  // Account and episode changes reset session state; opening chat or changing the
  // story timestamp does not. Saved choices remain personal across titles.
  return <FocusRoomContent key={`${viewer}:${props.title}:${props.episodeLabel}`} {...props} viewer={viewer} />;
}

function FocusRoomContent({ target, runtimeMinutes, title, episodeLabel, active, validPosition, chatting = false, setup, children, viewer }: FocusRoomProps & { viewer: string }) {
  const { look } = useGeekOutfit();
  const { value: roomStyle, choose, ready } = useViewerPreference("room", defaultRoomStyle, decodeRoomStyle);
  const { seconds, running, protection, checking, busy, error, recovery, useApps,
    toggleSession, restoreAccess, editApps, timerOnly, useSavedApps, reward, pendingEnd, retryResult } = useWatchFocus(viewer, active, validPosition, target);
  const palette = roomStyles[roomStyle];
  if (!active) {
    const options = <div className="room-setup-options">
      <RoomStylePicker value={roomStyle} choose={choose} ready={ready} />
      <FocusProtection status={protection} running={running} busy={busy || checking || recovery} recovery={recovery} useApps={useApps}
        editApps={editApps} timerOnly={timerOnly} useSavedApps={useSavedApps} />
      {error && <p role="alert" className="room-focus-error">{error}</p>}
      {recovery && <button type="button" className="focus-session-action" disabled={busy || checking}
        onClick={() => void restoreAccess()}>Restore app access</button>}
    </div>;
    return setup ? setup(options, busy || checking) : options;
  }
  const time = sessionTime(seconds ?? 0);
  const canUseLamp = !busy && !checking && !recovery && !pendingEnd && (running || validPosition);
  const toggleFromLamp = () => { if (canUseLamp) void toggleSession(); };
  const focusAction = <button type="button" className="focus-session-action" onClick={toggleSession}
    disabled={busy || checking || (!!pendingEnd&&!recovery) || (!recovery && !running && !validPosition)}>
    {running ? <CircleStop size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}
    {recovery ? "Restore app access" : running ? "End focus" : seconds === null ? "Start focus" : "Start again"}
  </button>;
  return <section className="focus-room screening-room" data-chat={chatting ? "open" : "closed"} aria-label="Your screening room"
    data-session={running ? "active" : "idle"} data-room-style={roomStyle} style={roomStyle === defaultRoomStyle ? undefined : palette.paint}>
    <figure className="focus-room-card" aria-label={`${title} · ${episodeLabel}`}>
      <FocusRoomScene look={look} running={running} styleName={palette.name} time={time} canUseLamp={canUseLamp} onToggleFocus={toggleFromLamp} />
    </figure>
    <span role="timer" aria-live="off" aria-label={`Focus time: ${time}`} className="sr-only" />
    {running && !recovery && (protection?.paused ?? 0) > 0 && <p className="room-protection-status" role="status">
      {protection!.paused} {protection!.paused === 1 ? "app" : "apps"} paused · End focus to restore access
    </p>}
    {error && <p role="alert" className="room-focus-error">{error}</p>}
    <div className="focus-reward-dock">
      <div className="room-dock-controls"><p className="focus-reward-status" role="status"><Zap size={16} aria-hidden="true" />{
        pendingEnd?'Saving your result…':reward?.awarded?`+${reward.awarded} XP earned`:
        reward&&reward.status!=='active'?'Session ended · no XP earned':
        running&&reward?.eligible&&reward.runtime_minutes ? (seconds!==null&&seconds>=reward.runtime_minutes*60?`${reward.runtime_minutes} XP ready · end when you’re finished`:`${reward.runtime_minutes} minutes · ${reward.runtime_minutes} XP`):
        running&&reward&&!reward.eligible ? (reward.runtime_minutes?'Already rewarded in the last 24 hours':'Runtime unavailable · timer only'):
        runtimeMinutes?`${runtimeMinutes} minutes · ${runtimeMinutes} XP`:'Runtime unavailable · timer only'
      }</p>{focusAction}</div>
      {pendingEnd&&error&&<button className="focus-session-action" disabled={busy} onClick={()=>void retryResult()}>Retry saving result</button>}
      {!running&&!reward&&<p className="focus-reward-help">End after the full runtime to earn XP. Ending early or leaving the room earns none.</p>}
    </div>
    {children?.(focusAction)}
  </section>;
}
