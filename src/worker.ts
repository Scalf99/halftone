import { toSrgb } from "./core/color";
import { encodePlate, zip, type FileEntry } from "./core/files";
import { inkById, paperById } from "./core/inks";
import { layoutPage, SIZES, type Page } from "./core/page";
import { addMarks, coverAt, diffuse, screenRegion, type Grain, type Plate, type Region } from "./core/screen";
import { buildLut, mix, overprints, separate, type Lut } from "./core/separate";
import type { FromWorker, Settings, ToWorker } from "./settings";

const send = (message: FromWorker, transfer: Transferable[] = []) =>
  (self as unknown as Worker).postMessage(message, transfer);

let photo = { pixels: new Uint8ClampedArray(4), width: 1, height: 1, version: 0 };

/** Remembers the last result for as long as its key stays the same. */
function latest<T>() {
  let key = "";
  let value: T;
  return (nextKey: string, make: () => T): T => {
    if (nextKey !== key) {
      value = make();
      key = nextKey;
    }
    return value;
  };
}
const lutCache = latest<Lut>();
const plateCache = latest<Plate[]>();
const grainCache = latest<Grain[]>();

function prepare(settings: Settings) {
  const { inks, paper, brightness, contrast, size, fill, shape, lpi } = settings;
  const inkHex = inks.map((ink) => inkById(ink.id).hex);
  const paperHex = paperById(paper).hex;
  const lutKey = [...inkHex, paperHex].join();
  const lut = lutCache(lutKey, () => buildLut(inkHex, paperHex));
  const plateKey = [lutKey, brightness, contrast, photo.version].join();
  const plates = plateCache(plateKey, () =>
    separate(photo.pixels, lut, { brightness, contrast }).map((cover) => ({
      cover,
      width: photo.width,
      height: photo.height,
    })),
  );
  const page = layoutPage(size, fill, photo.width, photo.height);
  const grain =
    shape === "grain"
      ? grainCache([plateKey, size, fill, lpi].join(), () => plates.map((plate) => diffuse(plate, page, lpi)))
      : undefined;
  return { plates, page, grain, primaries: overprints(inkHex, paperHex) };
}

const srgb = Uint8Array.from({ length: 4097 }, (_, i) => Math.round(toSrgb(i / 4096) * 255));

/** Dots smaller than this many pixels are drawn as their average color... */
const TOO_SMALL = 2.5;
/** ...and from this size on as real dots. In between the two are blended. */
const CLEAR = 4.5;

/** Simulates the print: every ink laid over the paper, with smooth edges. */
function proof(settings: Settings, region: Region, only: number | null, draft = false) {
  const { plates, page, grain, primaries } = prepare(settings);
  const { width, height, ppi } = region;
  const pixels = new Uint8ClampedArray(width * height * 4);
  const shown = plates.map((_, i) => only === null || only === i);

  // Drawing dots near the size of a pixel makes false patterns that are not in
  // the print. The eye would only see their average there, so fade to that.
  const dot = grain ? (ppi / grain[0].ppi) * CLEAR : ppi / settings.lpi;
  const t = Math.min(1, Math.max(0, (dot - TOO_SMALL) / (CLEAR - TOO_SMALL)));
  const dots = t * t * (3 - 2 * t);

  const fine = draft || dot > 12 ? 2 : width * height > 2_000_000 ? 3 : 4;
  const dense = { ...region, ppi: ppi * fine, width: width * fine, height: height * fine };
  const masks = new Uint8Array(dots > 0 ? dense.width * dense.height : 0);
  const marks = new Uint8Array(width * height);
  if (settings.marks) addMarks(marks, page, region);
  if (dots > 0) {
    plates.forEach((plate, i) => {
      if (!shown[i]) return;
      const bits = screenRegion(plate, page, screen(settings, i), dense, grain?.[i]);
      for (let n = 0; n < bits.length; n++) masks[n] |= bits[n] << i;
    });
  }
  const solid = primaries[shown.reduce((mask, on, i) => mask | (Number(on) << i), 0)];
  const cover = new Float64Array(plates.length);
  const weight = dots / (fine * fine);

  for (let y = 0; y < height; y++) {
    const py = region.y + (y + 0.5) / ppi;
    if (py < 0 || py >= page.height) continue;
    for (let x = 0; x < width; x++) {
      const px = region.x + (x + 0.5) / ppi;
      if (px < 0 || px >= page.width) continue;
      let r = 0;
      let g = 0;
      let b = 0;
      if (marks[y * width + x]) {
        [r, g, b] = solid;
      } else {
        if (dots < 1) {
          for (let i = 0; i < plates.length; i++) {
            cover[i] = shown[i] ? coverAt(plates[i], page, px, py) / 255 : 0;
          }
          const average = mix(primaries, cover, plates.length);
          r = average[0] * (1 - dots);
          g = average[1] * (1 - dots);
          b = average[2] * (1 - dots);
        }
        if (dots > 0) {
          for (let sy = 0; sy < fine; sy++) {
            const row = (y * fine + sy) * dense.width + x * fine;
            for (let sx = 0; sx < fine; sx++) {
              const color = primaries[masks[row + sx]];
              r += color[0] * weight;
              g += color[1] * weight;
              b += color[2] * weight;
            }
          }
        }
      }
      const at = (y * width + x) * 4;
      pixels[at] = srgb[(r * 4096) | 0];
      pixels[at + 1] = srgb[(g * 4096) | 0];
      pixels[at + 2] = srgb[(b * 4096) | 0];
      pixels[at + 3] = 255;
    }
  }
  return { pixels, dots };
}

