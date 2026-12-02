// Generated from the reviewed standalone calculator; parity is checked by tests.

/* ================= РАСЧЁТ (формулы 1-в-1 с Excel) =================
   Условия (ставки) хранятся в блоке <script id="conditions"> выше, в формате JSON.
   Их удобнее менять кнопкой «Прайсовые условия → Редактировать».  */
var CONFIG = (typeof document !== "undefined" && document.getElementById("conditions")) ? JSON.parse(document.getElementById("conditions").textContent) : null;
function setConfig(c){ CONFIG = c; }

// Округление как в Excel: половина — от нуля, по 15 значащим цифрам
function xround(x, n){ var f = Math.pow(10,n); var v = Number((Math.abs(x)*f).toPrecision(15)); return Math.sign(x)*Math.round(v)/f; }

function lookupRow(tbl, term, pvList, pv){
  if(tbl === null || tbl === undefined) return null;
  if(typeof tbl === "number") return tbl;
  var row = tbl[String(term)];
  if(row === undefined) return null;
  if(typeof row === "number") return row;
  var i = pvList.indexOf(pv);
  if(i < 0) return null;
  var v = row[i];
  return (v === null || v === undefined) ? null : v;
}

// ПВ, затем платежи; последний платёж = весь остаток; остановка, когда остаток округляется до 0 (как в Excel)
// ov — ручные правки платежей {номер: сумма}; остальные платежи не меняются, разницу забирает последний.
// Платёж больше остатка урезается до остатка, и график на нём заканчивается.
// pre — дополнительный платёж сразу после ПВ (акция «5% + 15%»: доплата 15%); с ним платёж не может превысить остаток.
function paymentCents(value){ return Math.round(xround(value, 2) * 100); }
function buildSchedule(S, PV, regular, count, ov, pre){
  var total = paymentCents(S), paid = paymentCents(PV);
  var rows = [{n:"ПВ", pay:paid/100, paid:paid/100, rest:(total-paid)/100}];
  if(pre){
    var extra = Math.min(paymentCents(pre.pay), total-paid);
    paid += extra;
    rows.push({n:pre.n, pay:extra/100, paid:paid/100, rest:(total-paid)/100});
  }
  for(var k=1; k<=count && paid<total; k++){
    var rest = total-paid, edited = !!ov && k<count && ov[k] !== undefined && isFinite(ov[k]);
    var requested = edited ? Math.max(0, paymentCents(ov[k])) : paymentCents(regular);
    var pay = k<count ? Math.min(requested, rest) : rest;
    paid += pay;
    rows.push({n:k, pay:pay/100, paid:paid/100, rest:(total-paid)/100, edited:edited, capped:edited && requested>rest});
  }
  return rows;
}

// Квартиры (Сер. Бор, Зорге) — лист «График выплаты …»
function calcFlat(a){
  var price=a.price, dvou=a.dvou, pv=a.pv, term=a.term, program=a.program, discount=a.discount;
  var P1 = xround(price - price*discount,2);   // D8  цена со скидкой
  // Для Серебряного Бора ДВОУ — процент от цены после всех скидок.
  if(a.dvouPct !== undefined && a.dvouPct !== null) dvou = xround(P1*a.dvouPct,2);
  var S  = xround(P1 - dvou,2);                // D16 итоговая цена
  // D11 первый взнос: от % или фиксированной суммой в рублях (a.pvRub, режим «Скидка вручную»)
  var PV = (a.pvRub !== undefined && a.pvRub !== null) ? xround(a.pvRub,2) : xround(S*pv,2);
  var regular, count, second = 0, pre = null;
  // Зорге, акция «5% + 15%»: ПВ 5%, доплата 15% к дате, остаток — N платежами (равными или фиксированными)
  var zp = (CONFIG && CONFIG.zorge && CONFIG.zorge.programs[program]) ? CONFIG.zorge.programs[program].promo : null;
  if(zp){
    var pc = CONFIG.zorge.promo;
    second = xround(S*pc.secondPct,2); pre = { n:"15%", pay:second }; count = pc.payments;
    regular = zp === "fix" ? pc.fixedPayment : (S - PV - second)/count;
  }
  else if(program === "half"){ regular = S*0.005*1; count = term; }
  else if(program === "quarterly"){ regular = (S-PV)/term*3; count = Math.ceil(term/3); }
  else if(program === "tenten"){ regular = S*0.1; count = 3; }
  else { regular = (S-PV)/term*1; count = term; }
  regular = xround(regular,2);
  var schedule = buildSchedule(S, PV, regular, count, a.overrides, pre);
  var last = schedule[schedule.length-1];
  var edited = schedule.some(function(x){ return x.edited; });
  var nPays = schedule.filter(function(x){ return typeof x.n === "number"; }).length;
  return { term:term, discount:discount, discountRub:price*discount, P1:P1, dvou:dvou, S:S, PV:PV, pvPct: S ? PV/S : 0, second:second, promo:zp, regular:regular, last:last.pay, count:nPays, nominalCount:count, edited:edited, schedule:schedule, total:P1 };
}

// Машино-места — лист «График выплаты ММ Зорге»
function calcParking(a){
  var cfg = CONFIG.parking, price=a.price, dop=a.dop, pv=a.pv, term=a.term, program=a.program, corr=a.corr, dvou=a.dvou||0;
  var full = pv === 1;
  var P1 = full ? null : price - price*corr;
  // ДВОУ вычитается из цены (как у квартир); ПВ и платежи — от остатка
  var S  = full ? price - price*cfg.fullPaymentDiscount - dvou : P1 - price*dop - dvou;
  S = xround(S,2);
  var PV = xround(S*pv,2), regular = 0, count = 0;
  if(!full){
    if(program === "p25"){ regular = S*0.025*1; count = term; }
    else if(program === "quarterly"){ regular = (S-PV)/term*3; count = Math.ceil(term/3); }
    else { regular = (S-PV)/term*1; count = term; }
  }
  regular = xround(regular,2);
  var schedule = full ? [{n:"Оплата", pay:S, paid:S, rest:0}] : buildSchedule(S, PV, regular, count);
  var markup = full ? null : P1 - (price - price*cfg.markupBase);
  return { term:term, corr:corr, full:full, P1:P1, dopRub: full ? 0 : price*dop, dvou:dvou, S:S, PV:PV, regular:regular, last:schedule[schedule.length-1].pay, count:schedule.length-1, schedule:schedule, markup:markup, total:S + dvou };
}

// Сер. Бор: стандартная скидка и «15%»; если на листе 15% нет срока — стандартная минус fallbackDelta
function serborDiscounts(program, term, pv){
  var c = CONFIG.serbor;
  var std = lookupRow(c.standard[program], term, c.pv, pv);
  var red = lookupRow(c.reduced[program], term, c.pv, pv), estimated = false;
  if(red === null && std !== null){ red = std - c.reduced.fallbackDelta; estimated = true; }
  return { std:std, red:red, estimated:estimated };
}


export {setConfig,calcFlat,calcParking,serborDiscounts,lookupRow,xround};
