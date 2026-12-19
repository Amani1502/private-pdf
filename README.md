# PrivatePDF

Merge, split, reorder, rotate and delete PDF pages, or turn images into a PDF, **entirely in your browser**. Your files are never uploaded: there is no server, no account, and the page's Content-Security-Policy forbids it from contacting any other website.

Most online PDF tools upload your documents (contracts, ID scans, certificates) to someone else's server. PrivatePDF does all the work locally with JavaScript.

## Features

- **Merge**: combine several PDFs, reorder them, see page counts
- **Organize**: page thumbnails, drag and drop to reorder, rotate left/right, delete, select pages by number (`1-3, 7`), download everything or only the selected pages
- **Split**: every page as its own file, every N pages, or custom ranges (`1-3; 4-6; 9`), delivered as a ZIP
- **Images to PDF**: JPG, PNG, WebP, GIF. Choose A4, US Letter or "same size as the image", with margins. Phone photos taken sideways are automatically turned upright (EXIF orientation)
- Friendly errors: password-protected files, broken files, page numbers that do not exist
- Works offline (all libraries are bundled), light and dark theme, usable on phones

## Run it

**Option 1: just open it.** Double-click `index.html`. Everything works; page thumbnails are replaced by numbered placeholders, because browsers block the preview module when a page is opened straight from disk.

**Option 2: with thumbnails** (recommended). Serve the folder over http:

```
python -m http.server 8000        # then open http://localhost:8000
```

or copy the folder into `C:\xampp\htdocs\` and open `http://localhost/private-pdf/`.

**Option 3: publish it free.** Push to GitHub, then *Settings > Pages > Deploy from branch (main, root)*. You get a public link to put on your resume.

## How it works

| Piece | What it does |
|---|---|
| `js/pdf-ops.js` | All PDF logic: merge, rebuild pages (reorder + rotate), page-range parser, split planner, images to PDF, EXIF reader, and a **hand-written ZIP writer** (CRC-32, no library). No DOM, so it is unit-tested in Node. |
| `js/app.js` | The interface: tabs, drag and drop, selection, downloads |
| `js/thumbs.js` | Lazy page previews using PDF.js, rendered only when a card scrolls into view |
| `js/vendor/` | [pdf-lib](https://pdf-lib.js.org/) (MIT) edits PDFs, [PDF.js](https://mozilla.github.io/pdf.js/) (Apache-2.0) draws the thumbnails |

Design choices worth mentioning in an interview:

- **Privacy enforced, not just promised**: a `Content-Security-Policy` meta tag limits scripts, connections and forms to the page itself. The tests confirm zero outside requests.
- **Pages are copied, never re-drawn**: text, fonts and vector graphics stay intact (no quality loss), unlike tools that turn pages into images.
- **Persistent page cards**: each page keeps one DOM node while you reorder, so thumbnails are rendered once and not redrawn.
- **Rotation adds to the page's own rotation** (a page already rotated 90 degrees plus a right turn becomes 180), and the source file is never modified.

## Tests

```
node --test tests/pdf-ops.test.js
```

13 tests: merge order, reordering and rotation (including pages that already have a rotation), page-range parser errors, split planning, EXIF orientation, image sizing, password-protected file detection, and ZIP structure and CRC checks.

## Limitations

- Password-protected PDFs are rejected (unlock them first)
- No compression or OCR; "Images to PDF" keeps your image quality as it is
- Previews are drawn by PDF.js without extra font packs, so a few unusual PDFs may preview imperfectly. The saved file is never affected, because previews are only a picture.
- Ideas to add: watermark, page numbers, add blank page, extract images, sign

## License

MIT for this project. Bundled libraries keep their own licenses (see `THIRD_PARTY.md`).
