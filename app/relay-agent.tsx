"use client";

import { useEffect, useRef, useState } from "react";
import { BusyRegion } from "./busy-region";
import { Modal } from "./modal";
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
  const [credentialsOpen, setCredentialsOpen] = useState(false);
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
    setCredentialsOpen(true);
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

  return <BusyRegion as="section" active={working && !credentialsOpen} label="Выполняем команду Agent…" className="agentWorkspace">
    <header className={`protocolWorkspaceHero agentHeader protocolState-${!image.service_active ? "failed" : fresh ? "confirmed" : "unverified"}`}>
      <div className="protocolWorkspaceIdentity"><ProtocolIcon protocol="relay-agent" /><div><h1>Relay Agent</h1><p>{securityLabel} · {status?.items.length ?? "—"} маршрутов</p></div></div>
      <div className="protocolWorkspaceEndpoint"><small>API · HTTPS</small><strong>{status?.agent_url || "—"}</strong><span>Версия {status?.version || image.installed_version || image.version || "—"} · порты {status?.listen_ports ? `${status.listen_ports.min}–${status.listen_ports.max}` : "—"}</span></div>
      <div className="protocolWorkspaceVerdict"><i /><p><strong>{image.service_active ? "Служба работает" : "Служба остановлена"}</strong><small>{pollError ? "Нет свежих данных" : fresh ? "API доступен" : "Проверяем API…"} · пересылка{!fresh && " (ранее)"}: {status?.enabled === true ? "включена" : status?.enabled === false ? "приостановлена" : "нет данных"}</small></p></div>
      <div className="protocolWorkspaceActions agentCommandBar">
        <button disabled={locked} onClick={() => setRefreshKey(value => value + 1)}>Обновить данные</button>
        <button disabled={locked || !!pending} onClick={() => void onServiceAction(image.service_active ? "restart" : "start")}>{image.service_active ? "Перезапустить" : "Запустить"}</button>
        {image.service_active && <button disabled={locked || !!pending} onClick={() => void onServiceAction("stop")}>Остановить</button>}
        <button disabled={locked || !!pending} onClick={onUpdate}>Обновить Agent</button>
        {pending ? <button className="primaryButton" disabled={locked} onClick={() => void changeForwarding(true)}>Проверить результат</button> : <button disabled={locked || !canActivate} onClick={() => void changeForwarding()}>{status?.enabled === false ? "Включить пересылку" : "Приостановить пересылку"}</button>}
        <button className="danger agentRemove" disabled={locked || !!pending} onClick={onRemove}>Удалить Agent</button>

      </div>
      <dl className="agentFacts">
        <div><dt>Управляющий сервер</dt><dd>{security?.controller_ip || securityLabel}</dd></div>
        <div><dt>Доступ к API</dt><dd>{security?.api_source_restricted === true ? "Только управляющий сервер" : security?.api_source_restricted === false ? "Не ограничен по IP" : "Нет данных"}</dd></div>
        <div><dt>Канал обновлений</dt><dd>{status?.updates?.channel || "Нет данных"}</dd></div>
        <div><dt>Автообновление</dt><dd>{status?.updates?.enabled === true ? "Включено" : status?.updates?.enabled === false ? "Выключено" : "Нет данных"}</dd></div>
        {([['IPv4', status?.addresses?.ipv4], ['IPv6', status?.addresses?.ipv6], ['Домены', status?.addresses?.domains]] as const).map(([label, values]) => <div key={label}><dt>{label}</dt><dd>{values?.length ? values.join(" · ") : values ? "Нет" : "Нет данных"}</dd></div>)}
      </dl>
      <div className="agentConnectionTools"><button disabled={locked} onClick={() => { setCredentialsOpen(true); setError(""); setNotice(""); }}>Сертификат и токен</button></div>
      {(pending || (fresh && !status?.capabilities?.includes("activation-v1"))) && <p className="agentRouteNote agentHeaderNotice">{pending ? "Операция ожидает подтверждения." : "Управление пересылкой требует обновления Agent."}</p>}
      {security?.state === "legacy_exposed" && <p className="errorBox agentHeaderNotice">Незащищённых маршрутов: {security.unauthenticated_external_routes?.length ?? "—"}</p>}
      {pollError && <div className="errorBox agentHeaderNotice" role="alert">{pollError}{status && " · Показаны последние данные."}</div>}
      {error && <div className="errorBox agentHeaderNotice" role="alert">{error}</div>}
      {notice && <p className="agentNotice agentHeaderNotice" role="status">{notice}</p>}
    </header>
    {credentialsOpen && <Modal titleId="agent-credentials-title" busy={working} onClose={() => { setCredentials(null); setCredentialsOpen(false); }}>
      <BusyRegion active={working} label="Получаем параметры Agent…">
        <div className="modalHead"><h2 id="agent-credentials-title">Сертификат и токен</h2><button disabled={working} onClick={() => { setCredentials(null); setCredentialsOpen(false); }} aria-label="Закрыть">×</button></div>
        <dl className="modalFacts"><div><dt>Адрес API</dt><dd className="mono">{status?.agent_url || "—"}</dd></div><div><dt>SHA-256 сертификата</dt><dd className="agentFingerprint">{status?.certificate_sha256 || "—"}</dd></div></dl>
        <div className="agentActions"><button className="primaryButton" disabled={locked} onClick={() => credentials ? setCredentials(null) : void reveal()}>{credentials ? "Скрыть токен" : "Показать параметры с токеном"}</button>{credentials && <button disabled={locked} onClick={() => void copy()}>Копировать JSON</button>}<button disabled={locked || !!pending} onClick={() => { setCredentials(null); setCredentialsOpen(false); void reveal(true); }}>Заменить токен</button></div>
        {credentials && <div className="agentCredentials"><label htmlFor="agent-credentials-value">Для импорта в панель · содержит токен</label><textarea id="agent-credentials-value" readOnly value={JSON.stringify(credentials, null, 2)} rows={7} spellCheck={false} /></div>}
        {error && <p className="errorBox" role="alert">{error}</p>}{notice && <p className="agentNotice" role="status">{notice}</p>}
      </BusyRegion>
    </Modal>}
    <article className="panel agentRoutes">
      <div className="panelHead"><h2>Маршруты <span className="agentCount">{status?.items.length ?? "—"}</span></h2><span>{status?.listen_ports ? `Порты ${status.listen_ports.min}–${status.listen_ports.max}` : ""}</span></div>
      {status && <div className="agentRouteTotals" aria-label="Сводка маршрутов"><span>Открыто <b>{status.items.filter(value => value.state === "listening").length}</b></span><span>Приостановлено <b>{status.items.filter(value => value.state === "disabled").length}</b></span><span>С ошибкой <b>{status.items.filter(value => value.state === "failed").length}</b></span>{!fresh && <span>Последние полученные данные</span>}</div>}
      {!!status?.items.length && <div className="agentRouteTable" tabIndex={0} role="region" aria-label="Маршруты узла"><table><caption className="agentTableCaption">Маршруты узла</caption><thead><tr><th scope="col">Маршрут</th><th scope="col">Путь</th><th scope="col">Трафик{!fresh && " · ранее"}</th><th scope="col">Состояние</th></tr></thead><tbody>{status.items.map(route => {
        const state = routeState(route);
        const chain = /^light-chain-([a-f0-9]{32})-(hop[0-3]|source|local)$/.exec(route.id);
        const title = chain ? `Цепочка ${chain[1].slice(0, 8)}` : route.id;
        const hop = chain ? chain[2].startsWith("hop") ? `Звено ${Number(chain[2].slice(3)) + 1}` : chain[2] === "source" ? "Вход" : "Этот узел" : "";
        return <tr key={route.id}><th scope="row"><div className="agentRouteIdentity"><span className="agentTag">{route.transport.toUpperCase()}</span><strong title={route.id} aria-label={route.id}>{title}</strong></div><small className="agentTableDetail">{hop || "Отдельный маршрут"}</small></th>
          <td><div className="agentRoutePath"><code>:{route.listen_port}</code><span aria-hidden="true">→</span><code>{route.target_ip}:{route.target_port}</code></div><small className="agentTableDetail">Источник: {route.source_ip || "любой IP"}</small></td>
          <td><div className="agentRouteTraffic"><span>↑ <b>{bytes(route.sent_bytes)}</b></span><span>↓ <b>{bytes(route.received_bytes)}</b></span></div><small className="agentTableDetail">Сессий: {route.sessions ?? "—"}</small></td>
          <td><span className={`agentRoutePill agentRoute-${state.tone}`}>{state.label}</span></td></tr>;
      })}</tbody></table></div>}
      {status && !status.items.length && <div className="agentEmpty">{fresh ? "Маршрутов нет" : "Ранее маршрутов не было · текущее состояние неизвестно"}</div>}
      {!status && <BusyRegion active={!pollError} label="Получаем маршруты…"><div className="agentEmpty">{pollError ? "Маршруты не получены" : "Загрузка маршрутов…"}</div></BusyRegion>}
    </article>
    <RelayChains node={status?.agent_url} target={status?.security?.controller_ip} revision={status?.revision} disabled={busy || working || !!pending} request={request} onBusy={setChainBusy} onChanged={() => setRefreshKey(value => value + 1)} confirm={confirmChainAction} />
    <details className="agentDiagnostics" onToggle={event => setLogsOpen(event.currentTarget.open)}><summary>Журнал Agent</summary>{logsOpen && <DiagnosticLogs request={request} initialComponent="relay-agent" />}</details>
  </BusyRegion>;
}
