import { hexToLinear, oklab, toLinear, type Vec3 } from "./color";

/** Every combination of overprinted inks. Bit n of the index means ink n is down. */
export function overprints(inkHex: string[], paperHex: string): Vec3[] {
  const paper = hexToLinear(paperHex);
  const inks = inkHex.map(hexToLinear);
  return Array.from({ length: 1 << inks.length }, (_, mask) => {
    const color: Vec3 = [...paper];
    // Riso inks are translucent, so each layer filters what is below it.
    inks.forEach((ink, i) => {
      if (mask & (1 << i)) for (let c = 0; c < 3; c++) color[c] *= ink[c];
    });
    return color;
  });
}

/** Average color of a screened area, given how much of it each ink covers. */
export function mix(primaries: Vec3[], cover: ArrayLike<number>, inks: number): Vec3 {
  let r = 0;
  let g = 0;
  let b = 0;
  for (let mask = 0; mask < primaries.length; mask++) {
    let area = 1;
    for (let i = 0; i < inks; i++) area *= mask & (1 << i) ? cover[i] : 1 - cover[i];
    r += area * primaries[mask][0];
    g += area * primaries[mask][1];
    b += area * primaries[mask][2];
  }
  return [r, g, b];
}

const GRID = 17;
export type Lut = { inks: number; data: Float32Array };

/**
 * For a grid of photo colors, searches for the ink coverages whose printed
 * result looks closest. White maps to bare paper and black to all inks solid.
 */
export function buildLut(inkHex: string[], paperHex: string): Lut {
  const count = inkHex.length;
  const primaries = overprints(inkHex, paperHex);
  const light = oklab(...primaries[0]);
  const dark = oklab(...primaries[primaries.length - 1]);
  // One ink can only follow lightness. More inks can also follow hue.
  const hueWeight = count === 1 ? 0 : count === 2 ? 0.6 : 1;
  const data = new Float32Array(GRID ** 3 * count);
  const cover = new Float64Array(count);
  const best = new Float64Array(count);

  for (let node = 0; node < GRID ** 3; node++) {
    const pixel = oklab(
      toLinear((node % GRID) / (GRID - 1)),
      toLinear((Math.floor(node / GRID) % GRID) / (GRID - 1)),
      toLinear(Math.floor(node / GRID ** 2) / (GRID - 1)),
    );
    const L = Math.min(1, Math.max(0, pixel[0]));
    const target = [0, 1, 2].map((c) => dark[c] + (light[c] - dark[c]) * L + (c ? pixel[c] : 0));
    const cost = () => {
      const [l, a, b] = oklab(...mix(primaries, cover, count));
      return (l - target[0]) ** 2 + hueWeight * ((a - target[1]) ** 2 + (b - target[2]) ** 2);
    };

    // Coarse search first, then walk downhill in shrinking steps.
    let lowest = Infinity;
    for (let n = 0; n < 4 ** count; n++) {
      for (let i = 0; i < count; i++) cover[i] = (Math.floor(n / 4 ** i) % 4) / 3;
      const c = cost();
      if (c < lowest) {
        lowest = c;
        best.set(cover);
      }
    }
    for (let step = 0.17; step > 0.002; ) {
      let improved = false;
      for (let i = 0; i < count; i++) {
        for (const sign of [-1, 1]) {
          cover.set(best);
          cover[i] = Math.min(1, Math.max(0, best[i] + sign * step));
          const c = cost();
          if (c < lowest - 1e-12) {
            lowest = c;
            best.set(cover);
            improved = true;
          }
        }
      }
      if (!improved) step /= 2;
    }
    data.set(best, node * count);
  }
  return { inks: count, data };
}

export type Tone = { brightness: number; contrast: number };

/** Brightness bends the midtones and leaves pure black and white where they are. */
const brightnessGamma = (brightness: number) => 2 ** (-brightness / 50);

/** The brightness that brings the middle tone of a photo to a printable level. */
export function autoBrightness(rgba: Uint8ClampedArray): number {
  const histogram = new Uint32Array(256);
  const total = rgba.length / 4;
  for (let p = 0; p < rgba.length; p += 4) {
    histogram[Math.round(rgba[p] * 0.3 + rgba[p + 1] * 0.59 + rgba[p + 2] * 0.11)]++;
  }
  let median = 0;
  for (let seen = histogram[0]; seen < total / 2; seen += histogram[median]) median++;
  const middle = Math.min(0.95, Math.max(0.05, median / 255));
  const wanted = -50 * Math.log2(Math.log(0.5) / Math.log(middle));
  // Go most of the way only, so a night photo still looks like night.
  return Math.round(Math.min(60, Math.max(-30, wanted * 0.75))) || 0;
}

/** Splits RGBA pixels into one coverage map (0 to 255) per ink. */
export function separate(rgba: Uint8ClampedArray, lut: Lut, tone: Tone): Uint8Array[] {
  const total = rgba.length / 4;
  const plates = Array.from({ length: lut.inks }, () => new Uint8Array(total));
  const slope = tone.contrast >= 0 ? 1 + tone.contrast / 40 : 1 + tone.contrast / 125;
  const gamma = brightnessGamma(tone.brightness);
  const curve = Float32Array.from({ length: 256 }, (_, i) => {
    const v = ((i / 255) ** gamma - 0.5) * slope + 0.5;
    return Math.min(1, Math.max(0, v)) * (GRID - 1);
  });
  const { data, inks } = lut;

  for (let p = 0; p < total; p++) {
    const r = curve[rgba[p * 4]];
    const g = curve[rgba[p * 4 + 1]];
    const b = curve[rgba[p * 4 + 2]];
    const r0 = Math.min(GRID - 2, r | 0);
    const g0 = Math.min(GRID - 2, g | 0);
    const b0 = Math.min(GRID - 2, b | 0);
    const fr = r - r0;
    const fg = g - g0;
    const fb = b - b0;
    const base = r0 + g0 * GRID + b0 * GRID * GRID;
    for (let i = 0; i < inks; i++) {
      const at = (n: number) => data[(base + n) * inks + i];
      const near =
        (at(0) * (1 - fr) + at(1) * fr) * (1 - fg) + (at(GRID) * (1 - fr) + at(GRID + 1) * fr) * fg;
      const far =
        (at(GRID * GRID) * (1 - fr) + at(GRID * GRID + 1) * fr) * (1 - fg) +
        (at(GRID * GRID + GRID) * (1 - fr) + at(GRID * GRID + GRID + 1) * fr) * fg;
      plates[i][p] = Math.round((near * (1 - fb) + far * fb) * 255);
    }
  }
  return plates;
}
