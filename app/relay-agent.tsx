"use client";

import { useEffect, useRef, useState } from "react";
import { ProtocolIcon } from "./protocol-icon";
import type { ProtocolImage } from "./page";
import { RelayChains } from "./relay-chains";
import { DiagnosticLogs } from "./diagnostic-logs";
import { ApiRequestError, SessionExpiredError } from "../src/api-request";
import { activateAgent, activationReceipt, routeState, type Activation, type ActivationReceipt, type AgentStatus } from "../src/relay-agent-state";
import { useNotifications } from "../src/notifications/notification-center";

type Connection = { api_version: number; agent_url: string; certificate_sha256: string; token?: string };
type Props = {
  image: ProtocolImage;
  request(path: string, init?: RequestInit): Promise<unknown>;
  busy: boolean;
  confirmRotation(): Promise<boolean>;
  confirmPause(): Promise<boolean>;
  confirmChainAction(action: string, name: string): Promise<boolean>;
  onServiceAction(action: "start" | "stop" | "restart"): Promise<void>;
  onUpdate(): void;
  onRemove(): void;
};
const bytes = (value?: number) => value === undefined ? "—" : value < 1024 ? `${value} B` : value < 1024 ** 2 ? `${(value / 1024).toFixed(1)} KB` : `${(value / 1024 ** 2).toFixed(1)} MB`;

