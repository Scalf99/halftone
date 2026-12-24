export const SIZES = {
  a5: { name: "A5", width: 5.827, height: 8.268 },
  a4: { name: "A4", width: 8.268, height: 11.693 },
  a3: { name: "A3", width: 11.693, height: 16.535 },
  letter: { name: "Letter", width: 8.5, height: 11 },
  tabloid: { name: "Tabloid", width: 11, height: 17 },
};
export type SizeId = keyof typeof SIZES;

/** Risographs cannot print to the edge of the sheet. In inches (10 mm). */
export const MARGIN = 0.394;

export type Box = { x: number; y: number; width: number; height: number };
/** All measurements in inches. `image` can reach past `area`, which crops it. */
export type Page = { width: number; height: number; area: Box; image: Box };

export function layoutPage(size: SizeId, fill: boolean, imageWidth: number, imageHeight: number): Page {
  const { width: short, height: long } = SIZES[size];
  const landscape = imageWidth > imageHeight;
  const width = landscape ? long : short;
  const height = landscape ? short : long;
  const room = { width: width - MARGIN * 2, height: height - MARGIN * 2 };
  const across = room.width / imageWidth;
  const down = room.height / imageHeight;
  const scale = fill ? Math.max(across, down) : Math.min(across, down);
  const image = {
    x: (width - imageWidth * scale) / 2,
    y: (height - imageHeight * scale) / 2,
    width: imageWidth * scale,
    height: imageHeight * scale,
  };
  const area = fill ? { x: MARGIN, y: MARGIN, ...room } : image;
  return { width, height, area, image };
}
