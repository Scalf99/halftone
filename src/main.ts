import "@fontsource-variable/instrument-sans";
import "./style.css";
import { INKS, inkById, PAPERS } from "./core/inks";
import { layoutPage, SIZES, type SizeId } from "./core/page";
import type { Region, Shape } from "./core/screen";
import { autoBrightness } from "./core/separate";
import { drawSample } from "./sample";
import { ANGLES, defaults, type FromWorker, type Settings, type ToWorker } from "./settings";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const settings: Settings = structuredClone(defaults);
const photo = { width: 1, height: 1, name: "sample" };
const MAX_INKS = 3;
/** Photos are read at this size at most. More would not survive the screen. */
const MAX_SIDE = 2400;

/* ---------- Worker ---------- */

const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
const tell = (message: ToWorker, transfer: Transferable[] = []) => worker.postMessage(message, transfer);

worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
  if (data.type === "preview") {
    frame.width = data.region.width;
    frame.height = data.region.height;
    frame.getContext("2d")!.putImageData(new ImageData(data.pixels, frame.width, frame.height), 0, 0);
    frameRegion = data.region;
    $("far").hidden = data.dots > 0.6;
    rendering = false;
    paint();
    if (waiting) render();
    else if (drafted) settled = window.setTimeout(() => request(false), 120);
  } else if (data.type === "progress") {
    exportButton.style.setProperty("--done", String(data.done));
  } else if (data.type === "exported") {
    download(new Blob([data.file], { type: "application/zip" }), data.name);
    finishExport("Exported. The zip has one plate per ink, a proof and print notes.");
  } else if (data.task === "export") {
    finishExport("The export ran out of memory. Try 300 dpi or a smaller page.");
  } else {
    rendering = false;
    status.textContent = "The preview could not be drawn. Try a smaller photo.";
  }
};

worker.onerror = () => {
  status.textContent = "Halftone could not start. Reload the page, or try a newer browser.";
};

/* ---------- Preview ---------- */

const stage = $("stage");
const view = $<HTMLCanvasElement>("view");
const ctx = view.getContext("2d")!;
const frame = document.createElement("canvas");
let frameRegion: Region | null = null;
let rendering = false;
let waiting = false;
let drafted = false;
let settled = 0;
let only: number | null = null;
/** Middle of the view in inches, and its zoom in screen pixels per inch. */
const camera = { x: 0, y: 0, ppi: 1 };
let fitted = true;

const page = () => layoutPage(settings.size, settings.fill, photo.width, photo.height);
const region = (): Region => ({
  x: camera.x - view.width / 2 / camera.ppi,
  y: camera.y - view.height / 2 / camera.ppi,
  ppi: camera.ppi,
  width: view.width,
  height: view.height,
});

function fitPpi() {
  const { width, height } = page();
  const ratio = devicePixelRatio;
  const barHeight = 76 * ratio;
  return Math.min((view.width - 48 * ratio) / width, (view.height - barHeight - 40 * ratio) / height);
}

function fit() {
  const { width, height } = page();
  camera.ppi = fitPpi();
  camera.x = width / 2;
  // The bar covers the bottom of the stage, so center in what is left.
  camera.y = height / 2 + (38 * devicePixelRatio) / 2 / camera.ppi + 4 / camera.ppi;
  fitted = true;
}

/** Draws the last finished frame at once, moved to where the camera is now. */
function paint() {
  ctx.clearRect(0, 0, view.width, view.height);
  if (!frameRegion) return;
  const now = region();
  const scale = now.ppi / frameRegion.ppi;
  ctx.drawImage(
    frame,
    (frameRegion.x - now.x) * now.ppi,
    (frameRegion.y - now.y) * now.ppi,
    frameRegion.width * scale,
    frameRegion.height * scale,
  );
}

/** Asks for a new frame. While one is being made, only the newest request waits. */
function request(draft: boolean) {
  if (rendering) {
    waiting = true;
    return;
  }
  waiting = false;
  drafted = draft;
  rendering = true;
  tell({ type: "preview", settings, region: region(), only, draft });
}

/** A quick draft right away, and a smoother frame once things stop changing. */
function render() {
  clearTimeout(settled);
  request(true);
}

function update() {
  if (fitted) fit();
  paint();
  render();
}

function zoom(factor: number, atX = view.width / 2, atY = view.height / 2) {
  const least = fitPpi() * 0.5;
  const next = Math.min(1600, Math.max(least, camera.ppi * factor));
  const before = 1 / camera.ppi - 1 / next;
  camera.x += (atX - view.width / 2) * before;
  camera.y += (atY - view.height / 2) * before;
  camera.ppi = next;
  fitted = false;
  update();
}

function pan(dx: number, dy: number) {
  const { width, height } = page();
  camera.x = Math.min(width, Math.max(0, camera.x - dx / camera.ppi));
  camera.y = Math.min(height, Math.max(0, camera.y - dy / camera.ppi));
  fitted = false;
  update();
}

new ResizeObserver(() => {
  view.width = Math.max(1, Math.round(view.clientWidth * devicePixelRatio));
  view.height = Math.max(1, Math.round(view.clientHeight * devicePixelRatio));
  update();
}).observe(view);

