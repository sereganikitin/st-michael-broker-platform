import { COOPERATION_TERMS, publishedCommissionCards, publishedPaymentRatesText, PAYOUT_TEXT, LOYALTY_TEXT, TERMS_PERIOD_TEXT } from '@st-michael/shared';

/** Preserve editorial layout, but never let a stale CMS block override reviewed financial terms. */
export function publishedCooperationContent(key: string, value: any, now = new Date()): any {
  if (!value || now < new Date(COOPERATION_TERMS.publishedAt)) return value;
  const active = now <= new Date(COOPERATION_TERMS.baseRatesUntil);
  if (key === 'commission') {
    const cards = (project: 'ZORGE9' | 'SILVER_BOR') => active ? publishedCommissionCards(project) : [
      { title: 'Требуется новая редакция', text: `Срок базовых ставок закончился. Запросите актуальные условия. ${TERMS_PERIOD_TEXT}` },
      { title: 'Программа лояльности', text: LOYALTY_TEXT },
    ];
    return {
      tag: value.tag, title: value.title, subtitle: value.subtitle, titleAccent: value.titleAccent,
      termsVersion: COOPERATION_TERMS.version, sourceUrl: COOPERATION_TERMS.sourceUrl,
      sourceSha256: COOPERATION_TERMS.sourceSha256, termsManagedBy: 'REVIEWED_PDF_MANIFEST',
      baseRatesUntil: COOPERATION_TERMS.baseRatesUntil, loyaltyUntil: COOPERATION_TERMS.loyaltyUntil,
      cards: cards('ZORGE9'), cardsByProject: { ZORGE9: cards('ZORGE9'), SILVER_BOR: cards('SILVER_BOR') },
      levels: [], levelsByProject: { ZORGE9: [], SILVER_BOR: [] },
      modeByProject: { ZORGE9: 'PROGRESSIVE', SILVER_BOR: 'PROGRESSIVE' },
      flatRateByProject: { ZORGE9: null, SILVER_BOR: null },
      flatNoteByProject: { ZORGE9: active ? publishedPaymentRatesText('ZORGE9') : '', SILVER_BOR: active ? publishedPaymentRatesText('SILVER_BOR') : '' },
    };
  }
  if (key === 'howto' && Array.isArray(value.steps)) return { ...value, steps: value.steps.map((item: any) =>
    /выплат/i.test(String(item?.title)) ? { ...item, description: PAYOUT_TEXT } : item) };
  if (key === 'hero' && Array.isArray(value.stats)) return { ...value, stats: value.stats.map((item: any) =>
    /выплат/i.test(String(item?.label)) ? { ...item, number: '7 раб. дней', label: 'Выплата после подписания в ЭДО' } : item) };
  if (key === 'advantages' && Array.isArray(value.items)) return { ...value, items: value.items.map((item: any) =>
    /выплат/i.test(String(item?.title)) ? { ...item, description: PAYOUT_TEXT }
      : /комисси/i.test(String(item?.title)) ? { ...item, description: active ? `До 6,5% по Зорге 9 и до 6% по Кварталу Серебряный Бор с учётом накопительной надбавки. ${TERMS_PERIOD_TEXT}` : 'Запросите актуальные ставки комиссии.' } : item) };
  return value;
}
