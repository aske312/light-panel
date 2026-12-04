"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { lockBodyScroll } from "../src/body-scroll";

export function Gears() {
  return <span className="busyGears" aria-hidden="true"><svg viewBox="0 0 32 32"><path d="m13 3 6 0 1 4 3 2 4-1 3 5-3 3v3l3 3-3 5-4-1-3 2-1 4h-6l-1-4-3-2-4 1-3-5 3-3v-3l-3-3 3-5 4 1 3-2Z"/><circle cx="16" cy="17" r="5"/></svg><svg viewBox="0 0 32 32"><path d="m13 3 6 0 1 4 3 2 4-1 3 5-3 3v3l3 3-3 5-4-1-3 2-1 4h-6l-1-4-3-2-4 1-3-5 3-3v-3l-3-3 3-5 4 1 3-2Z"/><circle cx="16" cy="17" r="5"/></svg></span>;
}

export function BusyIndicator({ label = "Выполняется операция…" }: { label?: string }) {
  return <div className="busyIndicator" role="status" aria-live="polite"><Gears /><span>{label}</span></div>;
}

function PanelBlocker({ label }: { label: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const unlock = lockBodyScroll();
    element.showModal();
    return () => { element.close(); unlock(); };
  }, []);
  if (typeof document === "undefined") return null;
  return createPortal(<dialog ref={dialog} className="panelBlocker" aria-label={label} onCancel={event => event.preventDefault()}><BusyIndicator label={label} /></dialog>, document.body);
}

export function BusyRegion({ active, children, label = "Выполняется операция…", fullscreen = false, as: Tag = "div", className = "" }: {
  active: boolean; children: ReactNode; label?: string; fullscreen?: boolean; as?: "div" | "article" | "section"; className?: string;
}) {
  return <Tag className={`${fullscreen ? "busyPanelScope" : "busyScope"} ${className}`}>
    <div className="busyContent" inert={active} aria-busy={active}>{children}</div>
    {active && (fullscreen ? <PanelBlocker label={label} /> : <div className="busyVeil"><BusyIndicator label={label} /></div>)}
  </Tag>;
}