const inView = (event: { clientX: number; clientY: number }): [number, number] => {
  const box = view.getBoundingClientRect();
  return [(event.clientX - box.left) * devicePixelRatio, (event.clientY - box.top) * devicePixelRatio];
};
view.addEventListener(
  "wheel",
  (event) => {
    event.preventDefault();
    zoom(Math.exp(-event.deltaY * (event.deltaMode ? 0.05 : 0.0016)), ...inView(event));
  },
  { passive: false },
);

const fingers = new Map<number, [number, number]>();
view.addEventListener("pointerdown", (event) => {
  view.setPointerCapture(event.pointerId);
  fingers.set(event.pointerId, inView(event));
});
view.addEventListener("pointermove", (event) => {
  const before = fingers.get(event.pointerId);
  if (!before) return;
  const now = inView(event);
  const other = [...fingers].find(([id]) => id !== event.pointerId)?.[1];
  fingers.set(event.pointerId, now);
  if (other) {
    const spread = (point: [number, number]) => Math.hypot(point[0] - other[0], point[1] - other[1]);
    zoom(spread(now) / Math.max(1, spread(before)), (now[0] + other[0]) / 2, (now[1] + other[1]) / 2);
    pan((now[0] - before[0]) / 2, (now[1] - before[1]) / 2);
  } else {
    pan(now[0] - before[0], now[1] - before[1]);
  }
});
for (const end of ["pointerup", "pointercancel"] as const) {
  view.addEventListener(end, (event) => fingers.delete(event.pointerId));
}
view.addEventListener("keydown", (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const step = 80 * devicePixelRatio;
  const actions: Record<string, () => void> = {
    ArrowLeft: () => pan(step, 0),
    ArrowRight: () => pan(-step, 0),
    ArrowUp: () => pan(0, step),
    ArrowDown: () => pan(0, -step),
    "+": () => zoom(1.4),
    "=": () => zoom(1.4),
    "-": () => zoom(1 / 1.4),
    "0": () => refit(),
  };
  if (!actions[event.key]) return;
  event.preventDefault();
  actions[event.key]();
});
const refit = () => {
  fitted = true;
  update();
};
$("zoom-in").onclick = () => zoom(1.6);
$("zoom-out").onclick = () => zoom(1 / 1.6);
$("zoom-fit").onclick = refit;

/* ---------- Photo ---------- */

let setBrightness: (value: number) => void = () => {};

const status = $("status");

function usePhoto(source: CanvasImageSource, width: number, height: number, name: string) {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = photo.width = Math.max(1, Math.round(width * scale));
  canvas.height = photo.height = Math.max(1, Math.round(height * scale));
  const reader = canvas.getContext("2d", { willReadFrequently: true })!;
  reader.imageSmoothingQuality = "high";
  // Transparent areas become bare paper.
  reader.fillStyle = "#fff";
  reader.fillRect(0, 0, canvas.width, canvas.height);
  reader.drawImage(source, 0, 0, canvas.width, canvas.height);
  const { data } = reader.getImageData(0, 0, canvas.width, canvas.height);
  photo.name = name;
  setBrightness(autoBrightness(data));
  tell({ type: "photo", pixels: data, width: canvas.width, height: canvas.height }, [data.buffer]);
  refit();
}

async function open(file: File | undefined | null) {
  if (!file) return;
  try {
    const bitmap = await createImageBitmap(file);
    const name = file.name.replace(/\.[^.]*$/, "") || "photo";
    usePhoto(bitmap, bitmap.width, bitmap.height, name);
    bitmap.close();
    $("photo-name").textContent = `${file.name}. Brightness was set to suit it.`;
    status.textContent = "";
  } catch {
    status.textContent = `${file.name} could not be opened. Use a JPEG, PNG, WebP or AVIF.`;
  }
}

const fileInput = $<HTMLInputElement>("file");
fileInput.onchange = () => {
  void open(fileInput.files?.[0]);
  fileInput.value = "";
};
addEventListener("paste", (event) => {
  const file = [...(event.clipboardData?.files ?? [])].find((item) => item.type.startsWith("image/"));
  void open(file);
});
addEventListener("dragover", (event) => {
  event.preventDefault();
  stage.toggleAttribute("data-dropping", true);
});
addEventListener("dragleave", (event) => {
  if (!event.relatedTarget) stage.toggleAttribute("data-dropping", false);
});
addEventListener("drop", (event) => {
  event.preventDefault();
  stage.toggleAttribute("data-dropping", false);
  void open(event.dataTransfer?.files[0]);
});

/* ---------- Controls ---------- */

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: (Node | string)[]
) {
  const node = document.createElement(tag);
  Object.assign(node, props as object);
  node.append(...children);
  return node;
}

