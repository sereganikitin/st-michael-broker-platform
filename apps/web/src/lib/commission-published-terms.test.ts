import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ActiveCommissionPolicy, buildPaymentTermsText, getCommissionRateLabel, getOverallMaxCommissionRate, publishedInstallmentPayoutText, publishedPaymentRatesText, resolveCommissionText } from './commission-display';

const published: ActiveCommissionPolicy = {
  project:'ZORGE9', mode:'PROGRESSIVE', basis:'SALES_RUB_2026', flatRate:null,
  levels:[{ level:'RUB_0',minSalesRub:0,bonusRate:0,rate:4.5 }, { level:'RUB_8',minSalesRub:650000000,bonusRate:1,rate:5.5 }],
  installmentEnabled:true, installmentDiscount:.5, subsidizedMortgageEnabled:true, subsidizedMortgageRate:4.5,
};
const silverBor: ActiveCommissionPolicy = {
  ...published, project:'SILVER_BOR',
  levels:[{ level:'RUB_0',minSalesRub:0,bonusRate:0,rate:4.5 }, { level:'RUB_8',minSalesRub:650000000,bonusRate:1,rate:5.5 }],
};
test('published commission range includes low down payment and does not show historical 8%', () => {
  assert.equal(getCommissionRateLabel(published), '4–5,5%');
  assert.equal(getCommissionRateLabel(published, { progressive:'max' }), 'до 5,5%');
  assert.equal(getCommissionRateLabel(silverBor), '4–5,5%');
  assert.equal(resolveCommissionText('Комиссия {{commission.ZORGE9.range}}', [published, silverBor]), 'Комиссия 4–5,5%');
  assert.equal(resolveCommissionText('Комиссия {{commission.SILVER_BOR.range}}', [published, silverBor]), 'Комиссия 4–5,5%');
  assert.equal(getOverallMaxCommissionRate([published, silverBor]), 5.5);
});
test('published terms agree on both projects', () => {
  for (const p of [published,silverBor]) {
    assert.match(buildPaymentTermsText(p),/любая ипотека — 4,5%/);
    assert.match(publishedPaymentRatesText(p.project),/Рассрочка — 4% при любом/);
    assert.match(publishedInstallmentPayoutText(p.project),/С 30% включительно/);
  }
  assert.equal(getCommissionRateLabel({project:'ZORGE9',mode:'FLAT',flatRate:7,levels:null}), '7%');
});
