import { useLayoutEffect, useState, type CSSProperties } from "react";

function visibleViewport() {
  const viewport = window.visualViewport;
  return {
    top: viewport?.offsetTop ?? 0,
    left: viewport?.offsetLeft ?? 0,
    height: viewport?.height || window.innerHeight,
    width: viewport?.width || window.innerWidth,
  };
}

// The software keyboard can resize/pan the visual viewport without changing
// vh/dvh. Follow both events, and read afresh whenever a dialog reopens.
export function useDialogViewport(open: boolean) {
  const [viewport, setViewport] = useState(visibleViewport);
  useLayoutEffect(() => {
    if (!open) return;
    const source = window.visualViewport;
    const update = () => {
      const next = visibleViewport();
      setViewport(old => old.top === next.top && old.left === next.left && old.height === next.height && old.width === next.width ? old : next);
    };
    update();
    source?.addEventListener("resize", update);
    source?.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    return () => {
      source?.removeEventListener("resize", update);
      source?.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [open]);
  return {
    compact: viewport.height < 360,
    style: {
      "--dialog-viewport-top": `${viewport.top}px`,
      "--dialog-viewport-left": `${viewport.left}px`,
      "--dialog-viewport-height": `${viewport.height}px`,
      "--dialog-viewport-width": `${viewport.width}px`,
    } as CSSProperties,
  };
}
