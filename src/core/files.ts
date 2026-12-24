type Bytes = Uint8Array<ArrayBuffer>;

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = crcTable[(c ^ data[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function join(parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const text = (value: string) => new TextEncoder().encode(value);

function chunk(type: string, body: Uint8Array): Bytes {
  const out = new Uint8Array(body.length + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, body.length);
  out.set(text(type), 4);
  out.set(body, 8);
  view.setUint32(body.length + 8, crc32(out.subarray(4, body.length + 8)));
  return out;
}

/**
 * Writes a true 1-bit PNG, tagged with its print resolution. Rows are produced
 * and compressed strip by strip, so a 600 dpi A3 plate never sits in memory
 * uncompressed and no canvas size limit applies.
 */
export async function encodePlate(
  width: number,
  height: number,
  dpi: number,
  strip: (y: number, rows: number) => Uint8Array,
  onProgress?: (done: number) => void,
): Promise<Bytes> {
  const compressor = new CompressionStream("deflate");
  const compressed = new Response(compressor.readable).arrayBuffer();
  const writer = compressor.writable.getWriter();
  const stride = Math.ceil(width / 8);
  const STRIP = 128;

  for (let y = 0; y < height; y += STRIP) {
    const rows = Math.min(STRIP, height - y);
    const bits = strip(y, rows);
    const packed = new Uint8Array(rows * (stride + 1));
    for (let r = 0; r < rows; r++) {
      const start = r * (stride + 1) + 1; // the byte before is the row's filter type, 0
      packed.fill(255, start, start + stride);
      for (let x = 0; x < width; x++) {
        if (bits[r * width + x]) packed[start + (x >> 3)] &= ~(128 >> (x & 7));
      }
    }
    await writer.write(packed);
    onProgress?.((y + rows) / height);
  }
  await writer.close();

  const header = new Uint8Array(13);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(0, width);
  headerView.setUint32(4, height);
  header[8] = 1; // bits per pixel; color type 0 (grayscale) and the rest stay 0
  const density = new Uint8Array(9);
  const densityView = new DataView(density.buffer);
  densityView.setUint32(0, Math.round(dpi / 0.0254));
  densityView.setUint32(4, Math.round(dpi / 0.0254));
  density[8] = 1; // per meter

  return join([
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("pHYs", density),
    chunk("IDAT", new Uint8Array(await compressed)),
    chunk("IEND", new Uint8Array()),
  ]);
}

export type FileEntry = { name: string; data: Uint8Array };

/** A plain zip. Nothing is compressed again, since PNGs already are. */
export function zip(files: FileEntry[], date = new Date()): Bytes {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const locals: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const name = text(file.name);
    const shared = new Uint8Array(26);
    const view = new DataView(shared.buffer);
    view.setUint16(0, 20, true); // version needed
    view.setUint16(2, 0x0800, true); // names are UTF-8
    view.setUint16(6, time, true);
    view.setUint16(8, day, true);
    view.setUint32(10, crc32(file.data), true);
    view.setUint32(14, file.data.length, true);
    view.setUint32(18, file.data.length, true);
    view.setUint16(22, name.length, true);

    const position = new Uint8Array(14);
    new DataView(position.buffer).setUint32(10, offset, true);
    locals.push(new Uint8Array([80, 75, 3, 4]), shared, name, file.data);
    directory.push(new Uint8Array([80, 75, 1, 2, 20, 0]), shared, position, name);
    offset += 30 + name.length + file.data.length;
  }

  const index = join(directory);
  const end = new Uint8Array(22);
  const view = new DataView(end.buffer);
  end.set([80, 75, 5, 6]);
  view.setUint16(8, files.length, true);
  view.setUint16(10, files.length, true);
  view.setUint32(12, index.length, true);
  view.setUint32(16, offset, true);
  return join([...locals, index, end]);
}
