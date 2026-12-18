// Read GPS tracks in the browser: GPX, TCX and FIT files, gzipped or not,
// and whole Strava account archives (.zip). Nothing is uploaded.
// Needs /js/fflate.min.js (window.fflate) for .gz and .zip.
(function (global) {
  'use strict';
  const SEMI = 180 / 2147483648;           // FIT semicircles to degrees
  const FIT_EPOCH = 631065600;             // 1989-12-31 in Unix seconds

  function parseXmlTrack(text, kind) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('bad xml');
    const pts = [];
    let when = null;
    if (kind === 'tcx') {
      for (const tp of doc.getElementsByTagNameNS('*', 'Trackpoint')) {
        const la = parseFloat(tp.getElementsByTagNameNS('*', 'LatitudeDegrees')[0]?.textContent);
        const lo = parseFloat(tp.getElementsByTagNameNS('*', 'LongitudeDegrees')[0]?.textContent);
        if (Number.isFinite(la) && Number.isFinite(lo)) pts.push([la, lo]);
        if (!when) { const t = tp.getElementsByTagNameNS('*', 'Time')[0]?.textContent; if (t && !isNaN(Date.parse(t))) when = new Date(t); }
      }
      if (!when) { const id = doc.getElementsByTagNameNS('*', 'Id')[0]?.textContent; if (id && !isNaN(Date.parse(id))) when = new Date(id); }
    } else {
      for (const tag of ['trkpt', 'rtept']) {
        for (const p of doc.getElementsByTagNameNS('*', tag)) {
          const la = parseFloat(p.getAttribute('lat')), lo = parseFloat(p.getAttribute('lon'));
          if (Number.isFinite(la) && Number.isFinite(lo)) pts.push([la, lo]);
        }
      }
      const t = doc.getElementsByTagNameNS('*', 'time')[0]?.textContent;
      if (t && !isNaN(Date.parse(t))) when = new Date(t);
    }
    const name = doc.getElementsByTagNameNS('*', 'name')[0]?.textContent?.trim() || null;
    return { pts, when, name };
  }

  // Minimal FIT reader: position and time from "record" messages (global number 20).
  function parseFit(buf) {
    const dv = new DataView(buf instanceof ArrayBuffer ? buf : buf.buffer, buf.byteOffset || 0, buf.byteLength);
    const hsize = dv.getUint8(0);
    if (dv.byteLength < 12 || String.fromCharCode(dv.getUint8(8), dv.getUint8(9), dv.getUint8(10), dv.getUint8(11)) !== '.FIT') throw new Error('not FIT');
    const end = Math.min(dv.byteLength, hsize + dv.getUint32(4, true));
    const defs = {};
    const pts = [];
    let pos = hsize, lastTs = null, firstTs = null;
    const readField = (off, size, little, base) => {
      const t = base & 0x1F;
      if (size === 1) return t === 1 ? dv.getInt8(off) : dv.getUint8(off);
      if (size === 2) return t === 3 ? dv.getInt16(off, little) : dv.getUint16(off, little);
      if (size === 4) return t === 5 ? dv.getInt32(off, little) : dv.getUint32(off, little);
      return null;
    };
    while (pos < end) {
      const h = dv.getUint8(pos++);
      if (h & 0x80) {                                     // compressed timestamp data message
        const def = defs[(h >> 5) & 3]; if (!def) break;
        const off = h & 0x1F;
        if (lastTs != null) lastTs = lastTs + ((off - (lastTs & 0x1F)) & 0x1F);
        pos = readData(def, pos, lastTs);
      } else if (h & 0x40) {                              // definition message
        const local = h & 0x0F, dev = h & 0x20;
        const little = dv.getUint8(pos + 1) === 0;
        const global = dv.getUint16(pos + 2, little);
        const n = dv.getUint8(pos + 4);
        pos += 5;
        const fields = [];
        for (let i = 0; i < n; i++, pos += 3) fields.push({ num: dv.getUint8(pos), size: dv.getUint8(pos + 1), base: dv.getUint8(pos + 2) });
        let devSize = 0;
        if (dev) { const nd = dv.getUint8(pos++); for (let i = 0; i < nd; i++, pos += 3) devSize += dv.getUint8(pos + 1); }
        defs[local] = { global, little, fields, devSize };
      } else {                                            // normal data message
        const def = defs[h & 0x0F]; if (!def) break;
        pos = readData(def, pos, null);
      }
    }
    function readData(def, p, compressedTs) {
      let lat = null, lng = null, ts = compressedTs;
      for (const f of def.fields) {
        if (def.global === 20 || f.num === 253) {
          const v = readField(p, f.size, def.little, f.base);
          if (def.global === 20 && f.num === 0) lat = v;
          else if (def.global === 20 && f.num === 1) lng = v;
          if (f.num === 253 && v != null && v !== 0xFFFFFFFF) { ts = v; lastTs = v; }
        }
        p += f.size;
      }
      p += def.devSize;
      if (def.global === 20 && lat != null && lng != null && lat !== 0x7FFFFFFF && lng !== 0x7FFFFFFF) {
        pts.push([lat * SEMI, lng * SEMI]);
        if (firstTs == null && ts != null) firstTs = ts;
      }
      return p;
    }
    return { pts, when: firstTs != null ? new Date((firstTs + FIT_EPOCH) * 1000) : null, name: null };
  }

  function kindOf(name) {
    const n = name.toLowerCase().replace(/\.gz$/, '');
    if (n.endsWith('.gpx')) return 'gpx';
    if (n.endsWith('.tcx')) return 'tcx';
    if (n.endsWith('.fit')) return 'fit';
    return null;
  }

  // bytes: Uint8Array of one activity file (possibly gzipped)
  function parseBytes(name, bytes) {
    const kind = kindOf(name);
    if (!kind) return null;
    if (/\.gz$/i.test(name)) bytes = global.fflate.gunzipSync(bytes);
    if (kind === 'fit') return parseFit(bytes);
    let text = new TextDecoder('utf-8').decode(bytes);
    if (kind === 'tcx') text = text.replace(/^\s+/, '');   // Strava TCX files can start with spaces
    return parseXmlTrack(text, kind);
  }

  async function readFile(file) {
    return parseBytes(file.name, new Uint8Array(await file.arrayBuffer()));
  }

  // Stream a Strava (or any) archive: calls onTrack(name, track) for each activity file.
  function readZip(file, { onTrack, onProgress }) {
    return new Promise((resolve, reject) => {
      const { Unzip, UnzipInflate } = global.fflate;
      const unzip = new Unzip();
      unzip.register(UnzipInflate);
      let pending = 0, done = false, files = 0, names = {};
      const finish = () => { if (done && pending === 0) resolve({ files, names }); };
      unzip.onfile = (f) => {
        const base = f.name.split('/').pop();
        if (/(^|\/)activities\.csv$/i.test(f.name)) {
          pending++; const chunks = [];
          f.ondata = (err, d, final) => { if (err) { pending--; return; } chunks.push(d); if (final) { names = parseActivitiesCsv(concat(chunks)); pending--; finish(); } };
          f.start(); return;
        }
        if (!kindOf(base) || base.startsWith('._')) return;  // photos, media and Mac metadata are skipped unread
        pending++; files++;
        const chunks = [];
        f.ondata = (err, d, final) => {
          if (err) { pending--; finish(); return; }
          chunks.push(d);
          if (final) {
            try { const t = parseBytes(base, concat(chunks)); if (t) onTrack(base, t); } catch (e) { onTrack(base, null); }
            pending--; finish();
          }
        };
        f.start();
      };
      const reader = file.stream().getReader();
      let read = 0;
      (async () => {
        try {
          for (;;) {
            const { value, done: d } = await reader.read();
            if (d) { unzip.push(new Uint8Array(0), true); break; }
            read += value.length;
            unzip.push(value);
            onProgress && onProgress(read / file.size, files);
            await new Promise(r => setTimeout(r, 0));        // keep the page responsive
          }
          done = true; finish();
        } catch (e) { reject(e); }
      })();
    });
  }

  function concat(chunks) {
    if (chunks.length === 1) return chunks[0];
    let n = 0; for (const c of chunks) n += c.length;
    const out = new Uint8Array(n); let o = 0;
    for (const c of chunks) { out.set(c, o); o += c.length; }
    return out;
  }

  // activities.csv: map file name -> { name, type, date } (column positions vary, so read the header)
  function parseActivitiesCsv(bytes) {
    const text = new TextDecoder().decode(bytes);
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"') q = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else if (c !== '\r') cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    const head = rows.shift() || [];
    const col = (re) => head.findIndex(h => re.test(h));
    const iName = col(/^Activity Name$/i), iType = col(/^Activity Type$/i), iFile = col(/^Filename$/i), iDate = col(/^Activity Date$/i);
    const out = {};
    for (const r of rows) {
      const fn = (r[iFile] || '').split('/').pop();
      if (fn) out[fn] = { name: r[iName] || null, type: r[iType] || null, date: r[iDate] || null };
    }
    return out;
  }

  global.SummitTracks = { parseBytes, readFile, readZip, parseFit, kindOf };
})(window);
