// Label maps of the interactive viewers: 8-bit grayscale PNGs whose pixel value is an index into the dataset's
// class table (255 = not annotated). Loaded per URL into small bounded caches, painted into canvases the caller
// reuses, looked up under the pointer.

export const IGNORE = 255;

/** A Map that keeps only its `limit` most recently used entries (memory stays bounded on long clips). */
class Lru {
  constructor(limit) {
    this.limit = limit;
    this.m = new Map();
  }
  get(k) {
    const v = this.m.get(k);
    if (v !== undefined) {
      this.m.delete(k);
      this.m.set(k, v);
    }
    return v;
  }
  set(k, v) {
    this.m.set(k, v);
    while (this.m.size > this.limit) this.m.delete(this.m.keys().next().value);
  }
  delete(k) {
    this.m.delete(k);
  }
  clear() {
    this.m.clear();
  }
  get size() {
    return this.m.size;
  }
}

const images = new Lru(48); // url -> Promise<HTMLImageElement>
const maps = new Lru(160); // url -> Promise<{w, h, data}> (one byte per pixel)

/** Entries held by the caches (tests check that they stay bounded). */
export function cacheStats() {
  return { images: images.size, maps: maps.size };
}

/** Forget every cached file (the viewer calls this when another clip is chosen). */
export function clearCaches() {
  images.clear();
  maps.clear();
}

export function loadImage(url) {
  let p = images.get(url);
  if (!p) {
    p = new Promise((resolve, reject) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => resolve(img);
      img.onerror = () => {
        images.delete(url);
        reject(new Error(`could not load ${url}`));
      };
      img.src = url;
    });
    images.set(url, p);
  }
  return p;
}

/**
 * Decode an 8-bit grayscale, non-interlaced PNG (the export format of the label maps) without a canvas, so that
 * browsers that add noise to canvas readback (fingerprinting protection) still get exact class indices.
 * Returns {w, h, data: Uint8Array}; throws on any other PNG flavour or when DecompressionStream is missing.
 */
export async function decodeLabelPng(url) {
  if (typeof DecompressionStream === "undefined") throw new Error("no DecompressionStream");
  const res = await fetch(url);
  if (!res.ok) throw new Error(`could not load ${url}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let pos = 8;
  let w = 0;
  let h = 0;
  const idat = [];
  while (pos + 8 <= buf.length) {
    const len = view.getUint32(pos);
    const type = String.fromCharCode(...buf.subarray(pos + 4, pos + 8));
    const body = buf.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      w = view.getUint32(pos + 8);
      h = view.getUint32(pos + 12);
      const [depth, colour, , , interlace] = body.subarray(8, 13);
      if (depth !== 8 || colour !== 0 || interlace !== 0) throw new Error("unsupported PNG");
    } else if (type === "IDAT") idat.push(body);
    else if (type === "IEND") break;
    pos += 12 + len;
  }
  const stream = new Blob(idat).stream().pipeThrough(new DecompressionStream("deflate"));
  const raw = new Uint8Array(await new Response(stream).arrayBuffer());
  const data = new Uint8Array(w * h);
  let prev = new Uint8Array(w);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (w + 1)];
    const line = raw.subarray(y * (w + 1) + 1, (y + 1) * (w + 1));
    const cur = data.subarray(y * w, (y + 1) * w);
    for (let x = 0; x < w; x++) {
      const a = x > 0 ? cur[x - 1] : 0;
      const b = prev[x];
      const c = x > 0 ? prev[x - 1] : 0;
      let v = line[x];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[x] = v & 255;
    }
    prev = cur;
  }
  return { w, h, data };
}

let readCanvas = null; // one canvas for every fallback decode

function readByCanvas(url) {
  return loadImage(url).then((img) => {
    const c = readCanvas || (readCanvas = document.createElement("canvas"));
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const rgba = ctx.getImageData(0, 0, c.width, c.height).data;
    const data = new Uint8Array(c.width * c.height);
    for (let i = 0; i < data.length; i++) data[i] = rgba[4 * i];
    return { w: c.width, h: c.height, data };
  });
}

/** A label PNG as {w, h, data: Uint8Array} (one byte per pixel): decoded directly, or through a canvas. */
export function loadLabelMap(url) {
  let p = maps.get(url);
  if (!p) {
    p = decodeLabelPng(url).catch(() => readByCanvas(url)).catch((err) => {
      maps.delete(url); // a failed request is retried next time, not cached
      throw err;
    });
    maps.set(url, p);
  }
  return p;
}

export function hexToRgb(hex) {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

const EDGE = [11, 11, 11]; // class boundaries: some benchmark colours are close (COCO-Stuff person and sky)

/** ImageData of a label map: class colours opaque, a dark pixel where the class changes to the right or below,
 * not-annotated pixels transparent. */
export function colorize(map, colors) {
  const out = new ImageData(map.w, map.h);
  const px = out.data;
  const { w, h, data } = map;
  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    if (v === IGNORE || v >= colors.length) continue;
    const x = i % w;
    const edge = (x + 1 < w && data[i + 1] !== v) || (i + w < w * h && data[i + w] !== v);
    const c = edge ? EDGE : colors[v];
    px[4 * i] = c[0];
    px[4 * i + 1] = c[1];
    px[4 * i + 2] = c[2];
    px[4 * i + 3] = 255;
  }
  return out;
}

/** Paint a label map into `canvas` (resized to the map): class colours, edges, not-annotated pixels transparent. */
export function paintOverlay(canvas, map, colors) {
  paintImageData(canvas, colorize(map, colors));
}

/** Put `img` (ImageData) into `canvas`, resizing the canvas to it first. */
export function paintImageData(canvas, img) {
  if (canvas.width !== img.width || canvas.height !== img.height) {
    canvas.width = img.width;
    canvas.height = img.height;
  }
  canvas.getContext("2d").putImageData(img, 0, 0);
}

export function labelAt(map, x, y) {
  const xi = Math.min(map.w - 1, Math.max(0, Math.floor(x)));
  const yi = Math.min(map.h - 1, Math.max(0, Math.floor(y)));
  return map.data[yi * map.w + xi];
}

/** Class name of a label value ("not annotated" for 255). */
export function className(classes, v) {
  return v === IGNORE || v >= classes.length ? "not annotated" : classes[v].name;
}

/** Sorted class indices present in a map (255 left out). */
export function presentClasses(map) {
  const seen = new Uint8Array(256);
  for (let i = 0; i < map.data.length; i++) seen[map.data[i]] = 1;
  const out = [];
  for (let v = 0; v < IGNORE; v++) if (seen[v]) out.push(v);
  return out;
}
