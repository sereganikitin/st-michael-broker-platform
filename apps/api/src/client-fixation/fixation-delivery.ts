import { notHistoricalClientWhere, isHistoricalClient } from "../common/historical-client";

export type FixationDelivery = {
  version: 1;
  kind: "LEAD" | "REVIEW_TASK";
  state: "PENDING" | "CONFIRMED" | "UNCERTAIN";
  leadId?: number;
  taskId?: number;
  reviewRequired?: boolean;
  attachBroker?: boolean;
  confirmedAt?: string;
  errorCode?: string;
  previousLeadId?: number;
};

export const ACTIVE_CLAIM_DEAL_STATUSES = ["PENDING", "SIGNED", "PAID", "COMMISSION_PAID"];

/** A rejected archive is history; an actual fixation/deal still needs review. */
export const blockingFixationClientWhere = {
  OR: [
    notHistoricalClientWhere,
    { uniquenessStatus: { notIn: ["REJECTED", "EXPIRED"] } },
    { fixationStatus: "FIXED" },
    { deals: { some: { status: { in: ACTIVE_CLAIM_DEAL_STATUSES } } } },
  ],
};

export function isNonBlockingArchive(client: any): boolean {
  return isHistoricalClient(client)
    && ["REJECTED", "EXPIRED"].includes(client.uniquenessStatus)
    && client.fixationStatus !== "FIXED"
    && !(client.deals || []).some((deal: any) => ACTIVE_CLAIM_DEAL_STATUSES.includes(deal.status));
}

export function positiveAmoId(value: unknown): number | null {
  if (!["number", "string", "bigint"].includes(typeof value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function readFixationDelivery(value: any): FixationDelivery | null {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || value.version !== 1 || !["LEAD", "REVIEW_TASK"].includes(value.kind)
    || !["PENDING", "CONFIRMED", "UNCERTAIN"].includes(value.state)) return null;
  if (value.leadId !== undefined && !positiveAmoId(value.leadId)) return null;
  if (value.taskId !== undefined && !positiveAmoId(value.taskId)) return null;
  if (value.previousLeadId !== undefined && !positiveAmoId(value.previousLeadId)) return null;
  if (value.reviewRequired !== undefined && typeof value.reviewRequired !== "boolean") return null;
  if (value.attachBroker !== undefined && typeof value.attachBroker !== "boolean") return null;
  return value as FixationDelivery;
}

/** Do not expose foreign-lead references, task text or internal failure details. */
export function publicFixationDelivery(client: any) {
  const receipt = readFixationDelivery(client.amoDelivery);
  if (receipt) return {
    version: 1, kind: receipt.kind,
    state: receipt.state === "CONFIRMED" && !fixationDeliveryConfirmed(client) ? "UNCERTAIN" : receipt.state,
    ...(receipt.confirmedAt ? { confirmedAt: receipt.confirmedAt } : {}),
  };
  if (client.fixationRequestId)
    return { version: 1, kind: "LEAD", state: "PENDING" };
  return null;
}

export function fixationDeliveryConfirmed(client: any): boolean {
  const receipt = readFixationDelivery(client?.amoDelivery);
  if (!receipt || receipt.state !== "CONFIRMED" || !positiveAmoId(receipt.leadId)
    || !receipt.confirmedAt || !Number.isFinite(Date.parse(receipt.confirmedAt))) return false;
  if ((receipt.kind === "REVIEW_TASK" || receipt.reviewRequired) && !positiveAmoId(receipt.taskId)) return false;
  return receipt.kind !== "LEAD" || positiveAmoId(client.amoLeadId) === receipt.leadId;
}
