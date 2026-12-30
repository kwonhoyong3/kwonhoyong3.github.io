// Page helpers of the project-page kit: copy buttons, carousels, phone posters and autoplay videos that respect
// reduced motion.
import { mountCarousel } from "./carousel.js";

export const PHONE = "(max-width: 600px)";

/** Mounting a carousel collapses its stacked slides, which moves a #fragment target the browser may already have
 * scrolled to; scroll it back into view. */
function keepFragmentTarget() {
  let id = "";
  try {
    id = decodeURIComponent(location.hash.slice(1));
  } catch {
    return;
  }
  const target = id && document.getElementById(id);
  if (target) requestAnimationFrame(() => target.scrollIntoView());
}

/**
 * - `[data-carousel]`: its child figures become a carousel (kit/carousel.js).
 * - `<button data-copy="ID">` copies the text of the element with that id (e.g. the BibTeX block).
 * - `<video data-phone-poster="…">` shows that poster on screens matching PHONE (pair it with a phone <source>).
 * - `<video data-autoplay>` plays only while at least a quarter of it is visible. With `prefers-reduced-motion:
 *   reduce` it never autoplays and shows its controls instead.
 */
export function initPage(root = document) {
  const carousels = [...root.querySelectorAll("[data-carousel]")].map(mountCarousel).filter(Boolean);
  if (carousels.length) keepFragmentTarget();

  for (const btn of root.querySelectorAll("[data-copy]")) {
    const label = btn.textContent;
    btn.addEventListener("click", async () => {
      const src = document.getElementById(btn.dataset.copy);
      if (!src) return;
      try {
        await navigator.clipboard.writeText(src.textContent.trim());
        btn.textContent = "Copied";
      } catch {
        const range = document.createRange();
        range.selectNodeContents(src);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        btn.textContent = "Selected";
      }
      setTimeout(() => {
        btn.textContent = label;
      }, 1500);
    });
  }

  // phone versions: <source media="(max-width: 600px)" src="…-phone.mp4"> picks the video; the poster follows here
  if (window.matchMedia && window.matchMedia(PHONE).matches) {
    for (const v of root.querySelectorAll("video[data-phone-poster]")) v.poster = v.dataset.phonePoster;
  }

  const videos = [...root.querySelectorAll("video[data-autoplay]")];
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce) {
    for (const v of videos) {
      v.autoplay = false;
      v.removeAttribute("autoplay");
      v.pause();
      v.controls = true;
    }
    return;
  }
  if (!("IntersectionObserver" in window)) return;
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (e.intersectionRatio >= 0.25) e.target.play().catch(() => (e.target.controls = true)); // refused: let the viewer start it
        else e.target.pause();
      }
    },
    { threshold: [0, 0.25] },
  );
  for (const v of videos) io.observe(v);
}
