import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { oklab, toLinear } from "../src/core/color";
import { crc32, encodePlate, zip } from "../src/core/files";
import { layoutPage, MARGIN } from "../src/core/page";
import { addMarks, diffuse, screenRegion, type Shape } from "../src/core/screen";
import { autoBrightness, buildLut, mix, overprints, separate } from "../src/core/separate";

const page = { width: 4, height: 4, area: { x: 0, y: 0, width: 4, height: 4 }, image: { x: 0, y: 0, width: 4, height: 4 } };
const flat = (value: number) => ({ cover: new Uint8Array(16).fill(value), width: 4, height: 4 });
const share = (bits: Uint8Array) => bits.reduce((sum, bit) => sum + bit, 0) / bits.length;

describe("screening", () => {
  const region = { x: 0, y: 0, ppi: 200, width: 800, height: 800 };
  for (const shape of ["round", "line", "diamond", "grain"] as Shape[]) {
    it(`${shape} prints as much ink as asked`, () => {
      for (const percent of [0, 10, 37, 50, 80, 100]) {
        const plate = flat(Math.round(percent * 2.55));
        const grain = shape === "grain" ? diffuse(plate, page, 30) : undefined;
        const bits = screenRegion(plate, page, { shape, lpi: 20, angle: 15 }, region, grain);
        expect(share(bits)).toBeCloseTo(percent / 100, 1.7);
      }
    });
  }

  it("draws the same dots whether rendered whole or in pieces", () => {
    const plate = flat(90);
    const settings = { shape: "round" as const, lpi: 20, angle: 33 };
    const whole = screenRegion(plate, page, settings, region);
    const lower = screenRegion(plate, page, settings, { ...region, y: 400 / 200, height: 400 });
    let different = 0;
    for (let i = 0; i < lower.length; i++) if (lower[i] !== whole[i + 400 * 800]) different++;
    expect(different / lower.length).toBeLessThan(0.0005);
  });

  it("puts registration marks in the margins only", () => {
    const sheet = layoutPage("a5", true, 100, 150);
    const at = { x: 0, y: 0, ppi: 100, width: Math.round(sheet.width * 100), height: Math.round(sheet.height * 100) };
    const bits = new Uint8Array(at.width * at.height);
    addMarks(bits, sheet, at);
    expect(share(bits)).toBeGreaterThan(0);
    const inside = MARGIN * 100;
    bits.forEach((bit, i) => {
      if (!bit) return;
      const x = i % at.width;
      const y = Math.floor(i / at.width);
      expect(x > inside && x < at.width - inside && y > inside && y < at.height - inside).toBe(false);
    });
  });
});

describe("registration marks", () => {
  it("keep all four crosses complete at every zoom", () => {
    const sheet = layoutPage("a5", false, 100, 150);
    for (let ppi = 40; ppi < 160; ppi += 7) {
      const at = { x: 0, y: 0, ppi, width: Math.ceil(sheet.width * ppi), height: Math.ceil(sheet.height * ppi) };
      const bits = new Uint8Array(at.width * at.height);
      addMarks(bits, sheet, at);
      // Looks for ink in a 3 by 3 pixel spot on each of the four arms.
      const inked = (x: number, y: number) => {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (bits[(Math.floor(y * ppi) + dy) * at.width + Math.floor(x * ppi) + dx]) return true;
          }
        }
        return false;
      };
      const [w, h] = [sheet.width, sheet.height];
      for (const [x, y] of [[w / 2, 0.2], [w / 2, h - 0.2], [0.2, h / 2], [w - 0.2, h / 2]]) {
        for (const [dx, dy] of [[0.065, 0], [-0.065, 0], [0, 0.065], [0, -0.065]]) {
          expect(inked(x + dx, y + dy), `${ppi} ppi`).toBe(true);
        }
      }
    }
  });
});

