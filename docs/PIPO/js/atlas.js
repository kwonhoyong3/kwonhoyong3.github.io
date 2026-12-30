// TexturePacker sprite atlases (the Burrito sprites of TALENTS, MIT).
// The page ships compact atlases written by PIPO_build/export.py copy_sprites (PNG sheets unchanged).

const bare = (name) => name.replace(/\.png$/i, "");
const rect = (f) => (Array.isArray(f) ? { x: f[0], y: f[1], w: f[2], h: f[3] } : { x: f.x, y: f.y, w: f.w, h: f.h });

/** Frame name (without extension) -> {x, y, w, h}. Reads the page's compact atlas ({frames: {name: [x, y, w, h]}})
 *  and TexturePacker's object or array form. */
export function parseFrames(json) {
  const frames = new Map();
  if (Array.isArray(json.frames)) for (const f of json.frames) frames.set(bare(f.filename), rect(f.frame));
  else for (const [name, f] of Object.entries(json.frames)) frames.set(bare(name), rect(Array.isArray(f) ? f : f.frame));
  return frames;
}

export class Atlas {
  constructor(image, frames) {
    this.image = image;
    this.frames = frames;
  }

  has(frame) {
    return this.frames.has(frame);
  }

  rect(frame) {
    return this.frames.get(frame);
  }
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`cannot load ${src}`));
    img.src = src;
  });
}

export async function loadAtlas(base, name) {
  const [json, image] = await Promise.all([
    fetch(`${base}${name}.json`).then((r) => {
      if (!r.ok) throw new Error(`${name}.json: HTTP ${r.status}`);
      return r.json();
    }),
    loadImage(`${base}${name}.png`),
  ]);
  return new Atlas(image, parseFrames(json));
}