export function RelayAgent({ image, request, busy, confirmRotation, confirmPause, confirmChainAction, onServiceAction, onUpdate, onRemove }: Props) {
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [credentials, setCredentials] = useState<Connection | null>(null);
  const [working, setWorking] = useState(false);
  const [chainBusy, setChainBusy] = useState(false);
  const [logsOpen, setLogsOpen] = useState(false);
  const actionLock = useRef(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pollError, setPollError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [pending, setPending] = useState<Activation | null>(null);
  const [loadedKey, setLoadedKey] = useState("");
  const notifications = useNotifications();
  const storageKey = status?.agent_url ? `light:agent-activation:${status.agent_url}` : "";

  useEffect(() => {
    if (busy) return;
    let current = true;
    let loading = false;
    async function refresh() {
      if (loading) return;
      loading = true;
      try {
        const value = await request("/relay-agent") as AgentStatus;
        if (!value.active || value.routes_available === false || !Array.isArray(value.items)) throw new Error(value.error || "API агента недоступен");
        if (current) { setStatus(value); setPollError(""); }
      } catch (cause) {
        if (current) setPollError(cause instanceof Error ? cause.message : "Состояние не получено");
      } finally { loading = false; }
    }
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 15000);
    return () => { current = false; clearInterval(timer); };
  }, [request, busy, image.service_active, refreshKey]);

  useEffect(() => {
    if (!storageKey) return;
    const timer = setTimeout(() => {
      try {
        const saved = sessionStorage.getItem(storageKey);
        const value = saved ? JSON.parse(saved) as Activation : null;
        if (value && (!/^[0-9a-f]{32}$/.test(value.id) || typeof value.enabled !== "boolean" || !Number.isInteger(value.revision) || value.revision < 0)) throw new Error();
        setPending(value); setLoadedKey(storageKey);
      } catch { setError("Не удалось прочитать состояние операции в браузере."); }
    }, 0);
    return () => clearTimeout(timer);
  }, [storageKey]);

  async function reveal(rotate = false) {
    if (actionLock.current || (rotate && !await confirmRotation())) return;
    if (actionLock.current) return;
    actionLock.current = true; setWorking(true); setError(""); setNotice("");
    if (rotate) setCredentials(null);
    try {
      const value = await request(rotate ? "/relay-agent/token/rotate" : "/relay-agent/credentials", { method: "POST" }) as Connection;
      setCredentials(value);
      if (rotate) setNotice("Токен заменён. Обновите его в управляющей панели.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Результат не подтверждён."); }
    finally { actionLock.current = false; setWorking(false); }
  }

  function finishActivation(operation: Activation, receipt: ActivationReceipt) {
    const terminal = receipt.state !== "pending";
    const message = receipt.state === "failed" ? "Не удалось изменить пересылку. Обновите состояние." : receipt.state === "pending" ? "Ожидаем подтверждения." : receipt.observed_enabled ? "Пересылка включена." : "Пересылка приостановлена.";
    const input = { id: `relay:${operation.id}`, source: "relay-agent", title: operation.enabled ? "Включение пересылки" : "Приостановка пересылки", message, kind: "operation" as const, state: receipt.state === "failed" ? "error" as const : terminal ? "success" as const : "unknown" as const };
    if (terminal) {
      sessionStorage.removeItem(storageKey); setPending(null);
      notifications.finishOperation(input);
    } else notifications.upsert(input);
    setNotice(message); setRefreshKey(value => value + 1);
  }

  async function changeForwarding(reconcile = false) {
    if (actionLock.current || !status || (!pending && !canActivate)) return;
    if (!reconcile && status.enabled && !await confirmPause()) return;
    if (actionLock.current) return;
    const operation = pending || { id: crypto.randomUUID().replaceAll("-", ""), enabled: !status.enabled, revision: status.revision! };
    actionLock.current = true; setWorking(true); setError(""); setNotice("");
    let attempted = false;
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(operation)); setPending(operation);
      notifications.upsert({ id: `relay:${operation.id}`, source: "relay-agent", kind: "operation", title: operation.enabled ? "Включение пересылки" : "Приостановка пересылки", message: "", state: "running" });
      attempted = true;
      const result = reconcile ? activationReceipt(await request(`/relay-agent/activation/${operation.id}`), operation) : await activateAgent(request, operation);
      finishActivation(operation, result);
    } catch (cause) {
      if (!attempted) { setError("Хранилище браузера недоступно. Команда не отправлена."); return; }
      if (!reconcile && (cause instanceof SessionExpiredError || (cause instanceof ApiRequestError && cause.status < 500))) {
        sessionStorage.removeItem(storageKey); setPending(null);
        notifications.finishOperation({ id: `relay:${operation.id}`, source: "relay-agent", kind: "operation", title: "Пересылка", message: "Команда отклонена. Обновите состояние.", state: "error" });
      } else notifications.upsert({ id: `relay:${operation.id}`, source: "relay-agent", kind: "operation", title: "Пересылка", message: "Результат неизвестен. Проверьте операцию.", state: "unknown" });
      setError(cause instanceof Error ? cause.message : "Результат не подтверждён.");
      setRefreshKey(value => value + 1);
    } finally { actionLock.current = false; setWorking(false); }
  }

  async function copy() {
    if (!credentials) return;
    try { await navigator.clipboard.writeText(JSON.stringify(credentials, null, 2)); setNotice("Параметры с токеном скопированы."); }
    catch { setError("Буфер обмена недоступен. Скопируйте параметры вручную."); }
  }

  const locked = busy || working || chainBusy;
  const fresh = !!status && !pollError;
  const canActivate = fresh && status?.capabilities?.includes("activation-v1") && typeof status.enabled === "boolean" && Number.isInteger(status.revision) && loadedKey === storageKey && !pending;
  const security = status?.security;
  const securityLabel = !security ? "Нет данных" : security.state === "ready" ? "Привязан" : security.state === "unpaired" ? "Ожидает подключения" : security.state === "legacy_exposed" ? "Проверьте маршруты" : "Нет данных";

  return <section className="agentWorkspace" aria-label="Relay Agent">
    <header className="panel agentHeader">
      <div className="agentIdentity"><ProtocolIcon protocol="relay-agent" /><div><h1>Relay Agent</h1><span className="agentVersion">{status?.version || image.installed_version || image.version || "—"}</span></div></div>
      <div className="agentActions"><span className={fresh ? "onlinePill" : "warningPill"}>{pollError ? "Нет свежих данных" : fresh ? "API доступен" : "Проверяем API…"}</span><button disabled={locked} onClick={() => setRefreshKey(value => value + 1)}>Обновить</button></div>

      <div className="agentCommandBar">
        <button disabled={locked || !!pending} onClick={() => void onServiceAction(image.service_active ? "restart" : "start")}>{image.service_active ? "Перезапустить" : "Запустить"}</button>
        {image.service_active && <button disabled={locked || !!pending} onClick={() => void onServiceAction("stop")}>Остановить</button>}
        <button disabled={locked || !!pending} onClick={onUpdate}>Обновить Agent</button>
        {pending ? <button className="primaryButton" disabled={locked} onClick={() => void changeForwarding(true)}>Проверить результат</button> : <button disabled={locked || !canActivate} onClick={() => void changeForwarding()}>{status?.enabled === false ? "Включить пересылку" : "Приостановить пересылку"}</button>}
        <button className="danger agentRemove" disabled={locked || !!pending} onClick={onRemove}>Удалить Agent</button>
      </div>
    </header>
    {pollError && <div className="errorBox" role="alert">{pollError}{status && " · Показаны последние данные."}</div>}
    <div className="agentLayout">
      <div className="agentColumn"><article className="panel agentConnection">
        <div className="panelHead"><h2>Подключение к панели</h2><span className="agentTag">HTTPS</span></div>
        <dl className="agentConnectionData"><div><dt>Адрес API</dt><dd className="mono">{status?.agent_url || "—"}</dd></div><div><dt>Управляющий сервер</dt><dd>{security?.controller_ip || securityLabel}</dd></div></dl>
        <div className="agentActions"><button className="primaryButton" disabled={locked} aria-expanded={!!credentials} aria-controls="agent-credentials" onClick={() => credentials ? setCredentials(null) : void reveal()}>{credentials ? "Скрыть параметры" : "Параметры подключения"}</button>{credentials && <button disabled={locked} onClick={() => void copy()}>Копировать</button>}</div>
        {credentials && <div className="agentCredentials" id="agent-credentials"><label htmlFor="agent-credentials-value">Для импорта в панель · содержит токен</label><textarea id="agent-credentials-value" readOnly value={JSON.stringify(credentials, null, 2)} rows={6} spellCheck={false} /></div>}
        <details className="agentDetails"><summary>Сертификат и токен</summary><dl><div><dt>SHA-256</dt><dd className="agentFingerprint">{status?.certificate_sha256 || "—"}</dd></div></dl><button disabled={locked || !!pending} onClick={() => void reveal(true)}>Заменить токен</button></details>
      </article>
        <article className="panel"><div className="panelHead"><h2>Адреса узла</h2></div><dl className="agentAddresses">{([['IPv4', status?.addresses?.ipv4], ['IPv6', status?.addresses?.ipv6], ['Домены', status?.addresses?.domains]] as const).map(([label, values]) => <div key={label}><dt>{label}</dt><dd>{values?.length ? values.join(" · ") : values ? "Нет" : "Нет данных"}</dd></div>)}</dl></article></div>
      <div className="agentColumn"><article className="panel agentControl">
        <div className="panelHead"><h2>Состояние</h2><span className={image.service_active ? "onlinePill" : "offlinePill"}>{image.service_active ? "Служба работает" : "Служба остановлена"}</span></div>
        <dl className="agentServiceData"><div><dt>Пересылка{!fresh && " · ранее"}</dt><dd>{status?.enabled === true ? "Включена" : status?.enabled === false ? "Приостановлена" : "Нет данных"}</dd></div><div><dt>Доступ к API</dt><dd>{security?.api_source_restricted === true ? "Только управляющий сервер" : security?.api_source_restricted === false ? "Не ограничен по IP" : "Нет данных"}</dd></div><div><dt>Канал обновлений</dt><dd>{status?.updates?.channel || "Нет данных"}</dd></div><div><dt>Автообновление</dt><dd>{status?.updates?.enabled === true ? "Включено" : status?.updates?.enabled === false ? "Выключено" : "Нет данных"}</dd></div></dl>
        <span className="agentTag">{securityLabel}</span>
        {pending && <p className="agentRouteNote">Операция ожидает подтверждения.</p>}
        {fresh && !status?.capabilities?.includes("activation-v1") && <p className="agentRouteNote">Управление пересылкой требует обновления Agent.</p>}
        {security?.state === "legacy_exposed" && <p className="errorBox">Незащищённых маршрутов: {security.unauthenticated_external_routes?.length ?? "—"}</p>}
      </article>
        </div>
    </div>
    {error && <div className="errorBox" role="alert">{error}</div>}
    {notice && <p className="agentNotice" role="status">{notice}</p>}
    <article className="panel agentRoutes">
      <div className="panelHead"><h2>Маршруты <span className="agentCount">{status?.items.length ?? "—"}</span></h2><span className="agentRouteNote">{status?.listen_ports ? `${status.listen_ports.min}–${status.listen_ports.max} · ` : ""}Назначаются в управляющей панели</span></div>
      {!!status?.items.length && <div className="agentRouteTable" tabIndex={0} role="region" aria-label="Маршруты узла"><table><caption className="agentTableCaption">Маршруты узла</caption><thead><tr><th scope="col">Маршрут</th><th scope="col">Вход → назначение</th><th scope="col">Трафик{!fresh && " · ранее"}</th><th scope="col">Состояние порта</th></tr></thead><tbody>{status.items.map(route => { const state = routeState(route); return <tr key={route.id}><th scope="row" className="mono">{route.id}</th><td><span className="agentTag">{route.transport.toUpperCase()}</span> <span className="mono">:{route.listen_port} → {route.target_ip}:{route.target_port}</span>{route.source_ip && <small className="agentTableDetail">Источник: {route.source_ip}</small>}</td><td>↑ {bytes(route.sent_bytes)} · ↓ {bytes(route.received_bytes)}<small className="agentTableDetail">Сессий: {route.sessions ?? "—"}</small></td><td><span className={`agentRoute-${state.tone}`}>{state.label}</span></td></tr>; })}</tbody></table></div>}
      {status && !status.items.length && <div className="agentEmpty">{fresh ? "Маршрутов нет" : "Ранее маршрутов не было · текущее состояние неизвестно"}</div>}
      {!status && <div className="agentEmpty">{pollError ? "Маршруты не получены" : "Загрузка маршрутов…"}</div>}
    </article>
    <RelayChains node={status?.agent_url} target={status?.security?.controller_ip} revision={status?.revision} disabled={busy || working || !!pending} request={request} onBusy={setChainBusy} onChanged={() => setRefreshKey(value => value + 1)} confirm={confirmChainAction} />
    <details className="agentDiagnostics" onToggle={event => setLogsOpen(event.currentTarget.open)}><summary>Журнал Agent</summary>{logsOpen && <DiagnosticLogs request={request} initialComponent="relay-agent" />}</details>
  </section>;
}
