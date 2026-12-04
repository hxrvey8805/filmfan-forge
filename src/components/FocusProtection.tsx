import { Shield } from "lucide-react";
import type { FocusStatus } from "@/lib/watch-focus";

interface Props {
  status: FocusStatus | null;
  running: boolean;
  busy: boolean;
  recovery: boolean;
  useApps: boolean;
  editApps: () => void;
}

export function FocusProtection({ status, running, busy, recovery, useApps, editApps }: Props) {
  const saved = status?.saved ?? 0;
  const apps = (n: number) => n === 1 ? "1 app" : n + " apps";
  const selectable = status?.selectiveAvailable && !status.locked && !running;
  const detail = recovery ? "App access needs checking" : busy && !status ? "Checking app blocking…"
    : status?.locked ? "Turn off Guided Access to choose apps"
    : !status?.selectiveAvailable ? "Use CineGeek on iPhone or iPad to block distractions and earn Focus XP."
    : running && status?.paused ? apps(status.paused) + " paused"
    : useApps ? apps(saved) + " ready to pause" : "Choose at least one app to block during Focus.";
  return <div className="room-focus-choice">
    <div className="room-focus-setting"><Shield size={17} aria-hidden="true" /><strong>Block distractions</strong></div>
    {selectable && <div className="room-focus-modes">
      <button type="button" disabled={busy} onClick={editApps}>
        <Shield size={14} aria-hidden="true" />{useApps ? "Edit apps" : "Choose apps"}</button>
    </div>}
    <p role="status">{detail}</p>
  </div>;
}
