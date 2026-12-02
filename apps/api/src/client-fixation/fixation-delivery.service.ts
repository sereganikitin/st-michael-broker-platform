import { PrismaClient } from "@st-michael/database";
import { AmoCrmAdapter, AMO_SYSTEM_USER_IDS } from "@st-michael/integrations";
import { salesMeetingConflictLeadId } from "../common/amo-uniqueness";
import { sanitizeAmoSyncError } from "../common/amo-sync-retry";
import {
  FixationDelivery,
  fixationDeliveryConfirmed,
  positiveAmoId,
  readFixationDelivery,
} from "./fixation-delivery";

/** Delivery-only recovery. This service never creates a lead or changes its owner. */
export class FixationDeliveryService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly amo: AmoCrmAdapter,
  ) {}

  async reconcile(clientId: string) {
    const client = await this.prisma.client.findUnique({
      where: { id: clientId },
      include: { broker: true, responsibleBroker: true },
    });
    if (!client || fixationDeliveryConfirmed(client)) return client;
    const intent = readFixationDelivery(client.amoDelivery);
    if (!intent) return client; // Legacy rows require an explicit, audited recovery decision.
    const leadId = intent.kind === "LEAD"
      ? positiveAmoId(client.amoLeadId)
      : positiveAmoId(intent.leadId);
    if (!leadId) return client; // Existing guarded lead recovery owns ambiguous POST /leads.

    let next: FixationDelivery;
    try {
      let lead = await this.amo.getLead(leadId);
      if (!lead || positiveAmoId(lead.id) !== leadId
        || !positiveAmoId(lead.pipeline_id) || !positiveAmoId(lead.status_id))
        throw new Error("AMO_DELIVERY_LEAD_UNAVAILABLE");
      const broker = client.responsibleBroker || client.broker;
      const contactId = positiveAmoId(broker?.amoContactId);
      const attached = () => !!contactId && (lead?._embedded?.contacts || [])
        .some((contact: any) => positiveAmoId(contact.id) === contactId);
      if (intent.attachBroker && !attached()) {
        // Only the existing KC parallel-fixation flow may attach a contact.
        // A review on a sales deal must preserve the deal's contacts and owner.
        if (Number(lead.pipeline_id) !== 7600542 || !contactId)
          throw new Error("AMO_DELIVERY_BROKER_LINK_REQUIRED");
        await this.amo.linkContactToLead(leadId, contactId);
        lead = await this.amo.getLead(leadId);
      }
      if ((intent.kind === "LEAD" || intent.attachBroker) && !attached())
        throw new Error("AMO_DELIVERY_BROKER_LINK_UNCONFIRMED");
      const taskId = intent.kind === "REVIEW_TASK" || intent.reviewRequired
        ? await this.ensureReviewTask(client, leadId, lead)
        : undefined;
      next = {
        ...intent, state: "CONFIRMED", leadId,
        ...(taskId ? { taskId } : {}),
        confirmedAt: new Date().toISOString(),
      };
      delete next.errorCode;
    } catch (error: any) {
      const raw = String(error?.message || "");
      const code = /^(?:AMO_DELIVERY|REVIEW_TASK)_[A-Z_]+$/.test(raw)
        ? raw : "AMO_DELIVERY_UNCONFIRMED";
      next = {
        ...intent,
        state: code === "REVIEW_TASK_RECONCILIATION_REQUIRED" ? "UNCERTAIN" : "PENDING",
        errorCode: code,
      };
    }
    await this.prisma.client.updateMany({
      where: { id: client.id, amoLeadId: client.amoLeadId, responsibleBrokerId: client.responsibleBrokerId, amoDelivery: { equals: intent } },
      data: {
        amoDelivery: next,
        ...(next.state === "CONFIRMED" ? { amoSyncStatus: "SYNCED", amoSyncError: null } : {}),
      },
    });
    return this.prisma.client.findUnique({ where: { id: client.id } });
  }

  private async ensureReviewTask(client: any, leadId: number, lead: any): Promise<number> {
    const previousLeadId = readFixationDelivery(client.amoDelivery)?.previousLeadId
      || salesMeetingConflictLeadId(client.uniquenessReason);
    // Share the exception marker/gate with webhook recovery: both workers see
    // the same receipt, including tasks that have already been completed.
    const marker = previousLeadId
      ? `[cabinet-review:${client.id}:${leadId}:${previousLeadId}]`
      : `[cabinet-fixation-review:${client.id}:${leadId}]`;
    const key = previousLeadId
      ? `AMO_REVIEW_TASK_V1:${client.id}:${leadId}`
      : `FIXATION_REVIEW_TASK_V1:${client.id}:${leadId}`;
    const list = async () => (await this.amo.getTasksForEntities("leads", [leadId], {
      limit: 250, maxPages: 20, requireComplete: true,
    })).get(leadId) || [];
    const human = (id: unknown) => {
      const value = positiveAmoId(id);
      return value && !AMO_SYSTEM_USER_IDS.includes(value) ? value : null;
    };
    const find = (tasks: any[]) => tasks.find((task) =>
      task.text?.includes(marker) && positiveAmoId(task.id) && Number(task.entity_id) === leadId,
    );
    const tasks = await list();
    let task = find(tasks);
    if (!task) {
      const receipt = await this.prisma.systemSetting.findUnique({ where: { key } });
      if (receipt && receipt.value !== "retryable") throw new Error("REVIEW_TASK_RECONCILIATION_REQUIRED");
      const assignment = tasks.filter((t) => !t.is_completed && human(t.responsible_user_id))
        .sort((a, b) => b.created_at - a.created_at || b.id - a.id)[0];
      const responsible = human(lead?.responsible_user_id) || human(assignment?.responsible_user_id)
        || human(process.env.AMO_DEFAULT_RESPONSIBLE_USER_ID);
      if (!responsible) throw new Error("REVIEW_TASK_RESPONSIBLE_MISSING");
      const broker = client.responsibleBroker || client.broker;
      const agency = client.fixationAgencyId
        ? await this.prisma.agency.findUnique({ where: { id: client.fixationAgencyId }, select: { name: true } }) : null;
      const lines = [
        `Проверить заявку из кабинета: ${client.id}.`,
        `Клиент: ${client.fullName} (${client.phone}). Проект: ${client.project}.`,
        ...(client.email ? [`Email: ${client.email}.`] : []),
        ...[["Тип", client.propertyType], ["Комнат", client.roomsCount], ["Метраж", client.sqm],
          ["Бюджет", client.amount], ["Регион", client.clientRegion], ["Срок покупки", client.purchaseTiming],
          ["Готовность", client.readinessLevel]].filter(([, value]) => value != null && value !== "")
          .map(([label, value]) => `${label}: ${value}.`),
        `Брокер: ${broker.fullName} (${broker.phone}).`,
        ...(client.brokerId !== broker.id
          ? [`Заявку подал: ${client.broker.fullName} (${client.broker.phone}).`] : []),
        ...(agency ? [`Агентство: ${agency.name}.`] : []),
        `Результат проверки: ${client.uniquenessStatus}. ${client.uniquenessReason || ""}`,
        ...(client.comment ? [`Комментарий: ${client.comment}`] : []),
        ...(previousLeadId ? [`Предыдущая сделка: https://stmichael.amocrm.ru/leads/detail/${previousLeadId}.`] : []),
        marker,
      ];
      // Persist the gate BEFORE POST. A timeout, a killed worker or a lost DB
      // acknowledgement is resolved by GET, never by repeating the task POST.
      try {
        if (receipt?.value === "retryable") {
          const claimed = await this.prisma.systemSetting.updateMany({ where: { key, value: "retryable" }, data: { value: "armed" } });
          if (claimed.count !== 1) throw new Error("REVIEW_TASK_RECONCILIATION_REQUIRED");
        } else {
          await this.prisma.systemSetting.create({ data: { key, value: "armed" } });
        }
      } catch (error: any) {
        if (error?.code === "P2002") throw new Error("REVIEW_TASK_RECONCILIATION_REQUIRED");
        throw error;
      }
      try {
        await this.amo.createTask({
          text: lines.join("\n"), entityType: "leads", entityId: leadId,
          responsibleUserId: responsible, taskTypeId: 1,
          completeTillSec: Math.floor(Date.now() / 1000) + 30 * 60,
        }, { retryTransient: false });
      } catch (error) {
        // The server may have accepted the task even if its response was lost.
        if (["AMO_AUTH_401", "AMO_FORBIDDEN_403", "AMO_RATE_LIMIT_429", "AMO_CONFIGURATION_ERROR"].includes(sanitizeAmoSyncError(error))) {
          await this.prisma.systemSetting.updateMany({ where: { key, value: "armed" }, data: { value: "retryable" } });
          throw new Error("REVIEW_TASK_TEMPORARY_UNAVAILABLE");
        }
      }
      task = find(await list());
      if (!task) throw new Error("REVIEW_TASK_RECONCILIATION_REQUIRED");
    }
    if (!human(task.responsible_user_id)) throw new Error("REVIEW_TASK_RESPONSIBLE_MISSING");
    await this.prisma.systemSetting.upsert({
      where: { key }, create: { key, value: "confirmed" }, update: { value: "confirmed" },
    });
    return Number(task.id);
  }
}
