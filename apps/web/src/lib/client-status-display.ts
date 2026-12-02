export type ClientStatusEvidence = {
  uniquenessStatus?: string | null;
  fixationStatus?: string | null;
  amoSyncStatus?: string | null;
  uniquenessExpiresAt?: string | null;
  amoDelivery?: { version?: number; kind?: string; state?: string } | null;
};

const uniquenessLabels: Record<string, { label: string; cls: string }> = {
  CONDITIONALLY_UNIQUE: { label: 'Уникален', cls: 'bg-success/20 text-success' },
  REJECTED: { label: 'Не уникален', cls: 'bg-error/20 text-error' },
  UNDER_REVIEW: { label: 'На проверке', cls: 'bg-warning/20 text-warning' },
  EXPIRED: { label: 'Истёк', cls: 'bg-text-muted/20 text-text-muted' },
};

/** Presentation only: never modifies the uniqueness verdict or fixation state. */
export function clientTransferUnconfirmed(client: ClientStatusEvidence): boolean {
  if (client.amoDelivery) return client.amoDelivery.state !== 'CONFIRMED';
  return client.fixationStatus === 'NOT_FIXED'
    && (client.amoSyncStatus === 'FAILED' || client.amoSyncStatus === 'PENDING');
}

export function clientTransferAwaitingFixation(client: ClientStatusEvidence): boolean {
  return !clientTransferUnconfirmed(client) && client.amoSyncStatus === 'SYNCED'
    && client.fixationStatus === 'NOT_FIXED'
    && client.uniquenessStatus === 'CONDITIONALLY_UNIQUE';
}

export function clientStatusDisplay(client: ClientStatusEvidence) {
  const blocked = clientTransferUnconfirmed(client);
  if (blocked && client.uniquenessStatus === 'CONDITIONALLY_UNIQUE') {
    return {
      label: client.amoSyncStatus === 'FAILED' ? 'Передача не подтверждена' : 'Передача проверяется',
      cls: 'bg-warning/20 text-warning',
      explanation: 'Заявка сохранена в кабинете, но передача в amoCRM не подтверждена. Повторно отправлять заявку не нужно — менеджер проверит её.',
      showUniquenessExpiry: false,
    };
  }
  const verdict = uniquenessLabels[client.uniquenessStatus || ''] || { label: client.uniquenessStatus || 'Статус не указан', cls: 'bg-text-muted/20 text-text-muted' };
  const expiry = client.uniquenessExpiresAt ? new Date(client.uniquenessExpiresAt) : null;
  const label = client.uniquenessStatus === 'CONDITIONALLY_UNIQUE' && expiry && Number.isFinite(expiry.getTime())
    ? `Уникален до ${expiry.toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow' })}`
    : verdict.label;
  return {
    ...verdict,
    label,
    explanation: blocked ? 'Передача заявки в amoCRM ещё не подтверждена. Повторно отправлять заявку не нужно.' : '',
    showUniquenessExpiry: !blocked,
  };
}
