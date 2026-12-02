import { PDFDocument, rgb, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import {
  money,
  projectTitle,
  type Quote,
  type QuoteLot,
} from "./installment-quote";
import floorMasks from "./catalog-floor-masks.json";

type Point = [number, number];
export type Presentation = {
  externalId: string;
  sourceId: number;
  images: string[];
  floor: {
    width: number;
    height: number;
    selected: Point[];
    neighbors: Point[][];
    source: string;
  };
  genplan: { width: number; height: number; selected: Point[] };
  building: string;
  floorNumber: number;
  floorsTotal: number;
  lot: QuoteLot;
};
const gold = rgb(0.7, 0.56, 0.4),
  ink = rgb(0.15, 0.16, 0.17),
  muted = rgb(0.52, 0.54, 0.56),
  line = rgb(0.9, 0.9, 0.89);
async function imageElement(src: string) {
  const image = new Image();
  image.src = src;
  await image.decode();
  if (
    !image.naturalWidth ||
    image.naturalWidth * image.naturalHeight > 30000000
  )
    throw Error("Некорректный размер планировки");
  return image;
}
function path(ctx: CanvasRenderingContext2D, points: Point[]) {
  ctx.beginPath();
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
}
export async function presentationImages(
  p: Presentation,
): Promise<Uint8Array[]> {
  return Promise.all(
    p.images.map(async (src, index) => {
      const img = await imageElement(src),
        c = document.createElement("canvas");
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext("2d")!;
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0);
      const data = index === 1 ? p.floor : index === 2 ? p.genplan : null;
      if (
        data?.selected.length &&
        data.width === c.width &&
        data.height === c.height
      ) {
        if (index === 1) {
          // All neighbouring interiors lose their colour, including inactive stock
          // absent from the source listing. Known unit outlines are filled solid.
          ctx.fillStyle = "white";
          ctx.fillRect(0, 0, c.width, c.height);
          ctx.filter = "grayscale(1) opacity(.35)";
          ctx.drawImage(img, 0, 0);
          ctx.filter = "none";
          ctx.fillStyle = "#e2e2e0";
          ctx.strokeStyle = "#bdbdba";
          ctx.lineWidth = 2;
          const neighbors =
            p.floor.source === floorMasks.source &&
            c.width === floorMasks.width &&
            c.height === floorMasks.height
              ? (floorMasks.polygons as Point[][])
              : p.floor.neighbors;
          neighbors.forEach((poly) => {
            path(ctx, poly);
            ctx.fill();
            ctx.stroke();
          });
          ctx.save();
          path(ctx, data.selected);
          ctx.clip();
          ctx.drawImage(img, 0, 0);
          ctx.restore();
        }
        path(ctx, data.selected);
        ctx.fillStyle =
          index === 2 ? "rgba(181,142,96,.4)" : "rgba(181,142,96,.18)";
        ctx.fill();
        ctx.strokeStyle = "#b58e60";
        ctx.lineWidth = index === 2 ? 6 : 3;
        ctx.stroke();
      }
      // Approved focus frame has a different coordinate system from the full floor.
      if (
        index === 1 &&
        p.externalId === "13432138" &&
        p.floor.source.endsWith("/13432138-entry7.webp") &&
        c.width === 1558 &&
        c.height === 1800
      ) {
        const outer: Point[] = [
          [250, 26],
          [1532, 26],
          [1532, 1774],
          [25, 1774],
          [25, 1532],
          [57, 1532],
          [57, 1090],
          [125, 1090],
          [125, 681],
          [192, 681],
          [192, 259],
          [250, 259],
        ];
        const clear: Point[] = [
          [513, 477],
          [1101, 477],
          [1101, 1374],
          [890, 1374],
          [890, 1774],
          [460, 1774],
          [460, 1391],
          [513, 1380],
        ];
        path(ctx, outer);
        clear.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.closePath();
        ctx.fillStyle = "#e2e2e0";
        ctx.fill("evenodd");
      }
      return new Uint8Array(
        await (
          await new Promise<Blob>((resolve, reject) =>
            c.toBlob(
              (b) =>
                b
                  ? resolve(b)
                  : reject(Error("Не удалось подготовить изображение")),
              "image/png",
            ),
          )
        ).arrayBuffer(),
      );
    }),
  );
}
export async function buildCatalogPdf(
  lot: QuoteLot,
  p: Presentation,
  q: Quote,
  images: Uint8Array[],
  fontBytes: Uint8Array,
): Promise<Uint8Array> {
  if (q.lotId !== lot.id || p.lot.id !== lot.id || images.length !== 3)
    throw Error("Лот и расчёт не совпадают");
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(fontBytes, { subset: true });
  doc.setTitle(`${projectTitle(lot.project)} · ${lot.number}`);
  doc.setAuthor(projectTitle(lot.project));
  const count =
      3 + (q.installment ? Math.ceil((q.payments.length + 1) / 24) : 0),
    date = new Date().toLocaleDateString("ru-RU");
  const text = (
    page: PDFPage,
    s: string,
    x: number,
    y: number,
    size = 11,
    color = ink,
  ) => page.drawText(s, { x, y, size, font, color });
  const right = (page: PDFPage, s: string, y: number, size = 11, color = ink) =>
    text(page, s, 582 - font.widthOfTextAtSize(s, size), y, size, color);
  function header(page: PDFPage, title: string, i: number) {
    right(page, projectTitle(lot.project), 758, 13, gold);
    page.drawLine({
      start: { x: 30, y: 728 },
      end: { x: 582, y: 728 },
      thickness: 0.5,
      color: line,
    });
    text(page, title, 30, 684, 14, muted);
    text(page, `Лот ${lot.number}`, 30, 658, 11);
    right(page, `Расчёт ${date}`, 658, 10, muted);
    page.drawLine({
      start: { x: 30, y: 55 },
      end: { x: 582, y: 55 },
      thickness: 0.5,
      color: line,
    });
    text(page, `Лот ${lot.number}`, 30, 32, 9, muted);
    right(page, `Страница ${i} из ${count}`, 32, 9, muted);
  }
  function facts(page: PDFPage) {
    const cells = [
      ["Корпус", p.building],
      ["Этаж", `${p.floorNumber} / ${p.floorsTotal}`],
      ["Комнат", lot.rooms],
      ["Площадь", `${Number(lot.sqm)} м²`],
    ];
    cells.forEach(([k, v], i) => {
      const x = 30 + i * 140;
      text(page, k, x, 220, 10, muted);
      text(page, String(v), x, 201, 13);
    });
    text(
      page,
      q.installment
        ? "По выбранной рассрочке, включая ДВОУ"
        : "При полной оплате",
      30,
      163,
      10,
      muted,
    );
    right(page, money(q.total), 139, 23, gold);
    if (q.installment) {
      text(page, `При полной оплате: ${money(q.cash)}`, 30, 113, 11, muted);
      text(
        page,
        `${q.terms.term} мес. · ПВ ${Math.round(q.terms.pv * 100)}% · ДВОУ ${money(q.dvou)}`,
        30,
        92,
        10,
        muted,
      );
    } else text(page, `${money(q.perSqm)}/м²`, 30, 112, 11, muted);
    text(
      page,
      "Расчёт предварительный. Условия уточняются при заключении договора.",
      30,
      72,
      8,
      muted,
    );
  }
  for (let i = 0; i < 3; i++) {
    const page = doc.addPage([612, 792]);
    header(
      page,
      ["Планировка", "Расположение на этаже", "Расположение корпуса"][i],
      i + 1,
    );
    const image = await doc.embedPng(images[i]),
      size = image.scaleToFit(552, 370);
    page.drawImage(image, {
      x: (612 - size.width) / 2,
      y: 264 + (370 - size.height) / 2,
      ...size,
    });
    facts(page);
  }
  if (q.installment) {
    const rows = [
      { label: "ДВОУ при бронировании", pay: q.dvou, rest: q.principal },
      ...q.payments,
    ];
    for (let start = 0; start < rows.length; start += 24) {
      const page = doc.addPage([612, 792]);
      header(page, "График рассрочки", 4 + start / 24);
      text(page, q.programLabel, 30, 627, 11);
      text(
        page,
        `Срок ${q.terms.term} мес. · ПВ ${Math.round(q.terms.pv * 100)}%`,
        30,
        607,
        11,
        muted,
      );
      text(page, "Полная стоимость, включая ДВОУ", 30, 580, 11);
      right(page, money(q.total), 580, 15, gold);
      text(page, `При полной оплате: ${money(q.cash)}`, 30, 558, 10, muted);
      text(page, "Срок платежа", 36, 527, 10, muted);
      text(page, "Платёж", 302, 527, 10, muted);
      right(page, "Остаток без ДВОУ", 527, 10, muted);
      rows.slice(start, start + 24).forEach((r, i) => {
        const y = 504 - i * 16;
        if (i % 2 === 0)
          page.drawRectangle({
            x: 30,
            y: y - 4,
            width: 552,
            height: 16,
            color: rgb(0.96, 0.95, 0.94),
          });
        text(page, r.label, 36, y, 9);
        text(page, money(r.pay), 302, y, 9);
        right(page, money(r.rest), y, 9);
      });
      text(
        page,
        `Версия условий: ${q.version}. Платежи и ДВОУ вместе: ${money(q.total)}.`,
        30,
        83,
        9,
        muted,
      );
      text(
        page,
        "Расчёт предварительный. Условия уточняются при заключении договора.",
        30,
        68,
        8,
        muted,
      );
    }
  }
  return doc.save();
}
export async function downloadCatalogPdf(
  lot: QuoteLot,
  p: Presentation,
  q: Quote,
) {
  const [images, response] = await Promise.all([
    presentationImages(p),
    fetch("/fonts/NotoSans-Regular.ttf"),
  ]);
  if (!response.ok) throw Error("Не удалось загрузить шрифт PDF");
  const bytes = await buildCatalogPdf(
    lot,
    p,
    q,
    images,
    new Uint8Array(await response.arrayBuffer()),
  );
  const url = URL.createObjectURL(
    new Blob([new Uint8Array(bytes)], { type: "application/pdf" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = `${projectTitle(lot.project)}_${lot.number.replace(/[^\p{L}\p{N}-]/gu, "_")}${q.installment ? "_рассрочка" : ""}.pdf`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
