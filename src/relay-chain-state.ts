import { ApiRequestError } from "./api-request.ts";

export class UnconfirmedChainError extends Error {
  constructor() { super("Результат неизвестен. Проверьте цепочку перед новой командой."); }
}

type Request = (path: string, init?: RequestInit) => Promise<unknown>;

export async function changeChain(request: Request, identity: string, payload: unknown, existing: boolean): Promise<unknown> {
  try {
    return await request(`/relay-agent/chains/${identity}${existing ? "/actions" : ""}`, {
      method: existing ? "POST" : "PUT", body: JSON.stringify(payload),
    });
  } catch (cause) {
    if (cause instanceof ApiRequestError && cause.status < 500) throw cause;
    try { return await request(`/relay-agent/chains/${identity}`); }
    catch { throw new UnconfirmedChainError(); }
  }
}

export function confirmedChainResult(value: { id: string; operation_id: string; state: string }, operation: { chain_id: string; operation_id: string }) {
  return value.id === operation.chain_id && value.operation_id === operation.operation_id && ["ready", "disabled", "deleted", "partial"].includes(value.state);
}
