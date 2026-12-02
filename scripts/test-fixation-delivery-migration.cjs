// Populated upgrade rehearsal; only the named disposable loopback database is used.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { PrismaClient } = require("@prisma/client");
const database = `fixation_delivery_upgrade_${Date.now()}`;
assert(/^fixation_delivery_upgrade_\d+$/.test(database));
const base = "postgresql://fixation_test:local-test-only@127.0.0.1:55441/";
const admin = new PrismaClient({ datasources: { db: { url: base + "fixation_local_test" } } });
const db = new PrismaClient({ datasources: { db: { url: base + database } } });
const migration = "20261120000100_fixation_delivery_receipts";
const root = path.resolve("packages/database/prisma");
const work = path.resolve("tmp/delivery-evidence", database);
const migrate = () => execFileSync(process.execPath, [
  path.resolve("node_modules/prisma/build/index.js"), "migrate", "deploy", "--schema", path.join(work, "schema.prisma"),
], {
  env: { ...process.env, DATABASE_URL: base + database }, windowsHide: true,
  timeout: 60_000, encoding: "utf8", stdio: "pipe",
});
async function main() {
  await admin.$executeRawUnsafe(`CREATE DATABASE "${database}" OWNER fixation_test`);
  fs.mkdirSync(path.join(work, "migrations"), { recursive: true });
  fs.copyFileSync(path.join(root, "schema.prisma"), path.join(work, "schema.prisma"));
  for (const entry of fs.readdirSync(path.join(root, "migrations"), { withFileTypes: true })) {
    if (entry.name === migration || (!entry.isDirectory() && entry.name !== "migration_lock.toml")) continue;
    fs.cpSync(path.join(root, "migrations", entry.name), path.join(work, "migrations", entry.name), { recursive: true });
  }
  migrate();
  const broker = await db.broker.create({ data: { phone: "+70000000031", fullName: "Synthetic upgrade broker", status: "ACTIVE" }, select: { id: true } });
  const request = await db.fixationRequest.create({ data: {
    actorId: broker.id, responsibleBrokerId: broker.id, fingerprint: "upgrade", phoneKey: "upgrade", payload: {},
    state: "DELIVERY_PENDING", phase: "MUTATING", attempts: 3,
  } });
  const client = await db.client.create({ data: {
    brokerId: broker.id, responsibleBrokerId: broker.id, fixationRequestId: request.id,
    phone: "+70000000032", fullName: "Synthetic approved request", uniquenessStatus: "CONDITIONALLY_UNIQUE",
    uniquenessReason: "Synthetic prior manual decision", amoSyncStatus: "SYNCED",
  }, select: { id: true } });
  const before = await db.$queryRaw`SELECT to_jsonb(c) AS data FROM clients c WHERE id=${client.id}`;
  const queueBefore = await db.fixationRequest.findUniqueOrThrow({ where: { id: request.id } });
  fs.cpSync(path.join(root, "migrations", migration), path.join(work, "migrations", migration), { recursive: true });
  migrate();
  const after = await db.$queryRaw`SELECT to_jsonb(c) - 'amo_delivery' AS data FROM clients c WHERE id=${client.id}`;
  assert.deepEqual(after, before);
  assert.deepEqual(await db.fixationRequest.findUniqueOrThrow({ where: { id: request.id } }), queueBefore);
  assert.equal((await db.client.findUniqueOrThrow({ where: { id: client.id } })).amoDelivery, null);
  const legacyWriter = await db.client.create({ data: { brokerId: broker.id, phone: "+70000000033", fullName: "Synthetic old application writer" } });
  assert.equal(legacyWriter.amoDelivery, null);
  const intent = { version: 1, kind: "LEAD", state: "PENDING" };
  await db.client.update({ where: { id: client.id }, data: { amoDelivery: intent } });
  assert(migrate().includes("No pending migrations"));
  assert.deepEqual((await db.client.findUniqueOrThrow({ where: { id: client.id } })).amoDelivery, intent);
  const report = { database, passed: 5, checks: [
    "existing client fields unchanged", "outbox assignments, phase and attempts unchanged",
    "legacy SYNCED and approval do not backfill delivery success", "old writers remain compatible", "repeat migration preserves new receipts",
  ] };
  fs.writeFileSync("tmp/delivery-evidence/migration-results.json", JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; })
  .finally(async () => { await db.$disconnect(); await admin.$disconnect(); });
