import { COOPERATION_TERMS, publishedPaymentRatesText, LOYALTY_TEXT, TERMS_PERIOD_TEXT, SILVER_SUBSIDY_NOTE } from '@st-michael/shared';

export const RUB_COMMISSION_MARKER = 'SALES_RUB_2026'; // wire compatibility; period comes from the manifest
export const RUB_TERMS_SOURCE_SHA256 = COOPERATION_TERMS.sourceSha256;
export const RUB_TERMS_SOURCE_URL = COOPERATION_TERMS.sourceUrl;
export const RUB_DISPLAY_START = new Date(COOPERATION_TERMS.publishedAt);
export const RUB_DISPLAY_END = new Date(COOPERATION_TERMS.baseRatesUntil);
export type RubleProject = 'ZORGE9' | 'SILVER_BOR';
export const RUBLE_PROJECTS: readonly RubleProject[] = ['ZORGE9', 'SILVER_BOR'];
export const RUB_FULL_RATE = COOPERATION_TERMS.fullRate;
export function isRubleProject(project: unknown): project is RubleProject {
  return project === 'ZORGE9' || project === 'SILVER_BOR';
}
export function currentRubleTerms(date = new Date()): boolean {
  return date >= RUB_DISPLAY_START && date <= RUB_DISPLAY_END;
}
export function currentRubleDisplayPolicies(date = new Date()): any[] | null {
  if (date > RUB_DISPLAY_END) return [];
  if (!currentRubleTerms(date)) return null;
  return RUBLE_PROJECTS.map(project => ({
    id: null, project, mode:'PROGRESSIVE', basis:RUB_COMMISSION_MARKER,
    source:'PUBLISHED_COOPERATION_TERMS', sourceName:'Условия сотрудничества ST MICHAEL.pdf', sourceSha256:RUB_TERMS_SOURCE_SHA256,
    sourceUrl:RUB_TERMS_SOURCE_URL,
    levels:RUB_COMMISSION_LEVELS_BY_PROJECT[project], flatRate:null,
    minRate:4 + RUB_BONUS_LEVELS[0][1],
    maxRate:RUB_FULL_RATE[project] + RUB_BONUS_LEVELS[RUB_BONUS_LEVELS.length - 1][1],
    installmentEnabled:true, installmentDiscount:.5, subsidizedMortgageEnabled:COOPERATION_TERMS.subsidizedRate[project] !== null, subsidizedMortgageRate:COOPERATION_TERMS.subsidizedRate[project], subsidizedMortgageStatus:project === 'SILVER_BOR' ? 'PENDING_CONFIRMATION' : 'CONFIRMED',
    displayNote:`${publishedPaymentRatesText(project)} ${LOYALTY_TEXT} ${TERMS_PERIOD_TEXT}`, termsVersion:COOPERATION_TERMS.version, loyaltyEndDate:COOPERATION_TERMS.loyaltyUntil,
    startDate:RUB_DISPLAY_START, endDate:RUB_DISPLAY_END,
  }));
}
const RUB_BONUS_LEVELS = COOPERATION_TERMS.bonusLevels;
export function rubleCommissionLevels(project: RubleProject) {
  return RUB_BONUS_LEVELS.map(([minSalesRub, bonusRate], index) => ({
    level: `RUB_${index}`, basis: RUB_COMMISSION_MARKER, minSalesRub, bonusRate,
    rate: Math.round((RUB_FULL_RATE[project] + bonusRate) * 100) / 100,
  }));
}
export const RUB_COMMISSION_LEVELS_BY_PROJECT: Record<RubleProject, ReturnType<typeof rubleCommissionLevels>> = {
  ZORGE9: rubleCommissionLevels('ZORGE9'),
  SILVER_BOR: rubleCommissionLevels('SILVER_BOR'),
};

export function isRublePolicy(policy: any): boolean {
  return Array.isArray(policy?.levels) && policy.levels.length > 0
    && policy.levels.every((item: any) => item.basis === RUB_COMMISSION_MARKER);
}

export function rubleBonus(volume: number): number {
  if (!Number.isFinite(volume) || volume < 0) throw new Error('Unknown sales volume');
  return [...RUB_BONUS_LEVELS].reverse().find(([minSalesRub]) => volume >= minSalesRub)![1];
}

/** New eligible contracts count throughout the separate loyalty period, including 2027. */
export function prospectiveRubleBonus(confirmedSalesRub: number, proposedAmount: number, date = new Date()) {
  if (!Number.isFinite(proposedAmount) || proposedAmount <= 0) throw new Error('Invalid proposed amount');
  rubleBonus(confirmedSalesRub); // validates known nonnegative volume
  const includesProposedDeal = date >= new Date(COOPERATION_TERMS.loyaltyFrom) && date <= new Date(COOPERATION_TERMS.loyaltyUntil);
  const bonusBasisRub = confirmedSalesRub + (includesProposedDeal ? proposedAmount : 0);
  return { bonusRate:rubleBonus(bonusBasisRub), bonusBasisRub, includesProposedDeal };
}

export function rublePaymentRate(project: string, paymentMode: string, downPaymentPercent?: number): number {
  if (!isRubleProject(project)) throw new Error('Unsupported project');
  if (paymentMode === 'FULL') return RUB_FULL_RATE[project];
  if (paymentMode === 'SUBSIDIZED_MORTGAGE') {
    const rate = COOPERATION_TERMS.subsidizedRate[project];
    if (rate === null) throw new Error(SILVER_SUBSIDY_NOTE);
    return rate;
  }
  if (paymentMode === 'INSTALLMENT') {
    if (!Number.isFinite(downPaymentPercent) || downPaymentPercent! < 0 || downPaymentPercent! > 100) {
      throw new Error('Specify down payment percentage');
    }
    // Zorge 9: ПВ от 30% включительно — 4,5%. КСБ: ПВ более 50% — 4,5%.
    if (project === 'ZORGE9') return downPaymentPercent! >= 30 ? 4.5 : 4;
    return downPaymentPercent! > 50 ? 4.5 : 4;
  }
  throw new Error('Unsupported payment mode');
}

/** Read only: include both projects, signed contracts in the 2026–2027 loyalty period, and deduplicate amo parent cards. */
export async function confirmedAgencySalesRub(prisma: any, agencyId: string | undefined, date = new Date()): Promise<number | null> {
  if (!agencyId) return null;
  const cap = new Date(Math.min(date.getTime(), new Date(COOPERATION_TERMS.loyaltyUntil).getTime()));
  const rows = await prisma.deal.findMany({
    where: {
      agencyId, project: { in: ['ZORGE9', 'SILVER_BOR'] },
      status: { in: ['SIGNED', 'PAID', 'COMMISSION_PAID'] },
      signedAt: { gte: new Date(COOPERATION_TERMS.loyaltyFrom), lte: cap },
    },
    select: { id: true, amount: true, contractType: true, amoDealId: true, amoParentDealId: true },
  });
  // An empty local import is not proof that the agency made zero sales in amoCRM.
  if (rows.length === 0) return null;
  const unique = new Map<string, number>();
  for (const row of rows) {
    const amount = Number(row.amount);
    if (!['DDU', 'PDKP', 'DKP'].includes(row.contractType) || !Number.isFinite(amount) || amount <= 0) return null;
    const key = String(row.amoParentDealId || row.amoDealId || row.id);
    if (unique.has(key) && unique.get(key) !== amount) return null;
    unique.set(key, amount);
  }
  return [...unique.values()].reduce((sum, amount) => sum + amount, 0);
}