function drawPlateButtons() {
  if (only !== null && only >= settings.inks.length) only = null;
  const options: [number | null, string][] = [
    [null, "Print"],
    ...settings.inks.map((ink, i): [number, string] => [i, inkById(ink.id).name]),
  ];
  $("plates").replaceChildren(
    ...options.map(([value, label]) => {
      const button = element("button", { type: "button" }, label);
      button.setAttribute("aria-pressed", String(only === value));
      button.onclick = () => {
        only = value;
        for (const other of $("plates").children) other.setAttribute("aria-pressed", String(other === button));
        render();
      };
      return button;
    }),
  );
}

function drawInks() {
  $("inks").replaceChildren(
    ...settings.inks.map((ink, i) => {
      const swatch = element("span", { className: "swatch" });
      swatch.style.background = inkById(ink.id).hex;
      const select = element("select");
      select.setAttribute("aria-label", `Ink ${i + 1}`);
      for (const option of INKS) {
        const taken = settings.inks.some((other, n) => n !== i && other.id === option.id);
        select.append(element("option", { value: option.id, disabled: taken }, option.name));
      }
      select.value = ink.id;
      select.onchange = () => {
        ink.id = select.value;
        drawInks();
        $("inks").querySelectorAll("select")[i].focus();
        update();
      };

      const angle = element("input", { type: "number", min: "0", max: "179", value: String(ink.angle) });
      angle.setAttribute("aria-label", `Angle of ink ${i + 1} in degrees`);
      angle.disabled = settings.shape === "grain";
      angle.oninput = () => {
        if (angle.value === "" || !angle.validity.valid) return;
        ink.angle = angle.valueAsNumber;
        render();
      };
      angle.onblur = () => (angle.value = String(ink.angle));

      const remove = element("button", { type: "button", className: "remove", disabled: settings.inks.length === 1 }, "×");
      remove.setAttribute("aria-label", `Remove ink ${i + 1}`);
      remove.onclick = () => {
        settings.inks.splice(i, 1);
        drawInks();
        $("add-ink").focus();
        update();
      };
      return element("div", { className: "ink" }, swatch, select, element("span", { className: "angle" }, angle, "°"), remove);
    }),
  );
  $("add-ink").hidden = settings.inks.length >= MAX_INKS;
  drawPlateButtons();
}

$("add-ink").onclick = () => {
  const free = (id: string) => !settings.inks.some((ink) => ink.id === id);
  const id = ["blue", "fluorescent-pink", "yellow"].find(free) ?? INKS.find((ink) => free(ink.id))!.id;
  const angle = ANGLES.find((value) => !settings.inks.some((ink) => ink.angle === value)) ?? 0;
  settings.inks.push({ id, angle });
  drawInks();
  $("inks").querySelectorAll("select")[settings.inks.length - 1].focus();
  update();
};

for (const id of ["lpi", "brightness", "contrast"] as const) {
  const input = $<HTMLInputElement>(id);
  const output = input.parentElement!.querySelector("output")!;
  const show = () => {
    input.value = String(settings[id]);
    output.textContent = String(settings[id]);
  };
  show();
  if (id === "brightness") {
    setBrightness = (value) => {
      settings.brightness = value;
      show();
    };
  }
  input.oninput = () => {
    settings[id] = input.valueAsNumber;
    show();
    render();
  };
}

for (const input of $("shapes").querySelectorAll("input")) {
  input.checked = input.value === settings.shape;
  input.onchange = () => {
    settings.shape = input.value as Shape;
    drawInks();
    render();
  };
}

const sizeSelect = $<HTMLSelectElement>("size");
sizeSelect.append(...Object.entries(SIZES).map(([value, { name }]) => element("option", { value }, name)));
sizeSelect.value = settings.size;
sizeSelect.onchange = () => {
  settings.size = sizeSelect.value as SizeId;
  refit();
};
const paperSelect = $<HTMLSelectElement>("paper");
paperSelect.append(...PAPERS.map(({ id, name }) => element("option", { value: id }, name)));
paperSelect.value = settings.paper;
paperSelect.onchange = () => {
  settings.paper = paperSelect.value;
  render();
};
const dpiSelect = $<HTMLSelectElement>("dpi");
dpiSelect.value = String(settings.dpi);
dpiSelect.onchange = () => (settings.dpi = dpiSelect.value === "300" ? 300 : 600);
for (const id of ["fill", "marks"] as const) {
  const input = $<HTMLInputElement>(id);
  input.checked = settings[id];
  input.onchange = () => {
    settings[id] = input.checked;
    render();
  };
}

/* ---------- Export ---------- */

const exportButton = $<HTMLButtonElement>("export");
const exportLabel = exportButton.querySelector<HTMLElement>(".label")!;

$<HTMLFormElement>("panel").onsubmit = (event) => {
  event.preventDefault();
  if (exportButton.disabled) return;
  exportButton.disabled = true;
  exportButton.style.setProperty("--done", "0");
  exportLabel.textContent = "Exporting plates";
  status.textContent = "";
  tell({ type: "export", settings, name: photo.name });
};

function finishExport(message: string) {
  exportButton.disabled = false;
  exportButton.style.setProperty("--done", "0");
  exportLabel.textContent = "Export plates";
  status.textContent = message;
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  element("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/* ---------- Start ---------- */

drawInks();
const sample = drawSample();
usePhoto(sample, sample.width, sample.height, "sample");
