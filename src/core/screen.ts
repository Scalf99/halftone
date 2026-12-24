import type { Page } from "./page";

export type Shape = "round" | "line" | "diamond" | "grain";
export type Plate = { cover: Uint8Array; width: number; height: number };
export type ScreenSettings = { shape: Shape; lpi: number; angle: number };
/** A window onto the page: where it starts (inches) and how dense its pixels are. */
export type Region = { x: number; y: number; ppi: number; width: number; height: number };

const CELL = 64;
const tables = new Map<Shape, Float32Array>();

/**
 * One screen cell as a table of thresholds. Positions are ranked by how early
 * the dot should reach them, so 30% coverage inks exactly 30% of the cell.
 */
function thresholds(shape: Shape): Float32Array {
  const known = tables.get(shape);
  if (known) return known;
  const distance = (u: number, v: number) => {
    if (shape === "line") return Math.abs(v);
    if (shape === "diamond") return Math.abs(u) + Math.abs(v);
    return -Math.cos(2 * Math.PI * u) - Math.cos(2 * Math.PI * v);
  };
  const order = Array.from({ length: CELL * CELL }, (_, i) => ({
    i,
    d: distance(((i % CELL) + 0.5) / CELL - 0.5, (Math.floor(i / CELL) + 0.5) / CELL - 0.5),
  })).sort((a, b) => a.d - b.d);
  const table = new Float32Array(CELL * CELL);
  order.forEach(({ i }, rank) => (table[i] = ((rank + 0.5) / order.length) * 255));
  tables.set(shape, table);
  return table;
}

/** Ink coverage (0 to 255) at a point of the page, smoothly interpolated. */
export function coverAt(plate: Plate, page: Page, px: number, py: number): number {
  const { area, image } = page;
  if (px < area.x || py < area.y || px >= area.x + area.width || py >= area.y + area.height) return 0;
  const { cover, width, height } = plate;
  const x = Math.min(width - 1, Math.max(0, ((px - image.x) / image.width) * width - 0.5));
  const y = Math.min(height - 1, Math.max(0, ((py - image.y) / image.height) * height - 0.5));
  const x0 = x | 0;
  const y0 = y | 0;
  const x1 = x0 + 1 < width ? x0 + 1 : x0;
  const y1 = y0 + 1 < height ? y0 + 1 : y0;
  const fx = x - x0;
  const fy = y - y0;
  const top = cover[y0 * width + x0] * (1 - fx) + cover[y0 * width + x1] * fx;
  const bottom = cover[y1 * width + x0] * (1 - fx) + cover[y1 * width + x1] * fx;
  return top * (1 - fy) + bottom * fy;
}

export type Grain = { bits: Uint8Array; width: number; height: number; ppi: number };

/** Grain is error diffusion, which depends on its neighbors: done once per page. */
export function diffuse(plate: Plate, page: Page, lpi: number): Grain {
  const ppi = Math.min(300, lpi * 3);
  const width = Math.ceil(page.width * ppi);
  const height = Math.ceil(page.height * ppi);
  const bits = new Uint8Array(width * height);
  let row = new Float32Array(width + 2);
  let next = new Float32Array(width + 2);
  for (let y = 0; y < height; y++) {
    // Alternate direction, so the error does not drift into visible trails.
    const step = y % 2 ? -1 : 1;
    for (let n = 0; n < width; n++) {
      const x = step > 0 ? n : width - 1 - n;
      const wanted = coverAt(plate, page, (x + 0.5) / ppi, (y + 0.5) / ppi);
      if (wanted === 0) continue;
      const value = wanted + row[x + 1];
      const ink = value > 127.5;
      if (ink) bits[y * width + x] = 1;
      const error = value - (ink ? 255 : 0);
      row[x + 1 + step] += (error * 7) / 16;
      next[x + 1 - step] += (error * 3) / 16;
      next[x + 1] += (error * 5) / 16;
      next[x + 1 + step] += error / 16;
    }
    [row, next] = [next, row];
    next.fill(0);
  }
  return { bits, width, height, ppi };
}

/** Screens part of a plate to pure ink (1) or no ink (0), at any density. */
export function screenRegion(
  plate: Plate,
  page: Page,
  settings: ScreenSettings,
  region: Region,
  grain?: Grain,
): Uint8Array {
  const { ppi, width, height } = region;
  const out = new Uint8Array(width * height);

  if (grain) {
    for (let y = 0; y < height; y++) {
      const gy = Math.floor((region.y + (y + 0.5) / ppi) * grain.ppi);
      if (gy < 0 || gy >= grain.height) continue;
      for (let x = 0; x < width; x++) {
        const gx = Math.floor((region.x + (x + 0.5) / ppi) * grain.ppi);
        if (gx >= 0 && gx < grain.width) out[y * width + x] = grain.bits[gy * grain.width + gx];
      }
    }
    return out;
  }

  const table = thresholds(settings.shape);
  const radians = (settings.angle * Math.PI) / 180;
  const cos = Math.cos(radians) * settings.lpi;
  const sin = Math.sin(radians) * settings.lpi;
  for (let y = 0; y < height; y++) {
    const py = region.y + (y + 0.5) / ppi;
    for (let x = 0; x < width; x++) {
      const px = region.x + (x + 0.5) / ppi;
      const wanted = coverAt(plate, page, px, py);
      if (wanted === 0) continue;
      const u = px * cos + py * sin;
      const v = py * cos - px * sin;
      const column = ((u - Math.floor(u)) * CELL) | 0;
      const line = ((v - Math.floor(v)) * CELL) | 0;
      if (wanted > table[line * CELL + column]) out[y * width + x] = 1;
    }
  }
  return out;
}

/** Crosses in the middle of each margin, for lining up the inks on press. */
export function addMarks(bits: Uint8Array, page: Page, region: Region) {
  const arm = 0.09;
  const inset = 0.2;
  // Slightly over half a pixel, so rounding can never make a line vanish.
  const half = Math.max(0.004, 0.51 / region.ppi);
  const fill = (x0: number, y0: number, x1: number, y1: number) => {
    const to = (inch: number, origin: number, max: number) =>
      Math.min(max, Math.max(0, Math.round((inch - origin) * region.ppi)));
    const left = to(x0, region.x, region.width);
    const right = to(x1, region.x, region.width);
    for (let y = to(y0, region.y, region.height); y < to(y1, region.y, region.height); y++) {
      bits.fill(1, y * region.width + left, y * region.width + right);
    }
  };
  for (const [x, y] of [
    [page.width / 2, inset],
    [page.width / 2, page.height - inset],
    [inset, page.height / 2],
    [page.width - inset, page.height / 2],
  ]) {
    fill(x - arm, y - half, x + arm, y + half);
    fill(x - half, y - arm, x + half, y + arm);
  }
}
