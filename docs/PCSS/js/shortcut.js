// Interactive ①: the experiment of Fig. 1 of the paper on the 224 × 224 model input. The slider scales the
// frequencies B that the FSPM of the object's class marks by 1 − s (five precomputed levels, s = 0 … 1); the
// panels show the filtered input, its spectrum with B outlined (or the FSPM itself) and the CAM M of the Fig. 1
// model, and the readout gives the share of that CAM inside the object (precomputed per level).
import { colourBar, loadGray, loadImage, overlay } from "./cam.js";
import { h, makeError } from "./ui.js";

const CAM_ALPHA = 0.5; // as every CAM M on the page and in the hero video
const OUTLINE = [214, 51, 132]; // the removed frequencies, outlined as in the hero video

/** 1 on both sides of the boundary between kept and removed frequencies (a 2-pixel line). */
function boundary(keep) {
  const { w, h: rows, data } = keep;
  const out = new Uint8Array(data.length);
  const removed = (i) => data[i] < 128;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const r = removed(i);
      if ((x + 1 < w && removed(i + 1) !== r) || (x > 0 && removed(i - 1) !== r) ||
          (y + 1 < rows && removed(i + w) !== r) || (y > 0 && removed(i - w) !== r)) out[i] = 1;
    }
  }
  return out;
}

/** The spectrum with the removed frequencies darkened by (1 − s), or the FSPM; B outlined in both. */
function spectrumImage(a, s, fspm) {
  const src = fspm ? a.fspm.data : a.spectrum.data;
  const keep = a.keep.data;
  const img = new ImageData(a.keep.w, a.keep.h);
  const px = img.data;
  for (let i = 0; i < src.length; i++) {
    const j = 4 * i;
    if (a.edge[i]) {
      px.set(OUTLINE, j);
    } else {
      const v = !fspm && keep[i] < 128 ? Math.round(src[i] * (1 - s)) : src[i];
      px[j] = px[j + 1] = px[j + 2] = v;
    }
    px[j + 3] = 255;
  }
  return img;
}

