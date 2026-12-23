/** Decodes a sheet away from the main thread and cuts it into strips small enough to upload within one frame. */
export interface DecodeRequest { id: number; url: string; /** Return strips for the GPU. */ pixels: boolean; /** Return the solid pixels for hit tests. */ mask: boolean }
export interface DecodedStrip { bitmap: ImageBitmap; /** Distance from the bottom of the sheet, as WebGL counts rows. */ y: number }
export type DecodeResult =
  | { id: number; ok: true; width: number; height: number; strips: DecodedStrip[]; mask?: Uint8Array<ArrayBuffer> }
  | { id: number; ok: false };

const STRIP_PIXELS = 1 << 20;
/** Alpha above this counts as solid for the pointer, the same threshold as ArtRuntime.contains. */
const SOLID_ALPHA = 32;
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<DecodeRequest>) => void) | null;
  postMessage(message: DecodeResult, transfer?: Transferable[]): void;
};

async function decode({ id, url, mask, pixels: wanted }: DecodeRequest): Promise<void> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} for ${url}`);
  const sheet = await createImageBitmap(await response.blob());
  const { width, height } = sheet, rows = Math.max(1, Math.floor(STRIP_PIXELS / width));
  const strips: DecodedStrip[] = [], solid = mask ? new Uint8Array(Math.ceil(width * height / 8)) : undefined;
  const pen = mask ? new OffscreenCanvas(width, rows).getContext('2d', { willReadFrequently: true }) : null;
  if (mask && !pen) throw new Error('No canvas for the hit mask');
  for (let top = 0; top < height; top += rows) {
    const count = Math.min(rows, height - top);
    // WebGL ignores its flip and premultiply settings for bitmaps, so both happen here.
    if (wanted) {
      const bitmap = await createImageBitmap(sheet, 0, top, width, count, { imageOrientation: 'flipY', premultiplyAlpha: 'premultiply' });
      strips.push({ bitmap, y: height - top - count });
    }
    if (!pen || !solid) continue;
    pen.clearRect(0, 0, width, rows);
    pen.drawImage(sheet, 0, top, width, count, 0, 0, width, count);
    const pixels = pen.getImageData(0, 0, width, count).data;
    for (let i = 0, bit = top * width; i < width * count; i++, bit++) if (pixels[i * 4 + 3] > SOLID_ALPHA) solid[bit >> 3] |= 1 << (bit & 7);
  }
  sheet.close();
  scope.postMessage({ id, ok: true, width, height, strips, mask: solid }, [...strips.map(strip => strip.bitmap), ...solid ? [solid.buffer] : []]);
}

// One sheet at a time keeps the peak memory to a single decoded image.
let queue = Promise.resolve();
scope.onmessage = event => {
  queue = queue.then(() => decode(event.data)).catch(error => {
    console.warn('Could not decode artwork in the background.', error);
    scope.postMessage({ id: event.data.id, ok: false });
  });
};
