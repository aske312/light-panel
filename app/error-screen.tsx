"use client";

import { useProductName } from "../src/product-brand";

export function ErrorScreen({ title = "Не удалось открыть панель", detail = "Обновите страницу или повторите попытку через несколько секунд.", code, reference, retry, checking = false, reload = true }: {
  title?: string; detail?: string; code?: number | string; reference?: string; retry?(): void; checking?: boolean; reload?: boolean;
}) {
  const name = useProductName();
  const safeReference = reference && /^[a-f0-9-]{1,64}$/.test(reference) ? reference : "";
  return <section className="errorScreen" role="alert">
    <strong>{name} · Light Panel</strong><span className="errorCode" aria-hidden="true">{code || "!"}</span>
    <h1>{title}</h1><p>{detail}</p>
    {safeReference && <p className="errorReference">Номер ошибки: {safeReference}</p>}
    <div className="errorActions">{retry && <button className="primaryButton" disabled={checking} onClick={retry}>{checking ? "Проверяем…" : "Повторить проверку"}</button>}{reload && <button onClick={() => window.location.reload()}>Обновить страницу</button>}</div>
  </section>;
}
