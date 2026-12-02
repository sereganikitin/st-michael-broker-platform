/** Delivery receipts against real local PostgreSQL/Redis and an HTTP CRM simulator. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { Logger } from "@nestjs/common";
import { SchedulerService } from "../../src/scheduler/scheduler.service";
import { FixationDeliveryRecoveryService } from "../../src/client-fixation/fixation-delivery-recovery.service";
import { fixationDeliveryConfirmed, isNonBlockingArchive } from "../../src/client-fixation/fixation-delivery";
import { configureLocal, fakeCrm, services, seedBroker, blockedExternal } from "./harness";

Logger.overrideLogger(false);
async function main() {
  const crm = await fakeCrm();
  configureLocal(crm.origin);
  const context = services(randomUUID());
  const { db, fixation, outbox, amo } = context;
  const recovery = new FixationDeliveryRecoveryService(db as any);
  const scheduler: any = Object.create(SchedulerService.prototype);
  Object.assign(scheduler, {
    prisma: db, amo, fixationPhoneLock: context.phoneLock, clientFixation: fixation,
    logger: { log() {}, warn() {}, error() {} }, sendOpsAlert: async () => {},
  });
  const results: any[] = [];
  const test = async (name: string, run: () => Promise<void>) => {
    const start = Date.now();
    try { await run(); results.push({ name, passed: true, ms: Date.now() - start }); console.log(`PASS ${name}`); }
    catch (error: any) { results.push({ name, passed: false, error: error.message }); throw error; }
  };
  let phone = 70002000000 + Math.floor(Math.random() * 10000);
  const payload = () => ({ phone: `+${phone++}`, fullName: "Synthetic delivery client", project: "SILVER_BOR", agencyInn: "7700000000" });
  const drain = async () => {
    await db.fixationRequest.updateMany({ where: { phase: "MUTATING", state: { in: ["NEEDS_REVIEW", "DELIVERY_PENDING"] } }, data: { nextAttemptAt: new Date(0) } });
    await outbox.drain();
  };
  try {
    const database: any[] = await db.$queryRaw`SELECT current_database() AS name`;
    assert.equal(database[0].name, "fixation_local_test");
    await db.$executeRawUnsafe('TRUNCATE TABLE "brokers", "agencies", "system_settings", "fixation_requests" CASCADE');
    const author = await seedBroker(db), recipient = await seedBroker(db), oldBroker = await seedBroker(db), manager = await seedBroker(db, "MANAGER");
    await db.agency.create({ data: { inn: "7700000000", name: "Synthetic delivery agency" } });
    const submit = async (data: any) => {
      const request = await outbox.submit(author.id, { ...data, responsibleBrokerId: recipient.id }, randomUUID());
      await outbox.process(request.requestId);
      return db.client.findUniqueOrThrow({ where: { fixationRequestId: request.requestId } });
    };
    const oldClient = (data: any, extra: any = {}) => db.client.create({ data: {
      brokerId: oldBroker.id, phone: data.phone, fullName: "Synthetic previous client", project: "SILVER_BOR", ...extra,
    } });
    const meeting = (client: any) => db.meeting.create({ data: {
      brokerId: client.brokerId, clientId: client.id, type: "OFFICE_VISIT", status: "COMPLETED", date: new Date("2024-05-26T14:00:00Z"),
    } });
    const verdict = (phone: string, rule: string, id: number, pipeline = 7600542, stage = 62907118) => {
      const lead = { id, pipeline_id: pipeline, status_id: stage, responsible_user_id: 765, _embedded: { contacts: [] } };
      crm.leads.set(id, lead);
      crm.scenarios.set(phone, { verdict: { rule, triggerLeadId: id, leads: [lead], reason: "Synthetic existing CRM evidence" } });
      return lead;
    };
    const legacyLocalOnly = async (data: any) => {
      const client = await db.client.create({ data: {
        brokerId: author.id, responsibleBrokerId: recipient.id, fullName: data.fullName, phone: data.phone,
        project: "SILVER_BOR", uniquenessStatus: "UNDER_REVIEW", uniquenessReason: "Конфликт: старая локальная ветка",
      } });
      await db.auditLog.create({ data: {
        userId: author.id, entity: "Client", entityId: client.id, action: "CLIENT_FIXATION_CONFLICT", payload: { scenario: "CROSS_BROKER_CONFLICT" },
      } });
      return client;
    };

    await test("migration preserves legacy rows as unverified JSONB", async () => {
      const columns: any[] = await db.$queryRaw`SELECT data_type, is_nullable FROM information_schema.columns WHERE table_name='clients' AND column_name='amo_delivery'`;
      assert.deepEqual(columns, [{ data_type: "jsonb", is_nullable: "YES" }]);
      assert(!fixationDeliveryConfirmed({ amoSyncStatus: "SYNCED", amoLeadId: 1n, uniquenessStatus: "CONDITIONALLY_UNIQUE" }));
    });
    await test("rejected historical import with a 2024 completed visit does not block a delegated request", async () => {
      const data = payload();
      const old = await oldClient(data, { comment: "[old-cabinet:synthetic] import", uniquenessStatus: "REJECTED" });
      await meeting(old);
      const client = await submit(data);
      assert.equal(client.uniquenessStatus, "CONDITIONALLY_UNIQUE");
      assert(fixationDeliveryConfirmed(client));
      assert.equal(crm.posts.filter((p) => p.phone === data.phone).length, 1);
      assert.equal(crm.payloads.at(-1).brokerAmoContactId, Number(recipient.amoContactId));
      assert.equal((await db.client.findUniqueOrThrow({ where: { id: old.id } })).uniquenessStatus, "REJECTED");
    });
    await test("a rejected archive owned by the author also remains history", async () => {
      const data = payload();
      const old = await oldClient(data, { brokerId: author.id, comment: "[old-cabinet:synthetic-own]", uniquenessStatus: "EXPIRED" });
      await meeting(old);
      assert.equal((await submit(data)).uniquenessStatus, "CONDITIONALLY_UNIQUE");
    });
    await test("NULL comments preserve genuine completed-visit conflicts and deliver a verified review task", async () => {
      const data = payload();
      const old = await oldClient(data, { comment: null });
      await meeting(old);
      const client = await submit(data);
      assert.equal(client.uniquenessStatus, "UNDER_REVIEW");
      assert(fixationDeliveryConfirmed(client));
      assert.equal(crm.tasks.filter((t) => t.entity_id === Number(client.amoLeadId)).length, 1);
      const audit = await db.auditLog.findFirstOrThrow({ where: { entityId: client.id, action: "CLIENT_FIXATION_CONFLICT" } });
      assert.equal((audit.payload as any).existingClientId, old.id);
      assert(crm.tasks.at(-1).text.includes(recipient.fullName));
    });
    await test("an actual fixed claim stays protected even if it carries an archive marker", async () => {
      const data = payload();
      await oldClient(data, { comment: "[old-cabinet:fixed]", uniquenessStatus: "REJECTED", fixationStatus: "FIXED" });
      assert.equal((await submit(data)).uniquenessStatus, "UNDER_REVIEW");
    });
    await test("an archive with a real active deal is not excluded", async () => {
      const data = payload();
      const old = await oldClient(data, { comment: "[old-cabinet:deal]", uniquenessStatus: "EXPIRED" });
      await meeting(old);
      await db.deal.create({ data: { clientId: old.id, brokerId: old.brokerId, amount: 100, sqm: 1, commissionRate: 1, commissionAmount: 1, status: "PAID" } });
      const actual = await db.client.findUniqueOrThrow({ where: { id: old.id }, include: { deals: true } });
      assert(!isNonBlockingArchive(actual));
      assert.equal((await submit(data)).uniquenessStatus, "UNDER_REVIEW");
    });
    await test("active KC lead is reused with the selected broker and a single verified task", async () => {
      const data = payload();
      const lead = verdict(data.phone, "RULE_1", 720001);
      const before = crm.posts.length;
      const client = await submit(data);
      assert(fixationDeliveryConfirmed(client));
      assert.equal((client.amoDelivery as any).kind, "REVIEW_TASK");
      assert.equal(crm.posts.length, before);
      assert(lead._embedded.contacts.some((c: any) => c.id === Number(recipient.amoContactId)));
      assert(!lead._embedded.contacts.some((c: any) => c.id === Number(author.amoContactId)));
      const detail = await fixation.getClient(client.id, recipient.id);
      assert.equal((detail.amoDelivery as any).leadId, undefined);
    });
    await test("sales-stage rejection still reaches staff through a task without another lead or ownership change", async () => {
      const data = payload();
      const lead = verdict(data.phone, "RULE_REJECT_SALES_DEAL", 720002, 7600546, 62907342);
      const before = crm.posts.length;
      const client = await submit(data);
      assert.equal(client.uniquenessStatus, "REJECTED");
      assert(fixationDeliveryConfirmed(client));
      assert.equal(crm.posts.length, before);
      assert.equal(lead._embedded.contacts.length, 0);
      assert.equal(lead.responsible_user_id, 765);
      await scheduler.runAmoFailedRetry();
      assert.equal(crm.posts.length, before); // Real Prisma JSON filter excludes task-only intents.
    });
    await test("lost task response is reconciled by GET and racing workers never repeat POST", async () => {
      const data = payload();
      verdict(data.phone, "RULE_2", 720003, 7600542, 62907286);
      crm.loseNextTaskResponse();
      const attempts = crm.taskPostAttempts();
      const client = await submit(data);
      await Promise.all(Array.from({ length: 8 }, () => fixation.reconcileAmoDelivery(client.id)));
      assert.equal(crm.taskPostAttempts() - attempts, 1);
      assert(fixationDeliveryConfirmed(await db.client.findUniqueOrThrow({ where: { id: client.id } })));
    });
    await test("concurrent delivery workers arm and create a new review task only once", async () => {
      const data = payload();
      verdict(data.phone, "RULE_2", 720007, 7600546, 62907338);
      const client = await oldClient(data, { brokerId: author.id, responsibleBrokerId: recipient.id,
        amoDelivery: { version: 1, kind: "REVIEW_TASK", state: "PENDING", leadId: 720007 } });
      const before = crm.taskPostAttempts();
      await Promise.all(Array.from({ length: 12 }, () => fixation.reconcileAmoDelivery(client.id)));
      await fixation.reconcileAmoDelivery(client.id);
      assert.equal(crm.taskPostAttempts() - before, 1);
      assert(fixationDeliveryConfirmed(await db.client.findUniqueOrThrow({ where: { id: client.id } })));
    });
    await test("an armed task after a crash is never resent, and late CRM visibility resolves it", async () => {
      const data = payload();
      verdict(data.phone, "RULE_2", 720004, 7600546, 62907338);
      const client = await oldClient(data, { brokerId: author.id, responsibleBrokerId: recipient.id,
        amoDelivery: { version: 1, kind: "REVIEW_TASK", state: "PENDING", leadId: 720004 } });
      const key = `FIXATION_REVIEW_TASK_V1:${client.id}:720004`;
      await db.systemSetting.create({ data: { key, value: "armed" } });
      const before = crm.taskPostAttempts();
      await Promise.all(Array.from({ length: 8 }, () => fixation.reconcileAmoDelivery(client.id)));
      assert.equal(crm.taskPostAttempts(), before);
      assert.equal((await db.client.findUniqueOrThrow({ where: { id: client.id } })).amoDelivery?.["state"], "UNCERTAIN");
      crm.tasks.push({ id: 880000, entity_id: 720004, entity_type: "leads", text: `[cabinet-fixation-review:${client.id}:720004]`, responsible_user_id: 765, task_type_id: 1, complete_till: 1800000000, created_at: 1700000000, is_completed: true });
      assert(fixationDeliveryConfirmed(await fixation.reconcileAmoDelivery(client.id)));
      assert.equal(crm.taskPostAttempts(), before);
    });
    await test("definitive task rejection can retry safely after credentials recover", async () => {
      const data = payload();
      verdict(data.phone, "RULE_2", 720005, 7600546, 62907338);
      crm.rejectNextTaskPost(403);
      const client = await submit(data);
      assert(!fixationDeliveryConfirmed(client));
      assert.equal((await outbox.get(author.id, client.fixationRequestId!)).requestState, "DELIVERY_PENDING");
      await drain();
      assert.equal((await outbox.get(author.id, client.fixationRequestId!)).requestState, "COMPLETED");
      assert.equal(crm.tasks.filter((t) => t.entity_id === 720005).length, 1);
    });
    await test("manual approval cannot mask a delivery outage and both brokers see recovery", async () => {
      const data = payload();
      crm.failLeadReads(true);
      const client = await submit(data);
      assert(!fixationDeliveryConfirmed(client));
      const resolved = await fixation.resolveUniqueness(client.id, manager.id, { status: "CONDITIONALLY_UNIQUE", reason: "Synthetic manual approval while delivery is unavailable" });
      assert.match(resolved.message, /ещё проверяется/);
      assert.equal((await outbox.get(recipient.id, client.fixationRequestId!)).requestState, "DELIVERY_PENDING");
      crm.failLeadReads(false);
      await drain();
      for (const broker of [author, recipient]) assert.equal((await outbox.get(broker.id, client.fixationRequestId!)).requestState, "COMPLETED");
      assert.equal(crm.posts.filter((p) => p.phone === data.phone).length, 1);
    });
    await test("inventory is read-only and includes a legacy request even after manual approval", async () => {
      const client = await legacyLocalOnly(payload());
      await db.client.update({ where: { id: client.id }, data: { uniquenessStatus: "CONDITIONALLY_UNIQUE", uniquenessReason: "Synthetic prior manual decision" } });
      const before = { clients: await db.client.count(), requests: await db.fixationRequest.count(), posts: crm.posts.length, tasks: crm.taskPostAttempts() };
      const first = await recovery.list();
      const second = await recovery.list();
      assert(first.items.some((i) => i.clientId === client.id && i.recoveryKind === "LOCAL_ONLY"));
      assert.equal(first.items.length, second.items.length);
      assert.deepEqual({ clients: await db.client.count(), requests: await db.fixationRequest.count(), posts: crm.posts.length, tasks: crm.taskPostAttempts() }, before);
      await Promise.all([recovery.recover(client.id, manager.id, "Synthetic explicit recovery for one legacy request"), recovery.recover(client.id, manager.id, "Synthetic repeated recovery action for same request")]);
      await scheduler.runAmoFailedRetry();
      await drain();
      const current = await db.client.findUniqueOrThrow({ where: { id: client.id } });
      assert(fixationDeliveryConfirmed(current));
      assert.equal(crm.posts.filter((p) => p.phone === client.phone).length, 1);
      assert.equal(current.uniquenessStatus, "CONDITIONALLY_UNIQUE");
    });
    await test("manual approval of a proven local-only legacy request schedules delivery without changing its author or recipient", async () => {
      const data = payload();
      const client = await legacyLocalOnly(data);
      await fixation.resolveUniqueness(client.id, manager.id, { status: "CONDITIONALLY_UNIQUE", reason: "Synthetic approval of historical false conflict" });
      await scheduler.runAmoFailedRetry();
      await drain();
      const current = await db.client.findUniqueOrThrow({ where: { id: client.id } });
      assert(fixationDeliveryConfirmed(current));
      assert.equal(current.brokerId, author.id);
      assert.equal(current.responsibleBrokerId, recipient.id);
      assert.equal(current.uniquenessStatus, "CONDITIONALLY_UNIQUE");
    });
    await test("legacy recovery routes an existing active CRM deal to review instead of creating a duplicate", async () => {
      const data = payload();
      const client = await legacyLocalOnly(data);
      verdict(data.phone, "RULE_2", 720006, 7600546, 62907338);
      const before = crm.posts.length;
      await recovery.recover(client.id, manager.id, "Synthetic recovery with an existing CRM deal");
      await scheduler.runAmoFailedRetry();
      await drain();
      assert(fixationDeliveryConfirmed(await db.client.findUniqueOrThrow({ where: { id: client.id } })));
      assert.equal(crm.posts.length, before);
      assert.equal(crm.tasks.filter((t) => t.entity_id === 720006).length, 1);
    });
    await test("unknown legacy POST is held for reconciliation and cannot enter the automatic create queue", async () => {
      const client = await legacyLocalOnly(payload());
      await db.client.update({ where: { id: client.id }, data: { amoSyncStatus: "FAILED", amoSyncAttempts: 10, amoSyncError: "AMO_CREATE_RECONCILIATION_REQUIRED:AMO_NETWORK_ERROR" } });
      await assert.rejects(recovery.recover(client.id, manager.id, "Synthetic action without reliable POST evidence"));
      assert((await recovery.list()).items.some((i) => i.clientId === client.id && !i.canRecover));
      assert.equal(await db.fixationRequest.count({ where: { createdClient: { id: client.id } } }), 0);
    });
    await test("lost lead acknowledgement is recovered with real adapter GETs, never another lead POST", async () => {
      const data = payload();
      crm.scenarios.set(data.phone, { mode: "lose-post" });
      const client = await submit(data);
      assert(!client.amoLeadId);
      await scheduler.runAmoFailedRetry();
      await drain();
      assert(fixationDeliveryConfirmed(await db.client.findUniqueOrThrow({ where: { id: client.id } })));
      assert.equal(crm.posts.filter((p) => p.phone === data.phone).length, 1);
    });
    assert.equal(blockedExternal.length, 0);
  } finally {
    mkdirSync("tmp/delivery-evidence", { recursive: true });
    writeFileSync("tmp/delivery-evidence/integration-results.json", JSON.stringify({ createdAt: new Date().toISOString(), externalRequests: blockedExternal.length, results }, null, 2));
    await context.close();
    await crm.close();
    console.log(`DELIVERY_RESULTS ${results.filter((r) => r.passed).length}/${results.length}`);
  }
}
main().catch((error) => { console.error(error.stack || error); process.exitCode = 1; });
