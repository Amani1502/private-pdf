/* PrivatePDF - user interface. All the PDF work happens in pdf-ops.js; nothing here touches the network. */
(function () {
    'use strict';

    var Ops = window.PDFOps;
    var PdfError = Ops.PdfError;
    var PREVIEW_BOX = 150;                         // size of the square preview slot, in CSS pixels

    var $ = function (id) { return document.getElementById(id); };

    /* ================================================================== helpers */

    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function button(label, className, ariaLabel, onClick) {
        var b = el('button', className, label);
        b.type = 'button';
        if (ariaLabel) { b.setAttribute('aria-label', ariaLabel); b.title = ariaLabel; }
        b.addEventListener('click', onClick);
        return b;
    }

    function formatSize(bytes) {
        if (bytes < 1024) return bytes + ' B';
        if (bytes < 1048576) return (bytes / 1024).toFixed(0) + ' KB';
        return (bytes / 1048576).toFixed(1) + ' MB';
    }

    function baseName(fileName) {
        return String(fileName).replace(/\.[^.]*$/, '').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'document';
    }

    function pad(n, width) { var s = String(n); while (s.length < width) s = '0' + s; return s; }

    function isPdf(file) { return /\.pdf$/i.test(file.name) || file.type === 'application/pdf'; }

    function readBytes(file) {
        if (file.arrayBuffer) return file.arrayBuffer().then(function (b) { return new Uint8Array(b); });
        return new Promise(function (resolve, reject) {
            var r = new FileReader();
            r.onload = function () { resolve(new Uint8Array(r.result)); };
            r.onerror = function () { reject(new Error('Could not read ' + file.name)); };
            r.readAsArrayBuffer(file);
        });
    }

    function download(bytes, fileName, mime) {
        var blob = new Blob([bytes], { type: mime || 'application/pdf' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    }

    /* ---------- messages ---------- */

    var toastEl = $('toast'), toastTimer = null;

    function notify(message, type) {
        clearTimeout(toastTimer);
        toastEl.textContent = message;
        toastEl.className = 'toast ' + (type || 'ok');
        toastEl.hidden = false;
        if (type !== 'error') toastTimer = setTimeout(function () { toastEl.hidden = true; }, 5000);
    }

    function showError(err) {
        if (err instanceof PdfError || (err && err.name === 'PdfError')) notify(err.message, 'error');
        else notify('Something went wrong: ' + ((err && err.message) || err), 'error');
    }

    /** Run an async action while showing "working" and turning any error into a message. */
    var busyCount = 0;
    function busy(message, fn) {
        busyCount++;
        document.body.classList.add('busy');
        notify(message, 'work');
        return Promise.resolve().then(fn).then(function (result) {
            return result;
        }).catch(showError).then(function (result) {
            busyCount--;
            if (!busyCount) document.body.classList.remove('busy');
            if (toastEl.classList.contains('work')) toastEl.hidden = true;
            return result;
        });
    }

    /* ---------- tabs ---------- */

    var tabs = Array.prototype.slice.call(document.querySelectorAll('.tab'));
    function showTab(name) {
        tabs.forEach(function (t) {
            var on = t.getAttribute('data-tab') === name;
            t.classList.toggle('active', on);
            t.setAttribute('aria-selected', on ? 'true' : 'false');
            $('tab-' + t.getAttribute('data-tab')).hidden = !on;
        });
    }
    tabs.forEach(function (t, i) {
        t.addEventListener('click', function () { showTab(t.getAttribute('data-tab')); });
        t.addEventListener('keydown', function (e) {                       // arrow keys move between tabs
            if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
            var next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
            next.focus(); next.click();
        });
    });

    /* ---------- drag and drop onto drop zones ---------- */

    var dropHandlers = {};
    Array.prototype.forEach.call(document.querySelectorAll('[data-drop]'), function (zone) {
        var key = zone.getAttribute('data-drop');
        ['dragenter', 'dragover'].forEach(function (ev) {
            zone.addEventListener(ev, function (e) { e.preventDefault(); zone.classList.add('over'); });
        });
        ['dragleave', 'drop'].forEach(function (ev) {
            zone.addEventListener(ev, function () { zone.classList.remove('over'); });
        });
        zone.addEventListener('drop', function (e) {
            e.preventDefault();
            if (e.dataTransfer && e.dataTransfer.files.length && dropHandlers[key]) dropHandlers[key](e.dataTransfer.files);
        });
    });
    // a file dropped anywhere else must not make the browser navigate away from the page
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) { e.preventDefault(); });

    /* ================================================================== MERGE */

    var mergeItems = [], nextId = 1;

    function renderMerge() {
        var list = $('merge-list');
        list.textContent = '';

        mergeItems.forEach(function (item, i) {
            var li = el('li', 'file-item');
            var info = el('div', 'file-info');
            info.appendChild(el('span', 'file-name', item.name));
            info.appendChild(el('span', 'muted small', item.pages + ' page' + (item.pages === 1 ? '' : 's') + ' · ' + formatSize(item.size)));
            li.appendChild(info);

            var up = button('↑', 'icon-btn', 'Move ' + item.name + ' up', function () { moveItem(mergeItems, i, i - 1, renderMerge); });
            var down = button('↓', 'icon-btn', 'Move ' + item.name + ' down', function () { moveItem(mergeItems, i, i + 1, renderMerge); });
            var rm = button('×', 'icon-btn danger', 'Remove ' + item.name, function () { mergeItems.splice(i, 1); renderMerge(); });
            up.disabled = i === 0;
            down.disabled = i === mergeItems.length - 1;
            [up, down, rm].forEach(function (b) { li.appendChild(b); });
            list.appendChild(li);
        });

        var total = mergeItems.reduce(function (n, it) { return n + it.pages; }, 0);
        $('merge-btn').disabled = mergeItems.length < 2;
        $('merge-clear').disabled = mergeItems.length === 0;
        $('merge-hint').textContent = mergeItems.length < 2
            ? (mergeItems.length ? 'Add one more PDF.' : 'Add at least two PDFs.')
            : mergeItems.length + ' files · ' + total + ' pages in total';
    }

    function moveItem(arr, from, to, rerender) {
        if (to < 0 || to >= arr.length) return;
        arr.splice(to, 0, arr.splice(from, 1)[0]);
        rerender();
    }

    function addMergeFiles(fileList) {
        var files = Array.prototype.slice.call(fileList);
        busy('Reading files...', function () {
            var skipped = [], failed = [];
            return files.reduce(function (chain, file) {
                return chain.then(function () {
                    if (!isPdf(file)) { skipped.push(file.name); return; }
                    return readBytes(file).then(function (bytes) { return Ops.open(bytes, file.name).then(function (doc) {
                        mergeItems.push({ id: nextId++, name: file.name, size: bytes.length, pages: doc.getPageCount(), doc: doc });
                    }); }).catch(function (e) { failed.push(e.message || String(e)); });
                });
            }, Promise.resolve()).then(function () {
                renderMerge();
                var problems = failed.concat(skipped.length ? [skipped.join(', ') + ' skipped (not PDF files).'] : []);
                if (problems.length) notify(problems.join(' '), 'error');
            });
        });
    }

    dropHandlers.merge = addMergeFiles;
    $('merge-input').addEventListener('change', function () { addMergeFiles(this.files); this.value = ''; });
    $('merge-clear').addEventListener('click', function () { mergeItems = []; renderMerge(); });
    $('merge-btn').addEventListener('click', function () {
        busy('Merging...', function () {
            return Ops.merge(mergeItems.map(function (i) { return i.doc; })).then(function (bytes) {
                download(bytes, 'merged.pdf');
                notify('Merged ' + mergeItems.length + ' files into merged.pdf (' + formatSize(bytes.length) + ').');
            });
        });
    });

    /* ================================================================== ORGANIZE */

    var org = null;            // the loaded document, see loadOrganize()
    var previewApi = null;     // PDF.js wrapper, or null when previews are unavailable
    var renderChain = Promise.resolve();
    var observer = null;

    function currentPages() { return org ? org.pages : []; }

    function loadOrganize(fileList) {
        var file = fileList[0];
        if (!file) return;
        if (!isPdf(file)) { notify(file.name + ' is not a PDF file.', 'error'); return; }

        busy('Opening ' + file.name + '...', function () {
            return readBytes(file).then(function (bytes) {
                return Ops.open(bytes, file.name).then(function (doc) {
                    closeOrganize();
                    org = { name: file.name, bytes: bytes, doc: doc, cards: [], pages: [] };
                    for (var i = 0; i < doc.getPageCount(); i++) {
                        org.cards.push(makeCard(i));
                        org.pages.push({ src: i, rotate: 0, selected: false });
                    }
                    $('org-empty').hidden = true;
                    $('org-editor').hidden = false;
                    $('org-name').textContent = file.name;
                    renderGrid();
                    startPreviews(bytes);
                    if (fileList.length > 1) notify('Only the first file was opened. Use the Merge tab to combine files.');
                });
            });
        });
    }

    function closeOrganize() {
        if (previewApi) { try { previewApi.destroy(); } catch (e) { /* ignore */ } previewApi = null; }
        if (observer) { observer.disconnect(); observer = null; }
        renderChain = Promise.resolve();
        $('page-grid').textContent = '';
        org = null;
    }

    function startPreviews(bytes) {
        var note = $('preview-note');
        note.hidden = true;

        function placeholdersOnly(reason) {
            note.textContent = reason;
            note.hidden = false;
        }

        var loader;
        try { loader = import('./thumbs.js'); } catch (e) { loader = Promise.reject(e); }
        var mine = org;

        loader.then(function (mod) { return mod.openPreview(bytes); }).then(function (api) {
            if (org !== mine) { api.destroy(); return; }
            previewApi = api;
            observePreviews();
        }).catch(function () {
            if (org === mine) placeholdersOnly(window.location.protocol === 'file:'
                ? 'Page previews need the page to be served over http (for example GitHub Pages, or a local server). Everything else works the same, using page numbers.'
                : 'Page previews are not available for this file or browser. Everything else works the same, using page numbers.');
        });
    }

    function observePreviews() {
        if (!('IntersectionObserver' in window)) { org.cards.forEach(queuePreview); return; }
        observer = new IntersectionObserver(function (entries) {
            entries.forEach(function (entry) {
                if (!entry.isIntersecting) return;
                observer.unobserve(entry.target);
                queuePreview(entry.target.__card);
            });
        }, { rootMargin: '300px' });
        org.cards.forEach(function (c) { if (!c.previewed) observer.observe(c.slot); });
    }

    function queuePreview(card) {
        if (card.previewed || !previewApi) return;
        card.previewed = true;
        var api = previewApi;
        renderChain = renderChain.then(function () {
            if (api !== previewApi) return;
            return api.render(card.src, card.canvas, PREVIEW_BOX).then(function () {
                card.slot.classList.add('ready');
            }).catch(function () { card.slot.classList.add('failed'); });
        });
    }

    /** One persistent DOM card per source page; moving, rotating or deleting only changes how it is shown. */
    function makeCard(src) {
        var card = { src: src };
        var root = el('div', 'card');
        root.draggable = true;

        var check = el('label', 'check');
        card.checkbox = document.createElement('input');
        card.checkbox.type = 'checkbox';
        card.checkbox.setAttribute('aria-label', 'Select page');
        card.num = el('span', 'num');
        check.appendChild(card.checkbox);
        check.appendChild(card.num);
        root.appendChild(check);

        card.slot = el('div', 'slot');
        card.slot.__card = card;
        card.canvas = document.createElement('canvas');
        card.canvas.setAttribute('aria-hidden', 'true');
        card.slot.appendChild(card.canvas);
        card.slot.appendChild(el('span', 'slot-label', 'Page ' + (src + 1)));
        root.appendChild(card.slot);

        var bar = el('div', 'card-actions');
        card.left = button('◀', 'icon-btn', 'Move page earlier', function () { shift(card, -1); });
        card.rotL = button('↺', 'icon-btn', 'Rotate page left', function () { rotate([pageOf(card)], -90); });
        card.rotR = button('↻', 'icon-btn', 'Rotate page right', function () { rotate([pageOf(card)], 90); });
        card.del = button('×', 'icon-btn danger', 'Delete page', function () { removePages([pageOf(card)]); });
        card.right = button('▶', 'icon-btn', 'Move page later', function () { shift(card, 1); });
        [card.left, card.rotL, card.rotR, card.del, card.right].forEach(function (b) { bar.appendChild(b); });
        root.appendChild(bar);

        card.root = root;

        card.checkbox.addEventListener('change', function () {
            pageOf(card).selected = card.checkbox.checked;
            updateCounts();
            root.classList.toggle('selected', card.checkbox.checked);
        });

        // drag to reorder
        root.addEventListener('dragstart', function (e) {
            dragged = card;
            root.classList.add('dragging');
            e.dataTransfer.effectAllowed = 'move';
            try { e.dataTransfer.setData('text/plain', String(src)); } catch (err) { /* old browsers */ }
        });
        root.addEventListener('dragend', function () { dragged = null; clearDropMarks(); root.classList.remove('dragging'); });
        root.addEventListener('dragover', function (e) {
            if (!dragged || dragged === card) return;
            e.preventDefault();
            e.stopPropagation();
            clearDropMarks();
            root.classList.add(dropAfter(e, root) ? 'drop-after' : 'drop-before');
        });
        root.addEventListener('drop', function (e) {
            if (!dragged || dragged === card) return;
            e.preventDefault();
            e.stopPropagation();
            var after = dropAfter(e, root), moving = dragged;
            clearDropMarks();
            var pages = org.pages, from = pages.indexOf(pageOf(moving)), to = pages.indexOf(pageOf(card)) + (after ? 1 : 0);
            var page = pages.splice(from, 1)[0];
            pages.splice(from < to ? to - 1 : to, 0, page);
            renderGrid();
        });

        return card;
    }

    var dragged = null;
    function dropAfter(e, node) { var r = node.getBoundingClientRect(); return e.clientX > r.left + r.width / 2; }
    function clearDropMarks() {
        Array.prototype.forEach.call(document.querySelectorAll('.drop-before, .drop-after'), function (n) {
            n.classList.remove('drop-before', 'drop-after');
        });
    }

    function pageOf(card) {
        for (var i = 0; i < org.pages.length; i++) if (org.pages[i].src === card.src) return org.pages[i];
        return null;
    }

    function shift(card, delta) {
        var pages = org.pages, i = pages.indexOf(pageOf(card)), j = i + delta;
        if (j < 0 || j >= pages.length) return;
        pages.splice(j, 0, pages.splice(i, 1)[0]);
        renderGrid();
    }

    function rotate(pages, degrees) {
        pages.forEach(function (p) { p.rotate = (((p.rotate + degrees) % 360) + 360) % 360; });
        renderGrid();
    }

    function removePages(pages) {
        if (!pages.length) return;
        org.pages = org.pages.filter(function (p) { return pages.indexOf(p) < 0; });
        renderGrid();
    }

    function renderGrid() {
        var grid = $('page-grid'), pages = org.pages;
        while (grid.firstChild) grid.removeChild(grid.firstChild);          // cards stay alive in org.cards

        pages.forEach(function (p, i) {
            var card = org.cards[p.src];
            card.num.textContent = String(i + 1);
            card.canvas.style.transform = p.rotate ? 'rotate(' + p.rotate + 'deg)' : '';
            card.checkbox.checked = p.selected;
            card.root.classList.toggle('selected', p.selected);
            card.left.disabled = i === 0;
            card.right.disabled = i === pages.length - 1;
            card.root.title = 'Original page ' + (p.src + 1) + (p.rotate ? ', rotated ' + p.rotate + '°' : '');
            grid.appendChild(card.root);
        });

        $('grid-empty').hidden = pages.length > 0;
        $('org-meta').textContent = ' · ' + pages.length + ' of ' + org.cards.length + ' pages · ' + formatSize(org.bytes.length);
        updateCounts();
    }

    function selectedPages() { return org ? org.pages.filter(function (p) { return p.selected; }) : []; }

    function updateCounts() {
        if (!org) return;
        var n = selectedPages().length, total = org.pages.length;
        $('sel-count').textContent = n + ' selected';
        $('del-sel').disabled = n === 0;
        $('dl-sel').disabled = n === 0;
        $('dl-all').disabled = total === 0;
        $('split-btn').disabled = total === 0;
        ['rot-left', 'rot-right'].forEach(function (id) { $(id).disabled = total === 0; });
    }

    function setSelection(test) {
        org.pages.forEach(function (p, i) { p.selected = test(p, i); });
        renderGrid();
    }

    function specFor(pages) { return pages.map(function (p) { return { index: p.src, rotate: p.rotate }; }); }

    dropHandlers.organize = loadOrganize;
    $('organize-input').addEventListener('change', function () { loadOrganize(this.files); this.value = ''; });

    $('sel-all').addEventListener('click', function () { setSelection(function () { return true; }); });
    $('sel-none').addEventListener('click', function () { setSelection(function () { return false; }); });

    function selectByText() {
        try {
            var wanted = Ops.parsePageList($('sel-text').value, org.pages.length);
            var set = {};
            wanted.forEach(function (i) { set[i] = true; });
            setSelection(function (p, i) { return !!set[i]; });
            notify(wanted.length + ' page' + (wanted.length === 1 ? '' : 's') + ' selected.');
        } catch (e) { showError(e); }
    }
    $('sel-go').addEventListener('click', selectByText);
    $('sel-text').addEventListener('keydown', function (e) { if (e.key === 'Enter') selectByText(); });

    function rotateTarget(degrees) {
        var sel = selectedPages();
        rotate(sel.length ? sel : org.pages, degrees);                       // nothing selected = rotate everything
    }
    $('rot-left').addEventListener('click', function () { rotateTarget(-90); });
    $('rot-right').addEventListener('click', function () { rotateTarget(90); });
    $('del-sel').addEventListener('click', function () { removePages(selectedPages()); });
    $('org-reset').addEventListener('click', function () {
        org.pages = org.cards.map(function (c) { return { src: c.src, rotate: 0, selected: false }; });
        renderGrid();
        notify('Restored all pages in their original order.');
    });

    $('dl-all').addEventListener('click', function () {
        busy('Building PDF...', function () {
            return Ops.build(org.doc, specFor(org.pages)).then(function (bytes) {
                download(bytes, baseName(org.name) + '-edited.pdf');
                notify('Saved ' + org.pages.length + ' pages (' + formatSize(bytes.length) + ').');
            });
        });
    });

    $('dl-sel').addEventListener('click', function () {
        var sel = selectedPages();
        busy('Building PDF...', function () {
            return Ops.build(org.doc, specFor(sel)).then(function (bytes) {
                download(bytes, baseName(org.name) + '-selected.pdf');
                notify('Saved ' + sel.length + ' selected page' + (sel.length === 1 ? '' : 's') + '.');
            });
        });
    });

    /* ---------- split ---------- */

    function splitMode() { return document.querySelector('input[name="split-mode"]:checked').value; }

    Array.prototype.forEach.call(document.querySelectorAll('input[name="split-mode"]'), function (r) {
        r.addEventListener('change', function () { $('split-ranges').hidden = splitMode() !== 'ranges'; });
    });
    $('split-n').addEventListener('focus', function () { document.querySelector('input[name="split-mode"][value="every"]').checked = true; $('split-ranges').hidden = true; });

    $('split-btn').addEventListener('click', function () {
        busy('Splitting...', function () {
            var mode = splitMode();
            var value = mode === 'every' ? $('split-n').value : $('split-ranges').value;
            var groups = Ops.splitPlan(org.pages.length, mode, value);
            var base = baseName(org.name), width = Math.max(2, String(groups.length).length);

            var files = [];
            return groups.reduce(function (chain, group, gi) {
                return chain.then(function () {
                    return Ops.build(org.doc, specFor(group.map(function (i) { return org.pages[i]; }))).then(function (bytes) {
                        var label = mode === 'each' ? 'page-' + pad(gi + 1, width) : 'part-' + pad(gi + 1, width);
                        files.push({ name: base + '-' + label + '.pdf', data: bytes });
                    });
                });
            }, Promise.resolve()).then(function () {
                if (files.length === 1) {
                    download(files[0].data, files[0].name);
                    notify('Saved ' + files[0].name + '.');
                } else {
                    download(Ops.zip(files), base + '-split.zip', 'application/zip');
                    notify('Split into ' + files.length + ' PDFs (ZIP).');
                }
            });
        });
    });

    /* ================================================================== IMAGES TO PDF */

    var images = [];

    function describeImage(file, bytes) {
        var kind = Ops.sniffImage(bytes);
        if (kind === 'png' || (kind === 'jpg' && Ops.jpegOrientation(bytes) === 1)) {
            return Promise.resolve({ bytes: bytes, kind: kind, mime: kind === 'png' ? 'image/png' : 'image/jpeg' });
        }
        // Rotated phone photos (EXIF) and formats pdf-lib cannot embed (WebP, GIF, BMP...) are redrawn on a canvas,
        // which applies the camera rotation and gives plain pixels.
        var asJpeg = kind === 'jpg';
        return createImageBitmap(new Blob([bytes]), { imageOrientation: 'from-image' }).then(function (bitmap) {
            var canvas = document.createElement('canvas');
            canvas.width = bitmap.width; canvas.height = bitmap.height;
            var ctx = canvas.getContext('2d');
            if (asJpeg) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); }
            ctx.drawImage(bitmap, 0, 0);
            if (bitmap.close) bitmap.close();
            return new Promise(function (resolve, reject) {
                canvas.toBlob(function (blob) { blob ? resolve(blob) : reject(new Error('conversion failed')); },
                              asJpeg ? 'image/jpeg' : 'image/png', 0.92);
            });
        }).then(function (blob) { return readBytes(blob).then(function (out) {
            return { bytes: out, kind: asJpeg ? 'jpg' : 'png', mime: blob.type };
        }); }).catch(function () { throw new PdfError(file.name + ' could not be read as an image.'); });
    }

    function renderImages() {
        var list = $('image-list');
        list.textContent = '';
        images.forEach(function (img, i) {
            var li = el('li', 'file-item');
            var thumb = document.createElement('img');
            thumb.src = img.url; thumb.alt = ''; thumb.className = 'thumb';
            li.appendChild(thumb);

            var info = el('div', 'file-info');
            info.appendChild(el('span', 'file-name', img.name));
            info.appendChild(el('span', 'muted small', 'Page ' + (i + 1) + ' · ' + formatSize(img.bytes.length)));
            li.appendChild(info);

            var up = button('↑', 'icon-btn', 'Move ' + img.name + ' up', function () { moveItem(images, i, i - 1, renderImages); });
            var down = button('↓', 'icon-btn', 'Move ' + img.name + ' down', function () { moveItem(images, i, i + 1, renderImages); });
            var rm = button('×', 'icon-btn danger', 'Remove ' + img.name, function () {
                URL.revokeObjectURL(img.url); images.splice(i, 1); renderImages();
            });
            up.disabled = i === 0; down.disabled = i === images.length - 1;
            [up, down, rm].forEach(function (b) { li.appendChild(b); });
            list.appendChild(li);
        });
        $('img-btn').disabled = images.length === 0;
        $('img-clear').disabled = images.length === 0;
    }

    function addImages(fileList) {
        var files = Array.prototype.slice.call(fileList).filter(function (f) { return /^image\//.test(f.type) || /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(f.name); });
        if (!files.length) { notify('No image files found.', 'error'); return; }

        busy('Reading images...', function () {
            var failed = [];
            return files.reduce(function (chain, file) {
                return chain.then(function () {
                    return readBytes(file).then(function (bytes) { return describeImage(file, bytes); }).then(function (img) {
                        images.push({ name: file.name, bytes: img.bytes, kind: img.kind, url: URL.createObjectURL(new Blob([img.bytes], { type: img.mime })) });
                    }).catch(function (e) { failed.push(e.message || String(e)); });
                });
            }, Promise.resolve()).then(function () {
                renderImages();
                if (failed.length) notify(failed.join(' '), 'error');
            });
        });
    }

    dropHandlers.images = addImages;
    $('images-input').addEventListener('change', function () { addImages(this.files); this.value = ''; });
    $('img-clear').addEventListener('click', function () {
        images.forEach(function (i) { URL.revokeObjectURL(i.url); });
        images = []; renderImages();
    });
    $('img-btn').addEventListener('click', function () {
        busy('Creating PDF...', function () {
            return Ops.imagesToPdf(images.map(function (i) { return { bytes: i.bytes, kind: i.kind }; }),
                                   { pageSize: $('img-size').value, margin: Number($('img-margin').value) }).then(function (bytes) {
                download(bytes, 'images.pdf');
                notify('Created images.pdf with ' + images.length + ' page' + (images.length === 1 ? '' : 's') + ' (' + formatSize(bytes.length) + ').');
            });
        });
    });

    renderMerge();
    renderImages();
})();
