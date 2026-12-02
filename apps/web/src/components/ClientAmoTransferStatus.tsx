import React from 'react';
import type { ClientStatusEvidence } from '@/lib/client-status-display';

/** Transport evidence is independent of uniqueness and the inspection act. */
export function ClientAmoTransferStatus({ client }: { client: ClientStatusEvidence }) {
  if (client.amoDelivery && client.amoDelivery.state !== 'CONFIRMED') {
    return <span className="inline-block text-xs px-2 py-1 rounded bg-warning/20 text-warning"
      title="Заявка сохранена. Повторно подавать её не нужно. Решение об уникальности не подтверждает доставку.">
      {client.amoDelivery.state === 'UNCERTAIN' ? 'Передача требует сверки' : 'Передача в amoCRM проверяется'}
    </span>;
  }
  if (client.amoSyncStatus !== 'SYNCED') return null;
  return (
    <span
      className="inline-block text-xs px-2 py-1 rounded bg-info/20 text-info"
      title="Передача заявки подтверждена. Эта отметка не означает подписание акта осмотра."
    >
      {client.amoDelivery?.kind === 'REVIEW_TASK' ? 'Задача на проверку создана в amoCRM' : 'Передан в amoCRM'}
    </span>
  );
}
