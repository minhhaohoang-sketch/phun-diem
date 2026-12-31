/* Phun điểm - bộ lệnh vẽ 2D kiểu AutoCAD
   Hình vẽ lưu theo công trình (cur.draw), tọa độ lưu theo hệ gốc của file điểm (E = X, N = Y).
   Mọi số gõ vào (tọa độ, góc) hiểu theo hệ đang xem: hệ giả định nếu đang bật. */
(function () {
  'use strict';
  const C = window.__pdCore;
  const $ = id => document.getElementById(id);
  const PI = Math.PI, TAU = 2 * PI;
  const CANCEL = { cancel: true };

  // ---------- Trạng thái ----------
  const CAD = { active: false };
  window.CAD = CAD;
  let D = null;               // dữ liệu hình vẽ của công trình đang mở
  let req = null;             // yêu cầu nhập đang chờ {type, prompt, opts, base, resolve, reject, preview}
  let running = null;         // tên lệnh đang chạy
  let lastCmd = null;
  let cursor = null;          // [x, y] màn hình
  let snap = null;            // {w:[E,N], kind}
  let drag = null;            // {x0,y0,x1,y1, kind:'cursor'|'win'}
  const sel = new Set();      // id đối tượng đang chọn
  let undoSt = [], redoSt = [];
  let resText = '';           // dòng kết quả
  let tempGeo = null;         // hình tạm (đường đi, vùng diện tích)
  let lastBatch = [];         // tên các điểm vừa lấy từ hình vẽ

  const DEF_LAYERS = [
    { n: '0', c: 7, on: 1 }, { n: 'Truc', c: 1, on: 1 }, { n: 'Tuong', c: 2, on: 1 }, { n: 'Mong', c: 30, on: 1 },
    { n: 'Tim cot', c: 6, on: 1 }, { n: 'Kich thuoc', c: 3, on: 1 }, { n: 'Chu', c: 7, on: 1 }
  ];
  const PALETTE = [1, 2, 3, 4, 5, 6, 7, 8, 30, 40, 140, 210];
  const ALIAS = {
    L: 'LINE', LINE: 'LINE', PL: 'PLINE', PLINE: 'PLINE', REC: 'RECTANG', RECTANG: 'RECTANG', RECTANGLE: 'RECTANG',
    C: 'CIRCLE', CIRCLE: 'CIRCLE', A: 'ARC', ARC: 'ARC', PO: 'POINT', POINT: 'POINT', T: 'TEXT', DT: 'TEXT', TEXT: 'TEXT',
    M: 'MOVE', MOVE: 'MOVE', CO: 'COPY', CP: 'COPY', COPY: 'COPY', RO: 'ROTATE', ROTATE: 'ROTATE', MI: 'MIRROR', MIRROR: 'MIRROR',
    O: 'OFFSET', OFFSET: 'OFFSET', TR: 'TRIM', TRIM: 'TRIM', EX: 'EXTEND', EXTEND: 'EXTEND', F: 'FILLET', FILLET: 'FILLET',
    E: 'ERASE', ERASE: 'ERASE', DEL: 'ERASE', AR: 'ARRAY', ARRAY: 'ARRAY',
    DI: 'DIST', DIST: 'DIST', AN: 'ANGLE', ANGLE: 'ANGLE', AA: 'AREA', AREA: 'AREA', DIM: 'DIM', DAL: 'DIM', DLI: 'DIM',
    U: 'UNDO', UNDO: 'UNDO', REDO: 'REDO', LA: 'LAYER', LAYER: 'LAYER', COL: 'COLOR', COLOR: 'COLOR',
    OR: 'ORTHO', ORTHO: 'ORTHO', OS: 'OSNAP', OSNAP: 'OSNAP', Z: 'ZOOM', ZOOM: 'ZOOM',
    GOC: 'GOC', KHEP: 'KHEP', LD: 'LAYDIEM', QD: 'QUET', LL: 'THEOLOP', DIV: 'DIVIDE', DIVIDE: 'DIVIDE', ME: 'MEASURE', MEASURE: 'MEASURE',
    TT: 'THUTU', BANG: 'BANG'
  };
  const NAMES = {
    LINE: 'Đoạn thẳng', PLINE: 'Đa tuyến', RECTANG: 'Chữ nhật', CIRCLE: 'Đường tròn', ARC: 'Cung tròn', POINT: 'Điểm vẽ', TEXT: 'Chữ',
    MOVE: 'Dời', COPY: 'Sao chép', ROTATE: 'Xoay', MIRROR: 'Đối xứng', OFFSET: 'Dời song song', TRIM: 'Cắt', EXTEND: 'Kéo dài',
    FILLET: 'Bo góc', ERASE: 'Xóa', ARRAY: 'Mảng', DIST: 'Đo dài', ANGLE: 'Đo góc', AREA: 'Diện tích', DIM: 'Kích thước',
    LAYER: 'Lớp', COLOR: 'Màu nét', GOC: 'Gốc 2 điểm', KHEP: 'Kiểm tra khép', LAYDIEM: 'Lấy điểm', QUET: 'Quét lấy điểm',
    THEOLOP: 'Lấy theo lớp', DIVIDE: 'Chia đều', MEASURE: 'Chia theo mét', THUTU: 'Thứ tự đi', BANG: 'Bảng kiểm tra'
  };

  // ---------- Hệ tọa độ: lưu theo hệ gốc, nhập và hiện theo hệ đang xem ----------
  const LT = () => C.LT;
  function w2d(w) { const T = LT(); if (!T) return [w[0], w[1]]; const q = C.toLocal(T, w[0], w[1]); return [q.E, q.N]; }
  function d2w(d) { const T = LT(); if (!T) return [d[0], d[1]]; const q = C.fromLocal(T, d[0], d[1]); return [q.E, q.N]; }
  function phi() { const T = LT(); return T ? T.phi : 0; }
  function dAng(wa) { return wa + phi(); }          // góc hướng trong hệ gốc -> hệ đang xem
  function wAng(da) { return da - phi(); }          // góc hệ đang xem -> hệ gốc
  const sc = w => C.w2s(w[0], w[1]);
  const ws = (x, y) => C.s2w(x, y);
  const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const fmt = (v, d) => C.fmt(v, d);
  const esc = s => C.esc(s);
  function normA(a) { a %= TAU; return a < 0 ? a + TAU : a; }
  function degStr(rad) {
    let d = normA(rad) * 180 / PI; let D0 = Math.floor(d), M = Math.floor((d - D0) * 60), S = Math.round(((d - D0) * 60 - M) * 60);
    if (S === 60) { S = 0; M++; } if (M === 60) { M = 0; D0++; } if (D0 === 360) D0 = 0;
    return D0 + '°' + String(M).padStart(2, '0') + "'" + String(S).padStart(2, '0') + '"';
  }
  function azStr(wa) { return degStr(PI / 2 - dAng(wa)); }   // phương vị từ Bắc của hệ đang xem
  function parseAng(t) {
    t = String(t).trim().replace(',', '.');
    let m = t.match(/^(-?)(\d+(?:\.\d+)?)\s*(?:d|°|\s)\s*(\d+(?:\.\d+)?)?\s*(?:'|m|\s)?\s*(\d+(?:\.\d+)?)?\s*(?:"|s)?$/i);
    if (m && (m[3] != null)) { const v = (+m[2]) + (+(m[3] || 0)) / 60 + (+(m[4] || 0)) / 3600; return (m[1] ? -v : v) * PI / 180; }
    const v = parseFloat(t); return isNaN(v) ? NaN : v * PI / 180;
  }
  function num(t) { const v = C.parseNum(String(t).trim()); return isNaN(v) ? NaN : v; }

  // ---------- Dữ liệu ----------
  function ensureD() {
    const cur = C.cur; if (!cur) return null;
    if (!cur.draw) cur.draw = { v: 1, ents: [], layers: DEF_LAYERS.map(l => Object.assign({}, l)), cl: '0', seq: 1, pref: 'C', th: 0.3, osnap: { end: 1, mid: 1, int: 1, cen: 1, per: 1, nea: 1, pt: 1 }, ortho: 0 };
    D = cur.draw;
    if (!D.osnap) D.osnap = { end: 1, mid: 1, int: 1, cen: 1, per: 1, nea: 1, pt: 1 };
    return D;
  }
  function curD() { const cur = C.cur; return cur ? cur.draw : null; }
  function layerOf(n) { const d = curD(); return d ? d.layers.find(l => l.n === n) : null; }
  function visible(e) { const l = layerOf(e.ly); return !l || l.on; }
  function newEnt(o) { o.id = 'e' + (D.seq++); o.ly = o.ly || D.cl; return o; }
  function save() { C.saveSoon(); C.requestDraw(); }
  function snapshot(withPts) {
    const cur = C.cur;
    const s = { ents: JSON.stringify(D.ents), seq: D.seq };
    if (withPts && cur.file) { s.fid = cur.fileId; s.pts = JSON.stringify(cur.points); s.loc = JSON.stringify(cur.local || null); }
    return s;
  }
  function pushUndo(withPts) { undoSt.push(snapshot(withPts)); if (undoSt.length > 60) undoSt.shift(); redoSt = []; }
  function restoreSnap(s) {
    const cur = C.cur;
    D.ents = JSON.parse(s.ents); D.seq = Math.max(D.seq, s.seq);
    if (s.pts != null) { const f = cur.files.find(x => x.id === s.fid); if (f) { f.points = JSON.parse(s.pts); f.local = JSON.parse(s.loc); } C.afterPointsChanged(); }
    sel.clear(); save(); renderBar();
  }
  function doUndo() {
    if (!undoSt.length) { C.toast('Không còn gì để hoàn tác', 1400); return; }
    const s = undoSt.pop(); redoSt.push(snapshot(s.pts != null)); restoreSnap(s); setRes('Đã hoàn tác');
  }
  function doRedo() {
    if (!redoSt.length) { C.toast('Không còn gì để làm lại', 1400); return; }
    const s = redoSt.pop(); undoSt.push(snapshot(s.pts != null)); restoreSnap(s); setRes('Đã làm lại');
  }

  // ---------- Hình học ----------
  function arcPt(c, r, a) { return [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]; }
  function inArc(e, a) { const s = normA(e.a1 - e.a0) || TAU; return normA(a - e.a0) <= s + 1e-9; }
  function arcSpan(e) { return normA(e.a1 - e.a0) || TAU; }
  function segsOf(e) {
    if (e.t === 'L') return [[e.p[0], e.p[1]]];
    if (e.t === 'P') { const r = []; for (let i = 1; i < e.p.length; i++) r.push([e.p[i - 1], e.p[i]]); if (e.cl && e.p.length > 2) r.push([e.p[e.p.length - 1], e.p[0]]); return r; }
    if (e.t === 'D') return [[e.p[0], e.p[1]]];
    return [];
  }
  function vertsOf(e) {
    if (e.t === 'L') return e.p.slice();
    if (e.t === 'P') return e.p.slice();
    if (e.t === 'A') return [arcPt(e.c, e.r, e.a0), arcPt(e.c, e.r, e.a1)];
    if (e.t === 'O') return [e.p];
    if (e.t === 'D') return e.p.slice();
    return [];
  }
  function lineLine(a, b, c, d, segA, segB) {
    const r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]];
    const den = r[0] * s[1] - r[1] * s[0]; if (Math.abs(den) < 1e-14) return null;
    const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den, u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
    if (segA && (t < -1e-9 || t > 1 + 1e-9)) return null;
    if (segB && (u < -1e-9 || u > 1 + 1e-9)) return null;
    return { p: [a[0] + t * r[0], a[1] + t * r[1]], t, u };
  }
  function lineCircle(a, b, c, rad, seg) {
    const dx = b[0] - a[0], dy = b[1] - a[1], fx = a[0] - c[0], fy = a[1] - c[1];
    const A = dx * dx + dy * dy, B = 2 * (fx * dx + fy * dy), Cc = fx * fx + fy * fy - rad * rad;
    let disc = B * B - 4 * A * Cc; if (disc < 0 || A < 1e-20) return [];
    disc = Math.sqrt(disc);
    const out = [];
    for (const t of [(-B - disc) / (2 * A), (-B + disc) / (2 * A)]) { if (seg && (t < -1e-9 || t > 1 + 1e-9)) continue; out.push({ p: [a[0] + t * dx, a[1] + t * dy], t }); }
    if (out.length === 2 && Math.abs(out[0].t - out[1].t) < 1e-12) out.pop();
    return out;
  }
  function circleCircle(c1, r1, c2, r2) {
    const d = dist(c1, c2); if (d < 1e-12 || d > r1 + r2 + 1e-9 || d < Math.abs(r1 - r2) - 1e-9) return [];
    const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, r1 * r1 - a * a));
    const mx = c1[0] + a * (c2[0] - c1[0]) / d, my = c1[1] + a * (c2[1] - c1[1]) / d;
    const ox = -h * (c2[1] - c1[1]) / d, oy = h * (c2[0] - c1[0]) / d;
    return h < 1e-12 ? [[mx, my]] : [[mx + ox, my + oy], [mx - ox, my - oy]];
  }
  const isCurve = e => e.t === 'C' || e.t === 'A';
  // giao điểm giữa hai đối tượng (mảng điểm)
  function interEnts(e1, e2) {
    const out = [];
    if (isCurve(e1) && isCurve(e2)) {
      for (const p of circleCircle(e1.c, e1.r, e2.c, e2.r)) {
        if (e1.t === 'A' && !inArc(e1, Math.atan2(p[1] - e1.c[1], p[0] - e1.c[0]))) continue;
        if (e2.t === 'A' && !inArc(e2, Math.atan2(p[1] - e2.c[1], p[0] - e2.c[0]))) continue;
        out.push(p);
      }
      return out;
    }
    if (isCurve(e1) || isCurve(e2)) {
      const cv = isCurve(e1) ? e1 : e2, ln = isCurve(e1) ? e2 : e1;
      for (const [a, b] of segsOf(ln)) for (const h of lineCircle(a, b, cv.c, cv.r, true)) {
        if (cv.t === 'A' && !inArc(cv, Math.atan2(h.p[1] - cv.c[1], h.p[0] - cv.c[0]))) continue;
        out.push(h.p);
      }
      return out;
    }
    for (const [a, b] of segsOf(e1)) for (const [c, d] of segsOf(e2)) { const h = lineLine(a, b, c, d, true, true); if (h) out.push(h.p); }
    return out;
  }
  function bboxOf(e) {
    let pts;
    if (e.t === 'C') return [e.c[0] - e.r, e.c[1] - e.r, e.c[0] + e.r, e.c[1] + e.r];
    if (e.t === 'A') { pts = [arcPt(e.c, e.r, e.a0), arcPt(e.c, e.r, e.a1)]; for (let k = 0; k < 4; k++) if (inArc(e, k * PI / 2)) pts.push(arcPt(e.c, e.r, k * PI / 2)); }
    else if (e.t === 'T') pts = [e.p];
    else if (e.t === 'D') pts = [e.p[0], e.p[1], e.o];
    else pts = vertsOf(e);
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (const p of pts) { a = Math.min(a, p[0]); b = Math.min(b, p[1]); c = Math.max(c, p[0]); d = Math.max(d, p[1]); }
    return [a, b, c, d];
  }
  function closestOnSeg(a, b, p) {
    const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
    let t = L2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2 : 0; t = Math.max(0, Math.min(1, t));
    return { p: [a[0] + t * dx, a[1] + t * dy], t };
  }
  function nearestOn(e, w) {
    if (isCurve(e)) {
      let a = Math.atan2(w[1] - e.c[1], w[0] - e.c[0]);
      if (e.t === 'A' && !inArc(e, a)) { const p0 = arcPt(e.c, e.r, e.a0), p1 = arcPt(e.c, e.r, e.a1); return dist(p0, w) < dist(p1, w) ? p0 : p1; }
      return arcPt(e.c, e.r, a);
    }
    if (e.t === 'O' || e.t === 'T') return e.p;
    let best = null, bd = Infinity;
    for (const [a, b] of segsOf(e)) { const q = closestOnSeg(a, b, w).p, d = dist(q, w); if (d < bd) { bd = d; best = q; } }
    return best;
  }
  function entDistPx(e, x, y) {
    const w = ws(x, y);
    if (e.t === 'T') { const q = sc(e.p); return Math.hypot(q[0] - x, q[1] - y) - 6; }
    if (e.t === 'D') { const q = nearestOn({ t: 'L', p: [dimLinePts(e)[0], dimLinePts(e)[1]] }, w); const s2 = sc(q); return Math.hypot(s2[0] - x, s2[1] - y); }
    const q = nearestOn(e, w); if (!q) return Infinity;
    const s2 = sc(q); return Math.hypot(s2[0] - x, s2[1] - y);
  }
  // đường tròn của chức năng Đường tròn: chỉ phần cung còn lại, dùng để bắt điểm và chia (không sửa được)
  function extEnts() {
    const out = [];
    for (const c of C.circles()) {
      const vis = C.circleVisible(c);
      if (vis === null) out.push({ t: 'C', c: [c.E, c.N], r: c.R, id: 'cir_' + c.id, ext: true });
      else vis.forEach(([a0, a1], k) => out.push({ t: 'A', c: [c.E, c.N], r: c.R, a0: normA(PI / 2 - a1), a1: normA(PI / 2 - a0), id: 'cir_' + c.id + '_' + k, ext: true }));
    }
    return out;
  }
  function pickEnt(x, y, filter, tol, withExt) {
    if (!D) return null;
    let best = null, bd = tol || 16;
    for (const e of (withExt ? D.ents.concat(extEnts()) : D.ents)) { if (!visible(e) || (filter && !filter(e))) continue; const d = entDistPx(e, x, y); if (d < bd + 0.5 && d <= (tol || 16)) { bd = Math.min(bd, d); best = e; } }
    return best;
  }
  function dimLinePts(e) {
    // đường kích thước song song với p0-p1, đi qua điểm o
    const a = e.p[0], b = e.p[1], L = dist(a, b) || 1, ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L, nx = -uy, ny = ux;
    const off = (e.o[0] - a[0]) * nx + (e.o[1] - a[1]) * ny;
    return [[a[0] + nx * off, a[1] + ny * off], [b[0] + nx * off, b[1] + ny * off], off, [nx, ny]];
  }
  function lenOf(e) {
    if (e.t === 'L') return dist(e.p[0], e.p[1]);
    if (e.t === 'P') return segsOf(e).reduce((s, [a, b]) => s + dist(a, b), 0);
    if (e.t === 'C') return TAU * e.r;
    if (e.t === 'A') return arcSpan(e) * e.r;
    return 0;
  }
  // điểm trên đối tượng theo chiều dài s tính từ đầu
  function pointAt(e, s) {
    if (e.t === 'C') return arcPt(e.c, e.r, s / e.r);
    if (e.t === 'A') return arcPt(e.c, e.r, e.a0 + s / e.r);
    for (const [a, b] of segsOf(e)) { const l = dist(a, b); if (s <= l + 1e-9) { const t = l ? s / l : 0; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; } s -= l; }
    const sg = segsOf(e); return sg.length ? sg[sg.length - 1][1] : null;
  }
  function paramOf(e, w) {
    // chiều dài từ đầu đối tượng tới điểm gần w nhất
    if (e.t === 'C') return normA(Math.atan2(w[1] - e.c[1], w[0] - e.c[0])) * e.r;
    if (e.t === 'A') return normA(Math.atan2(w[1] - e.c[1], w[0] - e.c[0]) - e.a0) * e.r;
    let acc = 0, best = 0, bd = Infinity;
    for (const [a, b] of segsOf(e)) { const l = dist(a, b), q = closestOnSeg(a, b, w), d = dist(q.p, w); if (d < bd) { bd = d; best = acc + q.t * l; } acc += l; }
    return best;
  }
  function polyArea(pts) { let s = 0; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; }

  // ---------- Bắt điểm ----------
  const SNAP_PRI = { 'điểm': -4, 'đầu mút': 1, 'giao điểm': 1.4, 'tâm': 1.6, 'trung điểm': 2, 'vuông góc': 2.6, 'gần nhất': 4, 'nền DXF': 1.5 };
  function findSnap(x, y, base, tol) {
    if (!C.cur) return null;
    const os = (D && D.osnap) || {};
    const R = tol || 22;
    const cands = [];
    const add = (w, kind) => { const q = sc(w), d = Math.hypot(q[0] - x, q[1] - y); if (d <= R) cands.push({ w, kind, d, sc: d + (SNAP_PRI[kind] || 3) * 5 }); };
    if (os.pt !== 0) for (const p of C.cur.points) if (!p.h) add([p.E, p.N], 'điểm');
    const near = [];
    if (D) {
      const w0 = ws(x - R, y - R), w1 = ws(x + R, y + R), w2 = ws(x - R, y + R), w3 = ws(x + R, y - R);
      const bx = [Math.min(w0[0], w1[0], w2[0], w3[0]), Math.min(w0[1], w1[1], w2[1], w3[1]), Math.max(w0[0], w1[0], w2[0], w3[0]), Math.max(w0[1], w1[1], w2[1], w3[1])];
      for (const e of D.ents.concat(extEnts())) {
        if (!visible(e) || e.t === 'T') continue;
        const b = bboxOf(e);
        if (isCurve(e)) {
          const wq = ws(x, y), dc = Math.abs(Math.hypot(wq[0] - e.c[0], wq[1] - e.c[1]) - e.r) * C.V.s;
          if (os.cen !== 0) add(e.c, 'tâm');   // tâm chỉ bắt khi chữ thập gần tâm; sát nét tròn thì bắt điểm trên nét
          if (dc > R) continue;
        } else if (b[2] < bx[0] || b[0] > bx[2] || b[3] < bx[1] || b[1] > bx[3]) continue;
        near.push(e);
        if (os.end !== 0) for (const v of vertsOf(e)) add(v, 'đầu mút');
        if (os.mid !== 0) {
          for (const [a, c] of segsOf(e)) add([(a[0] + c[0]) / 2, (a[1] + c[1]) / 2], 'trung điểm');
          if (e.t === 'A') add(arcPt(e.c, e.r, e.a0 + arcSpan(e) / 2), 'trung điểm');
        }
        if (os.per !== 0 && base) {
          if (isCurve(e)) { const a = Math.atan2(base[1] - e.c[1], base[0] - e.c[0]); for (const aa of [a, a + PI]) if (e.t === 'C' || inArc(e, aa)) add(arcPt(e.c, e.r, aa), 'vuông góc'); }
          else for (const [a, c] of segsOf(e)) { const h = closestOnSeg(a, c, base); if (h.t > 1e-6 && h.t < 1 - 1e-6) add(h.p, 'vuông góc'); }
        }
        if (os.nea !== 0) { const q = nearestOn(e, ws(x, y)); if (q) add(q, 'gần nhất'); }
      }
      if (os.int !== 0) for (let i = 0; i < near.length && i < 60; i++) for (let j = i + 1; j < near.length && j < 60; j++) for (const p of interEnts(near[i], near[j])) add(p, 'giao điểm');
    }
    // nét nền DXF/DWG: đầu mút, giao điểm, tâm, trung điểm, vuông góc, gần nhất
    if (C.dxfCands) for (const c of C.dxfCands(x, y, base, os, R)) cands.push({ w: c.w, kind: c.kind, d: c.d, sc: c.d + (SNAP_PRI[c.kind] || 3) * 5, bg: 1 });
    if (!cands.length) return null;
    cands.sort((a, b) => a.sc - b.sc);
    return cands[0];
  }

  // ---------- Nhập liệu kiểu dòng lệnh ----------
  function ask(type, prompt, o) {
    return new Promise((resolve, reject) => {
      req = Object.assign({ type, prompt, resolve, reject }, o || {});
      if (type === 'sel') { req.picked = new Set(); }
      $('cadIn').value = '';
      renderBar(); C.requestDraw();
    });
  }
  const getPoint = (prompt, o) => ask('point', prompt, o);
  const getValue = (prompt, o) => ask('value', prompt, o);
  const getEnt = (prompt, o) => ask('ent', prompt, o);
  const getText = (prompt, o) => ask('text', prompt, o);
  function resolveReq(v) { const r = req; req = null; drag = null; renderBar(); C.requestDraw(); r.resolve(v); }
  function cancelReq() { if (!req) return; const r = req; req = null; drag = null; r.reject(CANCEL); }

  function currentPick() {
    // điểm sẽ lấy nếu chọn tại con trỏ: điểm bắt dính, hoặc con trỏ có ORTHO
    if (!cursor) return null;
    if (snap) return snap.w.slice();
    let w = ws(cursor[0], cursor[1]);
    if (req && req.base && D && D.ortho) {
      const b = w2d(req.base), p = w2d(w);
      w = Math.abs(p[0] - b[0]) >= Math.abs(p[1] - b[1]) ? d2w([p[0], b[1]]) : d2w([b[0], p[1]]);
    }
    return w;
  }
  function parsePointText(t, base) {
    t = t.trim().replace(/\s+/g, '');
    if (!t) return null;
    let m;
    if ((m = t.match(/^@(-?[\d.]+)<(.+)$/))) { if (!base) return 'err'; const L = num(m[1]), a = parseAng(m[2]); if (isNaN(L) || isNaN(a)) return 'err'; const b = w2d(base); return d2w([b[0] + L * Math.cos(a), b[1] + L * Math.sin(a)]); }
    if ((m = t.match(/^@(-?[\d.]+),(-?[\d.]+)$/))) { if (!base) return 'err'; const b = w2d(base); return d2w([b[0] + num(m[1]), b[1] + num(m[2])]); }
    if ((m = t.match(/^(-?[\d.]+),(-?[\d.]+)$/))) return d2w([num(m[1]), num(m[2])]);
    if ((m = t.match(/^(-?[\d.]+)<(.+)$/))) { const L = num(m[1]), a = parseAng(m[2]); if (isNaN(L) || isNaN(a)) return 'err'; return d2w([L * Math.cos(a), L * Math.sin(a)]); }
    if ((m = t.match(/^-?[\d.]+$/))) {
      // gõ chiều dài: theo hướng con trỏ (có ORTHO), không có con trỏ thì theo hướng đoạn trước
      if (!base) return 'err';
      const L = num(t); let dir = null;
      const p = currentPick();
      if (p && dist(p, base) > 1e-9) dir = Math.atan2(p[1] - base[1], p[0] - base[0]);
      else if (req && req.lastDir != null) dir = req.lastDir;
      if (dir == null) { if (req && req.anyDir) dir = 0; else return 'nodir'; }   // bán kính: hướng nào cũng được
      return [base[0] + L * Math.cos(dir), base[1] + L * Math.sin(dir)];
    }
    return 'err';
  }
  function submitText(raw) {
    const t = String(raw == null ? $('cadIn').value : raw).trim();
    $('cadIn').value = '';
    if (!req) {
      if (!t) { if (lastCmd) runCmd(lastCmd); return; }
      const k = ALIAS[t.toUpperCase().replace(/\s+/g, '')];
      if (k) runCmd(k); else C.toast('Không có lệnh "' + t + '". Gõ L, PL, C, O, TR...', 2200);
      return;
    }
    const r = req;
    // phím tắt tùy chọn
    if (t && r.opts && r.opts.length) {
      const o = r.opts.find(x => x.k && x.k.toUpperCase() === t.toUpperCase());
      if (o) { resolveReq({ opt: o.k }); return; }
    }
    if (r.type === 'point') {
      if (!t) { resolveReq(null); return; }
      const p = parsePointText(t, r.base);
      if (p === 'nodir') { C.toast('Rê con trỏ (hoặc kéo một ngón) theo hướng cần vẽ rồi gõ chiều dài', 2400); return; }
      if (p === 'err' || !p) { C.toast('Gõ chiều dài, hoặc X,Y, hoặc @dX,dY, hoặc @dài<góc', 2400); return; }
      resolveReq({ w: p, typed: true });
    } else if (r.type === 'value') {
      if (!t) { resolveReq(r.def != null ? { v: r.def } : null); return; }
      const v = r.angle ? parseAng(t) : num(t);
      if (isNaN(v)) { C.toast('Gõ một số', 1600); return; }
      if (r.min != null && v < r.min) { C.toast('Số phải từ ' + r.min + ' trở lên', 1600); return; }
      resolveReq({ v });
    } else if (r.type === 'text') {
      resolveReq(t ? { s: t } : (r.def != null ? { s: r.def } : null));
    } else if (r.type === 'sel') {
      resolveReq({ done: true });
    } else if (r.type === 'ent') {
      if (!t) resolveReq(null);
    }
  }
  CAD.enter = function () { if (!CAD.active) return; submitText(''); };

  // ---------- Chạm, chuột ----------
  CAD.wantsDrag = function (ptype) {
    if (!CAD.active) return false;
    if (req && (req.type === 'point' || req.type === 'ent')) return ptype !== 'mouse';
    if (req && (req.type === 'sel' || req.type === 'win')) return true;
    if (!req && ptype === 'mouse') return true;   // chuột trái kéo khi không có lệnh: khung chọn
    return false;
  };
  // chữ thập cách ngón tay khoảng 1,7 cm phía trên để ngón tay không che (1 inch = 160 điểm ảnh CSS trên Android)
  const FINGER_OFF = Math.round(1.7 / 2.54 * 160);   // 1,7 cm
  let dragType = 'touch', finger = null;
  CAD.dragStart = function (x, y, ptype) { drag = null; dragType = ptype || 'touch'; };
  CAD.dragMove = function (x0, y0, x1, y1) {
    if (req && (req.type === 'point' || req.type === 'ent')) {
      const off = req.type === 'point' && dragType !== 'mouse' && dragType !== 'pen' ? FINGER_OFF : 0;
      const cy = Math.max(8, y1 - off);
      cursor = [x1, cy]; finger = off ? [x1, y1] : null;
      snap = req.type === 'point' && !req.nosnap ? findSnap(x1, cy, req.base) : null;
      const first = !(drag && drag.kind === 'cursor');
      drag = { kind: 'cursor' }; C.requestDraw(); renderLive(); if (first) renderBar(); return;
    }
    drag = { kind: 'win', x0, y0, x1, y1 }; C.requestDraw();
  };
  CAD.dragEnd = function (x0, y0, x1, y1, ok) {
    const d = drag; drag = null; finger = null;
    if (d && d.kind === 'cursor') { renderBar(); C.requestDraw(); return; }   // nhấc ngón: chữ thập đứng yên, hiện nút Chọn điểm
    if (!d || !ok) { C.requestDraw(); return; }
    if (d.kind === 'win') {
      const ids = windowSelect(x0, y0, x1, y1);
      if (req && req.type === 'sel') { for (const id of ids) req.picked.add(id); renderBar(); }
      else if (req && req.type === 'win') { resolveReq({ box: [x0, y0, x1, y1] }); return; }
      else { for (const id of ids) sel.add(id); renderBar(); }
    }
    C.requestDraw();
  };
  CAD.dragAbort = function () { if (drag && drag.kind === 'win') drag = null; finger = null; C.requestDraw(); };
  CAD.hover = function (x, y) {
    cursor = [x, y];
    snap = req && req.type === 'point' && !req.nosnap ? findSnap(x, y, req.base, 16) : null;
    C.requestDraw(); renderLive();
  };
  CAD.tap = function (x, y, ptype) {
    // ngón tay: chạm chỉ dời chữ thập lên trên ngón tay, chỉ bấm Chọn điểm mới lấy
    if (req && req.type === 'point' && (ptype || 'touch') === 'touch') {
      const cy = Math.max(8, y - FINGER_OFF);
      cursor = [x, cy]; finger = null;
      snap = req.nosnap ? null : findSnap(x, cy, req.base);
      renderBar(); renderLive(); C.requestDraw();
      return;
    }
    if (!req) {
      // không có lệnh: chạm để chọn / bỏ chọn đối tượng
      const e = pickEnt(x, y, null, 18);
      if (e) { if (sel.has(e.id)) sel.delete(e.id); else sel.add(e.id); } else sel.clear();
      renderBar(); C.requestDraw(); return;
    }
    if (req.type === 'point') {
      const s2 = req.nosnap ? null : findSnap(x, y, req.base);
      cursor = [x, y]; snap = s2;
      const w = currentPick();
      if (req.needSnap && !s2) { C.toast('Chạm gần góc, đầu mút, giao điểm hoặc tâm hơn' + (req.ld ? ', hoặc tích "Điểm bất kỳ"' : ''), 2200); return; }
      resolveReq({ w, snap: s2, x, y });
    } else if (req.type === 'ent') {
      const e = pickEnt(x, y, req.filter, 20, req.ext);
      if (!e) { C.toast(req.missMsg || 'Chạm trúng nét vẽ', 1500); return; }
      resolveReq({ e, w: ws(x, y), x, y });
    } else if (req.type === 'sel') {
      const e = pickEnt(x, y, req.filter, 18);
      if (e) { if (req.picked.has(e.id)) req.picked.delete(e.id); else req.picked.add(e.id); renderBar(); C.requestDraw(); }
    }
  };
  CAD.pickCursor = function () {
    if (req && req.type === 'point' && cursor) {
      if (req.needSnap && !snap) { C.toast('Chữ thập chưa dính vào góc, giao điểm hay tâm. Tích "Điểm bất kỳ" để lấy đúng tâm chữ thập.', 2600); return; }
      const w = currentPick(); resolveReq({ w, snap });
    }
  };
  function windowSelect(x0, y0, x1, y1) {
    const crossing = x1 < x0;
    const xa = Math.min(x0, x1), xb = Math.max(x0, x1), ya = Math.min(y0, y1), yb = Math.max(y0, y1);
    const ids = [];
    for (const e of D.ents) {
      if (!visible(e)) continue;
      const pts = samplePts(e).map(sc);
      const inside = pts.map(q => q[0] >= xa && q[0] <= xb && q[1] >= ya && q[1] <= yb);
      if (crossing ? inside.some(v => v) || crossesBox(pts, xa, ya, xb, yb) : inside.every(v => v)) ids.push(e.id);
    }
    return ids;
  }
  function crossesBox(pts, xa, ya, xb, yb) {
    const edges = [[[xa, ya], [xb, ya]], [[xb, ya], [xb, yb]], [[xb, yb], [xa, yb]], [[xa, yb], [xa, ya]]];
    for (let i = 1; i < pts.length; i++) for (const [a, b] of edges) if (lineLine(pts[i - 1], pts[i], a, b, true, true)) return true;
    return false;
  }
  function samplePts(e) {
    if (e.t === 'C') { const r = []; for (let k = 0; k <= 32; k++) r.push(arcPt(e.c, e.r, k * TAU / 32)); return r; }
    if (e.t === 'A') { const r = [], s = arcSpan(e); for (let k = 0; k <= 24; k++) r.push(arcPt(e.c, e.r, e.a0 + s * k / 24)); return r; }
    if (e.t === 'P' && e.cl) return e.p.concat([e.p[0]]);
    if (e.t === 'D') return [e.p[0], e.p[1], e.o];
    if (e.t === 'T' || e.t === 'O') return [e.p];
    return vertsOf(e);
  }

  // ---------- Bàn phím ----------
  CAD.key = function (e) {
    if (!CAD.active) return false;
    const tgt = e.target, inCad = tgt && tgt.id === 'cadIn';
    if (tgt && !inCad && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA' || tgt.tagName === 'SELECT')) return false;
    if ($('dlg').classList.contains('on')) return false;
    if (document.querySelector('.sheet.on')) return false;
    const k = e.key;
    if ((e.ctrlKey || e.metaKey) && (k === 'z' || k === 'Z')) { e.preventDefault(); if (!req) doUndo(); return true; }
    if ((e.ctrlKey || e.metaKey) && (k === 'y' || k === 'Y')) { e.preventDefault(); if (!req) doRedo(); return true; }
    if (k === 'F8') { e.preventDefault(); toggleOrtho(); return true; }
    if (k === 'F3') { e.preventDefault(); toggleSnapAll(); return true; }
    if (k === 'Escape') { e.preventDefault(); CAD.back(); return true; }
    if (k === 'Enter' || (k === ' ' && !(req && req.type === 'text'))) { e.preventDefault(); submitText(); return true; }
    if (inCad) return false;          // ô lệnh tự xử lý chữ
    if (k === 'Backspace') { e.preventDefault(); const v = $('cadIn').value; $('cadIn').value = v.slice(0, -1); return true; }
    if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); $('cadIn').value += k; $('cadIn').focus(); return true; }
    return false;
  };
  CAD.back = function () {
    if (req) { cancelReq(); return; }
    if (sel.size) { sel.clear(); renderBar(); C.requestDraw(); return; }
    CAD.exit();
  };

  // ---------- Chạy lệnh ----------
  async function runCmd(name) {
    // Trượt điểm: chạy ngoài màn Vẽ, chạm vào nét bất kỳ (kể cả nét nền) để trượt
    if (name === 'TRUOT') { if (running) { cancelReq(); await new Promise(r => setTimeout(r, 0)); } if (CAD.active) CAD.exit(); C.startSlidePick(); return; }
    if (!CAD.active) CAD.enterMode();
    if (name === 'UNDO') { if (running) return; doUndo(); return; }
    if (name === 'REDO') { if (running) return; doRedo(); return; }
    if (name === 'ORTHO') { toggleOrtho(); return; }
    if (name === 'OSNAP') { openOsnap(); return; }
    if (name === 'LAYER') { openLayers(); return; }
    if (name === 'ZOOM') { zoomAll(); return; }
    if (name === 'BANG') { openTable(); return; }
    if (name !== 'LAYDIEM') quick = false;
    if (running) { cancelReq(); await new Promise(r => setTimeout(r, 0)); }
    const fn = CMDS[name]; if (!fn) return;
    running = name; lastCmd = name; tempGeo = null;
    setRes('');
    renderBar();
    try { await fn(); }
    catch (err) { if (err !== CANCEL) { console.error(err); C.toast('Lỗi: ' + (err.message || err), 2500); } }
    finally {
      running = null; req = null; drag = null; renderBar(); C.requestDraw();
      // mở từ nút Lấy tọa độ: xong lệnh là về màn bản đồ
      if (quick && name === 'LAYDIEM') setTimeout(() => { if (quick && !running && CAD.active) { quick = false; CAD.exit(); } }, 0);
    }
  }
  CAD.run = runCmd;
  let quick = false;
  CAD.quickPick = function () {
    if (!C.cur) return;
    if (CAD.active && running === 'LAYDIEM') return;
    if (!CAD.active) CAD.enterMode();
    quick = true; runCmd('LAYDIEM');
  };
  function setRes(t) { resText = t || ''; const el = $('cadRes'); if (el) { el.textContent = resText; el.style.display = resText ? 'block' : 'none'; } }

  function ents(ids) { return ids.map(id => D.ents.find(e => e.id === id)).filter(Boolean); }
  function tf(e, f, angDelta, mirrorAng) {
    // biến đổi đối tượng bằng hàm điểm f, góc xoay thêm angDelta (đối xứng: mirrorAng)
    const o = JSON.parse(JSON.stringify(e));
    if (o.p && Array.isArray(o.p[0])) o.p = o.p.map(f);
    else if (o.p) o.p = f(o.p);
    if (o.c) o.c = f(o.c);
    if (o.o) o.o = f(o.o);
    if (o.t === 'A') {
      if (mirrorAng != null) { const a0 = 2 * mirrorAng - o.a1, a1 = 2 * mirrorAng - o.a0; o.a0 = normA(a0); o.a1 = normA(a1); }
      else { o.a0 = normA(o.a0 + (angDelta || 0)); o.a1 = normA(o.a1 + (angDelta || 0)); }
    }
    if (o.t === 'T') { if (mirrorAng != null) { /* giữ chữ đọc được */ } else o.r = (o.r || 0) + (angDelta || 0); }
    return o;
  }

  // ---------- Các lệnh ----------
  const CMDS = {};
  CMDS.LINE = async function () {
    let p0 = await pt('Điểm đầu đoạn thẳng');
    if (!p0) return;
    const start = p0; let made = []; let last = p0, lastDir = null;
    for (;;) {
      const opts = [{ k: 'U', t: 'Bỏ đoạn cuối' }].concat(made.length >= 2 ? [{ k: 'C', t: 'Khép về điểm đầu' }] : []).concat([{ k: '', t: 'Xong', enter: 1 }]);
      const r = await getPoint('Điểm tiếp theo (gõ chiều dài theo hướng con trỏ, @dX,dY, @dài<góc)', { base: last, opts, lastDir, rubber: true });
      if (!r) break;
      if (r.opt === 'U') { if (made.length) { const e = made.pop(); D.ents = D.ents.filter(x => x !== e); last = e.p[0]; save(); } continue; }
      if (r.opt === 'C') {
        const gap = dist(last, start);
        pushUndo(); const e = newEnt({ t: 'L', p: [last, start] }); D.ents.push(e); made.push(e); save();
        const per = made.reduce((s, x) => s + dist(x.p[0], x.p[1]), 0);
        setRes(closeMsg(gap, per - gap));
        break;
      }
      if (dist(r.w, last) < 1e-9) continue;
      pushUndo(); const e = newEnt({ t: 'L', p: [last, r.w] }); D.ents.push(e); made.push(e);
      lastDir = Math.atan2(r.w[1] - last[1], r.w[0] - last[0]); last = r.w; save();
      setRes('Đoạn vừa vẽ dài ' + fmt(dist(e.p[0], e.p[1])) + ' m' + closeNote(start, last, made.length));
    }
  };
  function closeMsg(gap, per) {
    // cạnh khép ngắn: coi như sai số khép khi vẽ theo kích thước; dài: chỉ là cạnh khép
    if (gap < 0.5) return 'Đã khép. Sai số khép ' + Math.round(gap * 1000) + ' mm' + (gap > 1e-6 ? ' (1/' + Math.round(per / gap) + ')' : '') + ' trên tổng ' + fmt(per) + ' m.';
    return 'Đã khép, cạnh khép dài ' + fmt(gap) + ' m, chu vi ' + fmt(per + gap) + ' m.';
  }
  function closeNote(start, last, n) { if (n < 2) return ''; const g = dist(start, last); return g < 2 ? '. Cách điểm đầu ' + (g < 1 ? Math.round(g * 1000) + ' mm' : fmt(g) + ' m') : ''; }
  async function pt(prompt, o) { const r = await getPoint(prompt, o); return r && r.w ? r.w : (r && r.opt ? r : null); }
  CMDS.PLINE = async function () {
    const p0 = await pt('Điểm đầu đa tuyến'); if (!p0 || !p0.length) return;
    const pts = [p0]; let ent = null, lastDir = null;
    for (;;) {
      const opts = [{ k: 'U', t: 'Bỏ đỉnh cuối' }].concat(pts.length >= 3 ? [{ k: 'C', t: 'Khép' }] : []).concat([{ k: '', t: 'Xong', enter: 1 }]);
      const r = await getPoint('Đỉnh tiếp theo (gõ chiều dài, @dX,dY, @dài<góc)', { base: pts[pts.length - 1], opts, lastDir, rubber: true });
      if (!r) break;
      if (r.opt === 'U') { if (pts.length > 1) { pts.pop(); if (ent) { ent.p = pts.slice(); if (pts.length < 2) { D.ents = D.ents.filter(x => x !== ent); ent = null; } } save(); } continue; }
      if (r.opt === 'C') { const gap = dist(pts[pts.length - 1], pts[0]); if (ent) { pushUndo(); ent.cl = true; save(); } setRes(closeMsg(gap, lenOf(ent) - gap) + ' Diện tích ' + fmt(Math.abs(polyArea(pts)), 2) + ' m².'); break; }
      if (dist(r.w, pts[pts.length - 1]) < 1e-9) continue;
      lastDir = Math.atan2(r.w[1] - pts[pts.length - 1][1], r.w[0] - pts[pts.length - 1][0]);
      pts.push(r.w);
      pushUndo();
      if (!ent) { ent = newEnt({ t: 'P', p: pts.slice(), cl: false }); D.ents.push(ent); } else ent.p = pts.slice();
      save();
      setRes('Cạnh vừa vẽ dài ' + fmt(dist(pts[pts.length - 2], pts[pts.length - 1])) + ' m' + closeNote(pts[0], pts[pts.length - 1], pts.length - 1));
    }
  };
  CMDS.RECTANG = async function () {
    const a = await pt('Góc thứ nhất của hình chữ nhật'); if (!a || !a.length) return;
    const r = await getPoint('Góc đối diện (hoặc gõ @rộng,cao)', { base: a, preview: w => { const p = rectPts(a, w); return [{ t: 'P', p, cl: true }]; } });
    if (!r) return;
    pushUndo(); const e = newEnt({ t: 'P', p: rectPts(a, r.w), cl: true }); D.ents.push(e); save();
    const d0 = w2d(a), d1 = w2d(r.w);
    setRes('Chữ nhật ' + fmt(Math.abs(d1[0] - d0[0])) + ' × ' + fmt(Math.abs(d1[1] - d0[1])) + ' m');
  };
  function rectPts(a, b) { const p = w2d(a), q = w2d(b); return [[p[0], p[1]], [q[0], p[1]], [q[0], q[1]], [p[0], q[1]]].map(d2w); }
  CMDS.CIRCLE = async function () {
    const c = await pt('Tâm đường tròn'); if (!c || !c.length) return;
    const r = await getPoint('Bán kính (gõ số) hoặc chạm điểm trên đường tròn', { base: c, anyDir: true, preview: w => [{ t: 'C', c, r: dist(c, w) }] });
    if (!r) return;
    const rad = r.typed && r.w ? dist(c, r.w) : dist(c, r.w);
    if (rad < 1e-6) return;
    // dùng chung công cụ Đường tròn (lấy điểm, chia đều, trượt, xóa khúc...); chỉ vẽ, không mở màn Lấy điểm
    const made = C.makeCircle(c[0], c[1], rad);
    setRes('Đã vẽ ' + (made ? made.name + ', ' : '') + 'R = ' + fmt(rad) + ' m. Ra bản đồ, chạm vào đường tròn rồi bấm Lấy điểm khi cần lấy điểm trên vòng.');
  };
  CMDS.ARC = async function () {
    const a = await pt('Điểm đầu cung (cung qua 3 điểm)'); if (!a || !a.length) return;
    const b = await pt('Điểm thứ hai trên cung', { base: a }); if (!b || !b.length) return;
    const r = await getPoint('Điểm cuối cung', { base: b, preview: w => { const e = arc3(a, b, w); return e ? [e] : []; } });
    if (!r) return;
    const e = arc3(a, b, r.w); if (!e) { C.toast('Ba điểm thẳng hàng, không vẽ được cung', 1800); return; }
    pushUndo(); D.ents.push(newEnt(e)); save(); setRes('Cung bán kính ' + fmt(e.r) + ' m, dài ' + fmt(lenOf(e)) + ' m');
  };
  function arc3(a, b, c) {
    const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1])); if (Math.abs(d) < 1e-12) return null;
    const ux = ((a[0] ** 2 + a[1] ** 2) * (b[1] - c[1]) + (b[0] ** 2 + b[1] ** 2) * (c[1] - a[1]) + (c[0] ** 2 + c[1] ** 2) * (a[1] - b[1])) / d;
    const uy = ((a[0] ** 2 + a[1] ** 2) * (c[0] - b[0]) + (b[0] ** 2 + b[1] ** 2) * (a[0] - c[0]) + (c[0] ** 2 + c[1] ** 2) * (b[0] - a[0])) / d;
    const cc = [ux, uy], r = dist(cc, a);
    const aa = Math.atan2(a[1] - uy, a[0] - ux), ab = Math.atan2(b[1] - uy, b[0] - ux), ac = Math.atan2(c[1] - uy, c[0] - ux);
    // ngược chiều kim đồng hồ từ a qua b tới c?
    const ccw = normA(ab - aa) < normA(ac - aa);
    return ccw ? { t: 'A', c: cc, r, a0: normA(aa), a1: normA(ac) } : { t: 'A', c: cc, r, a0: normA(ac), a1: normA(aa) };
  }
  CMDS.POINT = async function () {
    let n = 0;
    for (;;) { const r = await getPoint('Chạm để đặt điểm vẽ (chỉ là dấu trên hình vẽ)', { opts: [{ k: '', t: 'Xong', enter: 1 }] }); if (!r || !r.w) break; pushUndo(); D.ents.push(newEnt({ t: 'O', p: r.w })); n++; save(); setRes('Đã đặt ' + n + ' điểm vẽ'); }
  };
  CMDS.TEXT = async function () {
    const p = await pt('Chỗ đặt chữ (góc dưới trái)'); if (!p || !p.length) return;
    const h = await getValue('Chiều cao chữ (m)', { def: D.th || 0.3, min: 0.01 }); if (!h) return;
    const a = await getValue('Góc xoay chữ (độ)', { def: 0, angle: true }); if (!a) return;
    const s = await getText('Gõ nội dung chữ rồi bấm ✓'); if (!s || !s.s) return;
    D.th = h.v; pushUndo(); D.ents.push(newEnt({ t: 'T', p, s: s.s, h: h.v, r: wAng(a.v) })); save();
  };
  CMDS.MOVE = async function () { await moveCopy(false); };
  CMDS.COPY = async function () { await moveCopy(true); };
  async function moveCopy(copy) {
    const ids = await pickSel(); if (!ids.length) return;
    const b = await pt('Điểm gốc', { hl: ids }); if (!b || !b.length) return;
    let n = 0;
    for (;;) {
      const src = ents(ids);
      const r = await getPoint(copy ? 'Điểm đặt bản sao (gõ chiều dài, @dX,dY), xong bấm ✓' : 'Điểm đến (gõ chiều dài, @dX,dY)', { base: b, hl: ids, preview: w => src.map(e => tf(e, p => [p[0] + w[0] - b[0], p[1] + w[1] - b[1]])), opts: copy ? [{ k: '', t: 'Xong', enter: 1 }] : null });
      if (!r || !r.w) break;
      const dx = r.w[0] - b[0], dy = r.w[1] - b[1], f = p => [p[0] + dx, p[1] + dy];
      pushUndo();
      if (copy) { for (const e of src) D.ents.push(newEnt(Object.assign(tf(e, f), { id: undefined }))); n++; setRes('Đã sao chép ' + n + ' lần, cách ' + fmt(Math.hypot(dx, dy)) + ' m'); }
      else { for (const e of src) Object.assign(e, tf(e, f)); setRes('Đã dời ' + fmt(Math.hypot(dx, dy)) + ' m'); }
      save();
      if (!copy) break;
    }
  }
  async function pickSel(filter) {
    if (sel.size) { const ids = [...sel].filter(id => { const e = D.ents.find(x => x.id === id); return e && (!filter || filter(e)); }); sel.clear(); if (ids.length) return ids; }
    const r = await ask('sel', 'Chọn đối tượng: chạm từng nét hoặc kéo khung (trái sang phải: nằm trọn, phải sang trái: chạm vào), xong bấm ✓', { filter });
    return r && r.ids ? r.ids : [];
  }
  CMDS.ROTATE = async function () {
    const ids = await pickSel(); if (!ids.length) return;
    const b = await pt('Tâm xoay', { hl: ids }); if (!b || !b.length) return;
    const src = ents(ids);
    const prevA = w => Math.atan2(w[1] - b[1], w[0] - b[0]);
    const r = await getPoint('Góc xoay (gõ độ, ngược chiều kim đồng hồ) hoặc chạm điểm', { base: b, hl: ids, angleInput: true, preview: w => src.map(e => rotE(e, b, prevA(w))) });
    if (!r) return;
    const a = r.ang != null ? r.ang : prevA(r.w);
    pushUndo(); for (const e of src) Object.assign(e, rotE(e, b, a)); save(); setRes('Đã xoay ' + degStr(a));
  };
  function rotE(e, b, a) { const c = Math.cos(a), s = Math.sin(a); return tf(e, p => [b[0] + (p[0] - b[0]) * c - (p[1] - b[1]) * s, b[1] + (p[0] - b[0]) * s + (p[1] - b[1]) * c], a); }
  CMDS.MIRROR = async function () {
    const ids = await pickSel(); if (!ids.length) return;
    const a = await pt('Điểm thứ nhất của trục đối xứng', { hl: ids }); if (!a || !a.length) return;
    const src = ents(ids);
    const r = await getPoint('Điểm thứ hai của trục đối xứng', { base: a, hl: ids, preview: w => dist(w, a) > 1e-9 ? src.map(e => mirE(e, a, w)) : [] });
    if (!r || !r.w || dist(r.w, a) < 1e-9) return;
    const k = await getValue('Giữ đối tượng gốc? Gõ 1 = giữ, 0 = xóa', { def: 1, opts: [{ k: 'Y', t: 'Giữ bản gốc' }, { k: 'N', t: 'Xóa bản gốc' }] });
    const keep = !(k && (k.opt === 'N' || k.v === 0));
    pushUndo();
    for (const e of src) { const m = mirE(e, a, r.w); if (keep) D.ents.push(newEnt(Object.assign(m, { id: undefined }))); else Object.assign(e, m); }
    save(); setRes(keep ? 'Đã lấy đối xứng, giữ bản gốc' : 'Đã lấy đối xứng');
  };
  function mirE(e, a, b) {
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), c = Math.cos(2 * ang), s = Math.sin(2 * ang);
    const f = p => { const x = p[0] - a[0], y = p[1] - a[1]; return [a[0] + x * c + y * s, a[1] + x * s - y * c]; };
    return tf(e, f, 0, ang);
  }
  CMDS.OFFSET = async function () {
    const dv = await getValue('Khoảng cách dời song song (m)', { def: D.offD || null, min: 0 }); if (!dv) return;
    D.offD = dv.v;
    for (;;) {
      const r = await getEnt('Chạm vào nét cần dời (đoạn thẳng, đa tuyến, tròn, cung)', { filter: e => 'LPCA'.includes(e.t), opts: [{ k: '', t: 'Xong', enter: 1 }] });
      if (!r || !r.e) break;
      const s = await getPoint('Chạm về phía cần dời tới', { base: null, nosnap: true, preview: w => { const o = offsetEnt(r.e, D.offD, w); return o ? [o] : []; } });
      if (!s || !s.w) break;
      const o = offsetEnt(r.e, D.offD, s.w);
      if (!o) { C.toast('Không dời được nét này', 1600); continue; }
      pushUndo(); D.ents.push(newEnt(Object.assign(o, { ly: r.e.ly, col: r.e.col }))); save(); setRes('Đã dời song song ' + fmt(D.offD) + ' m');
    }
  };
  function offsetEnt(e, d, side) {
    if (isCurve(e)) {
      const out = dist(side, e.c) > e.r; const r = e.r + (out ? d : -d); if (r <= 1e-9) return null;
      return Object.assign(JSON.parse(JSON.stringify(e)), { r, id: undefined });
    }
    if (e.t === 'L') {
      const [a, b] = e.p, L = dist(a, b) || 1, nx = -(b[1] - a[1]) / L, ny = (b[0] - a[0]) / L;
      const sg = ((side[0] - a[0]) * nx + (side[1] - a[1]) * ny) >= 0 ? 1 : -1;
      return { t: 'L', p: [[a[0] + nx * d * sg, a[1] + ny * d * sg], [b[0] + nx * d * sg, b[1] + ny * d * sg]] };
    }
    if (e.t === 'P') {
      // phía: theo đoạn gần điểm chạm nhất
      const sgs = segsOf(e); let bi = 0, bd = Infinity;
      sgs.forEach(([a, b], i) => { const q = closestOnSeg(a, b, side).p, dd = dist(q, side); if (dd < bd) { bd = dd; bi = i; } });
      const [a0, b0] = sgs[bi], L0 = dist(a0, b0) || 1;
      const sgn = ((side[0] - a0[0]) * (-(b0[1] - a0[1]) / L0) + (side[1] - a0[1]) * ((b0[0] - a0[0]) / L0)) >= 0 ? 1 : -1;
      const off = sgs.map(([a, b]) => { const L = dist(a, b) || 1, nx = -(b[1] - a[1]) / L * d * sgn, ny = (b[0] - a[0]) / L * d * sgn; return [[a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny]]; });
      const n = e.p.length, pts = [];
      for (let i = 0; i < n; i++) {
        const prev = e.cl ? off[(i - 1 + off.length) % off.length] : (i > 0 ? off[i - 1] : null);
        const next = i < off.length ? off[i] : null;
        if (prev && next) { const h = lineLine(prev[0], prev[1], next[0], next[1], false, false); pts.push(h ? h.p : next[0]); }
        else if (next) pts.push(next[0]); else if (prev) pts.push(prev[1]);
      }
      return { t: 'P', p: pts, cl: !!e.cl };
    }
    return null;
  }
  // điểm cắt (tham số chiều dài) của đối tượng e với mọi nét khác
  function cutParams(e) {
    const out = [];
    for (const o of D.ents) { if (o === e || !visible(o) || o.t === 'T' || o.t === 'O' || o.t === 'D') continue; for (const p of interEnts(e, o)) out.push(paramOf(e, p)); }
    if (e.t === 'P') {
      // tự cắt nhau
      const sg = segsOf(e);
      for (let i = 0; i < sg.length; i++) for (let j = i + 2; j < sg.length; j++) { if (e.cl && i === 0 && j === sg.length - 1) continue; const h = lineLine(sg[i][0], sg[i][1], sg[j][0], sg[j][1], true, true); if (h) out.push(paramOf(e, h.p)); }
    }
    return out.sort((a, b) => a - b);
  }
  function subPath(e, s0, s1) {
    // phần đối tượng từ chiều dài s0 tới s1 (đa tuyến, đoạn thẳng)
    const pts = [pointAt(e, s0)]; let acc = 0;
    const sg = segsOf(e);
    for (const [a, b] of sg) { const l = dist(a, b); acc += l; if (acc > s0 + 1e-9 && acc < s1 - 1e-9) pts.push(b); }
    pts.push(pointAt(e, s1));
    return pts;
  }
  CMDS.TRIM = async function () {
    for (;;) {
      const r = await getEnt('Chạm vào phần nét cần cắt bỏ (mọi nét khác là dao cắt)', { filter: e => 'LPCA'.includes(e.t), opts: [{ k: '', t: 'Xong', enter: 1 }] });
      if (!r || !r.e) break;
      const e = r.e, sp = paramOf(e, nearestOn(e, r.w)), cuts = cutParams(e).filter((v, i, a) => i === 0 || v - a[i - 1] > 1e-7);
      const L = lenOf(e);
      pushUndo();
      if (!cuts.length || (cuts.length === 1 && e.t === 'C')) { D.ents = D.ents.filter(x => x !== e); save(); setRes('Nét không cắt nét nào khác, đã xóa nét'); continue; }
      let lo = -Infinity, hi = Infinity;
      for (const c of cuts) { if (c < sp - 1e-9) lo = c; else if (c > sp + 1e-9 && hi === Infinity) hi = c; }
      const keep = [];
      if (e.t === 'C') {
        // cắt bỏ cung giữa hai điểm cắt quanh chỗ chạm
        const angs = cuts.map(c => c / e.r);
        const a = sp / e.r; let a0 = angs[angs.length - 1] - TAU, a1 = angs[0];
        for (let i = 0; i < angs.length; i++) { if (angs[i] <= a) a0 = angs[i]; if (angs[i] > a) { a1 = angs[i]; break; } if (i === angs.length - 1) a1 = angs[0] + TAU; }
        keep.push({ t: 'A', c: e.c, r: e.r, a0: normA(a1), a1: normA(a0) });
      } else if (e.t === 'A') {
        if (lo > -Infinity) keep.push({ t: 'A', c: e.c, r: e.r, a0: e.a0, a1: normA(e.a0 + lo / e.r) });
        if (hi < Infinity) keep.push({ t: 'A', c: e.c, r: e.r, a0: normA(e.a0 + hi / e.r), a1: e.a1 });
      } else if (e.t === 'P' && e.cl) {
        if (lo === -Infinity) lo = cuts[cuts.length - 1] - L; if (hi === Infinity) hi = cuts[0] + L;
        // giữ phần từ hi đi vòng tới lo
        const pts = [];
        const loopE = { t: 'P', p: e.p.concat([e.p[0]]), cl: false };
        const s0 = ((hi % L) + L) % L, s1 = s0 + (L - (hi - lo));
        if (s1 <= L + 1e-9) pts.push(...subPath(loopE, s0, s1));
        else { pts.push(...subPath(loopE, s0, L)); pts.push(...subPath(loopE, 0, s1 - L).slice(1)); }
        keep.push({ t: 'P', p: pts, cl: false });
      } else {
        if (lo > -Infinity) keep.push(e.t === 'L' ? { t: 'L', p: [e.p[0], pointAt(e, lo)] } : { t: 'P', p: subPath(e, 0, lo), cl: false });
        if (hi < Infinity) keep.push(e.t === 'L' ? { t: 'L', p: [pointAt(e, hi), e.p[1]] } : { t: 'P', p: subPath(e, hi, L), cl: false });
      }
      const idx = D.ents.indexOf(e); D.ents.splice(idx, 1);
      for (const k of keep) { if (lenOf(k) < 1e-6) continue; D.ents.splice(idx, 0, newEnt(Object.assign(k, { ly: e.ly, col: e.col }))); }
      save(); setRes('Đã cắt');
    }
  };
  CMDS.EXTEND = async function () {
    for (;;) {
      const r = await getEnt('Chạm gần đầu nét cần kéo dài (tới nét gần nhất)', { filter: e => e.t === 'L' || (e.t === 'P' && !e.cl) || e.t === 'A', opts: [{ k: '', t: 'Xong', enter: 1 }] });
      if (!r || !r.e) break;
      const e = r.e, w = nearestOn(e, r.w);
      let ok = false;
      if (e.t === 'A') {
        const p0 = arcPt(e.c, e.r, e.a0), p1 = arcPt(e.c, e.r, e.a1), atEnd = dist(w, p1) < dist(w, p0);
        let best = null;
        const full = { t: 'C', c: e.c, r: e.r };
        for (const o of D.ents) { if (o === e || !visible(o) || 'TOD'.includes(o.t)) continue; for (const p of interEnts(full, o)) { const a = Math.atan2(p[1] - e.c[1], p[0] - e.c[0]); if (inArc(e, a)) continue; const da = atEnd ? normA(a - e.a1) : normA(e.a0 - a); if (!best || da < best.da) best = { a: normA(a), da }; } }
        if (best) { pushUndo(); if (atEnd) e.a1 = best.a; else e.a0 = best.a; ok = true; }
      } else {
        const sg = segsOf(e), first = sg[0], last = sg[sg.length - 1];
        const atEnd = dist(w, last[1]) < dist(w, first[0]);
        const [a, b] = atEnd ? last : [first[1], first[0]];
        let best = null;
        for (const o of D.ents) {
          if (o === e || !visible(o) || 'TOD'.includes(o.t)) continue;
          if (isCurve(o)) { for (const h of lineCircle(a, b, o.c, o.r, false)) { if (h.t <= 1 + 1e-9) continue; if (o.t === 'A' && !inArc(o, Math.atan2(h.p[1] - o.c[1], h.p[0] - o.c[0]))) continue; if (!best || h.t < best.t) best = h; } }
          else for (const [c, d] of segsOf(o)) { const h = lineLine(a, b, c, d, false, true); if (h && h.t > 1 + 1e-9 && (!best || h.t < best.t)) best = h; }
        }
        if (best) {
          pushUndo();
          if (e.t === 'L') { if (atEnd) e.p[1] = best.p; else e.p[0] = best.p; }
          else { if (atEnd) e.p[e.p.length - 1] = best.p; else e.p[0] = best.p; }
          ok = true;
        }
      }
      if (ok) { save(); setRes('Đã kéo dài'); } else C.toast('Không có nét nào để kéo dài tới', 1800);
    }
  };
  CMDS.FILLET = async function () {
    let R = D.filR || 0;
    for (;;) {
      const r1 = await getEnt('Bo góc bán kính ' + fmt(R) + ' m: chạm đoạn thẳng thứ nhất (phần giữ lại)', { filter: e => e.t === 'L', opts: [{ k: 'R', t: 'Đổi bán kính' }, { k: '', t: 'Xong', enter: 1 }], missMsg: 'Chạm vào một đoạn thẳng LINE' });
      if (!r1) return;
      if (r1.opt === 'R') { const v = await getValue('Bán kính bo góc (0 = nối góc vuông)', { def: R, min: 0 }); if (v) { R = v.v; D.filR = R; } continue; }
      const r2 = await getEnt('Chạm đoạn thẳng thứ hai', { filter: e => e.t === 'L' && e !== r1.e, missMsg: 'Chạm vào đoạn thẳng LINE khác' });
      if (!r2 || !r2.e) return;
      const res = fillet(r1.e, r1.w, r2.e, r2.w, R);
      if (!res) { C.toast('Hai đoạn song song, không bo được', 1800); continue; }
      pushUndo(); r1.e.p = res.l1; r2.e.p = res.l2; if (res.arc) D.ents.push(newEnt(Object.assign(res.arc, { ly: r1.e.ly }))); save();
      setRes(R > 0 ? 'Đã bo góc bán kính ' + fmt(R) + ' m' : 'Đã nối góc');
    }
  };
  function fillet(e1, q1, e2, q2, R) {
    const X = lineLine(e1.p[0], e1.p[1], e2.p[0], e2.p[1], false, false); if (!X) return null;
    const x = X.p;
    const keepEnd = (e, q) => { const d0 = dist(e.p[0], x), d1 = dist(e.p[1], x); const qd0 = (q[0] - x[0]) * (e.p[0][0] - x[0]) + (q[1] - x[1]) * (e.p[0][1] - x[1]); return (qd0 > 0 ? e.p[0] : e.p[1]); };
    const f1 = keepEnd(e1, nearestOn({ t: 'L', p: e1.p }, q1)), f2 = keepEnd(e2, nearestOn({ t: 'L', p: e2.p }, q2));
    if (R <= 1e-9) return { l1: [f1, x], l2: [f2, x] };
    const u1 = [(f1[0] - x[0]), (f1[1] - x[1])], u2 = [(f2[0] - x[0]), (f2[1] - x[1])];
    const n1 = Math.hypot(...u1), n2 = Math.hypot(...u2); u1[0] /= n1; u1[1] /= n1; u2[0] /= n2; u2[1] /= n2;
    const th = Math.acos(Math.max(-1, Math.min(1, u1[0] * u2[0] + u1[1] * u2[1])));
    if (th < 1e-6 || th > PI - 1e-6) return null;
    const t = R / Math.tan(th / 2);
    const T1 = [x[0] + u1[0] * t, x[1] + u1[1] * t], T2 = [x[0] + u2[0] * t, x[1] + u2[1] * t];
    const bis = [u1[0] + u2[0], u1[1] + u2[1]], bn = Math.hypot(...bis);
    const cc = [x[0] + bis[0] / bn * R / Math.sin(th / 2), x[1] + bis[1] / bn * R / Math.sin(th / 2)];
    let a1 = Math.atan2(T1[1] - cc[1], T1[0] - cc[0]), a2 = Math.atan2(T2[1] - cc[1], T2[0] - cc[0]);
    if (normA(a2 - a1) > PI) { const tmp = a1; a1 = a2; a2 = tmp; }
    return { l1: [f1, T1], l2: [f2, T2], arc: { t: 'A', c: cc, r: R, a0: normA(a1), a1: normA(a2) } };
  }
  CMDS.ERASE = async function () {
    const ids = await pickSel(); if (!ids.length) return;
    pushUndo(); D.ents = D.ents.filter(e => !ids.includes(e.id)); save(); setRes('Đã xóa ' + ids.length + ' đối tượng');
  };
  CMDS.ARRAY = async function () {
    const ids = await pickSel(); if (!ids.length) return;
    const rows = await getValue('Số hàng (theo trục Y, Bắc)', { def: 2, min: 1 }); if (!rows) return;
    const cols = await getValue('Số cột (theo trục X, Đông)', { def: 3, min: 1 }); if (!cols) return;
    const dy = rows.v > 1 ? await getValue('Khoảng cách giữa các hàng (m, âm = xuống dưới)', { def: D.arDy || 3 }) : { v: 0 }; if (!dy) return;
    const dx = cols.v > 1 ? await getValue('Khoảng cách giữa các cột (m, âm = sang trái)', { def: D.arDx || 3 }) : { v: 0 }; if (!dx) return;
    D.arDy = dy.v; D.arDx = dx.v;
    const src = ents(ids); pushUndo(); let n = 0;
    for (let i = 0; i < Math.round(rows.v); i++) for (let j = 0; j < Math.round(cols.v); j++) {
      if (!i && !j) continue;
      const off = w2d([0, 0]), tgt = d2w([off[0] + j * dx.v, off[1] + i * dy.v]), o0 = d2w(off);
      const ddx = tgt[0] - o0[0], ddy = tgt[1] - o0[1];
      for (const e of src) { D.ents.push(newEnt(Object.assign(tf(e, p => [p[0] + ddx, p[1] + ddy]), { id: undefined }))); n++; }
    }
    save(); setRes('Đã tạo mảng ' + Math.round(rows.v) + ' hàng × ' + Math.round(cols.v) + ' cột');
  };
  CMDS.DIST = async function () {
    const a = await pt('Điểm thứ nhất'); if (!a || !a.length) return;
    const r = await getPoint('Điểm thứ hai', { base: a, rubber: true }); if (!r || !r.w) return;
    const b = r.w, da = w2d(a), db = w2d(b), wa = Math.atan2(b[1] - a[1], b[0] - a[0]);
    tempGeo = { t: 'L', p: [a, b] };
    setRes('Dài ' + fmt(dist(a, b)) + ' m · ΔX(E) ' + fmt(db[0] - da[0]) + ' · ΔY(N) ' + fmt(db[1] - da[1]) + ' · góc ' + degStr(dAng(wa)) + ' · phương vị ' + azStr(wa));
  };
  CMDS.ANGLE = async function () {
    const v = await pt('Đỉnh góc'); if (!v || !v.length) return;
    const a = await pt('Điểm trên cạnh thứ nhất', { base: v, rubber: true }); if (!a || !a.length) return;
    const r = await getPoint('Điểm trên cạnh thứ hai', { base: v, rubber: true }); if (!r || !r.w) return;
    let g = Math.abs(Math.atan2(a[1] - v[1], a[0] - v[0]) - Math.atan2(r.w[1] - v[1], r.w[0] - v[0])); if (g > PI) g = TAU - g;
    tempGeo = { t: 'P', p: [a, v, r.w], cl: false };
    setRes('Góc ' + degStr(g) + ' (góc còn lại ' + degStr(TAU - g) + ')');
  };
  CMDS.AREA = async function () {
    const first = await getPoint('Chạm lần lượt các đỉnh vùng cần tính, hoặc chọn một hình khép kín', { opts: [{ k: 'O', t: 'Chọn hình khép kín' }] });
    if (!first) return;
    if (first.opt === 'O') {
      const r = await getEnt('Chạm vào đa tuyến khép kín hoặc đường tròn', { filter: e => (e.t === 'P' && e.cl) || e.t === 'C' });
      if (!r || !r.e) return;
      if (r.e.t === 'C') setRes('Diện tích ' + fmt(PI * r.e.r * r.e.r, 2) + ' m² · chu vi ' + fmt(TAU * r.e.r) + ' m');
      else { tempGeo = { t: 'P', p: r.e.p, cl: true }; setRes('Diện tích ' + fmt(Math.abs(polyArea(r.e.p)), 2) + ' m² · chu vi ' + fmt(lenOf(r.e)) + ' m'); }
      return;
    }
    const pts = [first.w];
    for (;;) {
      tempGeo = { t: 'P', p: pts.slice(), cl: pts.length > 2 };
      if (pts.length > 2) setRes('Diện tích ' + fmt(Math.abs(polyArea(pts)), 2) + ' m² · chu vi ' + fmt(lenOf(tempGeo)) + ' m');
      const r = await getPoint('Đỉnh tiếp theo, xong bấm ✓', { base: pts[pts.length - 1], rubber: true, opts: [{ k: '', t: 'Xong', enter: 1 }] });
      if (!r || !r.w) break;
      pts.push(r.w);
    }
  };
  CMDS.DIM = async function () {
    const a = await pt('Điểm đầu kích thước'); if (!a || !a.length) return;
    const b = await pt('Điểm cuối kích thước', { base: a, rubber: true }); if (!b || !b.length) return;
    const r = await getPoint('Chạm chỗ đặt đường kích thước', { base: null, nosnap: true, preview: w => [{ t: 'D', p: [a, b], o: w }] });
    if (!r || !r.w) return;
    const ly = D.layers.some(l => l.n === 'Kich thuoc') ? 'Kich thuoc' : D.cl;
    pushUndo(); D.ents.push(newEnt({ t: 'D', p: [a, b], o: r.w, ly })); save(); setRes('Kích thước ' + fmt(dist(a, b)) + ' m');
  };
  CMDS.COLOR = async function () {
    const ids = await pickSel(); if (!ids.length) return;
    const v = await C.dialog('Màu nét', 'Chọn màu cho ' + ids.length + ' đối tượng', PALETTE.map(c => ({ t: '■ ' + c, v: c })).concat([{ t: 'Theo lớp', v: 'L' }, { t: 'Hủy', v: null }]));
    if (v == null) return;
    pushUndo(); for (const e of ents(ids)) e.col = v === 'L' ? null : v; save(); setRes('Đã đổi màu ' + ids.length + ' đối tượng');
  };

  // ---------- Gốc 2 điểm, kiểm tra khép ----------
  CMDS.GOC = async function () {
    const cur = C.cur;
    const getBase = async (label) => {
      const r = await getPoint('Điểm ' + label + ': chạm điểm có sẵn, hoặc gõ tên điểm mới rồi bấm ✓', { textOk: true, ptOnly: true });
      if (!r) return null;
      if (r.text != null) return { name: r.text, isNew: !cur.points.some(p => p.name === r.text) };
      const i = cur.points.findIndex(p => Math.abs(p.E - r.w[0]) < 1e-6 && Math.abs(p.N - r.w[1]) < 1e-6);
      if (i < 0) { C.toast('Chạm đúng vào một điểm có sẵn, hoặc gõ tên điểm mới', 2000); return getBase(label); }
      return { name: cur.points[i].name, isNew: false };
    };
    const A = await getBase('gốc A'); if (!A) return;
    let Aw;
    if (A.isNew) {
      const c = await getValue('Tọa độ X(E) của ' + A.name + ', Enter = 0', { def: 0 }); if (!c) return;
      const n = await getValue('Tọa độ Y(N) của ' + A.name + ', Enter = 0', { def: 0 }); if (!n) return;
      Aw = d2w([c.v, n.v]);
    } else { const p = cur.points.find(q => q.name === A.name); Aw = [p.E, p.N]; }
    const B = await getBase('định hướng B (trục N đi qua B)'); if (!B) return;
    if (B.name === A.name) { C.toast('B phải khác A', 1800); return; }
    let Bw;
    if (B.isNew) {
      const dv = await getValue('Khoảng cách AB trên bản vẽ (m)', { min: 0.001 }); if (!dv) return;
      const ad = w2d(Aw); Bw = d2w([ad[0], ad[1] + dv.v]);
    } else { const p = cur.points.find(q => q.name === B.name); Bw = [p.E, p.N]; }
    const fv = await getValue('Khoảng cách AB đo ngoài thực địa (m), Enter để bỏ qua', { def: null });
    pushUndo(true);
    C.ensureFile();
    if (A.isNew) cur.points.push({ name: A.name, N: Aw[1], E: Aw[0], Z: null, d: 0, t: 0, m: 1 });
    if (B.isNew) cur.points.push({ name: B.name, N: Bw[1], E: Bw[0], Z: null, d: 0, t: 0, m: 1 });
    D.base = { A: A.name, B: B.name, dField: fv && fv.v != null ? fv.v : null };
    const ly = D.layers.some(l => l.n === 'Truc') ? 'Truc' : D.cl;
    D.ents.push(newEnt({ t: 'L', p: [Aw, Bw], ly }));
    C.afterPointsChanged();
    // hệ giả định gốc A, trục N qua B
    const L = cur.local;
    if (!(A.isNew && B.isNew) && !(L && L.on && L.o === A.name && L.d === B.name)) {
      // A hoặc B là điểm có sẵn: dùng hệ giả định gốc A = (0, 0), trục N qua B
      const ok = await C.confirmDlg('Dùng hệ giả định theo A, B?', 'Gốc ' + A.name + ' = (0, 0), trục N đi qua ' + B.name + '. Tọa độ, góc gõ vào và tọa độ điểm lấy ra sẽ theo hệ này.', 'Dùng hệ này');
      if (ok) C.setLocal({ on: true, o: A.name, d: B.name, N0: 0, E0: 0, Z0: 0 });
    }
    save();
    const dAB = dist(Aw, Bw);
    setRes('Đã đặt gốc ' + A.name + ', trục N qua ' + B.name + '. AB = ' + fmt(dAB) + ' m' + (D.base.dField != null ? ', đo thực địa ' + fmt(D.base.dField) + ' m, lệch ' + Math.round(Math.abs(dAB - D.base.dField) * 1000) + ' mm' : '') + '. Vẽ tiếp bằng lệnh L, PL...');
    zoomAll();
  };
  CMDS.KHEP = async function () {
    const r = await getEnt('Chạm vào đa tuyến cần kiểm tra khép, hoặc một đoạn thẳng trong chuỗi', { filter: e => e.t === 'P' || e.t === 'L' });
    if (!r || !r.e) return;
    let chain;
    if (r.e.t === 'P') chain = r.e.cl ? r.e.p.concat([r.e.p[0]]) : r.e.p.slice();
    else chain = chainFrom(r.e);
    const per = chain.slice(1).reduce((s, p, i) => s + dist(chain[i], p), 0);
    const gap = dist(chain[0], chain[chain.length - 1]);
    tempGeo = { t: 'P', p: chain, cl: false };
    let msg = (r.e.t === 'P' && r.e.cl) ? 'Đa tuyến đã khép kín. ' : '';
    msg += 'Chuỗi ' + (chain.length - 1) + ' cạnh, tổng ' + fmt(per) + ' m. Sai số khép ' + (gap < 1 ? Math.round(gap * 1000) + ' mm' : fmt(gap) + ' m') + (gap > 1e-6 ? ' (1/' + Math.round(per / gap) + ')' : '') + '.';
    const b = D.base;
    if (b) { const pa = C.cur.points.find(p => p.name === b.A), pb = C.cur.points.find(p => p.name === b.B); if (pa && pb) { const d0 = Math.hypot(pa.E - pb.E, pa.N - pb.N); msg += ' AB trên hình ' + fmt(d0) + ' m' + (b.dField != null ? ', đo thực địa ' + fmt(b.dField) + ' m, lệch ' + Math.round(Math.abs(d0 - b.dField) * 1000) + ' mm' : '') + '.'; } }
    setRes(msg);
  };
  function chainFrom(e0) {
    // nối các đoạn thẳng chạm đầu nhau (sai số 1 mm) bắt đầu từ e0
    const tol = 0.001, used = new Set([e0]), pts = [e0.p[0], e0.p[1]];
    const grow = atEnd => { for (;;) { const end = atEnd ? pts[pts.length - 1] : pts[0]; const nx = D.ents.find(x => x.t === 'L' && !used.has(x) && visible(x) && (dist(x.p[0], end) < tol || dist(x.p[1], end) < tol)); if (!nx) return; used.add(nx); const other = dist(nx.p[0], end) < tol ? nx.p[1] : nx.p[0]; if (atEnd) pts.push(other); else pts.unshift(other); } };
    grow(true); grow(false);
    return pts;
  }

  // ---------- Lấy điểm từ hình vẽ ----------
  function addPts(list) {
    // list: [[E,N],...] hệ gốc -> điểm mới trong file đang mở, bỏ trùng 1 mm
    const cur = C.cur; C.ensureFile();
    const made = [];
    for (const w of list) {
      if (cur.points.some(p => Math.abs(p.E - w[0]) < 0.0005 && Math.abs(p.N - w[1]) < 0.0005)) continue;
      if (made.some(m => Math.abs(m.E - w[0]) < 0.0005 && Math.abs(m.N - w[1]) < 0.0005)) continue;
      const name = nextPtName();
      const p = { name, N: w[1], E: w[0], Z: null, d: 0, t: 0, m: 1 };
      cur.points.push(p); made.push(p);
    }
    lastBatch = made.map(p => p.name);
    return made;
  }
  function nextPtName() {
    const cur = C.cur, pref = D.pref || 'C';
    if (D.nextName && !cur.points.some(p => p.name === D.nextName)) { const n = D.nextName; D.nextName = C.nextAfter(n); return n; }
    const n = pref + C.nextName(pref);
    D.nextName = C.nextAfter(n);
    return n;
  }
  // Lấy điểm: điểm bất kỳ (tâm chữ thập) và/hoặc chỉ bắt điểm; app nhớ lựa chọn
  function ldMode() {
    const S = C.S || {};
    let any = S.ldAny, sn = S.ldSnap;
    if (any == null && sn == null) { any = true; sn = true; }
    if (!any && !sn) sn = true;
    return { any: !!any, snap: !!sn };
  }
  function ldApply(r) {
    const m = ldMode();
    r.nosnap = !m.snap;          // chỉ điểm bất kỳ: không hút vào điểm gần
    r.needSnap = !m.any;         // chỉ bắt điểm: phải dính vào góc, giao điểm, tâm
    return r;
  }
  CMDS.LAYDIEM = async function () {
    let n = 0;
    for (;;) {
      const preview = D.nextName && !C.cur.points.some(p => p.name === D.nextName) ? D.nextName : (D.pref || 'C') + C.nextName(D.pref || 'C');
      const m = ldMode();
      const r = await getPoint((m.any && !m.snap ? 'Đặt tâm chữ thập vào chỗ cần lấy' : m.any ? 'Gần góc, giao điểm, tâm thì dính, xa thì lấy tâm chữ thập,' : 'Đặt chữ thập vào góc, giao điểm, tâm...') + ' để lấy thành điểm ' + preview,
        ldApply({ ld: true, opts: [{ k: 'N', t: 'Đổi tên điểm' }, { k: '', t: 'Xong', enter: 1 }] }));
      if (!r) break;
      if (r.opt === 'N') { const s = await getText('Tên điểm tiếp theo (ví dụ M1, C10)', { def: preview }); if (s && s.s) { if (C.cur.points.some(p => p.name === s.s)) C.toast('Đã có điểm tên ' + s.s, 1800); else { D.nextName = s.s; const m = s.s.match(/^(.*?)\d+$/); if (m) D.pref = m[1] || D.pref; } } continue; }
      pushUndo(true);
      const made = addPts([r.w]);
      if (!made.length) { undoSt.pop(); C.toast('Chỗ này đã có điểm', 1500); continue; }
      n++; C.afterPointsChanged();
      const d = C.disp(made[0]);
      setRes('Đã lấy ' + made[0].name + ': N ' + fmt(d.N) + ', E ' + fmt(d.E) + ' (' + n + ' điểm)');
    }
  };
  function candPts(ents0, box) {
    const out = [];
    for (const e of ents0) {
      if (e.t === 'C' || e.t === 'A') out.push(e.c.slice());
      if (e.t === 'T') continue;
      for (const v of vertsOf(e)) out.push(v.slice());
    }
    for (let i = 0; i < ents0.length; i++) for (let j = i + 1; j < ents0.length; j++) for (const p of interEnts(ents0[i], ents0[j])) out.push(p);
    if (box) {
      const [xa, ya, xb, yb] = box;
      return out.filter(w => { const q = sc(w); return q[0] >= xa && q[0] <= xb && q[1] >= ya && q[1] <= yb; });
    }
    return out;
  }
  function orderReading(list) {
    // trên xuống dưới, trái sang phải theo hệ đang xem
    return list.map(w => ({ w, d: w2d(w) })).sort((a, b) => (Math.abs(b.d[1] - a.d[1]) > 0.05 ? b.d[1] - a.d[1] : a.d[0] - b.d[0])).map(o => o.w);
  }
  async function confirmBatch(list, how) {
    const cur = C.cur;
    const uniq = [];
    for (const w of list) {
      if (cur.points.some(p => Math.abs(p.E - w[0]) < 0.0005 && Math.abs(p.N - w[1]) < 0.0005)) continue;
      if (uniq.some(m => Math.abs(m[0] - w[0]) < 0.0005 && Math.abs(m[1] - w[1]) < 0.0005)) continue;
      uniq.push(w);
    }
    if (!uniq.length) { C.toast('Không có điểm mới (các chỗ này đã có điểm)', 2000); return; }
    tempGeo = { t: 'PTS', p: uniq };
    C.requestDraw();
    const first = (D.pref || 'C') + C.nextName(D.pref || 'C');
    const v = await C.dialog('Lấy ' + uniq.length + ' điểm', how + '. Đã bỏ các chỗ trùng nhau và trùng điểm có sẵn.\nTên đặt từ ' + (D.nextName && !cur.points.some(p => p.name === D.nextName) ? D.nextName : first) + ' trở đi.', [{ t: 'Lấy điểm', v: 'ok', cls: 'pri' }, { t: 'Đổi tên đầu', v: 'name' }, { t: 'Hủy', v: null }]);
    if (!v) { tempGeo = null; return; }
    if (v === 'name') { const s = await C.promptDlg('Tên điểm đầu tiên', first); if (!s) { tempGeo = null; return; } D.nextName = s.trim(); }
    pushUndo(true);
    const made = addPts(orderReading(uniq));
    C.afterPointsChanged(); tempGeo = null;
    setRes('Đã lấy ' + made.length + ' điểm: ' + made[0].name + ' … ' + made[made.length - 1].name + '. Bấm Bảng để soát.');
  }
  CMDS.QUET = async function () {
    const r = await ask('win', 'Kéo khung quanh vùng cần lấy điểm (đầu mút, góc, giao điểm, tâm)', {});
    if (!r || !r.box) return;
    const [x0, y0, x1, y1] = r.box, box = [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
    const inside = D.ents.filter(e => visible(e) && e.t !== 'T' && samplePts(e).map(sc).some(q => q[0] >= box[0] - 2 && q[0] <= box[2] + 2 && q[1] >= box[1] - 2 && q[1] <= box[3] + 2));
    await confirmBatch(candPts(inside, box), 'Trong khung');
  };
  CMDS.THEOLOP = async function () {
    const counts = {}; for (const e of D.ents) counts[e.ly] = (counts[e.ly] || 0) + 1;
    const ls = D.layers.filter(l => counts[l.n]);
    if (!ls.length) { C.toast('Hình vẽ chưa có nét nào', 1600); return; }
    const v = await C.dialog('Lấy điểm theo lớp', 'Lấy đầu mút, đỉnh, tâm tròn và điểm vẽ của lớp nào?', ls.map(l => ({ t: l.n + ' (' + counts[l.n] + ' nét)', v: l.n })).concat([{ t: 'Hủy', v: null }]));
    if (!v) return;
    const es = D.ents.filter(e => e.ly === v && e.t !== 'T' && e.t !== 'D');
    const out = [];
    for (const e of es) { if (isCurve(e)) out.push(e.c.slice()); if (e.t !== 'C') for (const w of vertsOf(e)) out.push(w); }
    await confirmBatch(out, 'Lớp ' + v);
  };
  CMDS.DIVIDE = async function () {
    const r = await getEnt('Chạm vào nét cần chia đều (cả đường tròn của chức năng Đường tròn)', { filter: e => 'LPCA'.includes(e.t), ext: true }); if (!r || !r.e) return;
    const n = await getValue('Chia thành bao nhiêu phần', { def: 2, min: 2 }); if (!n) return;
    const L = lenOf(r.e), k = Math.round(n.v), out = [];
    for (let i = 1; i < k; i++) out.push(pointAt(r.e, L * i / k));
    if (r.e.t === 'C') out.push(pointAt(r.e, 0));
    await confirmBatch(out, 'Chia đều ' + k + ' phần, mỗi phần ' + fmt(L / k) + ' m');
  };
  CMDS.MEASURE = async function () {
    const r = await getEnt('Chạm vào nét, gần đầu cần bắt đầu đo', { filter: e => 'LPCA'.includes(e.t), ext: true }); if (!r || !r.e) return;
    const dv = await getValue('Cứ bao nhiêu mét lấy một điểm', { def: D.meD || 1, min: 0.001 }); if (!dv) return;
    D.meD = dv.v;
    const e = r.e, L = lenOf(e), s = paramOf(e, r.w), fromEnd = e.t !== 'C' && s > L / 2;
    const out = [];
    for (let x = dv.v; x < L - 1e-9; x += dv.v) out.push(pointAt(e, fromEnd ? L - x : x));
    await confirmBatch(out, 'Mỗi ' + fmt(dv.v) + ' m một điểm, bắt đầu từ đầu ' + (fromEnd ? 'cuối' : 'đầu') + ' nét');
  };
  CMDS.THUTU = async function () {
    const cur = C.cur;
    const r = await getPoint('Chạm vào điểm đặt máy (trạm máy)', { ptOnly: true });
    if (!r || !r.w) return;
    const st = cur.points.find(p => Math.abs(p.E - r.w[0]) < 1e-6 && Math.abs(p.N - r.w[1]) < 1e-6);
    if (!st) { C.toast('Chạm đúng vào một điểm có sẵn', 1800); return; }
    const opts = [{ t: 'Tất cả điểm trong file', v: 'all', cls: 'pri' }];
    if (lastBatch.length) opts.push({ t: 'Các điểm vừa lấy (' + lastBatch.length + ')', v: 'batch' });
    opts.push({ t: 'Hủy', v: null });
    const which = await C.dialog('Sắp những điểm nào?', 'Trạm máy ' + st.name + '. App xếp các điểm theo đường đi ngắn để đỡ đi lại.', opts);
    if (!which) return;
    const keep = new Set([cur.local && cur.local.o, cur.local && cur.local.d, D.base && D.base.A, D.base && D.base.B].filter(Boolean));
    let set = cur.points.filter(p => p !== st && !p.h && (which === 'all' ? !keep.has(p.name) : lastBatch.includes(p.name)));
    if (set.length < 2) { C.toast('Cần ít nhất 2 điểm để sắp', 1800); return; }
    const route = shortRoute(st, set);
    tempGeo = { t: 'ROUTE', p: [[st.E, st.N]].concat(route.map(p => [p.E, p.N])), names: route.map(p => p.name) };
    let tot = 0; for (let i = 1; i < tempGeo.p.length; i++) tot += dist(tempGeo.p[i - 1], tempGeo.p[i]);
    C.requestDraw();
    const v = await C.dialog('Thứ tự đi ' + route.length + ' điểm', 'Tổng quãng đi khoảng ' + fmt(tot, 1) + ' m, bắt đầu từ ' + route[0].name + ' gần trạm máy nhất.\nĐặt lại tên theo thứ tự đi?', [{ t: 'Sắp và đặt lại tên', v: 'ren', cls: 'pri' }, { t: 'Chỉ sắp thứ tự', v: 'ord' }, { t: 'Hủy', v: null }]);
    if (!v) { tempGeo = null; C.requestDraw(); return; }
    pushUndo(true);
    const others = cur.points.filter(p => !route.includes(p));
    cur.points.length = 0; cur.points.push(...others, ...route);
    if (v === 'ren') {
      const pref = await C.promptDlg('Tiền tố tên điểm', D.pref || 'C');
      if (pref != null) {
        const P = pref.trim();
        const taken = new Set(others.map(p => p.name).concat(route.filter(p => p.lk).map(p => p.name))); let k = 1;
        const tmp = route.map(p => { if (p.lk) return p.name; let nm; do { nm = P + (k++); } while (taken.has(nm)); taken.add(nm); return nm; });
        route.forEach((p, i) => { p.name = tmp[i]; });
        const nLk = route.filter(p => p.lk).length; if (nLk) C.toast('Giữ tên ' + nLk + ' điểm đang khóa', 1800);
        lastBatch = tmp.slice();
        tempGeo.names = tmp.slice();
      }
    }
    C.afterPointsChanged(); save();
    setRes('Đã sắp ' + route.length + ' điểm theo thứ tự đi, tổng khoảng ' + fmt(tot, 1) + ' m. Bấm Bảng để soát.');
  };
  function shortRoute(st, set) {
    // láng giềng gần nhất rồi cải thiện 2-opt (đường hở, bắt đầu từ trạm)
    const left = set.slice(), route = []; let cur0 = st;
    while (left.length) { let bi = 0, bd = Infinity; left.forEach((p, i) => { const d = Math.hypot(p.E - cur0.E, p.N - cur0.N); if (d < bd) { bd = d; bi = i; } }); cur0 = left.splice(bi, 1)[0]; route.push(cur0); }
    const P = [st].concat(route), dd = (a, b) => Math.hypot(a.E - b.E, a.N - b.N);
    let improved = true, it = 0;
    while (improved && it++ < 50) {
      improved = false;
      for (let i = 0; i < P.length - 2; i++) for (let k = i + 2; k < P.length; k++) {
        const a = P[i], b = P[i + 1], c = P[k], d = P[k + 1];
        const before = dd(a, b) + (d ? dd(c, d) : 0), after = dd(a, c) + (d ? dd(b, d) : 0);
        if (after < before - 1e-9) { const seg = P.slice(i + 1, k + 1).reverse(); P.splice(i + 1, seg.length, ...seg); improved = true; }
      }
    }
    return P.slice(1);
  }
  function openTable() {
    const cur = C.cur; if (!cur) return;
    const onlyBatch = $('cadTblBatch') && $('cadTblBatch').checked && lastBatch.length;
    const pts = onlyBatch ? cur.points.filter(p => lastBatch.includes(p.name)) : cur.points;
    let html = '<table class="cadT"><tr><th>#</th><th>Tên</th><th>N (Bắc)</th><th>E (Đông)</th><th>Cách điểm trước</th></tr>';
    let prev = null, tot = 0;
    pts.forEach((p, i) => {
      const d = C.disp(p); const dd = prev ? Math.hypot(p.E - prev.E, p.N - prev.N) : null; if (dd) tot += dd;
      html += '<tr><td>' + (i + 1) + '</td><td><b>' + esc(p.name) + '</b></td><td>' + fmt(d.N) + '</td><td>' + fmt(d.E) + '</td><td>' + (dd == null ? '' : fmt(dd)) + '</td></tr>';
      prev = p;
    });
    html += '</table>';
    $('cadTblBody').innerHTML = (pts.length ? html : '<div class="empty">Chưa có điểm</div>') + '<div class="note">' + pts.length + ' điểm' + (pts.length > 1 ? ', cộng dồn khoảng cách ' + fmt(tot) + ' m' : '') + '. So từng khoảng cách với số ghi trên bản giấy. Tọa độ theo ' + (C.LT ? 'hệ giả định' : 'hệ gốc') + '.</div>';
    $('cadTblBatchL').style.display = lastBatch.length ? 'flex' : 'none';
    C.openSheet('cadTbl');
  }

  // ---------- Lớp, bắt điểm ----------
  function openLayers() {
    const d = ensureD(); if (!d) return;
    const counts = {}; for (const e of d.ents) counts[e.ly] = (counts[e.ly] || 0) + 1;
    $('cadLayBody').innerHTML = d.layers.map((l, i) =>
      '<div class="layRow' + (l.n === d.cl ? ' cur' : '') + '" data-i="' + i + '">' +
      '<button class="laySw" data-act="col" style="background:' + C.cadColor(l.c, false) + '"></button>' +
      '<button class="layN" data-act="cur"><b>' + esc(l.n) + '</b><span>' + (counts[l.n] || 0) + ' nét' + (l.n === d.cl ? ' · đang vẽ' : '') + '</span></button>' +
      '<label class="layOn"><input type="checkbox" data-act="on"' + (l.on ? ' checked' : '') + '>Hiện</label>' +
      (sel.size ? '<button class="btn" data-act="move">Đưa vào</button>' : '') + '</div>').join('') +
      '<button class="btn" id="cadLayAdd">＋ Thêm lớp</button><div class="note">Chạm tên lớp để vẽ vào lớp đó. Chạm ô màu để đổi màu.' + (sel.size ? ' "Đưa vào" chuyển ' + sel.size + ' nét đang chọn sang lớp đó.' : '') + '</div>';
    C.openSheet('cadLay');
  }
  function layClick(ev) {
    const d = curD(); const row = ev.target.closest('.layRow');
    if (ev.target.id === 'cadLayAdd') { C.promptDlg('Tên lớp mới', 'Lop ' + (d.layers.length)).then(n => { if (n && n.trim() && !d.layers.some(l => l.n === n.trim())) { d.layers.push({ n: n.trim(), c: PALETTE[d.layers.length % PALETTE.length], on: 1 }); d.cl = n.trim(); save(); } openLayers(); renderBar(); }); return; }
    if (!row) return;
    const l = d.layers[+row.dataset.i], act = ev.target.closest('[data-act]') && ev.target.closest('[data-act]').dataset.act;
    if (act === 'cur') { d.cl = l.n; l.on = 1; }
    else if (act === 'col') { const i = PALETTE.indexOf(l.c); l.c = PALETTE[(i + 1) % PALETTE.length]; }
    else if (act === 'move') { pushUndo(); for (const e of D.ents) if (sel.has(e.id)) e.ly = l.n; sel.clear(); }
    else if (act === 'on') { l.on = ev.target.checked ? 1 : 0; }
    else return;
    save(); openLayers(); renderBar();
  }
  function openOsnap() {
    const d = ensureD(); const os = d.osnap;
    const items = [['pt', 'Điểm có tọa độ'], ['end', 'Đầu mút, đỉnh'], ['mid', 'Trung điểm'], ['int', 'Giao điểm'], ['cen', 'Tâm tròn, cung'], ['per', 'Vuông góc'], ['nea', 'Gần nhất trên nét']];
    $('cadOsBody').innerHTML = items.map(([k, t]) => '<label class="opt"><input type="checkbox" data-k="' + k + '"' + (os[k] !== 0 ? ' checked' : '') + '><span>' + t + '</span></label>').join('') +
      '<label class="opt"><input type="checkbox" id="cadOrthoChk"' + (d.ortho ? ' checked' : '') + '><span>ORTHO: chỉ vẽ ngang, dọc theo trục (F8)</span></label><div class="note">F3 bật tắt nhanh toàn bộ bắt điểm.</div>';
    C.openSheet('cadOs');
  }
  function toggleOrtho() { const d = ensureD(); d.ortho = d.ortho ? 0 : 1; save(); renderBar(); C.toast('ORTHO ' + (d.ortho ? 'bật' : 'tắt'), 1000); }
  function toggleSnapAll() { const d = ensureD(); const anyOn = Object.values(d.osnap).some(v => v !== 0); for (const k in d.osnap) d.osnap[k] = anyOn ? 0 : 1; save(); renderBar(); C.toast('Bắt điểm ' + (anyOn ? 'tắt' : 'bật'), 1000); }
  function zoomAll() {
    const d = curD(); let bb = C.bboxPoints();
    if (d) for (const e of d.ents) { if (!visible(e)) continue; const b = bboxOf(e); if (!isFinite(b[0])) continue; bb = bb ? [Math.min(bb[0], b[0]), Math.min(bb[1], b[1]), Math.max(bb[2], b[2]), Math.max(bb[3], b[3])] : b; }
    if (bb) { C.fitBox(bb, 0); C.requestDraw(); }
  }

  // ---------- Bật, tắt chế độ vẽ ----------
  CAD.enterMode = function () {
    if (!C.cur) return;
    ensureD();
    CAD.active = true; sel.clear(); undoSt = []; redoSt = [];
    C.select(-1);
    $('bottom').style.display = 'none'; $('info').classList.remove('on');
    $('cadBar').classList.add('on');
    document.body.classList.add('cadOn');
    renderTools(); renderBar(); C.requestDraw();
  };
  CAD.exit = function (silent) {
    quick = false;
    if (req) { const r = req; req = null; r.reject(CANCEL); }
    CAD.active = false; sel.clear(); cursor = null; snap = null; drag = null; tempGeo = null;
    $('cadBar').classList.remove('on'); document.body.classList.remove('cadOn');
    if (!silent) { $('bottom').style.display = 'flex'; C.saveProject(); C.updateModeBar(); }
    C.requestDraw();
  };

  // ---------- Thanh lệnh ----------
  const TOOLS = [
    ['Vẽ', [['LINE', 'L', 'Đoạn'], ['PLINE', 'PL', 'Đa tuyến'], ['RECTANG', 'REC', 'Chữ nhật'], ['CIRCLE', 'C', 'Tròn'], ['ARC', 'A', 'Cung'], ['POINT', 'PO', 'Điểm vẽ'], ['TEXT', 'T', 'Chữ']]],
    ['Sửa', [['MOVE', 'M', 'Dời'], ['COPY', 'CO', 'Chép'], ['ROTATE', 'RO', 'Xoay'], ['MIRROR', 'MI', 'Đối xứng'], ['OFFSET', 'O', 'Song song'], ['TRIM', 'TR', 'Cắt'], ['EXTEND', 'EX', 'Kéo dài'], ['FILLET', 'F', 'Bo góc'], ['ERASE', 'E', 'Xóa'], ['ARRAY', 'AR', 'Mảng'], ['COLOR', 'COL', 'Màu']]],
    ['Đo', [['DIST', 'DI', 'Đo dài'], ['ANGLE', 'AN', 'Đo góc'], ['AREA', 'AA', 'Diện tích'], ['DIM', 'DIM', 'Kích thước'], ['KHEP', 'KHEP', 'Kiểm khép'], ['GOC', 'GOC', 'Gốc 2 điểm']]],
    ['Lấy điểm', [['LAYDIEM', 'LD', 'Chạm lấy'], ['QUET', 'QD', 'Quét khung'], ['THEOLOP', 'LL', 'Theo lớp'], ['DIVIDE', 'DIV', 'Chia đều'], ['MEASURE', 'ME', 'Theo mét'], ['THUTU', 'TT', 'Thứ tự đi'], ['BANG', 'BANG', 'Bảng'], ['TRUOT', 'TP', 'Trượt điểm']]]
  ];
  function renderTools() {
    $('cadTools').innerHTML = TOOLS.map(([g, list]) => '<div class="ctG"><i>' + g + '</i>' + list.map(([cmd, k, t]) => '<button class="ctB" data-cmd="' + cmd + '"><b>' + k + '</b><span>' + t + '</span></button>').join('') + '</div>').join('');
  }
  function renderBar() {
    const bar = $('cadBar'); if (!bar || !CAD.active) return;
    const d = curD();
    let prompt;
    if (req) prompt = '<b>' + esc(NAMES[running] || running || '') + '</b> ' + esc(req.prompt);
    else if (sel.size) prompt = '<b>Đang chọn ' + sel.size + ' nét.</b> Bấm một lệnh sửa (Dời, Chép, Xóa...) hoặc chạm chỗ trống để bỏ chọn.';
    else prompt = 'Gõ tắt lệnh (L, PL, O, TR...) hoặc bấm nút dưới. Hai ngón để dời, phóng bản đồ.';
    if (req && req.type === 'sel') prompt += ' <b>(' + req.picked.size + ' đã chọn)</b>';
    $('cadPrompt').innerHTML = prompt;
    const opts = (req && req.opts) || [];
    let ob = opts.map(o => '<button class="chip" data-opt="' + esc(o.k) + '"' + (o.enter ? ' data-enter="1"' : '') + '>' + esc(o.t) + (o.k ? ' <i>' + esc(o.k) + '</i>' : '') + '</button>').join('');
    if (req && req.type === 'point' && !req.ptOnly && cursor && !(drag && drag.kind === 'cursor')) ob = '<button class="chip pri" id="cadPick">✓ Chọn điểm' + (snap ? ' (' + esc(snap.kind) + (snap.bg ? ' nền' : '') + ')' : '') + '</button>' + ob;
    if (req && req.type === 'sel') ob = '<button class="chip pri" data-enter="1">✓ Xong chọn</button>' + ob;
    const ldOn = !!(req && req.ld);
    $('cadLd').style.display = ldOn ? 'flex' : 'none';
    if (ldOn) { const m = ldMode(); $('ldAny').checked = m.any; $('ldSnap').checked = m.snap; }
    $('cadOpts').innerHTML = ob;
    $('cadOpts').style.display = ob ? 'flex' : 'none';
    $('cadOrtho').classList.toggle('on', !!(d && d.ortho));
    $('cadSnapB').classList.toggle('on', !!(d && Object.values(d.osnap).some(v => v !== 0)));
    $('cadLayB').innerHTML = 'Lớp: <b>' + esc(d ? d.cl : '0') + '</b>';
    $('cadUndo').disabled = !!req || !undoSt.length; $('cadRedo').disabled = !!req || !redoSt.length;
    $('cadIn').placeholder = req ? (req.type === 'text' ? 'Gõ chữ' : req.type === 'point' ? 'Chiều dài, X,Y, @dX,dY, @dài<góc' : req.type === 'value' ? (req.def != null ? 'Enter = ' + req.def : 'Gõ số') : '') : 'Gõ lệnh: L, PL, O, TR...';
    bar.classList.toggle('busy', !!req);
    setRes(resText);
    document.querySelectorAll('#cadTools .ctB').forEach(b => b.classList.toggle('on', b.dataset.cmd === running));
  }
  function renderLive() {
    const el = $('cadLive'); if (!el) return;
    if (!req || !req.base || !cursor || req.type !== 'point') { el.style.display = 'none'; return; }
    const w = currentPick(); if (!w) { el.style.display = 'none'; return; }
    const L = dist(req.base, w), a = Math.atan2(w[1] - req.base[1], w[0] - req.base[0]);
    el.textContent = fmt(L) + ' m  ∠ ' + degStr(dAng(a));
    el.style.display = 'block';
    el.style.left = Math.min(C.W - 160, cursor[0] + 16) + 'px'; el.style.top = Math.max(60, cursor[1] - 44) + 'px';
  }

  // ---------- Vẽ lên bản đồ ----------
  function colOf(e, light) {
    const l = layerOf(e.ly); const c = e.col != null ? e.col : (l ? l.c : 7);
    return C.cadColor(c, light);
  }
  function strokeEnt(ctx, e) {
    ctx.beginPath();
    if (e.t === 'L' || e.t === 'P') {
      const pts = e.p.map(sc); if (!pts.length) return;
      ctx.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      if (e.cl) ctx.closePath();
      ctx.stroke();
    } else if (e.t === 'C' || e.t === 'A') {
      const span = e.t === 'C' ? TAU : arcSpan(e), n = Math.max(12, Math.min(180, Math.ceil(span * e.r * C.V.s / 6)));
      for (let k = 0; k <= n; k++) { const a = (e.t === 'C' ? 0 : e.a0) + span * k / n; const q = sc(arcPt(e.c, e.r, a)); if (!k) ctx.moveTo(q[0], q[1]); else ctx.lineTo(q[0], q[1]); }
      ctx.stroke();
    } else if (e.t === 'O') {
      const q = sc(e.p); ctx.moveTo(q[0] - 5, q[1]); ctx.lineTo(q[0] + 5, q[1]); ctx.moveTo(q[0], q[1] - 5); ctx.lineTo(q[0], q[1] + 5); ctx.stroke();
      ctx.beginPath(); ctx.arc(q[0], q[1], 3, 0, TAU); ctx.stroke();
    } else if (e.t === 'T') {
      const q = sc(e.p), hp = e.h * C.V.s; if (hp < 3) return;
      ctx.save(); ctx.translate(q[0], q[1]); ctx.rotate(-(e.r || 0) - C.rotTot());
      ctx.font = Math.min(400, hp) + 'px Roboto, sans-serif'; ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left'; ctx.fillStyle = ctx.strokeStyle;
      ctx.fillText(e.s, 0, 0); ctx.restore();
    } else if (e.t === 'D') {
      const [a, b, off, n] = dimLinePts(e), pa = sc(e.p[0]), pb = sc(e.p[1]), qa = sc(a), qb = sc(b);
      const ext = Math.sign(off) * 2 / C.V.s;
      const ea = sc([a[0] + n[0] * ext, a[1] + n[1] * ext]), eb = sc([b[0] + n[0] * ext, b[1] + n[1] * ext]);
      ctx.moveTo(pa[0], pa[1]); ctx.lineTo(ea[0], ea[1]); ctx.moveTo(pb[0], pb[1]); ctx.lineTo(eb[0], eb[1]);
      ctx.moveTo(qa[0], qa[1]); ctx.lineTo(qb[0], qb[1]);
      // gạch chéo ở hai đầu
      for (const q of [qa, qb]) { ctx.moveTo(q[0] - 5, q[1] + 5); ctx.lineTo(q[0] + 5, q[1] - 5); }
      ctx.stroke();
      let ang = Math.atan2(qb[1] - qa[1], qb[0] - qa[0]); if (ang > PI / 2) ang -= PI; if (ang < -PI / 2) ang += PI;
      ctx.save(); ctx.translate((qa[0] + qb[0]) / 2, (qa[1] + qb[1]) / 2); ctx.rotate(ang);
      ctx.font = 'bold 12px Roboto, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; ctx.fillStyle = ctx.strokeStyle;
      ctx.fillText(fmt(dist(e.p[0], e.p[1])), 0, -3); ctx.restore();
    }
  }
  CAD.drawEnts = function (light) {
    const d = curD(); if (!d || !d.ents.length) return;
    const ctx = C.ctx;
    ctx.save(); ctx.lineWidth = 1.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const hl = new Set([...(CAD.active ? sel : []), ...((req && req.picked) || []), ...((req && req.hl) || [])]);
    for (const e of d.ents) {
      if (!visible(e)) continue;
      ctx.strokeStyle = colOf(e, light);
      if (hl.has(e.id)) { ctx.save(); ctx.setLineDash([7, 5]); ctx.lineWidth = 3; ctx.strokeStyle = '#38bdf8'; strokeEnt(ctx, e); ctx.restore(); }
      else strokeEnt(ctx, e);
    }
    ctx.restore();
  };
  function snapGlyph(ctx, q, kind, bg) {
    ctx.save(); ctx.strokeStyle = '#ffd60a'; ctx.lineWidth = 2.4;
    const r = 8; ctx.beginPath();
    if (kind === 'đầu mút' || kind === 'nền DXF') ctx.rect(q[0] - r, q[1] - r, 2 * r, 2 * r);
    else if (kind === 'trung điểm') { ctx.moveTo(q[0], q[1] - r); ctx.lineTo(q[0] + r, q[1] + r); ctx.lineTo(q[0] - r, q[1] + r); ctx.closePath(); }
    else if (kind === 'giao điểm') { ctx.moveTo(q[0] - r, q[1] - r); ctx.lineTo(q[0] + r, q[1] + r); ctx.moveTo(q[0] + r, q[1] - r); ctx.lineTo(q[0] - r, q[1] + r); }
    else if (kind === 'tâm') ctx.arc(q[0], q[1], r, 0, TAU);
    else if (kind === 'vuông góc') { ctx.moveTo(q[0] - r, q[1] + r); ctx.lineTo(q[0] + r, q[1] + r); ctx.moveTo(q[0] - r, q[1] + r); ctx.lineTo(q[0] - r, q[1] - r); ctx.moveTo(q[0] - r, q[1]); ctx.lineTo(q[0], q[1]); ctx.lineTo(q[0], q[1] + r); }
    else if (kind === 'điểm') { ctx.moveTo(q[0], q[1] - r - 2); ctx.lineTo(q[0] + r + 2, q[1]); ctx.lineTo(q[0], q[1] + r + 2); ctx.lineTo(q[0] - r - 2, q[1]); ctx.closePath(); }
    else { ctx.moveTo(q[0] - r, q[1] - r); ctx.lineTo(q[0] + r, q[1] - r); ctx.lineTo(q[0] - r, q[1] + r); ctx.lineTo(q[0] + r, q[1] + r); ctx.closePath(); }
    ctx.stroke();
    ctx.font = 'bold 12px Roboto, sans-serif'; ctx.fillStyle = '#ffd60a'; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.75)';
    const lab = kind + (bg ? ' (nền)' : '');
    ctx.strokeText(lab, q[0] + 12, q[1] + 22); ctx.fillText(lab, q[0] + 12, q[1] + 22);
    ctx.restore();
  }
  CAD.drawOverlay = function (light) {
    const ctx = C.ctx;
    if (tempGeo) {
      ctx.save(); ctx.strokeStyle = '#ff9f0a'; ctx.fillStyle = 'rgba(255,159,10,.15)'; ctx.lineWidth = 2.4; ctx.setLineDash([8, 5]);
      if (tempGeo.t === 'PTS') { ctx.setLineDash([]); for (const w of tempGeo.p) { const q = sc(w); ctx.beginPath(); ctx.arc(q[0], q[1], 7, 0, TAU); ctx.stroke(); } }
      else if (tempGeo.t === 'ROUTE') {
        const pts = tempGeo.p.map(sc); ctx.beginPath(); pts.forEach((q, i) => i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])); ctx.stroke();
        ctx.setLineDash([]); ctx.font = 'bold 13px Roboto, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        pts.slice(1).forEach((q, i) => { ctx.fillStyle = '#ff9f0a'; ctx.beginPath(); ctx.arc(q[0], q[1] - 18, 10, 0, TAU); ctx.fill(); ctx.fillStyle = '#000'; ctx.fillText(String(i + 1), q[0], q[1] - 18); });
      } else {
        const pts = tempGeo.p.map(sc); ctx.beginPath(); pts.forEach((q, i) => i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]));
        if (tempGeo.cl) { ctx.closePath(); ctx.fill(); } ctx.stroke();
      }
      ctx.restore();
    }
    if (!CAD.active) return;
    // xem trước
    if (req && cursor && req.type === 'point') {
      const w = currentPick();
      if (w) {
        ctx.save(); ctx.strokeStyle = light ? '#0a84ff' : '#64d2ff'; ctx.lineWidth = 1.6; ctx.setLineDash([6, 4]);
        if (req.preview) { for (const e of req.preview(w)) strokeEnt(ctx, e); }
        else if (req.base) { const a = sc(req.base), b = sc(w); ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); }
        ctx.restore();
      }
    }
    if (drag && drag.kind === 'win') {
      const { x0, y0, x1, y1 } = drag, crossing = x1 < x0;
      ctx.save(); ctx.lineWidth = 1.5; ctx.strokeStyle = crossing ? '#30d158' : '#0a84ff'; ctx.fillStyle = crossing ? 'rgba(48,209,88,.12)' : 'rgba(10,132,255,.12)';
      if (crossing) ctx.setLineDash([6, 4]);
      ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)); ctx.strokeRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
      ctx.restore();
    }
    if (req && req.base && req.type === 'point') { const q = sc(req.base); ctx.save(); ctx.fillStyle = '#64d2ff'; ctx.beginPath(); ctx.arc(q[0], q[1], 4, 0, TAU); ctx.fill(); ctx.restore(); }
    if (cursor && req && (req.type === 'point' || req.type === 'ent')) {
      const q = snap ? sc(snap.w) : cursor;
      if (finger) {   // ngón tay đang kéo: nét mờ nối ngón tay với chữ thập
        ctx.save(); ctx.strokeStyle = light ? 'rgba(0,0,0,.35)' : 'rgba(255,255,255,.35)'; ctx.lineWidth = 1.2; ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(finger[0], finger[1] - 26); ctx.lineTo(cursor[0], cursor[1] + 26); ctx.stroke();
        ctx.setLineDash([]); ctx.beginPath(); ctx.arc(finger[0], finger[1], 24, 0, TAU); ctx.stroke(); ctx.restore();
      }
      const big = req.type === 'point' ? 34 : 22;
      ctx.save(); ctx.lineWidth = 3.2; ctx.strokeStyle = light ? 'rgba(255,255,255,.85)' : 'rgba(0,0,0,.7)';
      ctx.beginPath(); ctx.moveTo(cursor[0] - big, cursor[1]); ctx.lineTo(cursor[0] + big, cursor[1]); ctx.moveTo(cursor[0], cursor[1] - big); ctx.lineTo(cursor[0], cursor[1] + big); ctx.stroke();
      ctx.strokeStyle = light ? '#d00000' : '#ff453a'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(cursor[0] - big, cursor[1]); ctx.lineTo(cursor[0] + big, cursor[1]); ctx.moveTo(cursor[0], cursor[1] - big); ctx.lineTo(cursor[0], cursor[1] + big); ctx.stroke();
      ctx.strokeRect(cursor[0] - 4, cursor[1] - 4, 8, 8);
      ctx.restore();
      if (snap) snapGlyph(ctx, q, snap.kind, snap.bg);
    }
  };

  // ---------- Xuất DXF ----------
  function ascii(s) { return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^A-Za-z0-9_-]+/g, '_') || 'LOP'; }
  CAD.dxfLayers = function () {
    const d = curD(); if (!d || !d.ents.length) return [];
    const used = new Set(d.ents.map(e => e.ly));
    return d.layers.filter(l => used.has(l.n)).map(l => ['VE_' + ascii(l.n), l.c, !l.on]);
  };
  CAD.dxfEntities = function (g, nf) {
    const d = curD(); if (!d || !d.ents.length) return;
    const P = w => w2d(w);
    const str = s => String(s).replace(/[^\x20-\x7e]/g, ch => '\\U+' + ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'));
    for (const e of d.ents) {
      const ly = 'VE_' + ascii(e.ly), col = e.col != null ? e.col : null;
      const head = (t) => { g(0, t); g(8, ly); if (col != null) g(62, col); };
      if (e.t === 'L') { const a = P(e.p[0]), b = P(e.p[1]); head('LINE'); g(10, nf(a[0])); g(20, nf(a[1])); g(30, '0.0'); g(11, nf(b[0])); g(21, nf(b[1])); g(31, '0.0'); }
      else if (e.t === 'P') { head('POLYLINE'); g(66, 1); g(10, '0.0'); g(20, '0.0'); g(30, '0.0'); g(70, e.cl ? 1 : 0); for (const v of e.p) { const q = P(v); g(0, 'VERTEX'); g(8, ly); g(10, nf(q[0])); g(20, nf(q[1])); g(30, '0.0'); } g(0, 'SEQEND'); g(8, ly); }
      else if (e.t === 'C') { const c = P(e.c); head('CIRCLE'); g(10, nf(c[0])); g(20, nf(c[1])); g(30, '0.0'); g(40, nf(e.r)); }
      else if (e.t === 'A') { const c = P(e.c), deg = a => nf(normA(dAng(a)) * 180 / PI); head('ARC'); g(10, nf(c[0])); g(20, nf(c[1])); g(30, '0.0'); g(40, nf(e.r)); g(50, deg(e.a0)); g(51, deg(e.a1)); }
      else if (e.t === 'O') { const q = P(e.p); head('POINT'); g(10, nf(q[0])); g(20, nf(q[1])); g(30, '0.0'); }
      else if (e.t === 'T') { const q = P(e.p); head('TEXT'); g(10, nf(q[0])); g(20, nf(q[1])); g(30, '0.0'); g(40, nf(e.h)); g(1, str(e.s)); g(50, nf(normA(dAng(e.r || 0)) * 180 / PI)); }
      else if (e.t === 'D') {
        const [a, b, off, n] = dimLinePts(e), A0 = P(e.p[0]), B0 = P(e.p[1]), a1 = P(a), b1 = P(b);
        const ln = (p, q) => { head('LINE'); g(10, nf(p[0])); g(20, nf(p[1])); g(30, '0.0'); g(11, nf(q[0])); g(21, nf(q[1])); g(31, '0.0'); };
        ln(A0, a1); ln(B0, b1); ln(a1, b1);
        let ang = Math.atan2(b1[1] - a1[1], b1[0] - a1[0]); if (ang > PI / 2) ang -= PI; if (ang < -PI / 2) ang += PI;
        const h = 0.25, m = [(a1[0] + b1[0]) / 2 - Math.sin(ang) * -h * 0.4, (a1[1] + b1[1]) / 2 + Math.cos(ang) * h * 0.4];
        head('TEXT'); g(10, nf(m[0])); g(20, nf(m[1])); g(30, '0.0'); g(40, nf(h)); g(1, fmt(dist(e.p[0], e.p[1]))); g(50, nf(ang * 180 / PI)); g(72, 1); g(11, nf(m[0])); g(21, nf(m[1])); g(31, '0.0');
      }
    }
  };

  // ---------- Gắn sự kiện giao diện ----------
  function init() {
    $('btnDraw').onclick = () => { if (!C.cur) return; if (CAD.active) CAD.exit(); else CAD.enterMode(); };
    $('cadTools').addEventListener('click', ev => { const b = ev.target.closest('[data-cmd]'); if (b) runCmd(b.dataset.cmd); });
    $('cadOpts').addEventListener('click', ev => {
      if (ev.target.closest('#cadPick')) { CAD.pickCursor(); return; }
      const b = ev.target.closest('[data-opt],[data-enter]'); if (!b || !req) return;
      if (req.type === 'sel' && b.dataset.enter) { const r = req; req = null; renderBar(); r.resolve({ ids: [...r.picked] }); return; }
      if (b.dataset.enter) { submitText(''); return; }
      resolveReq({ opt: b.dataset.opt });
    });
    $('cadGo').onclick = () => {
      if (req && req.type === 'sel' && !$('cadIn').value.trim()) { const r = req; req = null; renderBar(); r.resolve({ ids: [...r.picked] }); return; }
      if (req && req.type === 'point' && req.textOk && $('cadIn').value.trim() && !/^[@\d.,<-]/.test($('cadIn').value.trim())) { const t = $('cadIn').value.trim(); $('cadIn').value = ''; resolveReq({ text: t }); return; }
      submitText();
    };
    $('cadEsc').onclick = () => CAD.back();
    $('cadIn').addEventListener('keydown', ev => {
      if (ev.key === 'Enter') { ev.preventDefault(); ev.stopPropagation(); $('cadGo').click(); }
      else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); CAD.back(); }
      else if (ev.key === ' ' && !(req && (req.type === 'text' || req.textOk))) { ev.preventDefault(); ev.stopPropagation(); $('cadGo').click(); }
    });
    $('cadUndo').onclick = () => doUndo();
    $('cadRedo').onclick = () => doRedo();
    $('cadOrtho').onclick = () => toggleOrtho();
    $('cadSnapB').onclick = () => openOsnap();
    $('cadLayB').onclick = () => openLayers();
    $('cadZoom').onclick = () => zoomAll();
    $('cadExit').onclick = () => CAD.exit();
    $('cadMin').onclick = () => { $('cadBar').classList.toggle('mini'); $('cadMin').textContent = $('cadBar').classList.contains('mini') ? '▴' : '▾'; };
    $('cadLayBody').addEventListener('click', layClick);
    $('cadLayBody').addEventListener('change', layClick);
    $('cadLd').addEventListener('change', ev => {
      const S = C.S; if (!S) return;
      const m = ldMode();
      let any = $('ldAny').checked, sn = $('ldSnap').checked;
      if (!any && !sn) { if (ev.target.id === 'ldAny') sn = true; else any = true; }   // phải giữ ít nhất một ô
      S.ldAny = any; S.ldSnap = sn; if (C.saveSettings) C.saveSettings();
      if (req && req.ld) {
        ldApply(req);
        if (cursor) snap = req.nosnap ? null : findSnap(cursor[0], cursor[1], req.base);
        const k = running; void k;
        req.prompt = (any && !sn ? 'Đặt tâm chữ thập vào chỗ cần lấy' : any ? 'Gần góc, giao điểm, tâm thì dính, xa thì lấy tâm chữ thập,' : 'Đặt chữ thập vào góc, giao điểm, tâm...') + req.prompt.replace(/^.*? để lấy thành điểm /, ' để lấy thành điểm ');
      }
      renderBar(); C.requestDraw();
    });
    $('cadOsBody').addEventListener('change', ev => { const d = curD(); if (!d) return; if (ev.target.id === 'cadOrthoChk') d.ortho = ev.target.checked ? 1 : 0; else if (ev.target.dataset.k) d.osnap[ev.target.dataset.k] = ev.target.checked ? 1 : 0; save(); renderBar(); });
    $('cadTblBatch').addEventListener('change', openTable);
    $('cadTblCsv').onclick = () => { C.closeSheet('cadTbl'); C.exportCsv(); };
  }
  // 'sel' xong bằng Enter từ bàn phím
  const _submit = submitText;
  submitText = function (raw) {
    if (req && req.type === 'sel' && !String(raw == null ? $('cadIn').value : raw).trim()) { const r = req; req = null; $('cadIn').value = ''; renderBar(); r.resolve({ ids: [...r.picked] }); return; }
    if (req && req.type === 'point' && req.textOk) { const t = String(raw == null ? $('cadIn').value : raw).trim(); if (t && !/^[@\d.,<-]/.test(t)) { $('cadIn').value = ''; resolveReq({ text: t }); return; } }
    return _submit(raw);
  };
  // các điểm chỉ chạm vào điểm có tọa độ
  const _tap = CAD.tap;
  CAD.tap = function (x, y, ptype) {
    if (req && req.type === 'point' && req.ptOnly) {
      const i = C.nearestPointIdx(x, y);
      if (i < 0) { C.toast('Chạm đúng vào một điểm có tọa độ', 1600); return; }
      const p = C.cur.points[i]; resolveReq({ w: [p.E, p.N] }); return;
    }
    return _tap(x, y, ptype);
  };
  // góc xoay gõ số
  const _sub2 = submitText;
  submitText = function (raw) {
    const t = String(raw == null ? $('cadIn').value : raw).trim();
    if (req && req.type === 'point' && req.angleInput && t && /^-?[\d.]/.test(t) && !/[,<@]/.test(t)) { const a = parseAng(t); if (!isNaN(a)) { $('cadIn').value = ''; resolveReq({ ang: a }); return; } }
    return _sub2(raw);
  };
  // ---- dùng ở màn hình chính: chạm chọn nét vẽ, đo, xóa, trượt điểm ----
  CAD.hitEnts = function (x, y, tol) {
    const d = curD(); if (!d) return null;
    let best = null, bd = tol || 16;
    for (const e of d.ents) { if (!visible(e)) continue; const dd = entDistPx(e, x, y); if (dd < bd) { bd = dd; best = e; } }
    return best && { e: best, d: bd };
  };
  CAD.entById = id => { const d = curD(); return d ? d.ents.find(e => e.id === id) || null : null; };
  CAD.entPts = e => samplePts(e);
  CAD.entInfo = function (e) {
    const o = { t: e.t, len: lenOf(e) };
    if (e.t === 'P' && e.cl) o.area = Math.abs(polyArea(e.p));
    if (e.t === 'C' || e.t === 'A') { o.r = e.r; if (e.t === 'C') o.area = Math.PI * e.r * e.r; }
    return o;
  };
  CAD.removeEnt = function (id) {
    const d = curD(); if (!d) return null;
    const i = d.ents.findIndex(e => e.id === id); if (i < 0) return null;
    const e = d.ents.splice(i, 1)[0]; save(); return { e, i };
  };
  CAD.restoreEnt = function (e, i) { const d = curD(); if (!d) return; d.ents.splice(Math.min(i, d.ents.length), 0, e); save(); };
  CAD.state = () => ({ req: req && { type: req.type, prompt: req.prompt }, running, sel: [...sel], D: curD(), res: resText, tempGeo, lastBatch });
  CAD.submit = t => submitText(t);
  CAD._geo = { arc3, fillet, offsetEnt, interEnts, lenOf, pointAt, shortRoute, polyArea };
  init();
})();
