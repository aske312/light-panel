export const EXPECTED_DOWNTIME_KEY = "312-expected-downtime-until";
export type PanelFailure = { kind: "offline" | "network" | "server" | "gateway" | "response"; status?: number; requestId?: string };

export async function probePanel(transport: typeof fetch = fetch, signal?: AbortSignal): Promise<PanelFailure | null> {
  try {
    const response = await transport("/api/health", { cache: "no-store", signal });
    const identity = response.headers.get("X-Request-ID") || "";
    if (!response.ok) return { kind: [502, 503, 504].includes(response.status) ? "gateway" : "server", status: response.status, requestId: /^[0-9a-f]{32}$/.test(identity) ? identity : undefined };
    try { return (await response.json()).ok === true ? null : { kind: "response" }; }
    catch { return { kind: "response" }; }
  } catch { return { kind: typeof navigator !== "undefined" && navigator.onLine === false ? "offline" : "network" }; }
}

export function expectedDowntime(until: number, now: number): boolean {
  return Number.isFinite(until) && until > now && until <= now + 120_000;
}

export function blocksPanel(action: string, state: string, fresh: boolean): boolean {
  return fresh && ["restart", "update", "test-update", "test-rollback", "system-update", "reboot", "poweroff"].includes(action.split(":")[0])
    && ["queued", "running", "active", "activating", "rebooting", "powering-off"].includes(state);
}
