"use client";
import { ErrorScreen } from "./error-screen";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset(): void }) {
  return <ErrorScreen title="Ошибка отображения панели" code={500} reference={error.digest} retry={reset} />;
}