const screen = (settings: Settings, ink: number) => ({
  shape: settings.shape,
  lpi: settings.lpi,
  angle: settings.inks[ink].angle,
});

async function proofFile(settings: Settings, page: Page): Promise<Uint8Array> {
  const ppi = 150;
  const width = Math.round(page.width * ppi);
  const height = Math.round(page.height * ppi);
  const canvas = new OffscreenCanvas(width, height);
  const { pixels } = proof(settings, { x: 0, y: 0, ppi, width, height }, null);
  canvas.getContext("2d")!.putImageData(new ImageData(pixels, width, height), 0, 0);
  return new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
}

function notes(settings: Settings) {
  const { inks, size, dpi, shape, lpi, marks, paper } = settings;
  return [
    "Halftone print notes",
    "",
    `Size: ${SIZES[size].name}, print at 100%`,
    `Resolution: ${dpi} dpi, 1-bit black and white`,
    `Screen: ${shape}, ${lpi} lines per inch (already in the files, so turn the printer's own screening off)`,
    `Paper: ${paperById(paper).name}`,
    `Registration marks: ${marks ? "in the middle of each margin" : "none"}`,
    "",
    "Plates, one per ink drum:",
    ...inks.map((ink, i) => {
      const angle = shape === "grain" ? "" : `, ${ink.angle} degrees`;
      return `${i + 1}. ${inkById(ink.id).name}${angle}`;
    }),
    "",
    "proof.png only simulates the result. Real ink colors will differ.",
    "",
  ].join("\r\n");
}

async function exportPlates(settings: Settings, name: string) {
  const { plates, page, grain } = prepare(settings);
  const width = Math.round(page.width * settings.dpi);
  const height = Math.round(page.height * settings.dpi);
  const files: FileEntry[] = [];

  for (const [i, plate] of plates.entries()) {
    const data = await encodePlate(
      width,
      height,
      settings.dpi,
      (y, rows) => {
        const region = { x: 0, y: y / settings.dpi, ppi: settings.dpi, width, height: rows };
        const bits = screenRegion(plate, page, screen(settings, i), region, grain?.[i]);
        if (settings.marks) addMarks(bits, page, region);
        return bits;
      },
      (done) => send({ type: "progress", done: (i + done) / plates.length }),
    );
    files.push({ name: `${i + 1}-${settings.inks[i].id}.png`, data });
  }
  files.push({ name: "proof.png", data: await proofFile(settings, page) });
  files.push({ name: "print-notes.txt", data: new TextEncoder().encode(notes(settings)) });
  const file = zip(files);
  send({ type: "exported", file, name: `${name}-halftone.zip` }, [file.buffer]);
}

self.onmessage = async ({ data }: MessageEvent<ToWorker>) => {
  if (data.type === "photo") {
    photo = { ...data, version: photo.version + 1 };
    return;
  }
  try {
    if (data.type === "preview") {
      const { pixels, dots } = proof(data.settings, data.region, data.only, data.draft);
      send({ type: "preview", pixels, dots, region: data.region }, [pixels.buffer]);
    } else {
      await exportPlates(data.settings, data.name);
    }
  } catch (error) {
    console.error(error);
    send({ type: "failed", task: data.type });
  }
};
