// CAM and label drawing for "Explore the CAMs": a CAM (8-bit, 0..255 = 0..1) is coloured with the jet table of
// data/examples.json and blended over the image, out = (1 - a) * image + a * jet[cam], as in the hero video.

/** ImageData: the image with the CAM blended at opacity `alpha` (0..1). */
export function blendCam(img, cam, jet, alpha) {
  const out = new ImageData(img.width, img.height);
  const s = img.data;
  const d = out.data;
  for (let i = 0; i < cam.length; i++) {
    const c = jet[cam[i]];
    d[4 * i] = Math.round((1 - alpha) * s[4 * i] + alpha * c[0]);
    d[4 * i + 1] = Math.round((1 - alpha) * s[4 * i + 1] + alpha * c[1]);
    d[4 * i + 2] = Math.round((1 - alpha) * s[4 * i + 2] + alpha * c[2]);
    d[4 * i + 3] = 255;
  }
  return out;
}

/** ImageData: label colours blended at `alpha`; label 255 (not annotated) and values outside `colors` stay plain. */
export function blendLabels(img, labels, colors, alpha) {
  const out = new ImageData(new Uint8ClampedArray(img.data), img.width, img.height);
  const d = out.data;
  for (let i = 0; i < labels.length; i++) {
    const c = colors[labels[i]];
    if (!c) continue;
    for (let k = 0; k < 3; k++) d[4 * i + k] = Math.round((1 - alpha) * d[4 * i + k] + alpha * c[k]);
  }
  return out;
}

/** ImageData: the image faded toward `rgb` by `amount` (the baseline has no background token). */
export function wash(img, rgb, amount) {
  const out = new ImageData(new Uint8ClampedArray(img.data), img.width, img.height);
  const d = out.data;
  for (let i = 0; i < d.length; i += 4) {
    for (let k = 0; k < 3; k++) d[i + k] = Math.round((1 - amount) * d[i + k] + amount * rgb[k]);
  }
  return out;
}

/** 1 where a 4-neighbour has another label; with `cls`, only the border pixels of that class. */
export function outline(labels, w, h, cls = null) {
  const m = new Uint8Array(labels.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const v = labels[i];
      if (cls !== null && v !== cls) continue;
      if ((x + 1 < w && labels[i + 1] !== v) || (x > 0 && labels[i - 1] !== v) ||
          (y + 1 < h && labels[i + w] !== v) || (y > 0 && labels[i - w] !== v)) m[i] = 1;
    }
  }
  return m;
}

/** ImageData with the masked pixels set to `rgb`. */
export function drawOutline(img, mask, rgb) {
  const out = new ImageData(new Uint8ClampedArray(img.data), img.width, img.height);
  const d = out.data;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    d[4 * i] = rgb[0];
    d[4 * i + 1] = rgb[1];
    d[4 * i + 2] = rgb[2];
  }
  return out;
}
