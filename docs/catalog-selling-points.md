# Lot benefits and typology from Profitbase

The catalog's normal two-hour XML import now replaces `Lot.sellingPoints`,
`layoutCode` and `layoutType` for both existing and new external IDs. Login and
the existing manual refresh button use the same import. A cleared or absent
field in a valid complete record removes the old value; a rejected feed keeps
the last good data and does not advance the successful-import timestamp.

Sources are explicitly limited to:

| Catalog field | Profitbase source |
| --- | --- |
| sellingPoints | `custom-field` ID `pbcf_635693028bf39`, «Особенности» |
| layoutType | `custom-field` ID `pbcf_63cc0017c24dd`, «Тип планировки» |
| layoutCode | `layout-code` |

If the field identifier is absent, its exact label is accepted. A known empty
identifier wins over a duplicate label. No general description, customer data,
sales notes, project-level benefits or calculated view weights are copied.
Texts are rendered as ordinary escaped React text, without HTML interpretation.

On 8 December 2026, stmichael.ru/apartments/6948 identified Profitbase lot
17747618 and exposed the same five `features_list` / `all_features` strings as
the Profitbase «Особенности» field. Thus the broker catalog reads the same
upstream source; it does not depend on scraping stmichael.ru. Marketing text
can include decimal commas and lists of landmarks inside one benefit. Only
semicolons/newlines are split; comma-only legacy text remains a single entry.
Original wording/order is retained after whitespace normalization and deduplication.

Cards show the first three benefits with a count of the remainder. The lot
dialog shows the whole list and the separate source plan code/type. Existing
generic feature badges remain a fallback for lots without a published list.
No benefits are inferred for an empty source. Existing PDF, financial quote,
gallery, favorites and booking behavior are unchanged.

The additive migration adds two nullable text columns and an empty-default
text array. Populate through the existing feed import after migration, never
by shipping a snapshot of the feed in the repository. An already-open browser
page still needs a reload/filter change to read a later server import.

Verification covers published source wording, decimal punctuation, duplicate
removal, renamed field IDs, empty values, private-field exclusion, new and
existing lot imports, repeated changes/removal and invalid-feed preservation.
