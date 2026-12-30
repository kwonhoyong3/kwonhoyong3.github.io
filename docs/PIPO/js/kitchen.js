// Frame names are the atlas names without their extension (see atlas.js).
// Plain-canvas Burrito kitchen: a port of the human study's Phaser renderer (burrito_graphics.js), plus the fog of
// a 7x7 view and the Location Belief over 2x2-tile cells (spec §5.3, §5.4). Pure draw-list builders are separate
// from painting so they can be tested without a canvas.

export const EGO_COLOR = "red"; // paper Fig. 1: the ego (our method) wears a red hat
export const PARTNER_COLOR = "blue";
export const BELIEF_COLOR = [98, 80, 214]; // #6250d6, distinct from the hats and the warm sprites
export const LAYER = { terrain: 0, object: 1, chef: 2, held: 3, overlay: 4, timer: 5 };

const DIRECTION = { "0,-1": "NORTH", "0,1": "SOUTH", "1,0": "EAST", "-1,0": "WEST" };

export const TERRAIN_TO_FRAME = {
  " ": "floor", X: "counter", S: "deliver", P: "pot", D: "dishes", G: "grill",
  B: "cutting_board", W: "sink", M: "meat", Z: "mushrooms", R: "rice", T: "tortillas",
  U: "trash",
};

export const OBJECT_TO_FRAME = {
  meat: "meat", mushroom: "mushroom", rice: "rice", tortilla: "tortilla",
  dirty_plate: "dirty_plate", clean_plate: "clean_plate", fire_ext: "fire_ext", charcoal: "charcoal",
  "charcoal-plate": "charcoal", charcoal_grill: "charcoal_grill", charcoal_pot: "charcoal_pot",
  charcoal_rice: "charcoal_rice", chopped_meat: "chopped_meat", chopped_steak: "chopped_steak",
  chopped_mushroom: "chopped_mushroom", boiled_rice: "boiled_rice", fried_mushroom: "fried_mushroom",
  "boiled_rice-plate": "boiled_rice-plate", "tortilla-plate": "tortilla-plate",
  "fried_mushroom-plate": "fried_mushroom-plate", "chopped_steak-plate": "chopped_steak-plate",
  "boiled_rice-tortilla-plate": "boiled_rice-tortilla-plate",
  "chopped_steak-tortilla-plate": "chopped_steak-tortilla-plate",
  "fried_mushroom-tortilla-plate": "fried_mushroom-tortilla-plate",
  "chopped_steak-boiled_rice-plate": "chopped_steak-boiled_rice-plate",
  "fried_mushroom-boiled_rice-plate": "fried_mushroom-boiled_rice-plate",
  steak_burrito: "steak_burrito", steak_burrito_dish: "steak_burrito_dish",
  mushroom_burrito: "mushroom_burrito", mushroom_burrito_dish: "mushroom_burrito_dish",
};

const COMMON_HELD = {
  mushroom: "mushroom", rice: "rice", tortilla: "tortilla", dirty_plate: "dirty_plate", clean_plate: "clean_plate",
  chopped_meat: "chopped_meat", chopped_mushroom: "chopped_mushroom", chopped_steak: "chopped_steak",
  "boiled_rice-tortilla-plate": "rice-tortilla-plate",
};
const SIDE_HELD = {
  ...COMMON_HELD, "chopped_steak-plate": "chopped_steak-plate", fried_mushroom: "fried_mushroom",
  "fried_mushroom-tortilla-plate": "fried_mushroom-tortilla-plate", "tortilla-plate": "tortilla-plate",
};
// Direction-aware held-object -> chef sprite suffix (the atlas names differ per direction).
export const HELD_TO_CHEF_SUFFIX_BY_DIR = {
  NORTH: {
    ...COMMON_HELD, "chopped_steak-plate": "chopped_steak-plate",
    "chopped_steak-tortilla-plate": "chopped_steak-tortilla-plate", fried_mushroom: "cooked-mushroom",
    "fried_mushroom-plate": "cooked-mushroom-plate", steak_burrito_dish: "steak_burrito-dish",
    steak_burrito: "steak_burrito-dish", mushroom_burrito_dish: "mushroom_burrito-dish",
    mushroom_burrito: "mushroom_burrito-dish",
  },
  SOUTH: {
    ...COMMON_HELD, "chopped_steak-tortilla-plate": "chopped_steak-tortilla-dish", fried_mushroom: "fried_mushroom",
    "fried_mushroom-plate": "fried_mushroom-plate", steak_burrito_dish: "steak_burrito", steak_burrito: "steak_burrito",
    mushroom_burrito_dish: "mushroom_burrito", mushroom_burrito: "mushroom_burrito",
  },
  EAST: { ...SIDE_HELD },
  WEST: { ...SIDE_HELD },
};

