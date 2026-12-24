import type { SizeId } from "./core/page";
import type { Region, Shape } from "./core/screen";

export type InkSetting = { id: string; angle: number };

export type Settings = {
  inks: InkSetting[];
  paper: string;
  shape: Shape;
  lpi: number;
  brightness: number;
  contrast: number;
  size: SizeId;
  fill: boolean;
  marks: boolean;
  dpi: 300 | 600;
};

/** Angles far apart keep overlapping screens from forming a moiré pattern. */
export const ANGLES = [45, 75, 15];

export const defaults: Settings = {
  inks: [
    { id: "blue", angle: ANGLES[0] },
    { id: "fluorescent-pink", angle: ANGLES[1] },
  ],
  paper: "white",
  shape: "round",
  lpi: 20,
  brightness: 0,
  contrast: 0,
  size: "a5",
  fill: false,
  marks: true,
  dpi: 600,
};

export type ToWorker =
  | { type: "photo"; pixels: Uint8ClampedArray<ArrayBuffer>; width: number; height: number }
  /** `only` shows a single ink by its position, or all of them when null. */
  | { type: "preview"; settings: Settings; region: Region; only: number | null; draft: boolean }
  | { type: "export"; settings: Settings; name: string };

export type FromWorker =
  | { type: "preview"; pixels: Uint8ClampedArray<ArrayBuffer>; region: Region; dots: number }
  | { type: "progress"; done: number }
  | { type: "exported"; file: Uint8Array<ArrayBuffer>; name: string }
  | { type: "failed"; task: "preview" | "export" };
