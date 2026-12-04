"use client";

import { useEffect, useRef, useState } from "react";
import { BusyRegion } from "./busy-region";
import { ApiRequestError } from "../src/api-request";
import { changeChain, confirmedChainResult } from "../src/relay-chain-state";
import { useNotifications } from "../src/notifications/notification-center";

type Node = { key: string; local: boolean; credentials: string; port: string; paired: boolean; unpaired: boolean };
type Chain = { nodes?: { ip: string; listen_port: number; local: boolean }[]; source_ip?: string; id: string; name: string; transport: string; source_url: string; source_port: number; local_ip: string; local_port: number; target_ip: string; target_port: number; revision: number; operation_id: string; state: string; checked_at?: string; error?: string; hops: Record<string, { state: string; sent_bytes?: number; received_bytes?: number; sessions?: number; errors?: number; return_state?: string; last_error?: string }> };
type Operation = { chain_id: string; operation_id: string };
type Props = { node?: string; target?: string; revision?: number; disabled: boolean; request(path: string, init?: RequestInit): Promise<unknown>; onBusy(value: boolean): void; onChanged(): void; confirm(action: string, name: string): Promise<boolean> };
const labels: Record<string, string> = { ready: "Порты открыты", disabled: "Отключена", deleted: "Удалена", partial: "Применена частично", pending: "Ожидает подтверждения", unknown: "Состояние неизвестно" };
const hopLabels: Record<string, string> = { listening: "порт открыт", absent: "не создан", disabled: "пересылка отключена", failed: "ошибка порта", unknown: "нет данных" };

