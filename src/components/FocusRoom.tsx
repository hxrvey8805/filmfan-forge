import { useContext, type ReactNode } from "react";
import { CircleStop, LoaderCircle, Play, ShieldCheck, Zap } from "lucide-react";
import { GeekViewer, useGeekOutfit } from "@/hooks/use-geek-outfit";
import { useViewerPreference } from "@/hooks/use-viewer-preference";
import { decodeRoomStyle, defaultRoomStyle, roomStyles } from "@/lib/room-styles";
import { FocusRoomScene } from "./FocusRoomScene";
import { FocusProtection } from "./FocusProtection";
import { useWatchFocus } from "@/hooks/use-watch-focus";
import { RoomStylePicker } from "./RoomStylePicker";
import { FocusRewardInfo } from "./FocusRewardInfo";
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
  const { seconds, running, protection, checking, busy, starting, error, recovery, useApps, canStart,
    toggleSession, restoreAccess, editApps, reward, pendingEnd, retryResult } = useWatchFocus(viewer, active, validPosition, target);
  const palette = roomStyles[roomStyle];
  if (!active) {
    const options = <div className="room-setup-options">
      <RoomStylePicker value={roomStyle} choose={choose} ready={ready} />
      <FocusProtection status={protection} running={running} busy={busy || checking || recovery} recovery={recovery} useApps={useApps}
        editApps={editApps} />
      {error && <p role="alert" className="room-focus-error">{error}</p>}
      {recovery && <button type="button" className="focus-session-action" disabled={busy || checking}
        onClick={() => void restoreAccess()}>Restore app access</button>}
    </div>;
    return setup ? setup(options, busy || checking || recovery || !useApps) : options;
  }
  const time = sessionTime(starting ? 0 : seconds ?? 0);
  const canUseLamp = !busy && !checking && !recovery && !pendingEnd && (running || (validPosition && canStart));
  const toggleFromLamp = () => { if (canUseLamp) void toggleSession(); };
  const sessionReward = starting ? null : reward;
  const sessionRuntime = sessionReward ? sessionReward.runtime_minutes : runtimeMinutes;
  const rewardReady = running && sessionReward?.eligible && !!sessionRuntime && seconds !== null && seconds >= sessionRuntime * 60;
  const rewardLabel = pendingEnd ? 'Saving your result…'
    : sessionReward?.awarded ? `+${sessionReward.awarded} XP earned`
    : sessionReward && sessionReward.status !== 'active' ? 'Session ended'
    : running && sessionReward && !sessionReward.eligible ? 'No XP available'
    : sessionRuntime ? `${sessionRuntime} XP${rewardReady ? ' ready' : ''}` : 'No XP available';
  const rewardCaption = pendingEnd ? 'Finishing up'
    : sessionReward?.awarded ? 'Time well spent.'
    : sessionReward && sessionReward.status !== 'active' ? 'No XP earned'
    : running && sessionReward && !sessionReward.eligible ? (sessionRuntime ? 'Reward already collected · 24h' : 'Runtime unavailable')
    : rewardReady ? 'End Focus to collect' : sessionRuntime ? `Complete ${sessionRuntime} min` : 'Runtime unavailable';
  const focusAction = <button type="button" className="focus-session-action" onClick={toggleSession} aria-busy={starting}
    disabled={busy || checking || (!!pendingEnd&&!recovery) || (!recovery && !running && (!validPosition || !canStart))}>
    {starting ? <LoaderCircle size={15} aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
      : running ? <CircleStop size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}
    {recovery ? "Restore app access" : starting ? "Starting…" : running ? "End focus" : seconds === null ? "Start focus" : "Start again"}
  </button>;
  return <section className="focus-room screening-room" data-chat={chatting ? "open" : "closed"} aria-label="Your screening room"
    data-session={running ? "active" : starting ? "starting" : "idle"} data-room-style={roomStyle} style={roomStyle === defaultRoomStyle ? undefined : palette.paint}>
    <figure className="focus-room-card" aria-label={`${title} · ${episodeLabel}`}>
      <FocusRoomScene look={look} running={running} starting={starting} styleName={palette.name} time={time} canUseLamp={canUseLamp} onToggleFocus={toggleFromLamp} />
      <div className="room-protection-overlay" role="status" aria-live="polite" aria-atomic="true">
        {running && !recovery && (protection?.paused ?? 0) > 0 && <p className="room-protection-status">
          <ShieldCheck size={14} aria-hidden="true" />
          <span>{protection!.paused} {protection!.paused === 1 ? "app" : "apps"} paused</span>
          <span className="sr-only"> · End focus to restore access</span>
        </p>}
      </div>
    </figure>
    <span role="timer" aria-live="off" aria-label={`Focus time: ${time}`} className="sr-only" />
    {error && <p role="alert" className="room-focus-error">{error}</p>}
    {!checking && !canStart && !running && !recovery && <p className="room-focus-error" role="status">{protection?.locked ? 'Turn off Guided Access to enable app blocking.' : 'Use CineGeek on iPhone or iPad to block distractions and earn Focus XP.'}</p>}
    <div className="focus-reward-dock">
      <div className="room-dock-controls">
        <div className="focus-reward-summary">
          <div className="focus-reward-status" role="status" data-ready={rewardReady || Boolean(sessionReward?.awarded)}>
            <span><Zap size={16} aria-hidden="true" /><strong>{rewardLabel}</strong></span>
            <small>{rewardCaption}</small>
          </div>
          <FocusRewardInfo />
        </div>
        {focusAction}
      </div>
      {pendingEnd&&error&&<button className="focus-session-action" disabled={busy} onClick={()=>void retryResult()}>Retry saving result</button>}
    </div>
    {children?.(focusAction)}
  </section>;
}
