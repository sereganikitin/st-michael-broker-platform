import { confirmedAgencySalesRub, currentRubleDisplayPolicies, isRublePolicy, prospectiveRubleBonus, RUB_COMMISSION_LEVELS_BY_PROJECT, RUB_TERMS_SOURCE_SHA256, RUB_TERMS_SOURCE_URL, rubleBonus, rublePaymentRate } from './ruble-commission';
import { CommissionService, rateForWithPolicy } from './commission.service';

describe('Published ruble commission rules', () => {
  beforeEach(() => { jest.useFakeTimers(); jest.setSystemTime(new Date('2027-01-05T14:00:00Z')); });
  afterEach(() => jest.useRealTimers());
  it.each([[0,0],[149999999,0],[150000000,.3],[200000000,.4],[250000000,.5],[300000000,.6],[350000000,.7],[450000000,.8],[550000000,.9],[650000000,1]])('volume %s -> bonus %s', (volume, bonus) => expect(rubleBonus(volume)).toBe(bonus));
  it.each([NaN, Infinity, -1])('does not invent unknown volume %s', value => expect(() => rubleBonus(value)).toThrow());
  it.each(['SILVER_BOR','ZORGE9'])('applies the March edition to %s', project => {
    expect(rublePaymentRate(project, 'FULL')).toBe(4.5);
    expect(rublePaymentRate(project, 'SUBSIDIZED_MORTGAGE')).toBe(4.5);
    for (const paid of [0, 29.99, 30, 50.01, 100]) expect(rublePaymentRate(project, 'INSTALLMENT', paid)).toBe(4);
    expect(() => rublePaymentRate(project,'INSTALLMENT',101)).toThrow();
    const policy = currentRubleDisplayPolicies()!.find(x=>x.project===project);
    expect(policy).toMatchObject({minRate:4,maxRate:5.5,sourceSha256:RUB_TERMS_SOURCE_SHA256,sourceUrl:RUB_TERMS_SOURCE_URL});
    expect(policy.levels.map((x: any)=>x.rate)).toEqual([4.5,4.8,4.9,5,5.1,5.2,5.3,5.4,5.5]);
  });
  it('does not identify historical sqm policy as the current rule', () => {
    expect(isRublePolicy({ levels: RUB_COMMISSION_LEVELS_BY_PROJECT.ZORGE9 })).toBe(true);
    expect(isRublePolicy({ levels: [{ minSqm: 0, rate: 5 }] })).toBe(false);
  });
  it('sums both projects, deduplicates parent cards and performs no writes', async () => {
    const findMany = jest.fn().mockResolvedValue([
      { id:'a', amount:100000000, contractType:'DDU', amoDealId:1 },
      { id:'b', amount:100000000, contractType:'DDU', amoParentDealId:1, amoDealId:2 },
      { id:'c', amount:50000000, contractType:'DKP', amoDealId:3 },
    ]);
    expect(await confirmedAgencySalesRub({ deal: { findMany } }, 'agency', new Date('2027-01-31'))).toBe(150000000);
    expect(findMany.mock.calls[0][0].where).toMatchObject({ agencyId: 'agency', project: { in: ['ZORGE9','SILVER_BOR'] }, signedAt: { lte: new Date('2027-01-31') } });
  });
  it('does not assume agency or incomplete contract values', async () => {
    expect(await confirmedAgencySalesRub({}, undefined)).toBeNull();
    expect(await confirmedAgencySalesRub({ deal: { findMany: async () => [] } }, 'a')).toBeNull();
    expect(await confirmedAgencySalesRub({ deal: { findMany: async () => [{ id:'a', amount:1, contractType:null }] } }, 'a')).toBeNull();
  });
  it('calculates payment base plus bonus without mutating saved deal history', async () => {
    const prisma = {
      broker: { findUnique: jest.fn().mockResolvedValue({ brokerAgencies:[{ agency:{ id:'agency',name:'Agency' } }] }) },
      commissionPolicy: { findFirst: jest.fn().mockResolvedValue({ mode:'PROGRESSIVE', levels:RUB_COMMISSION_LEVELS_BY_PROJECT.ZORGE9 }) },
      deal: { findMany: jest.fn().mockResolvedValue([{ id:'d', amount:150000000, contractType:'DDU' }]), update:jest.fn(), updateMany:jest.fn() },
    };
    const service = new CommissionService(prisma as any);
    const result = await service.calculateCommission({ brokerId:'b', project:'ZORGE9', amount:10000000, paymentMode:'INSTALLMENT', downPaymentPercent:29 });
    expect(result).toMatchObject({ baseRate:4, bonusRate:.3, rate:4.3, commission:430000 });
    expect(await service.calculateCommission({ brokerId:'b', project:'ZORGE9', amount:10000000, paymentMode:'INSTALLMENT', downPaymentPercent:30 }))
      .toMatchObject({ baseRate:4, bonusRate:.3, rate:4.3, commission:430000 });
    await expect(service.calculateCommission({ brokerId:'b', project:'OTHER', amount:10000000, paymentMode:'FULL' })).rejects.toThrow('Неизвестный проект');
    expect(prisma.deal.update).not.toHaveBeenCalled();
    expect(prisma.deal.updateMany).not.toHaveBeenCalled();
    await expect(rateForWithPolicy(prisma, 'ZORGE9', 700)).rejects.toThrow('первоначальный взнос');
  });
  it('uses current display terms instead of stale accounting sqm policy and leaves that policy unchanged', async () => {
    const stale = { mode:'PROGRESSIVE', levels:[{ level:'START',minSqm:0,rate:8 }] };
    const prisma = {
      broker: { findUnique:async () => ({ brokerAgencies:[{agency:{id:'a',name:'A'}}] }) },
      commissionPolicy:{ findFirst:async () => stale },
      deal:{findMany:async () => [{ id:'d', amount:150000000, contractType:'DDU' }] },
    };
    const result = await new CommissionService(prisma as any).calculateCommission({ brokerId:'b', project:'SILVER_BOR', amount:10000000, paymentMode:'FULL' });
    expect(result).toMatchObject({ rate:4.8, baseRate:4.5, bonusRate:.3, isEstimate:true });
    expect(stale.levels[0].rate).toBe(8);
    expect(currentRubleDisplayPolicies()![0]).toMatchObject({ basis:'SALES_RUB_2026', source:'PUBLISHED_COOPERATION_TERMS' });
  });
  it('versioned display rules expire and never pretend an old source was renewed', () => {
    expect(currentRubleDisplayPolicies(new Date('2027-03-31T21:00:00Z'))).toEqual([]);
  });
  it('applies the reached threshold already to the proposed new 2026 contract', async () => {
    const prisma = {
      broker:{findUnique:async () => ({brokerAgencies:[{agency:{id:'a',name:'A'}}]})},
      deal:{findMany:async () => [{id:'d',amount:149000000,contractType:'DDU'}]},
    };
    const result = await new CommissionService(prisma as any).calculateCommission({brokerId:'b',project:'ZORGE9',amount:1000000,paymentMode:'FULL'});
    expect(result).toMatchObject({totalSalesRub:149000000,bonusBasisRub:150000000,includesProposedDeal:true,baseRate:4.5,bonusRate:.3,rate:4.8,commission:48000});
  });
  it('does not extend base rates into 2027 merely because loyalty continues', async () => {
    jest.setSystemTime(new Date('2027-03-31T21:00:00Z'));
    await expect(new CommissionService({} as any).calculateCommission({brokerId:'b',project:'SILVER_BOR',amount:1000000,paymentMode:'FULL'})).rejects.toThrow('Срок опубликованных условий закончился');
    expect(currentRubleDisplayPolicies()).toEqual([]);
    expect(prospectiveRubleBonus(149000000,1000000).bonusRate).toBe(.3);
  });
  it('calculates the PDF examples and excludes the subsidy markup from the fee', async () => {
    const service = new CommissionService({broker:{findUnique:async()=>({brokerAgencies:[]})},deal:{findMany:async()=>[]}} as any);
    const deal = {brokerId:'b',project:'SILVER_BOR',amount:30000000,throughAggregator:true};
    expect(await service.calculateCommission({...deal,paymentMode:'INSTALLMENT',downPaymentPercent:10})).toMatchObject({commission:1200000,payable:120000});
    expect(await service.calculateCommission({...deal,paymentMode:'INSTALLMENT',downPaymentPercent:30,alreadyPaid:120000})).toMatchObject({payable:1080000});
    expect(await service.calculateCommission({...deal,paymentMode:'SUBSIDIZED_MORTGAGE',listPrice:28000000})).toMatchObject({rate:4.5,commission:1260000});
  });
  it('never applies loyalty bonus or requires agency volume for an aggregator deal', async () => {
    const prisma = { broker: { findUnique: async () => ({brokerAgencies:[]}) }, deal: {findMany:jest.fn()} };
    const result = await new CommissionService(prisma as any).calculateCommission({brokerId:'b',project:'ZORGE9',amount:1000000,paymentMode:'FULL',throughAggregator:true});
    expect(result).toMatchObject({rate:4.5,baseRate:4.5,bonusRate:0,includesProposedDeal:false,commission:45000});
    expect(prisma.deal.findMany).not.toHaveBeenCalled();
  });
  it('uses Moscow year boundary, not UTC year boundary, for bonus volume', () => {
    expect(prospectiveRubleBonus(149000000,1000000,new Date('2027-12-31T20:59:59.999Z')).bonusRate).toBe(.3);
    expect(prospectiveRubleBonus(149000000,1000000,new Date('2027-12-31T21:00:00Z')).bonusRate).toBe(0);
  });
});
