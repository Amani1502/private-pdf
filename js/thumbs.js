// Page previews, powered by PDF.js (bundled in ./vendor). This is an ES module, loaded lazily with import().
// If it cannot load (for example when index.html is opened straight from disk, where browsers block modules),
// the app simply shows numbered placeholders. Editing never depends on previews.

import * as pdfjs from './vendor/pdf.min.mjs';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', import.meta.url).href;

export async function openPreview(bytes) {
    const task = pdfjs.getDocument({
        data: new Uint8Array(bytes),          // a copy: PDF.js hands the buffer over to its worker
        isEvalSupported: false,
        enableXfa: false,
    });
    const pdf = await task.promise;

    return {
        pageCount: pdf.numPages,

        /** Draw page `index` (0-based) into `canvas`, fitted inside a `box` x `box` square. */
        async render(index, canvas, box) {
            const page = await pdf.getPage(index + 1);
            const natural = page.getViewport({ scale: 1 });
            const fit = box / Math.max(natural.width, natural.height);
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const viewport = page.getViewport({ scale: fit * dpr });

            canvas.width = Math.ceil(viewport.width);
            canvas.height = Math.ceil(viewport.height);
            canvas.style.width = Math.round(natural.width * fit) + 'px';
            canvas.style.height = Math.round(natural.height * fit) + 'px';

            await page.render({ canvasContext: canvas.getContext('2d'), canvas, viewport }).promise;
            page.cleanup();
        },

        destroy() { task.destroy(); },
    };
}