export function mountShortcut(root, data) {
  const examples = data.shortcut;
  const st = { ex: 0, level: 0, fspm: false, token: 0, assets: null };
  const cls = (ex) => data.classes[ex.cls];

  const buttons = examples.map((ex, i) =>
    h("button", { class: "kit-btn", type: "button", "aria-pressed": "false", text: `${i + 1} · ${cls(ex)}`,
                  title: ex.paper_fig1 ? "The image of Fig. 1 of the paper" : false,
                  onclick: () => chooseExample(i) }));
  const choices = h("div", { class: "kit-choices", role: "group", "aria-label": "Example" }, ...buttons);

  const panel = (name) => {
    const title = h("span", { class: "page-panel__title" });
    const head = h("div", { class: "page-panel__head" }, title);
    const canvas = h("canvas", { width: 224, height: 224, role: "img", "data-name": name, "data-ready": "0" });
    const foot = h("div", { class: "page-panel__foot" });
    const el = h("div", { class: `page-panel page-panel--${name}` }, head, canvas, foot);
    return { el, title, canvas, foot };
  };
  const input = panel("input");
  const spectrum = panel("spectrum");
  const cam = panel("cam");
  const panels = [input, spectrum, cam];
  input.foot.textContent = "224 × 224 model input";
  const toggle = h("button", { class: "kit-btn page-toggle", type: "button", name: "fspm", "aria-pressed": "false",
                               text: "FSPM", title: "Show the Frequency Shortcut Potential Map of the class",
                               onclick: () => setFspm(!st.fspm) });
  spectrum.foot.append(toggle, h("span", { class: "page-panel__note", text: "outlined: the frequencies removed" }));
  cam.foot.append(colourBar(data.jet));

  const slider = h("input", { type: "range", name: "level", min: 0, max: examples[0].levels.length - 1, step: 1,
                              value: 0 });
  const level = h("output", { name: "level" });
  const inside = h("p", { class: "page-inside", "aria-live": "polite" });
  const error = makeError();
  slider.addEventListener("input", () => {
    st.level = Number(slider.value);
    draw();
  });

  root.replaceChildren(
    choices,
    h("div", { class: "page-panels" }, ...panels.map((p) => p.el)),
    h("div", { class: "page-level" },
      h("label", {}, h("span", { text: "Shortcut frequencies removed" }), slider), level),
    inside,
    error,
  );

  /** The controls follow a choice at once: the pressed example, the level and the FSPM toggle. */
  function controls() {
    const sText = `s = ${examples[st.ex].levels[st.level].toFixed(2)}`;
    buttons.forEach((b, i) => b.setAttribute("aria-pressed", String(i === st.ex)));
    level.textContent = sText;
    slider.setAttribute("aria-valuetext", sText);
    toggle.setAttribute("aria-pressed", String(st.fspm));
  }

  /** What describes the picture (panel titles, the readout, the canvas labels) is set with the picture it describes:
   * while a new example loads, the previous one's picture and texts stay, dimmed. */
  function describe() {
    const ex = examples[st.ex];
    const s = ex.levels[st.level];
    const name = cls(ex);
    const sText = `s = ${s.toFixed(2)}`;
    inside.textContent = `Activation inside the object: ${ex.inside[st.level].toFixed(1)}\u00a0%`;
    input.title.textContent = s > 0 ? "Filtered image" : "Image";
    spectrum.title.textContent = st.fspm ? `FSPM · ${name}` : "Spectrum";
    cam.title.replaceChildren("CAM ", h("b", { text: "M" }));
    const which = `example ${st.ex + 1} (${name})`;
    input.canvas.setAttribute("aria-label", `The 224 × 224 model input of ${which}, ${s > 0 ? `its ${name} ` +
      `shortcut frequencies scaled by 1 − s, ${sText}` : "unfiltered"}.`);
    spectrum.canvas.setAttribute("aria-label", st.fspm
      ? `The Frequency Shortcut Potential Map of ${name}; the removed frequencies are outlined.`
      : `Log-magnitude spectrum of the model input of ${which}; the removed frequencies are outlined and darkened ` +
        `by ${sText}.`);
    cam.canvas.setAttribute("aria-label", `CAM M of the ${data.fig1.label} on the model input of ${which}, ${sText}; ` +
      `${ex.inside[st.level].toFixed(1)}\u00a0% of its activation lies inside the ${name}.`);
  }

  /** The canvases and the readout: data-ready 0 (dimmed by the page CSS) while their maps load or after a failure. */
  function ready(on) {
    for (const el of [...panels.map((p) => p.canvas), inside]) el.dataset.ready = on ? "1" : "0";
  }

  function draw() {
    controls();
    const a = st.assets;
    if (!a) return; // the maps of this example are still loading; load() draws when they arrive
    const k = st.level;
    const s = examples[st.ex].levels[k];
    input.canvas.getContext("2d").drawImage(a.inputs[k], 0, 0, 224, 224);
    spectrum.canvas.getContext("2d").putImageData(spectrumImage(a, s, st.fspm), 0, 0);
    overlay(cam.canvas.getContext("2d"), a.inputs[k], a.cams[k], data.jet, CAM_ALPHA);
    describe();
    ready(true);
  }

  async function load() {
    const my = ++st.token;
    st.assets = null;
    ready(false);
    try {
      controls();
      const ex = examples[st.ex];
      const [inputs, cams, spec, keep, fspm] = await Promise.all([
        Promise.all(ex.inputs.map(loadImage)), Promise.all(ex.cams.map(loadGray)),
        loadGray(ex.spectrum), loadGray(ex.keep), loadGray(ex.fspm)]);
      if (my !== st.token) return; // a newer choice won
      st.assets = { inputs, cams, spectrum: spec, keep, fspm, edge: boundary(keep) };
      error.hidden = true;
      draw();
    } catch (err) {
      console.error(err);
      if (my === st.token) error.hidden = false; // the dimmed picture stays, with the error line
    }
  }

  function chooseExample(i) {
    st.ex = i;
    load();
  }

  function setFspm(on) {
    st.fspm = on;
    draw();
  }

  describe(); // the first example's texts (nothing is drawn yet)
  load();
  return {
    destroy() {
      st.token++;
      root.replaceChildren();
    },
  };
}
