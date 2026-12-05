import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { COOPERATION_TERMS } from '@st-michael/shared';
import { publishedCooperationContent } from './published-cooperation-content';

const now = new Date('2026-12-05T12:00:00Z');
describe('reviewed cooperation edition', () => {
  it('pins the exact reviewed four-page PDF rather than a mutable CMS title', () => {
    const pdf = readFileSync(resolve(__dirname, '../../../../assets/cooperation/cooperation-terms-2026-11-20.pdf'));
    expect(createHash('sha256').update(pdf).digest('hex')).toBe(COOPERATION_TERMS.sourceSha256);
  });
  it('removes stale financial CMS fields while preserving editorial headings and stored source', () => {
    const old = { title:'Моя комиссия', cards:[{title:'Бонус',text:'Со второй сделки +0,5%'}], flatRateByProject:{ZORGE9:8}, levels:[{rate:'8%'}] };
    const copy = JSON.stringify(old);
    const result = publishedCooperationContent('commission', old, now);
    expect(result.title).toBe(old.title);
    expect(result.flatRateByProject.ZORGE9).toBeNull();
    expect(result.sourceSha256).toBe(COOPERATION_TERMS.sourceSha256);
    expect(JSON.stringify(result)).not.toContain('Со второй сделки');
    expect(JSON.stringify(result)).not.toContain('8%');
    expect(JSON.stringify(result.cards)).toContain('Аренда фитнеса в Зорге 9 — 100%');
    expect(JSON.stringify(result.cards)).toContain('31.12.2027');
    expect(JSON.stringify(result.cards)).toContain('31.12.2026');
    expect(JSON.stringify(old)).toBe(copy);
  });
  it('shows no expired base rates while retaining the separately valid loyalty explanation', () => {
    const content = publishedCooperationContent('commission', {}, new Date('2026-12-31T21:00:00Z'));
    expect(JSON.stringify(content)).toContain('Срок базовых ставок закончился');
    expect(JSON.stringify(content)).not.toContain('5,5%');
    expect(JSON.stringify(content)).toContain('2027');
  });
  it('corrects the payout trigger in landing CMS without changing other steps', () => {
    const step = {title:'Встреча',description:'Запись на встречу'};
    const result = publishedCooperationContent('howto', {steps:[step,{title:'Сделка и выплата',description:'7 дней после оплаты'}]}, now);
    expect(result.steps[0]).toBe(step);
    expect(result.steps[1].description).toContain('обеими сторонами в ЭДО');
    expect(result.steps[1].description).toContain('7 рабочих дней');
  });
});
