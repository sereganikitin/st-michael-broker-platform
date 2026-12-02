# Catalog installment quotes and PDF

The December 2026 calculator is the source of the pricing conditions and pure
engine. `apps/web/src/lib/installment-quote.test.ts` checks that the catalog copy
is identical to the reviewed HTML, excluding its local editor credentials.
Future condition changes must update both copies and pass this test before release.

Catalog terms are held per project and shared by cards and the open lot modal.
The quote uses the lot's original price exactly once; `discountPrice` remains the
cash comparison. The prominent installment total includes DVOu. The financed
principal and every schedule payment exclude DVOu, which is listed separately.
All payments settle to cents and the final balance is zero. One-room eligibility
is inferred from the lot, not selected by the broker. Unsupported combinations
show an explanation and cannot generate a PDF.

The PDF button fetches fresh lot prices and public project imagery through an
authenticated API endpoint. External IDs and project identity must match. A price
change updates the card and asks for another click before downloading. The PDF
uses the captured quote, never a second independent calculation.

The base PDF has three portrait pages: individual plan, floor position, building
position. When installment is enabled, a payment schedule is appended. There is
no fourth 3D model page, QR code, general site link, or developer logo. Project
titles remain. Cyrillic text is embedded and searchable using Noto Sans under
the bundled SIL Open Font License. Font source:
https://github.com/notofonts/noto-fonts/tree/main/hinted/ttf/NotoSans

The project API owns images and geometry. SVG markup is never embedded or run:
only bounded numeric polygon coordinates are accepted. Image URLs are restricted
to the existing project bucket and named official focus frames; redirects are
refused, requests have timeouts and size limits. Unknown source identities fail
with an actionable download error rather than showing another unit's plan.

Floor images with selected-lot geometry are desaturated outside the selected
unit; available neighbour polygons are filled grey. The approved Manhattan
floor-21 image has additional traced masks for inactive stock, bound to that
exact image URL and dimensions. The approved B37 unit 13432138 uses its separate
focus-frame coordinates. Other official B37 focus frames already isolate the
selected unit and are retained as supplied when no polygon is exposed; they
do not receive guessed geometry.

Validation: standalone engine/publisher tests; catalog parity and financial
boundary tests; API asset/geometry guards; full web tests and production build;
browser downloads for both projects, unavailable term protection, stale-price
protection, mobile overflow check, and rendered inspection of every PDF page.