describe("separation", () => {
  const sets = [["#0078bf"], ["#0078bf", "#ff48b0"], ["#0078bf", "#ff48b0", "#ffe800"]];
  const gray = (v: number) => new Uint8ClampedArray([v, v, v, 255]);

  for (const inks of sets) {
    it(`${inks.length} ink(s): white is bare paper, black is solid, grays get steadily darker`, () => {
      const lut = buildLut(inks, "#f7f7f5");
      const primaries = overprints(inks, "#f7f7f5");
      const tone = { brightness: 0, contrast: 0 };
      separate(gray(255), lut, tone).forEach((plate) => expect(plate[0]).toBeLessThanOrEqual(2));
      separate(gray(0), lut, tone).forEach((plate) => expect(plate[0]).toBeGreaterThanOrEqual(252));
      let previous = Infinity;
      for (let v = 255; v >= 0; v -= 15) {
        const cover = separate(gray(v), lut, tone).map((plate) => plate[0] / 255);
        const lightness = oklab(...mix(primaries, cover, inks.length))[0];
        expect(lightness).toBeLessThanOrEqual(previous + 0.004);
        previous = lightness;
      }
    });
  }

  it("sends each color to the matching ink", () => {
    const lut = buildLut(sets[2], "#f7f7f5");
    const of = (r: number, g: number, b: number) =>
      separate(new Uint8ClampedArray([r, g, b, 255]), lut, { brightness: 0, contrast: 0 }).map((p) => p[0]);
    const [blueInk, , yellowInBlue] = of(40, 120, 200);
    expect(blueInk).toBeGreaterThan(yellowInBlue);
    const [blueInYellow, , yellowInk] = of(250, 225, 40);
    expect(yellowInk).toBeGreaterThan(blueInYellow);
    const [blueInPink, pinkInk] = of(250, 90, 180);
    expect(pinkInk).toBeGreaterThan(blueInPink);
  });

  it("lifts dark photos, calms bright ones, leaves balanced ones alone", () => {
    expect(autoBrightness(gray(40))).toBeGreaterThan(20);
    expect(autoBrightness(gray(128))).toBe(0);
    expect(autoBrightness(gray(225))).toBeLessThan(0);
    expect(autoBrightness(gray(0))).toBeLessThanOrEqual(60);
  });

  it("uses a neutral color scale", () => {
    const [l, a, b] = oklab(toLinear(1), toLinear(1), toLinear(1));
    expect(l).toBeCloseTo(1, 3);
    expect(Math.hypot(a, b)).toBeLessThan(0.001);
  });
});

describe("page", () => {
  it("turns with the photo, keeps margins, and crops only when filling", () => {
    const fit = layoutPage("a4", false, 300, 200);
    expect(fit.width).toBeGreaterThan(fit.height);
    expect(fit.image.x).toBeGreaterThanOrEqual(MARGIN - 1e-9);
    expect(fit.image.y).toBeGreaterThanOrEqual(MARGIN - 1e-9);
    const fill = layoutPage("a4", true, 300, 200);
    expect(fill.area.width).toBeCloseTo(fill.width - MARGIN * 2);
    expect(fill.image.width).toBeGreaterThanOrEqual(fill.area.width - 1e-9);
    expect(fill.image.height).toBeGreaterThanOrEqual(fill.area.height - 1e-9);
  });
});

describe("files", () => {
  it("matches the standard CRC-32 check value", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });

  it("writes a 1-bit PNG that decodes to the same dots", async () => {
    const [width, height] = [13, 300];
    const ink = (x: number, y: number) => ((x * 7 + y * 3) % 5 === 0 ? 1 : 0);
    const png = await encodePlate(width, height, 600, (y, rows) =>
      Uint8Array.from({ length: rows * width }, (_, i) => ink(i % width, y + Math.floor(i / width))),
    );
    const view = new DataView(png.buffer);
    expect([...png.subarray(0, 4)]).toEqual([137, 80, 78, 71]);
    expect([view.getUint32(16), view.getUint32(20), png[24], png[25]]).toEqual([width, height, 1, 0]);
    let at = 8;
    const chunks: Record<string, Uint8Array> = {};
    while (at < png.length) {
      const size = view.getUint32(at);
      const type = new TextDecoder().decode(png.subarray(at + 4, at + 8));
      expect(view.getUint32(at + 8 + size)).toBe(crc32(png.subarray(at + 4, at + 8 + size)));
      chunks[type] = png.slice(at + 8, at + 8 + size);
      at += size + 12;
    }
    expect(new DataView(chunks.pHYs.buffer).getUint32(0)).toBe(23622); // 600 dpi
    const rows = inflateSync(chunks.IDAT);
    expect(rows.length).toBe(height * 3);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const white = (rows[y * 3 + 1 + (x >> 3)] >> (7 - (x & 7))) & 1;
        expect(white).toBe(1 - ink(x, y));
      }
    }
  });

  it("writes a zip with every file in its directory", () => {
    const data = zip([
      { name: "a.txt", data: new TextEncoder().encode("hello") },
      { name: "é.txt", data: new TextEncoder().encode("world!") },
    ]);
    const view = new DataView(data.buffer);
    const end = data.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(2);
    expect(view.getUint32(view.getUint32(end + 16, true), true)).toBe(0x02014b50);
  });
});
