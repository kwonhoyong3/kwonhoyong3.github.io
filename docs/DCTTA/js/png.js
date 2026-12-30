// The exact pixel values of the examples' 8-bit grayscale mask PNGs (SAM 0/255, DC-TTA's unit labels), decoded
// from the file's bytes rather than through a canvas: browsers with fingerprinting protection add noise to canvas
// readback, which would silently change the masks and the unit colours.
// Grayscale, 8 bits, not interlaced (what Pillow writes for mode "L"); anything else is refused.
export async function decodeGrayPng(bytes) {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 8 || sig.some((v, i) => bytes[i] !== v)) throw new Error("not a PNG");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let w = 0, h = 0, off = 8;
  const idat = [];
  while (off + 8 <= bytes.length) {
    const len = dv.getUint32(off);
    const type = String.fromCharCode(...bytes.subarray(off + 4, off + 8));
    const body = bytes.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") {
      w = dv.getUint32(off + 8);
      h = dv.getUint32(off + 12);
      const [depth, colour, , , interlace] = body.subarray(8, 13);
      if (depth !== 8 || colour !== 0 || interlace !== 0) throw new Error("not an 8-bit grayscale PNG");
    } else if (type === "IDAT") {
      idat.push(body);
    } else if (type === "IEND") {
      break;
    }
    off += 12 + len;
  }
  if (!w || !h || !idat.length) throw new Error("incomplete PNG");
  const stream = new Blob(idat).stream().pipeThrough(new DecompressionStream("deflate"));
  const raw = new Uint8Array(await new Response(stream).arrayBuffer());
  if (raw.length < h * (w + 1)) throw new Error("truncated PNG");
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (w + 1)];
    const line = raw.subarray(y * (w + 1) + 1, (y + 1) * (w + 1));
    const cur = out.subarray(y * w, (y + 1) * w);
    const up = y ? out.subarray((y - 1) * w, y * w) : null;
    for (let x = 0; x < w; x++) {
      const a = x ? cur[x - 1] : 0, b = up ? up[x] : 0, c = x && up ? up[x - 1] : 0;
      let pred;
      if (f === 0) pred = 0;
      else if (f === 1) pred = a;
      else if (f === 2) pred = b;
      else if (f === 3) pred = (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else throw new Error(`bad PNG filter ${f}`);
      cur[x] = (line[x] + pred) & 255;
    }
  }
  return { w, h, data: out };
}
