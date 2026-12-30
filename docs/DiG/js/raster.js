// Colour helpers of the viewers: the jet map of the paper's CAM figures (the same points as the build's
// viz.JET_SAMPLES, so the page and the videos agree) and ImageData of 8-bit maps decoded by labelmap.js.

const POINTS = [[0, [0, 0, 128]], [32, [0, 0, 255]], [96, [0, 255, 255]], [160, [255, 255, 0]], [224, [255, 0, 0]],
                [255, [128, 0, 0]]];
const LUT = new Uint8ClampedArray(256 * 3);
for (let v = 0; v < 256; v++) {
  let i = 0;
  while (i < POINTS.length - 2 && v > POINTS[i + 1][0]) i++;
  const [x0, c0] = POINTS[i];
  const [x1, c1] = POINTS[i + 1];
  const f = (v - x0) / (x1 - x0);
  for (let k = 0; k < 3; k++) LUT[3 * v + k] = Math.round(c0[k] + f * (c1[k] - c0[k]));
}

/** Jet colour of a grey level 0-255. */
export function jetRGB(v) {
  const i = Math.max(0, Math.min(255, Math.round(v)));
  return [LUT[3 * i], LUT[3 * i + 1], LUT[3 * i + 2]];
}

/** Opaque jet ImageData of {w, h, data} (or of a w x h slice of `data` starting at `offset`). */
export function heatImage(map, offset = 0, w = map.w, h = map.h) {
  const out = new ImageData(w, h);
  const px = out.data;
  for (let i = 0; i < w * h; i++) {
    const v = map.data[offset + i];
    px[4 * i] = LUT[3 * v];
    px[4 * i + 1] = LUT[3 * v + 1];
    px[4 * i + 2] = LUT[3 * v + 2];
    px[4 * i + 3] = 255;
  }
  return out;
}

/** ImageData of a label map in `colors` ([r, g, b] per value); 255 stays transparent. With `highlight` >= 0 the
 * other labels are drawn faint. */
export function labelImage(map, colors, highlight = -1) {
  const out = new ImageData(map.w, map.h);
  const px = out.data;
  for (let i = 0; i < map.data.length; i++) {
    const v = map.data[i];
    if (v === 255 || v >= colors.length) continue;
    const c = colors[v];
    px[4 * i] = c[0];
    px[4 * i + 1] = c[1];
    px[4 * i + 2] = c[2];
    px[4 * i + 3] = highlight < 0 || v === highlight ? 255 : 40;
  }
  return out;
}

/** An offscreen canvas holding `imageData`. */
export function toCanvas(imageData) {
  const c = document.createElement("canvas");
  c.width = imageData.width;
  c.height = imageData.height;
  c.getContext("2d").putImageData(imageData, 0, 0);
  return c;
}

/** Draw `src` over the whole w x h target, interpolated (smooth) or blocky. */
export function drawOver(ctx, src, w, h, alpha, smooth) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.imageSmoothingEnabled = smooth;
  ctx.drawImage(src, 0, 0, w, h);
  ctx.restore();
}
