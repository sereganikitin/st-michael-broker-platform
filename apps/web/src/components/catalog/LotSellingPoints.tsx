export function LotSellingPoints({ points, compact = false }: { points?: string[]; compact?: boolean }) {
  if (!points?.length) return null;
  const visible = compact ? points.slice(0, 3) : points;
  const remaining = points.length - visible.length;
  return (
    <section aria-label="Преимущества лота" className={compact ? 'mt-3' : 'mb-5'}>
      {!compact && <h3 className="font-medium text-sm mb-2">Преимущества лота</h3>}
      <ul className="flex flex-wrap gap-1.5">
        {visible.map((point) => (
          <li key={point} className="max-w-full break-words rounded-md bg-accent/10 px-2.5 py-1 text-xs leading-relaxed text-text">
            {point}
          </li>
        ))}
      </ul>
      {remaining > 0 && <p className="text-xs text-text-muted mt-1.5">Ещё {remaining} в карточке</p>}
    </section>
  );
}
