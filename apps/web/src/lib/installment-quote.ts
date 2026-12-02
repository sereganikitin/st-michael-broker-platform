import conditions from "./installment-conditions.json";
import {
  setConfig,
  calcFlat,
  serborDiscounts,
  lookupRow,
} from "./installment-engine";

setConfig(conditions);
export const INSTALLMENT_VERSION = "2026-12-02";
export type Terms = {
  enabled: boolean;
  program: string;
  term: number;
  pv: number;
  variant: "standard" | "reduced";
  dvouPct: number;
};
export type QuoteLot = {
  id: string;
  number: string;
  project: string;
  price: string | number;
  discountPrice?: string | number | null;
  sqm: string | number;
  rooms: string;
  propertyType?: string | null;
};
export type Payment = {
  label: string;
  pay: number;
  paid: number;
  rest: number;
};
export type Quote = {
  lotId: string;
  version: string;
  base: number;
  cash: number;
  total: number;
  perSqm: number;
  installment: boolean;
  terms: Terms;
  programLabel: string;
  discount: number;
  dvou: number;
  principal: number;
  pv: number;
  regular: number;
  last: number;
  payments: Payment[];
};
export const defaultTerms = (): Terms => ({
  enabled: false,
  program: "monthly",
  term: 7,
  pv: 0.3,
  variant: "standard",
  dvouPct: 0.01,
});
export const projectTitle = (project: string) =>
  ({ ZORGE9: "ЗОРГЕ 9", SILVER_BOR: "КВАРТАЛ СЕРЕБРЯНЫЙ БОР" })[project] ||
  project;
export const money = (n: number) =>
  n.toLocaleString("ru-RU", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }) + " ₽";
export function projectConfig(project: string): any {
  return project === "SILVER_BOR"
    ? conditions.serbor
    : project === "ZORGE9"
      ? conditions.zorge
      : null;
}
export function availableTerms(project: string, program: string): number[] {
  const c = projectConfig(project);
  if (!c?.programs[program]) return [];
  if (c.programs[program].fixedTerm) return [c.programs[program].fixedTerm];
  return Object.keys(
    project === "SILVER_BOR" ? c.standard[program] : c.lots.oneRoom[program],
  )
    .map(Number)
    .sort((a, b) => a - b);
}
export function changeTerms(
  project: string,
  current: Terms,
  patch: Partial<Terms>,
): Terms {
  const c = projectConfig(project),
    next = { ...current, ...patch };
  if (!c) return next;
  if (!c.programs[next.program]) next.program = "monthly";
  const p = c.programs[next.program],
    terms = availableTerms(project, next.program);
  if (!terms.includes(next.term)) next.term = terms[0];
  if (p.fixedPv) next.pv = p.fixedPv;
  else if (!c.pv.includes(next.pv)) next.pv = 0.3;
  return next;
}
function paymentLabel(n: string | number, t: Terms): string {
  if (n === "ПВ") return "Первоначальный взнос";
  if (n === "15%") return `Доплата 15% до ${conditions.zorge.promo.secondDate}`;
  if (typeof n !== "number") return String(n);
  if (t.program.startsWith("promo")) {
    const [month, year] = conditions.zorge.promo.firstMonth
      .split(".")
      .map(Number);
    return new Date(Date.UTC(year, month - 1 + n - 1, 1)).toLocaleDateString(
      "ru-RU",
      { month: "long", year: "numeric", timeZone: "UTC" },
    );
  }
  const month =
    t.program === "quarterly"
      ? Math.min(n * 3, t.term)
      : t.program === "tenten"
        ? n === 3
          ? t.term
          : n * 3
        : n;
  return `Месяц ${month}`;
}
export function quoteLot(
  lot: QuoteLot,
  terms: Terms,
): { quote: Quote | null; error: string | null } {
  const base = Number(lot.price),
    sqm = Number(lot.sqm),
    cash = Number(lot.discountPrice) > 0 ? Number(lot.discountPrice) : base;
  if (
    !(
      Number.isFinite(base) &&
      base > 0 &&
      Number.isFinite(cash) &&
      cash > 0 &&
      Number.isFinite(sqm) &&
      sqm > 0
    )
  )
    return { quote: null, error: "Стоимость лота уточняется" };
  const common = {
    lotId: lot.id,
    version: INSTALLMENT_VERSION,
    base,
    cash,
    terms: { ...terms },
  };
  if (!terms.enabled)
    return {
      error: null,
      quote: {
        ...common,
        total: cash,
        perSqm: cash / sqm,
        installment: false,
        programLabel: "Полная оплата",
        discount: 1 - cash / base,
        dvou: 0,
        principal: cash,
        pv: cash,
        regular: 0,
        last: 0,
        payments: [],
      },
    };
  const cfg = projectConfig(lot.project),
    p = cfg?.programs[terms.program];
  if (
    !p ||
    !availableTerms(lot.project, terms.program).includes(terms.term) ||
    !(p.fixedPv ? terms.pv === p.fixedPv : cfg.pv.includes(terms.pv)) ||
    ![0.01, 0.02].includes(terms.dvouPct)
  )
    return { quote: null, error: "Для этих условий рассрочка недоступна" };
  if (/машино|паркинг|кладов|коммер|офис/i.test(lot.propertyType || ""))
    return {
      quote: null,
      error: "Для этого типа недвижимости используйте отдельный калькулятор",
    };
  let discount: number | null;
  if (lot.project === "SILVER_BOR") {
    const d = serborDiscounts(terms.program, terms.term, terms.pv);
    discount = terms.variant === "reduced" ? d.red : d.std;
  } else {
    // Classification comes from the lot, never from a user-controlled eligibility toggle.
    const oneRoom =
      /^(1|1-комн\.?|1-комнатная|1-комнатные|1к|2е)$/i.test(
        String(lot.rooms).trim(),
      ) && sqm >= 34;
    const kind = oneRoom ? cfg.lots.oneRoom : cfg.lots.regular;
    discount = p.promo
      ? p.promo === "fix"
        ? cfg.promo.discountFix
        : cfg.promo.discountEq
      : lookupRow(kind[terms.program], terms.term, cfg.pv, terms.pv);
  }
  if (discount === null || discount === undefined || !Number.isFinite(discount))
    return {
      quote: null,
      error: "Для этого лота сочетание срока и взноса недоступно",
    };
  const result = calcFlat({
    price: base,
    discount,
    pv: terms.pv,
    term: terms.term,
    program: terms.program,
    ...(lot.project === "SILVER_BOR"
      ? { dvouPct: terms.dvouPct }
      : { dvou: cfg.dvou }),
  });
  if (
    !(result.S > 0) ||
    result.schedule.some((r: any) => !Number.isFinite(r.pay) || r.pay < 0)
  )
    return {
      quote: null,
      error: "Не удалось рассчитать график для этого лота",
    };
  return {
    error: null,
    quote: {
      ...common,
      total: result.total,
      perSqm: result.total / sqm,
      installment: true,
      programLabel:
        p.label +
        (lot.project === "SILVER_BOR"
          ? ` · ${terms.variant === "standard" ? "Стандарт" : "Условия 15%"}`
          : ""),
      discount,
      dvou: result.dvou,
      principal: result.S,
      pv: result.PV,
      regular: result.regular,
      last: result.last,
      payments: result.schedule.map((r: any) => ({
        label: paymentLabel(r.n, terms),
        pay: r.pay,
        paid: r.paid,
        rest: r.rest,
      })),
    },
  };
}
