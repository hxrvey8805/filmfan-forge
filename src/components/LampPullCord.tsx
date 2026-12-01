import { useContext, useEffect, useRef, useState, type PointerEvent } from 'react';
import { GeekViewer, useViewerPreference } from '@/hooks/use-viewer-preference';

const pullThreshold = 24; // CSS pixels: a deliberate downward gesture at every room size.

type Drag = { id: number; x: number; y: number; scale: number };
export function LampPullCord({ enabled, running = false, onToggleFocus }: { enabled: boolean; running?: boolean; onToggleFocus?: () => void }) {
  const viewer = useContext(GeekViewer);
  const hint = useViewerPreference<'new' | 'used'>('focus-lamp-hint', 'new', value => value === 'used' ? 'used' : null);
  const pendingOwner = useRef<{ viewer: string | null } | null>(null);
  const showHint = hint.value !== 'used';
  const [pull, setPull] = useState(0);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<Drag | null>(null);
  const suppressClick = useRef(false);
  const activated = useRef(false);
  useEffect(() => {
    drag.current = null;
    setDragging(false);
    setPull(0);
    if (enabled) {
      activated.current = false;
      if (!running) pendingOwner.current = null;
    }
  }, [enabled, running, viewer]);
  useEffect(() => {
    // Keep the guide after a failed/cancelled start. Persist only once the cord's
    // own request actually starts Focus, for the same account on this device.
    if (running && pendingOwner.current && pendingOwner.current.viewer === viewer && hint.ready) {
      pendingOwner.current = null;
      hint.choose('used');
    }
  }, [running, viewer, hint.ready, hint.choose]);

  function activate() {
    if (!enabled || !onToggleFocus || activated.current) return;
    activated.current = true;
    pendingOwner.current = running ? null : { viewer };
    onToggleFocus();
  }
  function begin(event: PointerEvent<HTMLButtonElement>) {
    if (!enabled || event.button !== 0 || event.isPrimary === false || drag.current) return;
    const svg = event.currentTarget.closest('svg');
    const matrix = svg?.getScreenCTM?.();
    const scale = matrix ? Math.hypot(matrix.c, matrix.d) : 1;
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, scale: scale || 1 };
    setDragging(true);
    suppressClick.current = false;
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }
  function move(event: PointerEvent<HTMLButtonElement>) {
    const current = drag.current;
    if (!current || event.pointerId !== current.id) return;
    const dx = event.clientX - current.x, dy = event.clientY - current.y;
    setPull(enabled && Math.abs(dx) < 36 ? Math.min(44, Math.max(0, dy / current.scale)) : 0);
  }
  function end(event: PointerEvent<HTMLButtonElement>) {
    const current = drag.current;
    if (!current || event.pointerId !== current.id) return;
    const dx = event.clientX - current.x, dy = event.clientY - current.y;
    // A short tap uses the native button click. Dragging sideways/up or releasing
    // before the threshold must not turn its synthetic click into a Focus toggle.
    suppressClick.current = Math.hypot(dx, dy) > 8;
    drag.current = null;
    setDragging(false);
    setPull(0);
    if (dy >= pullThreshold && Math.abs(dx) < 36 && dy > Math.abs(dx)) activate();
  }
  function cancel() {
    if (!drag.current) return;
    drag.current = null;
    setDragging(false);
    suppressClick.current = true;
    setPull(0);
  }
  return <g className="room-lamp-cord" data-dragging={dragging ? 'true' : undefined}>
    <g aria-hidden="true" pointerEvents="none" className="room-cord-art">
      <path className="room-cord-line" d="M447 170v19" style={{transform: `scaleY(${1 + pull / 19})`}} fill="none" stroke="#61474b" strokeWidth="1.4" />
      <g className="room-cord-handle" style={{transform: `translateY(${pull}px)`}}>
        {enabled && !running && showHint && <circle className="room-cord-glow" cx="447" cy="191" r="9" fill="#ffe1a0" opacity=".16" />}
        <circle cx="447" cy="191" r="3.4" fill="#d9b17d" stroke="#61474b" strokeWidth="1.6" />
      </g>
      {enabled && !running && showHint && pull === 0 && <g className="room-cord-hint">
        <path d="M426 212q14 0 18-13m-4 2 4-3 1 5" fill="none" stroke="#f5d7a5" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="336" y="201" width="91" height="24" rx="12" fill="#292330" fillOpacity=".88" stroke="#f5d7a5" strokeOpacity=".24" />
        <text x="381.5" y="216.5" textAnchor="middle" fontSize="10" fontWeight="550" fill="#f5dfb7">Pull to start</text>
      </g>}
    </g>
    {onToggleFocus && <foreignObject x="416" y="172" width="64" height="90">
      <button type="button" className="room-cord-target" disabled={!enabled}
        aria-label={running ? "End focus with lamp cord" : "Start focus with lamp cord"}
        title={running ? "Pull down or tap to end Focus and turn the lights on" : "Pull down or tap to start Focus"}
        onPointerDown={begin} onPointerMove={move} onPointerUp={end}
        onPointerCancel={cancel} onLostPointerCapture={cancel}
        onClick={event => {
          const suppress = suppressClick.current && event.detail > 0;
          suppressClick.current = false;
          if (!suppress) activate();
        }}>
        <span className="sr-only">{running ? "Pull down or tap to end Focus and turn the lights on." : "Pull down or tap the lamp cord to start Focus."}</span>
      </button>
    </foreignObject>}
  </g>;
}