/** The chef frame for a direction, held object and hat colour; items without a combined frame become an overlay. */
export function chefFrame(dir, heldName, color, hasChef) {
  const suffix = (HELD_TO_CHEF_SUFFIX_BY_DIR[dir] || {})[heldName];
  if (suffix) {
    const frame = `chef-${dir}-${suffix}-${color}`;
    if (hasChef(frame)) return { frame, overlay: null };
  }
  return { frame: `chef-${dir}-${color}`, overlay: heldName ? OBJECT_TO_FRAME[heldName] || null : null };
}

function cookingItems(obj, x, y) {
  const tick = obj.cooking_tick ?? obj._cooking_tick;
  const cookTime = obj.cook_time;
  if (tick === undefined || tick === null || cookTime === undefined || cookTime === null || cookTime <= 0) return [];
  if (tick < 0) return [];
  const t = LAYER.timer;
  const text = (s, color, dy) => ({ kind: "text", col: x, row: y, text: s, color, dy, layer: t });
  const bar = (value, color) => ({ kind: "bar", col: x, row: y, value, color, layer: t });
  const out = [];
  if (obj.is_burnt) {
    out.push(text("BURNT", "#ff0000", 0.15));
  } else if (obj.is_ready) {
    const waitTime = obj.waiting_time || 0;
    const warnTime = obj.warn_time || 0;
    const total = waitTime + warnTime;
    const current = Math.min(obj.waiting_tick || 0, waitTime) + Math.max(0, obj.warning_tick || 0);
    if (total > 0 && current > 0) {
      const p = Math.min(current / total, 1);
      const color = p < 0.3 ? "#44dd44" : p < 0.6 ? "#ffcc00" : p < 0.85 ? "#ff8800" : "#ff2200";
      out.push(bar(p, color), text(obj.is_warning ? "BURNING!" : "DONE", obj.is_warning ? "#ff4400" : "#00ff00", 0.22));
    } else {
      out.push(text("DONE", "#00ff00", 0.15));
    }
  } else if (obj.is_cooking) {
    const p = Math.min(tick / cookTime, 1);
    out.push(bar(p, p < 0.7 ? "#ffcc00" : "#ff8800"), text(`${tick}/${cookTime}`, "#ffffff", 0.22));
  }
  if (obj.rinse_count !== undefined && obj.rinse_total !== undefined && obj.rinse_count >= 0 && obj.rinse_total > 0
      && !obj.is_ready) {
    out.push(bar(Math.min(obj.rinse_count / obj.rinse_total, 1), "#44aaff"),
      text(`${obj.rinse_count}/${obj.rinse_total}`, "#44aaff", 0.22));
  }
  return out;
}

/** Everything to draw for one state, sorted by layer. Positions are tile columns and rows. */
export function drawList(terrain, state, { egoIndex = 0, hasChef = () => false } = {}) {
  const items = [];
  terrain.forEach((line, row) => {
    for (let col = 0; col < line.length; col++) {
      const ch = line[col];
      const frame = ch === "1" || ch === "2" || ch === " " ? "floor" : TERRAIN_TO_FRAME[ch] || "counter";
      items.push({ sheet: "objects", frame, col, row, layer: LAYER.terrain });
    }
  });
  for (const obj of state.objects || []) {
    if (!obj || !obj.position) continue;
    const [x, y] = obj.position;
    const name = obj.name || "";
    const ground = (terrain[y] && terrain[y][x]) || " ";
    let frame;
    if (name === "charcoal") frame = ground === "G" ? "charcoal_grill" : ground === "P" ? "charcoal_pot" : "charcoal";
    else frame = OBJECT_TO_FRAME[name] || "counter";
    items.push({ sheet: "objects", frame, col: x, row: y, layer: LAYER.object });
    let over = null;
    if (obj.is_burnt && !name.includes("charcoal")) over = ground === "G" ? "burning_grill" : ground === "P" ? "burning_pot" : null;
    else if (obj.is_warning) over = ground === "G" ? "warning_grill" : ground === "P" ? "warning_pot" : null;
    if (over) items.push({ sheet: "objects", frame: over, col: x, row: y, layer: LAYER.overlay });
    items.push(...cookingItems(obj, x, y));
  }
  (state.players || []).forEach((p, i) => {
    const [x, y] = p.position;
    const dir = DIRECTION[p.orientation.toString()] || "SOUTH";
    const held = p.held_object && p.held_object.name ? p.held_object.name : null;
    const { frame, overlay } = chefFrame(dir, held, i === egoIndex ? EGO_COLOR : PARTNER_COLOR, hasChef);
    items.push({ sheet: "chefs", frame, col: x, row: y, layer: LAYER.chef, player: i });
    if (overlay) items.push({ sheet: "objects", frame: overlay, col: x, row: y, layer: LAYER.held, size: 0.5, dx: 0.25, dy: 0.4 });
  });
  return items.sort((a, b) => a.layer - b.layer);
}

