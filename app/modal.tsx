"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { lockBodyScroll } from "../src/body-scroll";

export function Modal({ titleId, children, onClose, busy = false, className = "" }: { titleId: string; children: ReactNode; onClose(): void; busy?: boolean; className?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const unlock = lockBodyScroll();
    element.showModal();
    return () => { element.close(); unlock(); };
  }, []);
  if (typeof document === "undefined") return null;
  return createPortal(<dialog ref={dialog} className={`appModal ${className}`} aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    onMouseDown={event => { if (!busy && event.target === event.currentTarget) { const rect = event.currentTarget.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose(); } }}>
    {children}
  </dialog>, document.body);
}
