type GraphicKind = "cpu" | "ram" | "disk" | "network" | "security" | "application" | "services" | "clients";

export function InterfaceGlyph({ kind }: { kind: string }) {
  const paths: Record<GraphicKind, React.ReactNode> = {
    cpu: <><rect x="6" y="6" width="12" height="12" rx="2" /><path d="M9 2v4m6-4v4M9 18v4m6-4v4M2 9h4m-4 6h4m12-6h4m-4 6h4" /><rect x="9" y="9" width="6" height="6" rx="1" /></>,
    ram: <><rect x="3" y="5" width="18" height="13" rx="2" /><path d="M7 9v5m5-5v5m5-5v5M7 18v3m5-3v3m5-3v3" /></>,
    disk: <><path d="m5 5-2 9v5h18v-5l-2-9H5Z" /><path d="M3 14h18m-5 3h2" /><circle cx="7" cy="17" r=".5" /></>,
    network: <><path d="M5 4v15m-3-3 3 3 3-3M19 20V5m-3 3 3-3 3 3M10 8l2-3 2 3m-4 8 2 3 2-3" /></>,
    security: <><path d="m12 3 8 3v6c0 4-5 7-8 9-3-2-8-5-8-9V6l8-3Z" /><path d="m8 12 3 3 5-6" /></>,
    application: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M7 6.5h.1m3 0h.1M7 13h4m-4 3h8" /></>,
    services: <><path d="M3 6h18M3 12h18M3 18h18" /><rect x="6" y="3" width="4" height="6" rx="1" /><rect x="14" y="9" width="4" height="6" rx="1" /><rect x="7" y="15" width="4" height="6" rx="1" /></>,
    clients: <><circle cx="9" cy="8" r="3" /><path d="M3 21v-3a6 6 0 0 1 12 0v3M16 5a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 4v3" /></>,
  };
  const glyph = paths[kind as GraphicKind];
  if (!glyph) return null;
  return <svg className="interfaceGlyph" viewBox="0 0 24 24" aria-hidden="true" focusable="false">{glyph}</svg>;
}

export function ResourceMark({ kind, percent }: { kind: string; percent?: number | null }) {
  const known = typeof percent === "number" && Number.isFinite(percent);
  const normalized = known ? Math.max(0, Math.min(100, percent)) : 0;
  return <span className={`resourceMark ${kind === "network" ? "networkMark" : ""}`} aria-hidden="true">
    {kind !== "network" && <svg className={`resourceRing${known ? "" : " unknown"}`} viewBox="0 0 48 48"><circle className="resourceRingTrack" cx="24" cy="24" r="21" />{known && <circle className="resourceRingValue" cx="24" cy="24" r="21" pathLength="100" strokeDasharray={`${normalized} 100`} transform="rotate(-90 24 24)" />}</svg>}
    <InterfaceGlyph kind={kind} />
  </span>;
}