/** Tiles outside the (2 radius + 1)-square window centred on the ego. */
export function fogCells(ego, radius, cols, rows) {
  const out = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) if (Math.max(Math.abs(c - ego.x), Math.abs(r - ego.y)) > radius) out.push([c, r]);
  }
  return out;
}

/** Tile rectangles of the coarse belief cells (row-major), clipped at odd map edges. */
export function beliefRects(probs, coarse, cols, rows) {
  const cc = Math.ceil(cols / coarse);
  const out = [];
  for (let i = 0; i < probs.length; i++) {
    const col = (i % cc) * coarse;
    const row = Math.floor(i / cc) * coarse;
    out.push({ col, row, w: Math.min(coarse, cols - col), h: Math.min(coarse, rows - row), p: probs[i] });
  }
  return out;
}

export function paintKitchen(ctx, atlases, items, scale, ox = 0, oy = 0) {
  ctx.imageSmoothingEnabled = false;
  for (const it of items) {
    const x = ox + it.col * scale;
    const y = oy + it.row * scale;
    if (it.sheet) {
      const atlas = atlases[it.sheet];
      const r = atlas && atlas.rect(it.frame);
      if (!r) continue;
      const s = (it.size || 1) * scale;
      ctx.drawImage(atlas.image, r.x, r.y, r.w, r.h, x + (it.dx || 0) * scale, y + (it.dy || 0) * scale, s, s);
    } else if (it.kind === "bar") {
      const bw = 0.7 * scale;
      const bh = Math.max(3, Math.round(0.1 * scale));
      const bx = x + (scale - bw) / 2;
      const by = y + 0.08 * scale;
      ctx.fillStyle = "rgba(51, 51, 51, 0.8)";
      ctx.fillRect(bx, by, bw, bh);
      ctx.fillStyle = it.color;
      ctx.fillRect(bx, by, bw * it.value, bh);
    } else if (it.kind === "text") {
      const size = Math.max(9, Math.round(0.17 * scale));
      ctx.font = `700 ${size}px Pretendard, system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.lineWidth = Math.max(2, size / 5);
      ctx.strokeStyle = "rgba(0, 0, 0, 0.75)";
      ctx.strokeText(it.text, x + scale / 2, y + it.dy * scale);
      ctx.fillStyle = it.color;
      ctx.fillText(it.text, x + scale / 2, y + it.dy * scale);
    }
  }
}

export function paintFog(ctx, cells, scale, ox = 0, oy = 0, alpha = 1) {
  ctx.fillStyle = `rgba(0, 0, 0, ${alpha})`;
  for (const [c, r] of cells) ctx.fillRect(ox + c * scale, oy + r * scale, scale, scale);
}

/** Opacity of a belief cell from its lift over chance (p times the number of cells): clear at chance or below,
 *  rising linearly to 0.65 at twice chance. Every frame uses the same absolute scale, so a flat belief stays faint. */
export const BELIEF_MAX_ALPHA = 0.65;

export function beliefAlpha(p, nCells) {
  const lift = Math.max(0, p) * nCells;
  return BELIEF_MAX_ALPHA * Math.min(1, Math.max(0, lift - 1));
}

/** The most likely cell with its probability as text ("9%"), or null when no cell is above chance. */
export function topBelief(rects) {
  let top = null;
  for (const q of rects) if (!top || q.p > top.p) top = q;
  if (!top || top.p * rects.length <= 1.05) return null;
  return { ...top, text: `${Math.round(top.p * 100)}%` };
}

export function paintBelief(ctx, rects, scale, ox = 0, oy = 0, { label = true } = {}) {
  const [r, g, b] = BELIEF_COLOR;
  for (const q of rects) {
    const a = beliefAlpha(q.p, rects.length);
    if (a < 0.01) continue;
    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
    ctx.fillRect(ox + q.col * scale, oy + q.row * scale, q.w * scale, q.h * scale);
  }
  const top = label ? topBelief(rects) : null;
  if (!top) return;
  const size = Math.max(11, Math.round(0.3 * scale));
  const x = ox + (top.col + top.w / 2) * scale;
  const y = oy + (top.row + top.h / 2) * scale;
  ctx.font = `800 ${size}px Pretendard, system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = Math.max(3, size / 4);
  ctx.strokeStyle = `rgb(${r}, ${g}, ${b})`;
  ctx.strokeText(top.text, x, y);
  ctx.fillStyle = "#ffffff";
  ctx.fillText(top.text, x, y);
}
