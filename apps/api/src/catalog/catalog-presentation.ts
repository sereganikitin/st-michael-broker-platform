import { BadGatewayException, BadRequestException } from "@nestjs/common";

const ORIGIN = "https://stmichael.ru";
const BUCKET = "/78e92784-7b15-49d6-a490-464f4b38bdad/media/";
type Point = [number, number];
export function polygonPoints(value: unknown): Point[] {
  if (typeof value !== "string" || value.length > 20000) return [];
  const raw = value.includes("<")
    ? /\bpoints\s*=\s*["']([^"']+)["']/.exec(value)?.[1]
    : value;
  if (!raw || !/^[\d\s.,+\-eE]+$/.test(raw)) return [];
  const nums = raw
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (
    nums.length < 6 ||
    nums.length % 2 ||
    nums.some((n) => !Number.isFinite(n) || n < 0 || n > 20000)
  )
    return [];
  return Array.from(
    { length: nums.length / 2 },
    (_, i) => [nums[i * 2], nums[i * 2 + 1]] as Point,
  );
}
export function allowedPresentationAsset(url: string): boolean {
  try {
    const u = new URL(url);
    return (
      u.protocol === "https:" &&
      !u.username &&
      !u.password &&
      !u.port &&
      ((u.hostname === "s3.twcstorage.ru" && u.pathname.startsWith(BUCKET)) ||
        (u.hostname === "stmichael.ru" &&
          /^\/ksb-focus-\d{8}\/\d+-entry\d+\.webp$/.test(u.pathname)))
    );
  } catch {
    return false;
  }
}
async function boundedFetch(
  url: string,
  max: number,
): Promise<{ body: Buffer; type: string }> {
  const response = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (
    !response.ok ||
    Number(response.headers.get("content-length")) > max ||
    !response.body
  )
    throw new Error("upstream response");
  const reader = response.body.getReader(),
    chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const r = await reader.read();
      if (r.done) break;
      size += r.value.length;
      if (size > max) throw new Error("upstream size");
      chunks.push(r.value);
    }
  } finally {
    await reader.cancel();
  }
  return {
    body: Buffer.concat(chunks),
    type: response.headers.get("content-type")?.split(";")[0] || "",
  };
}
async function json(url: string) {
  return JSON.parse(
    (await boundedFetch(url, 12_000_000)).body.toString("utf8"),
  );
}
const lists = new Map<string, { until: number; promise: Promise<any[]> }>();
async function projectLots(slug: string): Promise<any[]> {
  const cached = lists.get(slug);
  if (cached && cached.until > Date.now()) return cached.promise;
  const promise = (async () => {
    const all: any[] = [];
    for (let offset = 0; offset < 10000; offset += 1000) {
      const d = await json(
        `${ORIGIN}/api/apartments/?project=${slug}&limit=1000&offset=${offset}`,
      );
      if (!Array.isArray(d.results)) throw new Error("list shape");
      all.push(...d.results);
      if (!d.next) return all;
    }
    throw new Error("list bound");
  })();
  lists.set(slug, { until: Date.now() + 300000, promise });
  try {
    return await promise;
  } catch (e) {
    lists.delete(slug);
    throw e;
  }
}
export async function buildCatalogPresentation(lot: any) {
  const slug =
    lot.project === "ZORGE9"
      ? "zorge-9"
      : lot.project === "SILVER_BOR"
        ? "kvartal-serebryanyj-bor"
        : null;
  if (!slug || !/^\d+$/.test(String(lot.externalId)))
    throw new BadRequestException("Презентация для этого лота пока недоступна");
  try {
    const list = await projectLots(slug),
      match = list.find((x) => String(x.id_old) === String(lot.externalId));
    if (!match || !Number.isInteger(match.id)) throw new Error("lot missing");
    const detail = await json(`${ORIGIN}/api/apartments/${match.id}/`);
    if (
      String(detail.id_old) !== String(lot.externalId) ||
      detail.project_slug !== slug
    )
      throw new Error("lot identity");
    const kinds = ["plan_png", "floor_plan", "genplan"];
    const images = await Promise.all(
      kinds.map(async (kind) => {
        const url = detail[kind];
        if (typeof url !== "string" || !allowedPresentationAsset(url))
          throw new Error("asset origin");
        const { body, type } = await boundedFetch(url, 12_000_000);
        if (!["image/png", "image/jpeg", "image/webp"].includes(type))
          throw new Error("asset type");
        return `data:${type};base64,${body.toString("base64")}`;
      }),
    );
    const selected = polygonPoints(detail.plan_hover);
    const neighbors = list
      .filter((x) => x.floor_id === match.floor_id && x.id !== match.id)
      .map((x) => polygonPoints(x.plan_hover))
      .filter((x) => x.length);
    return {
      externalId: String(lot.externalId),
      sourceId: match.id,
      images,
      floor: {
        width: detail.floor_plan_width,
        height: detail.floor_plan_height,
        selected,
        neighbors,
        source: detail.floor_plan,
      },
      genplan: {
        width: detail.genplan_width,
        height: detail.genplan_height,
        selected: polygonPoints(detail.building_plan_hover),
      },
      building: detail.building_number,
      floorNumber: detail.floor_number,
      floorsTotal: detail.building_floors_total,
      lot: {
        id: lot.id,
        number: lot.number,
        project: lot.project,
        price: lot.price,
        discountPrice: lot.discountPrice,
        sqm: lot.sqm,
        rooms: lot.rooms,
        propertyType: lot.propertyType,
      },
    };
  } catch {
    throw new BadGatewayException(
      "Не удалось получить планировки лота. Повторите скачивание позже.",
    );
  }
}
