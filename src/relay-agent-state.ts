import { ApiRequestError, SessionExpiredError } from "./api-request.ts";

export type AgentRequest = (path: string, init?: RequestInit) => Promise<unknown>;
export class UnconfirmedActivationError extends Error {
  constructor() { super("Результат не подтверждён. Проверьте операцию перед новой командой."); }
}
export type Activation = { id: string; enabled: boolean; revision: number };
export type ActivationReceipt = Activation & { state: "pending" | "applied" | "failed"; observed_enabled: boolean };
export type AgentRoute = { id: string; transport: string; listen_port: number; target_ip: string; target_port: number; source_ip?: string; state: string; sent_bytes?: number; received_bytes?: number; sessions?: number; target_verified?: boolean };
export type AgentStatus = {
  api_version: number; active: boolean; routes_available?: boolean; error?: string;
  agent_url: string; certificate_sha256: string; version?: string; revision?: number; enabled?: boolean;
  capabilities?: string[]; listen_ports?: { min: number; max: number }; items: AgentRoute[];
  security?: { state?: string; controller_ip?: string; api_source_restricted?: boolean; unauthenticated_external_routes?: string[] };
  addresses?: { ipv4?: string[]; ipv6?: string[]; domains?: string[]; cdn_domains?: string[] };
  updates?: { state?: string; enabled?: boolean; channel?: string; version?: string; checked_at?: string };
};

export function routeState(route: AgentRoute) {
  if (route.state === "disabled") return { label: "Приостановлен", tone: "muted" };
  if (route.state === "failed") return { label: "Ошибка порта", tone: "failed" };
  if (route.state === "preparing") return { label: "Запускается", tone: "muted" };
  if (route.state !== "listening") return { label: "Нет данных", tone: "muted" };
  return { label: "Порт открыт", tone: "listening" };
}

export function activationReceipt(value: unknown, operation: Activation): ActivationReceipt {
  const receipt = value as ActivationReceipt | null;
  if (!receipt || receipt.id !== operation.id || receipt.enabled !== operation.enabled ||
      !["pending", "applied", "failed"].includes(receipt.state) || typeof receipt.observed_enabled !== "boolean" ||
      !Number.isInteger(receipt.revision) || receipt.revision < operation.revision ||
      (receipt.state === "applied" && receipt.observed_enabled !== operation.enabled)) {
    throw new Error("Результат операции не подтверждён.");
  }
  return receipt;
}

export async function activateAgent(request: AgentRequest, operation: Activation): Promise<ActivationReceipt> {
  const path = `/relay-agent/activation/${operation.id}`;
  try {
    return activationReceipt(await request(path, { method: "PUT", body: JSON.stringify({ enabled: operation.enabled, revision: operation.revision }) }), operation);
  } catch (cause) {
    if (cause instanceof SessionExpiredError || (cause instanceof ApiRequestError && cause.status >= 400 && cause.status < 500)) throw cause;
    // A lost write acknowledgement is reconciled by its receipt, never replayed.
    try { return activationReceipt(await request(path), operation); }
    catch { throw new UnconfirmedActivationError(); }
  }
}
