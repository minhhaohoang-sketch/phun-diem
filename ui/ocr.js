/* Đọc chữ trong ảnh chụp bảng tọa độ (chạy trong máy, không cần mạng) và đọc bảng trong PDF. */
(function (root) {
  'use strict';
  const abs = p => new URL(p, location.href).href;
  const SIMD = (function () {
    try { return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])); } catch (e) { return false; }
  })();
  let workerP = null, progressCb = null;

  function loadScript(src) {
    return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Không nạp được ' + src)); document.head.appendChild(s); });
  }
  async function getWorker() {
    if (workerP) return workerP;
    workerP = (async () => {
      if (!root.Tesseract) await loadScript('vendor/tesseract.min.js');
      const w = await root.Tesseract.createWorker('eng', 1, {
        workerPath: abs('vendor/worker.min.js'),
        corePath: abs(SIMD ? 'vendor/core/tesseract-core-simd-lstm.wasm.js' : 'vendor/core/tesseract-core-lstm.wasm.js'),
        langPath: abs('vendor/lang'),
        gzip: true,
        workerBlobURL: false,
        cacheMethod: 'none',
        logger: m => { if (progressCb && m && typeof m.progress === 'number') progressCb(m.status, m.progress); }
      });
      await w.setParameters({
        tessedit_pageseg_mode: '6',
        preserve_interword_spaces: '1',
        tessedit_char_whitelist: ' 0123456789.,-+ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_/()#',
        user_defined_dpi: '300'
      });
      return w;
    })();
    workerP.catch(() => { workerP = null; });
    return workerP;
  }

  // ---------- Xử lý ảnh ----------
  async function toCanvas(src) {
    let bmp;
    if (src instanceof HTMLCanvasElement) bmp = src;
    else bmp = await createImageBitmap(src);
    const w0 = bmp.width, h0 = bmp.height;
    let k = Math.min(1, 2400 / Math.max(w0, h0));
    if (Math.max(w0, h0) * k < 1400) k = 1400 / Math.max(w0, h0);
    const c = document.createElement('canvas');
    c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
    const x = c.getContext('2d', { willReadFrequently: true });
    x.imageSmoothingQuality = 'high';
    x.drawImage(bmp, 0, 0, c.width, c.height);
    return c;
  }
  // Làm phẳng ánh sáng: chia cho nền mờ
  function normalize(c) {
    const W = c.width, H = c.height, x = c.getContext('2d', { willReadFrequently: true });
    const small = document.createElement('canvas'); small.width = Math.max(8, Math.round(W / 24)); small.height = Math.max(8, Math.round(H / 24));
    const sx = small.getContext('2d', { willReadFrequently: true });
    sx.filter = 'blur(2px)';
    sx.drawImage(c, 0, 0, small.width, small.height);
    const bgc = document.createElement('canvas'); bgc.width = W; bgc.height = H;
    const bx = bgc.getContext('2d', { willReadFrequently: true });
    bx.imageSmoothingQuality = 'high';
    bx.drawImage(small, 0, 0, W, H);
    const img = x.getImageData(0, 0, W, H), bg = bx.getImageData(0, 0, W, H).data, d = img.data;
    const gray = new Uint8ClampedArray(W * H);
    for (let i = 0, j = 0; i < d.length; i += 4, j++) {
      const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      const b = Math.max(40, Math.max(0.299 * bg[i] + 0.587 * bg[i + 1] + 0.114 * bg[i + 2], g));
      gray[j] = Math.min(255, g / b * 255);
    }
    return { W, H, gray };
  }
  // Ước góc nghiêng theo độ nét của các hàng chữ
  function skewAngle(G) {
    const { W, H, gray } = G;
    const k = Math.min(1, 700 / W), w = Math.round(W * k), h = Math.round(H * k);
    const pts = [];
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 2) {
      const v = gray[Math.floor(y / k) * W + Math.floor(x / k)];
      if (v < 140) pts.push(x, y);
    }
    let best = 0, bestScore = -1;
    for (let a = -6; a <= 6.001; a += 0.25) {
      const t = Math.tan(a * Math.PI / 180), bins = new Float64Array(h + w);
      for (let i = 0; i < pts.length; i += 2) { const yy = Math.round(pts[i + 1] - pts[i] * t + w * 0.2); if (yy >= 0 && yy < bins.length) bins[yy]++; }
      let s = 0; for (let i = 1; i < bins.length; i++) { const dd = bins[i] - bins[i - 1]; s += dd * dd; }
      if (s > bestScore) { bestScore = s; best = a; }
    }
    return best;
  }
  function rotateCanvas(c, deg) {
    if (Math.abs(deg) < 0.2) return c;
    const r = deg * Math.PI / 180, W = c.width, H = c.height;
    const nw = Math.round(Math.abs(W * Math.cos(r)) + Math.abs(H * Math.sin(r))), nh = Math.round(Math.abs(W * Math.sin(r)) + Math.abs(H * Math.cos(r)));
    const o = document.createElement('canvas'); o.width = nw; o.height = nh;
    const x = o.getContext('2d', { willReadFrequently: true });
    x.fillStyle = '#fff'; x.fillRect(0, 0, nw, nh);
    x.translate(nw / 2, nh / 2); x.rotate(-r); x.drawImage(c, -W / 2, -H / 2);
    return o;
  }
  // Ảnh đen trắng, xóa đường kẻ bảng dài
  function cleanCanvas(G) {
    const { W, H, gray } = G;
    const bin = new Uint8Array(W * H);
    for (let i = 0; i < gray.length; i++) bin[i] = gray[i] < 205 ? 1 : 0;
    const kill = new Uint8Array(W * H);
    const minH = Math.round(W * 0.18), minV = Math.round(H * 0.08);
    for (let y = 0; y < H; y++) {
      let run = 0;
      for (let x = 0; x <= W; x++) {
        const v = x < W ? bin[y * W + x] : 0;
        if (v) run++; else { if (run >= minH) for (let k = x - run; k < x; k++) { kill[y * W + k] = 1; } run = 0; }
      }
    }
    for (let x = 0; x < W; x++) {
      let run = 0;
      for (let y = 0; y <= H; y++) {
        const v = y < H ? bin[y * W + x] : 0;
        if (v) run++; else { if (run >= minV) for (let k = y - run; k < y; k++) kill[k * W + x] = 1; run = 0; }
      }
    }
    // nới vùng xóa thêm 1 điểm ảnh quanh đường kẻ
    const kill2 = new Uint8Array(W * H);
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const j = y * W + x;
      if (kill[j] || kill[j - 1] || kill[j + 1] || kill[j - W] || kill[j + W]) kill2[j] = 1;
    }
    const o = document.createElement('canvas'); o.width = W; o.height = H;
    const x = o.getContext('2d');
    const img = x.createImageData(W, H), d = img.data;
    for (let i = 0, j = 0; j < W * H; i += 4, j++) {
      let g = gray[j];
      if (kill2[j]) g = 255;
      // làm dày nhẹ tương phản
      g = g < 120 ? 0 : g > 165 ? 255 : (g - 120) * 255 / 45;
      d[i] = d[i + 1] = d[i + 2] = g; d[i + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    return o;
  }

  // ---------- Từ chữ thành bảng ----------
  function isNumTok(t) { return /^[-+]?\d[\d.,]*$/.test(t); }
  function wordsToRows(lines) {
    // lines: [{words:[{t,conf,x0,x1,y0,y1}]}]; chia cột theo khoảng trống chung
    const data = lines.filter(l => l.words.filter(w => isNumTok(w.t)).length >= 2);
    const src = data.length >= 2 ? data : lines;
    let minX = Infinity, maxX = -Infinity;
    for (const l of src) for (const w of l.words) { minX = Math.min(minX, w.x0); maxX = Math.max(maxX, w.x1); }
    if (!isFinite(minX)) return [];
    const B = 4, n = Math.ceil((maxX - minX) / B) + 2, cov = new Int32Array(n);
    let ch = 0, cnt = 0;
    for (const l of src) for (const w of l.words) {
      for (let k = Math.floor((w.x0 - minX) / B); k <= Math.floor((w.x1 - minX) / B); k++) cov[k]++;
      if (w.t.length) { ch += (w.x1 - w.x0) / w.t.length; cnt++; }
    }
    const charW = cnt ? ch / cnt : 15, minGap = Math.max(2, Math.round(charW * 1.3 / B));
    const thr = Math.max(0, Math.floor(src.length * 0.08));
    // ranh giới cột: vùng trũng (độ phủ thấp) giữa hai cột, chỗ thấp nhất gần như trống
    const bounds = [];
    const low = Math.max(thr, Math.floor(src.length * 0.35)), deep = Math.max(thr, Math.floor(src.length * 0.15));
    let k0 = -1;
    for (let k = 0; k <= n; k++) {
      const v = k < n ? cov[k] : Infinity;
      if (v <= low) { if (k0 < 0) k0 = k; continue; }
      if (k0 > 0) {
        let mn = Infinity; for (let j = k0; j < k; j++) mn = Math.min(mn, cov[j]);
        const wide = k - k0 >= minGap, deepOk = mn <= deep && k - k0 >= 2;
        if ((wide && mn <= low) || deepOk) {
          let sx = 0, sn = 0; for (let j = k0; j < k; j++) if (cov[j] <= mn + 1) { sx += j; sn++; }
          bounds.push(minX + (sx / sn + 0.5) * B);
        }
      }
      k0 = -1;
    }
    const colOf = xc => { let c = 0; while (c < bounds.length && xc > bounds[c]) c++; return c; };
    const rows = [];
    for (const l of lines) {
      const cells = [];
      for (const w of l.words) {
        const c = colOf((w.x0 + w.x1) / 2);
        if (!cells[c]) cells[c] = { t: w.t, conf: w.conf };
        else { cells[c].t += (/[\d]$/.test(cells[c].t) && /^[\d]/.test(w.t) ? '' : ' ') + w.t; cells[c].conf = Math.min(cells[c].conf, w.conf); }
      }
      for (let i = 0; i < cells.length; i++) if (!cells[i]) cells[i] = { t: '', conf: 100 };
      if (!cells.some(c => c.t)) continue;
      rows.push({ cells, x0: Math.min(...l.words.map(w => w.x0)), x1: Math.max(...l.words.map(w => w.x1)), y0: Math.min(...l.words.map(w => w.y0)), y1: Math.max(...l.words.map(w => w.y1)) });
    }
    return rows;
  }
  // sửa lỗi đọc hay gặp trong ô số
  function fixNum(t) {
    const s = t.replace(/\s+/g, '');
    const digits = (s.match(/\d/g) || []).length, letters = (s.match(/[A-Za-z]/g) || []).length;
    if (/^[-+]?[\dOoIlSB.,]+$/.test(s) && digits >= 4 && letters <= 1) return s.replace(/[Oo]/g, '0').replace(/[Il]/g, '1').replace(/S/g, '5').replace(/B/g, '8');
    if (digits >= 4 && /^[-+]?[\d.,\s]+$/.test(t)) return s;
    return t.trim();
  }

  // chỉnh theo cả cột: tên điểm viết hoa, chèn dấu chấm thập phân bị mất
  function tidyColumns(rows) {
    const nc = Math.max(0, ...rows.map(r => r.cells.length));
    for (let c = 0; c < nc; c++) {
      const cells = rows.map(r => r.cells[c]).filter(x => x && x.t);
      if (cells.length < 2) continue;
      // cột tên điểm: chữ cái rồi số (C12, M3, GPS-1)
      const nameLike = cells.filter(x => /^[A-Za-z|]{1,4}[-_.]?[\dOoIl|]+[A-Za-z]?$/.test(x.t)).length;
      if (nameLike >= cells.length * 0.5) {
        for (const x of cells) {
          const m = x.t.match(/^([A-Za-z|]{1,4})([-_.]?)([\dOoIl|]+)([A-Za-z]?)$/);
          if (!m) { if (rows.indexOf(rows.find(r => r.cells[c] === x)) > 0) { x.conf = Math.min(x.conf, 50); x.odd = true; } continue; }
          let pre = m[1].replace(/\|/g, 'I');
          if (/^[cosvwxzukp]+$/.test(pre)) pre = pre.toUpperCase();
          const num = m[3].replace(/[Il|]/g, '1').replace(/[Oo]/g, '0');
          const t = pre + m[2] + num + m[4];
          if (t !== x.t) { x.t = t; }
        }
        continue;
      }
      // cột số: đa số có dấu chấm với cùng số chữ số thập phân
      const dec = {}; let withDot = 0;
      for (const x of cells) { const m = x.t.match(/^[-+]?(\d+)\.(\d+)$/); if (m) { withDot++; const k = m[1].length + ':' + m[2].length; dec[k] = (dec[k] || 0) + 1; } }
      if (withDot < cells.length * 0.5) continue;
      const best = Object.entries(dec).sort((p, q) => q[1] - p[1])[0];
      const [ni, nd] = best[0].split(':').map(Number);
      for (const x of cells) {
        const m = x.t.match(/^([-+]?)(\d+)$/);
        if (m && m[2].length === ni + nd && nd > 0) { x.t = m[1] + m[2].slice(0, ni) + '.' + m[2].slice(ni); x.conf = Math.min(x.conf, 60); x.fixed = true; }
        else if (m && ni <= 2 && m[2].length > nd && m[2].length <= nd + 2) { x.t = m[1] + m[2].slice(0, m[2].length - nd) + '.' + m[2].slice(-nd); x.conf = Math.min(x.conf, 60); x.fixed = true; }
      }
    }
    // dãy số thứ tự (TT 1, 2, 3… hoặc C1, C2, C3…): ô phá nhịp thì đánh dấu để soát
    for (let c = 0; c < nc; c++) {
      const v = rows.map(r => { const x = r.cells[c]; const m = x && x.t.match(/^([A-Za-z]*)[-_.]?(\d{1,5})$/); return m ? +m[2] : null; });
      let seq = 0, tot = 0;
      for (let i = 1; i < v.length; i++) if (v[i] != null && v[i - 1] != null) { tot++; if (v[i] === v[i - 1] + 1) seq++; }
      if (tot < 4 || seq < tot * 0.6) continue;
      for (let i = 0; i < v.length; i++) {
        if (v[i] == null) continue;
        const a = i > 0 ? v[i - 1] : null, b = i + 1 < v.length ? v[i + 1] : null;
        const bad = (a != null && b != null && b === a + 2 && v[i] !== a + 1) || (a == null && b != null && v[i] !== b - 1 && i > 0) || (b == null && a != null && v[i] !== a + 1 && i + 1 < v.length);
        if (bad) for (const x of rows[i].cells) if (x && x.t) { x.conf = Math.min(x.conf, 50); x.odd = true; }
      }
    }
    return rows;
  }

  async function readImage(src, onProgress) {
    progressCb = onProgress || null;
    const c0 = await toCanvas(src);
    const G0 = normalize(c0);
    const ang = skewAngle(G0);
    let c = c0, G = G0;
    if (Math.abs(ang) >= 0.2) { c = rotateCanvas(c0, ang); G = normalize(c); }
    const clean = cleanCanvas(G);
    const w = await getWorker();
    const r = await w.recognize(clean, {}, { blocks: true, text: false });
    const lines = [];
    for (const b of r.data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) {
      // tự tách chữ thành từng ô theo khoảng trống giữa các ký tự (không dựa vào dấu cách của bộ đọc)
      const sy = [];
      for (const wd of l.words || []) for (const c of wd.symbols || []) if (c.text && c.text.trim()) sy.push({ t: c.text.trim(), conf: c.confidence, x0: c.bbox.x0, x1: c.bbox.x1, y0: c.bbox.y0, y1: c.bbox.y1 });
      if (!sy.length) continue;
      sy.sort((p, q) => p.x0 - q.x0);
      const hs = sy.map(c => c.y1 - c.y0).sort((p, q) => p - q), hMed = hs[Math.floor(hs.length / 2)] || 20;
      const words = [];
      let cur = null;
      for (const c of sy) {
        if (cur && c.x0 - cur.x1 < hMed * 0.75) { cur.t += c.t; cur.x1 = Math.max(cur.x1, c.x1); cur.y0 = Math.min(cur.y0, c.y0); cur.y1 = Math.max(cur.y1, c.y1); cur.conf = Math.min(cur.conf, c.conf); }
        else { if (cur) words.push(cur); cur = Object.assign({}, c); }
      }
      if (cur) words.push(cur);
      // bỏ đốm bẩn đọc thành một ký tự nhỏ (o, ., ')
      for (let i = words.length - 1; i >= 0; i--) { const wd = words[i]; if (wd.t.length === 1 && /[oO0.,'`iIl|:;-]/.test(wd.t) && (wd.y1 - wd.y0) < hMed * 0.75) words.splice(i, 1); }
      if (!words.length) continue;
      lines.push({ words });
    }
    const rows = wordsToRows(lines);
    for (const row of rows) for (const cell of row.cells) cell.t = fixNum(cell.t);
    tidyColumns(rows);
    // ảnh cắt từng dòng (từ ảnh màu đã chỉnh nghiêng) để so
    const L = rows.length ? Math.min(...rows.map(r => r.x0)) : 0, R = rows.length ? Math.max(...rows.map(r => r.x1)) : c.width;
    for (const row of rows) {
      const pad = Math.round((row.y1 - row.y0) * 0.35) + 4;
      const sx = Math.max(0, L - 12), sy = Math.max(0, row.y0 - pad), sw = Math.min(c.width, R + 12) - sx, sh = Math.min(c.height, row.y1 + pad) - sy;
      const k = Math.min(1, 900 / sw);
      const o = document.createElement('canvas'); o.width = Math.max(1, Math.round(sw * k)); o.height = Math.max(1, Math.round(sh * k));
      o.getContext('2d').drawImage(c, sx, sy, sw, sh, 0, 0, o.width, o.height);
      row.crop = o.toDataURL('image/jpeg', 0.6);
    }
    progressCb = null;
    return { rows, angle: ang };
  }

  // ---------- PDF ----------
  let pdfjs = null;
  async function getPdf() {
    if (pdfjs) return pdfjs;
    pdfjs = await import(abs('vendor/pdf.min.mjs'));
    pdfjs.GlobalWorkerOptions.workerSrc = abs('vendor/pdf.worker.min.mjs');
    return pdfjs;
  }
  // Trả về [{type:'text', rows}] hoặc [{type:'image', canvas}] cho từng trang
  async function readPdf(u8, onPage) {
    const lib = await getPdf();
    const doc = await lib.getDocument({ data: u8, isEvalSupported: false }).promise;
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      if (onPage) onPage(i, doc.numPages);
      const pg = await doc.getPage(i);
      const tc = await pg.getTextContent();
      const items = tc.items.filter(it => it.str && it.str.trim());
      const digits = items.filter(it => /\d{3,}/.test(it.str)).length;
      if (digits >= 3) {
        // gom theo hàng (cùng y), mỗi ô là một mục chữ
        const vp = pg.getViewport({ scale: 1 });
        const ws = [];
        for (const it of items) {
          const x = it.transform[4], y = vp.height - it.transform[5], h = Math.abs(it.transform[3]) || 8;
          // một mục có thể chứa nhiều ô cách nhau bằng khoảng trắng dài
          const parts = it.str.split(/\s{2,}/);
          const cw = (it.width || it.str.length * h * 0.5) / Math.max(1, it.str.length);
          let off = 0;
          for (const ptxt of parts) {
            const idx = it.str.indexOf(ptxt, off);
            const t = ptxt.trim(); if (t) ws.push({ t, conf: 100, x0: x + idx * cw, x1: x + (idx + ptxt.length) * cw, y0: y - h, y1: y, yc: y - h / 2, h });
            off = idx + ptxt.length;
          }
        }
        ws.sort((a, b) => a.yc - b.yc || a.x0 - b.x0);
        const lines = [];
        for (const w of ws) {
          const l = lines[lines.length - 1];
          if (l && Math.abs(l.yc - w.yc) < w.h * 0.5) { l.words.push(w); } else lines.push({ yc: w.yc, words: [w] });
        }
        for (const l of lines) l.words.sort((a, b) => a.x0 - b.x0);
        pages.push({ type: 'text', rows: tidyColumns(wordsToRows(lines).map(r => (r.cells.forEach(c => c.t = fixNum(c.t)), r))) });
      } else {
        const vp1 = pg.getViewport({ scale: 1 });
        const sc = Math.min(4, 2200 / Math.max(vp1.width, vp1.height));
        const vp = pg.getViewport({ scale: sc });
        const cv = document.createElement('canvas'); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
        const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height);
        await pg.render({ canvasContext: cx, viewport: vp }).promise;
        pages.push({ type: 'image', canvas: cv });
      }
    }
    return pages;
  }

  root.OCR = { readImage, readPdf, getWorker, wordsToRows, fixNum, tidyColumns, SIMD };
})(typeof self !== 'undefined' ? self : this);
