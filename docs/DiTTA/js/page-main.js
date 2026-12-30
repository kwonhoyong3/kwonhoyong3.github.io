// Page wiring: kit helpers, the Table 1 warm-up-ratio tabs, the Method clip's play button, the examples viewer.
import { initPage } from "../kit/page.js";
import { makeTabs } from "./ui.js";
import { mountViewer } from "./viewer.js";

initPage();

// Table 1 holds one table per warm-up ratio; with JavaScript they sit behind tabs, without it all three show.
const tables = [...document.querySelectorAll("table[data-ratio]")];
if (tables.length) {
  const choose = (i) => {
    tables.forEach((t, j) => { t.hidden = i !== j; });
    tabs.select(i);
  };
  const tabs = makeTabs(tables.map((t) => `${t.dataset.ratio}%`), "Warm-up ratio", choose, "table1");
  tables[0].before(tabs.el, tabs.panel);
  tabs.panel.append(...tables);
  choose(0);
}

// The Method clip waits for a click behind a play button, over its full poster: the browser's controls, kept in the
// HTML for pages without JavaScript, would cover the poster's legend and note. One click plays it with controls.
for (const v of document.querySelectorAll("video[data-click-to-play]")) {
  const wrap = document.createElement("div");
  wrap.className = "page-video-wrap";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "page-play-overlay";
  button.setAttribute("aria-label", "Play the clip");
  v.before(wrap);
  wrap.append(v, button);
  v.controls = false;
  const start = () => {
    button.hidden = true;
    v.controls = true;
  };
  button.addEventListener("click", () => {
    start();
    v.play();
  });
  v.addEventListener("play", start);
}

const viewer = document.querySelector("[data-viewer]");
if (viewer) {
  fetch(viewer.dataset.src)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.statusText))))
    .then((data) => mountViewer(viewer, data))
    .catch(() => { viewer.replaceChildren("The viewer could not be loaded."); });
}
