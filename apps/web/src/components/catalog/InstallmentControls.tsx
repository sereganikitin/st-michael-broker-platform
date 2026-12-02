"use client";
import {
  availableTerms,
  changeTerms,
  projectConfig,
  projectTitle,
  quoteLot,
  money,
  type Terms,
  type QuoteLot,
} from "@/lib/installment-quote";

export function InstallmentControls({
  project,
  value,
  onChange,
}: {
  project: string;
  value: Terms;
  onChange: (t: Terms) => void;
}) {
  const c = projectConfig(project);
  if (!c) return null;
  const update = (patch: Partial<Terms>) =>
    onChange(changeTerms(project, value, patch));
  const fixedPv = c.programs[value.program]?.fixedPv;
  return (
    <section
      className="rounded-lg border border-border p-4"
      aria-label={`Оплата: ${projectTitle(project)}`}
    >
      <div className="flex flex-wrap justify-between items-center gap-2 mb-3">
        <h3 className="font-medium text-sm">{projectTitle(project)}</h3>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={value.enabled}
            onChange={(e) => update({ enabled: e.target.checked })}
          />
          Рассрочка
        </label>
      </div>
      {value.enabled ? (
        <div className="grid grid-cols-2 gap-3 text-sm">
          <label className="col-span-2">
            Программа
            <select
              className="input mt-1"
              value={value.program}
              onChange={(e) => update({ program: e.target.value })}
            >
              {Object.entries(c.programs).map(([id, p]: [string, any]) => (
                <option key={id} value={id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Срок
            <select
              className="input mt-1"
              value={value.term}
              onChange={(e) => update({ term: Number(e.target.value) })}
            >
              {availableTerms(project, value.program).map((t) => (
                <option key={t} value={t}>
                  {t} мес.
                </option>
              ))}
            </select>
          </label>
          <label>
            Первый взнос
            <select
              className="input mt-1"
              value={value.pv}
              onChange={(e) => update({ pv: Number(e.target.value) })}
            >
              {(fixedPv ? [fixedPv] : c.pv).map((p: number) => (
                <option key={p} value={p}>
                  {Math.round(p * 100)}%
                </option>
              ))}
            </select>
          </label>
          {project === "SILVER_BOR" && (
            <>
              <label>
                Условия
                <select
                  className="input mt-1"
                  value={value.variant}
                  onChange={(e) =>
                    update({ variant: e.target.value as Terms["variant"] })
                  }
                >
                  <option value="standard">Стандарт</option>
                  <option value="reduced">Условия 15%</option>
                </select>
              </label>
              <label>
                ДВОУ
                <select
                  className="input mt-1"
                  value={value.dvouPct}
                  onChange={(e) => update({ dvouPct: Number(e.target.value) })}
                >
                  <option value="0.01">1% после скидки</option>
                  <option value="0.02">2% после скидки</option>
                </select>
              </label>
            </>
          )}
          <p className="col-span-2 text-xs text-text-muted">
            Цена и PDF пересчитываются сразу. Доступность условий проверяется
            для каждого лота.
          </p>
        </div>
      ) : (
        <p className="text-xs text-text-muted">Цены при полной оплате</p>
      )}
    </section>
  );
}

export function LotQuotePrice({
  lot,
  terms,
  details = false,
}: {
  lot: QuoteLot;
  terms: Terms;
  details?: boolean;
}) {
  const { quote: q, error } = quoteLot(lot, terms);
  return (
    <div className="pt-3" aria-live="polite" data-testid="lot-quote">
      {q ? (
        <>
          <div className="text-xs text-text-muted">
            {q.installment
              ? "По выбранной рассрочке, включая ДВОУ"
              : "При полной оплате"}
          </div>
          <div
            className="text-2xl font-bold text-accent"
            data-testid="quote-total"
          >
            {money(q.total)}
          </div>
          {q.installment && (
            <div
              className="text-sm text-text-muted mt-1"
              data-testid="quote-cash"
            >
              При полной оплате: {money(q.cash)}
            </div>
          )}
          <div className="text-xs text-text-muted mt-1">
            {money(q.perSqm)}/м²
          </div>
          {details && q.installment && (
            <>
              <dl className="grid grid-cols-2 gap-2 text-sm my-4">
                <dt>ДВОУ</dt>
                <dd className="text-right">{money(q.dvou)}</dd>
                <dt>Первоначальный взнос</dt>
                <dd className="text-right">{money(q.pv)}</dd>
                <dt>Последний платёж</dt>
                <dd className="text-right">{money(q.last)}</dd>
              </dl>
              <details>
                <summary className="cursor-pointer text-sm text-accent">
                  График платежей
                </summary>
                <table className="w-full text-xs mt-3">
                  <thead>
                    <tr>
                      <th className="text-left">Срок</th>
                      <th className="text-right">Платёж</th>
                      <th className="text-right">Остаток</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td className="py-1">ДВОУ при бронировании</td>
                      <td className="text-right">{money(q.dvou)}</td>
                      <td />
                    </tr>
                    {q.payments.map((r, i) => (
                      <tr key={i}>
                        <td className="py-1">{r.label}</td>
                        <td className="text-right">{money(r.pay)}</td>
                        <td className="text-right">{money(r.rest)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            </>
          )}
        </>
      ) : (
        <>
          <p className="text-sm text-error">{error}</p>
          {Number(lot.price) > 0 && (
            <p className="text-xs text-text-muted mt-1">
              При полной оплате:{" "}
              {money(
                Number(lot.discountPrice) > 0
                  ? Number(lot.discountPrice)
                  : Number(lot.price),
              )}
            </p>
          )}
        </>
      )}
    </div>
  );
}
