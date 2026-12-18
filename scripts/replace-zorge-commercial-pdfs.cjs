// Manual, never called at startup. Set DATABASE_URL and UPLOADS_DIR explicitly.
// node scripts/replace-zorge-commercial-pdfs.cjs <source-directory> [--apply]
// node scripts/replace-zorge-commercial-pdfs.cjs --rollback
// The original files stay in place. Old rows are archived, preserving their IDs.
const { PrismaClient } = require('@prisma/client');
const { createHash } = require('node:crypto');
const { createReadStream, constants } = require('node:fs');
const { copyFile, mkdir, stat } = require('node:fs/promises');
const { join, resolve } = require('node:path');

const folder = 'Презентации/Зорге 9/Коммерция';
const archive = 'archive:materials:zorge9-commercial:20261218';
const old = [
  ['Фитнес. Зорге 9.pdf', 18853557],
  ['Продажа отдельно стоящего здания (ОП).pdf', 14475610],
  ['Продажа отдельно стоящего здания (ВП).pdf', 16356438],
];
const files = [
  ['Офис 355м2. Зорге 9.pdf', 'Офис 355 м²', '15AB53AFEEC282896D1E77BD6AF1DBB73E5826A84BEFD070D8246B1BDC90EB99'],
  ['Кибер клуб_покер клуб на Зорге 9.pdf', 'Киберарена', '9126451FC59A7623C94B04D5F5DED15524A05CE950F896A0EF3257933F189C0C'],
  ['Аренда офисного помещения. Зорге 9.pdf', 'Аренда офисного помещения', '2E0492A23B018D4AE904F5481F45924F467B5B2678C5945C48402611AD00DB3D'],
  ['Фитнес. Зорге 9.pdf', 'Фитнес', 'F03CDF1C19B141B8707DF9950D10FFB22A647FF579B2C2D5FDC57F4121E1E914'],
  ['Ритейл. Зорге 9.pdf', 'Ритейл', 'E4EF49A7F95BEB1D34335EDE1DDBBD0D896365F35E0616C3496EC3D677B240A8'],
];
const replacements = files.map(([, name, hash], sortOrder) => ({
  category: 'materials', subcategory: folder, project: 'ZORGE9', type: 'PDF',
  isPublic: true, name, sortOrder, description: null,
  fileUrl: '/files/materials/zorge9-' + hash.toLowerCase() + '.pdf',
}));

async function verify(path, expected) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  if (hash.digest('hex').toUpperCase() !== expected) throw new Error('SHA-256 mismatch: ' + path);
  return (await stat(path)).size;
}

async function prepare(source, uploads, copy) {
  for (const [file, , hash] of files) await verify(join(source, file), hash);
  if (copy) await mkdir(join(uploads, 'materials'), { recursive: true });
  for (const [index, [file, , hash]] of files.entries()) {
    const row = replacements[index];
    const dest = join(uploads, row.fileUrl.slice('/files/'.length));
    if (copy) {
      // Only new content-addressed paths. Never overwrite an existing original.
      try { await copyFile(join(source, file), dest, constants.COPYFILE_EXCL); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
      row.fileSize = await verify(dest, hash);
    } else {
      row.fileSize = (await stat(join(source, file))).size;
    }
  }
}

function matchesOld(rows, active) {
  return rows.length === old.length && old.every(([name, size]) => rows.some(row =>
    row.name === name && row.fileSize === size && row.type === 'PDF' &&
    row.project === 'ZORGE9' && row.subcategory === folder && row.isPublic === active &&
    row.fileUrl.startsWith('/files/yandex/') && decodeURIComponent(row.fileUrl).endsWith('/' + name)));
}

async function inspect(db) {
  const rows = await db.document.findMany({ where: { OR: [
    { category: 'materials', subcategory: { in: [folder, 'Зорге 9/Презентации/Коммерция'] } },
    { category: archive },
    { fileUrl: { in: replacements.map(row => row.fileUrl) } },
  ] } });
  const archived = rows.filter(row => row.category === archive);
  const current = rows.filter(row => row.category !== archive);
  if (!archived.length && matchesOld(current, true)) return { applied: false, current, archived };
  if (matchesOld(archived, false) && current.length === replacements.length &&
      replacements.every(next => current.some(row => Object.keys(next).every(key => row[key] === next[key])))) {
    return { applied: true, current, archived };
  }
  throw new Error('Unexpected folder or archive contents. Review before changing any documents.');
}

async function main() {
  const [dir, flag, ...rest] = process.argv.slice(2);
  const rollback = dir === '--rollback';
  const apply = flag === '--apply';
  if (!dir || rest.length || (flag && (!apply || rollback)) || (!rollback && dir.startsWith('--'))) {
    throw new Error('Expected <source-directory> [--apply] or --rollback');
  }
  if (!process.env.DATABASE_URL || !process.env.UPLOADS_DIR) throw new Error('Set DATABASE_URL and UPLOADS_DIR');
  const db = new PrismaClient();
  try {
    await inspect(db);
    if (!rollback) await prepare(resolve(dir), resolve(process.env.UPLOADS_DIR), apply);
    await db.$transaction(async tx => {
      const { applied, current, archived } = await inspect(tx);
      if (!apply && !rollback) {
        console.log('Verified 5 source files. Dry run, current documents:', current.length);
        return;
      }
      if (applied !== rollback) {
        console.log('Already in desired state:', current.length);
        return;
      }
      const ids = rows => ({ id: { in: rows.map(row => row.id) } });
      if (rollback) {
        // Only the five exact matches from this import. Do not unlink the PDFs.
        await tx.document.deleteMany({ where: ids(current) });
        await tx.document.updateMany({ where: ids(archived), data: { category: 'materials', isPublic: true } });
      } else {
        await tx.document.updateMany({ where: ids(current), data: { category: archive, isPublic: false } });
        await tx.document.createMany({ data: replacements });
      }
      if ((await inspect(tx)).applied !== apply) throw new Error('Verification failed, cancelling transaction');
    }, { isolationLevel: 'Serializable' });
    console.log('Active documents:', (await inspect(db)).current.length);
  } finally {
    await db.$disconnect();
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
