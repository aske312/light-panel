"use client";
import { ErrorScreen } from "./error-screen";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset(): void }) {
  return <html lang="ru"><body style={{ margin: 0, background: "#0d1421", color: "#e5e9f2", fontFamily: "system-ui" }}><div style={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: 24 }}><ErrorScreen code={500} reference={error.digest} retry={reset} /></div></body></html>;
}