export function RelayChains({ target, disabled, request, onBusy, onChanged, confirm }: Props) {
  const [items, setItems] = useState<Chain[]>([]);
  const [name, setName] = useState("");
  const [transport, setTransport] = useState("tcp");
  const [targetPort, setTargetPort] = useState("443");
  const [targetIp, setTargetIp] = useState(target || "");
  const [sourceIp, setSourceIp] = useState("");
  const [nodes, setNodes] = useState<Node[]>([{ key: "local", local: true, credentials: "", port: "20000", paired: true, unpaired: false }]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [working, setWorking] = useState(false);
  const [pending, setPending] = useState<Operation | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [reload, setReload] = useState(0);
  const [draftLoaded, setDraftLoaded] = useState(false);
  const lock = useRef(false);
  const pendingRef = useRef<Operation | null>(null);
  const notifications = useNotifications();
  const storageKey = "light:chain-operation:v1";
  function remember(operation: Operation | null) { pendingRef.current = operation; setPending(operation); }

  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const value = await request("/relay-agent/chains") as { items: Chain[] };
        if (!active) return;
        setItems(value.items);
        if (storageKey) {
          const saved = sessionStorage.getItem(storageKey);
          const operation = saved ? JSON.parse(saved) as Operation : null;
          if (operation && (!/^[0-9a-f]{32}$/.test(operation.chain_id) || !/^[0-9a-f]{32}$/.test(operation.operation_id))) throw new Error("Некорректное состояние операции");
          remember(operation); onBusy(!!operation);
        }
        setLoaded(true);
      } catch (cause) { if (active) setError(cause instanceof Error ? cause.message : "Список цепочек недоступен"); }
    }, 0);
    return () => { active = false; clearTimeout(timer); };
  }, [request, storageKey, onBusy, reload]);

  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        const saved = localStorage.getItem("light:chain-form:v2");
        if (saved) {
          const value = JSON.parse(saved);
          if (typeof value.name === "string") setName(value.name.slice(0, 64));
          if (["tcp", "udp"].includes(value.transport)) setTransport(value.transport);
          if (typeof value.sourceIp === "string") setSourceIp(value.sourceIp.slice(0, 15));
          if (typeof value.targetIp === "string") setTargetIp(value.targetIp.slice(0, 15));
          if (typeof value.targetPort === "string") setTargetPort(value.targetPort.slice(0, 5));
          if (Array.isArray(value.nodes) && value.nodes.length >= 1 && value.nodes.length <= 4 && value.nodes.every((node: { local?: unknown; port?: unknown }) => typeof node.local === "boolean" && typeof node.port === "string")) {
            setNodes(value.nodes.map((node: { local: boolean; port: string }, index: number) => ({ key: `restored-${index}`, local: node.local, port: node.port.slice(0, 5), credentials: "", paired: node.local, unpaired: false })));
          }
        }
      } catch { /* Invalid drafts cannot change installed routes. */ }
      setDraftLoaded(true);
    }, 0);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (!draftLoaded) return;
    try { localStorage.setItem("light:chain-form:v2", JSON.stringify({ name, transport, sourceIp, targetIp, targetPort, nodes: nodes.map(value => ({ local: value.local, port: value.port })) })); }
    catch { /* Credentials are intentionally kept only in component memory. */ }
  }, [draftLoaded, name, transport, sourceIp, targetIp, targetPort, nodes]);

  const locked = disabled || working || !loaded || !storageKey;
  function update(value: Chain) {
    setItems(current => value.state === "deleted" ? current.filter(item => item.id !== value.id) : [...current.filter(item => item.id !== value.id), value]);
  }
  function sourceValue(value: string) {
    try { const result = JSON.parse(value); if (!result.agent_url || !result.certificate_sha256 || !result.token) throw new Error(); return result; }
    catch { throw new Error("Вставьте JSON параметров Agent: адрес API, SHA-256 и токен."); }
  }
  function editNode(key: string, patch: Partial<Node>) { setNodes(current => current.map(value => value.key === key ? { ...value, ...patch } : value)); }
  function moveNode(index: number, offset: number) {
    setNodes(current => { const result = [...current]; [result[index], result[index+offset]] = [result[index+offset], result[index]]; return result; });
  }
  async function checkSource(node: Node, bind = false) {
    if (lock.current) return;
    if (bind && !await confirm("bind", "Agent")) return;
    if (lock.current) return;
    lock.current = true; setWorking(true); onBusy(true); setError("");
    try {
      const value = await request(`/relay-agent/chain-source/${bind ? "bind" : "probe"}`, { method: "POST", body: JSON.stringify(sourceValue(node.credentials)) }) as { paired: boolean; security: { state: string } };
      editNode(node.key, { paired: value.paired, unpaired: value.security?.state === "unpaired" });
      setMessage(value.paired ? "Agent привязан к этой панели." : "Проверьте привязку Agent.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Проверка не подтверждена"); }
    finally { lock.current = false; setWorking(false); onBusy(!!pendingRef.current); }
  }
  function finish(operation: Operation, value: Chain) {
    update(value); onChanged();
    if (!confirmedChainResult(value, operation)) {
      notifications.upsert({ id: `chain:${operation.operation_id}`, source: "relay-agent", title: "Цепочка Relay", kind: "operation", state: "unknown", message: "Проверьте результат операции." });
      return;
    }
    try { sessionStorage.removeItem(storageKey); } catch { /* The confirmed server result remains authoritative. */ } remember(null);
    const result = labels[value.state] || "Результат не подтверждён";
    setMessage(result);
    notifications.finishOperation({ id: `chain:${operation.operation_id}`, source: "relay-agent", title: "Цепочка Relay", kind: "operation", state: value.state === "partial" ? "error" : "success", message: result });
  }
  async function mutate(chain?: Chain, action = "enable") {
    if (lock.current || locked || pending) return;
    if (chain && !await confirm(action, chain.name)) return;
    if (lock.current) return;
    lock.current = true; setWorking(true); onBusy(true); setError(""); setMessage("");
    const operationId = crypto.randomUUID().replaceAll("-", "");
    const operation = { chain_id: chain?.id || operationId, operation_id: operationId };
    let sent = false;
    try {
      const payload = chain ? { action, operation_id: operationId, revision: chain.revision } : {
        name, transport, source_ip: sourceIp, target_ip: targetIp, target_port: Number(targetPort),
        nodes: nodes.map(value => ({ local: value.local, listen_port: Number(value.port), ...(value.local ? {} : { source: sourceValue(value.credentials) }) }))
      };
      sessionStorage.setItem(storageKey, JSON.stringify(operation)); remember(operation);
      notifications.upsert({ id: `chain:${operationId}`, source: "relay-agent", title: "Цепочка Relay", kind: "operation", state: "running", message: "Применение переходов" });
      sent = true;
      const value = await changeChain(request, operation.chain_id, payload, !!chain) as Chain;
      finish(operation, value);
      if (!chain && value.state === "ready") { setNodes(current => current.map(value => ({ ...value, credentials: "", paired: value.local, unpaired: false }))); setName(""); }
    } catch (cause) {
      if (!sent || (cause instanceof ApiRequestError && cause.status < 500)) {
        try { sessionStorage.removeItem(storageKey); } catch { /* The confirmed server result remains authoritative. */ } remember(null);
        if (sent) notifications.finishOperation({ id: `chain:${operationId}`, source: "relay-agent", title: "Цепочка Relay", kind: "operation", state: "error", message: "Команда отклонена" });
      } else notifications.upsert({ id: `chain:${operationId}`, source: "relay-agent", title: "Цепочка Relay", kind: "operation", state: "unknown", message: "Результат неизвестен" });
      setError(cause instanceof Error ? cause.message : "Команда не подтверждена");
    } finally { lock.current = false; setWorking(false); onBusy(!!pendingRef.current); }
  }
  async function check(id: string) {
    if (lock.current) return;
    lock.current = true; setWorking(true); onBusy(true); setError("");
    try {
      const value = await request(`/relay-agent/chains/${id}`) as Chain;
      if (pending?.chain_id === id) finish(pending, value); else update(value);
    } catch (cause) {
      if (pendingRef.current?.chain_id === id && cause instanceof ApiRequestError && cause.status === 404) {
        try { sessionStorage.removeItem(storageKey); } catch { /* No server intent was recorded. */ }
        remember(null); setMessage("Операция не была зарегистрирована. Можно отправить новую команду.");
      } else setError(cause instanceof Error ? cause.message : "Состояние недоступно");
    }
    finally { lock.current = false; setWorking(false); onBusy(!!pendingRef.current); }
  }
  return <BusyRegion as="article" active={working} label="Применяем и проверяем цепочку…" className="panel agentChains">
    <div className="panelHead"><h2>Цепочки Relay</h2><button disabled={working} onClick={() => setReload(value => value + 1)}>Обновить список</button><span className="agentTag">До 4 Agent → назначение · TCP/UDP</span></div>
    {pending && <div className="agentActions"><span>Операция ожидает подтверждения</span><button disabled={working} onClick={() => void check(pending.chain_id)}>Проверить результат</button></div>}
    {error && <p className="errorBox" role="alert">{error}</p>}{message && <p className="agentNotice" role="status">{message}</p>}
    <div className="chainList">{items.map(item => <section className="chainCard" key={item.id}>
      <div className="panelHead"><h3>{item.name} · {item.transport.toUpperCase()}</h3><span>{labels[item.state] || "Нет данных"}</span></div>
      <div className="chainPath">{item.nodes ? <>
        <span>{item.source_ip}<small>Источник трафика</small></span>
        {item.nodes.map((value, index) => <span key={index}>{index+1}. {value.ip}:{value.listen_port}<small>{hopLabels[item.hops[`hop${index}`]?.state] || "не проверено"}</small><small>↑ {item.hops[`hop${index}`]?.sent_bytes ?? "—"} B · ↓ {item.hops[`hop${index}`]?.received_bytes ?? "—"} B</small>{item.hops[`hop${index}`]?.last_error && <small className="errorText">{item.hops[`hop${index}`].last_error} · ошибок {item.hops[`hop${index}`].errors ?? "—"}</small>}</span>)}
      </> : <><span>{new URL(item.source_url).hostname}:{item.source_port}<small>{hopLabels[item.hops.source?.state] || "не проверено"}</small></span><span>{item.local_ip}:{item.local_port}<small>{hopLabels[item.hops.local?.state] || "не проверено"}</small></span></>}
      <span>{item.target_ip}:{item.target_port}<small>Выход · назначение</small></span></div>
      <div className="agentActions"><button disabled={working} onClick={() => void check(item.id)}>Проверить</button><button disabled={locked || !!pending} onClick={() => void mutate(item, item.state === "disabled" || item.state === "partial" ? "enable" : "disable")}>{item.state === "disabled" || item.state === "partial" ? "Включить" : "Отключить"}</button><button className="danger" disabled={locked || !!pending} onClick={() => void mutate(item, "delete")}>Удалить</button></div>
      {item.error && <p className="errorBox">{item.error}</p>}<p className="agentRouteNote">Последняя проверка: {item.checked_at ? new Date(item.checked_at).toLocaleString("ru-RU") : "не выполнялась"}. Открытые порты не подтверждают передачу до назначения.</p>
    </section>)}</div>
    <form onSubmit={event => { event.preventDefault(); void mutate(); }}>
      <fieldset disabled={locked || !!pending} className="agentChainFields">
        <label>Название<input required maxLength={64} value={name} onChange={event => setName(event.target.value)} /></label>
        <label>Транспорт<select value={transport} onChange={event => setTransport(event.target.value)}><option value="tcp">TCP</option><option value="udp">UDP</option></select></label>
        <label>IP клиента на входе<input required placeholder="Публичный IPv4 клиента" value={sourceIp} onChange={event => setSourceIp(event.target.value)} /></label>
        <label>Выход · IPv4 назначения<input required value={targetIp} onChange={event => setTargetIp(event.target.value)} /></label>
        <label>Порт назначения<input required type="number" min={1} max={65535} value={targetPort} onChange={event => setTargetPort(event.target.value)} /></label>
      </fieldset>
      <fieldset disabled={locked || !!pending} className="chainNodes">
        {nodes.map((value, index) => <div className="chainNode" key={value.key}>
          <strong>{index+1}. {value.local ? "Этот Agent" : "Другой Agent"}</strong>
          <label>Порт<input required type="number" min={20000} max={20999} value={value.port} onChange={event => editNode(value.key, { port: event.target.value })} /></label>
          {!value.local && <label>Параметры Agent · JSON<input type="password" autoComplete="off" value={value.credentials} onChange={event => editNode(value.key, { credentials: event.target.value, paired: false, unpaired: false })} placeholder="Экспортированные параметры" /></label>}
          <div className="agentActions">
            {!value.local && <><button type="button" disabled={!value.credentials} onClick={() => void checkSource(value)}>{value.paired ? "Привязан · проверить" : "Проверить"}</button>{value.unpaired && <button type="button" onClick={() => void checkSource(value, true)}>Привязать</button>}</>}
            <button type="button" aria-label="Переместить выше" disabled={index === 0} onClick={() => moveNode(index, -1)}>↑</button><button type="button" aria-label="Переместить ниже" disabled={index === nodes.length-1} onClick={() => moveNode(index, 1)}>↓</button>
            <button type="button" disabled={nodes.length === 1} onClick={() => setNodes(current => current.filter(node => node.key !== value.key))}>Убрать звено</button>
          </div>
        </div>)}
        <div className="agentActions"><button type="button" disabled={nodes.length >= 4} onClick={() => setNodes(current => [...current, { key: crypto.randomUUID(), local: false, credentials: "", port: "20000", paired: false, unpaired: false }])}>+ Agent</button>{!nodes.some(value => value.local) && <button type="button" disabled={nodes.length >= 4} onClick={() => setNodes(current => [...current, { key: "local", local: true, credentials: "", port: "20000", paired: true, unpaired: false }])}>+ Этот Agent</button>}</div>
      </fieldset>
      <div className="agentActions"><button type="submit" className="primaryButton" disabled={locked || !!pending || nodes.some(value => !value.paired)}>Создать цепочку</button></div>
      <p className="agentRouteNote">Вход разрешён только с указанного IP клиента; остальные звенья принимают трафик от предыдущего Agent. Узлам нужна поддержка цепочек.</p>
    </form>
  </BusyRegion>;
}
