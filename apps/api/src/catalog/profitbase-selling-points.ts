// Only these public marketing fields are imported. Other custom fields can
// contain purchaser/contact details and must never be copied into the catalog.
const FEATURES_FIELD = 'pbcf_635693028bf39';
const LAYOUT_TYPE_FIELD = 'pbcf_63cc0017c24dd';

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value).replace(/\s+/gu, ' ').trim()
    : '';
}

function customValue(offer: any, id: string, name: string): unknown {
  const fields = Array.isArray(offer['custom-field']) ? offer['custom-field'] : [];
  // A known field's empty value means removal, not a fallback to an old alias.
  const field = fields.find((f: any) => f.field === id)
    ?? fields.find((f: any) => text(f.name).toLocaleLowerCase('ru') === name.toLocaleLowerCase('ru'));
  return field?.value;
}

export function profitbaseSellingPoints(offer: any): {
  sellingPoints: string[]; layoutCode: string | null; layoutType: string | null;
} {
  const raw = customValue(offer, FEATURES_FIELD, 'Особенности');
  const value = typeof raw === 'string' ? raw : '';
  // Semicolons/newlines delimit benefits. Keep commas inside both decimal
  // heights and phrases such as «Панорама: Москва-Сити, ВЭБ Арена, рассвет».
  // Older comma-only text remains one benefit rather than guessing its parts.
  const parts = value.split(/[;\r\n]+/u);
  const seen = new Set<string>();
  const sellingPoints = parts.map(text).filter((point) => {
    if (!point) return false;
    const key = point.toLocaleLowerCase('ru');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return {
    sellingPoints,
    layoutCode: text(offer['layout-code']) || null,
    layoutType: text(customValue(offer, LAYOUT_TYPE_FIELD, 'Тип планировки')) || null,
  };
}
