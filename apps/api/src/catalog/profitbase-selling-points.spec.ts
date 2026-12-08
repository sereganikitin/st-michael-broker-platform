import { profitbaseSellingPoints } from './profitbase-selling-points';

const feature = (value: string, extra = {}) => ({ name: 'Особенности', field: 'pbcf_635693028bf39', value, ...extra });

describe('Profitbase public lot marketing fields', () => {
  it('preserves the five features published for stmichael.ru/apartments/6948', () => {
    expect(profitbaseSellingPoints({ 'custom-field': [feature('Рассвет над городом; Окна повышенной высоты 2,75 м; Повышенные потолки 3,3 м; 1 французский балкон; Высокий этаж')] }).sellingPoints).toEqual([
      'Рассвет над городом', 'Окна повышенной высоты 2,75 м', 'Повышенные потолки 3,3 м', '1 французский балкон', 'Высокий этаж',
    ]);
  });
  it('keeps comma-only legacy text intact instead of guessing its meaning', () => {
    expect(profitbaseSellingPoints({ 'custom-field': [feature('Потолки 3,3 м, Кухня-гостиная, 2 окна')] }).sellingPoints).toEqual(['Потолки 3,3 м, Кухня-гостиная, 2 окна']);
  });
  it('retains the complete named panorama inside a semicolon-delimited list', () => {
    expect(profitbaseSellingPoints({ 'custom-field': [feature('Панорама: Москва-Сити, ВЭБ Арена, рассвет; Высокие потолки 4,0 м с антресолью; 7 французских балконов')] }).sellingPoints).toEqual(['Панорама: Москва-Сити, ВЭБ Арена, рассвет', 'Высокие потолки 4,0 м с антресолью', '7 французских балконов']);
  });
  it('normalizes whitespace and duplicates while retaining first wording and order', () => {
    expect(profitbaseSellingPoints({ 'custom-field': [feature('  Своя  терраса;\nМастер-спальня; своя терраса; ;\n7 окон ')] }).sellingPoints).toEqual(['Своя терраса', 'Мастер-спальня', '7 окон']);
  });
  it('uses the stable field ID even after a source field is renamed', () => {
    expect(profitbaseSellingPoints({ 'custom-field': [feature('Вид на парк', { name: 'УТП' })] }).sellingPoints).toEqual(['Вид на парк']);
  });
  it('does not resurrect a removed known field from a matching label', () => {
    expect(profitbaseSellingPoints({ 'custom-field': [feature(''), { name: 'Особенности', value: 'Старая терраса' }] }).sellingPoints).toEqual([]);
  });
  it('accepts the exact public label when the source omits field identifiers', () => {
    expect(profitbaseSellingPoints({ 'custom-field': [{ name: 'Особенности', value: 'Вид на парк' }] }).sellingPoints).toEqual(['Вид на парк']);
  });
  it('never promotes buyer/contact notes, descriptions, or sales recommendations to benefits', () => {
    expect(profitbaseSellingPoints({ description: 'Private description', 'custom-field': [
      { name: 'ФИО покупателя', value: 'Private buyer' },
      { name: 'Телефон покупателя', value: '+70000000000' },
      { name: 'Рекомендации к продажам', value: 'Private recommendation' },
      { name: 'Особенности сделки', value: 'Private terms' },
    ] })).toEqual({ sellingPoints: [], layoutCode: null, layoutType: null });
  });
  it('returns explicit cleared values for an empty complete feed record', () => {
    expect(profitbaseSellingPoints({ 'layout-code': '', 'custom-field': [feature(' ;\n '), { name: 'Тип планировки', value: '' }] })).toEqual({ sellingPoints: [], layoutCode: null, layoutType: null });
  });
  it('keeps the original source typography separate from the lot number and room count', () => {
    expect(profitbaseSellingPoints({ number: 'К1-21-А1.2', rooms: 1, studio: 1, 'layout-code': 'К1А1Э21-22', 'custom-field': [
      { field: 'pbcf_63cc0017c24dd', name: 'Тип планировки', value: 'new_S14' },
    ] })).toEqual({ sellingPoints: [], layoutCode: 'К1А1Э21-22', layoutType: 'new_S14' });
  });
});
