# Personal site

A small Python static-site builder. It reads `content/`, `media/` and `public/` and writes the site into `docs/`, which GitHub Pages serves from `main:/docs`.

## Where to edit

- `content/profile.yaml`: name, job title, affiliation, bio, contact links and site URL.
  `role` and `lede` here and `where` in `cv.yaml` take `[text](url)` links and `**bold**`.
- `content/news.yaml`: news items shown on Home, newest first.
- `content/publications.yaml`: every paper (published or preprint), its links (`paper`, `proceeding`, `supp`, `arxiv`, `code`, `video`), and which ones are selected for Home.
- `content/cv.yaml`: CV sections (`interests` also shows on Home) and the name of the CV PDF.
- `media/photo.jpg`: profile photo (also used for the social preview image).
- `media/thumbs/`: paper thumbnails referenced from `publications.yaml`.
- `public/assets/docs/`: CV PDFs, copied as-is to the site.
- `public/favicon.ico`: favicon, copied as-is.
- `static/`, `templates/`, `hk/`, `build.py`: styles, fonts, scripts, page templates and the builder itself.

`docs/` is generated. Never edit it by hand; change the sources and rebuild.

## Setup

The builder needs Python 3 with Pillow, fontTools, Brotli, Jinja2 and PyYAML, and `pdftotext` from poppler-utils: the privacy checks read PDFs with it, and without it every public build fails.

Once per clone:

1. Create `.private-names` (see [Privacy rules](#privacy-rules)). Without it, `python3 build.py` and `python3 build.py --check` stop with exit code 2, so a fresh checkout cannot build until the file exists.
2. Turn on the commit check: `git config core.hooksPath githooks`. From then on every `git commit` runs `githooks/pre-commit`, which runs `python3 build.py --check` and blocks the commit on any issue. Set `HK_PYTHON` if the builder's packages live in another interpreter.

## Build, test, preview

```
python3 build.py                     # public build into docs/, with every check
python3 build.py --check             # the same checks on the existing docs/ and the sources, no build
python3 build.py --preview           # preview build into .preview/ (adds drafts, skips the privacy checks)
python3 build.py --refresh-private   # add the names of papers under review to .private-names
python3 -m pytest tests -q --ignore=tests/browser    # unit tests
python3 -m pytest tests/browser -q                    # browser tests (Playwright and Chromium)
python3 -m http.server --bind 127.0.0.1 -d .preview 8000   # serve the preview to this machine only
```

- A public build renders into `.build-staging/`, checks it there, and only then replaces `docs/` with it. On any issue it exits 1, deletes the staging folder and leaves `docs/` as it was.
- A preview shows drafts, so `--preview` writes only to `.preview/` or to a folder outside the repo, and the server above listens on 127.0.0.1 only. To look at it from another computer, forward the port over SSH (`ssh -L 8000:127.0.0.1:8000 <host>`) and open http://localhost:8000. If port 8000 is taken, pick another free port.
- Every output folder holds a `.hk-build` marker. The builder deletes a non-empty output folder only if it has that marker, and refuses any folder that is, or lies inside, another git repository, such as a sibling page repo.
- The browser tests run under any Python with pytest, Playwright and PyYAML. They build the site in a separate process with `$HK_PYTHON` (default `python3`), which needs the builder's packages. `PLAYWRIGHT_BROWSERS_PATH` must point at the folder where `playwright install chromium` put the browser.

## Project pages

A paper with its own project page names its repo in `publications.yaml` (`repo: <Repo>`). The build reads `../<Repo>/<Repo>/project.json` from the sibling page repos next to this one; `--pages-root DIR` points it at another folder that holds them (the tests use an empty one).

- No `project.json` yet, or `public: false`: the card uses `publications.yaml` alone and opens the paper and shows no destination label.
- `public: true`: the build copies `../<Repo>/<Repo>/` into `docs/<Repo>/` (without its development files: `README.md`, `project.json`, `tools/`, tests, the kit demo), sets its `og:image` to this site, and adds it to the sitemap. The card links to `/<Repo>/` (labelled "Project page") and uses that page's thumbnail and its paper, arXiv, code and video links. To change a page, edit its own folder and rebuild here.
- A link set to `null` in `publications.yaml` (for example `paper: null`) never gets a button, even when the project page has that link.
- A page hosted elsewhere needs `external: <URL>`; the card then opens that URL (labelled "Project page") and nothing is copied.
- `page_off: true` switches a project page off while it is down: the card opens the paper instead, and keeps the thumbnail and links. Delete the line once the page is back.
- An accepted paper with nothing public yet may have no `links` and no `thumbnail`: the card shows title, authors and venue, and opens nothing. It cannot be `selected`, and once it has a link it needs a thumbnail.
- Either way, the title and venue in `project.json` must match `publications.yaml`, or the build reports `project-mismatch`. A preprint has no venue here, so only its title is compared.
- With `--preview` only, projects whose venue is "Under review" appear in a "Draft (not public)" group.

## Privacy rules

- `.private-names` is untracked and git-ignored. Never commit it. It holds one entry per line; `#` starts a comment.
  - Names: the titles and short names of papers under review. `python3 build.py --refresh-private` adds them from the sibling page repos whose `project.json` venue is "Under review".
  - Personal data: add by hand each spelling of the phone number and birth date printed on page 1 of the CV PDF, one per line, each line starting with `pii:` and then the spelling.
  - Names are blocked in every file of `docs/` and of the repo, PDFs included. `pii:` entries are blocked everywhere except inside PDFs, since the CV PDF carries them.
- When a paper under review gets an arXiv preprint and its title does not contain its short name, remove the short name from `.private-names` by hand. A name that is part of a listed paper's title is dropped automatically.
- A paper under review appears only as a preprint: title, authors and a "Preprint <year>" badge, plus its arXiv link once it has one (without links the card opens nothing). Once its project page is public (`repo` and `public: true`), the card also shows that page's thumbnail and links and opens the page. Until then do not give it `repo`, so its private page is never linked.
- Do not give a preprint a venue.
- A preprint with a `year` and an arXiv link is listed under that year; any other preprint is listed first, under "Preprints".
- Never write a phone number or birth date in any page; they exist only inside the CV PDF.
- The site, PDFs included, must not say "under review", "under submission" or "submitted to".
- A top-level folder in `docs/` named after a project that is not hosted here is an error. A GitHub repository of this account named `<Repo>` with Pages turned on would take over `/<Repo>/`, so do not create one for a hosted page.

## When a check fails

The build and `--check` print one line per issue, `rule: where: detail`, for example `private: index.html: a private string appears in the file`. Fix the content the line points at, rebuild with `python3 build.py`, and commit again. Never use `git commit --no-verify` to get past a privacy issue.

| Rule | Meaning |
|---|---|
| `private` | a name or `pii:` entry from `.private-names` appears in a file or file name, or a file could not be scanned |
| `review-wording` | the site says "under review", "under submission" or "submitted to" |
| `thumbnail` | a card image is near-uniform (a placeholder); use a real figure |
| `project-mismatch` | title or venue differs between `publications.yaml` and the project's `project.json` |
| `link`, `external-resource`, `budget`, `glyph`, `project-folder` | a broken internal link, a request to another site, Home over 150,000 bytes, a character missing from the font, a reserved top-level folder |

## Launch procedure

1. `python3 build.py` writes `docs/`. The checks must report 0 issues.
2. Run both test suites.
3. Commit the sources together with the regenerated `docs/`; the commit check runs.
4. Push to `main`. GitHub Pages serves `main:/docs`.
