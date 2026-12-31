/* Đọc file điểm (CSV/TXT/XLSX) và bản vẽ DXF. Dùng chung cho app và cho kiểm thử bằng Node. */
(function (root) {
  'use strict';

  // ---------- Giải mã văn bản ----------
  function decodeText(buf, hint) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (u8.length >= 2 && u8[0] === 0xff && u8[1] === 0xfe) return new TextDecoder('utf-16le').decode(u8.subarray(2));
    if (u8.length >= 2 && u8[0] === 0xfe && u8[1] === 0xff) return new TextDecoder('utf-16be').decode(u8.subarray(2));
    if (u8.length >= 3 && u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) return new TextDecoder('utf-8').decode(u8.subarray(3));
    try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch (e) { /* không phải UTF-8 */ }
    const enc = hint || 'windows-1258';
    try { return new TextDecoder(enc).decode(u8); } catch (e) { return new TextDecoder('windows-1252').decode(u8); }
  }

  // ---------- Số ----------
  // Nhận "1234.567", "1234,567", "1 234 567,89", "1.234.567,89", "1,234,567.89"
  function parseNum(s, sep) {
    if (s == null) return NaN;
    if (typeof s === 'number') return s;
    let t = String(s).trim().replace(/[\s\u00a0']/g, '');
    if (!t) return NaN;
    t = t.replace(/^\+/, '');
    const hasDot = t.indexOf('.') >= 0, hasComma = t.indexOf(',') >= 0;
    if (hasDot && hasComma) {
      if (t.lastIndexOf(',') > t.lastIndexOf('.')) t = t.replace(/\./g, '').replace(',', '.');
      else t = t.replace(/,/g, '');
    } else if (hasComma) {
      const parts = t.split(',');
      if (parts.length === 2) t = parts[0] + '.' + parts[1];
      else if (parts.slice(1).every(p => p.length === 3)) t = parts.join('');
      else return NaN;
    } else if (hasDot) {
      const parts = t.split('.');
      if (parts.length > 2) {
        if (parts.slice(1).every(p => p.length === 3)) t = parts.join('');
        else return NaN;
      }
    }
    if (!/^-?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(t)) return NaN;
    return parseFloat(t);
  }

  // ---------- Bảng từ văn bản ----------
  const SEPS = { ',': ',', ';': ';', '\t': '\t', ' ': ' ' };

  function splitLine(line, sep) {
    if (sep === ' ') return line.trim().split(/\s+/).filter(x => x !== '');
    const out = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) {
        if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; }
        else cur += c;
      } else if (c === '"' && cur.trim() === '') { q = true; cur = ''; }
      else if (c === sep) { out.push(cur.trim()); cur = ''; }
      else cur += c;
    }
    out.push(cur.trim());
    return out;
  }

  function textLines(text) {
    return text.split(/\r\n|\r|\n/).filter(l => l.trim() !== '');
  }

  function detectSeparator(lines) {
    const sample = lines.slice(0, 40);
    let best = ' ', bestScore = -1;
    for (const sep of ['\t', ';', ',', ' ']) {
      const counts = sample.map(l => splitLine(l, sep).length);
      if (!counts.length) continue;
      const freq = {};
      counts.forEach(c => { freq[c] = (freq[c] || 0) + 1; });
      let mode = 0, modeN = 0;
      for (const k in freq) if (freq[k] > modeN || (freq[k] === modeN && +k > mode)) { mode = +k; modeN = freq[k]; }
      if (mode < 3) continue;
      // Ưu tiên dấu tách cho nhiều dòng cùng số cột và có từ 3 cột số trở lên
      const numCols = splitLine(sample[sample.length - 1], sep).filter(v => !isNaN(parseNum(v))).length;
      let score = modeN / counts.length * 10 + Math.min(numCols, 4);
      if (sep === ',') {
        // Dấu phẩy có thể là dấu thập phân: nếu tách bằng ; hoặc tab cũng ra đủ cột thì không chọn phẩy
        score -= 0.5;
      }
      if (sep === ' ') score -= 1;
      if (score > bestScore) { bestScore = score; best = sep; }
    }
    return best;
  }

  function tableFromText(text, sep) {
    const lines = textLines(text);
    const s = sep && sep !== 'auto' ? sep : detectSeparator(lines);
    return { sep: s, rows: lines.map(l => splitLine(l, s)) };
  }

  // ---------- Đoán cột ----------
  function norm(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]/g, '');
  }

  function isHeaderRow(row) {
    if (!row || !row.length) return false;
    const nums = row.filter(v => !isNaN(parseNum(v))).length;
    return nums < 2;
  }

  // Tìm dòng tiêu đề và dòng số liệu đầu tiên (bỏ qua các dòng tên bảng ở trên)
  function detectLayout(rows) {
    let start = 0;
    for (let i = 0; i < Math.min(rows.length, 60); i++) {
      const nums = rows[i].filter(v => !isNaN(parseNum(v))).length;
      if (nums >= 2) { start = i; break; }
    }
    const header = start > 0 && isHeaderRow(rows[start - 1]) ? start - 1 : -1;
    return { header, start };
  }

  function guessColumns(rows, headerIdx, start) {
    const ncol = rows.reduce((m, r) => Math.max(m, r.length), 0);
    const res = { name: -1, n: -1, e: -1, z: -1 };
    let hx = -1, hy = -1;
    if (headerIdx >= 0 && rows[headerIdx]) {
      rows[headerIdx].forEach((h, i) => {
        const k = norm(h);
        if (res.name < 0 && /^(ten|tendiem|name|point|pt|pointname|diem|sohieu|sohieudiem|id|ma|madiem|kyhieu|tenmoc|tencoc|moc|coc)$/.test(k)) res.name = i;
        else if (res.n < 0 && /^(n|northing|north|bac|nm|nx|xn|nbac|bacn)$/.test(k)) res.n = i;
        else if (res.e < 0 && /^(e|easting|east|dong|em|ey|ye|edong|donge)$/.test(k)) res.e = i;
        else if (hx < 0 && /^(x|toadox|xm|positionx|xcad)$/.test(k)) hx = i;
        else if (hy < 0 && /^(y|toadoy|ym|positiony|ycad)$/.test(k)) hy = i;
        else if (res.z < 0 && /^(z|h|cao|caodo|elev|elevation|height|hm|zm|cotcao|cos|caodoz|zh|hz)$/.test(k)) res.z = i;
      });
    }
    const body = rows.slice(start, start + 200);
    // Tiêu đề chỉ ghi X, Y: trắc địa (X là Bắc) và AutoCAD (Y là Bắc) ngược nhau. Dựa vào độ lớn số VN-2000 để đoán,
    // không đoán được thì theo AutoCAD.
    if (res.n < 0 && res.e < 0 && hx >= 0 && hy >= 0) {
      const mean = c => { let s = 0, k = 0; for (const r of body) { const v = parseNum(r[c]); if (!isNaN(v)) { s += Math.abs(v); k++; } } return k ? s / k : 0; };
      const mx = mean(hx), my = mean(hy);
      const big = v => v >= 1000000 && v < 3000000, mid = v => v >= 100000 && v < 1000000;
      if (big(mx) && mid(my)) { res.n = hx; res.e = hy; res.xyNote = 'Cột X đang được hiểu là N (Bắc) theo kiểu trắc địa VN-2000, vì số ở cột X cỡ hàng triệu.'; }
      else if (big(my) && mid(mx)) { res.n = hy; res.e = hx; res.xyNote = 'Cột Y đang được hiểu là N (Bắc) theo kiểu AutoCAD, vì số ở cột Y cỡ hàng triệu.'; }
      else { res.n = hy; res.e = hx; res.xyNote = 'File ghi tiêu đề X, Y: app đang hiểu theo kiểu AutoCAD (Y là Bắc, X là Đông). Nếu file theo kiểu trắc địa (X là Bắc) thì đổi lại cột N, E ở trên.'; }
      res.xyN = res.n; res.xyE = res.e;
    } else {
      if (res.n < 0 && hy >= 0 && hy !== res.e) res.n = hy;
      if (res.e < 0 && hx >= 0 && hx !== res.n) res.e = hx;
    }
    // Cột nào là số
    const stats = [];
    for (let i = 0; i < ncol; i++) {
      let cnt = 0, sum = 0, ints = 0, seq = 0, prev = null;
      for (const r of body) {
        const v = parseNum(r[i]);
        if (!isNaN(v)) {
          cnt++; sum += Math.abs(v);
          if (Number.isInteger(v)) ints++;
          if (prev !== null && v === prev + 1) seq++;
          prev = v;
        }
      }
      stats.push({ i, ratio: body.length ? cnt / body.length : 0, mean: cnt ? sum / cnt : 0, ints, seq, cnt });
    }
    const numeric = stats.filter(s => s.ratio > 0.8);
    // Cột STT chạy 1,2,3... không phải tọa độ
    const coordCand = numeric.filter(s => !(s.ints === s.cnt && s.seq >= s.cnt - 2 && s.cnt > 2) && s.i !== res.name);
    const free = coordCand.filter(s => s.i !== res.n && s.i !== res.e && s.i !== res.z);
    if (res.n < 0 || res.e < 0) {
      // Ở VN-2000: N (X) cỡ 1.000.000 - 2.600.000, E (Y) cỡ 100.000 - 900.000
      const big = free.filter(s => s.mean >= 1000000 && s.mean < 3000000);
      const mid = free.filter(s => s.mean >= 100000 && s.mean < 1000000);
      if (res.n < 0 && res.e < 0 && big.length === 1 && mid.length >= 1) {
        res.n = big[0].i; res.e = mid[0].i;
      } else {
        const rest = free.filter(s => s.i !== res.n && s.i !== res.e);
        if (res.n < 0 && rest.length) res.n = rest.shift().i;
        if (res.e < 0 && rest.length) res.e = rest.shift().i;
      }
    }
    if (res.z < 0) {
      const rest = coordCand.filter(s => s.i !== res.n && s.i !== res.e && s.i !== res.name);
      const after = rest.filter(s => s.i > Math.max(res.n, res.e));
      const pick = after.length ? after[0] : null;
      if (pick) res.z = pick.i;
    }
    if (res.name < 0) {
      // Ưu tiên cột chữ, sau đó cột số nằm trước cột tọa độ
      const used = i => i === res.n || i === res.e || i === res.z;
      let pick = stats.find(s => !used(s.i) && s.ratio < 0.5 && body.some(r => String(r[s.i] || '').trim() !== ''));
      if (!pick) pick = stats.find(s => !used(s.i) && s.i < Math.min(res.n < 0 ? 99 : res.n, res.e < 0 ? 99 : res.e));
      if (pick) res.name = pick.i;
    }
    return res;
  }

  function buildPoints(rows, map, start) {
    const pts = [], bad = [];
    let auto = 1;
    for (let r = start; r < rows.length; r++) {
      const row = rows[r];
      const N = parseNum(row[map.n]), E = parseNum(row[map.e]);
      const Z = map.z >= 0 ? parseNum(row[map.z]) : NaN;
      if (isNaN(N) || isNaN(E)) { bad.push(r + 1); continue; }
      let name = map.name >= 0 ? String(row[map.name] == null ? '' : row[map.name]).trim() : '';
      if (!name) name = 'P' + auto;
      auto++;
      pts.push({ name, N, E, Z: isNaN(Z) ? null : Z, r });
    }
    return { points: pts, bad };
  }

  // ---------- Giải nén ZIP (cho XLSX) ----------
  async function inflateRaw(u8) {
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([u8]).stream().pipeThrough(ds);
    const ab = await new Response(stream).arrayBuffer();
    return new Uint8Array(ab);
  }

  async function unzip(buf) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Không phải file nén ZIP/XLSX');
    const n = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const files = {};
    const td = new TextDecoder();
    for (let k = 0; k < n; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      const lho = dv.getUint32(p + 42, true);
      const name = td.decode(u8.subarray(p + 46, p + 46 + nlen));
      files[name] = { method, csize, lho };
      p += 46 + nlen + xlen + clen;
    }
    return {
      names: Object.keys(files),
      async read(name) {
        const f = files[name];
        if (!f) return null;
        const l = f.lho;
        const off = l + 30 + dv.getUint16(l + 26, true) + dv.getUint16(l + 28, true);
        const data = u8.subarray(off, off + f.csize);
        if (f.method === 0) return data;
        if (f.method === 8) return inflateRaw(data);
        throw new Error('Kiểu nén không hỗ trợ');
      },
      async text(name) { const d = await this.read(name); return d ? td.decode(d) : null; }
    };
  }

  function xmlDecode(s) {
    return s.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (m, g) => {
      const k = g.toLowerCase();
      if (k === 'lt') return '<'; if (k === 'gt') return '>'; if (k === 'amp') return '&';
      if (k === 'quot') return '"'; if (k === 'apos') return "'";
      if (k[1] === 'x') return String.fromCodePoint(parseInt(k.slice(2), 16));
      return String.fromCodePoint(parseInt(k.slice(1), 10));
    });
  }
  function attr(tag, name) {
    const m = new RegExp('\\s' + name + '="([^"]*)"').exec(tag);
    return m ? xmlDecode(m[1]) : null;
  }
  function colIndex(ref) {
    const m = /^([A-Z]+)/.exec(ref || '');
    if (!m) return -1;
    let c = 0;
    for (const ch of m[1]) c = c * 26 + (ch.charCodeAt(0) - 64);
    return c - 1;
  }

  async function readXlsx(buf) {
    const z = await unzip(buf);
    const wb = await z.text('xl/workbook.xml');
    if (!wb) throw new Error('File Excel không đúng dạng .xlsx');
    const relsTxt = (await z.text('xl/_rels/workbook.xml.rels')) || '';
    const rels = {};
    relsTxt.replace(/<Relationship\b[^>]*>/g, t => { rels[attr(t, 'Id')] = attr(t, 'Target'); return t; });
    const sheets = [];
    wb.replace(/<sheet\b[^>]*>/g, t => {
      const rid = attr(t, 'r:id');
      let target = rels[rid] || '';
      target = target.replace(/^\/?xl\//, '').replace(/^\//, '');
      sheets.push({ name: attr(t, 'name'), path: 'xl/' + target });
      return t;
    });
    const ssTxt = (await z.text('xl/sharedStrings.xml')) || '';
    const shared = [];
    ssTxt.replace(/<si\b[^>]*>([\s\S]*?)<\/si>/g, (m, inner) => {
      let s = '';
      inner.replace(/<t\b[^>]*>([\s\S]*?)<\/t>/g, (mm, t) => { s += t; return mm; });
      // bỏ phần phiên âm
      shared.push(xmlDecode(s));
      return m;
    });
    const out = [];
    for (const sh of sheets) {
      const x = await z.text(sh.path);
      if (x == null) continue;
      const rows = [];
      x.replace(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g, (m, inner) => {
        const rAttr = attr(m.slice(0, m.indexOf('>') + 1), 'r');
        const rowIdx = rAttr ? parseInt(rAttr, 10) - 1 : rows.length;
        const row = [];
        if (inner) {
          let ci = 0;
          inner.replace(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, (cm, attrs, body) => {
            const ref = attr(' ' + attrs, 'r');
            const idx = ref ? colIndex(ref) : ci;
            ci = idx + 1;
            const t = attr(' ' + attrs, 't');
            let v = '';
            if (body) {
              if (t === 'inlineStr') {
                body.replace(/<t\b[^>]*>([\s\S]*?)<\/t>/g, (mm, tt) => { v += xmlDecode(tt); return mm; });
              } else {
                const vm = /<v>([\s\S]*?)<\/v>/.exec(body);
                if (vm) v = xmlDecode(vm[1]);
                if (t === 's') v = shared[parseInt(v, 10)] || '';
              }
            }
            row[idx] = v;
            return cm;
          });
        }
        for (let i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = '';
        rows[rowIdx] = row;
        return m;
      });
      const clean = [];
      for (const r of rows) if (r && r.some(v => String(v).trim() !== '')) clean.push(r.map(v => String(v)));
      out.push({ name: sh.name, rows: clean });
    }
    return out;
  }

  // ---------- DXF ----------
  const ACI = (function () {
    const base = { 1: '#ff0000', 2: '#ffff00', 3: '#00ff00', 4: '#00ffff', 5: '#0000ff', 6: '#ff00ff', 7: '#ffffff', 8: '#808080', 9: '#c0c0c0' };
    const t = [];
    for (let i = 0; i < 256; i++) {
      if (base[i]) { t[i] = base[i]; continue; }
      if (i >= 250) { const g = Math.round(51 + (i - 250) * 40.8); t[i] = 'rgb(' + g + ',' + g + ',' + g + ')'; continue; }
      if (i < 10) { t[i] = '#ffffff'; continue; }
      const hue = ((Math.floor(i / 10) - 1) * 15) % 360;
      const sub = i % 10;
      const val = [1, 1, 0.8, 0.8, 0.65, 0.65, 0.5, 0.5, 0.3, 0.3][sub];
      const sat = sub % 2 === 0 ? 1 : 0.5;
      t[i] = hsv(hue, sat, val);
    }
    function hsv(h, s, v) {
      const c = v * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = v - c;
      let r, g, b;
      if (h < 60) [r, g, b] = [c, x, 0]; else if (h < 120) [r, g, b] = [x, c, 0]; else if (h < 180) [r, g, b] = [0, c, x];
      else if (h < 240) [r, g, b] = [0, x, c]; else if (h < 300) [r, g, b] = [x, 0, c]; else [r, g, b] = [c, 0, x];
      return 'rgb(' + Math.round((r + m) * 255) + ',' + Math.round((g + m) * 255) + ',' + Math.round((b + m) * 255) + ')';
    }
    return t;
  })();

  function cleanDxfText(s, mtext) {
    let t = s.replace(/\\U\+([0-9a-fA-F]{4})/g, (m, h) => String.fromCharCode(parseInt(h, 16)));
    t = t.replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±').replace(/%%%/g, '%').replace(/%%[uUoOkK]/g, '');
    if (mtext) {
      t = t.replace(/\\[Pp]/g, '\n').replace(/\\~/g, ' ')
        .replace(/\\S([^;]*?)[\^#\/]([^;]*?);/g, '$1/$2')
        .replace(/\\[A-Za-z][^;\\{}]*;/g, '')
        .replace(/\\[LlOoKk]/g, '')
        .replace(/\\\\/g, '\\').replace(/[{}]/g, '');
    }
    return t;
  }

  function parseDxf(text) {
    const lines = text.split(/\r\n|\r|\n/);
    const pairs = [];
    for (let i = 0; i + 1 < lines.length; i += 2) {
      const code = parseInt(lines[i].trim(), 10);
      if (isNaN(code)) { i--; continue; }
      pairs.push([code, lines[i + 1]]);
    }
    let pi = 0;
    const layers = {};
    const blocks = {};
    let entities = [];

    function readEntity() {
      // pairs[pi] là (0, TYPE)
      const type = pairs[pi][1].trim();
      const g = [];
      pi++;
      while (pi < pairs.length && pairs[pi][0] !== 0) { g.push(pairs[pi]); pi++; }
      return { type, g };
    }

    // Duyệt các section
    while (pi < pairs.length) {
      const [c, v] = pairs[pi];
      if (c === 0 && v.trim() === 'SECTION') {
        pi++;
        const name = pairs[pi] ? pairs[pi][1].trim() : '';
        pi++;
        if (name === 'TABLES') {
          while (pi < pairs.length && !(pairs[pi][0] === 0 && pairs[pi][1].trim() === 'ENDSEC')) {
            if (pairs[pi][0] === 0 && pairs[pi][1].trim() === 'LAYER') {
              const e = readEntity();
              let nm = '', color = 7, flags = 0;
              for (const [gc, gv] of e.g) {
                if (gc === 2) nm = gv.trim(); else if (gc === 62) color = parseInt(gv, 10); else if (gc === 70) flags = parseInt(gv, 10);
              }
              if (nm) layers[nm] = { color: Math.abs(color) || 7, off: color < 0 || (flags & 1) === 1 };
            } else pi++;
          }
        } else if (name === 'BLOCKS') {
          let cur = null;
          while (pi < pairs.length && !(pairs[pi][0] === 0 && pairs[pi][1].trim() === 'ENDSEC')) {
            if (pairs[pi][0] !== 0) { pi++; continue; }
            const e = readEntity();
            if (e.type === 'BLOCK') {
              let nm = '', bx = 0, by = 0;
              for (const [gc, gv] of e.g) { if (gc === 2) nm = gv.trim(); else if (gc === 10) bx = +gv; else if (gc === 20) by = +gv; }
              cur = { name: nm, bx, by, ents: [] };
            } else if (e.type === 'ENDBLK') {
              if (cur) blocks[cur.name] = cur;
              cur = null;
            } else if (cur) cur.ents.push(e);
          }
        } else if (name === 'ENTITIES') {
          while (pi < pairs.length && !(pairs[pi][0] === 0 && pairs[pi][1].trim() === 'ENDSEC')) {
            if (pairs[pi][0] !== 0) { pi++; continue; }
            entities.push(readEntity());
          }
        } else {
          while (pi < pairs.length && !(pairs[pi][0] === 0 && pairs[pi][1].trim() === 'ENDSEC')) pi++;
        }
      } else pi++;
    }

    // Ghép POLYLINE + VERTEX, INSERT + ATTRIB
    function group(list) {
      const out = [];
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        if (e.type === 'POLYLINE') {
          e.verts = [];
          while (i + 1 < list.length && list[i + 1].type === 'VERTEX') { e.verts.push(list[++i]); }
          if (i + 1 < list.length && list[i + 1].type === 'SEQEND') i++;
          out.push(e);
        } else if (e.type === 'INSERT') {
          e.attribs = [];
          while (i + 1 < list.length && list[i + 1].type === 'ATTRIB') e.attribs.push(list[++i]);
          if (i + 1 < list.length && list[i + 1].type === 'SEQEND') i++;
          out.push(e);
        } else if (e.type === 'VERTEX' || e.type === 'SEQEND' || e.type === 'ATTRIB') {
          // lẻ loi, bỏ
        } else out.push(e);
      }
      return out;
    }
    entities = group(entities);
    for (const k in blocks) blocks[k].ents = group(blocks[k].ents);

    const out = { polys: [], texts: [], dots: [] };
    const st = { count: 0, skipped: {} };
    const MAXV = 2000000;
    let nverts = 0;

    function gv(e, code, def) {
      for (const [c, v] of e.g) if (c === code) return v;
      return def;
    }
    function gn(e, code, def) { const v = gv(e, code, null); if (v == null) return def; const n = parseFloat(v); return isNaN(n) ? def : n; }

    // Ma trận affine [a,b,c,d,e,f]: x' = a x + c y + e; y' = b x + d y + f
    function mul(m, n) {
      return [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
        m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
    }
    function ap(m, x, y) { return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; }
    function ocs(e) { return gn(e, 230, 1) < 0 ? [-1, 0, 0, 1, 0, 0] : [1, 0, 0, 1, 0, 0]; }
    function scaleOf(m) { return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])); }

    function colorOf(e, inh) {
      let c = parseInt(gv(e, 62, '256'), 10);
      const ly = (gv(e, 8, '0') || '0').trim();
      if (c === 0) return inh; // BYBLOCK
      if (c === 256 || isNaN(c)) {
        if (ly === '0' && inh != null) return inh;
        c = layers[ly] ? layers[ly].color : 7;
      }
      return Math.abs(c) % 256;
    }
    function hidden(e) {
      if (gv(e, 67, '0').trim() === '1') return true;
      const ly = (gv(e, 8, '0') || '0').trim();
      if (layers[ly] && layers[ly].off) return true;
      const c = parseInt(gv(e, 62, '256'), 10);
      return c < 0;
    }

    // info (để bắt điểm như AutoCAD): k 'c' tròn, 'a' cung, 'cv' nét cong khác; cc tâm, r bán kính,
    // v các đỉnh gốc của đa tuyến có cung, arcs các cung [tâm x, tâm y, r]
    let inDim = 0;   // đang vẽ nét thuộc Dim (đường kích thước, đường gióng, mũi tên, chữ số): không cho bắt điểm
    function pushPoly(pts, closed, col, m, info) {
      if (pts.length < 4) return;
      const o = [];
      for (let i = 0; i < pts.length; i += 2) {
        const p = ap(m, pts[i], pts[i + 1]);
        o.push(p[0], p[1]);
      }
      if (closed) o.push(o[0], o[1]);
      nverts += o.length / 2;
      const pl = { c: col, p: o };
      if (inDim) pl.dm = 1;
      if (info) {
        const r3 = v => Math.round(v * 1e4) / 1e4;
        const tc = (cx, cy, r) => { const c0 = ap(m, cx, cy), c1 = ap(m, cx + r, cy); return [r3(c0[0]), r3(c0[1]), r3(Math.hypot(c1[0] - c0[0], c1[1] - c0[1]))]; };
        if (info.k) pl.k = info.k;
        if (info.c) { const t = tc(info.c[0], info.c[1], info.c[2]); pl.cc = [t[0], t[1]]; pl.r = t[2]; }
        if (info.v) { const v = []; for (const q of info.v) { const t = ap(m, q[0], q[1]); v.push(r3(t[0]), r3(t[1])); } if (closed || info.closed) v.push(v[0], v[1]); pl.v = v; }
        if (info.arcs && info.arcs.length) pl.arcs = info.arcs.slice(0, 200).map(a => tc(a[0], a[1], a[2]));
      }
      out.polys.push(pl);
      st.count++;
    }

    function arcPts(cx, cy, r, a0, a1) {
      // a0 -> a1 ngược chiều kim đồng hồ (radian)
      let sweep = a1 - a0;
      while (sweep <= 0) sweep += Math.PI * 2;
      const n = Math.max(4, Math.min(128, Math.ceil(sweep / (Math.PI / 36))));
      const o = [];
      for (let i = 0; i <= n; i++) {
        const a = a0 + sweep * i / n;
        o.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
      }
      return o;
    }

    function bulgePts(verts, closed, arcsOut) {
      // verts: [[x,y,bulge],...]
      const o = [];
      const n = verts.length;
      const segs = closed ? n : n - 1;
      if (!n) return o;
      o.push(verts[0][0], verts[0][1]);
      for (let i = 0; i < segs; i++) {
        const a = verts[i], b = verts[(i + 1) % n];
        const bu = a[2] || 0;
        if (Math.abs(bu) > 1e-9) {
          const th = 4 * Math.atan(bu);
          const dx = b[0] - a[0], dy = b[1] - a[1];
          const chord = Math.hypot(dx, dy);
          if (chord > 0) {
            const r = chord / (2 * Math.sin(Math.abs(th) / 2));
            const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
            const h = r * Math.cos(th / 2);
            const sgn = bu > 0 ? 1 : -1;
            const cx = mx - sgn * h * dy / chord, cy = my + sgn * h * dx / chord;
            const a0 = Math.atan2(a[1] - cy, a[0] - cx);
            if (arcsOut) arcsOut.push([cx, cy, Math.abs(r)]);
            const nseg = Math.max(2, Math.min(64, Math.ceil(Math.abs(th) / (Math.PI / 36))));
            for (let k = 1; k <= nseg; k++) {
              const ang = a0 + th * k / nseg;
              o.push(cx + Math.abs(r) * Math.cos(ang), cy + Math.abs(r) * Math.sin(ang));
            }
            continue;
          }
        }
        o.push(b[0], b[1]);
      }
      return o;
    }

    function splinePts(e) {
      const deg = gn(e, 71, 3);
      const knots = [], ctrl = [], fit = [], w = [];
      let cx = null;
      for (const [c, v] of e.g) {
        if (c === 40) knots.push(+v);
        else if (c === 10) cx = +v;
        else if (c === 20) ctrl.push([cx, +v]);
        else if (c === 41) w.push(+v);
        else if (c === 11) cx = +v;
        else if (c === 21) fit.push([cx, +v]);
      }
      if (ctrl.length >= deg + 1 && knots.length === ctrl.length + deg + 1) {
        const o = [];
        const t0 = knots[deg], t1 = knots[ctrl.length];
        const N = Math.min(400, ctrl.length * 10);
        for (let s = 0; s <= N; s++) {
          let t = t0 + (t1 - t0) * s / N;
          if (s === N) t = t1 - 1e-9 * (t1 - t0);
          let k = deg;
          while (k < ctrl.length - 1 && t >= knots[k + 1]) k++;
          const d = [];
          for (let j = 0; j <= deg; j++) {
            const P = ctrl[k - deg + j], ww = w.length === ctrl.length ? w[k - deg + j] : 1;
            d.push([P[0] * ww, P[1] * ww, ww]);
          }
          for (let r = 1; r <= deg; r++) {
            for (let j = deg; j >= r; j--) {
              const i = k - deg + j;
              const den = knots[i + deg - r + 1] - knots[i];
              const al = den === 0 ? 0 : (t - knots[i]) / den;
              d[j] = [(1 - al) * d[j - 1][0] + al * d[j][0], (1 - al) * d[j - 1][1] + al * d[j][1], (1 - al) * d[j - 1][2] + al * d[j][2]];
            }
          }
          o.push(d[deg][0] / d[deg][2], d[deg][1] / d[deg][2]);
        }
        return o;
      }
      const src = fit.length >= 2 ? fit : ctrl;
      const o = [];
      for (const p of src) o.push(p[0], p[1]);
      return o;
    }

    function textAdd(s, x, y, h, rot, m, col, align) {
      if (!s || !s.trim()) return;
      const p = ap(m, x, y);
      const dx = m[0] * Math.cos(rot) + m[2] * Math.sin(rot), dy = m[1] * Math.cos(rot) + m[3] * Math.sin(rot);
      out.texts.push(inDim ? { s, x: p[0], y: p[1], h: h * scaleOf(m), r: Math.atan2(dy, dx), c: col, a: align || 0, dm: 1 } : { s, x: p[0], y: p[1], h: h * scaleOf(m), r: Math.atan2(dy, dx), c: col, a: align || 0 });
    }

    // lớp dành cho kích thước (Dim đã phá khối thường nằm trên các lớp này)
    const dimLayer = e => { const l = String(gv(e, 8, '') || '').trim().toLowerCase(); return /(^|[^a-z])dim|dimension|kich ?thuoc|kích ?thước|^kt([^a-z]|$)|^defpoints$/.test(l); };
    function draw(list, m, inhColor, depth) {
      for (const e of list) {
        if (nverts > MAXV) return;
        if (hidden(e)) continue;
        if (dimLayer(e)) { inDim++; try { draw1(e, m, inhColor, depth); } finally { inDim--; } continue; }
        draw1(e, m, inhColor, depth);
      }
    }
    function draw1(e, m, inhColor, depth) {
      {
        const col = colorOf(e, inhColor);
        const om = mul(m, ocs(e));
        switch (e.type) {
          case 'LINE': {
            pushPoly([gn(e, 10, 0), gn(e, 20, 0), gn(e, 11, 0), gn(e, 21, 0)], false, col, m);
            break;
          }
          case 'LWPOLYLINE': {
            const verts = [];
            let x = null;
            for (const [c, v] of e.g) {
              if (c === 10) x = +v;
              else if (c === 20) verts.push([x, +v, 0]);
              else if (c === 42 && verts.length) verts[verts.length - 1][2] = +v;
            }
            const closed = (gn(e, 70, 0) & 1) === 1;
            const arcs = [];
            const pts = bulgePts(verts, closed, arcs);
            pushPoly(pts, false, col, om, arcs.length ? { k: 'cv', v: verts, arcs, closed } : null);
            break;
          }
          case 'POLYLINE': {
            const flags = gn(e, 70, 0);
            if (flags & (16 | 64)) { st.skipped['Lưới 3D'] = (st.skipped['Lưới 3D'] || 0) + 1; break; }
            const verts = (e.verts || []).filter(v => !(gn(v, 70, 0) & 16)).map(v => [gn(v, 10, 0), gn(v, 20, 0), gn(v, 42, 0)]);
            const closed = (flags & 1) === 1;
            const arcs = [];
            const pts = bulgePts(verts, closed, arcs);
            pushPoly(pts, false, col, (flags & 8) ? m : om, arcs.length ? { k: 'cv', v: verts, arcs, closed } : null);
            break;
          }
          case 'CIRCLE': {
            pushPoly(arcPts(gn(e, 10, 0), gn(e, 20, 0), gn(e, 40, 0), 0, Math.PI * 2), false, col, om, { k: 'c', c: [gn(e, 10, 0), gn(e, 20, 0), gn(e, 40, 0)] });
            break;
          }
          case 'ARC': {
            const a0 = gn(e, 50, 0) * Math.PI / 180, a1 = gn(e, 51, 360) * Math.PI / 180;
            pushPoly(arcPts(gn(e, 10, 0), gn(e, 20, 0), gn(e, 40, 0), a0, a1), false, col, om, { k: 'a', c: [gn(e, 10, 0), gn(e, 20, 0), gn(e, 40, 0)] });
            break;
          }
          case 'ELLIPSE': {
            const cx = gn(e, 10, 0), cy = gn(e, 20, 0), mx = gn(e, 11, 1), my = gn(e, 21, 0), ra = gn(e, 40, 1);
            let t0 = gn(e, 41, 0), t1 = gn(e, 42, Math.PI * 2);
            if (gn(e, 230, 1) < 0) { /* hiếm gặp; vẽ như thường */ }
            if (!isFinite(t0)) t0 = 0; if (!isFinite(t1)) t1 = Math.PI * 2;
            let sw = t1 - t0;
            if (sw > Math.PI * 2 + 1e-9) sw = sw % (Math.PI * 2) || Math.PI * 2;   // tham số lỗi (vd. file đổi từ DWG): không quá một vòng
            while (sw <= 0) sw += Math.PI * 2;
            const n = Math.max(8, Math.min(144, Math.ceil(sw / (Math.PI / 36))));
            const o = [];
            for (let i = 0; i <= n; i++) {
              const t = t0 + sw * i / n;
              o.push(cx + mx * Math.cos(t) - my * ra * Math.sin(t), cy + my * Math.cos(t) + mx * ra * Math.sin(t));
            }
            pushPoly(o, false, col, m, { k: 'cv', c: [cx, cy, 0] });
            break;
          }
          case 'SPLINE': {
            pushPoly(splinePts(e), (gn(e, 70, 0) & 1) === 1, col, m, { k: 'cv' });
            break;
          }
          case 'POINT': {
            const p = ap(m, gn(e, 10, 0), gn(e, 20, 0));
            out.dots.push(inDim ? { x: p[0], y: p[1], c: col, dm: 1 } : { x: p[0], y: p[1], c: col });
            break;
          }
          case 'SOLID': case 'TRACE': case '3DFACE': {
            const q = [gn(e, 10, 0), gn(e, 20, 0), gn(e, 11, 0), gn(e, 21, 0), gn(e, 13, gn(e, 12, 0)), gn(e, 23, gn(e, 22, 0)), gn(e, 12, 0), gn(e, 22, 0)];
            pushPoly(q, true, col, e.type === '3DFACE' ? m : om);
            break;
          }
          case 'TEXT': case 'ATTRIB': {
            if (e.type === 'ATTRIB' && (gn(e, 70, 0) & 1)) break; // thuộc tính ẩn
            const h72 = gn(e, 72, 0), v73 = gn(e, e.type === 'ATTRIB' ? 74 : 73, 0);
            const useAlign = h72 !== 0 || v73 !== 0;
            const x = useAlign && gv(e, 11, null) != null ? gn(e, 11, 0) : gn(e, 10, 0);
            const y = useAlign && gv(e, 21, null) != null ? gn(e, 21, 0) : gn(e, 20, 0);
            const ha = h72 === 1 || h72 === 4 ? 1 : h72 === 2 ? 2 : 0;
            const va = v73 === 3 ? 2 : v73 === 2 ? 1 : 0; // 0 đáy, 1 giữa, 2 đỉnh
            const om2 = mul(m, ocs(e));
            textAdd(cleanDxfText(gv(e, 1, ''), false), x, y, gn(e, 40, 1), gn(e, 50, 0) * Math.PI / 180, om2, col, ha + va * 3);
            break;
          }
          case 'MTEXT': {
            let s = '';
            for (const [c, v] of e.g) if (c === 3) s += v;
            s += gv(e, 1, '');
            let rot = gn(e, 50, 0) * Math.PI / 180;
            if (gv(e, 11, null) != null) rot = Math.atan2(gn(e, 21, 0), gn(e, 11, 1));
            const att = gn(e, 71, 1);
            const ha = (att - 1) % 3, va = 2 - Math.floor((att - 1) / 3); // 1 trên-trái ... 9 dưới-phải
            textAdd(cleanDxfText(s, true), gn(e, 10, 0), gn(e, 20, 0), gn(e, 40, 1), rot, m, col, ha + va * 3 + 100);
            break;
          }
          case 'INSERT': case 'DIMENSION': {
            const bn = (gv(e, 2, '') || '').trim();
            const b = blocks[bn];
            if (e.type === 'DIMENSION') {
              if (b && depth < 8) { inDim++; try { draw(b.ents, m, col, depth + 1); } finally { inDim--; } }
              break;
            }
            if (b && depth < 8) {
              const sx = gn(e, 41, 1), sy = gn(e, 42, 1);
              const ang = gn(e, 50, 0) * Math.PI / 180;
              const cols = Math.max(1, gn(e, 70, 1)), rowsN = Math.max(1, gn(e, 71, 1));
              const cs = gn(e, 44, 0), rs = gn(e, 45, 0);
              for (let ri = 0; ri < rowsN && ri < 100; ri++) {
                for (let ci = 0; ci < cols && ci < 100; ci++) {
                  const ca = Math.cos(ang), sa = Math.sin(ang);
                  const ox = ci * cs, oy = ri * rs;
                  const ix = gn(e, 10, 0) + ox * ca - oy * sa, iy = gn(e, 20, 0) + ox * sa + oy * ca;
                  // T = OCS * Trans(ins) * Rot * Scale * Trans(-base)
                  let t = [1, 0, 0, 1, -b.bx, -b.by];
                  t = mul([sx, 0, 0, sy, 0, 0], t);
                  t = mul([ca, sa, -sa, ca, 0, 0], t);
                  t = mul([1, 0, 0, 1, ix, iy], t);
                  t = mul(ocs(e), t);
                  draw(b.ents, mul(m, t), col, depth + 1);
                }
              }
            }
            if (e.attribs) draw(e.attribs, m, col, depth);
            break;
          }
          case 'HATCH': case 'VIEWPORT': case 'IMAGE': case 'WIPEOUT': case 'MLINE': case 'REGION': case '3DSOLID':
          case 'ATTDEF': case 'XLINE': case 'RAY': case 'LEADER': case 'MULTILEADER': case 'OLE2FRAME': case 'ACAD_TABLE':
          default:
            if (e.type !== 'ATTDEF') st.skipped[e.type] = (st.skipped[e.type] || 0) + 1;
        }
      }
    }
    draw(entities, [1, 0, 0, 1, 0, 0], null, 0);

    // Khung bao, bỏ các điểm quá xa (thường do vật thể rác)
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (const p of out.polys) {
      let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
      for (let i = 0; i < p.p.length; i += 2) {
        const x = p.p[i], y = p.p[i + 1];
        if (x < a) a = x; if (x > c) c = x; if (y < b) b = y; if (y > d) d = y;
      }
      p.b = [a, b, c, d];
      if (isFinite(a)) { if (a < minx) minx = a; if (b < miny) miny = b; if (c > maxx) maxx = c; if (d > maxy) maxy = d; }
    }
    for (const t of out.texts) { if (t.x < minx) minx = t.x; if (t.x > maxx) maxx = t.x; if (t.y < miny) miny = t.y; if (t.y > maxy) maxy = t.y; }
    out.bbox = isFinite(minx) ? [minx, miny, maxx, maxy] : null;
    out.stats = { polys: out.polys.length, texts: out.texts.length, verts: nverts, skipped: st.skipped, truncated: nverts > MAXV, layers: Object.keys(layers).length };
    return out;
  }

  function isBinaryDxf(u8) {
    const head = new TextDecoder('latin1').decode(u8.subarray(0, 22));
    return head.indexOf('AutoCAD Binary DXF') === 0;
  }
  function isDwg(u8) {
    const head = new TextDecoder('latin1').decode(u8.subarray(0, 6));
    return /^AC10\d\d/.test(head);
  }
  function dxfCodepage(u8) {
    const head = new TextDecoder('latin1').decode(u8.subarray(0, Math.min(u8.length, 20000)));
    const m = /\$DWGCODEPAGE\s*\r?\n\s*3\s*\r?\n\s*ANSI_(\d+)/.exec(head);
    return m ? 'windows-' + m[1] : null;
  }

  const api = { decodeText, parseNum, splitLine, detectSeparator, tableFromText, guessColumns, detectLayout, isHeaderRow, buildPoints, unzip, readXlsx, parseDxf, cleanDxfText, isBinaryDxf, isDwg, dxfCodepage, ACI };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PD = api;
})(typeof self !== 'undefined' ? self : this);
