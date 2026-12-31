/* App Phun điểm - giao diện và vẽ bản đồ */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const VERSION = '1.53';

  // ---------- Lưu trữ (trong máy, qua cầu nối Android; trên trình duyệt thì localStorage) ----------
  const hasBridge = typeof window.Android !== 'undefined' && window.Android && typeof window.Android.save === 'function';
  const Store = {
    get(k) {
      try { const v = hasBridge ? Android.load(k) : localStorage.getItem('pd_' + k); return v == null || v === '' ? null : v; } catch (e) { return null; }
    },
    set(k, v) {
      try { if (hasBridge) return !!Android.save(k, v); localStorage.setItem('pd_' + k, v); return true; } catch (e) { return false; }
    },
    del(k) { try { if (hasBridge) Android.remove(k); else localStorage.removeItem('pd_' + k); } catch (e) { } },
    json(k, def) { const v = this.get(k); if (!v) return def; try { return JSON.parse(v); } catch (e) { return def; } }
  };

  const DEF_SET = { theme: 'dark', ptSize: 2, lblSize: 2, lblN: true, lblE: true, lblZ: false, axes: true, cadColor: true, dxfText: true, rotate: false, dec: 3, sideHid: false, infoBig: false };
  let S = Object.assign({}, DEF_SET, Store.json('settings', {}));
  let projects = Store.json('projects', []);
  let cur = null;       // công trình đang mở {meta, points, view}
  let dxf = null;       // bản vẽ nền của công trình đang mở
  let sel = -1, prevSel = -1;
  let mark = null;      // điểm chạm giữ để xem tọa độ

  function saveSettings() { Store.set('settings', JSON.stringify(S)); }
  // nút Xem hướng dẫn / Ẩn hướng dẫn cho các đoạn chữ hướng dẫn dài (mặc định ẩn, nhớ lựa chọn)
  function hintBtn() { return '<button class="hintBtn" type="button"><span class="hOff">ⓘ Xem hướng dẫn</span><span class="hOn">˅ Ẩn hướng dẫn</span></button>'; }
  function applyHints() { document.body.classList.toggle('hintsOn', !!S.hints); }
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('.hintBtn'); if (!b) return;
    e.preventDefault(); e.stopPropagation(); S.hints = !S.hints; saveSettings(); applyHints();
  }, true);
  applyHints();
  function saveProjects() { Store.set('projects', JSON.stringify(projects)); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function fmt(v, d) {
    if (v == null || isNaN(v)) return '—';
    const k = d == null ? S.dec : d;
    const t = Number(v).toFixed(k);
    return /^-0\.?0*$/.test(t) ? t.slice(1) : t;
  }

  function applyTheme() {
    document.body.classList.toggle('light', S.theme === 'light');
    try { if (hasBridge && Android.setBars) Android.setBars(S.theme === 'light' ? '#f3f4f6' : '#1a1f26', S.theme === 'light'); } catch (e) { }
    requestDraw();
  }

  // ---------- Thông báo, hộp thoại ----------
  let toastT = 0;
  function toast(msg, ms) {
    const t = $('toast'); t.textContent = msg; t.style.display = 'block';
    // thanh Hoàn tác đang hiện ở phía trên: đặt thông báo ngay dưới nó cho khỏi chồng
    const sn = $('snack'); t.style.top = sn && sn.classList.contains('on') ? Math.round(sn.getBoundingClientRect().bottom + 8) + 'px' : '';
    clearTimeout(toastT); toastT = setTimeout(() => { t.style.display = 'none'; }, ms || 2600);
  }
  let dlgResolve = null;
  function dialog(title, msg, buttons, input) {
    return new Promise(res => {
      dlgResolve = res;
      $('dlgTitle').textContent = title || '';
      $('dlgMsg').textContent = msg || '';
      $('dlgMsg').style.display = msg ? 'block' : 'none';
      const inp = $('dlgIn');
      inp.style.display = input != null ? 'block' : 'none';
      inp.value = input || '';
      const box = $('dlgBtns'); box.innerHTML = '';
      buttons.forEach((b, i) => {
        const el = document.createElement('button');
        el.className = 'btn' + (b.cls ? ' ' + b.cls : '');
        el.textContent = b.t;
        el.onclick = () => closeDlg(b.v !== undefined ? b.v : i);
        box.appendChild(el);
      });
      $('dlg').classList.add('on');
      if (input != null) setTimeout(() => { inp.focus(); inp.select(); }, 50);
    });
  }
  function closeDlg(v) {
    $('dlg').classList.remove('on');
    const r = dlgResolve; dlgResolve = null;
    if (r) r(v === '__input' ? $('dlgIn').value : v);
  }
  $('dlgIn').addEventListener('keydown', e => { if (e.key === 'Enter') closeDlg('__input'); });
  function confirmDlg(title, msg, okText, danger) {
    return dialog(title, msg, [{ t: 'Hủy', v: false }, { t: okText || 'Đồng ý', v: true, cls: danger ? 'danger' : 'pri' }]);
  }
  function promptDlg(title, value, numeric, msg, okText) {
    $('dlgIn').setAttribute('inputmode', numeric ? 'decimal' : 'text');
    return dialog(title, msg || '', [{ t: 'Hủy', v: null }, { t: okText || 'Lưu', v: '__input', cls: 'pri' }], value || '');
  }
  function busy(on, txt) { $('busyTxt').textContent = txt || 'Đang xử lý...'; $('busy').classList.toggle('on', !!on); }

  // ---------- Màn hình ----------
  function show(id) {
    document.querySelectorAll('.screen').forEach(s => s.classList.toggle('on', s.id === id));
    if (id === 'map') { resize(); }
  }
  function openSheet(id) { $(id).classList.add('on'); }
  function closeSheet(id) { $(id).classList.remove('on'); if (id === 'wifi' && window.__wifiStop) __wifiStop(); }
  document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => closeSheet(b.dataset.close)));

  // Nút Back của Android
  window.appBack = function () {
    if ($('dlg').classList.contains('on')) { closeDlg(null); return true; }
    const sheets = Array.from(document.querySelectorAll('.sheet.on'));
    if (sheets.length) { const id = sheets[sheets.length - 1].id; closeSheet(id); if (id === 'files') { fileLocked = true; updateFileBar(); } return true; }
    if ($('map').classList.contains('on')) {
      if (window.CAD && CAD.active) { CAD.back(); return true; }
      if (FD.on) { stopFind(); return true; }
      if (joinMode) { joinMode = false; joinPts = []; updateModeBar(); requestDraw(); return true; }
      if (slide) { stopSlide(); return true; }
      if (slidePickOn) { slidePickOn = false; updateModeBar(); return true; }
      if (osel) { objSelClear(); return true; }
      if (cslide) { stopCSlide(); return true; }
      if (sel >= 0) { select(-1); return true; }
      if (mark) { mark = null; requestDraw(); return true; }
      leaveMap(); return true;
    }
    return false;
  };
  window.addEventListener('keydown', e => { if (window.CAD && CAD.key(e)) return; if (e.key === 'Escape') window.appBack(); });

  // ---------- Danh sách công trình ----------
  function projStats(p) { return { n: p.count || 0, d: p.done || 0 }; }
  function renderHome() {
    const box = $('projList');
    if (!projects.length) {
      box.innerHTML = '<div class="empty">Chưa có công trình nào.<br>Bấm <b>＋ Công trình mới</b>, rồi nạp file tọa độ N, E, Z (CSV, TXT hoặc Excel).<br><br>Đổi máy mới? Bấm <b>Khôi phục</b> để nạp file sao lưu.</div><div class="bakRow"><button class="btn" id="hRes">⤒ Khôi phục</button></div>';
      return;
    }
    const list = projects.slice().sort((a, b) => (b.updated || 0) - (a.updated || 0));
    box.innerHTML = list.map(p => {
      const st = projStats(p);
      const pct = st.n ? Math.round(st.d / st.n * 100) : 0;
      return '<div class="card" data-id="' + p.id + '"><div class="t"><div class="n">' + esc(p.name) + '</div>' +
        '<div class="s">' + (st.n ? st.n + ' điểm' + (p.files > 1 ? ' trong ' + p.files + ' file' : '') + ' · đã bố trí ' + st.d + ' (' + pct + '%)' : 'Chưa có điểm') +
        (p.dxfName ? '<br>Bản vẽ: ' + esc(p.dxfName) : '') + '</div>' +
        (st.n ? '<div class="bar"><i style="width:' + pct + '%"></i></div>' : '') +
        '</div><button class="ib" data-menu="' + p.id + '">⋮</button></div>';
    }).join('') + '<div class="bakRow"><button class="btn" id="hBak">⤓ Sao lưu tất cả</button><button class="btn" id="hRes">⤒ Khôi phục</button></div>';
  }
  $('projList').addEventListener('click', async e => {
    if (e.target.closest('#hBak')) { backupAll(); return; }
    if (e.target.closest('#hRes')) { pickRestore(); return; }
    const m = e.target.closest('[data-menu]');
    if (m) { e.stopPropagation(); projMenu(m.dataset.menu); return; }
    const c = e.target.closest('.card');
    if (c) openProject(c.dataset.id);
  });
  async function projMenu(id) {
    const p = projects.find(x => x.id === id); if (!p) return;
    const v = await dialog(p.name, '', [{ t: 'Đổi tên', v: 'ren' }, { t: 'Xóa', v: 'del', cls: 'danger' }, { t: 'Đóng', v: null }]);
    if (v === 'ren') {
      const nm = await promptDlg('Đổi tên công trình', p.name);
      if (nm && nm.trim()) { p.name = nm.trim(); saveProjects(); renderHome(); }
    } else if (v === 'del') {
      if (await confirmDlg('Xóa công trình?', 'Xóa "' + p.name + '" cùng toàn bộ điểm và bản vẽ nền. Không lấy lại được.', 'Xóa', true)) {
        try { const pd = JSON.parse(Store.get('p_' + id) || 'null'); (pd && pd.files || []).forEach(f => Store.del('img_' + f.id)); } catch (e) { }
        Store.del('p_' + id); Store.del('d_' + id); Store.del('dprev_' + id);
        projects = projects.filter(x => x.id !== id); saveProjects(); renderHome();
      }
    }
  }
  // ---------- Sao lưu tất cả và Khôi phục ----------
  const BAK_TAG = 'PhunDiem-saoluu';
  function isBackup(u8) {
    let i = 0; if (u8[0] === 0xEF && u8[1] === 0xBB && u8[2] === 0xBF) i = 3;
    while (i < u8.length && (u8[i] === 32 || u8[i] === 10 || u8[i] === 13 || u8[i] === 9)) i++;
    if (u8[i] !== 0x7B) return false;
    const head = new TextDecoder().decode(u8.subarray(i, i + 200));
    return head.indexOf('"' + BAK_TAG + '"') >= 0;
  }
  function stamp(d) { const z = n => String(n).padStart(2, '0'); return d.getFullYear() + z(d.getMonth() + 1) + z(d.getDate()) + '_' + z(d.getHours()) + z(d.getMinutes()); }
  function collectBackup() {
    if (cur) saveProject();
    const out = { app: BAK_TAG, v: 1, version: VERSION, created: Date.now(), settings: Object.assign({}, S, { lastBak: Date.now() }), projects: [] };
    let nPts = 0, nImg = 0;
    for (const m of projects) {
      const data = Store.json('p_' + m.id, null); if (!data) continue;
      const dxfRaw = Store.get('d_' + m.id);
      const imgs = {};
      for (const f of (data.files || [])) { const v = Store.get('img_' + f.id); if (v) { imgs[f.id] = v; nImg++; } nPts += (f.points || []).length; }
      if (!data.files && data.points) nPts += data.points.length;
      out.projects.push({ meta: m, data, dxf: dxfRaw || null, imgs });
    }
    return { obj: out, nPts, nImg };
  }
  async function backupAll() {
    if (!projects.length) { dialog('Chưa có gì để sao lưu', 'Bạn chưa có công trình nào.', [{ t: 'Đóng', cls: 'pri' }]); return; }
    busy(true, 'Đang gom dữ liệu...');
    let B; try { B = collectBackup(); } finally { busy(false); }
    const text = JSON.stringify(B.obj);
    const fname = 'PhunDiem_saoluu_' + stamp(new Date()) + '.json';
    const size = text.length > 1048576 ? (text.length / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(text.length / 1024)) + ' KB';
    const how = await dialog('Sao lưu tất cả', B.obj.projects.length + ' công trình, ' + B.nPts + ' điểm, kèm nền DXF, ảnh chụp và cài đặt.\nFile ' + fname + ' (' + size + ').\n\nLưu vào máy: chọn thư mục, Google Drive hoặc OneDrive.\nChia sẻ: gửi qua Zalo, Gmail, Drive...',
      [{ t: 'Lưu vào máy', v: 'save' }, { t: 'Chia sẻ', v: 'share', cls: 'pri' }, { t: 'Hủy', v: null }]);
    if (!how) return;
    window.__lastBackup = { fname, text, how };
    S.lastBak = Date.now(); saveSettings();
    const mime = 'application/json';
    if (how === 'share') {
      if (hasBridge && Android.shareFile) { Android.shareFile(fname, mime, text); return; }
      try { const f = new File([text], fname, { type: mime }); if (navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f], title: fname }); return; } } catch (e) { }
    }
    if (hasBridge && Android.exportFile) { Android.exportFile(fname, mime, text); return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: mime })); a.download = fname;
    document.body.appendChild(a); a.click(); a.remove();
  }
  function parseBackup(u8) {
    let txt = new TextDecoder().decode(u8); if (txt.charCodeAt(0) === 0xFEFF) txt = txt.slice(1);
    let o; try { o = JSON.parse(txt); } catch (e) { throw new Error('File sao lưu bị hỏng hoặc chưa tải về đủ. Dữ liệu trong máy vẫn giữ nguyên.'); }
    if (!o || o.app !== BAK_TAG || !Array.isArray(o.projects)) throw new Error('Đây không phải file sao lưu của app Phun điểm. Dữ liệu trong máy vẫn giữ nguyên.');
    for (const p of o.projects) if (!p || !p.meta || !p.meta.id || !p.data || typeof p.data !== 'object') throw new Error('File sao lưu thiếu dữ liệu một công trình, có thể bị hỏng. Dữ liệu trong máy vẫn giữ nguyên.');
    return o;
  }
  function pickRestore() {
    pickFile(async f => {
      try { await restoreFromBytes(f.name, await readFile(f)); }
      catch (e) { busy(false); dialog('Không khôi phục được', String(e.message || e), [{ t: 'Đóng', cls: 'pri' }]); }
    });
  }
  async function restoreFromBytes(name, u8) {
    let o; try { o = parseBackup(u8); } catch (e) { dialog('Không khôi phục được', e.message, [{ t: 'Đóng', cls: 'pri' }]); return false; }
    let nPts = 0; for (const p of o.projects) for (const f of (p.data.files || [])) nPts += (f.points || []).length;
    const when = new Date(o.created || 0);
    const info = 'File ' + name + '\nSao lưu lúc ' + when.toLocaleString('vi-VN') + ', có ' + o.projects.length + ' công trình, ' + nPts + ' điểm.\n\n' +
      'Gộp thêm: giữ nguyên các công trình đang có, thêm các công trình trong file. Công trình trùng thì thêm thành bản riêng.\n' +
      'Thay hết: xóa dữ liệu đang có trong app rồi nạp file này. App tự lưu một bản dữ liệu hiện tại trước khi thay.';
    const mode = await dialog('Khôi phục dữ liệu', info, [{ t: 'Gộp thêm', v: 'merge', cls: 'pri' }, { t: 'Thay hết', v: 'replace', cls: 'danger' }, { t: 'Hủy', v: null }]);
    if (!mode) return false;
    if (mode === 'replace' && projects.length) {
      if (!await confirmDlg('Thay hết dữ liệu?', 'Xóa ' + projects.length + ' công trình đang có trong app và thay bằng ' + o.projects.length + ' công trình trong file. App sẽ tự lưu bản hiện tại để lấy lại được nếu cần.', 'Thay hết', true)) return false;
    }
    if (cur) leaveMap();
    document.querySelectorAll('.sheet.on').forEach(el => el.classList.remove('on'));
    busy(true, 'Đang khôi phục...');
    try { applyRestore(o, mode); }
    catch (e) { busy(false); dialog('Không khôi phục được', String(e.message || e) + '\nDữ liệu trong máy vẫn giữ nguyên.', [{ t: 'Đóng', cls: 'pri' }]); return false; }
    busy(false);
    show('home'); renderHome();
    toast(mode === 'replace' ? 'Đã khôi phục ' + o.projects.length + ' công trình' : 'Đã thêm ' + o.projects.length + ' công trình từ file sao lưu', 2600);
    return true;
  }
  function applyRestore(o, mode) {
    const writes = [];     // [key, value]
    const newList = mode === 'replace' ? [] : projects.slice();
    const haveIds = new Set(newList.map(p => p.id));
    const fileIds = new Set();
    if (mode !== 'replace') for (const m of projects) { const d = Store.json('p_' + m.id, null); (d && d.files || []).forEach(f => fileIds.add(f.id)); }
    for (const p of o.projects) {
      const meta = Object.assign({}, p.meta);
      const data = JSON.parse(JSON.stringify(p.data));
      const imgs = Object.assign({}, p.imgs || {});
      if (haveIds.has(meta.id)) { meta.id = uid(); meta.name = meta.name + ' (khôi phục)'; }
      for (const f of (data.files || [])) {
        if (fileIds.has(f.id)) { const nid = uid(); if (imgs[f.id]) { imgs[nid] = imgs[f.id]; delete imgs[f.id]; } if (data.fileId === f.id) data.fileId = nid; f.id = nid; }
        fileIds.add(f.id);
      }
      haveIds.add(meta.id); newList.push(meta);
      writes.push(['p_' + meta.id, JSON.stringify(data)]);
      if (p.dxf) writes.push(['d_' + meta.id, p.dxf]);
      for (const k in imgs) writes.push(['img_' + k, imgs[k]]);
    }
    // bản tự lưu dữ liệu hiện tại trước khi thay hết
    let oldKeys = [];
    if (mode === 'replace' && projects.length) {
      const B = collectBackup();
      if (!Store.set('bak_auto', JSON.stringify(B.obj))) throw new Error('Máy không đủ chỗ để tự lưu bản hiện tại, nên chưa thay gì cả.');
      for (const m of projects) { oldKeys.push('p_' + m.id, 'd_' + m.id); const d = Store.json('p_' + m.id, null); (d && d.files || []).forEach(f => oldKeys.push('img_' + f.id)); }
    }
    const newKeys = new Set(writes.map(w => w[0]));
    oldKeys = oldKeys.filter(k => !newKeys.has(k));
    // ghi dữ liệu mới trước; lỗi giữa chừng thì gỡ phần vừa ghi, danh sách cũ vẫn nguyên
    const done = [];
    for (const [k, v] of writes) {
      if (!Store.set(k, v)) {
        if (mode !== 'replace') { done.forEach(x => Store.del(x)); throw new Error('Máy không đủ chỗ để ghi dữ liệu khôi phục.'); }
        throw new Error('Máy không đủ chỗ để ghi hết dữ liệu khôi phục. Bạn lấy lại dữ liệu cũ bằng nút "Lấy lại bản tự lưu" trong Cài đặt.');
      }
      done.push(k);
    }
    projects = newList; saveProjects();
    if (mode === 'replace') {
      oldKeys.forEach(k => Store.del(k));
      if (o.settings && typeof o.settings === 'object') { S = Object.assign({}, DEF_SET, o.settings); saveSettings(); applyTheme && applyTheme(); }
    }
  }
  async function restoreAuto() {
    const raw = Store.get('bak_auto'); if (!raw) return;
    await restoreFromBytes('bản tự lưu trước lần thay hết', new TextEncoder().encode(raw));
  }
  async function newProject(name) {
    const nm = name != null ? name : await promptDlg('Tên công trình mới', 'Công trình ' + (projects.length + 1));
    if (!nm || !nm.trim()) return null;
    const p = { id: uid(), name: nm.trim(), created: Date.now(), updated: Date.now(), count: 0, done: 0, dxfName: '' };
    projects.push(p); saveProjects();
    Store.set('p_' + p.id, JSON.stringify({ points: [], view: null }));
    return p;
  }
  $('newProj').onclick = async () => { const p = await newProject(); if (p) { renderHome(); openProject(p.id); } };

  // Một công trình có nhiều file điểm; cur.points / cur.local / cur.circles là của file đang mở
  let fileLocked = true;
  const NOFILE = [];
  function makeCur(meta, files, fileId, view, sat) {
    const c = { meta, files, fileId: files.some(f => f.id === fileId) ? fileId : (files[0] ? files[0].id : null), view, sat };
    const cf = () => c.files.find(f => f.id === c.fileId) || null;
    Object.defineProperty(c, 'file', { get: cf });
    Object.defineProperty(c, 'points', {
      get() { const f = cf(); if (f) return f.points; NOFILE.length = 0; return NOFILE; },
      set(v) { const f = ensureFileFor(c); f.points = v; }
    });
    Object.defineProperty(c, 'local', { get() { const f = cf(); return f ? f.local || null : null; }, set(v) { const f = ensureFileFor(c); f.local = v; } });
    Object.defineProperty(c, 'lines', { get() { const f = cf(); if (!f) { NOFILE.length = 0; return NOFILE; } return f.lines || (f.lines = []); }, set(v) { const f = ensureFileFor(c); f.lines = v; } });
    Object.defineProperty(c, 'circles', { get() { const f = cf(); if (!f) { NOFILE.length = 0; return NOFILE; } return f.circles || (f.circles = []); }, set(v) { const f = ensureFileFor(c); f.circles = v; } });
    return c;
  }
  function ensureFileFor(c) {
    let f = c.files.find(x => x.id === c.fileId);
    if (!f) {
      f = { id: uid(), name: 'Điểm nhập tay', created: Date.now(), points: [], local: null, circles: [] };
      c.files.push(f); c.fileId = f.id;
      setTimeout(updateFileBar, 0);
    }
    return f;
  }
  function ensureFile() { return ensureFileFor(cur); }
  function uniqueFileName(n) {
    let name = n, k = 2;
    while (cur.files.some(f => f.name === name)) name = n + ' (' + (k++) + ')';
    return name;
  }
  function switchFile(id) {
    if (!cur || cur.fileId === id) return;
    saveProject();
    cur.fileId = id;
    sel = -1; prevSel = -1; mark = null; tapCircle = null; joinMode = false; joinPts = []; slide = null; cslide = null; slidePickOn = false; osel = null;
    refreshLocal(true); updateModeBar();
    updateTapBar(); updateCount(); updateInfo(); updateFileBar();
    fitAll(); saveProject();
    toast('Đang mở file: ' + (cur.file ? cur.file.name : ''), 1800);
  }
  const LOCK_ON = '<svg width="22" height="22" viewBox="0 0 24 24"><rect x="4.5" y="10.5" width="15" height="11" rx="2.5" fill="#ff453a"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" fill="none" stroke="#ff453a" stroke-width="2.4"/><circle cx="12" cy="16" r="1.7" fill="#fff"/></svg>';
  const LOCK_OFF = '<svg width="22" height="22" viewBox="0 0 24 24"><rect x="4.5" y="10.5" width="15" height="11" rx="2.5" fill="#30d158"/><path d="M8 10.5V7.5a4 4 0 0 1 7.6-1.7" fill="none" stroke="#30d158" stroke-width="2.4" stroke-linecap="round"/><circle cx="12" cy="16" r="1.7" fill="#fff"/></svg>';
  function updateFileBar() {
    if (!cur) return;
    const f = cur.file;
    $('fbName').textContent = f ? f.name : 'Chưa có file điểm';
    $('fbInfo').textContent = f ? f.points.length + ' điểm · ' + cur.files.length + ' file' : 'Bấm Nạp file để mở file tọa độ';
    $('fbLock').innerHTML = fileLocked ? LOCK_ON : LOCK_OFF;
    $('fbLock').title = fileLocked ? 'Đang khóa, bấm để mở chọn file khác' : 'Đang mở, chọn file xong sẽ tự khóa';
    $('fileBar').classList.toggle('open', !fileLocked);
  }
  function renderFiles() {
    const box = $('fileList');
    if (!cur.files.length) { box.innerHTML = '<div class="empty">Chưa có file điểm nào.</div>'; return; }
    box.innerHTML = cur.files.map(f => {
      const n = f.points.length, d = f.points.filter(p => p.d).length;
      const dt = new Date(f.created || Date.now());
      const ds = String(dt.getDate()).padStart(2, '0') + '/' + String(dt.getMonth() + 1).padStart(2, '0') + '/' + dt.getFullYear();
      return '<div class="card' + (f.id === cur.fileId ? ' curf' : '') + '" data-fid="' + f.id + '"><div class="t"><div class="n" style="font-size:16px">' + (f.id === cur.fileId ? '● ' : '') + esc(f.name) + '</div>' +
        '<div class="s">' + n + ' điểm · đã bố trí ' + d + ' · nạp ' + ds + '</div></div><button class="ib" data-fmenu="' + f.id + '">⋮</button></div>';
    }).join('');
  }
  function openFiles() { renderFiles(); openSheet('files'); }

  function openProject(id) {
    const meta = projects.find(p => p.id === id); if (!meta) return;
    const data = Store.json('p_' + id, { points: [], view: null });
    let files = data.files;
    if (!files) {
      // dữ liệu từ bản 1.3 trở về trước: gom vào một file
      files = [];
      if ((data.points && data.points.length) || (data.circles && data.circles.length))
        files.push({ id: uid(), name: 'Điểm đã nạp trước đây', created: meta.created || Date.now(), points: data.points || [], local: data.local || null, circles: data.circles || [] });
    }
    cur = makeCur(meta, files, data.fileId, data.view, data.sat || { on: false, lon0: null, prov: '', op: 85 });
    cur.draw = data.draw || null;
    fileLocked = true;
    tapCircle = null; updateTapBar();
    refreshLocal(true);
    dxf = loadDxf(id);
    sel = -1; prevSel = -1; mark = null;
    $('mapName').textContent = meta.name;
    updateCount(); updateFileBar();
    show('map'); renderBgPanel();
    if (cur.view && cur.view.s) Object.assign(V, cur.view); else fitAll();
    if (!S.rotate) V.rot = 0;
    updateInfo();
    requestDraw();
  }
  function leaveMap() {
    if (window.CAD && CAD.active) CAD.exit(true);
    if (FD.on) stopFind();
    saveProject();
    joinMode = false; joinPts = []; slide = null; cslide = null; slidePickOn = false; osel = null; dimRects = [];
    cur = null; dxf = null; sel = -1; LT = null; tapCircle = null; updateTapBar(); updateModeBar();
    $('info').classList.remove('on');
    renderHome(); show('home');
  }
  function saveProject() {
    if (!cur) return;
    cur.view = { cx: V.cx, cy: V.cy, s: V.s, rot: V.rot };
    Store.set('p_' + cur.meta.id, JSON.stringify({ v: 2, files: cur.files, fileId: cur.fileId, view: cur.view, sat: cur.sat || null, draw: cur.draw || null }));
    cur.meta.count = cur.files.reduce((s, f) => s + f.points.length, 0);
    cur.meta.done = cur.files.reduce((s, f) => s + f.points.filter(p => p.d).length, 0);
    cur.meta.files = cur.files.length;
    cur.meta.updated = Date.now();
    saveProjects();
  }
  let saveT = 0;
  // ---------- Hai thanh dọc chỉnh độ mờ nền bản đồ và nền DXF ----------
  function renderBgPanel() {
    const pnl = $('bgPanel');
    pnl.classList.toggle('hid', !!S.bgHid); $('bgTog').textContent = S.bgHid ? '›' : '‹';
    if (!cur) return;
    const st = cur.sat;
    for (const el of pnl.querySelectorAll('.vs')) {
      const k = el.dataset.k;
      const on = k === 'sat' ? !!st.on : st.dxfOn !== false;
      const v = k === 'sat' ? (st.op == null ? 85 : st.op) : (st.dxfOp == null ? 85 : st.dxfOp);
      const avail = k === 'sat' ? true : !!dxf;
      el.classList.toggle('off', !on); el.classList.toggle('na', !avail);
      el.querySelector('.vsF').style.height = v + '%';
      el.querySelector('.vsV').textContent = v + '%';
      el.querySelector('input').checked = on && avail;
    }
    $('vsLbl').classList.toggle('on', !!st.lbl);
  }
  (function () {
    const pnl = $('bgPanel');
    $('bgTog').onclick = () => { S.bgHid = !S.bgHid; saveSettings(); renderBgPanel(); };
    for (const el of pnl.querySelectorAll('.vs')) {
      const k = el.dataset.k, tr = el.querySelector('.vsT');
      const setV = y => {
        if (!cur) return;
        if (k === 'dxf' && !dxf) { toast('Chưa nạp bản vẽ DXF. Vào Nhập điểm, chọn Bản vẽ DXF làm nền.', 2200); return; }
        const r = tr.getBoundingClientRect();
        const v = Math.round(Math.max(0, Math.min(1, (r.bottom - y) / r.height)) * 100);
        if (k === 'sat') { cur.sat.op = v; if (!cur.sat.on) cur.sat.on = true; if (cur.sat.lon0 == null) needProv(); }
        else { cur.sat.dxfOp = v; cur.sat.dxfOn = true; }
        renderBgPanel(); if ($('bg').classList.contains('on')) renderBg(); requestDraw();
      };
      let drag = false;
      tr.addEventListener('pointerdown', e => { drag = true; try { tr.setPointerCapture(e.pointerId); } catch (er) { } setV(e.clientY); e.stopPropagation(); });
      tr.addEventListener('pointermove', e => { if (drag) setV(e.clientY); });
      const end = () => { if (drag) { drag = false; saveSoon(); } };
      tr.addEventListener('pointerup', end); tr.addEventListener('pointercancel', end);
      el.querySelector('input').addEventListener('change', e => {
        if (!cur) return;
        const on = e.target.checked;
        if (k === 'sat') { cur.sat.on = on; if (on && cur.sat.lon0 == null) needProv(); if (on) schedulePlace(); updatePlaceChip(); }
        else { if (!dxf) { e.target.checked = false; toast('Chưa nạp bản vẽ DXF. Vào Nhập điểm, chọn Bản vẽ DXF làm nền.', 2200); return; } cur.sat.dxfOn = on; }
        saveProject(); renderBgPanel(); if ($('bg').classList.contains('on')) renderBg(); requestDraw();
      });
    }
  })();
  function needProv() { toast('Chọn tỉnh để ảnh nền hiện đúng chỗ', 2000); setTimeout(() => { renderBg(); openSheet('bg'); }, 300); }
  function saveSoon() { clearTimeout(saveT); saveT = setTimeout(saveProject, 400); }
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveProject(); });
  window.addEventListener('pagehide', saveProject);

  function updateCount() {
    if (!cur) return;
    updateHidChip(); updatePlaceChip(); if (satReady()) schedulePlace();
    const n = cur.points.length, d = cur.points.filter(p => p.d).length;
    $('mapCount').textContent = (n ? 'Đã bố trí ' + d + '/' + n + ' điểm' + (d === n ? ' ✓' : '') : 'Chưa có điểm · bấm Nạp điểm');
    const sb = $('sysBadge');
    sb.textContent = LT ? 'Hệ giả định · gốc ' + LT.o + ', trục N qua ' + LT.d : 'Hệ tọa độ gốc trong file';
    sb.classList.toggle('loc', !!LT);
    updateAxesBtn();
  }

  // ---------- Bản vẽ DXF ----------
  function loadDxf(id) {
    const d = Store.json('d_' + id, null);
    if (!d) return null;
    prepDxf(d);
    // bản vẽ nạp từ bản 1.38 trở về trước: chưa có thông tin Dim, tâm tròn để bắt điểm
    if (!d.v && d.polys && d.polys.length) setTimeout(() => toast('Bản vẽ nền này nạp từ bản app cũ. Nạp lại file DXF, DWG một lần để app bỏ bắt vào Dim và bắt đúng tâm, nét tròn.', 5000), 900);
    return d;
  }
  function prepDxf(d) {
    for (const p of d.polys) {
      if (!p.b) {
        let a = Infinity, b = Infinity, c = -Infinity, e = -Infinity;
        for (let i = 0; i < p.p.length; i += 2) { const x = p.p[i], y = p.p[i + 1]; if (x < a) a = x; if (x > c) c = x; if (y < b) b = y; if (y > e) e = y; }
        p.b = [a, b, c, e];
      }
    }
    d.cache = {};
  }
  function roundArr(a) { for (let i = 0; i < a.length; i++) a[i] = Math.round(a[i] * 1000) / 1000; return a; }

  // ---------- Khung nhìn ----------
  const cv = $('cv'), ctx = cv.getContext('2d');
  let W = 300, H = 300, DPR = 1;
  const V = { cx: 0, cy: 0, s: 1, rot: 0 };

  // ---------- Hệ tọa độ giả định ----------
  // Điểm gốc O nhận tọa độ mới (N0,E0,Z0); điểm định hướng D nằm trên trục N dương.
  // Phép biến đổi: tịnh tiến + xoay (giữ nguyên khoảng cách, góc). Tọa độ gốc VN-2000 vẫn giữ trong máy.
  let LT = null;
  function calcLocal(cfg, points) {
    if (!cfg) return null;
    const o = points.find(p => p.name === cfg.o), d = points.find(p => p.name === cfg.d);
    if (!o) return { err: 'Không còn điểm gốc ' + cfg.o + ' trong danh sách.' };
    if (!d) return { err: 'Không còn điểm định hướng ' + cfg.d + ' trong danh sách.' };
    const dE = d.E - o.E, dN = d.N - o.N, L = Math.hypot(dE, dN);
    if (L < 1e-6) return { err: 'Điểm gốc và điểm định hướng trùng vị trí.' };
    const phi = Math.PI / 2 - Math.atan2(dN, dE);
    return { phi, c: Math.cos(phi), s: Math.sin(phi), E1: o.E, N1: o.N, Z1: o.Z, E0: +cfg.E0 || 0, N0: +cfg.N0 || 0, Z0: +cfg.Z0 || 0, L, o: cfg.o, d: cfg.d };
  }
  function toLocal(T, E, N) {
    const dx = E - T.E1, dy = N - T.N1;
    return { E: T.E0 + dx * T.c - dy * T.s, N: T.N0 + dx * T.s + dy * T.c };
  }
  function localZ(T, Z) { return Z == null ? null : (T.Z1 == null ? Z : Z - T.Z1 + T.Z0); }
  function dispOf(T, p) {
    if (!T) return p;
    const q = toLocal(T, p.E, p.N);
    return { name: p.name, N: q.N, E: q.E, Z: localZ(T, p.Z) };
  }
  function disp(p) { return dispOf(LT, p); }
  function rotTot() { return V.rot + (LT ? LT.phi : 0); }
  function refreshLocal(quiet) {
    LT = null;
    if (!cur || !cur.local || !cur.local.on) return;
    const T = calcLocal(cur.local, cur.points);
    if (T && T.err) {
      cur.local.on = false;
      if (!quiet) dialog('Đã tắt hệ giả định', T.err + '\nApp quay về hệ tọa độ gốc trong file.', [{ t: 'Đã hiểu', cls: 'pri' }]);
      return;
    }
    LT = T;
  }
  window.PD_LOCAL = { calcLocal, toLocal, localZ, dispOf };
  function resize() {
    DPR = window.devicePixelRatio || 1;
    W = cv.clientWidth || window.innerWidth; H = cv.clientHeight || window.innerHeight;
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
    requestDraw();
  }
  window.addEventListener('resize', resize);
  function w2s(E, N) {
    const dx = (E - V.cx) * V.s, dy = (N - V.cy) * V.s;
    const R = rotTot(), c = Math.cos(R), s = Math.sin(R);
    return [W / 2 + dx * c - dy * s, H / 2 - (dx * s + dy * c)];
  }
  function s2w(x, y) {
    const rx = x - W / 2, ry = H / 2 - y;
    const R = rotTot(), c = Math.cos(R), s = Math.sin(R);
    return [V.cx + (rx * c + ry * s) / V.s, V.cy + (-rx * s + ry * c) / V.s];
  }
  function bboxPoints() {
    if (!cur || !cur.points.length) return null;
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (const p of cur.points) { if (p.h && cur.points.some(q => !q.h)) continue; if (p.E < a) a = p.E; if (p.E > c) c = p.E; if (p.N < b) b = p.N; if (p.N > d) d = p.N; }
    return [a, b, c, d];
  }
  function fitBox(bb, padTop) {
    if (!bb) { V.cx = 0; V.cy = 0; V.s = 1; return; }
    const w = Math.max(bb[2] - bb[0], 1), h = Math.max(bb[3] - bb[1], 1);
    const availW = Math.max(W - 150, 80), availH = Math.max(H - (padTop || 0) - 190, 80);
    const c = Math.abs(Math.cos(rotTot())), s = Math.abs(Math.sin(rotTot()));
    const rw = w * c + h * s, rh = w * s + h * c;
    V.s = Math.min(availW / rw, availH / rh);
    V.s = Math.max(1e-5, Math.min(V.s, 400));
    V.cx = (bb[0] + bb[2]) / 2; V.cy = (bb[1] + bb[3]) / 2;
    // thanh trên cao hơn thanh nút dưới một chút: dời hình xuống 5 px
    const sh = s2w(W / 2, H / 2 - 5);
    V.cx = sh[0]; V.cy = sh[1];
  }
  function fitAll() {
    resize();
    const bb = bboxPoints() || (dxf && dxf.bbox);
    fitBox(bb, 0);
    requestDraw();
  }
  // ---------- Bố cục theo cỡ màn hình: máy tính bảng, máy gập khi mở, điện thoại ngang ----------
  function isTab() { return Math.min(innerWidth, innerHeight) >= 600; }
  function sheetInset() { if (!isTab()) return 0; const sh = Array.from(document.querySelectorAll('.sheet.on')).filter(e => e.closest('.screen.on') || !e.closest('.screen')); let w = 0; for (const e of sh) w = Math.max(w, e.getBoundingClientRect().width); return w; }
  function applyLayout() {
    const tab = isTab(), land = !tab && innerWidth > innerHeight;
    document.body.classList.toggle('tab', tab); document.body.classList.toggle('land', land);
    const w = sheetInset();
    document.body.classList.toggle('sheetOn', w > 0);
    document.body.style.setProperty('--pw', Math.round(w) + 'px');
  }
  new MutationObserver(() => { applyLayout(); }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] });
  window.addEventListener('resize', applyLayout);
  applyLayout();
  function centerOn(p, minScale) {
    if (minScale && V.s < minScale) V.s = minScale;
    // điểm nằm ở khoảng 40% chiều cao để không bị bảng thông tin che; máy tính bảng thì giữa phần bản đồ còn trống
    const ins = sheetInset();
    const target = isTab() ? [(W - ins) / 2, H * 0.42] : [W / 2, H * 0.36];
    V.cx = p.E; V.cy = p.N;
    const w = s2w(target[0], target[1]);
    V.cx += p.E - w[0]; V.cy += p.N - w[1];
  }

  // ---------- Vẽ ----------
  let drawPending = false;
  function requestDraw() { if (!drawPending) { drawPending = true; requestAnimationFrame(draw); } }

  const colorCache = {};
  function cadColor(ci, light) {
    const key = ci + (light ? 'L' : 'D');
    if (colorCache[key]) return colorCache[key];
    let c = PD.ACI[ci] || '#ffffff';
    if (ci === 7) c = light ? '#000000' : '#ffffff';
    if (light) {
      const m = /rgb\((\d+),(\d+),(\d+)\)/.exec(c) || null;
      let r, g, b;
      if (m) { r = +m[1]; g = +m[2]; b = +m[3]; } else { r = parseInt(c.slice(1, 3), 16); g = parseInt(c.slice(3, 5), 16); b = parseInt(c.slice(5, 7), 16); }
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      if (lum > 0.55) { const k = 0.55 / lum; r = Math.round(r * k); g = Math.round(g * k); b = Math.round(b * k); }
      c = 'rgb(' + r + ',' + g + ',' + b + ')';
    }
    colorCache[key] = c;
    return c;
  }

  function viewWorldBox() {
    const a = s2w(0, 0), b = s2w(W, 0), c = s2w(0, H), d = s2w(W, H);
    return [Math.min(a[0], b[0], c[0], d[0]), Math.min(a[1], b[1], c[1], d[1]), Math.max(a[0], b[0], c[0], d[0]), Math.max(a[1], b[1], c[1], d[1])];
  }

  function dxfAlpha() { const st = cur && cur.sat || {}; if (st.dxfOn === false) return 0; return (st.dxfOp == null ? 85 : st.dxfOp) / 100; }
  function drawDxf(light) {
    if (!dxf) return;
    if (cur && cur.sat && cur.sat.dxfOn === false) return;
    const vb = viewWorldBox();
    const mono = light ? '#7a808a' : '#6b7684';
    const cos = Math.cos(rotTot()), sin = Math.sin(rotTot());
    const s = V.s, hw = W / 2, hh = H / 2, cx = V.cx, cy = V.cy;
    ctx.lineWidth = 1;
    ctx.globalAlpha = dxfAlpha();
    if (ctx.globalAlpha <= 0.001) { ctx.globalAlpha = 1; return; }
    // gom theo màu để vẽ nhanh
    const groups = new Map();
    const minPx = 0.6 / s;
    for (const p of dxf.polys) {
      const b = p.b;
      if (b[2] < vb[0] || b[0] > vb[2] || b[3] < vb[1] || b[1] > vb[3]) continue;
      if (b[2] - b[0] < minPx && b[3] - b[1] < minPx) continue;
      const col = S.cadColor ? cadColor(p.c == null ? 7 : p.c, light) : mono;
      let g = groups.get(col); if (!g) { g = []; groups.set(col, g); }
      g.push(p);
    }
    for (const [col, list] of groups) {
      ctx.strokeStyle = col;
      ctx.beginPath();
      for (const p of list) {
        const a = p.p;
        for (let i = 0; i < a.length; i += 2) {
          const dx = (a[i] - cx) * s, dy = (a[i + 1] - cy) * s;
          const x = hw + dx * cos - dy * sin, y = hh - (dx * sin + dy * cos);
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
      }
      ctx.stroke();
    }
    if (dxf.dots) {
      for (const d of dxf.dots) {
        if (d.x < vb[0] || d.x > vb[2] || d.y < vb[1] || d.y > vb[3]) continue;
        const q = w2s(d.x, d.y);
        ctx.fillStyle = S.cadColor ? cadColor(d.c, light) : mono;
        ctx.fillRect(q[0] - 1.5, q[1] - 1.5, 3, 3);
      }
    }
    if (S.dxfText && dxf.texts) {
      ctx.textBaseline = 'alphabetic';
      for (const t of dxf.texts) {
        const px = t.h * s;
        if (px < 5) continue;
        if (t.x < vb[0] - t.h * 40 || t.x > vb[2] + t.h * 4 || t.y < vb[1] - t.h * 40 || t.y > vb[3] + t.h * 40) continue;
        const q = w2s(t.x, t.y);
        const fpx = px / 0.72;
        ctx.save();
        ctx.translate(q[0], q[1]);
        ctx.rotate(-(t.r + rotTot()));
        ctx.fillStyle = S.cadColor ? cadColor(t.c == null ? 7 : t.c, light) : mono;
        ctx.font = fpx.toFixed(1) + 'px Roboto, sans-serif';
        const lines = String(t.s).split('\n');
        const a = t.a || 0, isM = a >= 100, al = a % 100;
        const ha = al % 3, va = Math.floor(al / 3);
        ctx.textAlign = ha === 1 ? 'center' : ha === 2 ? 'right' : 'left';
        const lh = px * 1.6;
        let y0;
        if (isM) {
          // va: 2 trên, 1 giữa, 0 dưới (gốc MTEXT)
          const total = (lines.length - 1) * lh;
          y0 = va === 2 ? px : va === 1 ? px / 2 - total / 2 : -total;
        } else {
          y0 = va === 2 ? px : va === 1 ? px / 2 : 0;
        }
        for (let i = 0; i < lines.length && i < 40; i++) ctx.fillText(lines[i], 0, y0 + i * lh);
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
  }

  const PT_R = [0, 4, 6, 9];
  const LBL = [0, 12, 15, 19];
  function drawPoints(light) {
    if (!cur || !cur.points.length) return;
    const pts = cur.points;
    const r = PT_R[S.ptSize] || 6;
    const fs = LBL[S.lblSize] || 15;
    const red = light ? '#e00000' : '#ff453a', green = light ? '#008a2e' : '#30d158';
    const halo = light ? '#ffffff' : '#0f1216';
    const txt = light ? '#000000' : '#ffffff';
    const scr = new Array(pts.length);
    const vis = [];
    for (let i = 0; i < pts.length; i++) {
      const q = w2s(pts[i].E, pts[i].N);
      scr[i] = q;
      if (pts[i].h) continue;
      if (q[0] > -40 && q[0] < W + 40 && q[1] > -40 && q[1] < H + 40) vis.push(i);
    }
    // Đường nối điểm đang chọn và điểm trước (để so khoảng cách)
    if (sel >= 0 && prevSel >= 0 && prevSel < pts.length && prevSel !== sel && !pts[prevSel].h && !pts[sel].h) {
      const a = scr[prevSel], b = scr[sel];
      ctx.save(); ctx.setLineDash([8, 6]); ctx.strokeStyle = light ? '#0050d0' : '#64a8ff'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); ctx.restore();
    }
    // Ký hiệu điểm
    const many = vis.length > 3000;
    for (const i of vis) {
      const q = scr[i], p = pts[i];
      ctx.fillStyle = p.d ? green : red;
      if (many) { ctx.fillRect(q[0] - 2, q[1] - 2, 4, 4); continue; }
      ctx.beginPath(); ctx.arc(q[0], q[1], r, 0, Math.PI * 2); ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = halo; ctx.stroke();
      // dấu chữ thập ở tâm
      ctx.strokeStyle = halo; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(q[0] - r + 1.5, q[1]); ctx.lineTo(q[0] + r - 1.5, q[1]); ctx.moveTo(q[0], q[1] - r + 1.5); ctx.lineTo(q[0], q[1] + r - 1.5); ctx.stroke();
    }
    // Nhãn: tên điểm và các tọa độ được tích trong Cài đặt; không vẽ đè lên nhau
    if (!many) {
      const keys = [];
      if (S.lblN) keys.push('N'); if (S.lblE) keys.push('E'); if (S.lblZ) keys.push('Z');
      const coordOn = keys.length && vis.length <= 1500;
      const zf = Math.round(fs * 0.82), lh = Math.round(zf * 1.2);
      const buckets = new Map(), BS = 64;
      const hit = (a) => {
        for (let bx = Math.floor(a[0] / BS); bx <= Math.floor(a[2] / BS); bx++)
          for (let by = Math.floor(a[1] / BS); by <= Math.floor(a[3] / BS); by++) {
            const l = buckets.get(bx + ',' + by); if (!l) continue;
            for (const b of l) if (a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]) return true;
          }
        return false;
      };
      const put = (a) => {
        for (let bx = Math.floor(a[0] / BS); bx <= Math.floor(a[2] / BS); bx++)
          for (let by = Math.floor(a[1] / BS); by <= Math.floor(a[3] / BS); by++) {
            const k = bx + ',' + by; let l = buckets.get(k); if (!l) { l = []; buckets.set(k, l); } l.push(a);
          }
      };
      const order = vis.slice();
      if (sel >= 0) { const k = order.indexOf(sel); if (k > 0) { order.splice(k, 1); order.unshift(sel); } }
      ctx.lineJoin = 'round';
      ctx.textAlign = 'left';
      const coordCol = light ? '#0050d0' : '#8cc4ff';
      // Lượt 1: tên điểm (ưu tiên hiện tên cho càng nhiều điểm càng tốt)
      const placed = [];
      ctx.font = '700 ' + fs + 'px Roboto, sans-serif';
      for (const i of order) {
        const q = scr[i], p = pts[i];
        const x = q[0] + r + 4, y = q[1] - 3;
        const w = ctx.measureText(p.name).width;
        const box = [x - 1, y - fs * 0.8, x + w + 1, y + 2];
        if (i !== sel && hit(box)) continue;
        put(box);
        placed.push([i, x, y, w]);
      }
      // Lượt 2: thêm dòng tọa độ dưới tên nếu còn chỗ
      const withCoords = [];
      if (coordOn) {
        ctx.font = '500 ' + zf + 'px Roboto, sans-serif';
        for (const [i, x, y, wName] of placed) {
          const dp = disp(pts[i]);
          const lines = [];
          for (const k of keys) { const v = dp[k]; if (v != null) lines.push(k + ' ' + fmt(v)); }
          if (!lines.length) continue;
          let w = 0; for (const l of lines) w = Math.max(w, ctx.measureText(l).width);
          const top = scr[i][1] + 1;
          const box = [x - 1, top + 2, x + w + 1, top + lines.length * lh];
          if (i !== sel && hit(box)) continue;
          put(box);
          withCoords.push([i, x, top, lines]);
        }
      }
      ctx.font = '700 ' + fs + 'px Roboto, sans-serif';
      ctx.textBaseline = 'alphabetic';
      for (const [i, x, y] of placed) {
        const nm = pts[i].name;
        ctx.lineWidth = 4; ctx.strokeStyle = halo; ctx.strokeText(nm, x, y);
        ctx.fillStyle = txt; ctx.fillText(nm, x, y);
      }
      ctx.font = '500 ' + zf + 'px Roboto, sans-serif';
      ctx.textBaseline = 'top';
      for (const [i, x, top, lines] of withCoords) {
        lines.forEach((l, k) => {
          const ly = top + k * lh;
          ctx.lineWidth = 4; ctx.strokeStyle = halo; ctx.strokeText(l, x, ly);
          ctx.fillStyle = coordCol; ctx.fillText(l, x, ly);
        });
      }
    }
    // Vòng đánh dấu điểm đang chọn
    if (sel >= 0 && sel < pts.length) {
      const q = scr[sel];
      ctx.lineWidth = 3; ctx.strokeStyle = light ? '#ff9500' : '#ffcc00';
      ctx.beginPath(); ctx.arc(q[0], q[1], r + 8, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(q[0] - r - 16, q[1]); ctx.lineTo(q[0] - r - 6, q[1]);
      ctx.moveTo(q[0] + r + 6, q[1]); ctx.lineTo(q[0] + r + 16, q[1]);
      ctx.moveTo(q[0], q[1] - r - 16); ctx.lineTo(q[0], q[1] - r - 6);
      ctx.moveTo(q[0], q[1] + r + 6); ctx.lineTo(q[0], q[1] + r + 16);
      ctx.stroke();
    }
  }

  // Trục chữ thập của hệ giả định: ON qua gốc và điểm định hướng, OE vuông góc tại gốc
  function fromLocal(T, E, N) {
    const x = E - T.E0, y = N - T.N0;
    return { E: T.E1 + x * T.c + y * T.s, N: T.N1 - x * T.s + y * T.c };
  }
  function clipLine(o, d) {
    // đoạn thấy được của đường thẳng o + t·d trong khung màn hình
    let t0 = -1e9, t1 = 1e9;
    const lim = [[d[0], 0 - o[0], W - o[0]], [d[1], 0 - o[1], H - o[1]]];
    for (const [dd, lo, hi] of lim) {
      if (Math.abs(dd) < 1e-12) { if (lo > 0 || hi < 0) return null; continue; }
      let a = lo / dd, b = hi / dd; if (a > b) { const t = a; a = b; b = t; }
      t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    }
    return t0 < t1 ? [t0, t1] : null;
  }
  function shortNum(v) { return String(Math.round(v * 1000) / 1000); }
  function drawAxes(light) {
    if (!LT || !S.axes) return;
    const T = LT;
    const O = w2s(T.E1, T.N1);
    const pn = fromLocal(T, T.E0, T.N0 + 1), pe = fromLocal(T, T.E0 + 1, T.N0);
    const qn = w2s(pn.E, pn.N), qe = w2s(pe.E, pe.N);
    const dN = [qn[0] - O[0], qn[1] - O[1]], dE = [qe[0] - O[0], qe[1] - O[1]]; // pixel trên 1 m
    const col = light ? 'rgba(220,110,0,' : 'rgba(255,176,32,';
    ctx.save();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = col + '0.55)';
    ctx.fillStyle = col + '0.9)';
    const pxm = V.s;
    let step = 10;
    while (step * pxm < 14) step *= step.toString()[0] === '1' ? 5 : 2;
    const showNum = step * pxm >= 46;
    const axes = [[dN, 'N', T.N0, dE], [dE, 'E', T.E0, dN]];
    for (const [d, name, base, perp] of axes) {
      const seg = clipLine(O, d);
      if (!seg) continue;
      ctx.beginPath();
      ctx.moveTo(O[0] + d[0] * seg[0], O[1] + d[1] * seg[0]);
      ctx.lineTo(O[0] + d[0] * seg[1], O[1] + d[1] * seg[1]);
      ctx.stroke();
      // vạch chia
      const pl = Math.hypot(perp[0], perp[1]) || 1, ux = perp[0] / pl, uy = perp[1] / pl;
      const k0 = Math.ceil(seg[0] / step), k1 = Math.floor(seg[1] / step);
      if (k1 - k0 < 400) {
        ctx.beginPath();
        for (let k = k0; k <= k1; k++) {
          if (k === 0) continue;
          const tx = O[0] + d[0] * k * step, ty = O[1] + d[1] * k * step;
          const L = k % 5 === 0 ? 7 : 4;
          ctx.moveTo(tx - ux * L, ty - uy * L); ctx.lineTo(tx + ux * L, ty + uy * L);
        }
        ctx.stroke();
        if (showNum) {
          ctx.font = '500 11px Roboto, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          for (let k = k0; k <= k1; k++) {
            if (k === 0) continue;
            const tx = O[0] + d[0] * k * step, ty = O[1] + d[1] * k * step;
            ctx.fillText(shortNum(base + k * step), tx - ux * 16, ty - uy * 16);
          }
        }
      }
      // chữ N / E ở đầu dương
      // chữ N / E ở đầu dương, đặt trong vùng không bị thanh trên, nút bên phải và nút dưới che
      const safe = (function () { const W0 = W, H0 = H; W = W0 - 82; H = H0 - 174; const o2 = [O[0] - 12, O[1] - 84]; const r2 = clipLine(o2, d); W = W0; H = H0; return r2; })();
      if (safe && safe[1] > 0) {
        const t = safe[1];
        const dl = Math.hypot(d[0], d[1]);
        const ex = O[0] + d[0] * t - d[0] / dl * 22, ey = O[1] + d[1] * t - d[1] / dl * 22;
        ctx.font = '800 20px Roboto, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.lineWidth = 4; ctx.strokeStyle = light ? '#ffffff' : '#0f1216'; ctx.strokeText(name, ex + ux * 14, ey + uy * 14);
        ctx.fillText(name, ex + ux * 14, ey + uy * 14);
        ctx.lineWidth = 1.5; ctx.strokeStyle = col + '0.55)';
      }
    }
    // gốc O
    if (O[0] > -50 && O[0] < W + 50 && O[1] > -50 && O[1] < H + 50) {
      const t = 'O (' + shortNum(T.N0) + ', ' + shortNum(T.E0) + ')';
      ctx.font = '700 13px Roboto, sans-serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'top';
      const bx = O[0] - (dE[0] + dN[0]) / Math.hypot(dE[0] + dN[0], dE[1] + dN[1]) * 10;
      const by = O[1] - (dE[1] + dN[1]) / Math.hypot(dE[0] + dN[0], dE[1] + dN[1]) * 10;
      ctx.lineWidth = 4; ctx.strokeStyle = light ? '#ffffff' : '#0f1216'; ctx.strokeText(t, bx, by);
      ctx.fillText(t, bx, by);
    }
    ctx.restore();
  }

  function drawMark(light) {
    if (!mark) return;
    const q = w2s(mark.E, mark.N);
    ctx.strokeStyle = light ? '#0050d0' : '#64a8ff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(q[0] - 14, q[1]); ctx.lineTo(q[0] + 14, q[1]); ctx.moveTo(q[0], q[1] - 14); ctx.lineTo(q[0], q[1] + 14); ctx.stroke();
    const mq = LT ? toLocal(LT, mark.E, mark.N) : mark;
    const lines = ['N ' + fmt(mq.N), 'E ' + fmt(mq.E)];
    ctx.font = '700 15px "Roboto Mono", monospace';
    const w = Math.max(...lines.map(l => ctx.measureText(l).width)) + 16;
    let x = q[0] + 12, y = q[1] - 56;
    if (x + w > W) x = q[0] - 12 - w;
    if (y < 70) y = q[1] + 14;
    ctx.fillStyle = light ? 'rgba(255,255,255,.95)' : 'rgba(26,31,38,.95)';
    ctx.strokeStyle = light ? '#0050d0' : '#64a8ff'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.rect(x, y, w, 46); ctx.fill(); ctx.stroke();
    ctx.fillStyle = light ? '#000' : '#fff'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText(lines[0], x + 8, y + 5); ctx.fillText(lines[1], x + 8, y + 25);
  }

  function drawScale() {
    const target = 110 / V.s;
    const p = Math.pow(10, Math.floor(Math.log10(target)));
    let len = p;
    for (const k of [1, 2, 5, 10]) if (k * p <= target) len = k * p;
    $('scaleBar').style.width = Math.round(len * V.s) + 'px';
    $('scaleTxt').textContent = len >= 1000 ? (len / 1000) + ' km' : len >= 1 ? len + ' m' : (len * 100).toFixed(len * 100 < 1 ? 1 : 0) + ' cm';
    $('northG').setAttribute('transform', 'rotate(' + (-rotTot() * 180 / Math.PI) + ' 18 18)');
  }

  function draw() {
    drawPending = false;
    if (!$('map').classList.contains('on')) return;
    const light = S.theme === 'light';
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.fillStyle = light ? '#ffffff' : '#0f1216';
    ctx.fillRect(0, 0, W, H);
    drawSat(light);
    drawDxf(light);
    if (window.CAD) CAD.drawEnts(light);
    drawAxes(light);
    drawCircles(light);
    drawSegSel(light);
    drawLines(light);
    drawPoints(light);
    if (cenSel) drawCenterSel(light);
    if (AL) drawAlign();
    if (cslide) drawCSlide(light);
    if (osel) drawObjSel(light);
    if (window.CAD) CAD.drawOverlay(light);
    drawMe(light);
    drawMark(light);
    drawScale();
    if (cur && !cur.points.length && !dxf) {
      ctx.fillStyle = light ? '#3d4552' : '#9aa4b2'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = '16px Roboto, sans-serif';
      ctx.fillText('Bấm "Nhập điểm" để mở file tọa độ,', W / 2, H / 2 - 12);
      ctx.fillText('chụp ảnh danh sách điểm hoặc gõ tay', W / 2, H / 2 + 14);
    }
  }

  // ---------- Cử chỉ ----------
  const ptrs = new Map();
  let gest = null, lastTap = null, longT = 0;
  cv.addEventListener('contextmenu', e => e.preventDefault());
  cv.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.button === 2) { if (window.CAD && CAD.active) CAD.enter(); return; }
    try { cv.setPointerCapture(e.pointerId); } catch (er) { }
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t0: performance.now() });
    startGesture();
    if (gest && gest.n === 1) { gest.ptype = e.pointerType; gest.pan = e.pointerType === 'mouse' && e.button === 1; }
    if (window.CAD && CAD.active) { clearTimeout(longT); if (gest && gest.n === 1 && !gest.pan) { gest.cad = CAD.wantsDrag(e.pointerType); if (gest.cad) CAD.dragStart(e.clientX, e.clientY, e.pointerType); } return; }
    if (ptrs.size === 1 && (slide || cslide) && !onDimIcon(e.clientX, e.clientY) && nearStake(e.clientX, e.clientY)) { gest.drag = true; gest.moved = true; clearTimeout(longT); return; }
    if (ptrs.size === 1) {
      clearTimeout(longT);
      const px = e.clientX, py = e.clientY;
      longT = setTimeout(() => {
        if (gest && gest.n === 1 && !gest.moved) {
          const w = s2w(px, py); mark = { E: w[0], N: w[1] }; gest.long = true;
          try { if (hasBridge && Android.vibrate) Android.vibrate(30); } catch (er) { }
          requestDraw();
        }
      }, 550);
    } else clearTimeout(longT);
  });
  function startGesture() {
    const arr = Array.from(ptrs.values());
    if (arr.length === 1) {
      gest = { n: 1, sx: arr[0].x, sy: arr[0].y, cx: V.cx, cy: V.cy, moved: gest && gest.n > 1 ? true : false, long: false, t0: performance.now() };
    } else if (arr.length >= 2) {
      if (window.CAD && CAD.active) CAD.dragAbort();
      const a = arr[0], b = arr[1];
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      gest = { n: 2, d0: Math.hypot(b.x - a.x, b.y - a.y) || 1, ang0: Math.atan2(-(b.y - a.y), b.x - a.x), s0: V.s, rot0: V.rot, anchor: s2w(mx, my), moved: true };
    }
  }
  cv.addEventListener('pointermove', e => {
    if (e.pointerType === 'mouse' && !ptrs.has(e.pointerId)) { if (window.CAD && CAD.active) CAD.hover(e.clientX, e.clientY); return; }
    const p = ptrs.get(e.pointerId); if (!p || !gest) return;
    p.x = e.clientX; p.y = e.clientY;
    if (gest.n === 1 && gest.drag) { dragStake(p.x, p.y); return; }
    if (gest.n === 1 && gest.cad) {
      if (!gest.moved && Math.hypot(p.x - gest.sx, p.y - gest.sy) > (gest.ptype === 'mouse' ? 3 : 8)) gest.moved = true;
      if (gest.moved) CAD.dragMove(gest.sx, gest.sy, p.x, p.y);
      return;
    }
    if (gest.n === 1 && e.pointerType === 'mouse' && window.CAD && CAD.active) CAD.hover(p.x, p.y);
    if (gest.n === 1) {
      const dx = p.x - gest.sx, dy = p.y - gest.sy;
      if (!gest.moved && Math.hypot(dx, dy) > 8) { gest.moved = true; clearTimeout(longT); if (FD.on && FD.follow) { FD.follow = false; fdUpdate(); } }
      if (gest.moved && !gest.long) {
        V.cx = gest.cx; V.cy = gest.cy;
        const a = s2w(gest.sx, gest.sy), b = s2w(p.x, p.y);
        V.cx = gest.cx + (a[0] - b[0]); V.cy = gest.cy + (a[1] - b[1]);
        requestDraw();
      } else if (gest.long) {
        const w = s2w(p.x, p.y); mark = { E: w[0], N: w[1] }; requestDraw();
      }
    } else if (gest.n === 2 && ptrs.size >= 2) {
      const arr = Array.from(ptrs.values()); const a = arr[0], b = arr[1];
      const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      V.s = Math.max(1e-5, Math.min(2000, gest.s0 * d / gest.d0));
      if (S.rotate) {
        const ang = Math.atan2(-(b.y - a.y), b.x - a.x);
        V.rot = gest.rot0 + (ang - gest.ang0);
      }
      // giữ điểm neo dưới tâm hai ngón
      const w = s2w(mx, my);
      V.cx += gest.anchor[0] - w[0]; V.cy += gest.anchor[1] - w[1];
      requestDraw();
    }
  });
  function endPtr(e) {
    const p = ptrs.get(e.pointerId);
    ptrs.delete(e.pointerId);
    clearTimeout(longT);
    if (!p) return;
    if (gest && gest.n === 1 && gest.cad && gest.moved) { CAD.dragEnd(gest.sx, gest.sy, p.x, p.y, e.type === 'pointerup'); gest = null; if (ptrs.size > 0) startGesture(); return; }
    if (gest && gest.n === 1 && ptrs.size === 0 && !gest.moved && !gest.long && e.type === 'pointerup') {
      const now = performance.now();
      if (window.CAD && CAD.active) { lastTap = null; tapAt(p.x, p.y, e.pointerType); }
      else if (lastTap && now - lastTap.t < 300 && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 30 && !((slide || cslide) && (onDimIcon(p.x, p.y) || dimRects.some(r => p.x >= r.x0 && p.x <= r.x1 && p.y >= r.y0 && p.y <= r.y1)))) {
        zoomAt(p.x, p.y, 2); lastTap = null;
      } else {
        lastTap = { t: now, x: p.x, y: p.y };
        tapAt(p.x, p.y);
      }
    }
    if (gest && gest.moved) lastTap = null;
    if (ptrs.size > 0) startGesture(); else { gest = null; if (cur) saveSoon(); }
  }
  cv.addEventListener('pointerup', endPtr);
  cv.addEventListener('pointercancel', endPtr);
  cv.addEventListener('wheel', e => { e.preventDefault(); zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.25 : 0.8); }, { passive: false });
  function zoomAt(x, y, k) {
    const a = s2w(x, y);
    V.s = Math.max(1e-5, Math.min(2000, V.s * k));
    const b = s2w(x, y);
    V.cx += a[0] - b[0]; V.cy += a[1] - b[1];
    requestDraw();
  }
  function tapAt(x, y, ptype) {
    if (mark) { mark = null; requestDraw(); }
    if (!cur) return;
    if (window.CAD && CAD.active) { CAD.tap(x, y, ptype || 'touch'); return; }
    if (AL) { alTap(x, y); return; }
    if (!tapCircle && !joinMode && !slide && !cslide && !slidePickOn && sel < 0) {
      const rc = hitRadius(x, y);
      if (rc && nearestPointIdx(x, y) < 0) { cenSel = cenSel === rc.id ? null : rc.id; requestDraw(); return; }
    }
    if (cenSel) { cenSel = null; requestDraw(); }
    if (segPick) { segPickTap(x, y); return; }
    if (tapCircle) { tapOnCircle(x, y); return; }
    if (joinMode) { joinTap(x, y); return; }
    if (slide) { slideTap(x, y); return; }
    if (cslide) { cslideTap(x, y); return; }
    if (slidePickOn) {
      const hit = hitAny(x, y, true);
      if (hit) { slidePickOn = false; startFromHit(hit, x, y); }
      else toast('Chạm đúng vào nét cần trượt', 1200);
      return;
    }
    // chạm vào nét: chọn nét, hiện nút Xóa, Trượt điểm, Đo dài
    if (sel < 0 && nearestPointIdx(x, y) < 0) { const hit = hitAny(x, y, false); if (hit) { objSelect(hit, x, y); return; } }
    if (osel) { objSelClear(); return; }
    let best = -1, bd = 30;
    for (let i = 0; i < cur.points.length; i++) {
      const q = w2s(cur.points[i].E, cur.points[i].N);
      const d = Math.hypot(q[0] - x, q[1] - y);
      if (d < bd) { bd = d; best = i; }
    }
    if (best >= 0) select(best); else if (sel >= 0) select(-1);
  }

  $('north').onclick = () => {
    if (FD.on) { FD.northUp = !FD.northUp; if (FD.northUp) V.rot = -(LT ? LT.phi : 0); toast(FD.northUp ? 'Hướng Bắc lên trên. Chạm lần nữa để bản đồ xoay theo hướng cầm máy.' : 'Bản đồ xoay theo hướng cầm máy', 2200); fdUpdate(); return; }
    V.rot = 0; requestDraw(); if (S.rotate) toast('Đã quay về hướng Bắc lên trên');
  };
  $('btnFit').onclick = () => { fitAll(); };
  $('btnAxes').onclick = () => { S.axes = !S.axes; saveSettings(); updateAxesBtn(); requestDraw(); toast(S.axes ? 'Hiện trục chữ thập' : 'Ẩn trục chữ thập', 1200); };
  function updateAxesBtn() {
    const b = $('btnAxes');
    b.style.display = LT ? 'flex' : 'none';
    b.classList.toggle('on', !!S.axes);
    b.style.color = S.axes ? '#111' : '#7a828e';
  }

  // ---------- Thông tin điểm ----------
  function select(i, center) {
    if (FD.on && FD.me && i >= 0) return;
    if (FD.on && i >= 0) { const p = cur.points[i]; if (p && p.name !== FD.name) { if (isVnPt(p)) { FD.name = p.name; FD.arrived = false; FD.fitted = false; toast('Đổi sang tìm điểm ' + p.name, 1400); fdUpdate(); } } return; }
    if (i >= 0 && sel >= 0 && i !== sel) prevSel = sel;
    if (i < 0 && sel >= 0) prevSel = sel;
    sel = i;
    if (i >= 0 && center) centerOn(cur.points[i], 20);
    updateInfo();
    requestDraw();
  }
  function updateInfo() {
    const box = $('info');
    if (!cur || sel < 0 || sel >= cur.points.length) {
      box.classList.remove('on'); $('bottom').style.display = (tapCircle || joinMode || slide || cslide || FD.on) ? 'none' : 'flex';
      $('scale').style.bottom = FD.on ? ($('findBar').offsetHeight + 18) + 'px' : 'calc(84px + env(safe-area-inset-bottom))';
      return;
    }
    const p = cur.points[sel];
    $('infoName').textContent = p.name;
    const dp = disp(p);
    $('iN').textContent = fmt(dp.N); $('iE').textContent = fmt(dp.E); $('iZ').textContent = fmt(dp.Z);
    $('iOrig').textContent = LT ? 'Hệ gốc: N ' + fmt(p.N) + ' · E ' + fmt(p.E) : '';
    $('iOrig').style.display = LT ? 'block' : 'none';
    const cp = cropOf(p.name);
    $('iCropBox').style.display = cp ? 'block' : 'none';
    if (cp && $('iCrop').getAttribute('src') !== cp) $('iCrop').src = cp;
    $('infoDot').style.background = p.d ? 'var(--green)' : 'var(--red)';
    $('infoDot').title = p.d ? 'Đã bố trí' : 'Chưa làm';
    const b = $('iDone');
    b.textContent = p.d ? '↺ Bỏ bố trí' : '✓ Đã bố trí';
    b.className = 'btn ' + (p.d ? '' : 'ok');
    let dist = '';
    if (prevSel >= 0 && prevSel < cur.points.length && prevSel !== sel) {
      const q = cur.points[prevSel];
      const dd = Math.hypot(p.E - q.E, p.N - q.N);
      dist = 'Cách ' + q.name + ': ' + fmt(dd) + ' m' + (p.Z != null && q.Z != null ? ' · chênh cao ' + (p.Z - q.Z >= 0 ? '+' : '') + fmt(p.Z - q.Z) + ' m' : '');
    }
    $('infoDist').textContent = dist || ('Điểm ' + (sel + 1) + '/' + cur.points.length);
    $('iLock').innerHTML = p.lk ? '🔒 Khóa' : '🔓 Mở';
    $('iLock').title = p.lk ? 'Đang khóa: không xóa, không sửa được. Chạm để mở khóa' : 'Đang mở. Chạm để khóa';
    $('iLock').classList.toggle('lk', !!p.lk);
    $('iDel').classList.toggle('dis', !!p.lk);
    $('iState').textContent = p.d ? '✓ Đã bố trí' : 'Chưa bố trí';
    $('iState').className = p.d ? 'yes' : 'no';
    box.classList.toggle('big', !!S.infoBig);
    $('infoMoreBtn').textContent = S.infoBig ? '˅ Thu gọn' : '˄ Xem thêm';
    box.classList.add('on'); $('bottom').style.display = 'none';
    fitNE();
    $('scale').style.bottom = (box.offsetHeight + 8) + 'px';
  }
  // Bảng điểm: gọn mặc định, chạm hoặc vuốt lên để xem thêm
  function setInfoBig(v) { if (!!S.infoBig === v) return; S.infoBig = v; saveSettings(); updateInfo(); }
  $('infoGrab').onclick = () => setInfoBig(!S.infoBig);
  $('infoMoreBtn').onclick = () => setInfoBig(!S.infoBig);
  // co chữ N, E cho vừa ô, luôn hiện đủ số
  function fitNE() {
    for (const id of ['iN', 'iE']) {
      const sp = $(id), box = sp.parentElement;
      let fs = 17; sp.style.fontSize = fs + 'px';
      while (fs > 11 && box.scrollWidth > box.clientWidth + 0.5) { fs -= 0.5; sp.style.fontSize = fs + 'px'; }
    }
  }
  window.addEventListener('resize', () => { if ($('info').classList.contains('on')) fitNE(); });
  (function () {
    let y0 = null;
    $('info').addEventListener('pointerdown', e => { if (e.target.closest('button,input,select,img')) { y0 = null; return; } y0 = e.clientY; });
    $('info').addEventListener('pointerup', e => { if (y0 == null) return; const dy = e.clientY - y0; y0 = null; if (dy < -30) setInfoBig(true); else if (dy > 30) { if (S.infoBig) setInfoBig(false); else select(-1); } });
  })();
  // Cột nút bên phải: thu vào cạnh màn hình
  function updateSide() { $('side').classList.toggle('hid', !!S.sideHid); $('sideTog').textContent = S.sideHid ? '‹' : '›'; $('sideTog').title = S.sideHid ? 'Hiện các nút' : 'Thu gọn các nút'; }
  $('sideTog').onclick = () => { S.sideHid = !S.sideHid; saveSettings(); updateSide(); };
  updateSide();
  $('infoClose').onclick = () => select(-1);
  $('iFind').onclick = () => { if (sel >= 0) startFind(sel); };
  $('iSend').onclick = () => { const p = cur.points[sel]; if (p) openSend([p]); };
  // Xóa điểm, có Hoàn tác vài giây
  let undoT = 0, lastDel = null;
  function lockedMsg(p) { toast('Điểm ' + p.name + ' đang khóa. Mở khóa (🔒) rồi mới sửa hoặc xóa được', 2200); }
  function deleteSelected() {
    const p = cur.points[sel]; if (!p) return;
    if (p.lk) { lockedMsg(p); return; }
    const f = cur.file;
    const wasRef = cur.local && cur.local.on && (cur.local.o === p.name || cur.local.d === p.name);
    lastDel = { fileId: cur.fileId, index: sel, point: p, localOn: wasRef };
    cur.points.splice(sel, 1); sel = -1; prevSel = -1;
    afterPointsChanged();
    showUndo('Đã xóa điểm ' + p.name + (wasRef ? ' (là điểm của hệ giả định, đã về hệ gốc)' : ''), 6000);
    try { if (hasBridge && Android.vibrate) Android.vibrate(30); } catch (e) { }
  }
  $('iDel').onclick = deleteSelected;
  $('iLock').onclick = () => {
    const p = cur.points[sel]; if (!p) return;
    p.lk = p.lk ? 0 : 1; toast(p.lk ? 'Đã khóa điểm ' + p.name + ': không xóa, không sửa được' : 'Đã mở khóa điểm ' + p.name, 1500);
    afterPointsChanged();
  };
  $('iHide').onclick = () => {
    const p = cur.points[sel]; if (!p) return;
    p.h = 1; const i = sel; select(-1); afterPointsChanged();
    lastDel = { fileId: cur.fileId, unhide: p };
    showUndo('Đã ẩn điểm ' + p.name + '. Hiện lại trong Danh sách điểm', 6000);
  };
  // thông báo có Hoàn tác: luôn ở phía trên, dưới khung tên công trình và dòng chọn file
  function showUndo(text, ms) {
    const sn = $('snack');
    $('snackTxt').textContent = text;
    sn.classList.add('on'); sn.style.bottom = 'auto'; $('toast').style.display = 'none';
    const fb = $('fileBar'), mt = $('mapTop'), sh = [...document.querySelectorAll('.sheet.on')].pop();
    const ref = sh ? sh.querySelector('.top') || sh : fb && fb.offsetParent && fb.style.display !== 'none' ? fb : mt;
    const r = ref ? ref.getBoundingClientRect() : { bottom: 60 };
    sn.style.top = Math.round(r.bottom + 6) + 'px';
    clearTimeout(undoT); undoT = setTimeout(() => { sn.classList.remove('on'); lastDel = null; }, ms || 6000);
  }
  $('snackUndo').onclick = () => {
    clearTimeout(undoT); $('snack').classList.remove('on');
    const d = lastDel; lastDel = null; if (!d) return;
    if (d.sendLog) { if (cur && cur.id === d.pid) { cur.meta.sendLog = d.sendLog; saveProjects(); if ($('tsend').classList.contains('on')) renderSend(); toast('Đã lấy lại lịch sử gửi', 1400); } return; }
    if (d.libDel) { LIB.push(d.libDel); libSave(); if (LP.kind) renderLibPick(); toast('Đã lấy lại ' + d.libDel.name, 1400); return; }
    if (!cur) return;
    if (d.cadDel) { CAD.restoreEnt(d.cadDel.e, d.cadDel.i); requestDraw(); toast('Đã lấy lại nét vẽ', 1400); return; }
    if (d.cirDel) { const f0 = cur.files.find(x => x.id === d.fileId); if (f0) { f0.circles = f0.circles || []; f0.circles.splice(Math.min(d.index, f0.circles.length), 0, d.cirDel); saveProject(); requestDraw(); toast('Đã lấy lại ' + d.cirDel.name, 1400); } return; }
    if (d.ptEdit) { const f0 = cur.files.find(x => x.id === d.fileId); const p = f0 && f0.points.find(q => q === d.ptEdit.p); if (p) { Object.assign(p, d.ptEdit.old); if (cur.local && d.ptEdit.loc) Object.assign(cur.local, d.ptEdit.loc); afterPointsChanged(); toast('Đã trả lại điểm ' + p.name + ' như trước', 1500); } return; }
    if (d.dxfPrev) { alRevert(d.dxfPrev); return; }
    if (d.unhide) { d.unhide.h = 0; afterPointsChanged(); toast('Đã hiện lại điểm ' + d.unhide.name, 1400); return; }
    if (d.bulk) { const f0 = cur.files.find(x => x.id === d.fileId); if (f0) { f0.points = JSON.parse(d.bulk); sel = -1; prevSel = -1; afterPointsChanged(); toast('Đã trả lại như trước', 1400); } return; }
    if (d.ptsBefore) { const f0 = cur.files.find(x => x.id === d.fileId); if (f0) { f0.points = JSON.parse(d.ptsBefore); afterPointsChanged(); toast('Đã trả lại các điểm như trước khi chia', 1600); } return; }
    const f = cur.files.find(x => x.id === d.fileId); if (!f) return;
    if (d.cid) {
      const c = (f.circles || []).find(x => x.id === d.cid); if (!c) return;
      c.cut = d.prevCut; saveProject(); updateModeBar(); requestDraw(); toast('Đã lấy lại khúc cung', 1500); return;
    }
    if (d.line) {
      f.lines = f.lines || []; f.lines.splice(Math.min(d.index, f.lines.length), 0, d.line);
      if (cur.fileId !== d.fileId) { cur.fileId = d.fileId; updateFileBar(); afterPointsChanged(); }
      saveProject(); requestDraw(); toast('Đã lấy lại đường nối', 1500); return;
    }
    f.points.splice(Math.min(d.index, f.points.length), 0, d.point);
    if (d.localOn && f.local) f.local.on = true;
    if (cur.fileId !== d.fileId) { cur.fileId = d.fileId; updateFileBar(); }
    afterPointsChanged();
    select(Math.min(d.index, f.points.length - 1));
    toast('Đã lấy lại điểm ' + d.point.name, 1500);
  };
  $('infoMenu').onclick = async () => {
    const p = cur.points[sel]; if (!p) return;
    const v = await dialog('Điểm ' + p.name, '', [{ t: 'Sửa điểm', v: 'edit', cls: 'pri' }, { t: 'Đóng', v: null }]);
    if (v === 'edit') openPointForm(sel);
    else if (v === 'del') {
      deleteSelected();
    }
  };
  $('iDone').onclick = () => {
    const p = cur.points[sel]; if (!p) return;
    p.d = p.d ? 0 : 1; p.t = p.d ? Date.now() : 0;
    try { if (hasBridge && Android.vibrate) Android.vibrate(20); } catch (e) { }
    updateCount(); updateInfo(); requestDraw(); saveSoon();
  };
  function stepSel(k) { const n = cur.points.length; if (!n) return; let i = sel; for (let t = 0; t < n; t++) { i = (i + k + n) % n; if (!cur.points[i].h) { select(i, true); return; } } }
  $('iPrev').onclick = () => stepSel(-1);
  $('iNext').onclick = () => stepSel(1);

  // ---------- Danh sách điểm ----------
  let lsFilter = 'all', lsPick = null;   // lsPick: Set các điểm đang tích khi Chọn nhiều
  const IC = {
    lk: '<svg viewBox="0 0 24 24" width="22" height="22"><rect x="5" y="10.5" width="14" height="10" rx="2" fill="#ff453a"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" fill="none" stroke="#ff453a" stroke-width="2.4"/><circle cx="12" cy="15.3" r="1.6" fill="#fff"/></svg>',
    ul: '<svg viewBox="0 0 24 24" width="22" height="22"><rect x="5" y="10.5" width="14" height="10" rx="2" fill="#30d158"/><path d="M8 10.5V7.5a4 4 0 0 1 7.6-1.7" fill="none" stroke="#30d158" stroke-width="2.4"/><circle cx="12" cy="15.3" r="1.6" fill="#fff"/></svg>',
    eye: '<svg viewBox="0 0 24 24" width="22" height="22"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3.2" fill="currentColor"/></svg>',
    eyeOff: '<svg viewBox="0 0 24 24" width="22" height="22"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="2" opacity=".55"/><circle cx="12" cy="12" r="3.2" fill="currentColor" opacity=".55"/><path d="M4 20L20 4" stroke="#ff453a" stroke-width="2.6" stroke-linecap="round"/></svg>',
    del: '<svg viewBox="0 0 24 24" width="22" height="22"><path d="M5 7h14M10 4h4M7 7l1 13h8l1-13" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/><path d="M10.5 10.5v6M13.5 10.5v6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'
  };
  function openList(filter) {
    if (!cur) return;
    $('lsQ').value = ''; $('lsTitle').textContent = cur.file ? cur.file.name : 'Danh sách điểm';
    lsFilter = filter || 'all'; setSeg($('lsF'), lsFilter); lsPick = null;
    renderList(); openSheet('ls');
  }
  $('btnList').onclick = () => openList('all');
  $('lsQ').addEventListener('input', renderList);
  $('lsF').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    lsFilter = b.dataset.v;
    $('lsF').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    renderList();
  });
  function lsShown() {
    const q = $('lsQ').value.trim().toLowerCase(), out = [];
    cur.points.forEach((p, i) => {
      if (lsFilter === 'todo' && p.d) return;
      if (lsFilter === 'done' && !p.d) return;
      if (lsFilter === 'hid' && !p.h) return;
      if (q && p.name.toLowerCase().indexOf(q) < 0) return;
      out.push(i);
    });
    return out;
  }
  function renderList() {
    const idx = lsShown(), out = [];
    const nh = cur.points.filter(p => p.h).length;
    $('lsF').querySelector('[data-v="hid"]').textContent = 'Đang ẩn' + (nh ? ' (' + nh + ')' : '');
    for (const i of idx) {
      if (out.length >= 600) break;
      const p = cur.points[i], dp = disp(p);
      out.push('<div class="pr' + (p.h ? ' hid' : '') + (lsPick && lsPick.has(p) ? ' pk' : '') + '" data-i="' + i + '">' +
        (lsPick ? '<span class="ck">' + (lsPick.has(p) ? '✓' : '') + '</span>' : '') +
        '<span class="dot" style="background:' + (p.d ? 'var(--green)' : 'var(--red)') + '"></span><span class="nm">' + esc(p.name) + '</span>' +
        (lsPick ? '' : '<span class="acts"><button class="ia" data-a="lk" title="' + (p.lk ? 'Đang khóa, chạm để mở' : 'Đang mở, chạm để khóa') + '">' + (p.lk ? IC.lk : IC.ul) + '</button>' +
          '<button class="ia" data-a="h" title="' + (p.h ? 'Đang ẩn, chạm để hiện' : 'Đang hiện, chạm để ẩn') + '">' + (p.h ? IC.eyeOff : IC.eye) + '</button>' +
          '<button class="ia' + (p.lk ? ' dis' : '') + '" data-a="del" title="Xóa điểm">' + IC.del + '</button></span>') +
        '<span class="cc">N ' + fmt(dp.N) + '<br>E ' + fmt(dp.E) + (dp.Z != null ? ' · Z ' + fmt(dp.Z) : '') + '</span></div>');
    }
    $('lsBody').innerHTML = out.join('') + (idx.length > out.length ? '<div class="empty">Còn ' + (idx.length - out.length) + ' điểm nữa, gõ tên để tìm.</div>' : '') +
      (!idx.length ? '<div class="empty">' + (lsFilter === 'hid' ? 'Không có điểm nào đang ẩn.' : 'Không có điểm nào.') + '</div>' : '');
    renderPickBar(idx);
  }
  function renderPickBar(idx) {
    const bar = $('lsPick');
    if (!lsPick) { bar.style.display = 'none'; $('lsAll').style.display = 'none'; return; }
    for (const p of [...lsPick]) if (!cur.points.includes(p)) lsPick.delete(p);
    idx = idx || lsShown();
    const allOn = idx.length && idx.every(i => lsPick.has(cur.points[i]));
    $('lsAll').style.display = 'flex';
    $('lsAll').innerHTML = '<span class="ck">' + (allOn ? '✓' : '') + '</span><span>Chọn tất cả (' + idx.length + ' điểm đang lọc)</span><b>Đã chọn ' + lsPick.size + '</b>';
    bar.style.display = 'grid';
    bar.querySelectorAll('button[data-b]').forEach(b => { if (b.dataset.b !== 'done') b.disabled = !lsPick.size; });
  }
  $('lsAll').onclick = () => {
    if (!lsPick) return;
    const idx = lsShown(), allOn = idx.length && idx.every(i => lsPick.has(cur.points[i]));
    for (const i of idx) { if (allOn) lsPick.delete(cur.points[i]); else lsPick.add(cur.points[i]); }
    renderList();
  };
  function bulkSnack(msg, before) {
    lastDel = { fileId: cur.fileId, bulk: before };
    showUndo(msg, 7000);
  }
  $('lsPick').addEventListener('click', async e => {
    const b = e.target.closest('button[data-b]'); if (!b || !lsPick) return;
    const act = b.dataset.b, L = cur.points.filter(p => lsPick.has(p));
    if (act === 'done') { lsPick = null; renderList(); return; }
    if (!L.length) return;
    const before = JSON.stringify(cur.points);
    if (act === 'del') {
      const ok = L.filter(p => !p.lk), skip = L.length - ok.length;
      if (!ok.length) { toast('Cả ' + L.length + ' điểm đã chọn đều đang khóa, không xóa điểm nào', 2200); return; }
      if (!(await confirmDlg('Xóa ' + ok.length + ' điểm?', (skip ? 'Bỏ qua ' + skip + ' điểm đang khóa. ' : '') + 'Có Hoàn tác vài giây sau khi xóa.', 'Xóa', true))) return;
      const ds = new Set(ok); const keep = cur.points.filter(p => !ds.has(p)); cur.points.length = 0; cur.points.push(...keep);
      for (const p of ok) lsPick.delete(p);
      sel = -1; prevSel = -1; afterPointsChanged();
      bulkSnack('Đã xóa ' + ok.length + ' điểm' + (skip ? ', bỏ qua ' + skip + ' điểm đang khóa' : ''), before);
    } else if (act === 'h' || act === 'show') {
      L.forEach(p => { p.h = act === 'h' ? 1 : 0; }); if (sel >= 0 && cur.points[sel] && cur.points[sel].h) sel = -1;
      afterPointsChanged(); bulkSnack((act === 'h' ? 'Đã ẩn ' : 'Đã hiện ') + L.length + ' điểm', before);
    } else if (act === 'lk' || act === 'ul') {
      L.forEach(p => { p.lk = act === 'lk' ? 1 : 0; });
      afterPointsChanged(); toast((act === 'lk' ? 'Đã khóa ' : 'Đã mở khóa ') + L.length + ' điểm', 1500);
    } else if (act === 'exp') { exportCsv(L); }
    else if (act === 'send') { openSend(L); }
  });
  $('lsBody').addEventListener('click', async e => {
    const r = e.target.closest('.pr'); if (!r) return;
    const i = +r.dataset.i, p = cur.points[i]; if (!p) return;
    if (lsPick) { if (lsPick.has(p)) lsPick.delete(p); else lsPick.add(p); renderList(); return; }
    const a = e.target.closest('button.ia');
    if (a) {
      const act = a.dataset.a;
      if (act === 'lk') { p.lk = p.lk ? 0 : 1; afterPointsChanged(); toast(p.lk ? 'Đã khóa ' + p.name : 'Đã mở khóa ' + p.name, 1200); }
      else if (act === 'h') { p.h = p.h ? 0 : 1; if (p.h && sel === i) sel = -1; afterPointsChanged(); toast(p.h ? 'Đã ẩn ' + p.name + ' trên bản đồ' : 'Đã hiện lại ' + p.name, 1200); }
      else if (act === 'del') {
        if (p.lk) { lockedMsg(p); return; }
        if (!(await confirmDlg('Xóa điểm ' + p.name + '?', 'Có Hoàn tác vài giây sau khi xóa.', 'Xóa', true))) return;
        const before = JSON.stringify(cur.points);
        cur.points.splice(cur.points.indexOf(p), 1); sel = -1; prevSel = -1; afterPointsChanged();
        bulkSnack('Đã xóa điểm ' + p.name, before);
      }
      return;
    }
    if (p.h) { toast('Điểm ' + p.name + ' đang ẩn. Chạm con mắt để hiện lại', 1800); return; }
    if (!isTab()) closeSheet('ls'); select(i, true); if (isTab()) requestDraw();
  });
  $('lsMenu').onclick = async () => {
    const v = await dialog('Danh sách điểm', '', [{ t: lsPick ? 'Thôi chọn nhiều' : 'Chọn nhiều', v: 'pick', cls: 'pri' }, { t: 'Xuất và chia sẻ file', v: 'csv' }, { t: 'Bỏ đánh dấu tất cả', v: 'reset' }, { t: 'Xóa tất cả điểm', v: 'clear', cls: 'danger' }, { t: 'Đóng', v: null }]);
    if (v === 'pick') { lsPick = lsPick ? null : new Set(); renderList(); return; }
    if (v === 'csv') { exportCsv(); return; }
    if (v === 'reset') {
      if (await confirmDlg('Bỏ đánh dấu tất cả?', 'Mọi điểm sẽ trở về "chưa bố trí".', 'Bỏ đánh dấu')) {
        cur.points.forEach(p => { p.d = 0; p.t = 0; }); afterPointsChanged();
      }
    } else if (v === 'clear') {
      const nl = cur.points.filter(p => p.lk).length, n = cur.points.length - nl;
      if (!n) { toast('Tất cả ' + nl + ' điểm đều đang khóa, không xóa điểm nào', 2200); return; }
      if (await confirmDlg('Xóa ' + (nl ? n + ' điểm không khóa?' : 'tất cả điểm?'), 'Xóa ' + n + ' điểm của file này' + (nl ? ', giữ lại ' + nl + ' điểm đang khóa' : '') + '. Bản vẽ nền vẫn giữ.', 'Xóa', true)) {
        const before = JSON.stringify(cur.points);
        const keep = cur.points.filter(p => p.lk); cur.points.length = 0; cur.points.push(...keep);
        sel = -1; prevSel = -1; afterPointsChanged();
        bulkSnack('Đã xóa ' + n + ' điểm' + (nl ? ', giữ lại ' + nl + ' điểm đang khóa' : ''), before);
      }
    }
  };
  // dòng nhỏ "N điểm đang ẩn" trên bản đồ
  function updateHidChip() {
    const n = cur ? cur.points.filter(p => p.h).length : 0;
    const el = $('hidChip'); el.style.display = n ? '' : 'none'; el.textContent = '👁 ' + n + ' điểm đang ẩn';
  }
  $('hidChip').onclick = () => openList('hid');
  function afterPointsChanged() { refreshLocal(); updateCount(); updateHidChip(); updateFileBar(); updateInfo(); if ($('ls').classList.contains('on')) renderList(); saveProject(); requestDraw(); }

  // ---------- Chọn file ----------
  let pickCb = null;
  $('filePick').addEventListener('change', () => {
    const f = $('filePick').files[0];
    $('filePick').value = '';
    if (f && pickCb) { const cb = pickCb; pickCb = null; cb(f); }
  });
  function pickFile(cb) { pickCb = cb; $('filePick').click(); }
  async function readFile(f) { return new Uint8Array(await f.arrayBuffer()); }

  function pickTable() { pickFile(async f => { try { const u8 = await readFile(f); await openAnyFile(f.name, u8, f.type); libAdd(f.name, u8); } catch (e) { busy(false); dialog('Không đọc được file', String(e.message || e), [{ t: 'Đóng' }]); } }); }
  $('btnImport').onclick = () => { $('inpNote').textContent = cur && cur.file ? 'Điểm mới sẽ vào file đang mở "' + cur.file.name + '", hoặc tạo file riêng khi nạp từ file, ảnh chụp, PDF.' : ''; openSheet('inp'); };
  $('inHand').onclick = () => { closeSheet('inp'); openPointForm(-1); };
  $('inFile').onclick = () => openLibPick('pts');
  $('inPhoto').onclick = () => openLibPick('img');
  $('inPdf').onclick = () => openLibPick('pdf');
  $('inDxf').onclick = () => openLibPick('dxf');
  $('inWifi').onclick = () => { closeSheet('inp'); openWifi(); };
  // mở file bất kỳ: PDF và ảnh đi đường đọc chữ, còn lại như file bảng
  function isPdf(name, u8) { return /\.pdf$/i.test(name) || (u8[0] === 0x25 && u8[1] === 0x50 && u8[2] === 0x44 && u8[3] === 0x46); }
  function isImg(name, u8, mime) { return /^image\//.test(mime || '') || /\.(jpe?g|png|webp|heic|heif|bmp)$/i.test(name) || (u8[0] === 0xff && u8[1] === 0xd8) || (u8[0] === 0x89 && u8[1] === 0x50); }
  async function openAnyFile(name, u8, mime) {
    if (isBackup(u8)) return restoreFromBytes(name, u8);
    if (isPdf(name, u8)) return importPdf(name, u8);
    if (isImg(name, u8, mime)) { openOcr(); addOcrPages([new Blob([u8], { type: mime || 'image/jpeg' })]); return; }
    return startImport(name, u8);
  }
  function pickDxf() { pickFile(async f => { try { const u8 = await readFile(f); await importDxf(f.name, u8); renderBg(); libAdd(f.name, u8); } catch (e) { busy(false); dialog('Không đọc được bản vẽ', String(e.message || e), [{ t: 'Đóng' }]); } }); }

  // ---------- Thư viện file: mỗi file nạp vào được lưu một bản trong app, lần sau mở lại ngay ----------
  const LIB_MAX = 60 * 1048576;
  const LIBMEM = {};   // khi chạy ngoài app (thử trên máy tính)
  let LIB = [];
  try { LIB = JSON.parse(Store.get('lib') || '[]'); if (!Array.isArray(LIB)) LIB = []; } catch (e) { LIB = []; }
  (function libCheck() {   // bỏ các mục mà file không còn
    if (!hasBridge || !Android.libList) return;
    try {
      const have = {}; for (const f of JSON.parse(Android.libList())) have[f.id] = f.size;
      const keep = LIB.filter(e => have[e.id] != null);
      for (const id in have) if (!LIB.some(e => e.id === id)) { try { Android.libDelete(id); } catch (er) { } }
      if (keep.length !== LIB.length) { LIB = keep; libSave(); }
    } catch (e) { }
  })();
  function libSave() { Store.set('lib', JSON.stringify(LIB)); }
  function fmtSize(n) { return n >= 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
  function libKind(name, u8) {
    const ext = (name.match(/\.([A-Za-z0-9]{1,5})$/) || [, ''])[1].toUpperCase();
    if (u8 && PD.isDwg(u8)) return 'DWG';
    return ext || 'FILE';
  }
  function b64chunk(u8) { let s2 = ''; for (let i = 0; i < u8.length; i += 32768) s2 += String.fromCharCode.apply(null, u8.subarray(i, i + 32768)); return btoa(s2); }
  function libAdd(name, u8) {
    try {
      if (!u8 || !u8.length || u8.length > LIB_MAX || isBackup(u8)) return;
      name = String(name || 'file').replace(/^.*[\\/]/, '');
      const now = Date.now();
      const same = LIB.find(e => e.name === name && e.size === u8.length);
      if (same) { same.used = now; libSave(); return; }
      const id = 'f' + now.toString(36) + Math.floor(Math.random() * 1e6).toString(36);
      if (hasBridge && Android.libWrite) {
        const CH = 786432;
        for (let i = 0; i < u8.length; i += CH) if (!Android.libWrite(id, b64chunk(u8.subarray(i, i + CH)), i > 0)) { try { Android.libDelete(id); } catch (e) { } return; }
      } else LIBMEM[id] = u8.slice();
      const ent = { id, name, size: u8.length, kind: libKind(name, u8), added: now, used: now };
      LIB.push(ent); libSave();
      if (libGroup(ent) === 'img') libThumb(ent, u8);
    } catch (e) { }
  }
  async function libRead(id) {
    if (!hasBridge || !Android.libWrite) { if (LIBMEM[id]) return LIBMEM[id]; throw new Error('Không tìm thấy file đã lưu.'); }
    const res = await fetch('/__lib/' + id, { cache: 'no-store' });
    if (!res.ok) throw new Error('Không tìm thấy file đã lưu, có thể đã bị xóa.');
    return new Uint8Array(await res.arrayBuffer());
  }
  // mỗi mục nhập chỉ hiện loại file của mục đó
  const LIBK = {
    pts: { title: 'Danh sách điểm đã lưu', add: 'Chọn file Excel, CSV, TXT từ máy', re: /\.(csv|txt|tsv|xlsx|xls)$/i, empty: 'Chưa có file Excel, CSV, TXT nào lưu trong app. Bấm ＋ để chọn từ máy.' },
    dxf: { title: 'Bản vẽ đã lưu', add: 'Chọn bản vẽ DXF, DWG từ máy', re: /\.(dxf|dwg)$/i, empty: 'Chưa có bản vẽ DXF, DWG nào lưu trong app. Bấm ＋ để chọn từ máy.' },
    pdf: { title: 'PDF đã lưu', add: 'Chọn file PDF từ máy', re: /\.pdf$/i, empty: 'Chưa có file PDF nào lưu trong app. Bấm ＋ để chọn từ máy.' },
    img: { title: 'Ảnh danh sách điểm đã lưu', add: 'Chụp hoặc chọn ảnh mới', re: /\.(jpe?g|png|webp|heic|heif|bmp|gif)$/i, empty: 'Chưa có ảnh nào lưu trong app. Bấm ＋ để chụp trang danh sách điểm.' }
  };
  const LP = { kind: null };
  function libGroup(e) { for (const k in LIBK) if (LIBK[k].re.test(e.name)) return k; if (e.kind === 'DWG') return 'dxf'; return 'other'; }
  function fmtDate(t) { const d = new Date(t); const p2 = n => String(n).padStart(2, '0'); return p2(d.getDate()) + '/' + p2(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()); }
  function openLibPick(kind) {
    LP.kind = kind; const K = LIBK[kind];
    $('lpTitle').textContent = K.title; $('lpAddT').textContent = K.add;
    renderLibPick(); openSheet('libPick');
  }
  function renderLibPick() {
    const K = LIBK[LP.kind]; if (!K) return;
    const list = LIB.filter(e => libGroup(e) === LP.kind).sort((a, b) => (b.used || 0) - (a.used || 0));
    const total = list.reduce((a, e) => a + (e.size || 0), 0);
    $('libTotal').textContent = list.length ? list.length + ' file · ' + fmtSize(total) : '';
    $('lpHead').parentNode.style.display = list.length ? '' : 'none';
    $('lpEmpty').style.display = list.length ? 'none' : 'block'; $('lpEmpty').textContent = K.empty;
    $('libList').innerHTML = list.map(e => '<div class="libRow" data-id="' + esc(e.id) + '">' + (e.thumb ? '<img class="lth" src="' + esc(e.thumb) + '" alt="">' : '') +
      '<button class="lm" data-act="open"><span class="ln">' + esc(e.name) + '</span><span class="lt"><span class="lk">' + esc(e.kind || '') + '</span>Dùng ' + fmtDate(e.used || e.added) + ' · ' + fmtSize(e.size) + '</span></button>' +
      '<button class="lb" data-act="ren" title="Đổi tên">✎</button><button class="lb del" data-act="del" title="Xóa">🗑</button></div>').join('');
  }
  function renderLib() { if (LP.kind) renderLibPick(); }
  $('lpAdd').onclick = () => {
    const k = LP.kind; closeSheet('libPick'); closeSheet('inp');
    if (k === 'pts') pickTable(); else if (k === 'pdf') pickPdf(); else if (k === 'dxf') pickDxf(); else if (k === 'img') openOcr();
  };
  // ảnh nhỏ cho file ảnh (hiện cạnh tên)
  async function libThumb(e, u8) {
    try {
      const bmp = await createImageBitmap(new Blob([u8]));
      const k = 96 / Math.max(bmp.width, bmp.height), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      e.thumb = c.toDataURL('image/jpeg', 0.7); libSave(); renderLib();
    } catch (er) { }
  }
  $('libList').addEventListener('click', async ev => {
    const b = ev.target.closest('[data-act]'); if (!b) return;
    const row = b.closest('.libRow'); const e = LIB.find(x => x.id === row.dataset.id); if (!e) return;
    const act = b.dataset.act;
    if (act === 'ren') {
      const dot = e.name.match(/\.[A-Za-z0-9]{1,5}$/), ext = dot ? dot[0] : '';
      const v = await dialog('Đổi tên file', '', [{ t: 'Hủy', v: null }, { t: 'Lưu', v: '__input', cls: 'pri' }], ext ? e.name.slice(0, -ext.length) : e.name);
      if (v == null) return;
      let nm = String(v).trim().replace(/[\\/:*?"<>|]/g, '_'); if (!nm) return;
      if (ext && !nm.toLowerCase().endsWith(ext.toLowerCase())) nm += ext;
      e.name = nm; libSave(); renderLib(); return;
    }
    if (act === 'del') {
      // xóa ngay, có Hoàn tác; file thật được dọn ở lần mở app sau
      LIB = LIB.filter(x => x.id !== e.id); libSave(); renderLib();
      lastDel = { libDel: e }; showUndo('Đã xóa ' + e.name + ' khỏi app', 6000); return;
    }
    // mở
    closeSheet('libPick'); closeSheet('inp');
    try {
      busy(true, 'Đang mở ' + e.name + '...');
      const u8 = await libRead(e.id);
      busy(false);
      e.used = Date.now(); libSave();
      const dx = /\.(dxf|dwg)$/i.test(e.name) || PD.isDwg(u8);
      if (libGroup(e) === 'img') { openOcr(); addOcrPages([new Blob([u8], { type: /png$/i.test(e.name) ? 'image/png' : 'image/jpeg' })]); }
      else if (dx) { await importDxf(e.name, u8); renderBg(); requestDraw(); }
      else if (isPdf(e.name, u8)) await importPdf(e.name, u8);
      else await openAnyFile(e.name, u8, '');
    } catch (er) { busy(false); dialog('Không mở được file', String(er.message || er), [{ t: 'Đóng' }]); }
  });

  // ---------- Nạp điểm ----------
  const IMP = { name: '', sheets: null, text: null, rows: [], sep: 'auto', head: -1, start: 0, map: null, mode: 'replace' };
  function isDxfName(n) { return /\.dxf$/i.test(n); }
  async function startImport(name, u8) {
    if (isDxfName(name) || PD.isDwg(u8)) return importDxf(name, u8);
    IMP.name = name; IMP.sheets = null; IMP.text = null; IMP.sep = 'auto'; IMP.direct = null; IMP.crops = null;
    const isZip = u8[0] === 0x50 && u8[1] === 0x4b;
    if (/\.xls$/i.test(name) && !isZip) throw new Error('File Excel kiểu cũ (.xls) chưa đọc được. Trong Excel bấm Lưu thành (Save As), chọn kiểu .xlsx hoặc CSV rồi nạp lại.');
    if (isZip) {
      busy(true, 'Đang đọc file Excel...');
      IMP.sheets = (await PD.readXlsx(u8)).filter(s => s.rows.length);
      busy(false);
      if (!IMP.sheets.length) throw new Error('File Excel không có số liệu.');
      let best = 0;
      IMP.sheets.forEach((s, i) => { if (s.rows.length > IMP.sheets[best].rows.length) best = i; });
      IMP.sheetIdx = best;
    } else {
      IMP.text = PD.decodeText(u8);
      if (!IMP.text.trim()) throw new Error('File rỗng.');
    }
    loadRows(true);
    $('impFile').innerHTML = 'File: <b>' + esc(name) + '</b>';
    $('impSheetL').style.display = IMP.sheets ? 'flex' : 'none';
    $('impSepL').style.display = IMP.sheets ? 'none' : 'flex';
    if (IMP.sheets) $('impSheet').innerHTML = IMP.sheets.map((s, i) => '<option value="' + i + '"' + (i === IMP.sheetIdx ? ' selected' : '') + '>' + esc(s.name) + ' (' + s.rows.length + ' dòng)</option>').join('');
    $('impSep').value = 'auto';
    IMP.mode = 'new';
    $('impModeBox').style.display = cur.file && cur.points.length ? 'block' : 'none';
    setSeg($('impMode'), IMP.mode);
    renderImport();
    openSheet('imp');
  }
  function loadRows(guess) {
    if (IMP.direct) IMP.rows = IMP.direct;
    else if (IMP.sheets) IMP.rows = IMP.sheets[IMP.sheetIdx].rows;
    else { const t = PD.tableFromText(IMP.text, IMP.sep); IMP.rows = t.rows; IMP.sepUsed = t.sep; }
    if (guess) {
      const L = PD.detectLayout(IMP.rows);
      IMP.head = L.header; IMP.start = L.start;
      IMP.map = PD.guessColumns(IMP.rows, IMP.head, IMP.start);
    }
  }
  function setSeg(seg, v) { seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === v)); }
  function colLabel(i) {
    const h = IMP.head >= 0 && IMP.rows[IMP.head] ? String(IMP.rows[IMP.head][i] || '').trim() : '';
    const sample = IMP.rows[IMP.start] ? String(IMP.rows[IMP.start][i] == null ? '' : IMP.rows[IMP.start][i]).trim() : '';
    return 'Cột ' + (i + 1) + (h ? ' · ' + h : '') + (sample ? ' (' + (sample.length > 14 ? sample.slice(0, 14) + '…' : sample) + ')' : '');
  }
  function renderImport() {
    const rows = IMP.rows;
    const ncol = rows.reduce((m, r) => Math.max(m, r.length), 0);
    const nrow = Math.min(rows.length, 30);
    $('impHead').innerHTML = '<option value="-1">Không có</option>' + Array.from({ length: nrow }, (_, i) => '<option value="' + i + '">Dòng ' + (i + 1) + '</option>').join('');
    $('impHead').value = String(IMP.head);
    $('impStart').innerHTML = Array.from({ length: nrow }, (_, i) => '<option value="' + i + '">Dòng ' + (i + 1) + '</option>').join('');
    $('impStart').value = String(Math.min(IMP.start, nrow - 1));
    const opts = (none) => (none ? '<option value="-1">' + none + '</option>' : '') + Array.from({ length: ncol }, (_, i) => '<option value="' + i + '">' + esc(colLabel(i)) + '</option>').join('');
    $('cName').innerHTML = opts('Tự đánh số P1, P2...'); $('cName').value = String(IMP.map.name);
    $('cN').innerHTML = opts('— chọn cột —'); $('cN').value = String(IMP.map.n);
    $('cE').innerHTML = opts('— chọn cột —'); $('cE').value = String(IMP.map.e);
    $('cZ').innerHTML = opts('Không có'); $('cZ').value = String(IMP.map.z);
    // Xem trước
    const m = IMP.map;
    const role = i => i === m.name ? 'Tên' : i === m.n ? 'N' : i === m.e ? 'E' : i === m.z ? 'Z' : '';
    let h = '<table><tr><th>Dòng</th>' + Array.from({ length: ncol }, (_, i) => '<th class="' + (role(i) ? 'm' : '') + '">' + (i + 1) + (role(i) ? ' · ' + role(i) : '') + '</th>').join('') + '</tr>';
    const from = Math.max(0, Math.min(IMP.head >= 0 ? IMP.head : IMP.start, IMP.start));
    for (let r = from; r < Math.min(rows.length, from + 9); r++) {
      const skip = r < IMP.start;
      h += '<tr class="' + (skip ? 'skip' : '') + '"><td>' + (r + 1) + '</td>' + Array.from({ length: ncol }, (_, i) => '<td>' + esc(rows[r][i] == null ? '' : rows[r][i]) + '</td>').join('') + '</tr>';
    }
    $('impPrev').innerHTML = h + '</table>';
    // Kết quả
    const msg = $('impMsg');
    let html = '';
    if (m.n < 0 || m.e < 0) {
      html = '<div class="err">Chọn cột N và cột E để nạp.</div>';
      IMP.result = null;
    } else if (m.n === m.e) {
      html = '<div class="err">Cột N và cột E đang trùng nhau.</div>';
      IMP.result = null;
    } else {
      const res = PD.buildPoints(rows, m, IMP.start);
      IMP.result = res;
      html = '<div class="note">Đọc được <b style="color:var(--text)">' + res.points.length + ' điểm</b>.' +
        (res.bad.length ? ' Bỏ qua ' + res.bad.length + ' dòng không có số: dòng ' + res.bad.slice(0, 8).join(', ') + (res.bad.length > 8 ? '...' : '') + '.' : '') + '</div>';
      const pts = res.points;
      if (pts.length >= 2) {
        const med = (arr) => { const a = arr.slice().sort((x, y) => x - y); return a[Math.floor(a.length / 2)]; };
        const mN = med(pts.map(p => p.N)), mE = med(pts.map(p => p.E));
        if (mN >= 100000 && mN < 1000000 && mE >= 1000000 && mE < 3000000) {
          html += '<div class="warn">⚠ Có vẻ N và E bị đảo. Ở VN-2000, N (Bắc) thường cỡ 1.xxx.xxx đến 2.xxx.xxx, E (Đông) cỡ 5xx.xxx. Trong AutoCAD, N là Y và E là X. Kiểm tra lại cột N, E.</div>';
        }
        const names = new Set(); let dup = 0;
        pts.forEach(p => { if (names.has(p.name)) dup++; names.add(p.name); });
        if (dup) html += '<div class="warn">Có ' + dup + ' tên điểm bị trùng trong file.</div>';
      }
      if (!pts.length) html += '<div class="err">Không đọc được điểm nào. Kiểm tra dấu tách cột và các cột đã chọn.</div>';
    }
    if (IMP.map.xyNote && m.n === IMP.map.xyN && m.e === IMP.map.xyE) html += '<div class="note">' + esc(IMP.map.xyNote) + '</div>';
    msg.innerHTML = html;
    $('impGo').textContent = IMP.result && IMP.result.points.length ? 'Nạp ' + IMP.result.points.length + ' điểm' : 'Nạp';
    $('impGo').disabled = !(IMP.result && IMP.result.points.length);
    const fn = cur.file ? cur.file.name : '';
    $('impModeNote').textContent = IMP.mode === 'add' ? 'Thêm vào file đang mở "' + fn + '". Điểm trùng tên sẽ được cập nhật tọa độ, giữ trạng thái đã bố trí.'
      : IMP.mode === 'replace' ? 'Xóa ' + cur.points.length + ' điểm của file đang mở "' + fn + '", thay bằng điểm trong file này.'
      : 'Nạp thành một file riêng. File đang mở "' + fn + '" vẫn giữ nguyên, chọn lại được ở dòng chọn file.';
  }
  $('impSheet').onchange = () => { IMP.sheetIdx = +$('impSheet').value; loadRows(true); renderImport(); };
  $('impSep').onchange = () => { IMP.sep = $('impSep').value; loadRows(true); renderImport(); };
  $('impHead').onchange = () => { IMP.head = +$('impHead').value; if (IMP.head >= IMP.start) IMP.start = Math.min(IMP.head + 1, IMP.rows.length - 1); IMP.map = PD.guessColumns(IMP.rows, IMP.head, IMP.start); renderImport(); };
  $('impStart').onchange = () => { IMP.start = +$('impStart').value; if (IMP.head >= IMP.start) IMP.head = -1; renderImport(); };
  [['cName', 'name'], ['cN', 'n'], ['cE', 'e'], ['cZ', 'z']].forEach(([id, k]) => { $(id).onchange = () => { IMP.map[k] = +$(id).value; renderImport(); }; });
  $('impMode').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; IMP.mode = b.dataset.v; setSeg($('impMode'), IMP.mode); renderImport(); });
  $('impGo').onclick = () => {
    if (!IMP.result || !IMP.result.points.length) return;
    const pts = IMP.result.points.map(p => ({ name: p.name, N: p.N, E: p.E, Z: p.Z, d: 0, t: 0, lk: 1 }));
    let skipLk = 0;
    const crops = IMP.crops ? IMP.result.points.map(p => IMP.crops[p.r] || null) : null;
    let added = pts.length, updated = 0;
    const emptyOpen = cur.file && !cur.points.length && !(cur.circles || []).length;
    if (IMP.mode === 'new' && !emptyOpen) {
      const f = { id: uid(), name: uniqueFileName(IMP.name), created: Date.now(), points: pts, local: null, circles: [] };
      cur.files.push(f); cur.fileId = f.id; fileLocked = true;
    } else if (IMP.mode === 'new' && emptyOpen) {
      cur.file.name = uniqueFileName(IMP.name); cur.points = pts; cur.file.created = Date.now();
    } else if (IMP.mode === 'add' && cur.points.length) {
      const idx = new Map(cur.points.map((p, i) => [p.name, i]));
      added = 0;
      for (const p of pts) {
        if (idx.has(p.name)) { const o = cur.points[idx.get(p.name)]; if (o.lk) { skipLk++; continue; } o.N = p.N; o.E = p.E; o.Z = p.Z; updated++; }
        else { idx.set(p.name, cur.points.length); cur.points.push(p); added++; }
      }
    } else { cur.points = pts; if (cur.file) cur.file.name = uniqueFileName(IMP.name); }
    if (IMP.mode === 'replace' && cur.file) { Store.del('img_' + cur.file.id); cropCache.id = null; }
    if (crops && cur.file) {
      const m = loadCrops(cur.file.id) || {};
      pts.forEach((p, i) => { if (crops[i]) m[p.name] = crops[i]; });
      saveCrops(cur.file.id, m);
    }
    if (IMP.direct && OS.from === 'photo') clearOcrPages();
    IMP.direct = null; IMP.crops = null;
    sel = -1; prevSel = -1; tapCircle = null; updateTapBar();
    closeSheet('imp');
    afterPointsChanged();
    fitAll();
    toast((updated ? 'Thêm ' + added + ' điểm, cập nhật ' + updated + ' điểm' : 'Đã nạp ' + added + ' điểm') + (skipLk ? ', giữ nguyên ' + skipLk + ' điểm trùng tên đang khóa' : '') + '. Điểm nạp từ file được khóa sẵn.', 2600);
    checkOverlap();
  };

  // ---------- Ảnh cắt từng dòng (giữ kèm file điểm) ----------
  const cropCache = { id: null, map: null };
  function loadCrops(fid) {
    if (cropCache.id === fid) return cropCache.map;
    let m = null; try { m = JSON.parse(Store.get('img_' + fid) || 'null'); } catch (e) { m = null; }
    cropCache.id = fid; cropCache.map = m; return m;
  }
  function saveCrops(fid, m) { cropCache.id = fid; cropCache.map = m; Store.set('img_' + fid, JSON.stringify(m)); }
  function cropOf(name) { if (!cur || !cur.file) return null; const m = loadCrops(cur.file.id); return m && m[name] || null; }

  // ---------- Chụp ảnh danh sách điểm ----------
  const OS = { pages: [], queue: Promise.resolve(), from: 'photo', pdfName: '' };
  function openOcr() { renderOcr(); openSheet('ocr'); OCR.getWorker().catch(() => { }); }
  function renderOcr() {
    const n = OS.pages.length;
    $('ocrPages').innerHTML = OS.pages.map((p, i) => '<button class="pg" data-i="' + i + '"><img src="' + p.url + '"><i class="' + (p.st === 'err' ? 'e' : '') + '">Trang ' + (i + 1) + ' · ' +
      (p.st === 'ok' ? p.n + ' dòng số' : p.st === 'err' ? 'lỗi, chụp lại' : p.st === 'run' ? 'đang đọc ' + (p.pct || 0) + '%' : 'chờ đọc') + '</i></button>').join('');
    $('ocrCam').textContent = '📷 Chụp trang ' + (n + 1);
    $('ocrDone').disabled = !n;
    $('ocrClear').disabled = !n;
    const bad = OS.pages.filter(p => p.st === 'ok' && !p.n).length;
    $('ocrMsg').innerHTML = bad ? '<div class="warn">Có ' + bad + ' trang không đọc ra dòng số nào. Chụp gần hơn, thẳng hơn và đủ sáng rồi chụp lại trang đó.</div>' : '';
  }
  function addOcrPages(blobs, at) {
    for (const b of blobs) {
      const p = { blob: b, url: URL.createObjectURL(b), st: 'wait', res: null, n: 0 };
      if (at != null && OS.pages[at]) { URL.revokeObjectURL(OS.pages[at].url); OS.pages[at] = p; at = null; } else OS.pages.push(p);
      OS.queue = OS.queue.then(() => readPage(p));
    }
    renderOcr();
  }
  async function readPage(p) {
    if (OS.pages.indexOf(p) < 0) return;
    p.st = 'run'; p.pct = 0; renderOcr();
    try {
      p.res = await OCR.readImage(p.canvas || p.blob, (st, v) => { const k = Math.round(v * 100); if (/recogn/.test(st) && k !== p.pct) { p.pct = k; renderOcr(); } });
      p.n = p.res.rows.filter(r => isDataRow(r.cells)).length; p.st = 'ok';
    } catch (e) { p.st = 'err'; p.err = String(e.message || e); }
    renderOcr();
  }
  let camAt = null;
  function camPick(at) { camAt = at; $('camPick').click(); }
  $('camPick').addEventListener('change', async () => {
    const fs = Array.from($('camPick').files); $('camPick').value = ''; if (!fs.length) return;
    addOcrPages(fs, camAt); camAt = null;
    for (const f of fs) await saveShot(f);
  });
  // chụp xong: hỏi tên ngắn rồi lưu ảnh vào thư viện (bỏ trống thì đặt theo ngày giờ chụp)
  async function saveShot(f) {
    try {
      const u8 = await readFile(f);
      const d = new Date(), p2 = n => String(n).padStart(2, '0');
      const def = 'Ảnh ' + p2(d.getDate()) + '-' + p2(d.getMonth() + 1) + '-' + d.getFullYear() + ' ' + p2(d.getHours()) + 'h' + p2(d.getMinutes()) + 'm' + p2(d.getSeconds());
      const v = await dialog('Đặt tên ảnh vừa chụp', 'Tên ngắn để tìm lại trong app. Bỏ trống thì app đặt theo ngày giờ chụp.', [{ t: 'Bỏ trống', v: '' }, { t: 'Lưu', v: '__input', cls: 'pri' }], '');
      let nm = String(v || '').trim().replace(/[\\/:*?"<>|]/g, '_');
      if (!nm) nm = def;
      const ext = /png/i.test(f.type) ? '.png' : '.jpg';
      libAdd(/\.(jpe?g|png)$/i.test(nm) ? nm : nm + ext, u8);
    } catch (e) { }
  }
  let imgAt = null;
  function imgPick(at) { imgAt = at; $('imgPick').multiple = at == null; $('imgPick').click(); }
  $('imgPick').addEventListener('change', async () => { const fs = Array.from($('imgPick').files); $('imgPick').value = ''; if (fs.length) addOcrPages(fs, imgAt); imgAt = null; for (const f of fs) { try { libAdd(f.name || 'anh.jpg', await readFile(f)); } catch (e) { } } });
  $('ocrCam').onclick = () => camPick(null);
  $('ocrPick').onclick = () => imgPick(null);
  $('ocrPages').addEventListener('click', async e => {
    const b = e.target.closest('.pg'); if (!b) return;
    const i = +b.dataset.i, p = OS.pages[i];
    const v = await dialog('Trang ' + (i + 1), p.st === 'err' ? 'Không đọc được: ' + p.err : p.st === 'ok' ? 'Đọc được ' + p.n + ' dòng số.' : 'Đang đọc trang này.', [{ t: 'Chụp lại', v: 'cam' }, { t: 'Ảnh có sẵn', v: 'pick' }, { t: 'Xóa trang', v: 'del', cls: 'danger' }, { t: 'Đóng', v: null }]);
    if (v === 'cam') camPick(i);
    else if (v === 'pick') imgPick(i);
    else if (v === 'del') { URL.revokeObjectURL(p.url); OS.pages.splice(i, 1); renderOcr(); }
  });
  $('ocrClear').onclick = async () => {
    if (!(await confirmDlg('Bỏ hết ảnh đã chụp?', 'Xóa ' + OS.pages.length + ' trang đã chụp, chưa nạp điểm nào.', 'Bỏ hết', true))) return;
    OS.pages.forEach(p => URL.revokeObjectURL(p.url)); OS.pages = []; renderOcr();
  };
  $('ocrBack').onclick = () => closeSheet('ocr');
  $('ocrDone').onclick = async () => {
    if (OS.pages.some(p => p.st === 'wait' || p.st === 'run')) {
      busy(true, 'Đang đọc nốt các trang...');
      await OS.queue; busy(false);
    }
    const ok = OS.pages.filter(p => p.st === 'ok');
    if (!ok.length) { dialog('Chưa đọc được trang nào', 'Chụp lại các trang bị lỗi, hoặc chọn ảnh rõ hơn.', [{ t: 'Đóng' }]); return; }
    OS.from = 'photo';
    openReview(ok.map(p => p.res.rows));
  };

  // ---------- PDF ----------
  function pickPdf() { const el = $('pdfPick'); el.onchange = async () => { const f = el.files[0]; el.value = ''; if (!f) return; try { const u8 = await readFile(f); await importPdf(f.name, u8); libAdd(f.name, u8); } catch (e) { busy(false); dialog('Không đọc được PDF', String(e.message || e), [{ t: 'Đóng' }]); } }; el.click(); }
  async function importPdf(name, u8) {
    busy(true, 'Đang mở PDF...');
    try {
      const pages = await OCR.readPdf(u8, (i, n) => busy(true, 'Đang đọc PDF trang ' + i + '/' + n + '...'));
      const out = [];
      let scanned = 0;
      for (let i = 0; i < pages.length; i++) {
        const pg = pages[i];
        if (pg.type === 'text') out.push(pg.rows);
        else {
          scanned++;
          busy(true, 'Đang đọc chữ trang ' + (i + 1) + '/' + pages.length + '...');
          const r = await OCR.readImage(pg.canvas, (st, v) => { if (/recogn/.test(st)) busy(true, 'Đang đọc chữ trang ' + (i + 1) + '/' + pages.length + ' · ' + Math.round(v * 100) + '%'); });
          out.push(r.rows);
        }
      }
      busy(false);
      if (!out.some(rows => rows.some(r => isDataRow(r.cells)))) throw new Error('Không tìm thấy bảng tọa độ trong file PDF này.');
      OS.from = 'pdf'; OS.pdfName = name.replace(/\.pdf$/i, ''); OS.pdfScanned = scanned;
      openReview(out);
    } finally { busy(false); }
  }

  // ---------- Gộp trang và soát ----------
  const numCell = t => { const s = String(t || '').replace(/\s/g, ''); return /^[-+]?\d+([.,]\d+)?$/.test(s) && s.replace(/\D/g, '').length >= 3; };
  function isDataRow(cells) { return cells.filter(c => numCell(c.t)).length >= 2; }
  const RV = { rows: [], head: null, ncol: 0, map: null, dups: 0, heads: 0 };
  function openReview(pagesRows) {
    const all = [];
    let head = null, heads = 0;
    pagesRows.forEach((rows, pi) => {
      let seenData = false, lastText = null;
      for (const r of rows) {
        if (isDataRow(r.cells)) {
          if (!seenData && !head && lastText) head = lastText;
          seenData = true;
          all.push({ cells: r.cells.map(c => ({ t: c.t, conf: c.conf })), crop: r.crop || null, page: pi + 1, keep: true });
        } else if (r.cells.filter(c => c.t).length >= 2) {
          if (seenData || head) heads++;
          if (!seenData) lastText = r;
        }
      }
    });
    if (head) head = { cells: head.cells.map(c => ({ t: c.t, conf: 100 })), crop: head.crop || null };
    let ncol = Math.max(head ? head.cells.length : 0, ...all.map(r => r.cells.length));
    for (const r of all.concat(head ? [head] : [])) while (r.cells.length < ncol) r.cells.push({ t: '', conf: 100 });
    // bỏ cột trống ở mọi dòng
    for (let c = ncol - 1; c >= 0; c--) if (all.every(r => !r.cells[c].t)) { all.forEach(r => r.cells.splice(c, 1)); if (head) head.cells.splice(c, 1); ncol--; }
    const grid = (head ? [head] : []).concat(all).map(r => r.cells.map(c => c.t));
    const map = PD.guessColumns(grid, head ? 0 : -1, head ? 1 : 0);
    // bỏ dòng trùng (trang chụp gối nhau)
    const crd = r => [map.n, map.e, map.z].map(k => k >= 0 ? String(r.cells[k].t).replace(',', '.') : '').join('|');
    const key = r => (map.name >= 0 ? r.cells[map.name].t.toUpperCase() : '') + '#' + crd(r);
    const seen = new Map(); let dups = 0;
    const rows = [];
    for (const r of all) {
      const k = map.n >= 0 && map.e >= 0 ? key(r) : r.cells.map(c => c.t).join('|');
      if (seen.has(k)) {
        const o = seen.get(k);
        if (!o.crop && r.crop) o.crop = r.crop;
        r.cells.forEach((c, i) => { if (c.conf > o.cells[i].conf && !c.t === !o.cells[i].t) o.cells[i] = c; });
        dups++; continue;
      }
      seen.set(k, r); rows.push(r);
    }
    RV.rows = rows; RV.head = head; RV.ncol = ncol; RV.map = map; RV.dups = dups; RV.heads = heads;
    markConflicts(true);
    renderReview();
    closeSheet('ocr');
    openSheet('rev');
  }
  function markConflicts(init) {
    const m = RV.map;
    RV.rows.forEach(r => { r.red = false; });
    if (!m || m.name < 0) return 0;
    const g = new Map();
    RV.rows.forEach(r => { const nm = r.cells[m.name].t.trim().toUpperCase(); if (!nm) return; if (!g.has(nm)) g.set(nm, []); g.get(nm).push(r); });
    let n = 0;
    for (const list of g.values()) {
      if (list.length < 2) continue;
      n++;
      list.forEach(r => r.red = true);
      if (init) {
        const score = r => Math.min(...r.cells.map(c => c.conf));
        const best = list.reduce((a, b) => score(b) > score(a) ? b : a);
        list.forEach(r => r.keep = r === best);
      }
    }
    return n;
  }
  function renderReview() {
    const ncol = RV.ncol;
    const w = Array.from({ length: ncol }, (_, c) => Math.max(3, ...RV.rows.map(r => r.cells[c].t.length), RV.head ? RV.head.cells[c].t.length : 0) + 1);
    const cellsHtml = (r, ri) => '<div class="rvc">' + r.cells.map((c, ci) => '<input data-r="' + ri + '" data-c="' + ci + '" value="' + esc(c.t) + '" style="width:' + (w[ci] * 0.6 + 0.7) + 'em"' + (c.conf < 75 ? ' class="y"' : '') + (ri >= 0 && numCell(c.t) ? ' inputmode="decimal"' : '') + '>').join('') + '</div>';
    let h = '';
    if (RV.head) h += '<div class="rv hd"><div class="rvf" style="margin:0 0 6px">Dòng tiêu đề</div>' + cellsHtml(RV.head, -1) + '</div>';
    const red = markConflicts(false);
    RV.rows.forEach((r, i) => {
      h += '<div class="rv' + (r.red ? ' red' : '') + (r.keep ? '' : ' off') + '" id="rv' + i + '">' + cellsHtml(r, i) + (r.crop ? '<img src="' + r.crop + '" loading="lazy">' : '') +
        '<div class="rvf"><span>' + (r.red ? 'Trùng tên, khác tọa độ · ' : '') + 'Trang ' + r.page + '</span><label><input type="checkbox" data-k="' + i + '"' + (r.keep ? ' checked' : '') + '> Giữ dòng</label></div></div>';
    });
    $('revList').innerHTML = h;
    const yellow = RV.rows.reduce((s, r) => s + r.cells.filter(c => c.conf < 75).length, 0);
    const kept = RV.rows.filter(r => r.keep).length;
    let note = 'Đọc được <b style="color:var(--text)">' + RV.rows.length + ' dòng số</b>' + (OS.from === 'pdf' && !OS.pdfScanned ? ' từ PDF có sẵn chữ, số lấy thẳng từ file.' : ', mỗi dòng có ảnh cắt bên dưới để so.') + ' Đang giữ ' + kept + ' dòng.';
    if (RV.dups) note += ' Đã bỏ ' + RV.dups + ' dòng trùng do các trang gối nhau.';
    if (RV.heads) note += ' Đã bỏ ' + RV.heads + ' dòng tiêu đề hoặc chữ không phải số.';
    if (yellow) note += '<br><span style="background:rgba(255,200,0,.35);padding:0 4px;border-radius:4px;color:var(--text)">Ô vàng</span>: ' + yellow + ' ô đọc chưa chắc, so với ảnh rồi sửa nếu sai.';
    if (red) note += '<br><span style="color:var(--red);font-weight:700">Dòng đỏ</span>: ' + red + ' tên điểm có hai dòng tọa độ khác nhau. Tích "Giữ dòng" cho dòng đúng.';
    $('revNote').innerHTML = note;
    $('revMore').style.display = OS.from === 'photo' ? '' : 'none';
  }
  $('revList').addEventListener('input', e => {
    const el = e.target; if (!el.dataset || el.dataset.c == null) return;
    const ri = +el.dataset.r, ci = +el.dataset.c;
    const r = ri < 0 ? RV.head : RV.rows[ri];
    r.cells[ci].t = el.value; r.cells[ci].conf = 100; el.classList.remove('y');
  });
  $('revList').addEventListener('change', e => {
    const el = e.target;
    if (el.dataset && el.dataset.k != null) { const r = RV.rows[+el.dataset.k]; r.keep = el.checked; $('rv' + el.dataset.k).classList.toggle('off', !r.keep); renderReviewNote(); }
    else if (el.dataset && el.dataset.c != null && RV.map && +el.dataset.c === RV.map.name) renderReview();
  });
  function renderReviewNote() { const s = $('rev').querySelector('.scroll').scrollTop; renderReview(); $('rev').querySelector('.scroll').scrollTop = s; }
  $('revBack').onclick = () => { closeSheet('rev'); if (OS.from === 'photo') openSheet('ocr'); };
  $('revMore').onclick = () => { closeSheet('rev'); openSheet('ocr'); camPick(null); };
  $('revGo').onclick = async () => {
    const kept = RV.rows.filter(r => r.keep);
    if (!kept.length) { dialog('Chưa giữ dòng nào', 'Tích "Giữ dòng" cho các dòng cần nạp.', [{ t: 'Đóng' }]); return; }
    if (RV.map && RV.map.name >= 0) {
      const names = new Map(); kept.forEach(r => { const n = r.cells[RV.map.name].t.trim().toUpperCase(); names.set(n, (names.get(n) || 0) + 1); });
      const dup = Array.from(names.entries()).filter(([n, k]) => n && k > 1).map(([n]) => n);
      if (dup.length && !(await confirmDlg('Còn tên điểm trùng', 'Các điểm ' + dup.slice(0, 6).join(', ') + (dup.length > 6 ? '...' : '') + ' vẫn giữ hai dòng. Vẫn tiếp tục?', 'Vẫn tiếp tục', false))) return;
    }
    const d = new Date(), two = x => String(x).padStart(2, '0');
    const def = OS.from === 'pdf' ? OS.pdfName : 'Ảnh chụp ' + two(d.getDate()) + '-' + two(d.getMonth() + 1) + ' ' + two(d.getHours()) + 'h' + two(d.getMinutes());
    const nm = await promptDlg('Lưu thành file', def, false, 'Đặt tên cho file điểm này. Sau này chọn lại ở dòng chọn file, xuất CSV được như file nạp thường.', 'Tiếp');
    if (nm == null) return;
    const rows = (RV.head ? [RV.head] : []).concat(kept);
    IMP.name = (nm.trim() || def); IMP.sheets = null; IMP.text = null; IMP.sep = 'auto';
    IMP.direct = rows.map(r => r.cells.map(c => c.t.trim()));
    IMP.crops = rows.map(r => r.crop || null);
    loadRows(true);
    $('impFile').innerHTML = (OS.from === 'pdf' ? 'Từ PDF: ' : 'Từ ảnh chụp: ') + '<b>' + esc(IMP.name) + '</b>';
    $('impSheetL').style.display = 'none';
    $('impSepL').style.display = 'none';
    IMP.mode = 'new';
    $('impModeBox').style.display = cur.file && cur.points.length ? 'block' : 'none';
    setSeg($('impMode'), IMP.mode);
    renderImport();
    closeSheet('rev');
    openSheet('imp');
  };
  // sau khi nạp xong từ ảnh: bỏ các trang đã chụp
  function clearOcrPages() { OS.pages.forEach(p => URL.revokeObjectURL(p.url)); OS.pages = []; }

  // ---------- Tìm điểm ngoài thực địa (GPS + la bàn), ngay trên bản đồ ----------
  const FD = { on: false, name: null, fix: null, head: null, hSm: null, hAcc: 3, upright: 0, err: null, arrived: false, noCompass: false, webWatch: null, lastUi: 0, follow: true, northUp: false, fitted: false, trail: 0 };
  const isVnPt = p => p && p.N > 800000 && p.N < 2700000 && p.E > 150000 && p.E < 850000;
  function fdTarget() { return cur && FD.name != null ? cur.points.find(p => p.name === FD.name) || null : null; }
  function fdLon0() { return cur && cur.sat && cur.sat.lon0 != null && !isNaN(cur.sat.lon0) ? cur.sat.lon0 : null; }
  function startFind(i) {
    const p = cur.points[i];
    if (!p) return;
    if (!isVnPt(p)) {
      dialog('Không tìm bằng GPS được', 'Điểm ' + p.name + ' có tọa độ tự đặt (N ' + fmt(p.N) + ', E ' + fmt(p.E) + '), không phải tọa độ VN-2000 thật, nên không đổi ra vị trí GPS được.\n\nTìm điểm chỉ dùng cho file có tọa độ VN-2000. Nếu file gốc là VN-2000 mà đang xem ở hệ giả định thì vẫn tìm được.', [{ t: 'Đã hiểu', cls: 'pri' }]);
      return;
    }
    FD.me = false; $('btnMe').classList.remove('live'); FD.name = p.name; FD.arrived = false; FD.follow = true; FD.fitted = false; FD.northUp = false;
    if (!FD.on) { FD.on = true; FD.fix = null; FD.head = null; FD.hSm = null; FD.err = null; FD.noCompass = false; FD.rot0 = V.rot; locStart(); }
    sel = -1; updateInfo();
    renderFindProv(); renderFind(); requestDraw();
  }
  // ---------- Vị trí của tôi: chấm xanh theo GPS, tọa độ N, E chạy theo, lấy tọa độ thành điểm ----------
  async function startMe() {
    if (!cur) return;
    if (FD.on && FD.me) { stopFind(); return; }
    if (FD.on) stopFind();
    if (window.CAD && CAD.active) CAD.exit();
    if (cur.points.length && !cur.points.some(isVnPt)) {
      const go = await dialog('File này không phải tọa độ VN-2000', 'Các điểm của file đang mở có tọa độ tự đặt, nên vị trí GPS đổi ra VN-2000 sẽ không nằm cùng chỗ với các điểm này trên bản vẽ.', [{ t: 'Vẫn xem vị trí', v: 1 }, { t: 'Hủy', v: 0, cls: 'pri' }]);
      if (!go) return;
    }
    FD.me = true; FD.name = null; FD.arrived = false; FD.follow = true; FD.fitted = false; FD.northUp = true; FD.take = null;
    FD.on = true; FD.fix = null; FD.head = null; FD.hSm = null; FD.err = null; FD.noCompass = false; FD.rot0 = V.rot;
    V.rot = -(LT ? LT.phi : 0);
    $('btnMe').classList.add('live');
    locStart();
    sel = -1; updateInfo();
    renderFindProv(); renderFind(); requestDraw();
  }
  $('btnMe').onclick = () => startMe();
  // trung bình các lần đo GPS trong 5 giây, trọng số theo sai số
  function takeMe() {
    if (!FD.on || !FD.me || FD.take) return;
    if (fdLon0() == null) { toast('Chọn tỉnh trước để đổi ra VN-2000'); return; }
    if (!FD.fix || (Date.now() - FD.fix.t) > 10000) { toast('Chưa có vị trí GPS. Chờ chấm xanh hiện rồi bấm lại.', 2200); return; }
    FD.take = { fixes: [FD.fix], t0: Date.now() };
    renderFind();
    const tick = () => {
      if (!FD.take) return;
      const left = 5 - Math.floor((Date.now() - FD.take.t0) / 1000);
      if (left > 0) { renderFind(); setTimeout(tick, 250); return; }
      finishTake();
    };
    setTimeout(tick, 250);
  }
  function finishTake() {
    const T = FD.take; FD.take = null;
    if (!T || !cur) { renderFind(); return; }
    const l0 = fdLon0();
    const fx = T.fixes.filter(f => f.src !== 'net' || T.fixes.every(g => g.src === 'net'));
    let sw = 0, sN = 0, sE = 0;
    const pts = fx.map(f => ({ v: GEO.wgsToVn(f.lat, f.lon, l0), w: 1 / Math.max(1, f.acc) / Math.max(1, f.acc) }));
    for (const q of pts) { sw += q.w; sN += q.v.N * q.w; sE += q.v.E * q.w; }
    if (!sw) { toast('Không nhận được GPS trong 5 giây, chưa lấy được.'); renderFind(); return; }
    const N = sN / sw, E = sE / sw;
    const acc = Math.min(...fx.map(f => f.acc));
    ensureFile();
    const name = 'GPS' + nextName('GPS');
    cur.points.push({ name, N, E, Z: null, d: 0, t: 0, m: 1 });
    afterPointsChanged();
    const d = disp({ N, E, Z: null });
    toast('Đã lấy ' + name + ' (trung bình ' + fx.length + ' lần đo, sai số khoảng ±' + Math.max(1, Math.round(acc)) + ' m)\nN ' + fmt(d.N) + ' · E ' + fmt(d.E), 3200);
    try { if (hasBridge && Android.vibrate) Android.vibrate(40); } catch (e) { }
    renderFind(); requestDraw();
  }
  $('fdTake').onclick = takeMe;
  window.__me = { startMe, takeMe, finishTake };

  function stopFind() {
    FD.me = false; FD.take = null; $('btnMe').classList.remove('live');
    FD.on = false; FD.name = null; FD.fix = null; FD.hSm = null;
    locStop();
    if (FD.rot0 != null) { V.rot = S.rotate ? FD.rot0 : 0; FD.rot0 = null; }
    $('findBar').classList.remove('on'); $('gpsChip').classList.remove('on'); $('north').classList.remove('on'); $('northL').textContent = 'Hướng';
    updateInfo(); requestDraw();
  }
  function webOri(e) { if (e.alpha == null) return; window.onHeading((360 - e.alpha) % 360, 3, 0, null); }
  function locStart() {
    if (hasBridge && Android.startFind) { try { Android.startFind(); } catch (e) { } return; }
    if (navigator.geolocation) FD.webWatch = navigator.geolocation.watchPosition(pp => window.onLoc(pp.coords.latitude, pp.coords.longitude, pp.coords.accuracy, 'gps', 0), er => window.onLocErr(er.code === 1 ? 'denied' : 'none'), { enableHighAccuracy: true, maximumAge: 1000 });
    window.addEventListener('deviceorientationabsolute', webOri);
  }
  function locStop() {
    if (hasBridge && Android.stopFind) { try { Android.stopFind(); } catch (e) { } }
    if (FD.webWatch != null && navigator.geolocation) navigator.geolocation.clearWatch(FD.webWatch);
    FD.webWatch = null; window.removeEventListener('deviceorientationabsolute', webOri);
  }
  function smoothAng(a, b, k) { const d = ((b - a) % 360 + 540) % 360 - 180; return ((a + d * k) % 360 + 360) % 360; }
  window.onLoc = (lat, lon, acc, src, age) => { if (!FD.on) return; FD.fix = { lat, lon, acc, src, t: Date.now() - (age || 0) }; if (FD.take && !(age > 3000)) FD.take.fixes.push(FD.fix); if (FD.err === 'gps_off' || FD.err === 'denied') FD.err = null; fdUpdate(); };
  window.onLocErr = code => { if (code === 'gps_on') { if (FD.err === 'gps_off') FD.err = null; } else FD.err = code; fdUpdate(); };
  window.onHeading = (h, acc, up, dec) => { if (!FD.on) return; FD.hAcc = acc; FD.upright = up; FD.head = h; FD.hSm = FD.hSm == null ? h : smoothAng(FD.hSm, h, 0.4); fdUpdate(true); };
  window.onHeadErr = () => { FD.noCompass = true; fdUpdate(); };
  // Hướng và khoảng cách từ vị trí máy tới điểm
  function fdCalcFor(p, fix, l0) {
    const me = GEO.wgsToVn(fix.lat, fix.lon, l0);
    const dE = p.E - me.E, dN = p.N - me.N;
    const dist = Math.hypot(dE, dN);
    const gridAz = (Math.atan2(dE, dN) * 180 / Math.PI + 360) % 360;
    // góc lưới của hướng Bắc thật tại chỗ đứng (độ hội tụ kinh tuyến)
    const n2 = GEO.wgsToVn(fix.lat + 0.0001, fix.lon, l0);
    const conv = Math.atan2(n2.E - me.E, n2.N - me.N) * 180 / Math.PI;
    const trueAz = ((gridAz - conv) % 360 + 360) % 360;
    return { me, dist, gridAz, trueAz, conv };
  }
  function fdCalc() {
    const l0 = fdLon0();
    if (FD.me) {
      if (!FD.fix || l0 == null) return null;
      const me = GEO.wgsToVn(FD.fix.lat, FD.fix.lon, l0), n2 = GEO.wgsToVn(FD.fix.lat + 0.0001, FD.fix.lon, l0);
      return { me, dist: 0, gridAz: 0, trueAz: 0, conv: Math.atan2(n2.E - me.E, n2.N - me.N) * 180 / Math.PI, meOnly: true };
    }
    const p = fdTarget(); return p && FD.fix && l0 != null ? fdCalcFor(p, FD.fix, l0) : null;
  }
  window.PD_FIND = { fdCalcFor };
  function fdDistTxt(d) { return d >= 1000 ? (d / 1000).toFixed(2).replace('.', ',') + ' km' : d >= 10 ? Math.round(d) + ' m' : d.toFixed(1).replace('.', ',') + ' m'; }
  function fdArrived(c) { return !!(c && !FD.err && c.dist <= Math.max(FD.fix.acc, 3)); }
  // Bản đồ xoay theo hướng cầm máy và đi theo vị trí
  function fdView(c) {
    if (!c) return;
    if (!FD.fitted) {
      FD.fitted = true;
      V.s = Math.max(0.3, Math.min(60, (H * 0.42) / Math.max(c.dist, c.meOnly ? 30 : 12)));
    }
    if (!FD.northUp && FD.hSm != null && !FD.noCompass) {
      const g = (FD.hSm + c.conv) * Math.PI / 180; // góc lưới của hướng đang nhìn
      V.rot = g - (LT ? LT.phi : 0);
    }
    if (FD.follow) {
      const t = s2w(W / 2, c.meOnly ? H * 0.45 : H * 0.7);
      V.cx += c.me.E - t[0]; V.cy += c.me.N - t[1];
    }
  }
  function fdUpdate(fromHead) {
    const now = Date.now();
    if (fromHead && now - FD.lastUi < 70) { if (!FD.trail) FD.trail = setTimeout(() => { FD.trail = 0; fdUpdate(); }, 80); return; }
    FD.lastUi = now;
    if (!FD.on) return;
    fdView(fdCalc());
    renderFind();
    requestDraw();
  }
  function renderFindProv() {
    const need = fdLon0() == null || cur.sat.prov === '__custom';
    $('fdProvBox').style.display = need ? 'block' : 'none';
    const sl = $('fdProv');
    if (!sl.options.length) sl.innerHTML = '<option value="">— chọn tỉnh —</option>' + GEO.PROVINCES.map(([n, l]) => '<option value="' + esc(n) + '">' + esc(n) + ' (' + dms(l).replace(/'00"$/, "'").replace(/°00'$/, '°') + ')</option>').join('') + '<option value="__custom">Khác: tự nhập kinh tuyến trục</option>';
    sl.value = cur.sat.prov || '';
    $('fdLonL').style.display = cur.sat.prov === '__custom' ? 'flex' : 'none';
    if (cur.sat.prov === '__custom' && cur.sat.lon0 != null) $('fdLon').value = String(cur.sat.lon0);
  }
  $('fdProv').onchange = () => {
    const v = $('fdProv').value; cur.sat.prov = v;
    if (v === '__custom' || !v) cur.sat.lon0 = null;
    else { const p = GEO.PROVINCES.find(x => x[0] === v); cur.sat.lon0 = p ? p[1] : null; }
    saveProject(); renderFindProv(); FD.fitted = false; fdUpdate();
  };
  $('fdLon').addEventListener('input', () => { const a = parseAngle($('fdLon').value); cur.sat.lon0 = isNaN(a) || a < 100 || a > 112 ? null : a; saveProject(); fdUpdate(); });
  function renderFind() {
    const bar = $('findBar');
    bar.classList.add('on');
    const p = fdTarget(), c = fdCalc();
    const msg = [];
    let dist = '', sub = '';
    const fixAge = FD.fix ? (Date.now() - FD.fix.t) / 1000 : 0;
    $('fdName').textContent = FD.me ? 'Vị trí của tôi' + (LT ? ' · hệ giả định' : ' · VN-2000') : p ? 'Đang tìm điểm ' + p.name : 'Tìm điểm';
    $('fdStop').textContent = FD.me ? 'Đóng' : 'Dừng tìm';
    $('fdTakeRow').style.display = FD.me ? '' : 'none';
    if (FD.me) {
      const tk = $('fdTake');
      tk.disabled = !!FD.take || !c;
      tk.textContent = FD.take ? 'Đang lấy... ' + Math.max(1, 5 - Math.floor((Date.now() - FD.take.t0) / 1000)) + ' giây (' + FD.take.fixes.length + ' lần đo)' : '📍 Lấy tọa độ';
    }
    if (!FD.me && !p) dist = 'Điểm đã bị xóa';
    else if (fdLon0() == null) { dist = 'Chọn tỉnh'; msg.push('<div class="warn">' + (FD.me ? 'Chọn tỉnh nơi công trình để app đổi vị trí GPS ra tọa độ VN-2000.' : 'Chọn tỉnh có điểm này để app đổi tọa độ VN-2000 ra vị trí GPS.') + '</div>'); }
    else if (FD.err === 'denied') { dist = 'Chưa có quyền vị trí'; msg.push('<div class="err">Bạn chưa cho app dùng vị trí. Bấm Mở cài đặt, vào Quyền, bật Vị trí rồi quay lại app.<div class="row2" style="margin-top:8px"><button class="btn" id="fdPerm">Mở cài đặt</button><button class="btn pri" id="fdRetry">Thử lại</button></div></div>'); }
    else if (FD.err === 'none') { dist = 'Không có GPS'; msg.push('<div class="err">Không lấy được GPS trên máy này.</div>'); }
    else if (!FD.fix) { dist = 'Đang lấy vị trí...'; if (FD.err !== 'gps_off') msg.push('<div class="note">Đang chờ GPS. Ra chỗ thoáng, xa nhà cao và cây to thì bắt nhanh hơn, thường 10 đến 30 giây.</div>'); }
    if (FD.err === 'gps_off') { if (!dist) dist = 'GPS đang tắt'; msg.push('<div class="err">Vị trí (GPS) trên điện thoại đang tắt. <button class="btn pri" id="fdGps" style="margin-top:6px">Bật vị trí</button></div>'); }
    const arrived = fdArrived(c) && !!p;
    if (c && FD.me && !FD.err) {
      const d = disp({ N: c.me.N, E: c.me.E, Z: null });
      dist = 'N ' + fmt(d.N);
      sub = 'E ' + fmt(d.E);
      if (FD.fix.src === 'net') msg.push('<div class="warn">Đang dùng vị trí theo mạng, sai số lớn. Đợi GPS bắt được vệ tinh.</div>');
      else if (FD.fix.acc > 10) msg.push('<div class="warn">GPS đang kém (±' + Math.round(FD.fix.acc) + ' m). Đứng chỗ thoáng chờ đến khi dưới ±5 m rồi hãy lấy tọa độ.</div>');
      else msg.push('<div class="note">Sai số GPS hiện tại khoảng ±' + Math.max(1, Math.round(FD.fix.acc)) + ' m. Lấy tọa độ chỉ lấy N, E, không lấy cao độ.</div>');
      if (fixAge > 10) msg.push('<div class="warn">Mất tín hiệu GPS ' + Math.round(fixAge) + ' giây, vị trí có thể đã cũ.</div>');
    }
    if (c && p && !FD.err && !FD.me) {
      const rel = FD.hSm != null && !FD.noCompass ? ((c.trueAz - FD.hSm) % 360 + 540) % 360 - 180 : null;
      dist = arrived ? 'Đã tới gần' : 'còn ' + fdDistTxt(c.dist);
      sub = arrived ? 'Cách khoảng ' + fdDistTxt(c.dist) + ', trong sai số GPS. Tìm mốc bằng mắt hoặc máy toàn đạc.'
        : 'Hướng ' + Math.round(c.trueAz) + '°' + (rel == null ? '' : Math.abs(rel) <= 12 ? ' · đang đi đúng hướng' : rel > 0 ? ' · rẽ phải ' + Math.round(rel) + '°' : ' · rẽ trái ' + Math.round(-rel) + '°');
      if (FD.fix.src === 'net') msg.push('<div class="warn">Đang dùng vị trí theo mạng, sai số lớn. Đợi GPS bắt được vệ tinh.</div>');
      else if (FD.fix.acc > 15) msg.push('<div class="warn">GPS đang kém (±' + Math.round(FD.fix.acc) + ' m). Đứng chỗ thoáng chờ thêm.</div>');
      if (fixAge > 10) msg.push('<div class="warn">Mất tín hiệu GPS ' + Math.round(fixAge) + ' giây, vị trí có thể đã cũ.</div>');
      if (FD.noCompass) msg.push('<div class="note">Máy không có la bàn: bản đồ giữ hướng Bắc lên trên.</div>');
      else if (FD.hSm != null && FD.hAcc <= 1) msg.push('<div class="warn">La bàn đang lệch. Lắc điện thoại theo hình số 8 vài lần, đứng xa sắt thép, xe và máy móc.</div>');
      if (arrived && !FD.arrived) { try { if (hasBridge && Android.vibrate) Android.vibrate(300); } catch (e) { } }
      FD.arrived = arrived ? true : (c.dist > Math.max(FD.fix.acc, 3) * 1.5 ? false : FD.arrived);
    }
    $('fdDist').textContent = dist;
    $('fdDist').classList.toggle('me', !!(FD.me && c));
    $('fdSub').textContent = sub;
    bar.classList.toggle('ok', arrived);
    $('fdFollow').style.display = FD.follow || !c ? 'none' : '';
    const mh = msg.join('');
    if ($('fdMsg').dataset.h !== mh) { $('fdMsg').innerHTML = mh; $('fdMsg').dataset.h = mh; }
    const chip = $('gpsChip');
    chip.classList.toggle('on', !!FD.fix);
    if (FD.fix) chip.textContent = 'GPS ±' + Math.max(1, Math.round(FD.fix.acc)) + ' m';
    $('north').classList.toggle('on', !FD.northUp);
    $('northL').textContent = FD.northUp ? 'Bắc lên' : 'Theo máy';
    $('bottom').style.display = 'none';
    $('scale').style.bottom = (bar.offsetHeight + 18) + 'px';
  }
  $('fdMsg').addEventListener('click', e => {
    const id = e.target.id;
    if (id === 'fdPerm') { try { Android.openAppSettings(); } catch (er) { } }
    else if (id === 'fdRetry') { FD.err = null; locStart(); renderFind(); }
    else if (id === 'fdGps') { try { Android.openLocationSettings(); } catch (er) { } }
  });
  $('fdStop').onclick = stopFind;
  $('fdFollow').onclick = () => { FD.follow = true; fdUpdate(); };
  // Vị trí của bạn, đường tới điểm và khoảng cách ghi dọc đường
  function drawMe(light) {
    if (!FD.on || !FD.fix || fdLon0() == null) return;
    const c = fdCalc(); if (!c) return;
    const me = c.me;
    const [x, y] = w2s(me.E, me.N);
    const p = fdTarget();
    const rel = FD.hSm != null && !FD.noCompass ? ((c.trueAz - FD.hSm) % 360 + 540) % 360 - 180 : null;
    const good = fdArrived(c) || (rel != null && Math.abs(rel) <= 12);
    ctx.save();
    const r = Math.max(FD.fix.acc, 1) * V.s;
    if (r > 12) { ctx.fillStyle = 'rgba(47,140,255,.13)'; ctx.strokeStyle = 'rgba(47,140,255,.45)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
    if (p) {
      const [tx, ty] = w2s(p.E, p.N);
      const col = good ? '#22c55e' : '#2f8cff';
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 9; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(tx, ty); ctx.stroke();
      ctx.strokeStyle = col; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(tx, ty); ctx.stroke();
      // vòng đích
      ctx.strokeStyle = col; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(tx, ty, 17, 0, Math.PI * 2); ctx.stroke();
      // khoảng cách dọc theo đường
      const L = Math.hypot(tx - x, ty - y);
      if (L > 70) {
        let a = Math.atan2(ty - y, tx - x);
        if (a > Math.PI / 2 || a < -Math.PI / 2) a += Math.PI;
        const txt = fdArrived(c) ? 'đã tới gần' : 'còn ' + fdDistTxt(c.dist);
        ctx.save(); ctx.translate((x + tx) / 2, (y + ty) / 2); ctx.rotate(a);
        ctx.font = '800 17px Roboto, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        const w = ctx.measureText(txt).width + 16;
        ctx.fillStyle = col; roundRect(ctx, -w / 2, -26, w, 24, 12); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.fillText(txt, 0, -14);
        ctx.restore();
      }
    }
    // dấu vị trí: giống ký hiệu điểm (chấm tròn, chữ thập ở tâm) màu xanh dương,
    // thêm mũi tên mảnh chỉ hướng đang quay mặt (la bàn)
    const halo = light ? '#ffffff' : '#0f1216', blue = '#2f8cff';
    const mr = (PT_R[S.ptSize] || 6) + 2;
    ctx.translate(x, y);
    if (FD.hSm != null && !FD.noCompass) {
      const g = (FD.hSm + c.conv) * Math.PI / 180;
      const [hx, hy] = w2s(me.E + Math.sin(g), me.N + Math.cos(g));
      ctx.save();
      ctx.rotate(Math.atan2(hy - y, hx - x) + Math.PI / 2);
      const L = mr + 22;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (const [col, lw] of [[halo, 4.5], [blue, 2]]) {
        ctx.strokeStyle = col; ctx.lineWidth = lw;
        ctx.beginPath(); ctx.moveTo(0, -mr - 1); ctx.lineTo(0, -L); ctx.moveTo(-5.5, -L + 7); ctx.lineTo(0, -L); ctx.lineTo(5.5, -L + 7); ctx.stroke();
      }
      ctx.restore();
    }
    ctx.fillStyle = blue;
    ctx.beginPath(); ctx.arc(0, 0, mr, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = halo; ctx.stroke();
    ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(-mr + 1.5, 0); ctx.lineTo(mr - 1.5, 0); ctx.moveTo(0, -mr + 1.5); ctx.lineTo(0, mr - 1.5); ctx.stroke();
    ctx.restore();
  }
  function roundRect(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
  window.addEventListener('resize', () => { if (FD.on) fdUpdate(); });

  // ---------- Nạp DXF ----------
  // ---------- Đọc file DWG ngay trong máy (LibreDWG, WebAssembly): đổi sang DXF rồi đọc như DXF ----------
  let dwgMod = null;
  async function dwgToDxf(u8) {
    if (!dwgMod) {
      const m = await import('./vendor/libredwg/libredwg-web.js');
      dwgMod = await m.default({ locateFile: f => new URL('vendor/libredwg/' + f, location.href).href, print: () => { }, printErr: () => { } });
    }
    const M = dwgMod;
    try { M.FS.unlink('/in.dwg'); } catch (e) { }
    try { M.FS.unlink('/out.dxf'); } catch (e) { }
    M.FS.writeFile('/in.dwg', u8);
    let rc = -1, out = null;
    try { rc = M.dwg_write_dxf('/in.dwg', '/out.dxf'); } catch (e) { rc = -1; }
    try { out = M.FS.readFile('/out.dxf'); } catch (e) { out = null; }
    try { M.FS.unlink('/in.dwg'); M.FS.unlink('/out.dxf'); } catch (e) { }
    return { rc, out };
  }
  const DWG_VER = { AC1012: 'R13', AC1014: 'R14', AC1015: '2000', AC1018: '2004', AC1021: '2007', AC1024: '2010', AC1027: '2013', AC1032: '2018' };
  const SKIP_VN = { HATCH: 'tô vật liệu (hatch)', DIMENSION: 'đường kích thước', ARC_DIMENSION: 'kích thước cung', REGION: 'vùng (region)', '3DSOLID': 'khối 3D', WIPEOUT: 'che nền (wipeout)', XLINE: 'đường vô tận', RAY: 'tia', IMAGE: 'ảnh chèn', OLE2FRAME: 'đối tượng OLE', TOLERANCE: 'dung sai', MLINE: 'đường đôi (mline)', LEADER: 'đường dẫn', MULTILEADER: 'đường dẫn' };
  async function importDxf(name, u8) {
    let isDwgFile = false, dwgNote = '';
    if (PD.isDwg(u8) || /\.dwg$/i.test(name)) {
      if (!PD.isDwg(u8)) throw new Error('File này không phải bản vẽ DWG.');
      isDwgFile = true;
      const ver = String.fromCharCode(...u8.slice(0, 6));
      busy(true, 'Đang đọc file DWG' + (DWG_VER[ver] ? ' (AutoCAD ' + DWG_VER[ver] + ')' : '') + '...');
      await new Promise(r => setTimeout(r, 50));
      let r;
      try { r = await dwgToDxf(u8); } catch (e) { busy(false); throw new Error('Không mở được bộ đọc DWG trong máy: ' + (e.message || e)); }
      if (!r.out || !r.out.length || r.rc < 0 || r.rc >= 128) {
        busy(false);
        throw new Error('Không đọc được file DWG này' + (DWG_VER[ver] ? '' : ' (kiểu ' + ver.replace(/[^A-Z0-9]/g, '') + ' chưa hỗ trợ)') + '.\nTrong AutoCAD vào Save As (Lưu thành), chọn kiểu "AutoCAD DXF (*.dxf)" rồi nạp file .dxf.');
      }
      if (r.rc > 0) dwgNote = 'Một vài phần trong file DWG đọc chưa trọn, hãy soát lại bản vẽ.';
      u8 = r.out;
    }
    if (PD.isBinaryDxf(u8)) throw new Error('Đây là DXF dạng nhị phân, chưa đọc được.\nTrong AutoCAD lưu lại DXF, ở mục Tools > Options của hộp Save As bỏ chọn "Binary" (lưu dạng ASCII).');
    busy(true, 'Đang đọc bản vẽ...');
    await new Promise(r => setTimeout(r, 50));
    const text = PD.decodeText(u8, PD.dxfCodepage(u8));
    if (!/SECTION/.test(text.slice(0, 5000)) && !/ENTITIES/.test(text)) { busy(false); throw new Error('File này không phải bản vẽ DXF.'); }
    const d = PD.parseDxf(text);
    busy(false);
    if (!d.polys.length && !d.texts.length) throw new Error('Bản vẽ không có đường nét nào đọc được (chỉ đọc nét trong Model).');
    const place = placeDxf(d);
    for (const p of d.polys) { roundArr(p.p); delete p.b; }
    for (const t of d.texts) { t.x = Math.round(t.x * 1000) / 1000; t.y = Math.round(t.y * 1000) / 1000; t.h = Math.round(t.h * 1000) / 1000; t.r = Math.round(t.r * 10000) / 10000; }
    const save = { polys: d.polys, texts: d.texts, dots: d.dots, bbox: d.bbox, name, v: 2 };
    const ok = Store.set('d_' + cur.meta.id, JSON.stringify(save));
    prepDxf(save);
    dxf = save;
    cur.meta.dxfName = name; saveProjects();
    if (cur.sat) cur.sat.dxfOn = true; renderBgPanel();
    if (!cur.points.length) fitAll();
    requestDraw();
    if ($('bg').classList.contains('on')) renderBg();
    let msg = 'Đã nạp bản vẽ' + (isDwgFile ? ' DWG' : '') + ': ' + d.stats.polys + ' nét, ' + d.stats.texts + ' chữ';
    const sk = Object.entries(d.stats.skipped || {}).sort((a, b) => b[1] - a[1]);
    if (sk.length) msg += '\nChưa đọc được: ' + sk.slice(0, 5).map(([k, n]) => n + ' ' + (SKIP_VN[k] || k)).join(', ') + (sk.length > 5 ? '...' : '');
    if (dwgNote) msg += '\n' + dwgNote;
    if (d.stats.truncated) msg += '\nBản vẽ quá lớn, chỉ lấy một phần.';
    if (place.note) msg += '\n' + place.note;
    if (!ok) msg += '\nKhông lưu được bản vẽ vào máy, lần sau phải nạp lại.';
    toast(msg, place.note || sk.length ? 5000 : 3500);
    checkOverlap();
  }
  // Bản vẽ nằm gần các điểm không (so khung bao, có chừa lề)
  function bboxNear(pb, db) {
    if (!pb || !db) return false;
    const pad = Math.max(db[2] - db[0], db[3] - db[1], pb[2] - pb[0], pb[3] - pb[1]) * 0.5 + 50;
    return !(pb[2] < db[0] - pad || pb[0] > db[2] + pad || pb[3] < db[1] - pad || pb[1] > db[3] + pad);
  }
  // Bản vẽ vẽ theo hệ nào: tự so với hệ đang xem và hệ còn lại, đổi về hệ gốc để lưu (X DXF = E, Y DXF = N)
  // dời, xoay cả các thông tin bắt điểm của nét (tâm, đỉnh gốc, cung) chứ không chỉ các đỉnh vẽ
  function xformPolyExtra(p, f, rnd) {
    const R = v => rnd ? Math.round(v * 1000) / 1000 : v;
    if (p.cc) { const w = f(p.cc[0], p.cc[1]); p.cc = [R(w[0]), R(w[1])]; }
    if (p.v) for (let i = 0; i < p.v.length; i += 2) { const w = f(p.v[i], p.v[i + 1]); p.v[i] = R(w[0]); p.v[i + 1] = R(w[1]); }
    if (p.arcs) p.arcs = p.arcs.map(c => { const w = f(c[0], c[1]); return [R(w[0]), R(w[1]), c[2]]; });
  }
  function placeDxf(d) {
    if (!cur || !cur.points.length || !d.bbox) return {};
    let T = LT;
    if (!T && cur.local && cur.local.o) { const t = calcLocal(cur.local, cur.points); if (t && !t.err) T = t; }
    const pbO = bboxPoints();
    let pbL = null;
    if (T) {
      let a = Infinity, b = Infinity, c = -Infinity, e = -Infinity;
      for (const p of cur.points) { const q = toLocal(T, p.E, p.N); a = Math.min(a, q.E); c = Math.max(c, q.E); b = Math.min(b, q.N); e = Math.max(e, q.N); }
      pbL = [a, b, c, e];
    }
    const nearO = bboxNear(pbO, d.bbox), nearL = bboxNear(pbL, d.bbox);
    const conv = () => {
      const f = (x, y) => { const w = fromLocal(T, x, y); return [w.E, w.N]; };
      let a = Infinity, b = Infinity, c = -Infinity, e = -Infinity;
      const grow = (x, y) => { if (x < a) a = x; if (x > c) c = x; if (y < b) b = y; if (y > e) e = y; };
      for (const p of d.polys) { for (let i = 0; i < p.p.length; i += 2) { const w = f(p.p[i], p.p[i + 1]); p.p[i] = w[0]; p.p[i + 1] = w[1]; grow(w[0], w[1]); } xformPolyExtra(p, f, false); }
      for (const t of d.texts) { const w = f(t.x, t.y); t.x = w[0]; t.y = w[1]; t.r = (t.r || 0) - T.phi; grow(w[0], w[1]); }
      for (const o of d.dots || []) { const w = f(o.x, o.y); o.x = w[0]; o.y = w[1]; grow(w[0], w[1]); }
      if (isFinite(a)) d.bbox = [a, b, c, e];
    };
    if (LT) {
      if (nearL) { conv(); return {}; }
      if (nearO) return { note: 'Bản vẽ vẽ theo hệ tọa độ gốc trong file, app đã đặt cho khớp hệ đang xem.' };
    } else {
      if (nearO) return {};
      if (T && nearL) { conv(); return { note: 'Bản vẽ vẽ theo hệ giả định (gốc ' + T.o + '), app đã đổi cho khớp hệ đang xem.' }; }
    }
    return {};
  }
  // ---------- Khớp nền DXF bằng 2 cặp điểm (như lệnh ALIGN của AutoCAD) ----------
  let AL = null;   // { step: 0..3, B: [[x,y],...] điểm trên bản vẽ, A: [{E,N,name}] điểm trong app, res }
  function alStart() {
    if (!cur) return;
    if (!dxf) { toast('Chưa có bản vẽ nền. Vào Nhập điểm, chọn Bản vẽ DXF làm nền.', 2400); return; }
    if (cur.points.length < 2) { toast('File đang mở cần ít nhất 2 điểm có tọa độ để khớp.', 2400); return; }
    if (cur.sat && cur.sat.dxfOn === false) { cur.sat.dxfOn = true; renderBgPanel(); }
    if (slide) stopSlide(); if (cslide) stopCSlide(); joinMode = false; tapCircle = null; cenSel = null;
    select(-1);
    AL = { step: 0, B: [], A: [] };
    updateTapBar(); updateModeBar(); requestDraw();
  }
  function alCancel() { AL = null; updateModeBar(); requestDraw(); }
  // bắt dính vào đầu mút, đỉnh, giao điểm của nét DXF gần chỗ chạm
  // ---------- Bắt điểm trên nét nền DXF/DWG (như AutoCAD) ----------
  // trả về các điểm bắt được quanh (x, y) trên màn hình: đầu mút, giao điểm, tâm, trung điểm, vuông góc, gần nhất
  const DXF_PRI = { 'điểm': 0, 'đầu mút': 1, 'giao điểm': 1.4, 'tâm': 1.6, 'trung điểm': 2, 'vuông góc': 2.6, 'gần nhất': 4 };
  function dxfCands(x, y, base, os, R) {
    os = os || {}; R = R || 26;
    const out = [];
    if (!dxf || !dxf.polys || (cur && cur.sat && cur.sat.dxfOn === false)) return out;
    const w0 = s2w(x - R, y - R), w1 = s2w(x + R, y + R), w2 = s2w(x - R, y + R), w3 = s2w(x + R, y - R);
    const bx = [Math.min(w0[0], w1[0], w2[0], w3[0]), Math.min(w0[1], w1[1], w2[1], w3[1]), Math.max(w0[0], w1[0], w2[0], w3[0]), Math.max(w0[1], w1[1], w2[1], w3[1])];
    const inB = (ex, ny) => ex >= bx[0] && ex <= bx[2] && ny >= bx[1] && ny <= bx[3];
    const add = (ex, ny, kind, dd) => { const q = w2s(ex, ny), d = dd != null ? dd : Math.hypot(q[0] - x, q[1] - y); if (d <= R) out.push({ w: [ex, ny], kind, d }); };
    const wq = s2w(x, y), Rw = R / V.s;
    const segs = [];
    const segIn = (x1, y1, x2, y2) => !(Math.max(x1, x2) < bx[0] || Math.min(x1, x2) > bx[2] || Math.max(y1, y2) < bx[1] || Math.min(y1, y2) > bx[3]);
    const center = (cx, cy, r) => {   // tâm: khi chữ thập gần tâm, hoặc đường tròn nhỏ trên màn hình mà chữ thập ở sát nét
      if (os.cen === 0) return;
      const q = w2s(cx, cy), dcen = Math.hypot(q[0] - x, q[1] - y);
      if (dcen <= R) add(cx, cy, 'tâm', dcen);   // tâm chỉ bắt khi chữ thập ở gần tâm
    };
    for (const p of dxf.polys) {
      if (p.dm) continue;   // nét thuộc Dim: không bắt
      const b = p.b;
      if (b[2] < bx[0] || b[0] > bx[2] || b[3] < bx[1] || b[1] > bx[3]) {
        if (p.cc && (p.k === 'c' || p.k === 'a') && p.r > 0) center(p.cc[0], p.cc[1], p.r);
        continue;
      }
      const a = p.p, n = a.length / 2;
      // đầu mút, đỉnh
      if (os.end !== 0) {
        if (!p.k) { for (let i = 0; i < a.length; i += 2) if (inB(a[i], a[i + 1])) add(a[i], a[i + 1], 'đầu mút'); }
        else if (p.v) { for (let i = 0; i < p.v.length; i += 2) if (inB(p.v[i], p.v[i + 1])) add(p.v[i], p.v[i + 1], 'đầu mút'); }
        else if (p.k === 'a' || p.k === 'cv') { add(a[0], a[1], 'đầu mút'); add(a[a.length - 2], a[a.length - 1], 'đầu mút'); }
      }
      // trung điểm
      if (os.mid !== 0) {
        if (!p.k) { for (let i = 0; i + 3 < a.length; i += 2) { const mx = (a[i] + a[i + 2]) / 2, my = (a[i + 1] + a[i + 3]) / 2; if (inB(mx, my)) add(mx, my, 'trung điểm'); } }
        else if (p.k === 'a' && p.cc && n >= 3) {
          const j = Math.floor((n - 1) / 2);
          let mx = a[j * 2], my = a[j * 2 + 1];
          if ((n - 1) % 2) { mx = (a[j * 2] + a[j * 2 + 2]) / 2; my = (a[j * 2 + 1] + a[j * 2 + 3]) / 2; const L = Math.hypot(mx - p.cc[0], my - p.cc[1]) || 1; mx = p.cc[0] + (mx - p.cc[0]) * p.r / L; my = p.cc[1] + (my - p.cc[1]) * p.r / L; }
          add(mx, my, 'trung điểm');
        } else if (p.v) {
          // đoạn thẳng giữa hai đỉnh gốc liền nhau của đa tuyến có cung
          let j = 0;
          const idx = [];
          for (let i = 0; i < p.v.length; i += 2) { while (j < n && Math.hypot(a[j * 2] - p.v[i], a[j * 2 + 1] - p.v[i + 1]) > 1e-3) j++; idx.push(j); }
          for (let i = 0; i + 1 < idx.length; i++) if (idx[i] < n && idx[i + 1] === idx[i] + 1) { const mx = (p.v[i * 2] + p.v[i * 2 + 2]) / 2, my = (p.v[i * 2 + 1] + p.v[i * 2 + 3]) / 2; if (inB(mx, my)) add(mx, my, 'trung điểm'); }
        }
      }
      // tâm
      if (p.cc && (p.k === 'c' || p.k === 'a') && p.r > 0) center(p.cc[0], p.cc[1], p.r);
      else if (p.cc && p.k === 'cv') { if (os.cen !== 0) add(p.cc[0], p.cc[1], 'tâm'); }
      if (p.arcs) for (const c of p.arcs) center(c[0], c[1], c[2]);
      for (let i = 0; i + 3 < a.length && segs.length < 1500; i += 2) if (segIn(a[i], a[i + 1], a[i + 2], a[i + 3])) segs.push([a[i], a[i + 1], a[i + 2], a[i + 3], p]);
    }
    // đưa điểm trên nét cong về đúng đường tròn thật (nét nền là các đoạn nhỏ)
    const toRing = (p, ex, ny) => {
      if (p.cc && (p.k === 'c' || p.k === 'a') && p.r > 0) { const L = Math.hypot(ex - p.cc[0], ny - p.cc[1]) || 1; return [p.cc[0] + (ex - p.cc[0]) * p.r / L, p.cc[1] + (ny - p.cc[1]) * p.r / L]; }
      if (p.arcs) for (const c of p.arcs) { const L = Math.hypot(ex - c[0], ny - c[1]); if (L > 0 && Math.abs(L - c[2]) < Math.max(c[2] * 0.01, 1e-3)) return [c[0] + (ex - c[0]) * c[2] / L, c[1] + (ny - c[1]) * c[2] / L]; }
      return [ex, ny];
    };
    const foot = (x1, y1, x2, y2, px, py) => { const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy; const t = L2 ? ((px - x1) * dx + (py - y1) * dy) / L2 : 0; return [t, x1 + t * dx, y1 + t * dy]; };
    // gần nhất
    if (os.nea !== 0) {
      let best = null, bd = Rw;
      for (const s of segs) { const f = foot(s[0], s[1], s[2], s[3], wq[0], wq[1]); const t = Math.max(0, Math.min(1, f[0])); const ex = s[0] + t * (s[2] - s[0]), ny = s[1] + t * (s[3] - s[1]); const d = Math.hypot(ex - wq[0], ny - wq[1]); if (d < bd) { bd = d; best = [s[4], ex, ny]; } }
      if (best) { const q = toRing(best[0], best[1], best[2]); add(q[0], q[1], 'gần nhất'); }
    }
    // vuông góc từ điểm trước
    if (base && os.per !== 0) {
      const done = new Set();
      for (const s of segs) {
        const p = s[4];
        if (!p.k || (p.k === 'cv' && !(p.arcs && p.arcs.some(c => Math.abs(Math.hypot(s[0] - c[0], s[1] - c[1]) - c[2]) < 1e-3 && Math.abs(Math.hypot(s[2] - c[0], s[3] - c[1]) - c[2]) < 1e-3)))) {
          const f = foot(s[0], s[1], s[2], s[3], base[0], base[1]);
          if (f[0] > 1e-6 && f[0] < 1 - 1e-6) add(f[1], f[2], 'vuông góc');
        } else if (p.cc && (p.k === 'c' || p.k === 'a') && !done.has(p)) {
          done.add(p);
          const L = Math.hypot(base[0] - p.cc[0], base[1] - p.cc[1]); if (!L) continue;
          for (const sg of [1, -1]) { const ex = p.cc[0] + sg * (base[0] - p.cc[0]) * p.r / L, ny = p.cc[1] + sg * (base[1] - p.cc[1]) * p.r / L; if (p.k === 'c' || segs.some(t => t[4] === p && foot(t[0], t[1], t[2], t[3], ex, ny)[0] >= -0.01 && foot(t[0], t[1], t[2], t[3], ex, ny)[0] <= 1.01 && Math.hypot(ex - foot(t[0], t[1], t[2], t[3], ex, ny)[1], ny - foot(t[0], t[1], t[2], t[3], ex, ny)[2]) < p.r * 0.01 + 1e-4)) add(ex, ny, 'vuông góc'); }
        }
      }
    }
    // giao điểm (nét cong thì tính đúng với đường tròn thật)
    if (os.int !== 0) {
      let S = segs;
      if (S.length > 160) {   // nhiều nét quá: chỉ xét các đoạn gần chữ thập nhất
        const dd = sg => { const dx = sg[2] - sg[0], dy = sg[3] - sg[1], L2 = dx * dx + dy * dy; const t = L2 ? Math.max(0, Math.min(1, ((wq[0] - sg[0]) * dx + (wq[1] - sg[1]) * dy) / L2)) : 0; return Math.hypot(sg[0] + t * dx - wq[0], sg[1] + t * dy - wq[1]); };
        S = segs.map(sg => [dd(sg), sg]).sort((u, v) => u[0] - v[0]).slice(0, 160).map(u => u[1]);
      }
      for (let i = 0; i < S.length; i++) for (let j = i + 1; j < S.length; j++) {
        const A = S[i], B = S[j]; if (A[4] === B[4] && !A[4].k) { /* cùng đa tuyến: đỉnh đã có */ }
        const [x1, y1, x2, y2] = A, [x3, y3, x4, y4] = B;
        const den = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4); if (Math.abs(den) < 1e-12) continue;
        const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / den, u = -((x1 - x2) * (y1 - y3) - (y1 - y2) * (x1 - x3)) / den;
        if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) continue;
        if (A[4] === B[4] && ((t < 1e-6 || t > 1 - 1e-6) && (u < 1e-6 || u > 1 - 1e-6))) continue;   // hai đoạn liền nhau của cùng một nét
        let ix = x1 + t * (x2 - x1), iy = y1 + t * (y2 - y1);
        const ca = A[4].cc && (A[4].k === 'c' || A[4].k === 'a'), cb = B[4].cc && (B[4].k === 'c' || B[4].k === 'a');
        if (ca !== cb) {   // một đường thẳng cắt một đường tròn: giải đúng
          const Lseg = ca ? B : A, Cp = ca ? A[4] : B[4];
          const dx = Lseg[2] - Lseg[0], dy = Lseg[3] - Lseg[1], fx = Lseg[0] - Cp.cc[0], fy = Lseg[1] - Cp.cc[1];
          const qa = dx * dx + dy * dy, qb = 2 * (fx * dx + fy * dy), qc = fx * fx + fy * fy - Cp.r * Cp.r, disc = qb * qb - 4 * qa * qc;
          if (qa > 0 && disc >= 0) {
            let bestP = null, bd = Infinity;
            for (const sg of [1, -1]) { const tt = (-qb + sg * Math.sqrt(disc)) / (2 * qa); const px = Lseg[0] + tt * dx, py = Lseg[1] + tt * dy; const d = Math.hypot(px - ix, py - iy); if (d < bd) { bd = d; bestP = [px, py]; } }
            if (bestP && bd < Cp.r * 0.02 + 1e-3) { ix = bestP[0]; iy = bestP[1]; }
          }
        } else if (ca && cb && A[4] !== B[4]) { const q = toRing(A[4], ix, iy); ix = q[0]; iy = q[1]; }
        add(ix, iy, 'giao điểm');
      }
    }
    if (os.pt !== 0) for (const o of dxf.dots || []) if (!o.dm && inB(o.x, o.y)) add(o.x, o.y, 'điểm');
    return out;
  }
  // điểm bắt tốt nhất trên nền (dùng khi khớp nền bằng 2 điểm): không lấy gần nhất, vuông góc
  function dxfSnap(x, y) {
    const c = dxfCands(x, y, null, { nea: 0, per: 0 }, 26);
    if (!c.length) return null;
    c.sort((a, b) => (a.d + DXF_PRI[a.kind] * 5) - (b.d + DXF_PRI[b.kind] * 5));
    return { x: c[0].w[0], y: c[0].w[1], kind: c[0].kind };
  }
  function alTap(x, y) {
    if (!AL || AL.step > 3) return;
    if (AL.step === 0 || AL.step === 2) {
      const sn = dxfSnap(x, y);
      if (!sn) { toast('Chạm gần đầu mút, góc hoặc giao điểm của nét bản vẽ.', 1800); return; }
      AL.B.push([sn.x, sn.y]); AL.lastKind = sn.kind;
    } else {
      const i = nearestPointIdx(x, y);
      if (i < 0) { toast('Chạm vào một điểm có tọa độ trong app.', 1800); return; }
      const p = cur.points[i];
      if (AL.step === 3 && AL.A[0].name === p.name && AL.A[0].E === p.E) { toast('Chọn điểm khác với điểm thứ nhất.', 1800); return; }
      AL.A.push({ E: p.E, N: p.N, name: p.name });
    }
    AL.step++;
    if (AL.step === 4) alCompute();
    updateModeBar(); requestDraw();
  }
  function alCalc(B, A) {
    const bL = Math.hypot(B[1][0] - B[0][0], B[1][1] - B[0][1]), aL = Math.hypot(A[1].E - A[0].E, A[1].N - A[0].N);
    if (bL < 1e-6) return null;
    const th = Math.atan2(A[1].N - A[0].N, A[1].E - A[0].E) - Math.atan2(B[1][1] - B[0][1], B[1][0] - B[0][0]);
    const c = Math.cos(th), s = Math.sin(th);
    const f = (x, y) => { const dx = x - B[0][0], dy = y - B[0][1]; return [A[0].E + dx * c - dy * s, A[0].N + dx * s + dy * c]; };
    return { th, c, s, f, bL, aL, dL: aL - bL, shift: Math.hypot(A[0].E - B[0][0], A[0].N - B[0][1]) };
  }
  function alCompute() {
    const r = alCalc(AL.B, AL.A);
    if (!r) { toast('Hai điểm trên bản vẽ trùng nhau, chọn lại.', 2000); AL = { step: 0, B: [], A: [] }; return; }
    AL.res = r;
  }
  function angDMS(rad) {
    let d = rad * 180 / Math.PI; while (d > 180) d -= 360; while (d <= -180) d += 360;
    const sg = d < 0 ? '-' : ''; d = Math.abs(d);
    let D = Math.floor(d), M = Math.floor((d - D) * 60), Sx = Math.round(((d - D) * 60 - M) * 60);
    if (Sx === 60) { Sx = 0; M++; } if (M === 60) { M = 0; D++; }
    return sg + D + '°' + String(M).padStart(2, '0') + "'" + String(Sx).padStart(2, '0') + '"';
  }
  function alBig(r) { return Math.abs(r.dL) > Math.max(0.02, r.aL * 0.001); }
  function renderAlignBar(bar) {
    bar.style.display = 'flex'; $('bottom').style.display = 'none';
    const st = AL.step;
    const msg = ['Bước 1/4: chạm điểm thứ nhất trên <b>bản vẽ</b> (đầu mút, góc nhà, tim cột).',
      'Bước 2/4: chạm điểm tương ứng trong <b>app</b>.',
      'Bước 3/4: chạm điểm thứ hai trên <b>bản vẽ</b>, nên ở xa điểm thứ nhất.',
      'Bước 4/4: chạm điểm tương ứng thứ hai trong <b>app</b>.'];
    if (st < 4) {
      bar.innerHTML = '<div class="mbT"><b>Khớp nền bằng 2 điểm</b><span>' + msg[st] + (st > 0 && st % 2 === 1 && AL.lastKind ? '<br>Đã bắt vào ' + AL.lastKind + ' của bản vẽ.' : '') + '</span></div>' +
        '<div class="mbB"><button class="btn" id="alBack"' + (st ? '' : ' disabled') + '>↶ Chọn lại bước trước</button><button class="btn" id="alCancel">Hủy</button></div>';
      $('alBack').onclick = () => { if (!AL.step) return; AL.step--; if (AL.step % 2 === 0) AL.B.pop(); else AL.A.pop(); updateModeBar(); requestDraw(); };
      $('alCancel').onclick = alCancel;
      return;
    }
    const r = AL.res, big = alBig(r);
    bar.innerHTML = '<div class="mbT"><b>Khớp ' + esc(AL.A[0].name) + ' và ' + esc(AL.A[1].name) + '</b>' +
      '<span>Bản vẽ xoay ' + angDMS(r.th) + ' và dời cho ' + esc(AL.A[0].name) + ' trùng đúng. Không co giãn.</span>' +
      '<span>Bản vẽ dài ' + fmt(r.bL) + ' m, trong app dài ' + fmt(r.aL) + ' m, <b style="color:' + (big ? 'var(--red)' : 'var(--green)') + '">lệch ' + (Math.abs(r.dL) < 1 ? Math.round(Math.abs(r.dL) * 1000) + ' mm' : fmt(Math.abs(r.dL)) + ' m') + '</b>.' +
      (big ? '<br>Lệch lớn: có thể chọn nhầm điểm hoặc bản vẽ khác tỷ lệ.' : '') + '</span></div>' +
      '<div class="mbB"><button class="btn" id="alRedo">Làm lại</button><button class="btn" id="alCancel">Hủy</button><button class="btn pri" id="alApply">Áp dụng</button></div>';
    $('alRedo').onclick = () => { AL = { step: 0, B: [], A: [] }; updateModeBar(); requestDraw(); };
    $('alCancel').onclick = alCancel;
    $('alApply').onclick = alApply;
  }
  function alApply() {
    if (!AL || !AL.res || !dxf) return;
    const r = AL.res, f = r.f;
    const prev = Store.get('d_' + cur.meta.id) || JSON.stringify({ polys: dxf.polys.map(p => ({ p: p.p, c: p.c, l: p.l })), texts: dxf.texts, dots: dxf.dots, bbox: dxf.bbox, name: dxf.name });
    let a = Infinity, b = Infinity, c = -Infinity, e = -Infinity;
    const grow = (x, y) => { if (x < a) a = x; if (x > c) c = x; if (y < b) b = y; if (y > e) e = y; };
    for (const p of dxf.polys) { for (let i = 0; i < p.p.length; i += 2) { const w = f(p.p[i], p.p[i + 1]); p.p[i] = Math.round(w[0] * 1000) / 1000; p.p[i + 1] = Math.round(w[1] * 1000) / 1000; grow(p.p[i], p.p[i + 1]); } xformPolyExtra(p, f, true); delete p.b; }
    for (const t of dxf.texts) { const w = f(t.x, t.y); t.x = Math.round(w[0] * 1000) / 1000; t.y = Math.round(w[1] * 1000) / 1000; t.r = Math.round(((t.r || 0) + r.th) * 10000) / 10000; grow(t.x, t.y); }
    for (const o of dxf.dots || []) { const w = f(o.x, o.y); o.x = w[0]; o.y = w[1]; grow(o.x, o.y); }
    if (isFinite(a)) dxf.bbox = [a, b, c, e];
    const save = { polys: dxf.polys.map(p => { const q = Object.assign({}, p); delete q.b; return q; }), texts: dxf.texts, dots: dxf.dots, bbox: dxf.bbox, name: dxf.name || cur.meta.dxfName, v: dxf.v, aligned: { at: Date.now(), A: AL.A.map(q => q.name), dL: r.dL } };
    const ok = Store.set('d_' + cur.meta.id, JSON.stringify(save));
    Store.set('dprev_' + cur.meta.id, prev);
    prepDxf(dxf);
    AL = null; updateModeBar(); requestDraw();
    lastDel = { dxfPrev: prev };
    showUndo(ok ? 'Đã khớp nền theo 2 điểm' : 'Đã khớp nền nhưng chưa lưu được vào máy', 8000);
  }
  function alRevert(prevRaw) {
    let d; try { d = JSON.parse(prevRaw); } catch (e) { return; }
    const cur2 = Store.get('d_' + cur.meta.id);
    Store.set('d_' + cur.meta.id, prevRaw);
    if (cur2) Store.set('dprev_' + cur.meta.id, cur2);
    prepDxf(d); dxf = d; requestDraw();
    if ($('bg').classList.contains('on')) renderBg();
    toast('Đã trả nền về vị trí trước khi khớp', 1800);
  }
  function drawAlign() {
    const light = S.theme === 'light';
    const mk = (pt, col, lbl, sq) => {
      const q = w2s(pt[0], pt[1]);
      ctx.save(); ctx.lineWidth = 3; ctx.strokeStyle = col; ctx.fillStyle = col;
      if (sq) ctx.strokeRect(q[0] - 9, q[1] - 9, 18, 18); else { ctx.beginPath(); ctx.arc(q[0], q[1], 11, 0, Math.PI * 2); ctx.stroke(); }
      ctx.beginPath(); ctx.moveTo(q[0] - 14, q[1]); ctx.lineTo(q[0] + 14, q[1]); ctx.moveTo(q[0], q[1] - 14); ctx.lineTo(q[0], q[1] + 14); ctx.lineWidth = 1.5; ctx.stroke();
      ctx.font = 'bold 14px system-ui'; ctx.lineWidth = 4; ctx.strokeStyle = light ? '#fff' : '#000'; ctx.strokeText(lbl, q[0] + 13, q[1] - 12); ctx.fillText(lbl, q[0] + 13, q[1] - 12);
      ctx.restore(); return q;
    };
    for (let i = 0; i < AL.B.length; i++) {
      const qb = mk(AL.B[i], '#00c8ff', 'Bản vẽ ' + (i + 1), true);
      if (AL.A[i]) {
        const qa = mk([AL.A[i].E, AL.A[i].N], '#ff2d95', 'App ' + (i + 1), false);
        ctx.save(); ctx.setLineDash([6, 5]); ctx.lineWidth = 2; ctx.strokeStyle = '#ffb020';
        ctx.beginPath(); ctx.moveTo(qb[0], qb[1]); ctx.lineTo(qa[0], qa[1]); ctx.stroke(); ctx.restore();
      }
    }
    // xem trước: vẽ bản vẽ sau khi khớp bằng nét mảnh
    if (AL.res) {
      const f = AL.res.f, vb = viewWorldBox();
      ctx.save(); ctx.strokeStyle = '#00c8ff'; ctx.globalAlpha = 0.85; ctx.lineWidth = 1.2; ctx.beginPath();
      let n = 0;
      for (const p of dxf.polys) {
        if (n > 40000) break;
        const a = p.p; let first = true;
        for (let i = 0; i < a.length; i += 2) {
          const w = f(a[i], a[i + 1]); const q = w2s(w[0], w[1]);
          if (first) { ctx.moveTo(q[0], q[1]); first = false; } else ctx.lineTo(q[0], q[1]);
          n++;
        }
      }
      ctx.stroke(); ctx.restore();
    }
  }
  function checkOverlap() {
    const pb = bboxPoints(); if (!pb || !dxf || !dxf.bbox) return;
    const db = dxf.bbox;
    const pad = Math.max(db[2] - db[0], db[3] - db[1], pb[2] - pb[0], pb[3] - pb[1]) * 0.5 + 50;
    const sep = pb[2] < db[0] - pad || pb[0] > db[2] + pad || pb[3] < db[1] - pad || pb[1] > db[3] + pad;
    if (sep) {
      // thử xem đảo N/E có khớp không
      const swapped = !(pb[3] < db[0] - pad || pb[1] > db[2] + pad || pb[2] < db[1] - pad || pb[0] > db[3] + pad);
      dialog('Bản vẽ và điểm không trùng nhau', 'Các điểm nằm cách xa bản vẽ nền, so cả hệ gốc lẫn hệ giả định đều không khớp.' + (swapped ? '\nCó vẻ N và E của file điểm bị đảo (trong AutoCAD: N là Y, E là X).' : '\nKiểm tra bản vẽ có vẽ cùng hệ tọa độ với file điểm không.'), [{ t: 'Đã hiểu', cls: 'pri' }]);
    }
  }

  // ---------- Đổi hệ giả định ----------
  const SYS = { mode: 'orig', o: '', d: '', N0: '0', E0: '0', Z0: '0' };
  function openSys() {
    if (!cur) return;
    if (cur.points.length < 2) { dialog('Chưa đủ điểm', 'Cần ít nhất 2 điểm (điểm gốc và điểm định hướng) để đổi hệ.', [{ t: 'Đóng', cls: 'pri' }]); return; }
    const c = cur.local || {};
    SYS.mode = LT ? 'local' : 'orig';
    SYS.o = c.o && cur.points.some(p => p.name === c.o) ? c.o : cur.points[0].name;
    SYS.d = c.d && cur.points.some(p => p.name === c.d) && c.d !== SYS.o ? c.d : cur.points.find(p => p.name !== SYS.o).name;
    SYS.N0 = c.N0 != null ? String(c.N0) : '0'; SYS.E0 = c.E0 != null ? String(c.E0) : '0'; SYS.Z0 = c.Z0 != null ? String(c.Z0) : '0';
    const opts = cur.points.map(p => '<option value="' + esc(p.name) + '">' + esc(p.name) + '</option>').join('');
    $('sysO').innerHTML = opts; $('sysD').innerHTML = opts;
    $('sysO').value = SYS.o; $('sysD').value = SYS.d;
    $('sysN0').value = SYS.N0; $('sysE0').value = SYS.E0; $('sysZ0').value = SYS.Z0;
    renderSys();
    openSheet('sys');
  }
  function sysCfg() {
    return { on: true, o: SYS.o, d: SYS.d, N0: PD.parseNum(SYS.N0), E0: PD.parseNum(SYS.E0), Z0: PD.parseNum(SYS.Z0) };
  }
  function renderSys() {
    setSeg($('sysMode'), SYS.mode);
    $('sysLocal').style.display = SYS.mode === 'local' ? 'flex' : 'none';
    let html = '', ok = true;
    if (SYS.mode === 'local') {
      const cfg = sysCfg();
      if (isNaN(cfg.N0) || isNaN(cfg.E0) || isNaN(cfg.Z0)) { html = '<div class="err">Tọa độ mới của điểm gốc phải là số.</div>'; ok = false; }
      else if (SYS.o === SYS.d) { html = '<div class="err">Điểm định hướng phải khác điểm gốc.</div>'; ok = false; }
      else {
        const T = calcLocal(cfg, cur.points);
        if (T.err) { html = '<div class="err">' + esc(T.err) + '</div>'; ok = false; }
        else {
          const o = cur.points.find(p => p.name === SYS.o), d = cur.points.find(p => p.name === SYS.d);
          const qo = dispOf(T, o), qd = dispOf(T, d);
          const az = ((Math.atan2(d.E - o.E, d.N - o.N) * 180 / Math.PI) + 360) % 360;
          const deg = Math.floor(az), mi = Math.floor((az - deg) * 60), se = ((az - deg) * 60 - mi) * 60;
          html = '<div class="note">Sau khi đổi:<br>' +
            '<b style="color:var(--text)">' + esc(o.name) + '</b>: N ' + fmt(qo.N) + ' · E ' + fmt(qo.E) + ' · Z ' + fmt(qo.Z) + '<br>' +
            '<b style="color:var(--text)">' + esc(d.name) + '</b>: N ' + fmt(qd.N) + ' · E ' + fmt(qd.E) + ' · Z ' + fmt(qd.Z) + '<br>' +
            'Khoảng cách ' + esc(o.name) + '–' + esc(d.name) + ': ' + fmt(T.L) + ' m · góc phương vị cũ ' + deg + '°' + String(mi).padStart(2, '0') + "'" + se.toFixed(0).padStart(2, '0') + '"</div>';
          if (o.Z == null) html += '<div class="warn">Điểm gốc không có cao độ Z, nên Z các điểm giữ nguyên như trong file.</div>';
          const prev = cur.points.slice(0, 6).map(p => { const q = dispOf(T, p); return '<tr><td>' + esc(p.name) + '</td><td>' + fmt(q.N) + '</td><td>' + fmt(q.E) + '</td><td>' + fmt(q.Z) + '</td></tr>'; }).join('');
          html += '<div class="prev"><table><tr><th>Tên</th><th>N mới</th><th>E mới</th><th>Z mới</th></tr>' + prev + '</table></div>';
        }
      }
    } else {
      html = '<div class="note">Hiện tọa độ đúng như trong file đã nạp.</div>';
    }
    $('sysMsg').innerHTML = html;
    $('sysGo').disabled = !ok;
  }
  $('sysMode').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; SYS.mode = b.dataset.v; renderSys(); });
  $('sysO').onchange = () => { SYS.o = $('sysO').value; renderSys(); };
  $('sysD').onchange = () => { SYS.d = $('sysD').value; renderSys(); };
  [['sysN0', 'N0'], ['sysE0', 'E0'], ['sysZ0', 'Z0']].forEach(([id, k]) => { $(id).addEventListener('input', () => { SYS[k] = $(id).value; renderSys(); }); });
  $('sysGo').onclick = () => {
    if (SYS.mode === 'local') {
      const cfg = sysCfg();
      const T = calcLocal(cfg, cur.points); if (!T || T.err) return;
      cur.local = cfg;
    } else if (cur.local) cur.local.on = false;
    // giữ nguyên chỗ đang nhìn trên màn hình
    refreshLocal();
    closeSheet('sys');
    updateCount(); updateInfo(); if ($('ls').classList.contains('on')) renderList();
    saveProject(); fitAll();
    toast(LT ? 'Đang dùng hệ giả định\nGốc ' + LT.o + ', trục N qua ' + LT.d : 'Đang dùng hệ tọa độ gốc');
  };
  $('btnSys').onclick = openSys;
  $('mapTitle').onclick = openSys;

  // ---------- Xuất CSV ----------
  // Chữ trong DXF: ký tự ngoài ASCII ghi dạng \U+XXXX để AutoCAD đọc đúng tiếng Việt
  function dxfStr(t) { return String(t).replace(/[\r\n]+/g, ' ').replace(/[^\x20-\x7e]/g, ch => '\\U+' + ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')); }
  function buildDxf(only) {
    const PL = only || cur.points;
    const out = [];
    const g = (c, v) => { out.push(String(c)); out.push(String(v)); };
    const nf = v => (Math.round(v * 1e4) / 1e4).toFixed(4);
    const pts = PL.map(p => disp(p));
    // cỡ chữ theo khoảng cách giữa các điểm
    let minE = Infinity, minN = Infinity, maxE = -Infinity, maxN = -Infinity;
    for (const q of pts) { minE = Math.min(minE, q.E); maxE = Math.max(maxE, q.E); minN = Math.min(minN, q.N); maxN = Math.max(maxN, q.N); }
    const nn = [];
    for (let i = 0; i < pts.length && i < 400; i++) { let b = Infinity; for (let j = 0; j < pts.length; j++) if (j !== i) { const d = Math.hypot(pts[i].E - pts[j].E, pts[i].N - pts[j].N); if (d > 1e-6 && d < b) b = d; } if (isFinite(b)) nn.push(b); }
    nn.sort((a, b) => a - b);
    const med = nn.length ? nn[Math.floor(nn.length / 2)] : Math.max(maxE - minE, maxN - minN, 10) / 10;
    const h = Math.min(2, Math.max(0.1, Math.round(med * 0.15 * 100) / 100));
    const layers = [['DIEM', 1], ['TEN_DIEM', 7], ['CAO_DO', 3], ['DUONG_NOI', 4], ['DUONG_TRON', 6]].concat(window.CAD ? CAD.dxfLayers() : []);
    g(0, 'SECTION'); g(2, 'HEADER');
    g(9, '$ACADVER'); g(1, 'AC1009');
    g(9, '$INSBASE'); g(10, '0.0'); g(20, '0.0'); g(30, '0.0');
    g(9, '$EXTMIN'); g(10, nf(minE)); g(20, nf(minN)); g(30, '0.0');
    g(9, '$EXTMAX'); g(10, nf(maxE)); g(20, nf(maxN)); g(30, '0.0');
    g(9, '$PDMODE'); g(70, 34);
    g(9, '$PDSIZE'); g(40, nf(h * 0.6));
    g(0, 'ENDSEC');
    g(0, 'SECTION'); g(2, 'TABLES');
    g(0, 'TABLE'); g(2, 'LTYPE'); g(70, 1);
    g(0, 'LTYPE'); g(2, 'CONTINUOUS'); g(70, 0); g(3, 'Solid line'); g(72, 65); g(73, 0); g(40, '0.0');
    g(0, 'ENDTAB');
    g(0, 'TABLE'); g(2, 'LAYER'); g(70, layers.length + 1);
    g(0, 'LAYER'); g(2, '0'); g(70, 0); g(62, 7); g(6, 'CONTINUOUS');
    for (const [n, c, off] of layers) { g(0, 'LAYER'); g(2, n); g(70, 0); g(62, off ? -Math.abs(c) : c); g(6, 'CONTINUOUS'); }
    g(0, 'ENDTAB');
    g(0, 'TABLE'); g(2, 'STYLE'); g(70, 1);
    g(0, 'STYLE'); g(2, 'STANDARD'); g(70, 0); g(40, '0.0'); g(41, '1.0'); g(50, '0.0'); g(71, 0); g(42, nf(h)); g(3, 'txt'); g(4, '');
    g(0, 'ENDTAB');
    g(0, 'ENDSEC');
    g(0, 'SECTION'); g(2, 'ENTITIES');
    PL.forEach((p, i) => {
      const q = pts[i], z = q.Z == null ? 0 : q.Z;
      g(0, 'POINT'); g(8, 'DIEM'); g(10, nf(q.E)); g(20, nf(q.N)); g(30, nf(z));
      g(0, 'TEXT'); g(8, 'TEN_DIEM'); g(10, nf(q.E + h * 0.5)); g(20, nf(q.N + h * 0.3)); g(30, nf(z)); g(40, nf(h)); g(1, dxfStr(p.name));
      if (q.Z != null) { g(0, 'TEXT'); g(8, 'CAO_DO'); g(10, nf(q.E + h * 0.5)); g(20, nf(q.N - h * 1.1)); g(30, nf(z)); g(40, nf(h * 0.8)); g(1, fmt(q.Z)); }
    });
    for (const ln of only ? [] : cur.lines || []) {
      if (!ln.pts || ln.pts.length < 2) continue;
      g(0, 'POLYLINE'); g(8, 'DUONG_NOI'); g(66, 1); g(10, '0.0'); g(20, '0.0'); g(30, '0.0'); g(70, ln.closed ? 1 : 0);
      for (const v of ln.pts) { const q = disp(v); g(0, 'VERTEX'); g(8, 'DUONG_NOI'); g(10, nf(q.E)); g(20, nf(q.N)); g(30, '0.0'); }
      g(0, 'SEQEND'); g(8, 'DUONG_NOI');
    }
    for (const c of only ? [] : cur.circles || []) {
      const q = disp({ name: '', N: c.N, E: c.E, Z: null });
      const vis = circleVisible(c);
      if (vis === null) { g(0, 'CIRCLE'); g(8, 'DUONG_TRON'); g(10, nf(q.E)); g(20, nf(q.N)); g(30, '0.0'); g(40, nf(c.R)); continue; }
      const rot = LT ? LT.phi : 0;
      for (const [a0, a1] of vis) {
        // góc phương vị (chiều kim đồng hồ từ Bắc) đổi ra góc DXF (ngược chiều kim đồng hồ từ trục X)
        const deg = v => ((((Math.PI / 2 - v + rot) * 180 / Math.PI) % 360) + 360) % 360;
        g(0, 'ARC'); g(8, 'DUONG_TRON'); g(10, nf(q.E)); g(20, nf(q.N)); g(30, '0.0'); g(40, nf(c.R)); g(50, nf(deg(a1))); g(51, nf(deg(a0)));
      }
    }
    if (window.CAD && !only) CAD.dxfEntities(g, nf);
    g(0, 'ENDSEC');
    g(0, 'EOF');
    return out.join('\r\n') + '\r\n';
  }
  function csvText(PL, head) {
    const lines = [];
    if (head) lines.push('Ten,N,E,Z');
    for (const p of PL) {
      const q = disp(p);
      const nm = /[",]/.test(p.name) ? '"' + p.name.replace(/"/g, '""') + '"' : p.name;
      lines.push(nm + ',' + fmt(q.N) + ',' + fmt(q.E) + ',' + (q.Z == null ? '' : fmt(q.Z)));
    }
    return lines.join('\r\n') + '\r\n';
  }
  function exportName(kind, nOnly) {
    const safe = cur.meta.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'diem';
    const fsafe = (cur.file ? cur.file.name : '').replace(/\.[A-Za-z0-9]{2,4}$/, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
    return safe + (fsafe ? '_' + fsafe : '') + (nOnly ? '_chon' + nOnly : '') + (LT ? '_gia_dinh' : '_goc') + '.' + kind;
  }
  async function exportCsv(only) {
    if (!cur || !cur.points.length) { toast('Chưa có điểm để xuất'); return; }
    const PL = only || cur.points;
    if (!PL.length) { toast('Chưa chọn điểm nào'); return; }
    const kind = await dialog('Xuất và chia sẻ file', 'Xuất ' + PL.length + (only ? ' điểm đã chọn' : ' điểm') + ' của file "' + (cur.file ? cur.file.name : '') + '" theo ' + (LT ? 'hệ giả định (gốc ' + LT.o + ')' : 'hệ tọa độ gốc') + '.',
      [{ t: 'File CSV', v: 'csv' }, { t: 'File DXF (AutoCAD)', v: 'dxf' }, { t: 'Hủy', v: null }]);
    if (!kind) return;
    const how = await dialog(kind === 'dxf' ? 'File DXF' : 'File CSV', 'Lưu vào máy: chọn thư mục trong máy, Google Drive hoặc OneDrive.\nChia sẻ: gửi qua Zalo, Gmail, Drive...',
      [{ t: 'Lưu vào máy', v: 'save' }, { t: 'Chia sẻ', v: 'share', cls: 'pri' }, { t: 'Hủy', v: null }]);
    if (!how) return;
    let text, mime;
    if (kind === 'dxf') { text = buildDxf(only); mime = 'application/dxf'; }
    else {
      const v = await dialog('Dòng tiêu đề', 'Có ghi dòng đầu "Ten,N,E,Z" không? Khi nạp vào máy toàn đạc thường chọn Không tiêu đề.',
        [{ t: 'Có tiêu đề', v: 'h' }, { t: 'Không tiêu đề', v: 'n', cls: 'pri' }, { t: 'Hủy', v: null }]);
      if (!v) return;
      text = csvText(PL, v === 'h'); mime = 'text/csv';
    }
    const fname = exportName(kind, only ? PL.length : 0);
    window.__lastExport = { fname, text, how, kind };
    if (how === 'share') {
      if (hasBridge && Android.shareFile) { Android.shareFile(fname, mime, text); return; }
      try {
        const f = new File([text], fname, { type: mime });
        if (navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f], title: fname }); return; }
      } catch (e) { }
    }
    if (hasBridge && Android.exportFile) { Android.exportFile(fname, mime, text); return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: mime })); a.download = fname;
    document.body.appendChild(a); a.click(); a.remove();
  }
  let lastSaved = '';
  window.onShareFail = function (m) { dialog('Không chia sẻ được', m + (lastSaved ? '\nFile đã lưu ở ' + lastSaved + ' trong bộ nhớ máy, bạn mở Quản lý file để gửi file đó.' : '\nBạn thử Lưu vào máy rồi gửi file đó.'), [{ t: 'Đóng', cls: 'pri' }]); };
  window.onExportDone = function (ok) { toast(ok ? 'Đã lưu file' : 'Chưa lưu file'); };

  // ---------- Đổi giữa hệ đang hiển thị và hệ gốc ----------
  function toOrig(N, E, Z) {
    if (!LT) return { N, E, Z };
    const w = fromLocal(LT, E, N);
    return { N: w.N, E: w.E, Z: Z == null ? null : (LT.Z1 == null ? Z : Z - LT.Z0 + LT.Z1) };
  }
  function sysName() { return LT ? 'hệ giả định (gốc ' + LT.o + ')' : 'hệ tọa độ gốc trong file'; }
  function num(v) { return PD.parseNum(String(v == null ? '' : v)); }
  function numOrNull(v) { const t = String(v == null ? '' : v).trim(); if (!t) return null; const n = PD.parseNum(t); return isNaN(n) ? NaN : n; }

  // ---------- ＋ Điểm: nhập tay, sửa ----------
  let ptEdit = -1;
  function nextName(prefix) {
    const re = new RegExp('^' + prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\d+)$');
    let mx = 0;
    for (const p of cur.points) { const m = re.exec(p.name); if (m) mx = Math.max(mx, +m[1]); }
    return mx + 1;
  }
  function openPointForm(idx) {
    if (!cur) return;
    if (idx != null && idx >= 0 && cur.points[idx] && cur.points[idx].lk) { lockedMsg(cur.points[idx]); return; }
    ptEdit = idx == null ? -1 : idx;
    $('ptTitle').textContent = ptEdit >= 0 ? 'Sửa điểm' : 'Thêm điểm';
    $('ptSys').textContent = 'Nhập theo ' + sysName() + '.';
    if (ptEdit >= 0) {
      const p = cur.points[ptEdit], d = disp(p);
      $('ptName').value = p.name; $('ptN').value = fmt(d.N); $('ptE').value = fmt(d.E); $('ptZ').value = d.Z == null ? '' : fmt(d.Z);
    } else {
      $('ptName').value = 'P' + nextName('P'); $('ptN').value = ''; $('ptE').value = ''; $('ptZ').value = '';
    }
    $('ptMsg').innerHTML = '';
    ptSession = [];
    $('ptMore').style.display = ptEdit >= 0 ? 'none' : '';
    $('ptGo').textContent = ptEdit >= 0 ? 'Lưu' : 'Lưu, kết thúc';
    openSheet('pt');
    setTimeout(() => $(ptEdit >= 0 ? 'ptN' : 'ptN').focus(), 80);
  }

  let ptSession = [];
  function nextAfter(name) {
    const m = name.match(/^(.*?)(\d+)$/);
    let cand;
    if (m) { let n = parseInt(m[2], 10) + 1; const w = m[2].length; do { cand = m[1] + String(n).padStart(w, '0'); n++; } while (cur.points.some(p => p.name === cand)); }
    else cand = name + nextName(name);
    return cand;
  }
  function finishPtSession() {
    closeSheet('pt');
    const pts = ptSession.map(n => cur.points.findIndex(p => p.name === n)).filter(i => i >= 0);
    if (pts.length === 1) select(pts[0], true);
    else if (pts.length > 1) {
      let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
      for (const i of pts) { const p = cur.points[i]; a = Math.min(a, p.E); c = Math.max(c, p.E); b = Math.min(b, p.N); d = Math.max(d, p.N); }
      const pad = Math.max(5, (c - a + d - b) * 0.15);
      fitBox([a - pad, b - pad, c + pad, d + pad]); select(-1); requestDraw();
      toast('Đã thêm ' + pts.length + ' điểm', 1600);
    }
    ptSession = [];
  }
  function savePt(more) {
    const name = $('ptName').value.trim();
    if (ptEdit < 0 && !more && !$('ptN').value.trim() && !$('ptE').value.trim() && ptSession.length) { finishPtSession(); return; }
    const N = num($('ptN').value), E = num($('ptE').value), Z = numOrNull($('ptZ').value);
    let err = '';
    if (!name) err = 'Nhập tên điểm.';
    else if (isNaN(N) || isNaN(E)) err = 'N và E phải là số.';
    else if (Z !== null && isNaN(Z)) err = 'Z phải là số hoặc để trống.';
    else if (cur.points.some((p, i) => p.name === name && i !== ptEdit)) err = 'Đã có điểm tên ' + name + '.';
    if (err) { $('ptMsg').innerHTML = '<div class="err">' + esc(err) + '</div>'; return; }
    const o = toOrig(N, E, Z);
    ensureFile();
    if (ptEdit >= 0) {
      const p = cur.points[ptEdit];
      const oldName = p.name;
      const undo = { p, old: { name: p.name, N: p.N, E: p.E, Z: p.Z }, loc: cur.local ? { o: cur.local.o, d: cur.local.d } : null };
      p.name = name; p.N = o.N; p.E = o.E; p.Z = o.Z;
      if (cur.local && oldName !== name) { if (cur.local.o === oldName) cur.local.o = name; if (cur.local.d === oldName) cur.local.d = name; }
      closeSheet('pt'); afterPointsChanged(); select(ptEdit, true);
      lastDel = { fileId: cur.fileId, ptEdit: undo }; showUndo('Đã sửa điểm ' + name, 6000);
    } else {
      cur.points.push({ name, N: o.N, E: o.E, Z: o.Z, d: 0, t: 0, m: 1 });
      ptSession.push(name);
      afterPointsChanged();
      if (cur.points.length === 1) fitAll();
      if (more) {
        $('ptName').value = nextAfter(name); $('ptN').value = ''; $('ptE').value = ''; $('ptZ').value = '';
        $('ptMsg').innerHTML = '<div class="note" style="color:var(--green);font-weight:700">✓ Đã lưu ' + esc(name) + ' (N ' + fmt(N) + ', E ' + fmt(E) + '). Nhập tiếp điểm ' + esc($('ptName').value) + '.</div>';
        $('ptN').focus();
      } else finishPtSession();
    }
  }
  $('ptGo').onclick = () => savePt(false);
  $('ptMore').onclick = () => savePt(true);
  $('ptN').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('ptE').focus(); } });
  $('ptE').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('ptZ').focus(); } });
  $('ptZ').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); savePt(ptEdit < 0); } });

  // ---------- Đường tròn ----------
  let cirCenterMode = 'pt', cptCircle = null, cptMode = 'div', cptDir = 'cw', tapCircle = null;
  let cptSeg = null, cptSegHow = 'n', segPick = null;   // chia cung giữa 2 điểm
  // Khúc cung đã xóa: c.cut = [[góc đầu, độ dài góc], ...], góc phương vị theo lưới gốc, đi theo chiều kim đồng hồ
  function mergedCuts(c) {
    const T2 = Math.PI * 2;
    if (!c.cut || !c.cut.length) return [];
    const iv = [];
    for (const [s0, len] of c.cut) {
      if (len >= T2 - 1e-9) return [[0, T2]];
      const a = ((s0 % T2) + T2) % T2, b = a + len;
      if (b > T2) { iv.push([a, T2]); iv.push([0, b - T2]); } else iv.push([a, b]);
    }
    iv.sort((x, y) => x[0] - y[0]);
    const m = [];
    for (const v of iv) { const l = m[m.length - 1]; if (l && v[0] <= l[1] + 1e-12) l[1] = Math.max(l[1], v[1]); else m.push(v.slice()); }
    if (m.length > 1 && m[0][0] <= 1e-12 && m[m.length - 1][1] >= T2 - 1e-12) { const last = m.pop(); m[0] = [last[0], m[0][1] + T2]; }
    return m.map(([a, b]) => [a, b - a]);
  }
  // phần còn lại của đường tròn: null = nguyên vòng, [] = đã xóa hết, còn lại [[đầu, cuối], ...]
  function circleVisible(c) {
    const T2 = Math.PI * 2;
    const cuts = mergedCuts(c);
    if (!cuts.length) return null;
    if (cuts.length === 1 && cuts[0][1] >= T2 - 1e-9) return [];
    const out = [];
    for (let i = 0; i < cuts.length; i++) {
      const end = cuts[i][0] + cuts[i][1], next = cuts[(i + 1) % cuts.length][0] + (i + 1 === cuts.length ? T2 : 0);
      if (next - end > 1e-9) out.push([end, next]);
    }
    return out;
  }
  function angleCut(c, a) {
    const T2 = Math.PI * 2;
    for (const [s0, len] of mergedCuts(c)) { const d = (((a - s0) % T2) + T2) % T2; if (d > 1e-9 && d < len - 1e-9) return true; }
    return false;
  }
  // độ lệch giữa góc phương vị và góc vẽ trên màn hình (cả hai đều theo chiều kim đồng hồ)
  function cirScrOff(c) {
    const Q = w2s(c.E, c.N), P = w2s(c.E, c.N + Math.max(c.R, 1));
    return Math.atan2(P[1] - Q[1], P[0] - Q[0]);
  }
  function circleById(id) { return (typeof VCIR !== 'undefined' && VCIR[id]) || (cur.circles || []).find(c => c.id === id); }
  let cenSel = null; // đường tròn đang làm nổi tâm (chạm vào nét R)
  // hướng nét bán kính: giữa phần cung còn lại dài nhất, hoặc giữa khoảng trống lớn nhất giữa các điểm trên đường tròn
  function radiusAz(c) {
    const T2 = Math.PI * 2;
    const vis = circleVisible(c);
    if (vis && vis.length) { let b = vis[0]; for (const v of vis) if (v[1] - v[0] > b[1] - b[0]) b = v; return (b[0] + b[1]) / 2; }
    const tol = Math.max(0.002, c.R * 1e-6);
    const as = [];
    for (const p of cur.points) { if (p.h) continue; const d = Math.hypot(p.E - c.E, p.N - c.N); if (Math.abs(d - c.R) <= tol) as.push((Math.atan2(p.E - c.E, p.N - c.N) + T2) % T2); }
    if (!as.length) return Math.PI / 4;
    as.sort((x, y) => x - y);
    let best = 0, ba = as[0];
    for (let i = 0; i < as.length; i++) { const a = as[i], b = i + 1 < as.length ? as[i + 1] : as[0] + T2; if (b - a > best) { best = b - a; ba = a; } }
    return ba + best / 2;
  }
  function hitRadius(x, y) {
    for (const c of cur.circles || []) {
      const q = w2s(c.E, c.N), r = c.R * V.s;
      if (r <= 24 || r >= 1e6) continue;
      const t = radiusAz(c) + cirScrOff(c), ux = Math.cos(t), uy = Math.sin(t);
      const along = (x - q[0]) * ux + (y - q[1]) * uy, perp = Math.abs(-(x - q[0]) * uy + (y - q[1]) * ux);
      if (perp < 16 && along > -8 && along < r - 18) return c;
    }
    return null;
  }
  function drawCenterSel(light) {
    const c = cenSel && circleById(cenSel); if (!c) { cenSel = null; return; }
    const q = w2s(c.E, c.N);
    const hot = '#ff2d95';
    ctx.save();
    ctx.fillStyle = 'rgba(255,45,149,.22)'; ctx.beginPath(); ctx.arc(q[0], q[1], 22, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = hot; ctx.strokeStyle = '#fff'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(q[0], q[1], 10, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = hot; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(q[0] - 20, q[1]); ctx.lineTo(q[0] - 12, q[1]); ctx.moveTo(q[0] + 12, q[1]); ctx.lineTo(q[0] + 20, q[1]); ctx.moveTo(q[0], q[1] - 20); ctx.lineTo(q[0], q[1] - 12); ctx.moveTo(q[0], q[1] + 12); ctx.lineTo(q[0], q[1] + 20); ctx.stroke();
    const d = disp({ name: '', N: c.N, E: c.E, Z: null });
    const l0 = 'Tâm ' + c.name + (c.center ? ' (' + c.center + ')' : ''), l1 = 'N ' + fmt(d.N), l2 = 'E ' + fmt(d.E);
    ctx.font = '700 12.5px Roboto, sans-serif'; const w0 = ctx.measureText(l0).width;
    ctx.font = '700 12.5px "Roboto Mono", monospace';
    const bw = Math.max(w0, ctx.measureText(l1).width, ctx.measureText(l2).width) + 14, bh = 50;
    // ô N, E đặt phía đối diện nét R để không che nét
    const tr = radiusAz(c) + cirScrOff(c) + Math.PI, ux = Math.cos(tr), uy = Math.sin(tr);
    let bx = q[0] + ux * 28 - (ux < -0.3 ? bw : ux > 0.3 ? 0 : bw / 2), by = q[1] + uy * 28 - (uy < -0.3 ? bh : uy > 0.3 ? 0 : bh / 2);
    bx = Math.max(6, Math.min(W - bw - 6, bx)); by = Math.max(70, Math.min(H - bh - 90, by));
    ctx.fillStyle = light ? 'rgba(255,255,255,.96)' : 'rgba(15,18,22,.94)'; ctx.strokeStyle = hot; ctx.lineWidth = 2;
    roundRect(ctx, bx, by, bw, bh, 8); ctx.fill(); ctx.stroke();
    ctx.fillStyle = hot; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.font = '800 12.5px Roboto, sans-serif'; ctx.fillText(l0, bx + 7, by + 11);
    ctx.fillStyle = light ? '#000' : '#fff'; ctx.font = '700 12.5px "Roboto Mono", monospace'; ctx.fillText(l1, bx + 7, by + 27); ctx.fillText(l2, bx + 7, by + 42);
    ctx.restore();
  }
  function drawCircles(light) {
    if (!cur || !cur.circles || !cur.circles.length) return;
    ctx.save();
    const col = light ? '#8e24aa' : '#d68cff';
    for (const c of cur.circles) {
      const q = w2s(c.E, c.N), r = c.R * V.s;
      if (q[0] + r < -10 || q[0] - r > W + 10 || q[1] + r < -10 || q[1] - r > H + 10) continue;
      const act = tapCircle === c.id;
      ctx.strokeStyle = col; ctx.lineWidth = act ? 3 : 2; ctx.setLineDash(act ? [] : [10, 6]);
      ctx.globalAlpha = act ? 1 : 0.8;
      if (r < 1e6) {
        const vis = circleVisible(c);
        if (vis === null) { ctx.beginPath(); ctx.arc(q[0], q[1], r, 0, Math.PI * 2); ctx.stroke(); }
        else {
          const off = cirScrOff(c);
          for (const [a0, a1] of vis) { ctx.beginPath(); ctx.arc(q[0], q[1], r, a0 + off, a1 + off, false); ctx.stroke(); }
          // điểm trượt đang nằm ở phần đã xóa: hiện lại phần đó nét đứt mờ
          if (cslide && cslide.cid === c.id && angleCut(c, cslide.a)) {
            ctx.save(); ctx.setLineDash([7, 6]); ctx.globalAlpha = 0.45; ctx.lineWidth = 1.6;
            for (const [a0, len] of mergedCuts(c)) { ctx.beginPath(); ctx.arc(q[0], q[1], r, a0 + off, a0 + len + off, false); ctx.stroke(); }
            ctx.restore(); ctx.setLineDash(act ? [] : [10, 6]);
          }
        }
      }
      ctx.setLineDash([]);
      ctx.beginPath(); ctx.moveTo(q[0] - 7, q[1]); ctx.lineTo(q[0] + 7, q[1]); ctx.moveTo(q[0], q[1] - 7); ctx.lineTo(q[0], q[1] + 7); ctx.stroke();
      // nét bán kính từ tâm ra đường tròn, ghi R dọc theo nét
      if (r > 24 && r < 1e6) {
        const ra = radiusAz(c), off = cirScrOff(c), t = ra + off;
        const ex = q[0] + r * Math.cos(t), ey = q[1] + r * Math.sin(t);
        ctx.globalAlpha = 1; ctx.lineWidth = cenSel === c.id ? 2.6 : 1.8;
        ctx.beginPath(); ctx.moveTo(q[0], q[1]); ctx.lineTo(ex, ey); ctx.stroke();
        // mũi tên nhỏ ở đầu nét chạm đường tròn
        ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(ex - 9 * Math.cos(t - 0.35), ey - 9 * Math.sin(t - 0.35)); ctx.moveTo(ex, ey); ctx.lineTo(ex - 9 * Math.cos(t + 0.35), ey - 9 * Math.sin(t + 0.35)); ctx.stroke();
        if (r > 60) textAlong('R = ' + fmt(c.R), (q[0] + ex) / 2, (q[1] + ey) / 2, t, -4, '700 13px Roboto, sans-serif', col, light ? '#fff' : '#0f1216');
      }
      ctx.globalAlpha = 1;
      ctx.font = '700 13px Roboto, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      const t = c.name + ' · R ' + fmt(c.R);
      ctx.lineWidth = 4; ctx.strokeStyle = light ? '#fff' : '#0f1216'; ctx.strokeText(t, q[0] + 6, q[1] + 6);
      ctx.fillStyle = col; ctx.fillText(t, q[0] + 6, q[1] + 6);
    }
    ctx.restore();
  }
  function renderCircles() {
    const list = cur.circles || [];
    $('cirList').innerHTML = list.length ? list.map(c => {
      const d = disp({ name: '', N: c.N, E: c.E, Z: null });
      return '<div class="card"><div class="t"><div class="n" style="font-size:16px">' + esc(c.name) + ' · R = ' + fmt(c.R) + ' m</div><div class="s">Tâm' + (c.center ? ' ' + esc(c.center) : '') + ': N ' + fmt(d.N) + ' · E ' + fmt(d.E) + '</div></div>' +
        (c.cut && c.cut.length ? '<button class="btn" data-crest="' + c.id + '" style="min-height:40px;padding:8px 8px">Khôi phục</button>' : '') +
        '<button class="btn pri" data-cpts="' + c.id + '" style="min-height:40px;padding:8px 10px">Lấy điểm</button><button class="ib" data-cdel="' + c.id + '">🗑</button></div>';
    }).join('') : '<div class="note">Chưa có đường tròn nào.</div>';
  }
  function openCircles() {
    if (!cur) return;
    cur.circles = cur.circles || [];
    $('cirSys').textContent = 'Tọa độ nhập theo ' + sysName() + '.';
    $('cirPt').innerHTML = cur.points.map((p, i) => '<option value="' + i + '">' + esc(p.name) + '</option>').join('');
    if (sel >= 0) $('cirPt').value = String(sel);
    if (!cur.points.length) cirCenterMode = 'xy';
    setSeg($('cirCM'), cirCenterMode); applyCirMode();
    $('cirMsg').innerHTML = '';
    renderCircles();
    openSheet('cir');
  }
  function applyCirMode() { $('cirPtL').style.display = cirCenterMode === 'pt' ? 'flex' : 'none'; $('cirXY').style.display = cirCenterMode === 'xy' ? 'grid' : 'none'; }
  $('btnCircle').onclick = openCircles;
  $('cirCM').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; cirCenterMode = b.dataset.v; setSeg($('cirCM'), cirCenterMode); applyCirMode(); });
  $('cirList').addEventListener('click', async e => {
    const a = e.target.closest('[data-cpts]'), d = e.target.closest('[data-cdel]'), rs = e.target.closest('[data-crest]');
    if (rs) { restoreCircle(circleById(rs.dataset.crest)); renderCircles(); return; }
    if (a) openCirclePts(a.dataset.cpts);
    if (d) {
      const c = circleById(d.dataset.cdel);
      if (c && await confirmDlg('Xóa ' + c.name + '?', 'Chỉ xóa đường tròn, các điểm đã lấy trên nó vẫn giữ.', 'Xóa', true)) {
        cur.circles = cur.circles.filter(x => x !== c); if (tapCircle === c.id) { tapCircle = null; updateTapBar(); }
        saveProject(); renderCircles(); requestDraw();
      }
    }
  });
  $('cirGo').onclick = () => {
    const R = num($('cirR').value);
    let N, E, center = '';
    if (cirCenterMode === 'pt') {
      const p = cur.points[+$('cirPt').value];
      if (!p) { $('cirMsg').innerHTML = '<div class="err">Chọn điểm tâm.</div>'; return; }
      N = p.N; E = p.E; center = p.name;
    } else {
      const n = num($('cirN').value), e = num($('cirE').value);
      if (isNaN(n) || isNaN(e)) { $('cirMsg').innerHTML = '<div class="err">N và E của tâm phải là số.</div>'; return; }
      const o = toOrig(n, e, null); N = o.N; E = o.E;
    }
    if (isNaN(R) || R <= 0) { $('cirMsg').innerHTML = '<div class="err">Bán kính R phải là số lớn hơn 0.</div>'; return; }
    $('cirR').value = '';
    makeCircle(N, E, R, center);
  };
  // một chỗ tạo đường tròn cho cả nút Đường tròn và lệnh C trong Vẽ: sau đó mở đúng màn Lấy điểm trên đường tròn
  function makeCircle(N, E, R, center, fromCad) {
    if (!cur) return null;
    cur.circles = cur.circles || [];
    let k = 1; while ((cur.circles || []).some(c => c.name === 'C' + k)) k++;
    const c = { id: uid(), name: 'C' + k, N, E, R, center: center || '' };
    ensureFile(); cur.circles.push(c);
    saveProject();
    renderCircles();
    if (!fromCad) { const pad = R * 1.25; fitBox([E - pad, N - pad, E + pad, N + pad], 0); }
    requestDraw();
    // nút Đường tròn: mở ngay màn Lấy điểm; lệnh C trong Vẽ: chỉ vẽ, chạm vào đường tròn rồi bấm Lấy điểm khi cần
    if (!fromCad) openCirclePts(c.id);
    return c;
  }
  // đường tròn vẽ bằng lệnh C ở bản cũ: chuyển thành đường tròn của chức năng Đường tròn để có đủ tính năng
  function cadCircleToTool(id) {
    const e = window.CAD && CAD.entById(id); if (!e || e.t !== 'C') return;
    CAD.removeEnt(id);
    const c = makeCircle(e.c[1], e.c[0], e.r, '', true);
    if (c) openCirclePts(c.id);
  }

  function parseAngle(t) {
    // "45.5" hoặc "45 30 15" hoặc 45°30'15"
    const s0 = String(t).trim().replace(/[°'"’″′]/g, ' ').trim();
    if (!s0) return NaN;
    const parts = s0.split(/\s+/);
    if (parts.length === 1) return PD.parseNum(parts[0]);
    const d = PD.parseNum(parts[0]), m = PD.parseNum(parts[1] || '0'), sec = PD.parseNum(parts[2] || '0');
    if ([d, m, sec].some(isNaN)) return NaN;
    const sg = /^-/.test(parts[0]) ? -1 : 1;
    return sg * (Math.abs(d) + m / 60 + sec / 3600);
  }
  function dms(a) {
    a = ((a % 360) + 360) % 360;
    let d = Math.floor(a), m = Math.floor((a - d) * 60), sec = Math.round(((a - d) * 60 - m) * 60);
    if (sec === 60) { sec = 0; m++; } if (m === 60) { m = 0; d++; }
    return (d % 360) + '°' + String(m).padStart(2, '0') + "'" + String(sec).padStart(2, '0') + '"';
  }
  function cptOptSum() { const z = $('cptZ').value.trim(); $('cptOptS').textContent = '(' + ($('cptPre').value.trim() || 'T') + ($('cptNo').value.trim() || '1') + (z ? ', Z ' + z : '') + ')'; }
  ['cptPre', 'cptNo', 'cptZ'].forEach(k => $(k).addEventListener('input', cptOptSum));
  function openCirclePts(id) {
    const c = circleById(id); if (!c) return;
    cptCircle = id;
    $('cptTitle').textContent = 'Lấy điểm trên ' + c.name;
    const d = disp({ name: '', N: c.N, E: c.E, Z: null });
    $('cptInfo').textContent = c.name + ': tâm N ' + fmt(d.N) + ', E ' + fmt(d.E) + ', R = ' + fmt(c.R) + ' m, chu vi ' + fmt(2 * Math.PI * c.R) + ' m. Góc tính theo ' + sysName() + '.';
    const pre = $('cptPre').value.trim() || 'T';
    $('cptNo').value = String(nextName(pre));
    cptOptSum();
    const isCut = circleVisible(c) !== null;
    if (!cptSeg || cptSeg.cid !== id) cptSeg = { cid: id, s: null, e: null, flip: false };
    if (isCut && cptMode !== 'tap') cptMode = 'seg';
    $('cptMode').querySelectorAll('button').forEach(b => { b.style.display = isCut && !['seg', 'tap'].includes(b.dataset.v) ? 'none' : ''; });
    if (isCut) $('cptInfo').textContent += ' Đường tròn đã bị xóa khúc, chỉ chia trên phần cung còn lại.';
    setSeg($('cptMode'), cptMode); setSeg($('cptDir'), cptDir); setSeg($('cptSegHow'), cptSegHow);
    renderCpt();
    openSheet('cpt');
  }
  // ---- Chia cung giữa 2 điểm có sẵn trên đường tròn ----
  function arcFree(c, a0, len) { for (let i = 1; i < 240; i++) if (angleCut(c, a0 + len * i / 240)) return false; return true; }
  function segArc() {
    const c = circleById(cptCircle); if (!c || !cptSeg || cptSeg.cid !== c.id) return { err: 'Chưa chọn cung.' };
    if (!cptSeg.s || !cptSeg.e) return { need: true, c };
    const on = circlePts(c);
    const S = on.find(q => q.p.name === cptSeg.s), E = on.find(q => q.p.name === cptSeg.e);
    if (!S || !E) return { err: 'Điểm đầu hoặc điểm cuối không còn nằm trên đường tròn, chọn lại.', c };
    if (S.p === E.p) return { err: 'Điểm đầu và điểm cuối phải khác nhau.', c };
    const L1 = mod2pi(E.a - S.a), L2 = mod2pi(S.a - E.a);   // theo chiều kim đồng hồ / ngược chiều, đi từ điểm đầu
    const f1 = arcFree(c, S.a, L1), f2 = arcFree(c, E.a, L2);
    if (!f1 && !f2) return { err: 'Giữa ' + S.p.name + ' và ' + E.p.name + ' hai phía đều có phần cung đã xóa. Chọn hai đầu của cùng một cung còn lại.', c };
    let cw = f1 && (!f2 || !cptSeg.flip);
    if (!f1) cw = false;
    const len = cw ? L1 : L2;
    return { c, S, E, cw, len, both: f1 && f2 };
  }
  function segPoints() {
    const g = segArc(); if (g.err || g.need) return g;
    const c = g.c, angs = [];
    if (cptSegHow === 'n') {
      const n = parseInt($('cptSegN').value, 10);
      if (!(n >= 2 && n <= 2000)) return Object.assign(g, { err: 'Số phần từ 2 đến 2000.' });
      for (let i = 1; i < n; i++) angs.push(g.len * i / n);
    } else {
      const sp = num($('cptSegS').value) / c.R;
      if (!(sp > 0)) return Object.assign(g, { err: 'Khoảng cách cung phải lớn hơn 0.' });
      for (let k = 1; k * sp < g.len - 1e-9 && angs.length < 2000; k++) angs.push(k * sp);
    }
    if (!angs.length) return Object.assign(g, { err: 'Cung ngắn hơn khoảng cách, không có điểm nào.' });
    const del0 = $('cptSegDel').checked ? circlePts(c).filter(q => { const d = g.cw ? mod2pi(q.a - g.S.a) : mod2pi(g.S.a - q.a); return d > 1e-7 && d < g.len - 1e-7; }).map(q => q.p) : [];
    const del = del0.filter(p => !p.lk), delLk = del0.filter(p => p.lk);
    const pre = $('cptPre').value.trim() || 'T';
    let no = parseInt($('cptNo').value, 10); if (!(no >= 0)) no = nextName(pre);
    const names = new Set(cur.points.filter(p => !del.includes(p)).map(p => p.name));
    const Z = numOrNull($('cptZ').value);
    if (Z !== null && isNaN(Z)) return Object.assign(g, { err: 'Z phải là số hoặc để trống.' });
    const ph = LT ? LT.phi : 0;
    const pts = angs.map(d => {
      const a = g.cw ? g.S.a + d : g.S.a - d;
      let nm = pre + no; while (names.has(nm)) { no++; nm = pre + no; } names.add(nm); no++;
      const E = c.E + c.R * Math.sin(a), N = c.N + c.R * Math.cos(a);
      const dd = disp({ name: nm, N, E, Z: null });
      return { name: nm, wE: E, wN: N, N: dd.N, E: dd.E, Z, a: (((a - ph) * 180 / Math.PI) % 360 + 360) % 360 };
    });
    return Object.assign(g, { pts, del, delLk });
  }
  function startSegPick() {
    segPick = { cid: cptCircle, stage: 0 };
    cptSeg = { cid: cptCircle, s: null, e: null, flip: false };
    closeSheet('cpt'); closeSheet('cir'); select(-1); stopCSlide(); updateTapBar();
    const c = circleById(cptCircle); if (c) { const pad = c.R * 1.25; fitBox([c.E - pad, c.N - pad, c.E + pad, c.N + pad], 0); }
    requestDraw();
  }
  function segPickTap(x, y) {
    const c = circleById(segPick.cid); if (!c) { segPick = null; updateTapBar(); return; }
    const on = circlePts(c);
    let best = null, bd = 34;
    for (const q of on) { const sp = w2s(q.p.E, q.p.N), d = Math.hypot(sp[0] - x, sp[1] - y); if (d < bd) { bd = d; best = q; } }
    if (!best) { toast('Chạm đúng vào một điểm nằm trên ' + c.name, 1600); return; }
    if (segPick.stage === 0) { cptSeg.s = best.p.name; segPick.stage = 1; updateTapBar(); requestDraw(); return; }
    if (best.p.name === cptSeg.s) { toast('Điểm cuối phải khác điểm đầu', 1500); return; }
    cptSeg.e = best.p.name; segPick = null; updateTapBar(); requestDraw();
    try { if (hasBridge && Android.vibrate) Android.vibrate(25); } catch (e) { }
    openSheet('cpt'); renderCpt();
  }
  function drawSegSel(light) {
    if (!cptSeg || !cur) return;
    if (!segPick && !$('cpt').classList.contains('on')) return;
    const c = circleById(cptSeg.cid); if (!c) return;
    const Q = w2s(c.E, c.N), R = c.R * V.s, off = cirScrOff(c);
    const g = cptSeg.s && cptSeg.e ? segArc() : null;
    ctx.save();
    if (g && !g.err && !g.need) {
      ctx.strokeStyle = light ? 'rgba(0,122,255,.5)' : 'rgba(100,210,255,.55)'; ctx.lineWidth = 12; ctx.lineCap = 'round';
      ctx.beginPath();
      if (g.cw) ctx.arc(Q[0], Q[1], R, g.S.a + off, g.S.a + g.len + off, false); else ctx.arc(Q[0], Q[1], R, g.E.a + off, g.E.a + g.len + off, false);
      ctx.stroke();
    }
    ctx.font = '800 13px Roboto, sans-serif'; ctx.lineWidth = 4; ctx.strokeStyle = light ? '#fff' : '#000'; ctx.fillStyle = '#0a84ff';
    for (const [nm, lb] of [[cptSeg.s, 'Đầu'], [cptSeg.e, 'Cuối']]) {
      const p = nm && cur.points.find(q => q.name === nm); if (!p) continue;
      const q = w2s(p.E, p.N); ctx.beginPath(); ctx.arc(q[0], q[1], 10, 0, TAU); ctx.lineWidth = 3; ctx.strokeStyle = '#0a84ff'; ctx.stroke();
      ctx.lineWidth = 4; ctx.strokeStyle = light ? '#fff' : '#000'; ctx.strokeText(lb, q[0] + 12, q[1] + 22); ctx.fillText(lb, q[0] + 12, q[1] + 22);
    }
    ctx.restore();
  }
  function cptPoints() {
    const c = circleById(cptCircle); if (!c) return { err: 'Không tìm thấy đường tròn.' };
    if (cptMode === 'seg') return segPoints();
    const sgn = cptDir === 'cw' ? 1 : -1;
    let angs = [];
    if (cptMode === 'div') {
      const n = parseInt($('cptN').value, 10), a0 = parseAngle($('cptA0').value);
      if (!(n >= 1 && n <= 2000)) return { err: 'Số điểm từ 1 đến 2000.' };
      if (isNaN(a0)) return { err: 'Góc bắt đầu chưa đúng.' };
      for (let i = 0; i < n; i++) angs.push(a0 + sgn * 360 * i / n);
    } else if (cptMode === 'arc') {
      const sArc = num($('cptS').value), a0 = parseAngle($('cptA1').value);
      const cntT = $('cptCnt').value.trim();
      if (!(sArc > 0)) return { err: 'Khoảng cách cung phải lớn hơn 0.' };
      if (isNaN(a0)) return { err: 'Góc bắt đầu chưa đúng.' };
      const step = sArc / c.R * 180 / Math.PI;
      let n = cntT ? parseInt(cntT, 10) : Math.floor(360 / step + 1e-9);
      if (!cntT && Math.abs(n * step - 360) < 1e-6) { /* chia hết: không lặp lại điểm đầu */ } else if (!cntT) n = n + 1;
      if (!(n >= 1 && n <= 2000)) return { err: 'Quá nhiều điểm (tối đa 2000).' };
      for (let i = 0; i < n; i++) angs.push(a0 + sgn * step * i);
    } else if (cptMode === 'ang') {
      const items = $('cptAng').value.split(/[;\n]+/).map(x => x.trim()).filter(Boolean);
      for (const it of items) { const a = parseAngle(it); if (isNaN(a)) return { err: 'Góc "' + it + '" chưa đúng.' }; angs.push(a); }
      if (!angs.length) return { err: 'Nhập ít nhất một góc.' };
    } else return { tap: true };
    const pre = $('cptPre').value.trim() || 'T';
    let no = parseInt($('cptNo').value, 10); if (!(no >= 0)) no = nextName(pre);
    const Z = numOrNull($('cptZ').value);
    if (Z !== null && isNaN(Z)) return { err: 'Z phải là số hoặc để trống.' };
    const ctr = disp({ name: '', N: c.N, E: c.E, Z: null });
    const names = new Set(cur.points.map(p => p.name));
    const out = [];
    for (const a of angs) {
      const r = a * Math.PI / 180;
      const N = ctr.N + c.R * Math.cos(r), E = ctr.E + c.R * Math.sin(r);
      let nm = pre + no; while (names.has(nm)) { no++; nm = pre + no; }
      names.add(nm); no++;
      out.push({ name: nm, a, N, E, Z });
    }
    return { pts: out };
  }
  function renderCpt() {
    $('cptDiv').style.display = cptMode === 'div' ? 'grid' : 'none';
    $('cptArc').style.display = cptMode === 'arc' ? 'grid' : 'none';
    $('cptAngL').style.display = cptMode === 'ang' ? 'flex' : 'none';
    $('cptDir').style.display = cptMode === 'div' || cptMode === 'arc' ? 'flex' : 'none';
    $('cptSegBox').style.display = cptMode === 'seg' ? 'flex' : 'none';
    $('cptSegNL').style.display = cptSegHow === 'n' ? 'flex' : 'none';
    $('cptSegSL').style.display = cptSegHow === 's' ? 'flex' : 'none';
    const r = cptPoints();
    let h = '';
    if (cptMode === 'seg') {
      const g = r;
      $('cptSegInfo').innerHTML = g.need || !cptSeg || !cptSeg.s ? 'Bấm nút dưới, rồi chạm <b>điểm đầu</b> và <b>điểm cuối</b> của cung cần chia (hai điểm có sẵn nằm trên đường tròn).'
        : (g.S ? 'Cung từ <b>' + esc(g.S.p.name) + '</b> tới <b>' + esc(g.E.p.name) + '</b>, ' + (g.cw ? 'thuận' : 'ngược') + ' chiều kim đồng hồ, dài <b>' + fmt(g.len * g.c.R) + ' m</b>.' : '');
      $('cptSegPick').textContent = cptSeg && cptSeg.s ? 'Chọn lại điểm đầu, điểm cuối' : 'Chọn điểm đầu, điểm cuối trên bản đồ';
      $('cptSegFlip').style.display = g.both ? 'flex' : 'none';
      const nIn = g.S ? circlePts(g.c).filter(q => { const d = g.cw ? mod2pi(q.a - g.S.a) : mod2pi(g.S.a - q.a); return d > 1e-7 && d < g.len - 1e-7; }).length : 0;
      $('cptSegDelT').textContent = nIn ? 'Xóa ' + nIn + ' điểm đã có nằm trong cung (chia lại, không chồng điểm)' : 'Xóa các điểm đã có nằm trong cung (trong cung chưa có điểm nào)';
      if (g.need) { $('cptGo').disabled = true; $('cptGo').textContent = 'Thêm điểm'; $('cptMsg').innerHTML = ''; return; }
    }
    if (r.err) { h = '<div class="err">' + esc(r.err) + '</div>'; $('cptGo').disabled = true; $('cptGo').textContent = 'Thêm điểm'; }
    else if (r.tap) {
      h = '<div class="note">Bấm <b>Bắt đầu chạm</b>, rồi chạm gần đường tròn trên bản đồ: mỗi lần chạm thêm một điểm nằm đúng trên đường tròn, theo hướng từ tâm tới chỗ chạm.</div>';
      $('cptGo').disabled = false; $('cptGo').textContent = 'Bắt đầu chạm';
    } else {
      const rows = r.pts.slice(0, 12).map(p => '<tr><td>' + esc(p.name) + '</td><td>' + dms(p.a) + '</td><td>' + fmt(p.N) + '</td><td>' + fmt(p.E) + '</td></tr>').join('');
      h = '<div class="prev"><table><tr><th>Tên</th><th>Góc α</th><th>N</th><th>E</th></tr>' + rows + '</table></div>' + (r.pts.length > 12 ? '<div class="note">... và ' + (r.pts.length - 12) + ' điểm nữa.</div>' : '');
      $('cptGo').disabled = false; $('cptGo').textContent = 'Thêm ' + r.pts.length + ' điểm';
      if (r.delLk && r.delLk.length) h += '<div class="note">🔒 Giữ lại ' + r.delLk.length + ' điểm đang khóa trong cung: ' + esc(r.delLk.map(p => p.name).join(', ')) + '</div>';
      if (r.del && r.del.length) { h += '<div class="note" style="color:var(--red);font-weight:700">Sẽ xóa ' + r.del.length + ' điểm cũ trong cung: ' + esc(r.del.map(p => p.name).join(', ')) + '</div>'; $('cptGo').textContent = 'Chia lại: ' + r.pts.length + ' điểm mới'; }
    }
    $('cptMsg').innerHTML = h;
  }
  ['cptN', 'cptA0', 'cptS', 'cptA1', 'cptCnt', 'cptAng', 'cptPre', 'cptNo', 'cptZ', 'cptSegN', 'cptSegS'].forEach(id => $(id).addEventListener('input', renderCpt));
  $('cptSegDel').addEventListener('change', renderCpt);
  $('cptSegPick').onclick = startSegPick;
  $('cptSegFlip').onclick = () => { if (cptSeg) { cptSeg.flip = !cptSeg.flip; renderCpt(); requestDraw(); } };
  $('cptSegHow').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; cptSegHow = b.dataset.v; setSeg($('cptSegHow'), cptSegHow); renderCpt(); });
  $('cptMode').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; cptMode = b.dataset.v; setSeg($('cptMode'), cptMode); renderCpt(); });
  $('cptDir').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; cptDir = b.dataset.v; setSeg($('cptDir'), cptDir); renderCpt(); });
  $('cptGo').onclick = () => {
    const r = cptPoints();
    if (r.err) return;
    if (r.need) return;
    if (cptMode === 'seg') {
      const before = JSON.stringify(cur.points);
      if (r.del.length) { const dl = new Set(r.del); const keep = cur.points.filter(p => !dl.has(p)); cur.points.length = 0; cur.points.push(...keep); }
      for (const p of r.pts) cur.points.push({ name: p.name, N: p.wN, E: p.wE, Z: p.Z == null ? null : toOrig(p.N, p.E, p.Z).Z, d: 0, t: 0, m: 1 });
      closeSheet('cpt'); closeSheet('cir'); afterPointsChanged(); requestDraw();
      lastDel = { fileId: cur.fileId, ptsBefore: before };
      showUndo((r.del.length ? 'Đã chia lại cung ' + r.S.p.name + '–' + r.E.p.name + ', xóa ' + r.del.length + ' điểm cũ, thêm ' : 'Đã thêm ') + r.pts.length + ' điểm', 8000);
      return;
    }
    if (r.tap) {
      tapCircle = cptCircle; closeSheet('cpt'); closeSheet('cir'); select(-1); updateTapBar();
      const c = circleById(tapCircle); const pad = c.R * 1.25; fitBox([c.E - pad, c.N - pad, c.E + pad, c.N + pad], 0); requestDraw();
      return;
    }
    for (const p of r.pts) { const o = toOrig(p.N, p.E, p.Z); cur.points.push({ name: p.name, N: o.N, E: o.E, Z: o.Z, d: 0, t: 0, m: 1 }); }
    closeSheet('cpt'); closeSheet('cir'); afterPointsChanged();
    const c = circleById(cptCircle); if (c) { const pad = c.R * 1.25; fitBox([c.E - pad, c.N - pad, c.E + pad, c.N + pad], 0); }
    requestDraw();
    toast('Đã thêm ' + r.pts.length + ' điểm trên ' + (c ? c.name : 'đường tròn'));
  };
  function updateTapBar() {
    if (segPick && cur) {
      const c = circleById(segPick.cid);
      $('tapBar').style.display = 'flex'; $('bottom').style.display = 'none';
      $('tapTxt').textContent = segPick.stage === 0 ? 'Chạm điểm ĐẦU của cung cần chia trên ' + (c ? c.name : 'đường tròn') : 'Đầu: ' + cptSeg.s + '. Chạm điểm CUỐI của cung';
      requestDraw(); return;
    }
    const on = !!tapCircle && !!cur;
    $('tapBar').style.display = on ? 'flex' : 'none';
    if (on) {
      const c = circleById(tapCircle);
      $('tapTxt').textContent = 'Chạm gần đường tròn ' + (c ? c.name : '') + ' để thêm điểm';
      $('bottom').style.display = 'none';
    } else if (!$('info').classList.contains('on')) $('bottom').style.display = 'flex';
    requestDraw();
  }
  $('tapDone').onclick = () => { if (segPick) { segPick = null; updateTapBar(); openSheet('cpt'); renderCpt(); return; } tapCircle = null; updateTapBar(); };
  function tapOnCircle(x, y) {
    const c = circleById(tapCircle); if (!c) { tapCircle = null; updateTapBar(); return; }
    const q = w2s(c.E, c.N), r = c.R * V.s;
    const d = Math.hypot(x - q[0], y - q[1]);
    if (Math.abs(d - r) > Math.max(40, r * 0.15)) { toast('Chạm gần đường tròn hơn', 1200); return; }
    const w = s2w(x, y);
    if (angleCut(c, Math.atan2(w[0] - c.E, w[1] - c.N))) { toast('Chỗ này thuộc phần cung đã xóa', 1400); return; }
    const ctr = disp({ name: '', N: c.N, E: c.E, Z: null });
    const tp = LT ? toLocal(LT, w[0], w[1]) : { E: w[0], N: w[1] };
    const a = (Math.atan2(tp.E - ctr.E, tp.N - ctr.N) * 180 / Math.PI + 360) % 360;
    const pre = $('cptPre').value.trim() || 'T';
    const name = pre + nextName(pre);
    const Z = numOrNull($('cptZ').value);
    const N = ctr.N + c.R * Math.cos(a * Math.PI / 180), E = ctr.E + c.R * Math.sin(a * Math.PI / 180);
    const o = toOrig(N, E, isNaN(Z) ? null : Z);
    cur.points.push({ name, N: o.N, E: o.E, Z: o.Z, d: 0, t: 0, m: 1 });
    try { if (hasBridge && Android.vibrate) Android.vibrate(25); } catch (e) { }
    afterPointsChanged();
    toast(name + ': góc ' + dms(a) + '\nN ' + fmt(N) + ' · E ' + fmt(E), 1800);
  }

  // ---------- Ảnh vệ tinh ----------
  const TILE_BASE = hasBridge ? 'https://pdtile.local/esri/' : (window.__tileBase || 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/');
  // lớp chữ phủ lên ảnh vệ tinh: tên địa danh, đường và tên đường (Esri, ảnh PNG nền trong suốt)
  const LBL_BASE = {
    lbl: hasBridge ? 'https://pdtile.local/lbl/' : 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/',
    road: hasBridge ? 'https://pdtile.local/road/' : 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/'
  };
  const tileCache = new Map();
  function getTile(z, y, x, load, layer) {
    const k = z + '/' + y + '/' + x, ck = (layer ? layer + ':' : '') + k;
    let t = tileCache.get(ck);
    if (t && t.bad && load && Date.now() - t.at > 20000) { tileCache.delete(k); t = null; }
    if (!t && load) {
      t = { img: new Image(), ok: false, bad: false };
      t.img.onload = () => { t.ok = true; requestDraw(); };
      t.img.onerror = () => { t.bad = true; t.at = Date.now(); };
      t.img.src = layer ? ((window.__lblBase && window.__lblBase[layer]) || LBL_BASE[layer]) + k : (window.__tileBase || TILE_BASE) + k;
      tileCache.set(ck, t);
      if (tileCache.size > 600) { const first = tileCache.keys().next().value; tileCache.delete(first); }
    }
    return t;
  }
  function satReady() { return cur && cur.sat && cur.sat.on && cur.sat.lon0 != null && !isNaN(cur.sat.lon0); }
  function worldToLL(E, N) { return GEO.vnToWgs(N, E, cur.sat.lon0); }
  function llToScreen(lat, lon) { const v = GEO.wgsToVn(lat, lon, cur.sat.lon0); return w2s(v.E, v.N); }
  function satTiles(bb, z) {
    // các ô ảnh phủ khung bb [minE,minN,maxE,maxN] (hệ gốc) ở mức z
    const c = [worldToLL(bb[0], bb[1]), worldToLL(bb[2], bb[1]), worldToLL(bb[0], bb[3]), worldToLL(bb[2], bb[3])];
    const lats = c.map(p => p.lat), lons = c.map(p => p.lon);
    const x0 = Math.floor(GEO.lonToTileX(Math.min(...lons), z)), x1 = Math.floor(GEO.lonToTileX(Math.max(...lons), z));
    const y0 = Math.floor(GEO.latToTileY(Math.max(...lats), z)), y1 = Math.floor(GEO.latToTileY(Math.min(...lats), z));
    return { x0, x1, y0, y1, n: (x1 - x0 + 1) * (y1 - y0 + 1) };
  }
  function drawTile(img, z, x, y, sx, sy, sw) {
    const tl = llToScreen(GEO.tileYToLat(y, z), GEO.tileXToLon(x, z));
    const tr = llToScreen(GEO.tileYToLat(y, z), GEO.tileXToLon(x + 1, z));
    const bl = llToScreen(GEO.tileYToLat(y + 1, z), GEO.tileXToLon(x, z));
    const k = 1.004 / 256;
    ctx.setTransform(DPR * (tr[0] - tl[0]) * k, DPR * (tr[1] - tl[1]) * k, DPR * (bl[0] - tl[0]) * k, DPR * (bl[1] - tl[1]) * k, DPR * tl[0], DPR * tl[1]);
    ctx.drawImage(img, sx, sy, sw, sw, 0, 0, 256, 256);
  }
  function drawSat(light) {
    $('attr').style.display = satReady() ? 'block' : 'none';
    if (satReady()) {
      const at = 'Ảnh: Esri, Maxar, Earthstar Geographics, cộng đồng GIS' + (cur.sat.lbl ? ' · Nhãn: Esri, HERE, Garmin, © OpenStreetMap' : '') + (placeOn() ? ' · Địa danh: © OpenStreetMap (Nominatim)' : '') + ' · Powered by Esri';
      if ($('attr').textContent !== at) $('attr').textContent = at;
    }
    if (!satReady()) return;
    const vb = viewWorldBox();
    const mid = worldToLL((vb[0] + vb[2]) / 2, (vb[1] + vb[3]) / 2);
    if (!isFinite(mid.lat) || Math.abs(mid.lat) > 80) return;
    let z = Math.round(Math.log2(156543.034 * Math.cos(mid.lat * Math.PI / 180) * V.s * Math.min(DPR, 2) / 1.3));
    z = Math.max(3, Math.min(19, z));
    let T = satTiles(vb, z);
    while (T.n > 90 && z > 3) { z--; T = satTiles(vb, z); }
    ctx.save();
    ctx.globalAlpha = (cur.sat.op || 85) / 100;
    for (let x = T.x0; x <= T.x1; x++) {
      for (let y = T.y0; y <= T.y1; y++) {
        const t = getTile(z, y, x, true);
        if (t && t.ok) { drawTile(t.img, z, x, y, 0, 0, 256); continue; }
        // chưa có ảnh: dùng tạm ô ở mức thấp hơn
        for (let up = 1; up <= 4; up++) {
          const pz = z - up, px = x >> up, py = y >> up, pt = getTile(pz, py, px, false);
          if (pt && pt.ok) {
            const sz = 256 >> up, ox = (x - (px << up)) * sz, oy = (y - (py << up)) * sz;
            drawTile(pt.img, z, x, y, ox, oy, sz);
            break;
          }
        }
      }
    }
    ctx.restore();
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    if (!light) { ctx.fillStyle = 'rgba(0,0,0,0.12)'; ctx.fillRect(0, 0, W, H); }
    if (cur.sat.lbl) {
      const layers = cur.sat.road !== false ? ['road', 'lbl'] : ['lbl'];
      const zl = Math.min(z, 19);
      ctx.save();
      for (const L of layers) {
        for (let x = T.x0; x <= T.x1; x++) for (let y = T.y0; y <= T.y1; y++) {
          const t = getTile(zl, y, x, true, L);
          if (t && t.ok) { drawTile(t.img, zl, x, y, 0, 0, 256); continue; }
          for (let up = 1; up <= 3; up++) {
            const pz = zl - up, px = x >> up, py = y >> up, pt = getTile(pz, py, px, false, L);
            if (pt && pt.ok) { const sz = 256 >> up; drawTile(pt.img, zl, x, y, (x - (px << up)) * sz, (y - (py << up)) * sz, sz); break; }
          }
        }
      }
      ctx.restore();
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    }
    drawPlace(light);
  }

  // ---------- Địa danh của công trình: xã, huyện, tỉnh (tra một lần, lưu theo công trình) ----------
  // Dữ liệu © những người đóng góp OpenStreetMap, tra qua Nominatim. Chỉ gửi tọa độ, tối đa 1 yêu cầu mỗi giây, có lưu lại.
  const NOMI = 'https://nominatim.openstreetmap.org/reverse';
  let geoSeq = 0; const geoWait = new Map(); let placeBusy = false; const placeFail = new Set();
  window.onGeo = function (id, code, body) { const f = geoWait.get(id); if (f) { geoWait.delete(id); f({ code, body }); } };
  let lastWebGeo = 0;
  async function geoGet(url) {
    if (hasBridge && Android.geoGet) {
      const id = 'g' + (++geoSeq);
      const r = await new Promise(res => { geoWait.set(id, res); Android.geoGet(id, url); setTimeout(() => { if (geoWait.has(id)) { geoWait.delete(id); res({ code: 0, body: '' }); } }, 40000); });
      if (r.code !== 200) throw new Error('mã ' + r.code);
      return JSON.parse(r.body);
    }
    const w = lastWebGeo + 1100 - Date.now(); if (w > 0) await new Promise(r => setTimeout(r, w)); lastWebGeo = Date.now();
    const res = await fetch(url, { headers: { 'Accept-Language': 'vi' } });
    if (!res.ok) throw new Error('mã ' + res.status);
    return res.json();
  }
  function placeGroups() {
    const pts = cur.points.filter(p => !p.h && isVnPt(p));
    const groups = [];
    for (const p of pts) {
      let g = groups.find(q => Math.hypot(q.E - p.E, q.N - p.N) < 3000);
      if (!g) { if (groups.length >= 3) continue; g = { E: p.E, N: p.N, sE: 0, sN: 0, n: 0 }; groups.push(g); }
      g.sE += p.E; g.sN += p.N; g.n++;
    }
    return groups.map(g => { const ll = worldToLL(g.sE / g.n, g.sN / g.n); return { lat: +ll.lat.toFixed(6), lon: +ll.lon.toFixed(6) }; });
  }
  const placeKey = gs => (cur.sat.lon0 || '') + '|' + gs.map(g => g.lat.toFixed(3) + ',' + g.lon.toFixed(3)).join(';');
  function placeLabel(a, dn) {
    a = a || {};
    const vals = Object.keys(a).filter(k => !/postcode|country|ISO|road|house|amenity|shop|building/i.test(k)).map(k => String(a[k]));
    const find = re => vals.find(v => re.test(v));
    const thon = find(/^(Thôn|Làng|Xóm|Ấp|Bản|Tổ dân phố|Khu phố|Khối|Khu)\b/i) || a.hamlet || '';
    const xa = find(/^(Xã|Phường|Thị trấn|Đặc khu)\b/i) || a.suburb || a.quarter || a.village || a.town || '';
    const tinh = a.state || a.province || find(/^Tỉnh\b/i) || a.city || '';
    const huyen = find(/^(Huyện|Quận|Thị xã)\b/i) || (find(/^Thành phố\b/i) !== tinh ? find(/^Thành phố\b/i) : '') || a.county || a.city_district || '';
    const parts = [];
    for (const v of [thon, xa, huyen, tinh]) if (v && !parts.includes(v)) parts.push(v);
    if (parts.length) return parts.join(', ');
    return String(dn || '').split(',').map(x => x.trim()).filter(x => x && !/^\d+$/.test(x) && !/Việt Nam|Vietnam/i.test(x)).slice(0, 4).join(', ');
  }
  function polyOf(r) {
    const g = r && r.geojson; if (!g || (g.type !== 'Polygon' && g.type !== 'MultiPolygon')) return null;
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
    const rings = [];
    for (const pl of polys) { const ring = pl[0]; if (!ring || ring.length < 4) continue;
      const step = Math.max(1, Math.ceil(ring.length / 1500));
      const out = []; for (let i = 0; i < ring.length; i += step) out.push([+ring[i][1].toFixed(6), +ring[i][0].toFixed(6)]);
      rings.push(out); }
    return rings.length ? rings : null;
  }
  async function placeLookup(force) {
    if (!cur || !satReady() || placeBusy) return;
    const gs = placeGroups(); if (!gs.length) return;
    const key = placeKey(gs);
    const P = cur.sat.place;
    if (!force && P && P.groups && P.key.split('|')[0] === String(cur.sat.lon0 || '') && P.groups.length === gs.length &&
      gs.every(g => P.groups.some(h => Math.abs(h.lat - g.lat) < 0.01 && Math.abs(h.lon - g.lon) < 0.01))) return;
    if (!force && placeFail.has(cur.meta.id + key)) return;
    if (!navigator.onLine && !hasBridge) return;
    placeBusy = true; updatePlaceChip('Đang tra tên xã, huyện, tỉnh...');
    const out = [];
    try {
      for (const g of gs) {
        const q = '?format=jsonv2&lat=' + g.lat + '&lon=' + g.lon + '&accept-language=vi';
        const a = await geoGet(NOMI + q + '&zoom=18&addressdetails=1');
        let poly = null, pname = '';
        for (const zz of [14, 12]) {
          const r = await geoGet(NOMI + q + '&zoom=' + zz + '&polygon_geojson=1&polygon_threshold=0.00003');
          const pr = polyOf(r);
          if (pr && (r.category === 'boundary' || r.type === 'administrative')) { poly = pr; pname = r.name || String(r.display_name || '').split(',')[0]; break; }
        }
        out.push({ lat: g.lat, lon: g.lon, label: placeLabel(a && a.address, a && a.display_name), name: pname, poly });
      }
      cur.sat.place = { key, at: Date.now(), groups: out };
      saveProject();
    } catch (e) {
      placeFail.add(cur.meta.id + key);
      if (force) toast('Chưa tra được địa danh (cần có mạng). Thử lại sau.', 2200);
    }
    placeBusy = false; updatePlaceChip(); requestDraw();
  }
  let placeT = 0;
  function schedulePlace() { clearTimeout(placeT); placeT = setTimeout(() => placeLookup(false), 900); }
  function placeOn() { return cur && satReady() && cur.sat.place && cur.sat.place.groups && cur.sat.place.groups.length && cur.sat.plOn !== false; }
  function updatePlaceChip(msg) {
    const el = $('placeChip'); if (!el) return;
    if (msg && cur && satReady()) { el.style.display = ''; el.textContent = msg; return; }
    if (!placeOn()) { el.style.display = 'none'; return; }
    const G = cur.sat.place.groups;
    el.style.display = ''; el.textContent = '📍 ' + G.map((g, i) => (G.length > 1 ? 'Khu ' + (i + 1) + ': ' : '') + (g.label || 'chưa rõ tên')).join(' · ');
  }
  function drawPlace(light) {
    if (!placeOn()) return;
    for (const g of cur.sat.place.groups) {
      if (!g.poly) continue;
      for (const ring of g.poly) {
        const sp = ring.map(([la, lo]) => llToScreen(la, lo));
        ctx.save(); ctx.lineJoin = 'round';
        ctx.beginPath(); sp.forEach((q, i) => i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])); ctx.closePath();
        ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.lineWidth = 5; ctx.stroke();
        ctx.setLineDash([12, 7]); ctx.strokeStyle = '#ffd60a'; ctx.lineWidth = 2.6; ctx.stroke();
        ctx.restore();
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (const q of sp) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); }
        if (x1 - x0 < 90 && y1 - y0 < 90) continue;
        const nm = g.name || ''; if (!nm) continue;
        const lx = Math.max(70, Math.min(W - 70, (x0 + x1) / 2)), ly = Math.max(205, Math.min(H - 170, y0 + 22));
        ctx.save(); ctx.font = '700 15px Roboto,sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,.75)'; ctx.strokeText(nm, lx, ly); ctx.fillStyle = '#ffd60a'; ctx.fillText(nm, lx, ly);
        ctx.restore();
      }
    }
  }
  function satAreaBox() {
    const pts = cur.points.slice();
    for (const c of cur.circles || []) { pts.push({ E: c.E - c.R, N: c.N - c.R }, { E: c.E + c.R, N: c.N + c.R }); }
    if (!pts.length) { const vb = viewWorldBox(); return vb; }
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (const p of pts) { a = Math.min(a, p.E); c = Math.max(c, p.E); b = Math.min(b, p.N); d = Math.max(d, p.N); }
    return [a - 200, b - 200, c + 200, d + 200];
  }
  function renderBg() {
    const st = cur.sat;
    $('satOn').checked = !!st.on;
    const provSel = $('satProv');
    if (!provSel.options.length) {
      provSel.innerHTML = '<option value="">— chọn tỉnh —</option>' + GEO.PROVINCES.map(([n, l]) => '<option value="' + esc(n) + '">' + esc(n) + ' (' + dms(l).replace(/'00"$/, "'").replace(/°00'$/, '°') + ')</option>').join('') + '<option value="__custom">Khác: tự nhập kinh tuyến trục</option>';
    }
    provSel.value = st.prov || '';
    $('satLonL').style.display = st.prov === '__custom' ? 'flex' : 'none';
    $('satLon').value = st.prov === '__custom' && st.lon0 != null ? String(st.lon0) : '';
    $('satOp').value = String(st.op || 85); $('satOpV').textContent = (st.op || 85) + '%';
    $('satLbl').checked = !!st.lbl; $('satRoad').checked = st.road !== false; $('satPl').checked = st.plOn !== false;
    $('satPlInfo').textContent = st.place && st.place.groups && st.place.groups.length ? st.place.groups.map(g => g.label || 'chưa rõ tên').join(' · ') : 'Chưa tra. App tự tra khi bật ảnh vệ tinh (cần có mạng lần đầu).';
    $('dxfInfo').textContent = dxf ? 'Đang dùng: ' + (cur.meta.dxfName || 'bản vẽ') : 'Chưa có bản vẽ nền.';
    $('dxfDel').style.display = dxf ? 'flex' : 'none';
    $('dxfAlign').style.display = dxf ? 'flex' : 'none';
    $('dxfUnalign').style.display = dxf && Store.get('dprev_' + cur.meta.id) ? 'flex' : 'none';
    $('dxfLoad').textContent = dxf ? 'Nạp bản vẽ khác' : 'Nạp bản vẽ DXF';
    if (!$('satMsg').dataset.busy) $('satMsg').textContent = st.on && st.lon0 == null ? 'Chọn tỉnh để app biết kinh tuyến trục, ảnh mới hiện đúng chỗ.' : '';
  }
  $('vsBg').onclick = e => { e.stopPropagation(); if (!cur) return; renderBg(); openSheet('bg'); };
  $('btnPick').onclick = () => { if (!cur || !window.CAD) return; CAD.quickPick(); };
  $('satOn').onchange = () => { cur.sat.on = $('satOn').checked; saveProject(); renderBg(); renderBgPanel(); updatePlaceChip(); schedulePlace(); requestDraw(); };
  $('satLbl').onchange = () => { cur.sat.lbl = $('satLbl').checked; if (cur.sat.lbl && !cur.sat.on) { cur.sat.on = true; } saveProject(); renderBg(); renderBgPanel(); requestDraw(); };
  $('satRoad').onchange = () => { cur.sat.road = $('satRoad').checked; saveProject(); requestDraw(); };
  $('satPl').onchange = () => { cur.sat.plOn = $('satPl').checked; saveProject(); updatePlaceChip(); requestDraw(); };
  $('satPlRe').onclick = () => { if (!satReady()) { toast('Bật ảnh vệ tinh và chọn tỉnh trước đã', 1800); return; } placeLookup(true); };
  $('vsLbl').onclick = e => {
    e.stopPropagation(); if (!cur) return;
    cur.sat.lbl = !cur.sat.lbl; if (cur.sat.lbl && !cur.sat.on) cur.sat.on = true;
    if (cur.sat.on && cur.sat.lon0 == null) needProv();
    saveProject(); renderBgPanel(); if ($('bg').classList.contains('on')) renderBg(); schedulePlace(); requestDraw();
    toast(cur.sat.lbl ? 'Hiện tên địa danh và đường trên ảnh vệ tinh' : 'Tắt tên địa danh', 1300);
  };
  $('placeChip').onclick = () => {
    if (!placeOn()) return;
    const G = cur.sat.place.groups;
    dialog('Địa danh của công trình', G.map((g, i) => (G.length > 1 ? 'Khu ' + (i + 1) + ': ' : '') + (g.label || 'chưa rõ tên') + (g.poly ? '' : ' (không có ranh xã)')).join('\n') +
      '\n\nTên lấy theo dữ liệu OpenStreetMap, có nơi còn theo địa giới cũ. Đường nét đứt vàng là ranh xã, phường (nếu có dữ liệu).\nDữ liệu © những người đóng góp OpenStreetMap.',
      [{ t: 'Tra lại', v: 're' }, { t: 'Đóng', v: null, cls: 'pri' }]).then(v => { if (v === 're') placeLookup(true); });
  };
  $('satProv').onchange = () => {
    const v = $('satProv').value; cur.sat.prov = v;
    if (v === '__custom') cur.sat.lon0 = null;
    else { const p = GEO.PROVINCES.find(x => x[0] === v); cur.sat.lon0 = p ? p[1] : null; }
    if (v && v !== '__custom') cur.sat.on = true;
    saveProject(); renderBg(); renderBgPanel(); updatePlaceChip(); schedulePlace(); requestDraw();
  };
  $('satLon').addEventListener('input', () => { const a = parseAngle($('satLon').value); cur.sat.lon0 = isNaN(a) || a < 100 || a > 112 ? null : a; saveProject(); requestDraw(); });
  $('satOp').addEventListener('input', () => { cur.sat.op = +$('satOp').value; $('satOpV').textContent = cur.sat.op + '%'; saveSoon(); renderBgPanel(); requestDraw(); });
  $('dxfLoad').onclick = () => pickDxf();
  $('dxfAlign').onclick = () => { closeSheet('bg'); alStart(); };
  $('vsAlign').onclick = e => { e.stopPropagation(); alStart(); };
  $('dxfUnalign').onclick = () => { const prev = cur && Store.get('dprev_' + cur.meta.id); if (prev) { closeSheet('bg'); alRevert(prev); } };
  $('dxfDel').onclick = async () => {
    if (!(await confirmDlg('Xóa bản vẽ nền?', cur.meta.dxfName || '', 'Xóa', true))) return;
    Store.del('d_' + cur.meta.id); dxf = null; cur.meta.dxfName = ''; saveProjects(); renderBg(); renderBgPanel(); requestDraw(); toast('Đã xóa bản vẽ nền');
  };
  $('satSave').onclick = async () => {
    if (cur.sat.lon0 == null) { toast('Chọn tỉnh trước đã'); return; }
    const bb = satAreaBox();
    const list = [];
    for (let z = 14; z <= 19; z++) {
      const T = satTiles(bb, z);
      for (let x = T.x0; x <= T.x1; x++) for (let y = T.y0; y <= T.y1; y++) list.push(z + '/' + y + '/' + x);
    }
    if (cur.sat.lbl) {
      const extra = [];
      for (const k of list) { const z = +k.split('/')[0]; if (z <= 18) { extra.push('lbl/' + k); if (cur.sat.road !== false) extra.push('road/' + k); } }
      list.push(...extra);
    }
    const zOf = k => { const a = k.split('/'); return +a[a.length - 3]; }, isL = k => /^(lbl|road)\//.test(k);
    let usable = list;
    if (usable.length > 4000) usable = list.filter(k => isL(k) ? zOf(k) <= 17 : zOf(k) <= 19);
    if (usable.length > 4000) usable = list.filter(k => zOf(k) <= (isL(k) ? 17 : 18));
    if (usable.length > 4000) { dialog('Khu vực quá rộng', 'Các điểm trải quá rộng để lưu ảnh chi tiết. Hãy lưu từng khu nhỏ hơn.', [{ t: 'Đóng', cls: 'pri' }]); return; }
    const mb = (usable.length * 25 / 1024).toFixed(0);
    const ok = await confirmDlg('Lưu ảnh khu này?', 'Tải khoảng ' + usable.length + ' ô ảnh (khoảng ' + mb + ' MB) phủ các điểm và rộng ra 200 m. Nên dùng Wi-Fi.', 'Tải về');
    if (!ok) return;
    if (!hasBridge || !Android.prefetchTiles) { toast('Chỉ lưu được trong app trên điện thoại'); return; }
    $('satMsg').dataset.busy = '1';
    $('satMsg').textContent = 'Đang tải 0/' + usable.length + '...';
    Android.prefetchTiles(JSON.stringify(usable));
  };
  window.onTileProgress = function (done, total, fail, finished) {
    const m = $('satMsg');
    if (finished) {
      delete m.dataset.busy;
      m.textContent = 'Đã lưu ' + (done - fail) + '/' + total + ' ô ảnh' + (fail ? ', ' + fail + ' ô tải lỗi (thử lại khi mạng tốt hơn)' : '') + '.';
      toast(fail ? 'Lưu ảnh xong, ' + fail + ' ô lỗi' : 'Đã lưu ảnh khu này');
      requestDraw();
    } else m.textContent = 'Đang tải ' + done + '/' + total + (fail ? ' (' + fail + ' lỗi)' : '') + '...';
  };

  // ---------- Chọn file điểm ----------
  $('fbLock').onclick = e => { e.stopPropagation(); fileLocked = !fileLocked; updateFileBar(); if (!fileLocked) openFiles(); };
  $('fbMain').onclick = () => {
    if (!cur) return;
    if (fileLocked) { toast('Đang khóa. Bấm ổ khóa đỏ để mở rồi chọn file khác', 2200); return; }
    openFiles();
  };
  $('fileList').addEventListener('click', async e => {
    const m = e.target.closest('[data-fmenu]');
    if (m) {
      e.stopPropagation();
      const f = cur.files.find(x => x.id === m.dataset.fmenu); if (!f) return;
      const v = await dialog('File ' + f.name, f.points.length + ' điểm', [{ t: 'Đổi tên', v: 'ren' }, { t: 'Xóa file này', v: 'del', cls: 'danger' }, { t: 'Đóng', v: null }]);
      if (v === 'ren') {
        const nm = await promptDlg('Đổi tên file', f.name);
        if (nm && nm.trim()) { f.name = nm.trim(); saveProject(); renderFiles(); updateFileBar(); }
      } else if (v === 'del') {
        if (await confirmDlg('Xóa file "' + f.name + '"?', 'Xóa ' + f.points.length + ' điểm của file này (cả trạng thái đã bố trí và đường tròn). Các file khác giữ nguyên. Không lấy lại được.', 'Xóa file', true)) {
          cur.files = cur.files.filter(x => x !== f); Store.del('img_' + f.id); if (cropCache.id === f.id) cropCache.id = null;
          if (cur.fileId === f.id) { cur.fileId = cur.files[0] ? cur.files[0].id : null; sel = -1; prevSel = -1; tapCircle = null; updateTapBar(); refreshLocal(true); fitAll(); }
          saveProject(); renderFiles(); updateFileBar(); updateCount(); updateInfo(); requestDraw();
        }
      }
      return;
    }
    const c = e.target.closest('[data-fid]');
    if (c) { closeSheet('files'); switchFile(c.dataset.fid); fileLocked = true; updateFileBar(); }
  });
  $('filesNew').onclick = () => { closeSheet('files'); $('btnImport').click(); };
  document.querySelector('#files [data-close=files]').addEventListener('click', () => { fileLocked = true; updateFileBar(); });

  // ---------- Nối điểm ----------
  let joinMode = false, joinPts = [];
  function nearestPointIdx(x, y) {
    let best = -1, bd = 30;
    for (let i = 0; i < cur.points.length; i++) {
      if (cur.points[i].h) continue;
      const q = w2s(cur.points[i].E, cur.points[i].N), d = Math.hypot(q[0] - x, q[1] - y);
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }
  function azOf(a, b) {
    // góc phương vị từ a tới b theo hệ đang hiển thị
    const pa = disp(a), pb = disp(b);
    return (Math.atan2(pb.E - pa.E, pb.N - pa.N) * 180 / Math.PI + 360) % 360;
  }
  function snapPt(p) { return { name: p.name, N: p.N, E: p.E, Z: p.Z == null ? null : p.Z }; }
  function joinStart() {
    if (!cur) return;
    if (cur.points.length < 2) { toast('Cần ít nhất 2 điểm để nối'); return; }
    stopSlide(); cslide = null; select(-1); tapCircle = null; updateTapBar();
    joinMode = true; joinPts = [];
    updateModeBar();
  }
  function joinTap(x, y) {
    const i = nearestPointIdx(x, y);
    if (i < 0) { toast('Chạm đúng vào một điểm', 1000); return; }
    const p = cur.points[i];
    if (joinPts.length && joinPts[joinPts.length - 1].name === p.name) return;
    if (joinPts.length >= 3 && joinPts[0].name === p.name) { joinFinish(true); return; }
    joinPts.push(snapPt(p));
    try { if (hasBridge && Android.vibrate) Android.vibrate(15); } catch (e) { }
    updateModeBar(); requestDraw();
  }
  function joinFinish(closed) {
    if (joinPts.length >= 2) {
      ensureFile();
      const ln = { id: uid(), pts: joinPts.slice(), closed: !!closed };
      cur.lines.push(ln);
      saveProject();
      if (closed) { const g = polyGeo(ln); toast('Khép kín: chu vi ' + fmt(g.per) + ' m, diện tích ' + fmt(g.area, 2) + ' m²', 3000); }
      else toast('Đã lưu đường nối ' + joinPts.length + ' điểm', 1500);
    }
    joinMode = false; joinPts = []; updateModeBar(); requestDraw();
  }
  function polyGeo(ln) {
    const P = ln.pts; let per = 0, a2 = 0;
    const n = P.length, segs = ln.closed ? n : n - 1;
    for (let i = 0; i < segs; i++) { const A = P[i], B = P[(i + 1) % n]; per += Math.hypot(B.E - A.E, B.N - A.N); }
    if (ln.closed) for (let i = 0; i < n; i++) { const A = P[i], B = P[(i + 1) % n]; a2 += A.E * B.N - B.E * A.N; }
    let cx = 0, cy = 0; for (const q of P) { cx += q.E; cy += q.N; }
    return { per, area: Math.abs(a2) / 2, cE: cx / n, cN: cy / n };
  }
  function lineSegs(ln) {
    const out = [], n = ln.pts.length, segs = ln.closed ? n : n - 1;
    for (let i = 0; i < segs; i++) out.push([ln.pts[i], ln.pts[(i + 1) % n]]);
    return out;
  }
  function hitSegment(x, y) {
    let best = null, bd = 16;
    for (const ln of cur.lines || []) {
      lineSegs(ln).forEach(([A, B], k) => {
        const a = w2s(A.E, A.N), b = w2s(B.E, B.N);
        const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy; if (L2 < 1) return;
        let t = ((x - a[0]) * dx + (y - a[1]) * dy) / L2; if (t < 0 || t > 1) return;
        const d = Math.hypot(a[0] + t * dx - x, a[1] + t * dy - y);
        if (d < bd) { bd = d; best = { line: ln, seg: k }; }
      });
    }
    return best;
  }
  function textAlong(t, mx, my, ang, off, font, col, halo, box) {
    // chữ chạy dọc theo đoạn, luôn đứng thẳng
    let a = ang; if (Math.cos(a) < 0) a += Math.PI;
    ctx.save(); ctx.translate(mx, my); ctx.rotate(a);
    ctx.font = font; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    const w = ctx.measureText(t).width;
    if (box) { ctx.fillStyle = box; ctx.fillRect(-w / 2 - 5, off - 17, w + 10, 19); }
    ctx.lineWidth = 4; ctx.strokeStyle = halo; ctx.strokeText(t, 0, off);
    ctx.fillStyle = col; ctx.fillText(t, 0, off);
    ctx.restore();
    return w;
  }
  // Hộp bao (trên màn hình) của một nhãn chạy dọc đoạn thẳng, để tránh nhãn đè nhau
  function alongBox(t, mx, my, ang, off, font, padX) {
    let a = ang; if (Math.cos(a) < 0) a += Math.PI;
    ctx.font = font;
    const w = ctx.measureText(t).width + (padX || 6), fs = parseFloat(font.match(/(\d+(\.\d+)?)px/)[1]);
    const y0 = off - fs - 2, y1 = off + 2, c = Math.cos(a), sn = Math.sin(a);
    const xs = [], ys = [];
    for (const [px, py] of [[-w / 2, y0], [w / 2, y0], [-w / 2, y1], [w / 2, y1]]) { xs.push(mx + px * c - py * sn); ys.push(my + px * sn + py * c); }
    return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  }
  function boxHit(b, list) { for (const r of list) if (b.x0 < r.x1 && b.x1 > r.x0 && b.y0 < r.y1 && b.y1 > r.y0) return true; return false; }
  function drawLineLabels(all, col, halo, light) {
    const used = [];
    const nLines = (S.lblN ? 1 : 0) + (S.lblE ? 1 : 0) + (S.lblZ ? 1 : 0);
    // chỗ của các điểm và tên điểm: không cho nhãn đoạn thẳng đè lên
    for (const p of cur.points) {
      const q = w2s(p.E, p.N);
      if (q[0] < -50 || q[1] < -50 || q[0] > W + 50 || q[1] > H + 50) continue;
      used.push({ x0: q[0] - 11, y0: q[1] - 22, x1: q[0] + 14 + 9 * String(p.name).length, y1: q[1] + 11 });
      if (nLines) used.push({ x0: q[0] + 6, y0: q[1] - 4, x1: q[0] + 128, y1: q[1] + 4 + 14 * nLines });
    }
    // 1) chu vi và diện tích: một nhãn có nền, đặt trong hình
    for (const ln of all) {
      if (!ln.closed || ln.temp) continue;
      const g = polyGeo(ln), q = w2s(g.cE, g.cN);
      const sp = ln.pts.map(p => w2s(p.E, p.N));
      const bw = Math.max(...sp.map(v => v[0])) - Math.min(...sp.map(v => v[0])), bh = Math.max(...sp.map(v => v[1])) - Math.min(...sp.map(v => v[1]));
      const t1 = 'Chu vi ' + fmt(g.per) + ' m', t2 = 'S = ' + fmt(g.area, 2) + ' m²';
      ctx.font = '700 12.5px Roboto, sans-serif';
      const w = Math.max(ctx.measureText(t1).width, ctx.measureText(t2).width) + 14, h = 36;
      const b = { x0: q[0] - w / 2, y0: q[1] - h / 2, x1: q[0] + w / 2, y1: q[1] + h / 2 };
      if (bw < w * 0.9 || bh < h * 0.9 || boxHit(b, used)) continue;
      used.push(b);
      ctx.save();
      ctx.fillStyle = light ? 'rgba(255,255,255,.92)' : 'rgba(15,18,22,.88)'; ctx.strokeStyle = col; ctx.lineWidth = 1.5;
      roundRect(ctx, b.x0, b.y0, w, h, 8); ctx.fill(); ctx.stroke();
      ctx.fillStyle = col; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(t1, q[0], q[1] - 8); ctx.fillText(t2, q[0], q[1] + 9);
      ctx.restore();
    }
    // 2) chiều dài đoạn (đoạn dài trước), 3) góc phương vị khi phóng đủ to
    const segs = [];
    for (const ln of all) {
      const activeSeg = slide && slide.src && slide.src.k === 'line' && slide.src.id === ln.id ? 'all' : -1;
      lineSegs(ln).forEach(([A, B], k) => {
        if (activeSeg === 'all') return; // đường đang trượt điểm có dim riêng
        const a = w2s(A.E, A.N), b = w2s(B.E, B.N);
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (len < 50) return;
        segs.push({ A, B, a, b, len });
      });
    }
    segs.sort((u, v) => v.len - u.len);
    const az = [];
    for (const sg of segs) {
      const ang = Math.atan2(sg.b[1] - sg.a[1], sg.b[0] - sg.a[0]);
      const mx = (sg.a[0] + sg.b[0]) / 2, my = (sg.a[1] + sg.b[1]) / 2;
      const t = fmt(Math.hypot(sg.B.E - sg.A.E, sg.B.N - sg.A.N)) + ' m', font = '700 13px Roboto, sans-serif';
      const bx = alongBox(t, mx, my, ang, -4, font);
      if (bx.x1 - bx.x0 > sg.len + 20 && bx.y1 - bx.y0 > sg.len + 20) continue;
      if (boxHit(bx, used)) continue;
      used.push(bx);
      textAlong(t, mx, my, ang, -4, font, col, halo);
      if (sg.len > 150) az.push({ sg, ang, mx, my });
    }
    for (const z of az) {
      const t = dms(azOf(z.sg.A, z.sg.B)), font = '500 11px Roboto, sans-serif';
      const bx = alongBox(t, z.mx, z.my, z.ang, 15, font);
      if (boxHit(bx, used)) continue;
      used.push(bx);
      textAlong(t, z.mx, z.my, z.ang, 15, font, col, halo);
    }
  }
  function drawLines(light) {
    if (!cur) return;
    const col = light ? '#0077b6' : '#4cc9f0', halo = light ? '#fff' : '#0f1216';
    const all = (cur.lines || []).slice();
    if (joinMode && joinPts.length) all.push({ pts: joinPts, closed: false, temp: true });
    for (const ln of all) {
      const activeSeg = slide && slide.src && slide.src.k === 'line' && slide.src.id === ln.id ? 'all' : -1;
      ctx.lineWidth = ln.temp ? 3 : 2.2; ctx.strokeStyle = col; ctx.setLineDash(ln.temp ? [6, 4] : []);
      ctx.beginPath();
      ln.pts.forEach((p, i) => { const q = w2s(p.E, p.N); if (i === 0) ctx.moveTo(q[0], q[1]); else ctx.lineTo(q[0], q[1]); });
      if (ln.closed) ctx.closePath();
      ctx.stroke(); ctx.setLineDash([]);
    }
    drawLineLabels(all, col, halo, light);
    if (slide) drawSlide(light);
  }

  // ---------- Điểm trượt trên đường tròn ----------
  let cslide = null; // { cid, a: góc phương vị (radian, theo lưới gốc), hide: { cw, ccw } }
  const csHide = { cw: false, ccw: false };
  // Khóa ở hai đầu ngoài cùng của mỗi cung còn lại (chỗ giáp khúc đã xóa), lưu theo đường tròn: c.lk[khóa] = 1
  const lkKey = a => mod2pi(a).toFixed(6);
  function isLocked(c, a) { return !!(c.lk && c.lk[lkKey(a)]); }
  function arcEnds(c) {
    // [{a: góc phương vị, start: true nếu là đầu cung (đi theo chiều kim đồng hồ), iv: [a0, a1]}]
    const vis = circleVisible(c); if (!vis) return [];
    const out = [];
    for (const iv of vis) { out.push({ a: iv[0], start: true, iv }); out.push({ a: iv[1], start: false, iv }); }
    return out;
  }
  // dời điểm trượt tới góc aNew; đang ở trong một cung còn lại thì không vượt đầu cung đang khóa
  // vị trí của góc a trong cung iv, tính từ đầu a0 (có dung sai ở cả hai đầu); null nếu nằm ngoài cung
  function relIn(a, iv) {
    const len = iv[1] - iv[0]; let x = mod2pi(a - iv[0]);
    if (x > TAU - 1e-7) x -= TAU;
    return x >= -1e-7 && x <= len + 1e-7 ? Math.min(Math.max(x, 0), len) : null;
  }
  // mode: 'drag' (kéo tay, đi đường ngắn), 'tap' (chạm, đi trong cung nếu được), hoặc số = độ dời có dấu (gõ số, >0 theo chiều kim đồng hồ)
  function csMoveTo(aNew, mode) {
    if (!cslide) return;
    const c = circleById(cslide.cid); if (!c) return;
    const vis = circleVisible(c);
    if (!vis || !vis.length) { cslide.a = mod2pi(aNew); return; }
    let iv = null, rel0 = null;
    for (const v of vis) { const x = relIn(cslide.a, v); if (x != null) { iv = v; rel0 = x; break; } }
    if (!iv) { cslide.a = mod2pi(aNew); return; }            // đang ở khúc đã xóa: trượt tự do
    const [a0, a1] = iv, len = a1 - a0;
    let rel;
    if (typeof mode === 'number') rel = rel0 + mode;
    else if (mode === 'tap') {
      const x = relIn(aNew, iv);
      if (x != null) rel = x;
      else { const g = mod2pi(aNew - a1); rel = g < (TAU - len) / 2 ? len + g : -(TAU - len - g); }
    } else { let dl = mod2pi(aNew - cslide.a); if (dl > Math.PI) dl -= TAU; rel = rel0 + dl; }
    if (rel > len && isLocked(c, a1)) { cslide.a = mod2pi(a1); toast('Đầu cung đang khóa', 900); return; }
    if (rel < 0 && isLocked(c, a0)) { cslide.a = mod2pi(a0); toast('Đầu cung đang khóa', 900); return; }
    cslide.a = mod2pi(a0 + rel);
  }
  function toggleLock(c, a) {
    c.lk = c.lk || {}; const k = lkKey(a); if (c.lk[k]) delete c.lk[k]; else c.lk[k] = 1;
    // vừa khóa mà điểm trượt đang ở khúc đã xóa: kéo về đầu cung gần nhất
    if (c.lk[k] && cslide && cslide.cid === c.id) {
      const vis = circleVisible(c) || [];
      if (vis.length && !vis.some(v => relIn(cslide.a, v) != null)) {
        let best = null, bd = 1e9;
        for (const en of arcEnds(c)) { let d = Math.abs(mod2pi(cslide.a - en.a)); d = Math.min(d, TAU - d); if (d < bd) { bd = d; best = en.a; } }
        if (best != null) { cslide.a = mod2pi(best); toast('Đã đưa điểm trượt về đầu cung', 1200); }
      }
    }
    saveProject(); updateModeBar(); requestDraw();
  }
  function hitCircle(x, y) {
    let best = null, bd = 22;
    for (const c of cur.circles || []) {
      const q = w2s(c.E, c.N), r = c.R * V.s;
      if (r < 15) continue;
      const d = Math.abs(Math.hypot(x - q[0], y - q[1]) - r);
      if (d < bd && (!cslide || cslide.cid !== c.id ? !angleCut(c, angAt(c, x, y)) : true)) { bd = d; best = c; }
    }
    return best;
  }
  function angAt(c, x, y) { const w = s2w(x, y); return Math.atan2(w[0] - c.E, w[1] - c.N); }
  function startCSlide(c, x, y) {
    select(-1); stopSlide(); tapCircle = null; updateTapBar();
    cslide = { cid: c.id, a: angAt(c, x, y) }; divBase = null; divPick = null;
    updateModeBar(); requestDraw();
  }
  function stopCSlide() { if (!cslide) return; cslide = null; divBase = null; divPick = null; dimRects = []; updateModeBar(); requestDraw(); }
  function cstakeWorld() {
    const c = cslide && circleById(cslide.cid); if (!c) return null;
    return { E: c.E + c.R * Math.sin(cslide.a), N: c.N + c.R * Math.cos(cslide.a), c };
  }
  function dragCStake(x, y) {
    const c = circleById(cslide.cid); if (!c) return;
    csMoveTo(angAt(c, x, y), 'drag');
    const r = csArcs();
    divPick = null;
    const A = divArc(r);
    if (A) { const d = divSnap(A.f, A.L, 12); if (d) divMoveTo(A.b, d.k / d.n); }
    updateModeBar(); requestDraw();
  }
  // điểm có sẵn nằm trên đường tròn, và cung tới điểm gần nhất ở hai bên
  function circlePts(c) {
    const tol = Math.max(0.002, c.R * 1e-6), out = [];
    for (const p of cur.points) { if (p.h) continue; const d = Math.hypot(p.E - c.E, p.N - c.N); if (Math.abs(d - c.R) <= tol) out.push({ p, a: Math.atan2(p.E - c.E, p.N - c.N) }); }
    return out;
  }
  const TAU = Math.PI * 2;
  const mod2pi = v => ((v % TAU) + TAU) % TAU;
  function csArcs() {
    const st = cstakeWorld(); if (!st) return null;
    const c = st.c, pts = circlePts(c), eps = 1e-9;
    // mốc ngầm (không tên, không tọa độ, không vào danh sách): hai đầu mỗi cung còn lại; đường tròn nguyên chưa có điểm thì lấy hướng Bắc
    const refs = pts.slice(), vis0 = circleVisible(c);
    const hasPt = a => pts.some(q => { const x = mod2pi(q.a - a); return x < 1e-6 || x > TAU - 1e-6; });
    if (vis0 && vis0.length) {
      for (const [a0, a1] of vis0) {
        if (!hasPt(a0)) refs.push({ a: mod2pi(a0), p: { name: 'đầu trái', implicit: true } });
        if (!hasPt(a1)) refs.push({ a: mod2pi(a1), p: { name: 'đầu phải', implicit: true } });
      }
    } else if (!pts.length) refs.push({ a: 0, p: { name: 'hướng Bắc', implicit: true } });
    let cw = null, ccw = null;
    for (const q of refs) {
      const d1 = mod2pi(q.a - cslide.a), d2 = mod2pi(cslide.a - q.a);
      if (d1 > eps && (!cw || d1 < cw.d)) cw = { d: d1, q };
      if (d2 > eps && (!ccw || d2 < ccw.d)) ccw = { d: d2, q };
    }
    const res = { c, st, cw: cw && { len: cw.d * c.R, d: cw.d, p: cw.q.p, a: cw.q.a }, ccw: ccw && { len: ccw.d * c.R, d: ccw.d, p: ccw.q.p, a: ccw.q.a }, n: pts.length };
    // số chiều dài hai bên: tới điểm liền kề, hoặc (nút mũi tên xanh) tới đầu cung còn lại bên đó
    res.dim = { cw: res.cw, ccw: res.ccw };
    const vis = circleVisible(c);
    res.iv = vis && vis.length ? vis.find(v => relIn(cslide.a, v) != null) || null : null;
    if (res.iv) {
      const [a0, a1] = res.iv, rel = relIn(cslide.a, res.iv);
      for (const side of ['cw', 'ccw']) {
        if (!(c.ref && c.ref[side])) continue;
        const ea = side === 'cw' ? a1 : a0, d = side === 'cw' ? (a1 - a0) - rel : rel;
        if (d <= 1e-9) continue;
        const at = pts.find(q => { const x = mod2pi(q.a - ea); return x < 1e-6 || x > TAU - 1e-6; });
        res.dim[side] = { len: d * c.R, d, p: at ? at.p : { name: 'đầu cung' }, a: mod2pi(ea), end: true };
      }
    }
    return res;
  }
  function toggleRef(side) {
    divBase = null; divPick = null;
    const r = csArcs(); if (!r) return;
    if (!r.iv) { toast(circleVisible(r.c) === null ? 'Đường tròn còn nguyên, chưa có đầu cung để đo tới' : 'Điểm trượt đang ở khúc đã xóa', 1800); return; }
    const c = r.c; c.ref = c.ref || {}; c.ref[side] = !c.ref[side];
    saveProject(); updateModeBar(); requestDraw();
  }
  function applyArc(side, v, keepDiv) {
    const r = csArcs(); if (!r || !r.dim[side]) return;
    const k = v / r.c.R, g = r.dim[side];
    csMoveTo(side === 'cw' ? g.a - k : g.a + k, side === 'cw' ? g.d - k : k - g.d);
    updateModeBar(); requestDraw();
  }
  // "1/3", "2/5"... -> phân số; null nếu không phải
  function parseFrac(t) {
    const m = String(t).trim().replace(/,/g, '.').match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
    if (!m) return null; const a = +m[1], b = +m[2];
    return b > 0 ? a / b : NaN;
  }
  function halfMark(x, y, light, txt) {
    txt = txt || '½';
    ctx.save(); ctx.font = '800 13px Roboto,sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const w = Math.max(22, ctx.measureText(txt).width + 12);
    ctx.fillStyle = '#0a84ff'; roundRect(ctx, x - w / 2, y - 11, w, 22, 11); ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke(); ctx.fillStyle = '#fff'; ctx.fillText(txt, x, y + 0.5);
    ctx.restore();
  }
  // ---- vạch chia ½ ⅓ ¼ ⅕ giữa hai mốc (f = phần tính từ mốc trái/đầu) ----
  const DIVS = [2, 3, 4, 5], DGLY = { 2: '½', 3: '⅓', 4: '¼', 5: '⅕' };
  let divPick = null;   // ô vừa chạm: { n, k }
  function gcd(a, b) { return b ? gcd(b, a % b) : a; }
  // vạch chia đang đứng (nếu có): ưu tiên ô vừa chạm, không thì phân số tối giản
  function divAt(f, L) {
    if (f == null || L == null || L <= 0) return null;
    const tol = 1e-6 / L;
    if (divPick && Math.abs(f - divPick.k / divPick.n) < tol) return divPick;
    for (const n of DIVS) for (let k = 1; k < n; k++) if (Math.abs(f - k / n) < tol) { const g = gcd(k, n); return { n: n / g, k: k / g }; }
    return null;
  }
  // vạch chia gần nhất trong khoảng px điểm ảnh (để hít khi kéo)
  function divSnap(f, L, px) {
    let best = null, bd = px / (V.s * L);
    for (const n of DIVS) for (let k = 1; k < n; k++) { const d = Math.abs(f - k / n); if (d < bd - 1e-12) { bd = d; const g = gcd(k, n); best = { n: n / g, k: k / g }; } }
    return best;
  }
  // chạm ô n: lần đầu ra 1/n, chạm tiếp đi vạch kế, quay vòng
  function divNext(n, f, L) {
    let k = 1;
    const cur0 = divAt(f, L);
    if (cur0 && divPick && divPick.n === n && cur0 === divPick) k = divPick.k + 1;
    if (k >= n) k = 1;
    divPick = { n, k };
    return k / n;
  }
  function divRowHtml(f, L, label) {
    const at = divAt(f, L), hv = at ? at.n : 0;
    return '<div class="divRow"><span>' + esc(label) + '</span>' + DIVS.map(n => '<button class="divB' + (hv === n ? ' on' : '') + '" data-n="' + n + '">' + DGLY[n] + '</button>').join('') + '</div>';
  }
  const fracTxt = d => d ? d.k + '/' + d.n : '';
  function arcSpan(r) { return r && r.dim.cw && r.dim.ccw ? r.dim.cw.len + r.dim.ccw.len : null; }
  function arcFrac(r) { const L = arcSpan(r); return L == null ? null : r.dim.ccw.len / L; }
  // cung gốc đang chia: giữ hai mốc ban đầu qua các lần Lưu điểm
  let divBase = null;   // { cid, aL, dA, R, nL, nR }
  function baseFromNeighbors(r) {
    const L = arcSpan(r); if (L == null) return null;
    return { cid: r.c.id, aL: mod2pi(r.dim.ccw.a), dA: L / r.c.R, R: r.c.R, nL: r.dim.ccw.p.name, nR: r.dim.cw.p.name };
  }
  function baseRel(b) { if (!b || !cslide || b.cid !== cslide.cid) return null; let x = mod2pi(cslide.a - b.aL); if (x > TAU - 1e-9) x = 0; return x <= b.dA + 1e-9 ? x : null; }
  // cung dùng để chia: cung gốc nếu điểm trượt còn nằm trong, không thì cung giữa hai mốc liền kề
  function divArc(r) {
    if (divBase && baseRel(divBase) == null) divBase = null;
    const b = divBase || baseFromNeighbors(r); if (!b) return null;
    const x = baseRel(b); if (x == null) return null;
    return { b, L: b.dA * b.R, f: x / b.dA };
  }
  function divMoveTo(b, f) {
    const x0 = baseRel(b) || 0, x = f * b.dA;
    csMoveTo(b.aL + x, x - x0);
  }
  function csDiv(n) {
    const r = csArcs();
    if (divPick && divPick.n !== n) divBase = null;   // chạm ô khác: chia lại theo hai mốc liền kề hiện tại
    const A = divArc(r);
    if (!A) { toast('Cần có mốc ở cả hai bên điểm trượt mới chia cung được', 2000); return; }
    divBase = A.b;
    const f = divNext(n, A.f, A.L);
    divMoveTo(A.b, f);
    updateModeBar(); requestDraw();
    toast(divPick.k + '/' + n + (A.b.dA > TAU - 1e-6 ? ' vòng' : ' cung') + ': cách ' + A.b.nL + ' ' + fmt(f * A.L) + ' m', 1600);
  }
  function csMid() { divPick = null; csDiv(2); }
  async function editArc(side) {
    const r = csArcs(); if (!r || !r.dim[side]) return;
    const nm = r.dim[side].p.name;
    const v0 = r.dim[side].len;
    const t = await promptDlg('Chiều dài cung tới ' + nm + ' (m)', fmt(v0), false, 'Gõ số mét từ điểm trượt tới ' + nm + ', hoặc gõ phân số như 1/2, 1/3, 2/5: điểm trượt đặt ở phần đó của cung giữa hai mốc, tính từ ' + nm + '.', 'Đặt');
    if (t == null) return;
    const fr = parseFrac(t);
    if (fr != null) {
      const L = arcSpan(r);
      if (L == null) { toast('Cần có mốc ở cả hai bên điểm trượt mới gõ phân số được', 2000); return; }
      if (isNaN(fr) || fr < 0) { toast('Phân số không hợp lệ'); return; }
      applyArc(side, fr * L); return;
    }
    const v = PD.parseNum(t);
    if (isNaN(v) || v < 0) { toast('Chiều dài cung phải là số không âm'); return; }
    applyArc(side, v);
  }
  function cslideTap(x, y) {
    for (const rr of dimRects) {
      if (x >= rr.x0 && x <= rr.x1 && y >= rr.y0 && y <= rr.y1) {
        if (rr.lockA != null) { const c1 = circleById(cslide.cid); if (c1) toggleLock(c1, rr.lockA); }
        else if (rr.arrow) toggleRef(rr.side);
        else if (rr.eye) { csHide[rr.side] = !csHide[rr.side]; requestDraw(); }
        else editArc(rr.side);
        return;
      }
    }
    const c0 = circleById(cslide.cid);
    if (c0) { const q = w2s(c0.E, c0.N); if (Math.abs(Math.hypot(x - q[0], y - q[1]) - c0.R * V.s) < 22) { csMoveTo(angAt(c0, x, y), 'tap'); updateModeBar(); requestDraw(); return; } }
    const hit = hitAny(x, y, c0 && c0.virtual && c0.src.k === 'dxf');
    if (hit && nearestPointIdx(x, y) < 0) startFromHit(hit, x, y);
  }
  function drawEye(x, y, hidden, col) {
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(x, y, 12, 0, TAU); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = hidden ? '#555' : col; ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.moveTo(x - 8, y); ctx.quadraticCurveTo(x, y - 8, x + 8, y); ctx.quadraticCurveTo(x, y + 8, x - 8, y); ctx.stroke();
    ctx.fillStyle = hidden ? '#555' : col; ctx.beginPath(); ctx.arc(x, y, 2.6, 0, TAU); ctx.fill();
    if (hidden) { ctx.strokeStyle = '#e00000'; ctx.lineWidth = 2.6; ctx.beginPath(); ctx.moveTo(x - 8, y + 8); ctx.lineTo(x + 8, y - 8); ctx.stroke(); }
    ctx.restore();
  }
  function drawArrowBtn(x, y, dx, dy, on, avail) {
    ctx.save(); ctx.globalAlpha = avail ? 1 : 0.4;
    ctx.fillStyle = on ? '#16a34a' : 'rgba(255,255,255,.95)'; ctx.strokeStyle = on ? '#0f7a35' : 'rgba(0,0,0,.4)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(x, y, 13, 0, TAU); ctx.fill(); ctx.stroke();
    const col = on ? '#fff' : '#444'; ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 2.4; ctx.lineCap = 'round';
    const tx = x + dx * 7, ty = y + dy * 7, bx = x - dx * 7, by = y - dy * 7;
    ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(tx, ty); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(tx + dx * 2, ty + dy * 2); ctx.lineTo(tx - dx * 5 - dy * 5, ty - dy * 5 + dx * 5); ctx.lineTo(tx - dx * 5 + dy * 5, ty - dy * 5 - dx * 5); ctx.closePath(); ctx.fill();
    // vạch chặn ở đầu mũi tên: đo tới "đầu"
    if (on) { ctx.beginPath(); ctx.moveTo(tx + dx * 4 - dy * 6, ty + dy * 4 + dx * 6); ctx.lineTo(tx + dx * 4 + dy * 6, ty + dy * 4 - dx * 6); ctx.stroke(); }
    ctx.restore();
  }
  function onDimIcon(x, y) { return dimRects.some(r => (r.eye || r.arrow || r.lockA != null) && x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1); }
  function drawLock(x, y, locked) {
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,.95)'; ctx.strokeStyle = locked ? '#d00000' : '#16a34a'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(x, y, 13, 0, TAU); ctx.fill(); ctx.stroke();
    const col = locked ? '#d00000' : '#16a34a';
    ctx.fillStyle = col; ctx.strokeStyle = col; ctx.lineWidth = 2.2;
    roundRect(ctx, x - 6.5, y - 1, 13, 9, 2); ctx.fill();
    ctx.beginPath();
    if (locked) ctx.arc(x, y - 1, 4.5, Math.PI, 0, false);
    else { ctx.arc(x + 4, y - 3, 4.5, Math.PI, 0, false); }
    ctx.stroke();
    ctx.restore();
  }
  function drawCSlide(light) {
    const r = csArcs(); if (!r) { cslide = null; return; }
    const c = r.c, Q = w2s(c.E, c.N), R = c.R * V.s, S0 = w2s(r.st.E, r.st.N);
    const dimCol = light ? '#c2410c' : '#ffb020', halo = light ? '#fff' : '#0f1216';
    // góc màn hình của một góc phương vị trên đường tròn
    const scrAng = a => { const p = w2s(c.E + c.R * Math.sin(a), c.N + c.R * Math.cos(a)); return Math.atan2(p[1] - Q[1], p[0] - Q[0]); };
    dimRects = [];
    ctx.save();
    ctx.strokeStyle = light ? '#8e24aa' : '#d68cff'; ctx.lineWidth = 3.5;
    { const vis = circleVisible(c), off = cirScrOff(c);
      if (vis === null) { ctx.beginPath(); ctx.arc(Q[0], Q[1], R, 0, TAU); ctx.stroke(); }
      else for (const [a0, a1] of vis) { ctx.beginPath(); ctx.arc(Q[0], Q[1], R, a0 + off, a1 + off, false); ctx.stroke(); } }
    for (const side of ['cw', 'ccw']) {
      const g = r.dim[side]; if (!g) continue;
      const a0 = cslide.a, a1 = side === 'cw' ? a0 + g.d : a0 - g.d;
      const hidden = csHide[side];
      // cung từ điểm trượt tới điểm có sẵn, vẽ lệch ra ngoài đường tròn
      const off = 26;
      const steps = Math.max(8, Math.ceil(g.d * 40));
      ctx.strokeStyle = dimCol; ctx.lineWidth = hidden ? 1 : 1.6; ctx.globalAlpha = hidden ? 0.45 : 1;
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) { const t = scrAng(a0 + (a1 - a0) * i / steps); const x = Q[0] + (R + off) * Math.cos(t), y = Q[1] + (R + off) * Math.sin(t); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
      for (const aa of [a0, a1]) { const t = scrAng(aa); ctx.moveTo(Q[0] + (R + 4) * Math.cos(t), Q[1] + (R + 4) * Math.sin(t)); ctx.lineTo(Q[0] + (R + off + 6) * Math.cos(t), Q[1] + (R + off + 6) * Math.sin(t)); }
      ctx.stroke(); ctx.globalAlpha = 1;
      const tm = scrAng(a0 + (a1 - a0) / 2);
      const mx = Q[0] + (R + off) * Math.cos(tm), my = Q[1] + (R + off) * Math.sin(tm);
      const tang = tm + Math.PI / 2;
      // nhãn nằm phía ngoài: chọn phía chữ theo hướng ra ngoài
      const outx = Math.cos(tm), outy = Math.sin(tm);
      let ta = tang; if (Math.cos(ta) < 0) ta += Math.PI;
      const upx = Math.sin(ta), upy = -Math.cos(ta); // hướng "lên" của chữ
      const outward = upx * outx + upy * outy > 0;
      const tOff = outward ? -3 : 17;
      const lbl = fmt(g.len);
      if (!hidden) {
        const w = textAlong(lbl, mx, my, ta, tOff, '800 14px Roboto, sans-serif', light ? '#000' : '#fff', halo, light ? 'rgba(255,149,0,.35)' : 'rgba(255,176,32,.35)');
        const cx = mx + outx * 10, cy = my + outy * 10, RR = Math.max(w / 2 + 12, 30);
        dimRects.push({ x0: cx - RR, x1: cx + RR, y0: cy - 20, y1: cy + 20, side });
      }
      // con mắt nằm ngay trên đầu số (phía ngoài)
      const ex = mx + outx * 44, ey = my + outy * 44;
      drawEye(ex, ey, hidden, dimCol);
      dimRects.unshift({ x0: ex - 16, x1: ex + 16, y0: ey - 16, y1: ey + 16, side, eye: true });
      // nút mũi tên cạnh con mắt: xanh = đo tới đầu cung có ổ khóa, xám = đo tới điểm liền kề
      { const tA = scrAng(a1), eX = Q[0] + (R + off) * Math.cos(tA), eY = Q[1] + (R + off) * Math.sin(tA);
        let dx = eX - mx, dy = eY - my; const dn = Math.hypot(dx, dy) || 1; dx /= dn; dy /= dn;
        const ax = ex + dx * 32, ay = ey + dy * 32;
        drawArrowBtn(ax, ay, dx, dy, !!g.end, !!r.iv);
        dimRects.unshift({ x0: ax - 16, x1: ax + 16, y0: ay - 16, y1: ay + 16, side, arrow: true }); }
    }
    // khúc cung đang chọn (giữa hai điểm hai bên) sáng lên
    const seg = csSegment(r);
    if (seg && !angleCut(c, cslide.a)) {
      const off = cirScrOff(c);
      ctx.save(); ctx.strokeStyle = light ? 'rgba(255,106,0,.45)' : 'rgba(255,176,32,.45)'; ctx.lineWidth = 11; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(Q[0], Q[1], R, seg[0] + off, seg[0] + seg[1] + off, false); ctx.stroke(); ctx.restore();
    }
    // điểm trượt và nhãn N, E cạnh nó
    { const A = divArc(r), d = A && divAt(A.f, A.L); if (d) { const tO = Math.atan2(S0[1] - Q[1], S0[0] - Q[0]); halfMark(S0[0] + Math.cos(tO) * 26, S0[1] + Math.sin(tO) * 26, light, fracTxt(d)); } }
    ctx.fillStyle = light ? '#ff6a00' : '#ff8c1a'; ctx.strokeStyle = light ? '#000' : '#fff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(S0[0], S0[1] - 11); ctx.lineTo(S0[0] + 11, S0[1]); ctx.lineTo(S0[0], S0[1] + 11); ctx.lineTo(S0[0] - 11, S0[1]); ctx.closePath(); ctx.fill(); ctx.stroke();
    const d = disp({ N: r.st.N, E: r.st.E, Z: null });
    const tIn = Math.atan2(Q[1] - S0[1], Q[0] - S0[0]);
    const lx = S0[0] + Math.cos(tIn) * 16, ly = S0[1] + Math.sin(tIn) * 16;
    const l1 = 'N ' + fmt(d.N), l2 = 'E ' + fmt(d.E);
    ctx.font = '700 12.5px "Roboto Mono", monospace';
    const bw = Math.max(ctx.measureText(l1).width, ctx.measureText(l2).width) + 12, bh = 34;
    const bx = Math.cos(tIn) >= 0 ? lx : lx - bw, by = Math.sin(tIn) >= 0 ? ly : ly - bh;
    ctx.fillStyle = light ? 'rgba(255,255,255,.95)' : 'rgba(15,18,22,.92)'; ctx.strokeStyle = dimCol; ctx.lineWidth = 1.5;
    roundRect(ctx, bx, by, bw, bh, 7); ctx.fill(); ctx.stroke();
    ctx.fillStyle = light ? '#000' : '#fff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(l1, bx + 6, by + 10); ctx.fillText(l2, bx + 6, by + 25);
    // ổ khóa ở hai đầu ngoài cùng của mỗi cung còn lại: đỏ = khóa, xanh = mở
    for (const en of arcEnds(c)) {
      const t = scrAng(en.a), lk = isLocked(c, en.a);
      const ox = Q[0] + R * Math.cos(t), oy = Q[1] + R * Math.sin(t);
      ctx.save(); ctx.strokeStyle = lk ? '#d00000' : '#16a34a'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(ox - Math.cos(t) * 8, oy - Math.sin(t) * 8); ctx.lineTo(ox + Math.cos(t) * 8, oy + Math.sin(t) * 8); ctx.stroke(); ctx.restore();
      // lệch về phía phần cung còn lại một chút để hai ổ khóa sát nhau không chồng lên nhau
      const tt = scrAng(en.a + (en.start ? 1 : -1) * Math.min(0.12, 18 / Math.max(R, 1))), kx = Q[0] + (R - 40) * Math.cos(tt), ky = Q[1] + (R - 40) * Math.sin(tt);
      drawLock(kx, ky, lk);
      dimRects.unshift({ x0: kx - 17, x1: kx + 17, y0: ky - 17, y1: ky + 17, lockA: en.a });
    }
    ctx.restore();
  }
  function saveCStake() {
    const w = cstakeWorld(); if (!w) return;
    ensureFile();
    const pre = ($('cptPre') && $('cptPre').value.trim()) || 'T';
    const name = pre + nextName(pre);
    cur.points.push({ name, N: w.N, E: w.E, Z: null, d: 0, t: 0, m: 1 });
    afterPointsChanged();
    const d = disp({ N: w.N, E: w.E, Z: null });
    toast('Đã lưu ' + name + '\nN ' + fmt(d.N) + ' · E ' + fmt(d.E), 1800);
    try { if (hasBridge && Android.vibrate) Android.vibrate(25); } catch (e) { }
    updateModeBar(); requestDraw();
  }
  // khúc cung chứa điểm trượt: từ điểm bên trái (ccw) tới điểm bên phải (cw), theo chiều kim đồng hồ
  function csSegment(r) {
    if (!r || r.n < 2 || !r.cw || !r.ccw || r.cw.p === r.ccw.p || (r.cw.p.implicit && r.ccw.p.implicit)) return null;
    return [r.ccw.a, r.ccw.d + r.cw.d];
  }
  function cutSegment() {
    const r = csArcs(); const seg = csSegment(r);
    if (!seg || angleCut(r.c, cslide.a)) { toast('Cần ít nhất 2 điểm trên đường tròn để chia khúc', 1800); return; }
    const c = r.c;
    lastDel = { fileId: cur.fileId, cid: c.id, prevCut: (c.cut || []).map(v => v.slice()) };
    c.cut = (c.cut || []).concat([seg]);
    saveProject();
    showUndo('Đã xóa khúc ' + r.ccw.p.name + '–' + r.cw.p.name, 6000);
    try { if (hasBridge && Android.vibrate) Android.vibrate(25); } catch (e) { }
    updateModeBar(); requestDraw();
  }
  function restoreCircle(c) { if (!c) return; c.cut = []; saveProject(); updateModeBar(); requestDraw(); toast('Đã khôi phục nguyên đường tròn ' + c.name, 1500); }
  function renderCSlideBar(bar) {
    const r = csArcs(); if (!r) { stopCSlide(); return; }
    bar.style.display = 'flex'; $('bottom').style.display = 'none';
    const d = disp({ N: r.st.N, E: r.st.E, Z: null });
 const segTxt = csSegment(r) ? (angleCut(r.c, cslide.a) ? 'Điểm trượt đang ở phần cung đã xóa (nét đứt). ' : 'Khúc đang chọn: ' + r.ccw.p.name + '–' + r.cw.p.name + ', dài ' + fmt(r.ccw.len + r.cw.len) + ' m. ') : '';
    const dl = (g, side) => 'cung tới ' + (g.end ? 'đầu cung' + (g.p.name !== 'đầu cung' ? ' ' + g.p.name : '') : g.p.name) + ': ' + fmt(g.len) + ' m';
    const arcTxt = segTxt + (r.n || r.dim.cw || r.dim.ccw ? [r.dim.ccw && dl(r.dim.ccw), r.dim.cw && dl(r.dim.cw)].filter(Boolean).join(' · ').replace(/^c/, 'C')
      : 'Đường tròn chưa có điểm nào nên chưa có chiều dài cung.');
    bar.innerHTML = '<div class="mbT"><div class="mbH"><b>Điểm trượt trên ' + esc(r.c.name) + ' (R = ' + fmt(r.c.R) + ' m)</b>' + hintBtn() + '</div>' +
      '<div class="mbC"><span>N <b>' + fmt(d.N) + '</b></span><span>E <b>' + fmt(d.E) + '</b></span></div>' +
      '<span class="hint">' + esc(arcTxt.replace(/\.\s*$/, '')) + '. Kéo hình thoi cam để trượt, chạm số có nền cam để gõ chiều dài cung, chạm con mắt để ẩn hoặc hiện từng bên, chạm mũi tên để đo tới đầu cung (xanh) hay điểm liền kề' + (arcEnds(r.c).length ? ', chạm ổ khóa ở đầu cung để khóa (đỏ: dừng ở đầu cung) hoặc mở (xanh: trượt qua khúc đã xóa)' : '') + '.</span></div>' +
      (() => { const A = divArc(r); if (!A) return ''; const b = A.b;
        const lb = b.dA > TAU - 1e-6 ? 'Chia cả vòng, từ ' + b.nL + ':' : b.nL.indexOf('đầu') === 0 && b.nR.indexOf('đầu') === 0 ? 'Chia cung từ ' + b.nL + ' tới ' + b.nR + ':' : 'Chia cung ' + b.nL + '–' + b.nR + ', từ ' + b.nL + ':';
        return divRowHtml(A.f, A.L, lb); })() +
      (r.c.virtual ? '' : '<div class="mbB">' + (csSegment(r) && !angleCut(r.c, cslide.a) ? '<button class="btn danger" id="mbCut">Xóa khúc này</button>' : '') +
      (r.c.cut && r.c.cut.length ? '<button class="btn" id="mbRestore">Khôi phục đường tròn</button>' : '') + '</div>') +
      '<div class="mbB"><button class="btn" id="mbClose">Đóng</button><button class="btn pri" id="mbSave">Lưu điểm</button></div>';
    $('mbClose').onclick = stopCSlide;
    $('mbSave').onclick = saveCStake;
    if ($('mbCut')) $('mbCut').onclick = cutSegment;
    bar.querySelectorAll('.divB').forEach(b => b.onclick = () => csDiv(+b.dataset.n));
    if ($('mbRestore')) $('mbRestore').onclick = () => restoreCircle(r.c);
  }

  // ---------- Điểm trượt trên đường thẳng, đa tuyến: đường nối, nét vẽ trong app, nét nền DXF (làm giống đường tròn) ----------
  let slide = null, dimRects = [];   // slide: { src: { k: 'line' | 'cad' | 'dxf', id }, s: chiều dài tính từ đầu đường }
  const DXFST = {};                  // khóa, mũi tên của nét nền (chỉ giữ trong lúc mở app)
  const psHide = { f: false, b: false };
  let pdivBase = null;               // đoạn gốc đang chia: giữ hai mốc qua các lần Lưu điểm
  function pathOf(src) {
    if (!src || !cur) return null;
    let verts = null, closed = false, title = '', st = null, del = false, named = false;
    if (src.k === 'line') {
      const ln = (cur.lines || []).find(l => l.id === src.id); if (!ln) return null;
      verts = ln.pts.map(p => ({ E: p.E, N: p.N, Z: p.Z, name: p.name }));
      closed = !!ln.closed; named = true; st = ln; del = true;
      title = 'đường nối ' + ln.pts.slice(0, 3).map(p => p.name).join('–') + (ln.pts.length > 3 ? '…' : '');
    } else if (src.k === 'cad') {
      const e = window.CAD && CAD.entById(src.id); if (!e || (e.t !== 'L' && e.t !== 'P')) return null;
      verts = e.p.map(q => ({ E: q[0], N: q[1], Z: null, name: '' }));
      closed = e.t === 'P' && !!e.cl; title = e.t === 'L' ? 'đoạn vẽ' : 'đa tuyến vẽ'; st = e; del = true;
    } else if (src.k === 'dxf') {
      const p = dxf && dxf.polys[src.id]; if (!p || p.dm) return null;
      verts = []; for (let i = 0; i + 1 < p.p.length; i += 2) verts.push({ E: p.p[i], N: p.p[i + 1], Z: null, name: '' });
      if (verts.length > 2) { const a = verts[0], b = verts[verts.length - 1]; if (Math.hypot(a.E - b.E, a.N - b.N) < 1e-6) { verts.pop(); closed = true; } }
      title = 'nét nền'; st = DXFST[src.id] || (DXFST[src.id] = {});
    } else return null;
    const v2 = []; for (const q of verts) { const l = v2[v2.length - 1]; if (!l || Math.hypot(q.E - l.E, q.N - l.N) > 1e-9) v2.push(q); }
    verts = v2; if (verts.length < 2) return null;
    if (closed && verts.length < 3) closed = false;
    const n = verts.length, ns = closed ? n : n - 1, segs = [];
    let L = 0;
    for (let i = 0; i < ns; i++) {
      const A = verts[i], B = verts[(i + 1) % n], l = Math.hypot(B.E - A.E, B.N - A.N);
      segs.push({ A, B, l, s0: L, ux: (B.E - A.E) / (l || 1), uy: (B.N - A.N) / (l || 1) }); L += l;
    }
    if (L < 1e-6) return null;
    verts.forEach((v, i) => { v.s = i < ns ? segs[i].s0 : L; if (!v.name) { v.name = !closed && i === 0 ? 'đầu A' : !closed && i === n - 1 ? 'đầu B' : 'đỉnh ' + (i + 1); v.implicit = true; } });
    return { src, verts, closed, segs, L, title, st, del, named };
  }
  const psKey = () => slide ? slide.src.k + ':' + slide.src.id : '';
  function psWrap(P, s) { return P.closed ? ((s % P.L) + P.L) % P.L : s; }
  function pathPos(P, s) {
    s = psWrap(P, s);
    let g = P.segs[0];
    if (s >= 0) for (const q of P.segs) { g = q; if (s <= q.s0 + q.l + 1e-9) break; }
    const t = s - g.s0;
    const Z = g.A.Z != null && g.B.Z != null && g.l > 0 ? g.A.Z + (g.B.Z - g.A.Z) * t / g.l : null;
    return { E: g.A.E + g.ux * t, N: g.A.N + g.uy * t, Z, g };
  }
  // chiều dài tính từ đầu đường tới điểm gần (E, N) nhất; ext = được ra ngoài hai đầu (đường hở)
  function pathProject(P, E, N, ext) {
    let best = null;
    P.segs.forEach((g, i) => {
      let t = (E - g.A.E) * g.ux + (N - g.A.N) * g.uy;
      const lo = ext && !P.closed && i === 0 ? -Infinity : 0, hi = ext && !P.closed && i === P.segs.length - 1 ? Infinity : g.l;
      t = Math.max(lo, Math.min(hi, t));
      const d = Math.hypot(g.A.E + g.ux * t - E, g.A.N + g.uy * t - N);
      if (!best || d < best.d - 1e-12) best = { s: g.s0 + t, d };
    });
    return best;
  }
  // mốc trên đường: các đỉnh và các điểm có sẵn nằm trên đường
  function pathRefs(P) {
    const out = P.verts.map(v => ({ s: v.s, name: v.name, implicit: !!v.implicit }));
    if (P.closed) out.pop && out.length && out[out.length - 1].s >= P.L - 1e-9 && out.pop();
    const tol = 0.002;
    for (const p of cur.points) {
      if (p.h) continue;
      const pr = pathProject(P, p.E, p.N, false); if (!pr || pr.d > tol) continue;
      const s = P.closed ? psWrap(P, pr.s) : pr.s;
      const same = out.find(r => Math.abs(r.s - s) < 1e-6 || (P.closed && Math.abs(Math.abs(r.s - s) - P.L) < 1e-6));
      if (same) { if (same.implicit) { same.name = p.name; same.implicit = false; } continue; }
      out.push({ s, name: p.name });
    }
    return out.sort((a, b) => a.s - b.s);
  }
  function psLocked(P, end) { return !!(P.st && P.st.lk && P.st.lk[end]); }
  function psNeighbors(P) {
    const s = slide.s, refs = pathRefs(P), eps = 1e-9;
    let f = null, b = null;
    for (const r of refs) {
      if (P.closed) {
        const df = ((r.s - s) % P.L + P.L) % P.L, db = ((s - r.s) % P.L + P.L) % P.L;
        if (df > eps && (!f || df < f.len)) f = { len: df, s: s + df, name: r.name };
        if (db > eps && (!b || db < b.len)) b = { len: db, s: s - db, name: r.name };
      } else {
        if (r.s > s + eps && (!f || r.s - s < f.len)) f = { len: r.s - s, s: r.s, name: r.name };
        if (r.s < s - eps && (!b || s - r.s < b.len)) b = { len: s - r.s, s: r.s, name: r.name };
      }
    }
    const res = { f, b, refs, dim: { f, b }, inside: !P.closed && s >= -1e-9 && s <= P.L + 1e-9 };
    // mũi tên xanh: đo tới đầu đường bên đó, bỏ qua các mốc ở giữa
    if (res.inside && P.st && P.st.rf) {
      const n0 = P.verts[0].name, n1 = P.verts[P.verts.length - 1].name;
      if (P.st.rf.f && P.L - s > eps) res.dim.f = { len: P.L - s, s: P.L, name: n1, end: true };
      if (P.st.rf.b && s > eps) res.dim.b = { len: s, s: 0, name: n0, end: true };
    }
    return res;
  }
  // dời điểm trượt, không vượt đầu đường đang khóa
  function psMoveTo(P, sNew) {
    if (P.closed) { slide.s = psWrap(P, sNew); return; }
    const s0 = slide.s;
    if (sNew > P.L + 1e-9 && psLocked(P, 'b') && s0 <= P.L + 1e-9) { slide.s = P.L; toast('Đầu ' + P.verts[P.verts.length - 1].name + ' đang khóa', 900); return; }
    if (sNew < -1e-9 && psLocked(P, 'a') && s0 >= -1e-9) { slide.s = 0; toast('Đầu ' + P.verts[0].name + ' đang khóa', 900); return; }
    slide.s = sNew;
  }
  function startPathSlide(src, x, y) {
    select(-1); stopCSlide(); tapCircle = null; updateTapBar(); objSelClear();
    slide = { src, s: 0 };
    const P = pathOf(src); if (!P) { slide = null; return; }
    if (x != null) { const w = s2w(x, y), pr = pathProject(P, w[0], w[1], false); slide.s = Math.round(pr.s * 1000) / 1000; }
    else slide.s = P.L / 2;
    pdivBase = null; divPick = null;
    updateModeBar(); requestDraw();
  }
  function startSlide(ln, seg, x, y) { startPathSlide({ k: 'line', id: ln.id }, x, y); }
  function slideSet(sv) { if (!slide) return; slide.s = sv; updateModeBar(); requestDraw(); }
  function stopSlide() { if (!slide) return; slide = null; pdivBase = null; dimRects = []; updateModeBar(); requestDraw(); }
  function stakeWorld() { const P = slide && pathOf(slide.src); if (!P) return null; const q = pathPos(P, slide.s); return { E: q.E, N: q.N, Z: q.Z }; }
  function nearStake(x, y) {
    const w = cslide ? cstakeWorld() : stakeWorld(); if (!w) return false;
    const q = w2s(w.E, w.N); return Math.hypot(q[0] - x, q[1] - y) < 34;
  }
  // đoạn dùng để chia: đoạn gốc nếu điểm trượt còn nằm trong, không thì giữa hai mốc hai bên
  function psRel(P, b) { const x = P.closed ? ((slide.s - b.s0) % P.L + P.L) % P.L : slide.s - b.s0; return x >= -1e-9 && x <= b.len + 1e-9 ? Math.max(0, Math.min(b.len, x)) : null; }
  function psDiv(P, nb) {
    if (pdivBase && (pdivBase.key !== psKey() || psRel(P, pdivBase) == null)) pdivBase = null;
    nb = nb || psNeighbors(P);
    const b = pdivBase || (nb.dim.b && nb.dim.f ? { key: psKey(), s0: nb.dim.b.s, len: nb.dim.f.s - nb.dim.b.s, nL: nb.dim.b.name, nR: nb.dim.f.name } : null);
    if (!b || b.len <= 1e-9) return null;
    const x = psRel(P, b); if (x == null) return null;
    return { b, L: b.len, f: x / b.len };
  }
  function psDivTap(n) {
    const P = pathOf(slide.src); if (!P) return;
    if (divPick && divPick.n !== n) pdivBase = null;
    const A = psDiv(P);
    if (!A) { toast('Cần có mốc ở cả hai bên điểm trượt mới chia được', 2000); return; }
    pdivBase = A.b;
    const f = divNext(n, A.f, A.L);
    slide.s = psWrap(P, A.b.s0 + f * A.L);
    updateModeBar(); requestDraw();
    toast(divPick.k + '/' + n + ' đoạn ' + A.b.nL + '–' + A.b.nR + ': cách ' + A.b.nL + ' ' + fmt(f * A.L) + ' m', 1600);
  }
  function dragStake(x, y) {
    if (cslide) { dragCStake(x, y); return; }
    const P = pathOf(slide.src); if (!P) return;
    const w = s2w(x, y), pr = pathProject(P, w[0], w[1], true);
    divPick = null;
    psMoveTo(P, Math.round(pr.s * 1000) / 1000);
    const A = psDiv(P); if (A) { const d = divSnap(A.f, A.L, 12); if (d) slide.s = psWrap(P, A.b.s0 + d.k / d.n * A.L); }
    updateModeBar(); requestDraw();
  }
  function psToggleLock(P, end) {
    P.st.lk = P.st.lk || {}; if (P.st.lk[end]) delete P.st.lk[end]; else P.st.lk[end] = 1;
    if (P.st.lk[end]) { if (end === 'a' && slide.s < 0) { slide.s = 0; toast('Đã đưa điểm trượt về đầu ' + P.verts[0].name, 1200); } if (end === 'b' && slide.s > P.L) { slide.s = P.L; toast('Đã đưa điểm trượt về đầu ' + P.verts[P.verts.length - 1].name, 1200); } }
    saveProject(); updateModeBar(); requestDraw();
  }
  function psToggleRef(P, side) {
    pdivBase = null; divPick = null;
    if (P.closed) { toast('Đường khép kín không có đầu để đo tới', 1600); return; }
    if (!psNeighbors(P).inside) { toast('Điểm trượt đang ở ngoài đường', 1500); return; }
    P.st.rf = P.st.rf || {}; P.st.rf[side] = !P.st.rf[side];
    saveProject(); updateModeBar(); requestDraw();
  }
  function psApply(side, v) {
    const P = pathOf(slide.src); if (!P) return;
    const g = psNeighbors(P).dim[side]; if (!g) return;
    psMoveTo(P, side === 'f' ? g.s - v : g.s + v);
    updateModeBar(); requestDraw();
  }
  async function editDim(side) {
    const P = pathOf(slide.src); if (!P) return;
    const nb = psNeighbors(P), g = nb.dim[side]; if (!g) return;
    const r = await promptDlg('Khoảng cách tới ' + g.name + ' (m)', fmt(g.len), false, 'Gõ số mét từ điểm trượt tới ' + g.name + ', hoặc phân số như 1/2, 1/3, 2/5: điểm trượt đặt ở phần đó của đoạn giữa hai mốc, tính từ ' + g.name + '.', 'Đặt');
    if (r == null) return;
    const fr = parseFrac(r);
    if (fr != null) {
      if (!nb.dim.f || !nb.dim.b) { toast('Cần có mốc ở cả hai bên điểm trượt mới gõ phân số được', 2000); return; }
      if (isNaN(fr) || fr < 0) { toast('Phân số không hợp lệ'); return; }
      psApply(side, fr * (nb.dim.f.len + nb.dim.b.len)); return;
    }
    const v = PD.parseNum(r);
    if (isNaN(v) || v < 0) { toast('Khoảng cách phải là số không âm'); return; }
    psApply(side, v);
  }
  function applyDim(key, v) { psApply(key === 'AS' || key === 'SA' ? 'b' : 'f', v); }   // giữ cho các bài thử cũ
  function slideTap(x, y) {
    const P = pathOf(slide.src); if (!P) { stopSlide(); return false; }
    for (const r of dimRects) {
      if (x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1) {
        if (r.lockEnd) psToggleLock(P, r.lockEnd);
        else if (r.arrow) psToggleRef(P, r.side);
        else if (r.eye) { psHide[r.side] = !psHide[r.side]; requestDraw(); }
        else editDim(r.side);
        return true;
      }
    }
    // chạm gần đường (cả phần kéo dài ở đầu đang mở): dời điểm trượt tới đó
    const w = s2w(x, y), pr = pathProject(P, w[0], w[1], true);
    if (pr && pr.d * V.s < 22) { divPick = null; psMoveTo(P, Math.round(pr.s * 1000) / 1000); updateModeBar(); requestDraw(); return true; }
    const hit = hitAny(x, y, slidePickOn || slide.src.k === 'dxf');
    if (hit && nearestPointIdx(x, y) < 0) { startFromHit(hit, x, y); return true; }
    return false;
  }
  // đường dim đi theo đường (gấp khúc theo các đỉnh), lệch sang một bên
  function psDrawDim(P, sA, sB, sign, off, dimCol) {
    const lo = Math.min(sA, sB), hi = Math.max(sA, sB), pts = [lo, hi];
    for (const v of P.verts) for (const k of P.closed ? [-1, 0, 1] : [0]) { const vs = v.s + k * P.L; if (vs > lo + 1e-9 && vs < hi - 1e-9) pts.push(vs); }
    pts.sort((a, b) => a - b);
    const scr = s => { const q = pathPos(P, s); return w2s(q.E, q.N); };
    ctx.strokeStyle = dimCol; ctx.beginPath();
    let first = null, last = null;
    for (let i = 1; i < pts.length; i++) {
      const a = scr(pts[i - 1]), b = scr(pts[i]);
      const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy); if (l < 0.5) continue;
      const nx = -dy / l * sign, ny = dx / l * sign;
      ctx.moveTo(a[0] + nx * off, a[1] + ny * off); ctx.lineTo(b[0] + nx * off, b[1] + ny * off);
      if (!first) first = { p: a, nx, ny }; last = { p: b, nx, ny };
    }
    for (const e of [first, last]) if (e) { ctx.moveTo(e.p[0] + e.nx * 4, e.p[1] + e.ny * 4); ctx.lineTo(e.p[0] + e.nx * (off + 6), e.p[1] + e.ny * (off + 6)); }
    ctx.stroke();
  }
  function drawSlide(light) {
    const P = pathOf(slide.src); if (!P) { slide = null; return; }
    const nb = psNeighbors(P), S = pathPos(P, slide.s), S0 = w2s(S.E, S.N);
    const dimCol = light ? '#c2410c' : '#ffb020', halo = light ? '#fff' : '#0f1216', lineCol = light ? '#0077b6' : '#4cc9f0';
    // hướng trên màn hình của đoạn đang có điểm trượt, và phía đặt dim (lên trên màn hình)
    const ga = w2s(S.g.A.E, S.g.A.N), gb = w2s(S.g.B.E, S.g.B.N);
    let ux = gb[0] - ga[0], uy = gb[1] - ga[1]; const ul = Math.hypot(ux, uy) || 1; ux /= ul; uy /= ul;
    dimRects = [];
    ctx.save();
    // phần kéo dài nét đứt ở hai đầu (đường hở): đầu đang mở thì trượt ra ngoài được
    if (!P.closed) {
      for (const [end, g, fwd] of [['a', P.segs[0], false], ['b', P.segs[P.segs.length - 1], true]]) {
        const O = fwd ? w2s(g.B.E, g.B.N) : w2s(g.A.E, g.A.N), O2 = fwd ? w2s(g.A.E, g.A.N) : w2s(g.B.E, g.B.N);
        let dx = O[0] - O2[0], dy = O[1] - O2[1]; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
        const seg = clipLine(O, [dx, dy]); if (!seg || seg[1] <= 0) continue;
        ctx.setLineDash([10, 7]); ctx.lineWidth = 1.6; ctx.strokeStyle = lineCol; ctx.globalAlpha = psLocked(P, end) ? 0.3 : 0.85;
        ctx.beginPath(); ctx.moveTo(O[0] + dx * Math.max(0, seg[0]), O[1] + dy * Math.max(0, seg[0])); ctx.lineTo(O[0] + dx * seg[1], O[1] + dy * seg[1]); ctx.stroke();
      }
      ctx.setLineDash([]); ctx.globalAlpha = 1;
    }
    // đường đang trượt sáng lên
    ctx.lineWidth = 4; ctx.strokeStyle = lineCol; ctx.lineJoin = 'round'; ctx.beginPath();
    P.verts.forEach((v, i) => { const q = w2s(v.E, v.N); if (i) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); });
    if (P.closed) ctx.closePath(); ctx.stroke();
    // khúc đang chọn (giữa hai mốc hai bên) sáng màu cam
    if (nb.f && nb.b) {
      ctx.save(); ctx.strokeStyle = light ? 'rgba(255,106,0,.45)' : 'rgba(255,176,32,.45)'; ctx.lineWidth = 11; ctx.lineCap = 'round'; ctx.beginPath();
      const n = 24; for (let i = 0; i <= n; i++) { const q = pathPos(P, nb.b.s + (nb.f.s - nb.b.s) * i / n), p = w2s(q.E, q.N); if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); }
      ctx.stroke(); ctx.restore();
    }
    // số khoảng cách hai bên: tới mốc liền kề, hoặc (mũi tên xanh) tới đầu đường
    const dimSign = (() => { const a = pathPos(P, slide.s - 0.001), b = pathPos(P, slide.s + 0.001), qa = w2s(a.E, a.N), qb = w2s(b.E, b.N); const dx = qb[0] - qa[0], dy = qb[1] - qa[1], l = Math.hypot(dx, dy) || 1; const n2y = dx / l; return n2y > 0 ? -1 : 1; })();
    for (const side of ['b', 'f']) {
      const g = nb.dim[side]; if (!g) continue;
      const hidden = psHide[side], off = 26;
      ctx.lineWidth = hidden ? 1 : 1.6; ctx.globalAlpha = hidden ? 0.45 : 1;
      psDrawDim(P, slide.s, g.s, dimSign, off, dimCol);
      ctx.globalAlpha = 1;
      const mid = pathPos(P, (slide.s + g.s) / 2), M = w2s(mid.E, mid.N);
      const ma = w2s(mid.g.A.E, mid.g.A.N), mb = w2s(mid.g.B.E, mid.g.B.N);
      let tx = mb[0] - ma[0], ty = mb[1] - ma[1]; const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
      const mnx = -ty * dimSign, mny = tx * dimSign;
      const mx = M[0] + mnx * off, my = M[1] + mny * off;
      const ang = Math.atan2(ty, tx);
      let ta = ang; if (Math.cos(ta) < 0) ta += Math.PI;
      const upx = Math.sin(ta), upy = -Math.cos(ta), outward = upx * mnx + upy * mny > 0;
      if (!hidden) {
        const w = textAlong(fmt(g.len), mx, my, ang, outward ? -3 : 17, '800 14px Roboto, sans-serif', light ? '#000' : '#fff', halo, light ? 'rgba(255,149,0,.35)' : 'rgba(255,176,32,.35)');
        const cx = mx + mnx * 10, cy = my + mny * 10, RR = Math.max(w / 2 + 12, 30);
        dimRects.push({ x0: cx - RR, x1: cx + RR, y0: cy - 20, y1: cy + 20, side });
      }
      const ex = mx + mnx * 44, ey = my + mny * 44;
      drawEye(ex, ey, hidden, dimCol);
      dimRects.unshift({ x0: ex - 16, x1: ex + 16, y0: ey - 16, y1: ey + 16, side, eye: true });
      if (!P.closed) {
        const T = pathPos(P, g.s), Ts = w2s(T.E, T.N);
        let dx = Ts[0] - S0[0], dy = Ts[1] - S0[1]; const dn = Math.hypot(dx, dy) || 1; dx /= dn; dy /= dn;
        const ax = ex + dx * 32, ay = ey + dy * 32;
        drawArrowBtn(ax, ay, dx, dy, !!g.end, nb.inside);
        dimRects.unshift({ x0: ax - 16, x1: ax + 16, y0: ay - 16, y1: ay + 16, side, arrow: true });
      }
    }
    // ổ khóa ở hai đầu đường hở: đỏ = dừng ở đầu, xanh = trượt ra ngoài được
    if (!P.closed) {
      for (const [end, v, g, fwd] of [['a', P.verts[0], P.segs[0], false], ['b', P.verts[P.verts.length - 1], P.segs[P.segs.length - 1], true]]) {
        const O = w2s(v.E, v.N), O2 = fwd ? w2s(g.A.E, g.A.N) : w2s(g.B.E, g.B.N);
        let dx = O[0] - O2[0], dy = O[1] - O2[1]; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
        const lk = psLocked(P, end);
        ctx.save(); ctx.strokeStyle = lk ? '#d00000' : '#16a34a'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(O[0] - dy * 8, O[1] + dx * 8); ctx.lineTo(O[0] + dy * 8, O[1] - dx * 8); ctx.stroke(); ctx.restore();
        // ổ khóa nằm ngay trên phần kéo dài nét đứt, sát đầu đường (chỗ nó chặn)
        const lx = O[0] + dx * 30, ly = O[1] + dy * 30;
        drawLock(lx, ly, lk);
        dimRects.unshift({ x0: lx - 17, x1: lx + 17, y0: ly - 17, y1: ly + 17, lockEnd: end });
      }
    }
    // điểm trượt và nhãn N, E cạnh nó (phía không có dim)
    { const A = psDiv(P, nb), d = A && divAt(A.f, A.L); if (d) halfMark(S0[0] + uy * dimSign * 30, S0[1] - ux * dimSign * 30, light, fracTxt(d)); }
    ctx.fillStyle = light ? '#ff6a00' : '#ff8c1a'; ctx.strokeStyle = light ? '#000' : '#fff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(S0[0], S0[1] - 11); ctx.lineTo(S0[0] + 11, S0[1]); ctx.lineTo(S0[0], S0[1] + 11); ctx.lineTo(S0[0] - 11, S0[1]); ctx.closePath(); ctx.fill(); ctx.stroke();
    const dd = disp({ N: S.N, E: S.E, Z: S.Z });
    const l1 = 'N ' + fmt(dd.N), l2 = 'E ' + fmt(dd.E);
    ctx.font = '700 12.5px "Roboto Mono", monospace';
    const bw = Math.max(ctx.measureText(l1).width, ctx.measureText(l2).width) + 12, bh = 34;
    // ô N, E nằm phía có dim, cao hơn hàng con mắt để không đè nhãn tên điểm
    const px = -uy * dimSign, py = ux * dimSign;
    const lx = S0[0] + px * 106, ly = S0[1] + py * 106;
    const bx = lx - bw / 2, by = ly - bh / 2;
    ctx.fillStyle = light ? 'rgba(255,255,255,.95)' : 'rgba(15,18,22,.92)'; ctx.strokeStyle = dimCol; ctx.lineWidth = 1.5;
    roundRect(ctx, bx, by, bw, bh, 7); ctx.fill(); ctx.stroke();
    ctx.fillStyle = light ? '#000' : '#fff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(l1, bx + 6, by + 10); ctx.fillText(l2, bx + 6, by + 25);
    ctx.restore();
  }
  function saveStake() {
    const w = stakeWorld(); if (!w) return;
    ensureFile();
    const pre = 'C';
    const name = pre + nextName(pre);
    cur.points.push({ name, N: w.N, E: w.E, Z: w.Z, d: 0, t: 0, m: 1 });
    afterPointsChanged();
    const d = disp({ N: w.N, E: w.E, Z: w.Z });
    toast('Đã lưu ' + name + '\nN ' + fmt(d.N) + ' · E ' + fmt(d.E), 1800);
    try { if (hasBridge && Android.vibrate) Android.vibrate(25); } catch (e) { }
    updateModeBar(); requestDraw();
  }
  function deleteSlideLine() { const src = slide && slide.src; if (!src) return; stopSlide(); deleteObj(src); }
  function renderSlideBar(bar) {
    const P = pathOf(slide.src); if (!P) { stopSlide(); return; }
    bar.style.display = 'flex'; $('bottom').style.display = 'none';
    const nb = psNeighbors(P), w = pathPos(P, slide.s), d = disp({ N: w.N, E: w.E, Z: w.Z }), s = slide.s;
    const n0 = P.verts[0].name, n1 = P.verts[P.verts.length - 1].name;
    const where = !P.closed && s < -1e-9 ? 'Ngoài đường, phía ' + n0 + ', cách ' + n0 + ' ' + fmt(-s) + ' m'
      : !P.closed && s > P.L + 1e-9 ? 'Ngoài đường, phía ' + n1 + ', cách ' + n1 + ' ' + fmt(s - P.L) + ' m'
      : [nb.dim.b && 'tới ' + nb.dim.b.name + ' ' + fmt(nb.dim.b.len) + ' m', nb.dim.f && 'tới ' + nb.dim.f.name + ' ' + fmt(nb.dim.f.len) + ' m'].filter(Boolean).join(' · ').replace(/^t/, 'T');
    const A = psDiv(P, nb);
    bar.innerHTML = '<div class="mbT"><div class="mbH"><b>Điểm trượt trên ' + esc(P.title) + ' (dài ' + fmt(P.L) + ' m)</b>' + hintBtn() + '</div>' +
      '<div class="mbC"><span>N <b>' + fmt(d.N) + '</b></span><span>E <b>' + fmt(d.E) + '</b></span>' + (d.Z != null ? '<span>Z <b>' + fmt(d.Z) + '</b></span>' : '') + '</div>' +
      '<span class="hint">' + esc(where) + '. Kéo hình thoi cam để trượt, chạm số có nền cam để gõ khoảng cách, chạm con mắt để ẩn hoặc hiện từng bên' + (P.closed ? '' : ', chạm mũi tên để đo tới đầu đường (xanh) hay mốc liền kề, chạm ổ khóa ở đầu đường để khóa (đỏ: dừng ở đầu) hoặc mở (xanh: trượt ra phần kéo dài nét đứt)') + '.</span></div>' +
      (A ? divRowHtml(A.f, A.L, (A.b.nL.indexOf('đầu') === 0 && A.b.nR.indexOf('đầu') === 0 ? 'Chia đoạn từ ' + A.b.nL + ' tới ' + A.b.nR : 'Chia đoạn ' + A.b.nL + '–' + A.b.nR + ', từ ' + A.b.nL) + ':') : '') +
      '<div class="mbB">' + (P.del ? '<button class="btn danger" id="mbDel">Xóa đường</button>' : '') + '<button class="btn" id="mbClose">Đóng</button><button class="btn pri" id="mbSave">Lưu điểm</button></div>';
    if ($('mbDel')) $('mbDel').onclick = deleteSlideLine;
    bar.querySelectorAll('.divB').forEach(b => b.onclick = () => psDivTap(+b.dataset.n));
    $('mbClose').onclick = stopSlide;
    $('mbSave').onclick = saveStake;
  }

  // ---------- Chạm chọn nét ở màn hình chính: 🗑 Xóa, Trượt điểm, Đo dài ----------
  let osel = null;          // { src, E, N } nơi chạm
  let slidePickOn = false;  // nút Trượt điểm trong Vẽ: chạm vào nét bất kỳ, kể cả nét nền
  const VCIR = {};          // đường tròn, cung vẽ trong app hoặc trên nền: trượt như Đường tròn
  function segDistW(A, B, E, N) {
    const dx = B.E - A.E, dy = B.N - A.N, L2 = dx * dx + dy * dy;
    let t = L2 ? ((E - A.E) * dx + (N - A.N) * dy) / L2 : 0; t = Math.max(0, Math.min(1, t));
    return Math.hypot(A.E + t * dx - E, A.N + t * dy - N);
  }
  function hitAny(x, y, withDxf) {
    if (!cur) return null;
    const w = s2w(x, y), E = w[0], N = w[1];
    let best = null, bd = 16;
    const take = (src, dpx) => { if (dpx < bd) { bd = dpx; best = src; } };
    for (const ln of cur.lines || []) for (const [A, B] of lineSegs(ln)) take({ k: 'line', id: ln.id }, segDistW(A, B, E, N) * V.s);
    for (const c of cur.circles || []) {
      if (c.R * V.s < 15) continue;
      if (angleCut(c, angAt(c, x, y))) continue;
      take({ k: 'circle', id: c.id }, Math.abs(Math.hypot(E - c.E, N - c.N) - c.R) * V.s);
    }
    if (window.CAD && CAD.hitEnts) { const h = CAD.hitEnts(x, y, bd); if (h && h.e.t !== 'T' && h.e.t !== 'O') take({ k: 'cad', id: h.e.id }, h.d); }
    if (withDxf && dxf && dxfAlpha() > 0) {
      const tw = bd / V.s;
      dxf.polys.forEach((p, i) => {
        if (p.dm || !p.b || E < p.b[0] - tw || E > p.b[2] + tw || N < p.b[1] - tw || N > p.b[3] + tw) return;
        let dmin = Infinity;
        for (let j = 0; j + 3 < p.p.length; j += 2) { const d = segDistW({ E: p.p[j], N: p.p[j + 1] }, { E: p.p[j + 2], N: p.p[j + 3] }, E, N); if (d < dmin) dmin = d; }
        take({ k: 'dxf', id: i }, dmin * V.s);
      });
    }
    return best;
  }
  // đối tượng tròn (vẽ trong app, trên nền) -> đường tròn ảo để dùng chung phần trượt trên đường tròn
  function vcircleOf(src) {
    let E, N, R, arc = null, name;
    if (src.k === 'cad') {
      const e = window.CAD && CAD.entById(src.id); if (!e || (e.t !== 'C' && e.t !== 'A')) return null;
      E = e.c[0]; N = e.c[1]; R = e.r; name = e.t === 'C' ? 'đường tròn vẽ' : 'cung vẽ';
      if (e.t === 'A') arc = [e.a0, e.a1];
    } else if (src.k === 'dxf') {
      const p = dxf && dxf.polys[src.id]; if (!p || p.dm || !p.cc || !(p.r > 0) || (p.k !== 'c' && p.k !== 'a')) return null;
      E = p.cc[0]; N = p.cc[1]; R = p.r; name = p.k === 'c' ? 'đường tròn nền' : 'cung nền';
      if (p.k === 'a') { const n = p.p.length; arc = [Math.atan2(p.p[1] - N, p.p[0] - E), Math.atan2(p.p[n - 1] - N, p.p[n - 2] - E)]; }
    } else return null;
    const id = 'v:' + src.k + ':' + src.id;
    let cut = [];
    if (arc) {   // cung theo góc toán học, ngược chiều kim đồng hồ -> phần còn lại theo góc phương vị
      const span = mod2pi(arc[1] - arc[0]) || TAU, az0 = mod2pi(Math.PI / 2 - arc[1]);
      if (span < TAU - 1e-9) cut = [[mod2pi(az0 + span), TAU - span]];
    }
    const old = VCIR[id];
    const c = { id, E, N, R, name, cut, virtual: true, src, lk: old && old.lk, ref: old && old.ref };
    VCIR[id] = c; return c;
  }
  function startFromHit(src, x, y) {
    if (src.k === 'circle') { const c = circleById(src.id); if (c) startCSlide(c, x, y); return; }
    const vc = vcircleOf(src);
    if (vc) { startCSlide(vc, x, y); return; }
    startPathSlide(src, x, y);
  }
  function startSlidePick() {
    if (!cur) return;
    select(-1); stopSlide(); stopCSlide(); objSelClear();
    slidePickOn = true; updateModeBar(); requestDraw();
  }
  function objName(src) {
    if (src.k === 'line') { const P = pathOf(src); return P ? P.title : 'đường nối'; }
    if (src.k === 'circle') { const c = circleById(src.id); return c ? c.name : 'đường tròn'; }
    if (src.k === 'cad') { const e = CAD.entById(src.id); return e ? ({ L: 'đoạn vẽ', P: 'đa tuyến vẽ', C: 'đường tròn vẽ', A: 'cung vẽ', D: 'kích thước vẽ', T: 'chữ vẽ', O: 'điểm vẽ' })[e.t] || 'nét vẽ' : 'nét vẽ'; }
    return 'nét nền';
  }
  function objSelect(src, x, y) {
    const w = s2w(x, y); osel = { src, E: w[0], N: w[1] };
    renderObjBar(); requestDraw();
  }
  function drawObjSel(light) {
    const src = osel.src; let pts = null, closed = false;
    if (src.k === 'line' || src.k === 'dxf') { const P = pathOf(src); if (P) { pts = P.verts.map(v => [v.E, v.N]); closed = P.closed; } }
    else if (src.k === 'circle') { const c = circleById(src.id); if (c) { const vis = circleVisible(c); pts = []; const ivs = vis === null ? [[0, TAU]] : vis; for (const [a0, a1] of ivs) { for (let k = 0; k <= 48; k++) { const a = a0 + (a1 - a0) * k / 48; pts.push([c.E + c.R * Math.sin(a), c.N + c.R * Math.cos(a)]); } pts.push(null); } } }
    else if (src.k === 'cad') { const e = CAD.entById(src.id); if (e) pts = CAD.entPts(e); }
    if (!pts || !pts.length) { objSelClear(); return; }
    ctx.save(); ctx.strokeStyle = light ? 'rgba(255,106,0,.55)' : 'rgba(255,176,32,.6)'; ctx.lineWidth = 9; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath(); let pen = false;
    for (const q of pts) { if (!q) { pen = false; continue; } const p = w2s(q[0], q[1]); if (pen) ctx.lineTo(p[0], p[1]); else { ctx.moveTo(p[0], p[1]); pen = true; } }
    if (closed) ctx.closePath(); ctx.stroke(); ctx.restore();
    placeObjBar();
  }
  function objSelClear() { if (!osel) return; osel = null; $('objBar').classList.remove('on'); requestDraw(); }
  function renderObjBar() {
    const b = $('objBar');
    if (!osel) { b.classList.remove('on'); return; }
    const cadC = osel.src.k === 'cad' && (CAD.entById(osel.src.id) || {}).t === 'C', toolC = osel.src.k === 'circle';
    b.innerHTML = '<span class="obN">' + esc(objName(osel.src)) + '</span><button data-ob="del" class="obDel" title="Xóa">🗑</button><button data-ob="slide">Trượt điểm</button>' +
      (cadC || toolC ? '<button data-ob="pts">Lấy điểm</button>' : '') + '<button data-ob="len">Đo dài</button>';
    b.classList.add('on'); placeObjBar();
  }
  function placeObjBar() {
    if (!osel) return;
    const b = $('objBar'), q = w2s(osel.E, osel.N);
    const bw = b.offsetWidth || 220, bh = b.offsetHeight || 40;
    let x = q[0] - bw / 2, y = q[1] - bh - 26;
    if (y < 120) y = q[1] + 26;
    x = Math.max(6, Math.min(W - bw - 6, x)); y = Math.max(6, Math.min(H - bh - 80, y));
    b.style.left = x + 'px'; b.style.top = y + 'px';
  }
  $('objBar').addEventListener('click', e => {
    const t = e.target.closest('[data-ob]'); if (!t || !osel) return;
    const src = osel.src, q = w2s(osel.E, osel.N);
    if (t.dataset.ob === 'del') { objSelClear(); deleteObj(src); }
    else if (t.dataset.ob === 'slide') { objSelClear(); startFromHit(src, q[0], q[1]); }
    else if (t.dataset.ob === 'len') measureObj(src);
    else if (t.dataset.ob === 'pts') { objSelClear(); if (src.k === 'circle') openCirclePts(src.id); else cadCircleToTool(src.id); }
  });
  function measureObj(src) {
    let t = '';
    if (src.k === 'line' || (src.k === 'cad' && /^[LP]$/.test((CAD.entById(src.id) || {}).t || ''))) {
      const P = pathOf(src); if (!P) return;
      t = (P.closed ? 'Chu vi ' : 'Dài ') + fmt(P.L) + ' m';
      if (P.segs.length > 1) t += ' (' + P.segs.length + ' đoạn)';
      if (P.closed) { let a2 = 0; const v = P.verts; for (let i = 0; i < v.length; i++) { const A = v[i], B = v[(i + 1) % v.length]; a2 += A.E * B.N - B.E * A.N; } t += '\nDiện tích ' + fmt(Math.abs(a2) / 2) + ' m²'; }
    } else if (src.k === 'circle') {
      const c = circleById(src.id); if (!c) return;
      t = 'R = ' + fmt(c.R) + ' m\nChu vi ' + fmt(TAU * c.R) + ' m';
    } else if (src.k === 'cad') {
      const e = CAD.entById(src.id); if (!e) return; const o = CAD.entInfo(e);
      t = (o.r != null ? 'R = ' + fmt(o.r) + ' m\n' : '') + (e.t === 'C' || (e.t === 'P' && e.cl) ? 'Chu vi ' : 'Dài ') + fmt(o.len) + ' m' + (o.area != null ? '\nDiện tích ' + fmt(o.area) + ' m²' : '');
    }
    if (t) toast(objName(src).replace(/^./, m => m.toUpperCase()) + '\n' + t, 3500);
  }
  function deleteObj(src) {
    if (src.k === 'line') {
      const ln = (cur.lines || []).find(l => l.id === src.id); if (!ln) return;
      const idx = cur.lines.indexOf(ln); cur.lines.splice(idx, 1);
      lastDel = { fileId: cur.fileId, index: idx, line: ln };
      saveProject(); requestDraw(); showUndo('Đã xóa đường nối'); return;
    }
    if (src.k === 'circle') {
      const c = circleById(src.id); if (!c) return;
      const idx = cur.circles.indexOf(c); cur.circles = cur.circles.filter(x => x !== c);
      if (tapCircle === c.id) { tapCircle = null; updateTapBar(); }
      lastDel = { fileId: cur.fileId, cirDel: c, index: idx };
      saveProject(); requestDraw(); showUndo('Đã xóa ' + c.name); return;
    }
    if (src.k === 'cad') {
      const nm = objName(src), r = CAD.removeEnt(src.id); if (!r) return;
      lastDel = { cadDel: r }; requestDraw(); showUndo('Đã xóa ' + nm); return;
    }
    toast('Nét nền DXF không xóa được', 1500);
  }
  function updateModeBar() {
    const bar = $('modeBar');
    if (cur && AL) { renderAlignBar(bar); return; }
    if (cur && cslide && !joinMode && !slide) { renderCSlideBar(bar); return; }
    if (cur && slidePickOn && !joinMode && !slide) {
      bar.style.display = 'flex'; $('bottom').style.display = 'none';
      bar.innerHTML = '<div class="mbT"><div class="mbH"><b>Trượt điểm</b></div><span class="hint" style="display:block">Chạm vào nét bất kỳ để trượt: đường nối, nét vẽ, đường tròn, cung, cả nét nền DXF, DWG (trừ kích thước).</span></div>' +
        '<div class="mbB"><button class="btn" id="mbCancel">Thôi</button></div>';
      $('mbCancel').onclick = () => { slidePickOn = false; updateModeBar(); };
      return;
    }
    if (!cur || (!joinMode && !slide)) { bar.style.display = 'none'; if (!tapCircle && !$('info').classList.contains('on') && !(window.CAD && CAD.active)) $('bottom').style.display = 'flex'; return; }
    bar.style.display = 'flex'; $('bottom').style.display = 'none';
    if (joinMode) {
      const n = joinPts.length;
      let tot = 0; for (let i = 1; i < n; i++) tot += Math.hypot(joinPts[i].E - joinPts[i - 1].E, joinPts[i].N - joinPts[i - 1].N);
      bar.innerHTML = '<div class="mbT"><b>Nối điểm</b><span>' + (n ? n + ' điểm: ' + esc(joinPts.map(p => p.name).join('–')) + (n > 1 ? ' · tổng ' + fmt(tot) + ' m' : '') : 'Chạm lần lượt các điểm cần nối') + (n >= 3 ? '<br>Chạm lại điểm đầu ' + esc(joinPts[0].name) + ' để khép kín' : '') + '</span></div>' +
        '<div class="mbB"><button class="btn" id="mbUndo"' + (n ? '' : ' disabled') + '>↶ Bỏ điểm cuối</button><button class="btn" id="mbCancel">Hủy</button><button class="btn pri" id="mbDone">Xong</button></div>';
      $('mbUndo').onclick = () => { joinPts.pop(); updateModeBar(); requestDraw(); };
      $('mbCancel').onclick = () => { joinMode = false; joinPts = []; updateModeBar(); requestDraw(); };
      $('mbDone').onclick = () => joinFinish(false);
    } else renderSlideBar(bar);
  }
  $('btnJoin').onclick = joinStart;

  // ---------- Gửi điểm vào máy toàn đạc (GTS-255 qua cáp USB-RS232, GM-55 qua Bluetooth hoặc file USB) ----------
  // Danh sách máy: thêm máy mới chỉ cần bổ sung vào đây
  const TS_DEV = {
    gts255: { name: 'GTS-255', ways: { cable: 'Cáp USB-RS232 (cắm OTG)' },
      steps: 'Trên máy: MENU → F3 MEMORY MGR. → F4 (P↓) tới trang 3/3 → F1 DATA TRANSFER → F1 GTS FORMAT → F2 LOAD DATA → F1 COORD. DATA → gõ tên file → F4 ENT → F3 YES. Rồi bấm Gửi trên điện thoại.' },
    gm55: { name: 'GM-55', ways: { bt: 'Bluetooth', usbfile: 'File chép vào USB' },
      steps: 'Trên máy: MENU → F3 MEMORY MGR. → F4 (P↓) hai lần → F1 DATA TRANSFER → chọn BLUETOOTH → F4 ENTER → F1 GTS FORMAT → F2 LOAD DATA → F1 COORD. DATA → gõ tên file → F4 ENT → F3 YES. Rồi bấm Gửi trên điện thoại.',
      stepsFile: 'Lưu file vào USB (cắm USB vào điện thoại bằng OTG, hoặc lưu vào máy rồi chép sang USB), file để ở thư mục gốc của USB. Cắm USB vào máy: MENU → F3 MEMORY MGR. → F4 (P↓) hai lần → F1 DATA TRANSFER → USB → GTS FORMAT → LOAD DATA → COORD. DATA → chọn file.' }
    ,pc: { name: 'Máy tính', ways: { pcbt: 'File CSV qua Bluetooth' },
      steps: 'Trên máy tính Windows: bật Bluetooth, mở fsquirt (gõ fsquirt vào ô tìm kiếm của Windows) → Receive files, để cửa sổ chờ. Rồi bấm Gửi qua Bluetooth trên điện thoại và chọn tên máy tính. Lần đầu cần ghép điện thoại với máy tính trong cài đặt Bluetooth.' }
  };
  const TS_ORDER = { NE: 'Tên,N,E,Z', EN: 'Tên,E,N,Z', NEC: 'Tên,N,E,Z,Mã' };
  function tsDefaults() {
    const d = { tsDev: 'gts255', gmVia: 'bt', tsOrder: 'NE', tsProto: 'one', tsBaud: 9600, tsPar: 'N', tsStop: 1, tsFnMax: 8 };
    for (const k in d) if (S[k] == null) S[k] = d[k];
  }
  tsDefaults();
  function tsWay() { const D = TS_DEV[S.tsDev] || TS_DEV.gts255; const w = S.tsDev === 'gm55' ? S.gmVia : S.tsDev === 'pc' ? 'pcbt' : 'cable'; return D.ways[w] ? w : Object.keys(D.ways)[0]; }
  const noMark = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
  // tên file: theo tên công trình + số thứ tự tăng mỗi lần gửi, không dấu, tối đa 8 ký tự (vd NHA11-01)
  function tsFileName(seq) {
    const max = Math.max(6, +S.tsFnMax || 8), num = String(seq).padStart(2, '0');
    let base = noMark(cur && cur.meta ? cur.meta.name : 'DIEM').toUpperCase().replace(/[^A-Z0-9]/g, '') || 'DIEM';
    base = base.slice(0, Math.max(1, max - num.length - 1));
    return base + '-' + num;
  }
  function tsPtName(n) { return noMark(n).replace(/[^A-Za-z0-9_\-\.]/g, '').slice(0, 14) || 'P'; }
  function tsLines(pts) {
    const f = v => (Math.round(v * 1000) / 1000).toFixed(3);
    return pts.map(p => {
      const d = disp(p), nm = tsPtName(p.name), z = d.Z == null || isNaN(d.Z) ? '' : f(d.Z);
      if (S.tsOrder === 'EN') return [nm, f(d.E), f(d.N), z].join(',');
      if (S.tsOrder === 'NEC') return [nm, f(d.N), f(d.E), z, ''].join(',');
      return [nm, f(d.N), f(d.E), z].join(',');
    });
  }
  const TSX = { pts: [], seq: 1, sending: false, usb: [], bt: null, fn: '' };
  function openSend(pts) {
    if (!cur) return;
    pts = (pts || []).filter(Boolean);
    if (!pts.length) { toast('Chưa chọn điểm nào để gửi', 1500); return; }
    TSX.steps = null; TSX.pts = pts; TSX.seq = (cur.meta.sendSeq || 0) + 1; TSX.fn = tsFileName(TSX.seq); TSX.msg = '';
    tsRefreshLinks();
    renderSend(); openSheet('tsend');
  }
  function tsRefreshLinks() {
    TSX.usb = []; TSX.bt = null;
    if (hasBridge && Android.usbList) { try { TSX.usb = JSON.parse(Android.usbList()); } catch (e) { } }
    if (hasBridge && Android.btList) { try { TSX.bt = JSON.parse(Android.btList()); } catch (e) { } }
  }
  function tsUsbDev() { return TSX.usb.find(d => d.serial) || null; }
  function tsSeg(k, opts) { return '<div class="seg" data-tk="' + k + '">' + opts.map(([v, t]) => '<button data-v="' + v + '" class="' + (String(S[k]) === String(v) ? 'on' : '') + '">' + esc(t) + '</button>').join('') + '</div>'; }
  function linkLine() {
    const w = tsWay();
    if (w === 'usbfile') return '';
    const pcw = w === 'pcbt', ak = pcw ? 'pcAddr' : 'btAddr';
    const warnPc = pcw ? '<div class="tsL warn">Trên máy tính mở fsquirt, bấm Receive files trước khi gửi.</div>' : '';
    if (w === 'cable') {
      if (!hasBridge) return '<div class="tsL warn">Chỉ gửi qua cáp được trong app trên điện thoại.</div>';
      const d = tsUsbDev();
      if (!d) return '<div class="tsL bad">✕ Chưa thấy cáp USB-RS232. Cắm cáp vào điện thoại bằng đầu OTG rồi bấm Kiểm tra lại.</div><button class="btn" id="tsRe">↻ Kiểm tra lại</button>';
      return '<div class="tsL ok">✓ Cáp ' + esc(d.chip) + (d.name ? ' · ' + esc(d.name) : '') + (d.perm ? '' : ' · app sẽ xin phép dùng cáp khi gửi') + '</div>';
    }
    if (!hasBridge) return warnPc + '<div class="tsL warn">Chỉ gửi qua Bluetooth được trong app trên điện thoại.</div>';
    const b = TSX.bt || {};
    if (b.has === false) return '<div class="tsL bad">✕ Điện thoại không có Bluetooth.</div>';
    if (!b.perm) return '<div class="tsL warn">App cần quyền dùng Bluetooth để thấy máy đã ghép.</div><button class="btn" id="tsBtPerm">Cho phép Bluetooth</button>';
    if (!b.on) return '<div class="tsL bad">✕ Bluetooth đang tắt.</div><button class="btn" id="tsBtSet">Mở cài đặt Bluetooth</button>';
    const ds = b.devices || [];
    if (!ds.length) return warnPc + '<div class="tsL warn">' + (pcw ? 'Chưa ghép máy tính nào. Vào cài đặt Bluetooth của điện thoại để ghép với máy tính, rồi quay lại.' : 'Chưa ghép máy nào. Bật Bluetooth trên GM-55, vào cài đặt Bluetooth của điện thoại để ghép (mã 1111), rồi quay lại.') + '</div><button class="btn" id="tsBtSet">Mở cài đặt Bluetooth</button>';
    return warnPc + '<label class="f">' + (pcw ? 'Máy tính đã ghép' : 'Máy Bluetooth đã ghép') + '<select id="tsBtDev">' + ds.map(d => '<option value="' + esc(d.addr) + '"' + (d.addr === S[ak] ? ' selected' : '') + '>' + esc(d.name || d.addr) + '</option>').join('') + '</select></label>' +
      '<button class="btn" id="tsBtSet" style="min-height:38px">Ghép máy khác</button>';
  }
  function renderSend() {
    const D = TS_DEV[S.tsDev] || TS_DEV.gts255, w = tsWay(), lines = tsLines(TSX.pts);
    const file = w === 'usbfile' || w === 'pcbt', pc = w === 'pcbt';
    const hist = (cur.meta.sendLog || []).slice(-10).reverse();
    $('tsTitle').textContent = 'Gửi ' + TSX.pts.length + ' điểm vào máy';
    $('tsBody').innerHTML =
      tsSeg('tsDev', Object.keys(TS_DEV).map(k => [k, TS_DEV[k].name])) +
      (Object.keys(D.ways).length > 1 ? tsSeg('gmVia', Object.keys(D.ways).map(k => [k, D.ways[k]])) : '<div class="note" style="margin-top:-4px">' + esc(D.ways[Object.keys(D.ways)[0]]) + '</div>') +
      linkLine() +
      '<div class="tsFn"><small>' + (file ? 'Tên file sẽ lưu' : 'Tên file gõ vào máy') + '</small><b>' + esc(TSX.fn) + (pc ? '.csv' : file ? '.TXT' : '') + '</b><button class="chipB" id="tsFnEd">✎ Đổi</button></div>' +
      '<details class="optBox"><summary>Các bước trên máy</summary><div class="optIn"><div class="note">' + esc(file ? D.stepsFile : D.steps) + '</div></div></details>' +
      '<div class="note">Tọa độ theo ' + esc(sysName()) + '. Mỗi dòng: ' + esc((TS_ORDER[S.tsOrder] || TS_ORDER.NE) + (pc && S.csvHead ? ' (có dòng tiêu đề)' : '')) + (file ? '' : '. Giao thức ' + (S.tsProto === 'ack' ? 'ACK/NAK' : 'ONE WAY') + ', ' + S.tsBaud + ' baud, ' + (S.tsPar === 'N' ? '8/NONE' : S.tsPar === 'E' ? '7/EVEN' : '7/ODD') + ', stop ' + S.tsStop + ': trên máy cài giống vậy (đổi trong Cài đặt).') + '</div>' +
      '<pre class="tsPre">' + esc((pc ? tsPcLines(TSX.pts) : lines).slice(0, 6).join('\n') + (lines.length > 6 ? '\n… (' + lines.length + ' dòng)' : '')) + '</pre>' +
      '<div id="tsProg"></div>' +
      (hist.length ? '<div class="tsHH"><h3>LỊCH SỬ GỬI</h3><button class="chipB" id="tsHClr">🗑 Xóa lịch sử</button></div><div class="tsHist">' + hist.map(h => '<div><p><b>' + esc(h.fn) + '</b> · ' + h.n + ' điểm · ' + esc(h.via) + '<span>' + new Date(h.t).toLocaleString('vi-VN') + '</span></p><button class="ib" data-hdel="' + h.t + '" title="Xóa dòng này">🗑</button></div>').join('') + '</div>' : '');
    $('tsGo').textContent = pc ? 'Gửi qua Bluetooth' : file ? 'Lưu file' : 'Gửi';
    $('tsShare').style.display = pc ? '' : 'none'; $('tsShare').disabled = TSX.sending;
    $('tsGo').disabled = TSX.sending;
    $('tsStop').style.display = TSX.sending ? '' : 'none';
    if (TSX.msg) $('tsProg').innerHTML = TSX.msg;
  }
  $('tsend').addEventListener('click', async e => {
    const b = e.target.closest('.seg[data-tk] button');
    if (b) { const k = b.parentElement.dataset.tk; S[k] = b.dataset.v; saveSettings(); tsRefreshLinks(); renderSend(); return; }
    const id = e.target.closest('button') && e.target.closest('button').id;
    if (id === 'tsRe') { tsRefreshLinks(); renderSend(); }
    else if (id === 'tsBtSet') { if (hasBridge && Android.btSettings) Android.btSettings(); }
    else if (id === 'tsHClr' || e.target.closest('[data-hdel]')) {
      const before = (cur.meta.sendLog || []).slice(), hb = e.target.closest('[data-hdel]');
      if (hb) { const L = before.slice(), k = L.findIndex(h => String(h.t) === hb.dataset.hdel); if (k >= 0) L.splice(k, 1); cur.meta.sendLog = L; }
      else cur.meta.sendLog = [];
      saveProjects(); renderSend();
      lastDel = { sendLog: before, pid: cur.id };
      showUndo(hb ? 'Đã xóa 1 dòng lịch sử' : 'Đã xóa lịch sử gửi', 6000);
    }
    else if (id === 'tsBtPerm') { if (hasBridge && Android.btAsk) Android.btAsk(); }
    else if (id === 'tsFnEd') {
      const v = await dialog('Tên file', 'Không dấu, tối đa ' + (S.tsFnMax || 8) + ' ký tự, đúng tên bạn gõ vào máy.', [{ t: 'Hủy', v: null }, { t: 'Lưu', v: '__input', cls: 'pri' }], TSX.fn);
      if (v == null) return;
      const nm = noMark(v).toUpperCase().replace(/[^A-Z0-9_\-]/g, '').slice(0, Math.max(6, +S.tsFnMax || 8));
      if (nm) { TSX.fn = nm; renderSend(); }
    }
  });
  $('tsend').addEventListener('change', e => { if (e.target.id === 'tsBtDev') { S[tsWay() === 'pcbt' ? 'pcAddr' : 'btAddr'] = e.target.value; saveSettings(); } });
  function tsLog(via) {
    cur.meta.sendSeq = TSX.seq;
    cur.meta.sendLog = (cur.meta.sendLog || []).concat([{ fn: TSX.fn, n: TSX.pts.length, t: Date.now(), via, dev: (TS_DEV[S.tsDev] || {}).name }]).slice(-50);
    saveProjects();
  }
  function tsPcLines(pts) {
    const f = v => (Math.round(v * 1000) / 1000).toFixed(3);
    const head = S.tsOrder === 'EN' ? 'Ten,E,N,Z' : S.tsOrder === 'NEC' ? 'Ten,N,E,Z,Ma' : 'Ten,N,E,Z';
    return (S.csvHead ? [head] : []).concat(tsLines(pts));
  }
  function tsPcSend(bt) {
    if (TSX.sending) return;
    const fname = TSX.fn + '.csv', text = tsPcLines(TSX.pts).join('\r\n') + '\r\n';
    const step = (t, cls) => { TSX.steps.push('<div class="tsL ' + (cls || '') + '">' + t + '</div>'); TSX.msg = TSX.steps.join(''); renderSend(); };
    TSX.steps = [];
    try {
      if (bt) {
        if (!hasBridge || !Android.pcSend) { toast('Chỉ gửi qua Bluetooth được trong app trên điện thoại', 1800); return; }
        const sel = $('tsBtDev'); if (sel) S.pcAddr = sel.value;
        if (!S.pcAddr) { toast('Chọn máy tính trước', 1600); return; }
        saveSettings();
        TSX.sending = true; TSX.pcFile = fname;
        step('✓ Đã tạo file ' + esc(fname) + ' (' + TSX.pts.length + ' điểm)');
        const saved = Android.pcSend(S.pcAddr, fname, text);
        if (saved) step('✓ Đã lưu một bản ở ' + esc(saved));
        return;
      }
      step('✓ Đã tạo file ' + esc(fname));
      if (hasBridge && Android.shareFile) Android.shareFile(fname, 'text/csv', text);
      else { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' })); a.download = fname; a.click(); }
      tsLog('chia sẻ ' + fname);
      step('Đang mở bảng chia sẻ, chọn app để gửi.');
      TSX.seq++; TSX.fn = tsFileName(TSX.seq); renderSend();
    } catch (er) {
      TSX.sending = false; step('✕ Lỗi: ' + esc(er && er.message || er), 'bad');
    }
  }
  window.onShareSaved = function (path) { lastSaved = path; if ($('tsend').classList.contains('on') && TSX.steps) { TSX.steps.push('<div class="tsL ok">✓ Đã lưu một bản ở ' + esc(path) + '</div>'); TSX.msg = TSX.steps.join(''); renderSend(); } };
  window.onPcEvent = function (type, o) {
    o = o || {}; const steps = TSX.steps || (TSX.steps = []);
    const put = (t, cls) => { steps.push('<div class="tsL ' + (cls || '') + '">' + t + '</div>'); };
    if (type === 'step') put(esc(o.msg));
    else if (type === 'progress') { const last = steps[steps.length - 1] || ''; const bar = '<div class="tsBarO"><i style="width:' + Math.round(o.i / Math.max(1, o.n) * 100) + '%"></i></div>'; if (last.indexOf('tsBarO') >= 0) steps[steps.length - 1] = bar; else steps.push(bar); }
    else if (type === 'done') {
      TSX.sending = false; tsLog('Bluetooth sang máy tính');
      put('✓ Máy tính đã nhận file ' + esc(TSX.pcFile || '') + '. File nằm ở thư mục fsquirt chọn ở bước cuối (thường là Documents).', 'ok');
      TSX.seq++; TSX.fn = tsFileName(TSX.seq);
      try { if (Android.vibrate) Android.vibrate(40); } catch (e) { }
    } else if (type === 'error') { TSX.sending = false; put('✕ ' + esc(o.msg || 'Lỗi không rõ'), 'bad'); }
    TSX.msg = steps.join(''); renderSend();
  };
  $('tsShare').onclick = () => tsPcSend(false);
  $('tsGo').onclick = () => {
    if (TSX.sending) return;
    const w = tsWay(), text = tsLines(TSX.pts).join('\r\n') + '\r\n';
    if (w === 'pcbt') { tsPcSend(true); return; }
    if (w === 'usbfile') {
      const fname = TSX.fn + '.TXT';
      tsLog('file ' + fname);
      if (hasBridge && Android.exportFile) Android.exportFile(fname, 'text/plain', text);
      else { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' })); a.download = fname; a.click(); }
      TSX.msg = '<div class="tsL ok">✓ Đã tạo file ' + esc(fname) + '. Chọn chỗ lưu là USB (hoặc lưu vào máy rồi chép sang USB, để ở thư mục gốc).</div>';
      TSX.seq++; TSX.fn = tsFileName(TSX.seq); renderSend(); return;
    }
    if (!hasBridge || !Android.sendPoints) { toast('Chỉ gửi được trong app trên điện thoại', 1800); return; }
    const p = { via: w === 'bt' ? 'bt' : 'usb', baud: +S.tsBaud || 9600, data: S.tsPar === 'N' ? 8 : 7, parity: S.tsPar, stop: +S.tsStop || 1, proto: S.tsProto, eol: '\r\n', delay: 60, ackTimeout: 4000, text: tsLines(TSX.pts).join('\n') };
    if (w === 'bt') {
      const sel = $('tsBtDev'); if (sel) S.btAddr = sel.value;
      if (!S.btAddr) { toast('Chọn máy Bluetooth trước', 1600); return; }
      p.addr = S.btAddr; saveSettings();
      TSX.pending = p; tsStart(); return;
    }
    const d = tsUsbDev(); if (!d) { tsRefreshLinks(); renderSend(); toast('Chưa thấy cáp USB-RS232', 1600); return; }
    p.id = d.id; TSX.pending = p;
    if (!d.perm) { Android.usbAsk(d.id); TSX.msg = '<div class="tsL warn">Chọn Cho phép ở hộp hỏi của điện thoại để app dùng cáp.</div>'; renderSend(); return; }
    tsStart();
  };
  function tsStart() {
    TSX.sending = true; TSX.msg = '<div class="tsL">Đang kết nối...</div>'; renderSend();
    Android.sendPoints(JSON.stringify(TSX.pending));
  }
  $('tsStop').onclick = () => { if (hasBridge && Android.sendCancel) Android.sendCancel(); };
  window.onSendEvent = function (type, o) {
    o = o || {};
    if (type === 'usbperm') { tsRefreshLinks(); if (o.ok && TSX.pending && TSX.pending.id === o.id) tsStart(); else { TSX.msg = o.ok ? '' : '<div class="tsL bad">✕ Chưa được phép dùng cáp.</div>'; renderSend(); } if ($('cable').classList.contains('on')) renderCable(); return; }
    if (type === 'btperm') { tsRefreshLinks(); renderSend(); if ($('cable').classList.contains('on')) renderCable(); return; }
    if (CBL.testing) { cableEvent(type, o); return; }
    if (type === 'open') TSX.msg = '<div class="tsL">Đang gửi... 0/' + o.n + '</div>';
    else if (type === 'progress') TSX.msg = '<div class="tsL">Đang gửi ' + o.i + '/' + o.n + '</div><div class="tsBarO"><i style="width:' + Math.round(o.i / o.n * 100) + '%"></i></div>';
    else if (type === 'done') {
      TSX.sending = false; const via = tsWay() === 'bt' ? 'Bluetooth' : 'cáp';
      tsLog(via);
      TSX.msg = '<div class="tsL ok">✓ Đã gửi ' + o.n + ' điểm vào file ' + esc(TSX.fn) + '. Xem trên máy đã nhận đủ chưa.</div>';
      TSX.seq++; TSX.fn = tsFileName(TSX.seq);
      try { if (Android.vibrate) Android.vibrate(40); } catch (e) { }
    } else if (type === 'error' || type === 'cancel') { TSX.sending = false; TSX.msg = '<div class="tsL bad">✕ ' + esc(type === 'cancel' ? 'Đã dừng gửi.' : o.msg) + '</div>'; }
    renderSend();
  };
  // ---- Kiểm tra cáp, Bluetooth (trong Cài đặt) ----
  const CBL = { testing: false, msg: '' };
  function renderCable() {
    tsRefreshLinks();
    let h = '<h3>Cáp USB-RS232 (GTS-255)</h3>';
    if (!hasBridge) h += '<div class="note">Chỉ kiểm tra được trong app trên điện thoại.</div>';
    else if (!TSX.usb.length) h += '<div class="tsL bad">✕ Không nhận thiết bị USB nào. Cắm cáp vào điện thoại bằng đầu OTG (một số máy phải bật OTG trong Cài đặt của điện thoại), rồi bấm Kiểm tra lại.</div>';
    else h += TSX.usb.map(d => '<div class="tsL ' + (d.serial ? 'ok' : 'bad') + '">' + (d.serial ? '✓ Dùng được' : '✕ Không nhận') + ' · ' + esc(d.name || 'Thiết bị USB') + (d.maker ? ' (' + esc(d.maker) + ')' : '') + '<br><small>Chip ' + esc(d.chip || 'không rõ') + ' · VID ' + d.vid + ' PID ' + d.pid + (d.serial ? (d.perm ? ' · đã cho phép' : ' · chưa cho phép') : ' · không phải cáp USB-RS232 app đọc được (FTDI, PL2303, CH340, CP210x)') + '</small></div>' +
      (d.serial && !d.perm ? '<button class="btn" data-cperm="' + d.id + '">Cho phép dùng cáp này</button>' : '')).join('');
    h += '<div class="row2"><button class="btn" id="cbRe">↻ Kiểm tra lại</button><button class="btn pri" id="cbTest"' + (tsUsbDev() ? '' : ' disabled') + '>Gửi thử 1 điểm</button></div>';
    h += '<div class="note">Gửi thử: để máy GTS-255 ở bước LOAD DATA, COORD. DATA, gõ tên file TEST, bấm YES rồi bấm Gửi thử. Máy nhận điểm TEST01 thì cáp và thông số đều đúng.</div>';
    const b = TSX.bt || {};
    h += '<h3>Bluetooth (GM-55)</h3>' + (!hasBridge ? '<div class="note">Chỉ kiểm tra được trong app trên điện thoại.</div>' : b.has === false ? '<div class="tsL bad">✕ Điện thoại không có Bluetooth.</div>' : !b.perm ? '<button class="btn" id="cbBtPerm">Cho phép Bluetooth</button>' :
      !b.on ? '<div class="tsL bad">✕ Bluetooth đang tắt.</div>' : '<div class="tsL ' + ((b.devices || []).length ? 'ok' : 'warn') + '">' + ((b.devices || []).length ? 'Máy đã ghép: ' + b.devices.map(d => esc(d.name || d.addr)).join(', ') : 'Chưa ghép máy nào (mã ghép của GM-55 là 1111).') + '</div>') +
      '<button class="btn" id="cbBtSet">Mở cài đặt Bluetooth</button>';
    if (CBL.msg) h += '<div id="cbMsg">' + CBL.msg + '</div>';
    $('cableBody').innerHTML = h;
  }
  function openCable() { CBL.msg = ''; renderCable(); openSheet('cable'); }
  $('cable').addEventListener('click', e => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.id === 'cbRe') renderCable();
    else if (t.dataset.cperm) Android.usbAsk(+t.dataset.cperm);
    else if (t.id === 'cbBtPerm') Android.btAsk();
    else if (t.id === 'cbBtSet') Android.btSettings();
    else if (t.id === 'cbTest') {
      const d = tsUsbDev(); if (!d) return;
      if (!d.perm) { Android.usbAsk(d.id); return; }
      CBL.testing = true; CBL.msg = '<div class="tsL">Đang gửi thử...</div>'; renderCable();
      Android.sendPoints(JSON.stringify({ via: 'usb', id: d.id, baud: +S.tsBaud || 9600, data: S.tsPar === 'N' ? 8 : 7, parity: S.tsPar, stop: +S.tsStop || 1, proto: S.tsProto, eol: '\r\n', delay: 60, ackTimeout: 4000,
        text: tsLines([{ name: 'TEST01', N: (cur && cur.points[0] ? cur.points[0].N : 1000), E: (cur && cur.points[0] ? cur.points[0].E : 1000), Z: 0 }]).join('\n') }));
    }
  });
  function cableEvent(type, o) {
    if (type === 'done') { CBL.testing = false; CBL.msg = '<div class="tsL ok">✓ Đã gửi điểm TEST01. Xem trên máy có điểm này không.</div>'; }
    else if (type === 'error' || type === 'cancel') { CBL.testing = false; CBL.msg = '<div class="tsL bad">✕ ' + esc(o.msg || 'Đã dừng') + '</div>'; }
    if ($('cable').classList.contains('on')) renderCable();
  }

  // ---------- Cập nhật app (lấy bản mới từ kho GitHub phun-diem) ----------
  const UPD = { html: '' };
  function updBoxHtml() {
    return '<div id="updBox">' + (UPD.html || '<div class="note">Đang dùng bản ' + VERSION + (UI.core && UI.core !== VERSION ? ' (lõi ' + esc(UI.core) + ')' : '') + '.</div>') + '</div>' +
      (UI.downloaded ? '<button class="btn" id="uiReset">↺ Về bản gốc ' + esc(UI.bundledName || '') + '</button>' : '');
  }
  function updSet(h, short, cls, busy) {
    UPD.html = h; const b = $('updBox'); if (b) b.innerHTML = h;
    const m = $('hfMsg'); if (m) { m.textContent = short || ''; m.className = cls || ''; }
    const u = $('hfUpd'); if (u) { u.classList.toggle('busy', !!busy); u.disabled = !!busy; }
    UPD.busy = !!busy;
  }
  let UI = {};
  function uiShowInfo(first) {
    try { UI = hasBridge && Android.uiInfo ? JSON.parse(Android.uiInfo()) : {}; } catch (e) { UI = {}; }
    const core = UI.core || VERSION;
    $('hfVer').innerHTML = 'V' + esc(VERSION) + (core !== VERSION ? ' <small>(lõi ' + esc(core) + ')</small>' : '');
    if (first && UI.notice) {
      const ok = UI.notice.startsWith('✓');
      updSet('<div class="tsL ' + (ok ? 'ok' : 'bad') + '">' + esc(UI.notice) + '</div>', UI.notice, ok ? 'ok' : 'bad');
      toast(UI.notice, 3000);
    }
  }
  function updGoAll() {
    if (UPD.busy) return;
    if (!hasBridge || !(Android.updAll || Android.updDownload)) { toast('Chỉ cập nhật được trong app trên điện thoại', 1800); return; }
    updSet('<div class="tsL">Đang kiểm tra bản mới...</div>', 'Đang kiểm tra bản mới...', '', true);
    if (Android.updAll) Android.updAll(); else Android.updDownload();
  }
  $('hfVer').textContent = 'V' + VERSION;
  $('hfUpd').onclick = updGoAll;
  function updCheck() { updGoAll(); }
  window.onUpdEvent = function (type, o) {
    o = o || {};
    if (type === 'info') {
      if (o.newer) updSet('<div class="tsL ok">Có bản mới ' + esc(o.latestName) + ' (đang dùng ' + esc(o.curName || VERSION) + ').' + (o.notes ? '<br><small>' + esc(o.notes) + '</small>' : '') + '</div><button class="btn pri" id="updGo">⬇ Tải và cài bản ' + esc(o.latestName) + '</button>', 'Có bản mới ' + o.latestName, 'ok');
      else updSet('<div class="tsL ok">✓ Bạn đang dùng bản mới nhất (' + esc(o.curName || VERSION) + ').</div>', '✓ Đang dùng bản mới nhất', 'ok');
    } else if (type === 'progress') {
      const pc = o.n > 0 ? Math.round(o.i / o.n * 100) : 0;
      if (o.files) { updSet('<div class="tsL">Đang tải bản mới ' + o.i + '/' + o.n + ' file</div><div class="tsBarO"><i style="width:' + pc + '%"></i></div>', 'Đang tải bản mới ' + pc + '%', '', true); return; }
      updSet('<div class="tsL">Đang tải ' + (o.n > 0 ? pc + '% (' + (o.i / 1048576).toFixed(1) + '/' + (o.n / 1048576).toFixed(1) + ' MB)' : (o.i / 1048576).toFixed(1) + ' MB') + '</div><div class="tsBarO"><i style="width:' + pc + '%"></i></div>', 'Đang tải bản mới ' + pc + '%', '', true);
    } else if (type === 'ready') updSet('<div class="tsL ok">✓ Đã tải xong. Bấm Cài đặt ở màn hình Android hiện ra. Dữ liệu điểm vẫn giữ nguyên.</div><button class="btn" id="updInst">Mở lại màn cài đặt</button>', '✓ Đã tải xong, bấm Cài đặt', 'ok');
    else if (type === 'perm') { updSet('<div class="tsL warn">Lần đầu: bật "Cho phép từ nguồn này" cho PhunDiem, rồi bấm quay lại. Màn cài đặt sẽ tự mở.</div><button class="btn" id="updInst">Mở lại màn cài đặt</button>', 'Bật Cho phép từ nguồn này, rồi quay lại', ''); toast('Lần đầu: bật "Cho phép từ nguồn này" cho PhunDiem, rồi quay lại app', 3500); }
    else if (type === 'uptodate') updSet('<div class="tsL ok">✓ Bạn đang dùng bản mới nhất.</div>', '✓ Đang dùng bản mới nhất', 'ok');
    else if (type === 'error') { updSet('<div class="tsL bad">✕ ' + esc(o.msg || 'Lỗi không rõ') + '</div><button class="btn" id="updChk2">↻ Thử lại</button>', '✕ ' + (o.msg || 'Lỗi không rõ'), 'bad'); if ($('home').classList.contains('on')) toast(o.msg || 'Lỗi không rõ', 3500); }
  };
  document.addEventListener('click', e => {
    const t = e.target.closest('#updChk,#updChk2,#updGo,#updInst,#uiReset'); if (!t) return;
    if (t.id === 'uiReset') { confirmDlg('Về bản gốc?', 'App dùng lại giao diện có sẵn trong bản cài ' + (UI.bundledName || '') + '. Dữ liệu điểm giữ nguyên.', 'Về bản gốc').then(ok => { if (ok) Android.uiReset(); }); return; }
    if (t.id === 'updGo') { updSet('<div class="tsL">Đang tải bản mới...</div>'); Android.updDownload(); }
    else if (t.id === 'updInst') Android.updInstall();
    else updCheck();
  });

  // ---------- Cài đặt ----------
  function renderSettings() {
    const seg = (k, opts) => '<div class="seg" data-k="' + k + '">' + opts.map(([v, t]) => '<button data-v="' + v + '" class="' + (String(S[k]) === String(v) ? 'on' : '') + '">' + t + '</button>').join('') + '</div>';
    const chk = (k, t) => '<label class="opt"><input type="checkbox" data-k="' + k + '"' + (S[k] ? ' checked' : '') + '><span>' + t + '</span></label>';
    $('setForm').innerHTML =
      '<h3>Màn hình</h3>' + seg('theme', [['dark', 'Nền tối'], ['light', 'Nền trắng (ngoài nắng)']]) +
      '<h3>Cỡ điểm</h3>' + seg('ptSize', [[1, 'Nhỏ'], [2, 'Vừa'], [3, 'To']]) +
      '<h3>Cỡ chữ nhãn</h3>' + seg('lblSize', [[1, 'Nhỏ'], [2, 'Vừa'], [3, 'To']]) +
      '<h3>Số chữ số sau dấu chấm</h3>' + seg('dec', [[2, '2'], [3, '3'], [4, '4']]) +
      '<h3>Nhãn cạnh điểm (luôn có tên điểm)</h3>' + '<div class="row2" style="grid-template-columns:1fr 1fr 1fr">' + chk('lblN', 'N') + chk('lblE', 'E') + chk('lblZ', 'Z') + '</div>' +
      '<div class="note">Chạm vào điểm vẫn hiện đủ N, E, Z chữ to.</div>' +
      '<h3>Hiển thị</h3>' + chk('axes', 'Vẽ trục chữ thập N, E khi dùng hệ giả định') +
      chk('cadColor', 'Bản vẽ nền theo màu AutoCAD (bỏ chọn: một màu xám)') + chk('dxfText', 'Hiện chữ của bản vẽ nền') +
      chk('rotate', 'Cho xoay bản đồ bằng hai ngón (bấm la bàn để quay về hướng Bắc)') +
      '<h3>Máy toàn đạc (gửi điểm)</h3>' + seg('tsDev', Object.keys(TS_DEV).map(k => [k, TS_DEV[k].name])) +
      (S.tsDev === 'gm55' ? seg('gmVia', [['bt', 'Bluetooth'], ['usbfile', 'File chép vào USB']]) : '') +
      '<div class="note">Mỗi dòng gửi:</div>' + seg('tsOrder', Object.keys(TS_ORDER).map(k => [k, TS_ORDER[k]])) +
      chk('csvHead', 'Thêm dòng tiêu đề vào file CSV') +
      '<div class="note">Giao thức, tốc độ: cài giống trên máy (máy: MEMORY MGR. → DATA TRANSFER → COMM. PARAMETERS).</div>' +
      seg('tsProto', [['one', 'ONE WAY'], ['ack', 'ACK/NAK']]) + seg('tsBaud', [[4800, '4800'], [9600, '9600'], [19200, '19200'], [38400, '38400']]) +
      seg('tsPar', [['N', '8/NONE'], ['E', '7/EVEN'], ['O', '7/ODD']]) + seg('tsStop', [[1, 'Stop 1'], [2, 'Stop 2']]) +
      '<button class="btn" id="tsCable">🔌 Kiểm tra cáp, Bluetooth</button>' +
      '<h3>Cập nhật app</h3>' + updBoxHtml() + '<button class="btn" id="updChk">🔄 Kiểm tra cập nhật</button>' +
      bakSection() +
      '<div class="note" style="margin-top:10px">Chạm vào điểm để xem N, E, Z. Chạm giữ một chỗ trên bản đồ để xem tọa độ chỗ đó. Chạm hai lần để phóng to.<br>Phun điểm · phiên bản ' + VERSION + '</div>';
  }
  function bakSection() {
    const auto = Store.get('bak_auto');
    let autoT = ''; if (auto) { try { autoT = new Date(JSON.parse(auto).created).toLocaleString('vi-VN'); } catch (e) { } }
    return '<h3>Sao lưu dữ liệu</h3><div class="note">Dữ liệu chỉ nằm trong máy này, gỡ app là mất. Sao lưu ra một file để gửi lên Drive, Zalo, dùng được cả khi đổi máy.' +
      (S.lastBak ? '<br>Lần sao lưu gần nhất: ' + new Date(S.lastBak).toLocaleString('vi-VN') : '') + '</div>' +
      '<div class="row2"><button class="btn pri" id="bakAll">⤓ Sao lưu tất cả</button><button class="btn" id="bakRestore">⤒ Khôi phục</button></div>' +
      (auto ? '<button class="btn" id="bakAuto">Lấy lại bản tự lưu (' + esc(autoT) + ')</button>' : '');
  }
  $('setForm').addEventListener('click', e => {
    if (e.target.closest('#bakAll')) { backupAll(); return; }
    if (e.target.closest('#bakRestore')) { pickRestore(); return; }
    if (e.target.closest('#bakAuto')) { closeSheet('set'); restoreAuto(); return; }
    if (e.target.closest('#tsCable')) { openCable(); return; }
    const b = e.target.closest('.seg button'); if (!b) return;
    const k = b.parentElement.dataset.k; let v = b.dataset.v;
    S[k] = isNaN(+v) ? v : +v;
    saveSettings(); renderSettings(); applyTheme(); if (cur) { updateInfo(); }
  });
  $('setForm').addEventListener('change', e => {
    const c = e.target; if (c.type !== 'checkbox') return;
    S[c.dataset.k] = c.checked; saveSettings();
    if (c.dataset.k === 'rotate' && !c.checked) V.rot = 0;
    if (c.dataset.k === 'axes') updateAxesBtn();
    requestDraw();
  });
  $('btnSet').onclick = $('homeSet').onclick = () => { renderSettings(); openSheet('set'); };
  $('mapBack').onclick = leaveMap;

  // ---------- Nhận file qua Wi-Fi (máy chủ nhỏ trong app, chỉ chạy khi màn này mở) ----------
  const WF = { on: false, q: [], working: false, rows: {} };
  function vib(ms) { try { if (hasBridge && Android.vibrate) Android.vibrate(ms); } catch (e) { } }
  function wfMsg(t) { $('wfMsg').textContent = t || ''; }
  function openWifi() {
    if (!cur) { toast('Mở một công trình trước'); return; }
    $('wfList').innerHTML = ''; WF.rows = {}; WF.q = []; wfMsg('');
    openSheet('wifi');
    wifiStart();
  }
  function wifiStart() {
    let r = null;
    if (hasBridge && Android.wifiStart) { try { r = JSON.parse(Android.wifiStart()); } catch (e) { r = { error: 'x' }; } }
    else r = { error: 'noapp' };
    WF.on = !r.error;
    $('wfOn').style.display = WF.on ? '' : 'none';
    $('wfOff').style.display = WF.on ? 'none' : '';
    $('wfRetryRow').style.display = WF.on ? 'none' : '';
    $('wfStop').style.display = WF.on ? '' : 'none';
    if (WF.on) {
      const addr = r.ip + ':' + r.port;
      $('wfAddr').textContent = addr;
      $('wfCode').textContent = r.code;
      wfMsg('Đang chờ máy tính kết nối...');
      // địa chỉ đổi so với lần trước: dấu trang trên máy tính không vào được nữa
      const old = S.wifiAddr;
      if (old && old !== addr) {
        $('wfChg').textContent = 'Địa chỉ điện thoại đã đổi từ ' + old + ' sang ' + addr + '. Dấu trang cũ trên máy tính không vào được: gõ địa chỉ mới rồi lưu dấu trang lại, hoặc bấm đúp file Mở Phun điểm.';
        $('wfChg').style.display = '';
      } else $('wfChg').style.display = 'none';
      if (old !== addr) { S.wifiAddr = addr; saveSettings(); }
      if (r.port !== 8080) wfMsg('Cổng 8080 đang bận nên lần này dùng cổng ' + r.port + '. Đang chờ máy tính kết nối...');
      wfKnown(r.known || 0);
    } else {
      $('wfOff').textContent = r.error === 'nowifi' ? 'Điện thoại chưa kết nối Wi-Fi và chưa bật điểm phát. Bật Wi-Fi (hoặc điểm phát cho máy tính bắt vào) rồi bấm Mở lại.'
        : r.error === 'port' ? 'Không mở được cổng nhận file. Bấm Mở lại để thử lần nữa.'
        : r.error === 'noapp' ? 'Chức năng này chỉ có trong app trên điện thoại.' : 'Không mở được chức năng nhận file. Bấm Mở lại.';
    }
  }
  window.__wifiStop = function () {
    if (WF.on && hasBridge && Android.wifiStop) { try { Android.wifiStop(); } catch (e) { } }
    WF.on = false;
  };
  $('wfRetry').onclick = () => wifiStart();
  function wfKnown(n) {
    $('wfKnown').textContent = n ? 'Đã nhớ ' + n + ' máy tính, không phải nhập mã.' : 'Chưa nhớ máy tính nào.';
    $('wfForget').style.display = n ? '' : 'none';
  }
  $('wfForget').onclick = async () => {
    const ok = await dialog('Quên các máy tính đã nhớ?', 'Lần sau các máy tính phải nhập mã 4 số lại.', [{ t: 'Quên', v: 1, cls: 'danger' }, { t: 'Hủy', v: 0 }]);
    if (!ok) return;
    try { if (hasBridge && Android.wifiForget) Android.wifiForget(); } catch (e) { }
    wfKnown(0); toast('Đã quên các máy tính');
  };
  $('wfStop').onclick = () => closeSheet('wifi');
  function wfOff(text) {
    WF.on = false;
    $('wfOn').style.display = 'none'; $('wfOff').style.display = ''; $('wfRetryRow').style.display = ''; $('wfStop').style.display = 'none';
    $('wfOff').textContent = text;
  }
  window.onWifiEvent = function (kind, arg, n) {
    if (kind === 'login') {
      wfMsg('Máy tính ' + arg + ' đã kết nối' + (n === -2 ? ' (máy đã nhớ)' : '') + '. Kéo thả file trên máy tính để gửi sang.');
      if (n >= 0) wfKnown(n);
    }
    else if (kind === 'wrong') wfMsg('Có máy nhập sai mã (' + arg + ' lần). Nhập sai nhiều quá app sẽ tự tắt.');
    else if (kind === 'locked') { wfOff('Có máy nhập sai mã quá nhiều lần nên app đã tắt nhận file. Bấm Mở lại để có mã mới.'); vib(200); }
    else if (kind === 'stopped') wfOff('Đã tắt nhận file vì app chuyển sang chạy nền. Bấm Mở lại để có mã mới.');
  };
  function wfRow(id, name, size) {
    const r = document.createElement('div'); r.className = 'wfRow';
    r.innerHTML = '<span class="n"></span><span class="s">Chờ nạp</span>';
    r.querySelector('.n').textContent = name + ' · ' + (size >= 1048576 ? (size / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(size / 1024)) + ' KB');
    $('wfList').prepend(r); WF.rows[id] = r; return r;
  }
  function wfSet(id, t, cls) { const r = WF.rows[id]; if (!r) return; const s2 = r.querySelector('.s'); s2.textContent = t; s2.className = 's' + (cls ? ' ' + cls : ''); }
  window.onWifiFile = function (id, name, size) {
    wfRow(id, name, size); WF.q.push({ id, name }); vib(60);
    wifiPump();
  };
  function wfFree() {   // app đang rảnh: không có bảng khác, hộp thoại hay màn chờ đè lên
    if ($('dlg').classList.contains('on') || $('busy').classList.contains('on')) return false;
    return !Array.from(document.querySelectorAll('.sheet.on')).some(e => e.id !== 'wifi');
  }
  async function wifiPump() {
    if (WF.working) return;
    WF.working = true;
    try {
      while (WF.q.length) {
        while (!wfFree()) await new Promise(r => setTimeout(r, 500));
        const it = WF.q.shift();
        wfSet(it.id, 'Đang nạp...');
        let u8;
        try {
          const res = await fetch('/__wifi/' + it.id, { cache: 'no-store' });
          if (!res.ok) throw new Error('Không đọc được file vừa nhận.');
          u8 = new Uint8Array(await res.arrayBuffer());
        } catch (e) { wfSet(it.id, String(e.message || e), 'err'); continue; }
        finally { try { if (hasBridge && Android.wifiDone) Android.wifiDone(it.id); } catch (e) { } }
        if (!cur) { wfSet(it.id, 'Chưa mở công trình nào', 'err'); continue; }
        const dx = /\.(dxf|dwg)$/i.test(it.name) || PD.isDwg(u8);
        try {
          await openAnyFile(it.name, u8, '');
          libAdd(it.name, u8);
          if (dx) { renderBg(); requestDraw(); }
          wfSet(it.id, dx ? 'Đã nạp làm nền' : 'Đã mở, soát tiếp trên điện thoại', 'ok');
        } catch (e) {
          busy(false);
          wfSet(it.id, 'Lỗi', 'err');
          await dialog('Không đọc được ' + it.name, String(e.message || e), [{ t: 'Đóng' }]);
        }
      }
    } finally { WF.working = false; }
  }
  // máy tính tải danh sách điểm: dòng đầu là tên file, sau đó là nội dung
  window.__wifiExport = function (kind) {
    if (!cur || !cur.points || !cur.points.length) return '';
    if (kind === 'dxf') return exportName('dxf', 0) + '\n' + buildDxf(null);
    return exportName('csv', 0) + '\n' + csvText(cur.points, kind === 'csvh');
  };

  // ---------- File mở từ app khác (Zalo, Quản lý file...) ----------
  window.onSharedFile = async function () {
    let raw = '';
    try { raw = hasBridge && Android.takeShared ? Android.takeShared() : ''; } catch (e) { raw = ''; }
    if (!raw) return;
    let obj; try { obj = JSON.parse(raw); } catch (e) { return; }
    if (obj.error) { dialog('Không mở được file', obj.error, [{ t: 'Đóng' }]); return; }
    const bin = atob(obj.b64); const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    const name = obj.name || 'file';
    // chọn công trình
    const btns = projects.slice().sort((a, b) => (b.updated || 0) - (a.updated || 0)).slice(0, 4).map(p => ({ t: p.name, v: p.id }));
    btns.push({ t: '＋ Công trình mới', v: '__new', cls: 'pri' }); btns.push({ t: 'Hủy', v: null });
    let id = cur ? cur.meta.id : null;
    if (!cur) {
      id = await dialog('Mở file ' + name, 'Nạp vào công trình nào?', btns);
      if (!id) return;
      if (id === '__new') { const p = await newProject(name.replace(/\.[^.]+$/, '')); if (!p) return; id = p.id; }
      openProject(id);
    }
    try { await openAnyFile(name, u8, obj.mime || ''); libAdd(name, u8); } catch (e) { busy(false); dialog('Không đọc được file', String(e.message || e), [{ t: 'Đóng' }]); }
  };

  // ---------- Khởi động ----------
  applyTheme();
  renderHome();
  resize();
  try { if (hasBridge && Android.ready) Android.ready(); } catch (e) { }
  window.__pdCore = {
    startSlidePick,
    makeCircle: (E, N, R) => { const P = cur.points.find(p => !p.h && Math.hypot(p.E - E, p.N - N) < 1e-6); return makeCircle(N, E, R, P ? P.name : '', true); },
    saveSettings, dxfCands,
    get cur() { return cur; }, get LT() { return LT; }, get W() { return W; }, get H() { return H; }, get ctx() { return ctx; }, get dxf() { return dxf; }, get S() { return S; },
    V, cv, w2s, s2w, toLocal, fromLocal, rotTot, requestDraw, toast, dialog, promptDlg, confirmDlg, busy, saveProject, saveSoon, fmt, esc, uid,
    select, afterPointsChanged, refreshLocal, updateCount, updateInfo, updateFileBar, cadColor, dxfSnap: (x, y) => dxf ? dxfSnap(x, y) : null, fitBox, bboxPoints, exportCsv,
    openSheet, closeSheet, nextAfter, nextName, ensureFile, parseNum: v => PD.parseNum(String(v)), angDMS, disp, toOrig, nearestPointIdx, updateModeBar, updateTapBar,
    setLocal(cfg) { cur.local = cfg; refreshLocal(); updateCount(); updateInfo(); saveProject(); },
    circles: () => (cur && cur.circles) || [], circleVisible
  };
  window.__pd = { openSend, tsLines, tsFileName, get TSX() { return TSX; }, openCable, renderSend, hitAny, startFromHit, startPathSlide, pathOf, psNeighbors, psDivTap, psToggleLock, psToggleRef, psApply, get psHide() { return psHide; }, get osel() { return osel; }, objSelect, deleteObj, measureObj, vcircleOf, get slidePickOn() { return slidePickOn; }, startSlidePick, renderLibPick: k => openLibPick(k), get LIB() { return LIB; }, libAdd, get divBase() { return divBase; }, csDiv, get divPick() { return divPick; }, parseFrac, csMid, dragStake, placeLookup, placeLabel, updatePlaceChip, openPointForm, nearestPointIdx, csMoveTo, relIn, toggleRef, arcEnds, isLocked, toggleLock, csMoveTo, get cptSeg() { return cptSeg; }, segArc, segPoints, get segPick() { return segPick; }, alStart, alTap, get AL() { return AL; }, alApply, alCalc, dxfSnap, backupAll, restoreFromBytes, collectBackup, get projects() { return projects; }, Store, isTab, sheetInset, applyLayout, renderBgPanel, dxfAlpha, radiusAz, get cenSel() { return cenSel; }, cutSegment, restoreCircle, circleVisible, mergedCuts, angleCut, refreshLocal, buildDxf, get dxf() { return dxf; }, startCSlide, stopCSlide, csArcs, applyArc, saveCStake, get cslide() { return cslide; }, csHide, startFind, stopFind, get FD() { return FD; }, fdCalc, openOcr, addOcrPages, importPdf, openAnyFile, get RV() { return RV; }, get OS() { return OS; }, get IMP() { return IMP; }, cropOf, get slide() { return slide; }, slideSet, joinStart, joinTap, joinFinish, startSlide, saveStake, editDim: (k, v) => applyDim(k, v), get dimRects() { return dimRects; }, switchFile, get fileLocked() { return fileLocked; }, V, get cur() { return cur; }, get LT() { return LT; }, openProject, startImport, importDxf, newProject, select, fitAll, openSys, exportCsv, disp, w2s, s2w, toOrig, satTiles, openCirclePts };
  // giao diện đã chạy được: báo lõi để không quay về bản trước
  try { if (hasBridge && Android.uiOk) Android.uiOk(); } catch (e) { }
  uiShowInfo(true);
})();
