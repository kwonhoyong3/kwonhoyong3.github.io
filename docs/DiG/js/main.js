// Page entry: kit helpers (copy buttons, hero autoplay, phone posters), then the three viewers on data/page.json.
import { initPage } from "../kit/page.js";
import { mountCams } from "./cams.js";
import { mountClusters } from "./clusters.js";
import { mountPac } from "./pac.js";

initPage();

const viewers = [["clusters-viewer", mountClusters], ["pac-viewer", mountPac], ["cams-viewer", mountCams]];
fetch("data/page.json")
  .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
  .then((data) => {
    for (const [id, mount] of viewers) mount(document.getElementById(id), data);
  })
  .catch(() => {
    for (const [id] of viewers) {
      const p = document.createElement("p");
      p.className = "page-error";
      p.textContent = "The interactive data could not be loaded. Please reload the page.";
      document.getElementById(id).replaceChildren(p);
    }
  });
