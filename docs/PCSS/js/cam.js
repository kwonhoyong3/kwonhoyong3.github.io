// Maps of the two viewers: 8-bit grayscale PNGs, either a CAM (round(255 · CAM)) or a label map (the class index,
// 0 background, 255 boundary / not annotated). They are decoded from their bytes, never through a canvas, so every
// value is exact, and drawn over their image with a 256-entry colour table: the page's jet for CAMs (the table of
// the hero video), the PASCAL VOC palette for labels.

export const VOID = 255;
const images = new Map(); // url -> Promise<HTMLImageElement>
const grays = new Map(); // url -> Promise<{w, h, data}>
const tinted = new WeakMap(); // map -> Map(table -> canvas of the coloured map)

export function loadImage(url) {
  if (!images.has(url)) {
    images.set(
      url,
      new Promise((resolve, reject) => {
        const img = new Image();
        img.decoding = "async";
        img.onload = () => resolve(img);
        img.onerror = () => {
          images.delete(url); // a failed request is retried next time, not cached
          reject(new Error(`could not load ${url}`));
        };
        img.src = url;
      }),
    );
  }
  return images.get(url);
}

/**
 * Decode an 8-bit grayscale, non-interlaced PNG (the export format of the maps) without a canvas: no colour
 * management, and no noise from browsers that perturb canvas readback (fingerprinting protection).
 * Returns {w, h, data: Uint8Array}; throws on any other PNG flavour or when DecompressionStream is missing.
 */
export async function decodeGrayPng(url) {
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

/** Fallback for browsers without DecompressionStream: the red channel of a canvas readback. */
function readByCanvas(url) {
  return loadImage(url).then((img) => {
    const c = document.createElement("canvas");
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

/** The grayscale PNG at `url` as {w, h, data: Uint8Array} (one byte per pixel), loaded once per URL. */
export function loadGray(url) {
  if (!grays.has(url)) {
    grays.set(
      url,
      decodeGrayPng(url)
        .catch(() => readByCanvas(url))
        .catch((err) => {
          grays.delete(url);
          throw err;
        }),
    );
  }
  return grays.get(url);
}

/** The value of `map` at the point (x, y) in map pixels, clamped to the map. */
export function valueAt(map, x, y) {
  const xi = Math.min(map.w - 1, Math.max(0, Math.floor(x)));
  const yi = Math.min(map.h - 1, Math.max(0, Math.floor(y)));
  return map.data[yi * map.w + xi];
}

/** The colour table of label maps: class k (1…) in the palette, background (0) left empty so the image shows through,
 * 255 (boundary, not annotated) in the void colour. */
export function labelTable(palette, voidColor) {
  const table = new Array(256).fill(null);
  palette.forEach((c, k) => {
    if (k > 0) table[k] = c;
  });
  table[VOID] = voidColor;
  return table;
}

/** A canvas with `map` coloured by `table` (opaque; empty table entries transparent), made once per map and table. */
function tint(map, table) {
  let byTable = tinted.get(map);
  if (!byTable) tinted.set(map, (byTable = new Map()));
  if (!byTable.has(table)) {
    const out = new ImageData(map.w, map.h);
    const px = out.data;
    for (let i = 0; i < map.data.length; i++) {
      const c = table[map.data[i]];
      if (!c) continue;
      px[4 * i] = c[0];
      px[4 * i + 1] = c[1];
      px[4 * i + 2] = c[2];
      px[4 * i + 3] = 255;
    }
    const canvas = document.createElement("canvas");
    canvas.width = map.w;
    canvas.height = map.h;
    canvas.getContext("2d").putImageData(out, 0, 0);
    byTable.set(table, canvas);
  }
  return byTable.get(table);
}

/**
 * Draw `image` at the map's size and `map` coloured by `table` over it at opacity `alpha`:
 * (1 − alpha) · image + alpha · table[value], as the hero video blends its CAMs; empty entries keep the image.
 * Draws inside the context's current clip.
 */
export function overlay(ctx, image, map, table, alpha) {
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.drawImage(image, 0, 0, map.w, map.h);
  ctx.globalAlpha = alpha;
  ctx.drawImage(tint(map, table), 0, 0);
  ctx.restore();
}

/** The colour bar of CAM M: the table from 0 to 1 with its ends labelled. */
export function colourBar(table, label = "CAM M") {
  const ramp = document.createElement("canvas");
  ramp.className = "page-cbar__ramp";
  ramp.width = table.length;
  ramp.height = 1;
  const img = new ImageData(table.length, 1);
  table.forEach((c, i) => img.data.set([c[0], c[1], c[2], 255], 4 * i));
  ramp.getContext("2d").putImageData(img, 0, 0);
  const el = document.createElement("div");
  el.className = "page-cbar";
  el.setAttribute("role", "img");
  el.setAttribute("aria-label", `Colour scale of ${label}: dark blue 0, dark red 1`);
  const span = (cls, text) => {
    const s = document.createElement("span");
    if (cls) s.className = cls;
    s.textContent = text;
    return s;
  };
  el.append(span("page-cbar__label", label), span("", "0"), ramp, span("", "1"));
  return el;
}
