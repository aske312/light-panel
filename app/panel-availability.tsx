"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { lockBodyScroll } from "../src/body-scroll";
import { EXPECTED_DOWNTIME_KEY, expectedDowntime, probePanel, type PanelFailure } from "../src/panel-health";
import { BusyIndicator } from "./busy-region";
import { ErrorScreen } from "./error-screen";

export function PanelAvailability() {
  const [failure, setFailure] = useState<PanelFailure | null>(null);
  const [planned, setPlanned] = useState(false);
  const [checking, setChecking] = useState(false);
  const [retry, setRetry] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const unavailable = failure !== null;
  useEffect(() => {
    let active = true;
    let pending = false;
    let controller: AbortController | null = null;
    async function read() {
      if (pending) return;
      pending = true; setChecking(true);
      controller = new AbortController();
      const timeout = setTimeout(() => controller?.abort(), 8000);
      const result = await probePanel(fetch, controller.signal);
      clearTimeout(timeout);
      if (active) {
        let until = 0;
        try { until = Number(sessionStorage.getItem(EXPECTED_DOWNTIME_KEY)); } catch { /* The health check works without browser storage. */ }
        setPlanned(!!result && expectedDowntime(until, Date.now()));
        setFailure(result); setChecking(false);
      }
      pending = false;
    }
    const start = setTimeout(() => void read(), 500);
    const timer = setInterval(() => void read(), 10000);
    window.addEventListener("online", read); window.addEventListener("offline", read);
    return () => { active = false; controller?.abort(); clearTimeout(start); clearInterval(timer); window.removeEventListener("online", read); window.removeEventListener("offline", read); };
  }, [retry]);
  useEffect(() => {
    if (!unavailable || !dialog.current) return;
    const element = dialog.current;
    const unlock = lockBodyScroll();
    element.showModal();
    return () => { element.close(); unlock(); };
  }, [unavailable]);
  if (!failure || typeof document === "undefined") return null;
  return createPortal(<dialog ref={dialog} className="availabilityModal" aria-label="Связь с панелью" onCancel={event => event.preventDefault()}>
    {planned ? <div className="errorScreen"><BusyIndicator label="Восстанавливаем соединение с панелью…" /><p>Сервер выполняет обслуживание. Проверяем доступность автоматически.</p></div> : <ErrorScreen
      title={failure.kind === "offline" ? "Нет подключения к сети" : failure.status === 500 ? "Внутренняя ошибка сервера" : failure.kind === "response" ? "Неожиданный ответ сервера" : "Панель временно недоступна"}
      detail="Проверяем связь автоматически. Открытая страница и введённые данные сохранены. Команды повторно не отправляются."
      code={failure.status} reference={failure.requestId} checking={checking} retry={() => setRetry(value => value + 1)} reload={false} />}
  </dialog>, document.body);
}
