import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import conditions from "./installment-conditions.json";
import {
  quoteLot,
  defaultTerms,
  changeTerms,
  availableTerms,
} from "./installment-quote";

const b37 = {
  id: "b37",
  number: "058",
  project: "SILVER_BOR",
  price: 35900000,
  discountPrice: 28720000,
  sqm: 36.03,
  rooms: "1",
};
const zorge = {
  id: "zorge",
  number: "327/3",
  project: "ZORGE9",
  price: 15482250,
  discountPrice: 12385800,
  sqm: 14,
  rooms: "Студия",
};
test("catalog config and engine are identical to reviewed calculator, with no editor credentials", () => {
  const html = fs.readFileSync(
    new URL(
      "../../../../seed-data/documents/calculator-rassrochki-2026-09.html",
      import.meta.url,
    ),
    "utf8",
  ).replace(/\r\n/g, "\n");
  const script = (id: string) =>
    html.match(
      new RegExp('<script[^>]*id="' + id + '"[^>]*>([\\s\\S]*?)</script>'),
    )![1];
  const expected = JSON.parse(script("conditions"));
  delete expected.admin;
  assert.deepEqual(conditions, expected);
  const actual = fs
    .readFileSync(new URL("./installment-engine.js", import.meta.url), "utf8")
    .replace(/\r\n/g, "\n")
    .replace(/^\/\/ Generated[^\n]*\n/, "")
    .replace(/\nexport \{[^}]+\};\n$/, "");
  assert.equal(
    actual,
    script("engine").replace(/if\(typeof module !== "undefined"\)[^\n]*/, ""),
  );
});
test("chosen B37 terms drive total, DVOu, exact schedule and cash comparison independently", () => {
  const terms = { ...defaultTerms(), enabled: true, program: "quarterly" };
  const q = quoteLot(b37, terms).quote!;
  assert.equal(q.total, 29653400);
  assert.equal(q.cash, 28720000);
  assert.equal(q.dvou, 296534);
  assert.equal(q.pv, 8807059.8);
  assert.equal(q.payments.at(-1)?.label, "Месяц 7");
  assert.equal(
    q.payments.reduce((s, r) => s + Math.round(r.pay * 100), 0) +
      Math.round(q.dvou * 100),
    Math.round(q.total * 100),
  );
  assert.equal(q.perSqm, q.total / 36.03);
  const other = quoteLot(b37, { ...terms, dvouPct: 0.02 }).quote!;
  assert.equal(other.total, q.total);
  assert.notEqual(other.pv, q.pv);
  assert.notEqual(
    quoteLot(b37, { ...terms, variant: "reduced" }).quote!.total,
    q.total,
  );
  assert.equal(quoteLot(b37, defaultTerms()).quote!.total, 28720000);
});
test("ordinary Zorge lots cannot acquire one-room 18-month terms", () => {
  assert.equal(
    quoteLot(zorge, { ...defaultTerms(), enabled: true, term: 18 }).quote,
    null,
  );
  assert.ok(
    quoteLot(
      { ...zorge, rooms: "1", sqm: 34 },
      { ...defaultTerms(), enabled: true, term: 18 },
    ).quote,
  );
  assert.equal(
    quoteLot(
      { ...zorge, rooms: "1", sqm: 33.99 },
      { ...defaultTerms(), enabled: true, term: 18 },
    ).quote,
    null,
  );
});
test("program switching constrains fixed PV and term; promo dates and cash reset are explicit", () => {
  const t = changeTerms(
    "ZORGE9",
    { ...defaultTerms(), enabled: true },
    { program: "promoEq" },
  );
  assert.equal(t.pv, 0.05);
  assert.equal(t.term, 12);
  const q = quoteLot(zorge, t).quote!;
  assert.match(q.payments[1].label, /25.12.2026/);
  assert.match(q.payments[2].label, /январь 2027/);
  assert.equal(quoteLot(zorge, { ...t, pv: 0.3 }).quote, null);
  assert.equal(changeTerms("ZORGE9", t, { program: "monthly" }).pv, 0.3);
  assert.deepEqual(availableTerms("SILVER_BOR", "tenten"), [7]);
});
test("invalid inputs never yield a stale installment price or double-discount cash price", () => {
  for (const price of [0, -1, NaN, Infinity])
    assert.equal(quoteLot({ ...b37, price }, defaultTerms()).quote, null);
  assert.equal(
    quoteLot(
      { ...b37, propertyType: "Машино-место" },
      { ...defaultTerms(), enabled: true },
    ).quote,
    null,
  );
  const q = quoteLot(zorge, {
    ...defaultTerms(),
    enabled: true,
    term: 12,
  }).quote!;
  const newQ = quoteLot({ ...zorge, price: 16000000 }, { ...q.terms }).quote!;
  assert.notEqual(q.total, newQ.total);
  assert.equal(q.cash, newQ.cash);
});
