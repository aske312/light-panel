"use client";

import { useEffect, useRef, useState } from "react";

type Entry = { at: string; component: string; level: string; source: string; message?: string; consumers: string[]; request_id?: string; route?: string; method?: string; status?: number; duration_ms?: number; exception?: string; state?: string };
type Snapshot = { items: Entry[]; sources: { journal: string; api: string }; issues: Record<string, number>; components: { id: string; name: string }[]; consumers: { id: string; name: string; protocol: string }[]; sampled: number; truncated: boolean; checked_at: string };
type Props = { request(path: string, init?: RequestInit): Promise<unknown>; autoRefresh?: boolean; refreshKey?: number; initialComponent?: string };

export function DiagnosticLogs({ request, autoRefresh = false, refreshKey = 0, initialComponent = "all" }: Props) {
  const [component, setComponent] = useState(initialComponent);
  const [consumer, setConsumer] = useState("");
  const [level, setLevel] = useState("info");
  const [minutes, setMinutes] = useState("60");
  const [requestId, setRequestId] = useState("");
  const [snapshot, setSnapshot] = useState<{ key: string; value: Snapshot } | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const query = new URLSearchParams({ component, consumer, level, minutes, limit: "200", request_id: requestId }).toString();
  const latest = useRef(query);
  useEffect(() => {
    latest.current = query;
    if (requestId && !/^[0-9a-f]{32}$/.test(requestId)) return;
    let active = true;
    let pending = false;
    async function read() {
      if (pending) return;
      pending = true; setLoading(true);
      try {
        const value = await request(`/diagnostics/logs?${query}`) as Snapshot;
        if (active && latest.current === query) { setSnapshot({ key: query, value }); setError(""); }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Журнал недоступен");
      } finally { pending = false; if (active) setLoading(false); }
    }
    const first = setTimeout(() => { void read(); }, 200);
    const timer = autoRefresh ? setInterval(() => { void read(); }, 10000) : undefined;
    return () => { active = false; clearTimeout(first); clearInterval(timer); };
  }, [request, query, requestId, autoRefresh, refreshKey, refresh]);
  const data = snapshot?.value;
  const stale = snapshot && (snapshot.key !== query || !!error);
  const names = new Map(data?.consumers.map(value => [value.id, value.name]));
  const components = new Map(data?.components.map(value => [value.id, value.name]));
  function download() {
    if (!data) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify({ ...data, stale: !!stale }, null, 2)], { type: "application/json" }));
    const link = document.createElement("a"); link.href = url; link.download = `light-diagnostics-${Date.now()}.json`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <article className="panel diagnosticLogs applicationLogs" id="application-journal" tabIndex={-1}>
    <div className="panelHead"><h2>Диагностика и журналы</h2><div className="agentActions"><button disabled={loading} onClick={() => setRefresh(value => value + 1)}>{loading ? "Загрузка…" : "Обновить"}</button><button disabled={!data} onClick={download}>Выгрузить JSON</button></div></div>
    <div className="diagnosticFilters">
      <label>Компонент<select value={component} onChange={event => setComponent(event.target.value)}><option value="all">Все компоненты</option>{data?.components.map(value => <option value={value.id} key={value.id}>{value.name}</option>)}</select></label>
      <label>Потребитель<select value={consumer} onChange={event => { setConsumer(event.target.value); const selected = data?.consumers.find(value => value.id === event.target.value); if (selected) setComponent(selected.protocol); }}><option value="">Все подключения</option>{data?.consumers.map(value => <option value={value.id} key={value.id}>{value.name} · {value.protocol}</option>)}</select></label>
      <label>Фильтр уровня<select value={level} onChange={event => setLevel(event.target.value)}><option value="error">Ошибки</option><option value="warning">Ошибки и предупреждения</option><option value="info">До info</option><option value="debug">Все, включая debug</option></select></label>
      <label>Период<select value={minutes} onChange={event => setMinutes(event.target.value)}><option value="15">15 минут</option><option value="60">1 час</option><option value="1440">24 часа</option></select></label>
      <label>Номер запроса<input value={requestId} maxLength={32} placeholder="32 символа · необязательно" aria-invalid={!!requestId && !/^[0-9a-f]{32}$/.test(requestId)} onChange={event => setRequestId(event.target.value.toLowerCase().trim())} /></label>
    </div>
    {error && <p className="errorBox" role="alert">{error}</p>}
    {stale && <p className="agentRouteNote">Показана последняя полученная выборка.</p>}
    {data && <div className="diagnosticSummary"><span>Journal: {data.sources.journal === "ready" ? "доступен" : data.sources.journal === "partial" ? "частично доступен" : "недоступен"}</span><span>API: {data.sources.api === "ready" ? "доступен" : "нет журнала запросов"}</span>{Object.entries(data.issues).map(([id, count]) => <button key={id} onClick={() => setComponent(id)}>{components.get(id) || id}: {count} ошибок/предупреждений</button>)}</div>}
    <div className="diagnosticEntries" role="region" aria-label="Записи диагностики" tabIndex={0}>
      {data?.items.map((entry, index) => <div className={`diagnosticEntry level-${entry.level}`} key={`${entry.at}:${entry.request_id || index}`}><time>{new Date(entry.at).toLocaleString("ru-RU")}</time><strong>{components.get(entry.component) || entry.component}</strong><span>{entry.level}</span><div><code>{entry.message || `${entry.method || ""} ${entry.route || ""} · HTTP ${entry.status ?? "—"} · ${entry.duration_ms ?? "—"} мс${entry.exception ? ` · ${entry.exception}` : ""}${entry.state ? ` · ${entry.state}` : ""}`}</code><small>{entry.consumers.length ? entry.consumers.map(id => names.get(id) || id).join(" · ") : "Потребитель не определён"}{entry.request_id && <> · <button onClick={() => setRequestId(entry.request_id!)}>{entry.request_id}</button></>}</small></div></div>)}
      {!data && <p>{error ? "Журнал не получен" : "Загрузка журнала…"}</p>}
      {data && !data.items.length && <p>{data.sources.journal === "ready" || data.sources.api === "ready" ? "В полученной выборке совпадений нет" : "Источники журналов недоступны"}</p>}
    </div>
    {data && <p className="agentRouteNote">Проверено записей: {data.sampled}. {data.truncated ? "Выборка ограничена — сузьте период или фильтр." : ""} Фильтр потребителя использует только известные идентификаторы; отсутствие совпадений не доказывает отсутствие ошибок.</p>}
  </article>;
}
