# Halftone

Turn a photo into print-ready plates for a risograph. Everything runs in your browser and nothing is uploaded.

![The Halftone editor with a two-ink print of a sphere and a cone](docs/editor.png)

A risograph prints one ink at a time from pure black-and-white artwork. Halftone works out how much of each ink a photo needs, turns that into dots, lines, diamonds or grain, and exports one file per ink.

## What it does

- Separates a photo into one, two or three riso inks, chosen by how the overprinted result will look.
- Screens each ink at its own angle, from 8 to 85 lines per inch.
- Lays the photo out on A5, A4, A3, Letter or Tabloid, inside the margin a risograph cannot print.
- Exports a zip with a true 1-bit PNG per ink at 300 or 600 dpi, a color proof and print notes.
- Adds registration marks for lining up the inks.

## Use it

1. Open, drop or paste a photo.
2. Pick your inks and a screen. Scroll to zoom in on the dots, drag to move around.
3. Press **Export plates**, and print the files at 100% with the printer's own screening turned off.

Ink colors on screen are approximations. Run a test print before a large edition.

## Run it locally

Node.js 22.12 or newer is required.

```bash
npm install
npm run dev
```

`npm test` checks the engine, `npm run build` writes the finished site to `dist`. It is a static site that works on any host.

## How it works

| File | Job |
| --- | --- |
| `src/core/separate.ts` | Predicts the color of every ink combination and searches, in Oklab, for the coverages closest to each photo color |
| `src/core/screen.ts` | Turns coverage into dots with ranked threshold cells, so 30% coverage inks exactly 30% of the area. Grain uses error diffusion |
| `src/core/files.ts` | Writes 1-bit PNGs strip by strip, and the zip, without any library |
| `src/worker.ts` | Runs all of this off the main thread |
| `src/main.ts` | The editor |

The preview and the export use the same screening code, so the dots you zoom in on are the dots you print.

The published page also carries a content security policy that forbids network connections, so the browser itself keeps photos on your device.
