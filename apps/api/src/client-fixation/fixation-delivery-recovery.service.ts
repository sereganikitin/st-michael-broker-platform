import { BadRequestException, NotFoundException } from "@nestjs/common";
import { Prisma, PrismaClient } from "@st-michael/database";
import { notHistoricalClientWhere } from "../common/historical-client";
import { AMO_UNIQUENESS_RECHECK_MARKER } from "../common/amo-sync-retry";
import { clientFixationFingerprint, clientFixationSemanticFingerprint } from "./client-fixation-safety.service";
import { fixationDeliveryConfirmed, positiveAmoId, publicFixationDelivery, readFixationDelivery } from "./fixation-delivery";

/** Read-only inventory; recovery is a separate action for one explicit client. */
export class FixationDeliveryRecoveryService {
  constructor(private readonly prisma: PrismaClient) {}

  async list(cursor?: string) {
    const clients = await this.prisma.client.findMany({
      where: {
        AND: [notHistoricalClientWhere, { OR: [
          { amoDelivery: { equals: Prisma.AnyNull } },
          { amoDelivery: { path: ["state"], not: "CONFIRMED" } },
        ] }],
        OR: [{ fixationRequestId: { not: null } }, { amoLeadId: null }, { amoDelivery: { not: Prisma.AnyNull } }],
      },
      include: {
        broker: { select: { id: true, fullName: true } },
        responsibleBroker: { select: { id: true, fullName: true } },
      },
      orderBy: { id: "asc" }, take: 101,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    const page = clients.slice(0, 100);
    const audits = page.length ? await this.prisma.auditLog.findMany({
      where: { entity: "Client", entityId: { in: page.map((c) => c.id) }, action: { in: ["CLIENT_FIXATION_CONFLICT", "CLIENT_FIXATION", "AMO_SYNC_FAILED"] } },
      select: { entityId: true, action: true, payload: true },
    }) : [];
    return {
      items: page.map((client) => ({
        clientId: client.id, requestId: client.fixationRequestId,
        fullName: client.fullName, submittedBy: client.broker,
        responsibleBroker: client.responsibleBroker || client.broker,
        uniquenessStatus: client.uniquenessStatus, delivery: publicFixationDelivery(client),
        delayedMinutes: Math.max(0, Math.floor((Date.now() - client.createdAt.getTime()) / 60_000)),
        ...this.plan(client, audits.filter((a) => a.entityId === client.id)),
      })),
      nextCursor: clients.length > 100 ? page[page.length - 1].id : null,
    };
  }

  private plan(client: any, audits: any[]) {
    if (fixationDeliveryConfirmed(client)) return { canRecover: false, recoveryKind: "CONFIRMED", reason: "Передача уже подтверждена." };
    if (positiveAmoId(client.amoLeadId) || readFixationDelivery(client.amoDelivery))
      return { canRecover: true, recoveryKind: "RECONCILE", reason: "Продолжить проверку сохранённой передачи; повтор создания при неизвестном результате запрещён." };
    const localOnly = audits.some((a) => a.action === "CLIENT_FIXATION_CONFLICT" && a.payload?.scenario === "CROSS_BROKER_CONFLICT")
      && !audits.some((a) => ["AMO_SYNC_FAILED", "CLIENT_FIXATION"].includes(a.action))
      && !client.amoSyncError && client.amoSyncAttempts === 0;
    return localOnly
      ? { canRecover: true, recoveryKind: "LOCAL_ONLY", reason: "Журнал подтверждает старую локальную ветку конфликта. Передача начнётся с новой полной проверки amoCRM." }
      : { canRecover: false, recoveryKind: "MANUAL_RECONCILIATION", reason: "Недостаточно доказательств, что сделка не создавалась. Нужна сверка с amoCRM; автоматическое создание запрещено." };
  }

  async recover(clientId: string, actorId: string, reason: string) {
    if (typeof reason !== "string" || reason.trim().length < 10 || reason.length > 1000)
      throw new BadRequestException("Укажите причину восстановления, от 10 до 1000 символов.");
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`fixation-recovery:${clientId}`}, 0))`;
      const client = await tx.client.findFirst({ where: { id: clientId, AND: [notHistoricalClientWhere] } });
      if (!client) throw new NotFoundException("Заявка нового кабинета не найдена");
      if (fixationDeliveryConfirmed(client)) return { message: "Передача уже подтверждена." };
      const audits = await tx.auditLog.findMany({
        where: { entity: "Client", entityId: clientId, action: { in: ["CLIENT_FIXATION_CONFLICT", "CLIENT_FIXATION", "AMO_SYNC_FAILED"] } },
      });
      const plan = this.plan(client, audits);
      if (!plan.canRecover) throw new BadRequestException(plan.reason);
      const recipient = await tx.broker.findUnique({ where: { id: client.responsibleBrokerId || client.brokerId } });
      if (!recipient || recipient.status !== "ACTIVE")
        throw new BadRequestException("Ответственный брокер недоступен. Сначала проверьте назначение.");
      let requestId = client.fixationRequestId;
      if (requestId) {
        const request = await tx.fixationRequest.findUniqueOrThrow({ where: { id: requestId } });
        if (request.state === "PROCESSING") throw new BadRequestException("Заявка ещё обрабатывается.");
        if (request.actorId !== client.brokerId || request.responsibleBrokerId !== recipient.id)
          throw new BadRequestException("Назначение не совпадает с сохранённой заявкой. Нужна ручная сверка.");
      } else {
        const payload = {
          phone: client.phone, fullName: client.fullName, project: client.project,
          responsibleBrokerId: recipient.id,
        };
        const request = await tx.fixationRequest.create({ data: {
          actorId: client.brokerId, responsibleBrokerId: recipient.id,
          fixationAgencyId: client.fixationAgencyId, payload,
          fingerprint: clientFixationFingerprint(payload), phoneKey: clientFixationSemanticFingerprint(payload),
          state: "DELIVERY_PENDING", phase: "MUTATING",
        } });
        requestId = request.id;
      }
      let intent = readFixationDelivery(client.amoDelivery);
      if (!intent) {
        const leadId = positiveAmoId(client.amoLeadId);
        const alarm = audits.some((a: any) => a.payload?.scenario === "AMO_UNIQUENESS_ALARM" || a.payload?.scenario === "SALES_DEAL_REJECT");
        intent = {
          version: 1, kind: alarm && leadId ? "REVIEW_TASK" : "LEAD", state: "PENDING",
          ...(leadId ? { leadId } : {}), reviewRequired: client.uniquenessStatus === "UNDER_REVIEW" || plan.recoveryKind === "LOCAL_ONLY",
        };
      }
      await tx.client.update({ where: { id: clientId }, data: {
        fixationRequestId: requestId, amoDelivery: intent,
        ...(plan.recoveryKind === "LOCAL_ONLY" ? {
          amoSyncStatus: "PENDING", amoSyncError: `${AMO_UNIQUENESS_RECHECK_MARKER}LOCAL_CONFLICT_RECOVERY`,
          amoSyncAttempts: 0, amoSyncLastAttemptAt: null,
        } : {}),
      } });
      await tx.fixationRequest.update({ where: { id: requestId }, data: {
        state: "DELIVERY_PENDING", phase: "MUTATING", nextAttemptAt: new Date(), errorCode: "AMO_DELIVERY_UNCONFIRMED",
      } });
      await tx.auditLog.create({ data: {
        userId: actorId, action: "FIXATION_DELIVERY_RECOVERY_REQUESTED", entity: "Client", entityId: clientId,
        payload: { reason: reason.trim(), requestId, recoveryKind: plan.recoveryKind, responsibleBrokerId: recipient.id },
      } });
      return { message: "Восстановление назначено для этой заявки. Повторная подача и автоматическое одобрение уникальности не выполняются.", requestId };
    });
  }
}
