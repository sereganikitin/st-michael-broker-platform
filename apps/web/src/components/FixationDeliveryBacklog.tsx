"use client";

import { useEffect, useState } from "react";
import { apiGet, apiPost } from "@/lib/api";

type Item = {
  clientId: string;
  requestId: string | null;
  fullName: string;
  submittedBy: { fullName: string };
  responsibleBroker: { fullName: string };
  uniquenessStatus: string;
  delayedMinutes: number;
  canRecover: boolean;
  reason: string;
};
type Page = { items: Item[]; nextCursor: string | null };

export function FixationDeliveryBacklog() {
  const [page, setPage] = useState<Page>({ items: [], nextCursor: null });
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const load = async (cursor?: string) => {
    setBusy(true);
    try {
      const next = await apiGet<Page>(`/clients/delivery-backlog${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`);
      setPage((previous) => ({ ...next, items: cursor ? [...previous.items, ...next.items] : next.items }));
    } catch {
      setMessage("Не удалось загрузить проверку доставки.");
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => { void load(); }, []);
  return <section className="card mb-6" aria-label="Проверка доставки заявок">
    <h2 className="font-semibold mb-2">Заявки без подтверждения доставки</h2>
    <p className="text-sm text-text-muted mb-3">Здесь отдельно проверяется доставка в amoCRM, включая ранее одобренные заявки. Просмотр списка не меняет данные.</p>
    {message && <p role="status" className="text-sm mb-3">{message}</p>}
    {!page.items.length && <p className="text-sm text-text-muted">{busy ? "Загрузка…" : "Заявок для сверки нет."}</p>}
    <ul className="space-y-4">
      {page.items.map((item) => <li key={item.clientId} className="border-t border-border pt-3">
        <p className="font-medium text-sm">{item.fullName}</p>
        <p className="text-xs text-text-muted">Заявка: {item.requestId || item.clientId}</p>
        <p className="text-sm text-text-muted">Подал: {item.submittedBy.fullName} · Ответственный брокер: {item.responsibleBroker.fullName} · Ожидание: {item.delayedMinutes} мин.</p>
        <p className="text-sm mt-1">{item.reason}</p>
        {item.canRecover && <div className="flex flex-wrap gap-2 mt-2">
          <input className="input flex-1 min-w-48" aria-label={`Причина восстановления: ${item.fullName}`} maxLength={1000}
            placeholder="Причина восстановления (от 10 символов)" value={reasons[item.clientId] || ""}
            onChange={(event) => setReasons((previous) => ({ ...previous, [item.clientId]: event.target.value }))} />
          <button className="btn btn-secondary text-sm" type="button"
            disabled={busy || (reasons[item.clientId] || "").trim().length < 10}
            onClick={async () => {
              setBusy(true);
              try {
                const result = await apiPost<{ message: string }>(`/clients/${item.clientId}/recover-delivery`, { reason: reasons[item.clientId] });
                setMessage(result.message);
                await load();
              } catch (error: any) {
                setMessage(error.message || "Не удалось назначить восстановление.");
              } finally { setBusy(false); }
            }}>Проверить и восстановить эту заявку</button>
        </div>}
      </li>)}
    </ul>
    <div className="flex gap-2 mt-3">
      <button className="btn btn-secondary text-sm" type="button" disabled={busy} onClick={() => void load()}>Обновить список</button>
      {page.nextCursor && <button className="btn btn-secondary text-sm" type="button" disabled={busy} onClick={() => void load(page.nextCursor!)}>Показать ещё</button>}
    </div>
  </section>;
}
