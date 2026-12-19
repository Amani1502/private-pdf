/*
 * PDF operations (merge, rebuild pages, split plans, images to PDF, ZIP writer).
 * Pure logic: no DOM, so it runs in the browser and in Node (that is how the tests use it).
 * Needs pdf-lib available as the global `PDFLib` (browser) or via require (Node).
 */
(function (root) {
    'use strict';

    var Ops = {};

    function lib() {
        if (root.PDFLib) return root.PDFLib;
        throw new Error('pdf-lib is not loaded');
    }

    /** Errors whose message is safe and helpful to show to the user. */
    function PdfError(message) { this.name = 'PdfError'; this.message = message; }
    PdfError.prototype = Object.create(Error.prototype);
    PdfError.prototype.constructor = PdfError;
    Ops.PdfError = PdfError;

    /* ------------------------------------------------------------------ open / save */

    Ops.open = async function (bytes, name) {
        var label = name || 'This file';
        try {
            return await lib().PDFDocument.load(bytes, { updateMetadata: false });
        } catch (e) {
            var msg = String((e && e.message) || e);
            if (/encrypted/i.test(msg)) throw new PdfError(label + ' is password-protected. Remove the password first, then try again.');
            if (/No PDF header|Failed to parse|Invalid|header/i.test(msg)) throw new PdfError(label + ' does not look like a valid PDF file.');
            throw new PdfError(label + ' could not be read: ' + msg);
        }
    };

    /* ------------------------------------------------------------------ merge / rebuild / split */

    /** Join several opened documents into one PDF (returns bytes). */
    Ops.merge = async function (docs) {
        var out = await lib().PDFDocument.create();
        for (var i = 0; i < docs.length; i++) {
            var pages = await out.copyPages(docs[i], docs[i].getPageIndices());
            pages.forEach(function (p) { out.addPage(p); });
        }
        return out.save();
    };

    /**
     * Build a new PDF from some pages of an opened document.
     * spec: [{ index: 0-based page of the source, rotate: extra degrees (multiple of 90) }], in output order.
     */
    Ops.build = async function (srcDoc, spec) {
        if (!spec.length) throw new PdfError('There are no pages to save.');
        var seen = {};
        spec.forEach(function (s) {
            if (seen[s.index]) throw new PdfError('The same page cannot be used twice.');
            seen[s.index] = true;
        });

        var out = await lib().PDFDocument.create();
        var pages = await out.copyPages(srcDoc, spec.map(function (s) { return s.index; }));
        pages.forEach(function (page, i) {
            var extra = (((spec[i].rotate || 0) % 360) + 360) % 360;
            if (extra) page.setRotation(lib().degrees((page.getRotation().angle + extra) % 360));
            out.addPage(page);
        });
        return out.save();
    };

    /**
     * "1-3, 5, 8-"  ->  [0, 1, 2, 4, 7, 8, ...]   (0-based, in the order typed).
     * Forms: N, N-M, N- (to the end), -M (from the start). Throws PdfError with a clear message.
     */
    Ops.parsePageList = function (text, count) {
        var tokens = String(text || '').replace(/\s*-\s*/g, '-').split(/[,\s;]+/).filter(Boolean);
        if (!tokens.length) throw new PdfError('Type page numbers, for example: 1-3, 5, 8-');

        var out = [], seen = {};
        function add(n) {
            if (n < 1 || n > count) throw new PdfError('Page ' + n + ' does not exist (this PDF has ' + count + ' page' + (count === 1 ? '' : 's') + ').');
            if (seen[n]) throw new PdfError('Page ' + n + ' is listed more than once.');
            seen[n] = true;
            out.push(n - 1);
        }

        tokens.forEach(function (tok) {
            var m;
            if ((m = /^(\d+)$/.exec(tok))) add(Number(m[1]));
            else if ((m = /^(\d+)-(\d+)$/.exec(tok))) {
                var a = Number(m[1]), b = Number(m[2]);
                if (a > b) throw new PdfError("'" + tok + "' goes backwards. Write it as " + b + '-' + a + '.');
                for (var n = a; n <= b; n++) add(n);
            } else if ((m = /^(\d+)-$/.exec(tok))) { for (var k = Number(m[1]); k <= count; k++) add(k); }
            else if ((m = /^-(\d+)$/.exec(tok))) { for (var j = 1; j <= Number(m[1]); j++) add(j); }
            else throw new PdfError("'" + tok + "' is not a page or range. Use numbers like 1-3, 5, 8-");
        });
        return out;
    };

    /**
     * Decide how to cut a list of page positions into groups.
     *   mode 'each'   -> one page per file
     *   mode 'every'  -> value = N pages per file
     *   mode 'ranges' -> value = "1-3; 4-6; 9"  (groups separated by ; or a new line)
     * Returns an array of arrays of 0-based positions.
     */
    Ops.splitPlan = function (count, mode, value) {
        var i, groups = [];
        if (mode === 'each') {
            for (i = 0; i < count; i++) groups.push([i]);
        } else if (mode === 'every') {
            var n = Math.floor(Number(value));
            if (!(n >= 1)) throw new PdfError('Pages per file must be 1 or more.');
            for (i = 0; i < count; i += n) {
                var g = [];
                for (var k = i; k < Math.min(count, i + n); k++) g.push(k);
                groups.push(g);
            }
        } else if (mode === 'ranges') {
            var parts = String(value || '').split(/[;\n]+/).map(function (s) { return s.trim(); }).filter(Boolean);
            if (!parts.length) throw new PdfError('Type the ranges, for example: 1-3; 4-6; 9');
            parts.forEach(function (p) { groups.push(Ops.parsePageList(p, count)); });
        } else {
            throw new PdfError('Unknown split mode.');
        }
        return groups;
    };

    /* ------------------------------------------------------------------ images -> PDF */

    /** Detect the real image type from the first bytes ('jpg', 'png' or null). */
    Ops.sniffImage = function (bytes) {
        if (bytes.length > 3 && bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) return 'jpg';
        if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) return 'png';
        return null;
    };

    /** EXIF orientation of a JPEG (1 = normal, 6 = rotated 90 degrees, ...). Returns 1 when unknown. */
    Ops.jpegOrientation = function (bytes) {
        try {
            if (bytes[0] !== 0xFF || bytes[1] !== 0xD8) return 1;
            var pos = 2;
            while (pos + 4 < bytes.length) {
                if (bytes[pos] !== 0xFF) return 1;
                var marker = bytes[pos + 1], len = (bytes[pos + 2] << 8) | bytes[pos + 3];
                if (marker === 0xDA || marker === 0xD9) return 1;                      // image data starts: no EXIF found
                if (marker === 0xE1 && bytes[pos + 4] === 0x45 && bytes[pos + 5] === 0x78 && bytes[pos + 6] === 0x69 && bytes[pos + 7] === 0x66) {
                    var tiff = pos + 10, little = bytes[tiff] === 0x49;
                    var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
                    var u16 = function (o) { return view.getUint16(o, little); };
                    var u32 = function (o) { return view.getUint32(o, little); };
                    var ifd = tiff + u32(tiff + 4), entries = u16(ifd);
                    for (var i = 0; i < entries; i++) {
                        var e = ifd + 2 + i * 12;
                        if (u16(e) === 0x0112) { var v = u16(e + 8); return v >= 1 && v <= 8 ? v : 1; }
                    }
                    return 1;
                }
                pos += 2 + len;
            }
        } catch (e) { /* damaged EXIF: treat as normal */ }
        return 1;
    };

    var PAGE_SIZES = { a4: [595.28, 841.89], letter: [612, 792] };

    /**
     * items: [{ bytes: Uint8Array, kind: 'jpg' | 'png' }]
     * opts:  { pageSize: 'fit' | 'a4' | 'letter', margin: points }
     * 'fit' makes every page exactly as big as its image; a4/letter centre the image on a standard page
     * (landscape automatically for wide images).
     */
    Ops.imagesToPdf = async function (items, opts) {
        opts = opts || {};
        if (!items.length) throw new PdfError('Add at least one image.');
        var size = opts.pageSize || 'a4', margin = Math.max(0, Number(opts.margin) || 0);
        var out = await lib().PDFDocument.create();

        for (var i = 0; i < items.length; i++) {
            var it = items[i], img;
            try { img = it.kind === 'png' ? await out.embedPng(it.bytes) : await out.embedJpg(it.bytes); }
            catch (e) { throw new PdfError('Image ' + (i + 1) + ' could not be read: ' + ((e && e.message) || e)); }

            var w = img.width, h = img.height, pw, ph, dw, dh, x, y;
            if (size === 'fit') {
                var shrink = Math.min(1, 14000 / (Math.max(w, h) * 0.75));       // PDF pages cannot exceed 14400 pt
                pw = dw = w * 0.75 * shrink; ph = dh = h * 0.75 * shrink; x = y = 0;
            } else {
                var base = PAGE_SIZES[size] || PAGE_SIZES.a4;
                pw = w > h ? base[1] : base[0]; ph = w > h ? base[0] : base[1];
                var scale = Math.min((pw - 2 * margin) / w, (ph - 2 * margin) / h);
                dw = w * scale; dh = h * scale; x = (pw - dw) / 2; y = (ph - dh) / 2;
            }
            out.addPage([pw, ph]).drawImage(img, { x: x, y: y, width: dw, height: dh });
        }
        return out.save();
    };

    /* ------------------------------------------------------------------ ZIP writer (no compression; PDFs are already compressed) */

    var crcTable = null;
    function crc32(bytes) {
        if (!crcTable) {
            crcTable = new Uint32Array(256);
            for (var n = 0; n < 256; n++) {
                var c = n;
                for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
                crcTable[n] = c >>> 0;
            }
        }
        var crc = 0xFFFFFFFF;
        for (var i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
        return (crc ^ 0xFFFFFFFF) >>> 0;
    }
    Ops.crc32 = crc32;

    /** files: [{ name, data: Uint8Array }]  ->  Uint8Array of a .zip archive. */
    Ops.zip = function (files) {
        var enc = new TextEncoder(), now = new Date();
        var dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
        var dosDate = ((Math.max(1980, now.getFullYear()) - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
        var parts = [], central = [], offset = 0, centralSize = 0;

        files.forEach(function (f) {
            var name = enc.encode(f.name), size = f.data.length, crc = crc32(f.data);

            var local = new Uint8Array(30 + name.length), lv = new DataView(local.buffer);
            lv.setUint32(0, 0x04034B50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x0800, true);   // 0x0800 = UTF-8 names
            lv.setUint16(8, 0, true);                                                                    // 0 = stored
            lv.setUint16(10, dosTime, true); lv.setUint16(12, dosDate, true);
            lv.setUint32(14, crc, true); lv.setUint32(18, size, true); lv.setUint32(22, size, true);
            lv.setUint16(26, name.length, true); local.set(name, 30);

            var cen = new Uint8Array(46 + name.length), cv = new DataView(cen.buffer);
            cv.setUint32(0, 0x02014B50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true);
            cv.setUint16(12, dosTime, true); cv.setUint16(14, dosDate, true);
            cv.setUint32(16, crc, true); cv.setUint32(20, size, true); cv.setUint32(24, size, true);
            cv.setUint16(28, name.length, true); cv.setUint32(42, offset, true); cen.set(name, 46);

            parts.push(local, f.data);
            central.push(cen);
            offset += local.length + size;
            centralSize += cen.length;
        });

        var end = new Uint8Array(22), ev = new DataView(end.buffer);
        ev.setUint32(0, 0x06054B50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
        ev.setUint32(12, centralSize, true); ev.setUint32(16, offset, true);

        var all = parts.concat(central, [end]), total = 0, pos = 0;
        all.forEach(function (p) { total += p.length; });
        var result = new Uint8Array(total);
        all.forEach(function (p) { result.set(p, pos); pos += p.length; });
        return result;
    };

    root.PDFOps = Ops;
    if (typeof module !== 'undefined' && module.exports) module.exports = Ops;
})(typeof window !== 'undefined' ? window : globalThis);
