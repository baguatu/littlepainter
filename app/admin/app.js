/* =========================================================
   小小画家 · 线上画展  后台数据适配层 V1.1
   —— 登录 / 真实上传流水线 / 创作时间补全 / 互动审核 / 看板 / 设置
   原型负责视觉与交互骨架，本文件负责把它们接到后端 API
   ========================================================= */
let TOKEN = localStorage.getItem('gallery_token') || '';
let ME = null, DASH = null, SETTINGS = null;

async function api(path, opt = {}) {
  const h = new Headers(opt.headers || {});
  if (TOKEN) h.set('Authorization', 'Bearer ' + TOKEN);
  const r = await fetch(path, { ...opt, headers: h });
  if (r.status === 401) { showLogin('登录已过期，请重新登录'); throw new Error('登录已过期'); }
  if (!(r.headers.get('content-type') || '').includes('json')) return r.text();
  const j = await r.json();
  if (!j.ok) throw new Error(j.error || '请求失败');
  return j.data;
}
const post = (p, b) => api(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) });
const patch = (p, b) => api(p, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) });
const put = (p, b) => api(p, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) });

/* ---------- 登录 ---------- */
function showLogin(msg = '') {
  let m = document.getElementById('loginMask');
  if (!m) {
    m = document.createElement('div');
    m.id = 'loginMask';
    m.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#EFE7D6;display:flex;align-items:center;justify-content:center;font-family:inherit';
    m.innerHTML = `<form id="loginForm" style="width:340px;background:#fff;border:1px solid #E6DFD1;border-radius:16px;padding:28px;box-shadow:0 20px 60px rgba(60,45,25,.12)">
      <div style="font-size:24px;margin-bottom:6px">🖍️</div><h2 style="margin:0 0 20px;font-size:19px">小小画家 · 展馆后台</h2>
      <label style="font-size:12px;color:#6B6255">账号</label><input id="lgUser" value="curator" style="width:100%;box-sizing:border-box;padding:10px;border:1px solid #E2DACC;border-radius:8px;margin:6px 0 14px;font-size:13px">
      <label style="font-size:12px;color:#6B6255">密码</label><input id="lgPwd" type="password" style="width:100%;box-sizing:border-box;padding:10px;border:1px solid #E2DACC;border-radius:8px;margin:6px 0 16px;font-size:13px">
      <div id="lgMsg" style="color:#C0533B;font-size:12px;min-height:18px"></div>
      <button style="width:100%;padding:11px;background:#C0533B;color:#fff;border:0;border-radius:9px;font-size:14px;cursor:pointer">进入后台 →</button>
    </form>`;
    document.body.appendChild(m);
    m.querySelector('#loginForm').onsubmit = async e => {
      e.preventDefault();
      m.querySelector('#lgMsg').textContent = '正在进入…';
      try {
        const d = await post('/api/admin/login', { username: m.querySelector('#lgUser').value, password: m.querySelector('#lgPwd').value });
        TOKEN = d.token; ME = d.user;
        localStorage.setItem('gallery_token', TOKEN);
        m.remove(); await bootAdmin(); toast('欢迎回来，' + (ME.displayName || ME.username));
      } catch (err) { m.querySelector('#lgMsg').textContent = err.message; }
    };
  }
  m.style.display = 'flex';
  const mm = m.querySelector('#lgMsg'); if (mm) mm.textContent = msg;
}

/* ---------- 启动 ---------- */
(async function () {
  if (TOKEN) {
    try { ME = await api('/api/admin/me'); await bootAdmin(); return; } catch { /* 下面显示登录 */ }
  }
  showLogin();
})();

const STATUS_CN = { published: '已发布', pending: '待审核', draft: '待整理', archived: '已下架' };
const PREC_CN = { '约某年': 'year', '某季节': 'season', '某年某月': 'month', '精确到日': 'day' };

async function bootAdmin() {
  bindShell();
  await Promise.all([loadDash(), loadSettings(), loadLibrary(), loadDates(), loadAudit(), loadLogs(), loadAlbums(), loadTags(), loadArtist(), loadHome()]);
  toast('后台数据已同步 ✓');
}

/* ---------- 视图切换时刷新 ---------- */
function bindShell() {
  const _go = go;
  go = function (v) {
    _go(v);
    if (v === 'dash') loadDash();
    if (v === 'library') loadLibrary();
    if (v === 'dates') loadDates();
    if (v === 'audit') loadAudit();
    if (v === 'log') loadLogs();
    if (v === 'album') loadAlbums();
    if (v === 'tags') loadTags();
    if (v === 'setting') loadSettings();
    if (v === 'home') loadHome();
  };
  // 退出登录
  const side = document.querySelector('#sidenav');
  if (side && !document.querySelector('#logoutBtn')) {
    const b = document.createElement('button');
    b.id = 'logoutBtn'; b.innerHTML = '<span class="ic">↩</span>退出登录';
    b.onclick = () => { localStorage.removeItem('gallery_token'); TOKEN = ''; showLogin(); };
    side.appendChild(b);
  }
}

/* ---------- 数据看板 ---------- */
async function loadDash() {
  try {
    DASH = await api('/api/admin/dashboard');
    el('#kTotal').textContent = DASH.published;
    el('#kPending').textContent = DASH.audit + DASH.jobs;
    el('#aTotal').textContent = DASH.total;
    el('#todoList').innerHTML = (DASH.todos.length ? DASH.todos : [{ text: '暂无待办，展馆状态良好 ✨', action: '看看看板', view: 'dash' }])
      .map(t => `<div class="todo"><span class="dot"></span><span>${t.text}</span><span class="sp"></span><button class="btn sm soft" onclick="go('${t.view}')">${t.action}</button></div>`).join('');
    el('#trendBars').innerHTML = Array.from({ length: 12 }, (_, i) => {
      const d = DASH.trend[i % Math.max(1, DASH.trend.length)];
      const h = 18 + (d ? Math.min(80, d.n * 12) : 8 + Math.abs(Math.sin(i * 1.3)) * 30);
      return `<div class="b ${i === 10 ? 'hl' : ''}"><i style="height:${h}%;background:${i === 10 ? 'var(--red)' : 'var(--yellow)'}"></i><span>${i + 1}月</span></div>`;
    }).join('');
    el('#hotBody').innerHTML = DASH.top.map(a => `<tr><td><div style="display:flex;gap:9px;align-items:center">${esc(a.title)}</div></td><td>—</td><td><b style="color:var(--red)">🌸 ${a.like_count}</b></td><td>${a.sticker_count}</td></tr>`).join('');
    const dist = {}; DASH.top.forEach(a => dist[a.title] = a.like_count);
    el('#themeDist').innerHTML = Object.entries(dist).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) =>
      `<div style="display:flex;align-items:center;gap:10px;margin-bottom:10px"><span style="width:78px;font-size:11px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(k)}</span><div style="flex:1;height:9px;background:#F1EEE8;border-radius:9px;overflow:hidden"><i style="display:block;height:100%;width:${Math.min(100, v)}%;background:var(--yellow);border-radius:9px"></i></div><span style="width:22px;text-align:right;font-size:11px">${v}</span></div>`).join('');
  } catch (e) { toast('看板：' + e.message); }
}

/* ---------- 作品库 / 批量操作 / 导出 ---------- */
let LIB_ITEMS = [];
async function loadLibrary() {
  try {
    const d = await api('/api/admin/artworks?limit=200');
    LIB_ITEMS = d.items;
    // 让原型自带的筛选/表格逻辑也使用真实数据
    ARTS = d.items.map(a => ({ ...a, status: STATUS_CN[a.status] || a.status, uri: a.thumb || a.uri, month: a.month || 6, likes: a.likes }));
    window.libDraw?.();
    el('#libCount').textContent = `共 ${d.total} 件（当前显示 ${d.items.length} 件）`;
  } catch (e) { toast('作品库：' + e.message); }
}
bulkAct = async function (t) {
  const ids = [...document.querySelectorAll('.rchk:checked')].map(c => Number(c.dataset.id));
  if (!ids.length) { toast('先勾选几件作品'); return; }
  const map = { '批量发布': 'publish', '批量下架': 'archive', '批量打标签': null, '批量加入画册': null };
  if (!map[t]) { toast(`${t}：请在作品详情里逐件编辑标签/画册`); return; }
  try {
    const d = await post('/api/admin/artworks/bulk', { action: map[t], ids });
    toast(`${t}：已处理 ${d.changed} 件 ✓`);
    await loadLibrary(); await loadDash();
  } catch (e) { toast(e.message); }
};
// 导出 CSV（带 token 的 fetch → blob）
(function bindExport() {
  const btn = [...document.querySelectorAll('#v-library button')].find(b => b.textContent.includes('导出 CSV'));
  if (btn) btn.onclick = async () => {
    try {
      const h = new Headers(); if (TOKEN) h.set('Authorization', 'Bearer ' + TOKEN);
      const r = await fetch('/api/admin/export.csv', { headers: h });
      const blob = await r.blob(), a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'artworks.csv'; a.click();
      toast('已导出作品元数据 CSV');
    } catch (e) { toast('导出失败：' + e.message); }
  };
})();

/* ---------- 真实上传流水线（原图流式 + Canvas 三档 WebP + LQIP） ---------- */
const input = document.createElement('input');
input.type = 'file'; input.multiple = true; input.accept = 'image/*'; input.style.display = 'none';
input.id = 'realFile'; document.body.appendChild(input);
input.onchange = () => { if (input.files.length) realUpload([...input.files]); input.value = ''; };
(function rebindDrop() {
  const d = el('#drop'); if (!d) return;
  const clone = d.cloneNode(true); d.parentNode.replaceChild(clone, d);
  clone.onclick = () => el('#realFile').click();
  ['dragover', 'dragenter'].forEach(e => clone.addEventListener(e, ev => { ev.preventDefault(); clone.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(e => clone.addEventListener(e, ev => {
    ev.preventDefault(); clone.classList.remove('over');
    if (e === 'drop' && ev.dataTransfer?.files?.length) realUpload([...ev.dataTransfer.files]);
  }));
})();

function xhrUpload(url, blob, headers, onProgress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest(); x.open('POST', url);
    Object.entries(headers).forEach(([k, v]) => x.setRequestHeader(k, v));
    if (TOKEN) x.setRequestHeader('Authorization', 'Bearer ' + TOKEN);
    x.upload.onprogress = e => { if (e.lengthComputable) onProgress?.(e.loaded / e.total * 100); };
    x.onload = () => {
      try { const j = JSON.parse(x.responseText); j.ok ? resolve(j.data) : reject(new Error(j.error || '上传失败')); }
      catch (e) { reject(new Error('上传返回异常')); }
    };
    x.onerror = () => reject(new Error('网络中断'));
    x.send(blob);
  });
}

async function makeDerived(file) {
  const url = URL.createObjectURL(file);
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('图片无法解码')); img.src = url; });
  const cv = document.createElement('canvas'), ctx = cv.getContext('2d');
  const webpOK = cv.toDataURL('image/webp').startsWith('data:image/webp');
  const mime = webpOK ? 'image/webp' : 'image/jpeg';
  const out = { width: img.naturalWidth, height: img.naturalHeight };
  for (const [kind, w] of [['thumb', 400], ['view', 1200], ['zoom', 2400]]) {
    const s = Math.min(1, w / img.naturalWidth);
    cv.width = Math.max(1, Math.round(img.naturalWidth * s)); cv.height = Math.max(1, Math.round(img.naturalHeight * s));
    ctx.clearRect(0, 0, cv.width, cv.height); ctx.drawImage(img, 0, 0, cv.width, cv.height);
    out[kind] = await new Promise(res => cv.toBlob(res, mime, 0.8));
  }
  cv.width = 20; cv.height = Math.max(1, Math.round(20 * img.naturalHeight / img.naturalWidth));
  ctx.drawImage(img, 0, 0, cv.width, cv.height);
  const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
  let R = 0, G = 0, B = 0, n = 0;
  for (let i = 0; i < d.length; i += 4) { R += d[i]; G += d[i + 1]; B += d[i + 2]; n++; }
  R = Math.round(R / n); G = Math.round(G / n); B = Math.round(B / n);
  const hex = '#' + [R, G, B].map(v => v.toString(16).padStart(2, '0')).join('');
  const max = Math.max(R, G, B), min = Math.min(R, G, B);
  const key = max - min < 28 ? 'yellow' : R > G && R > B ? (B > G * 1.15 ? 'purple' : 'red') : G >= R && G >= B ? 'green' : 'blue';
  out.lqip = cv.toDataURL(mime, 0.4); out.color = key; out.colors = [hex]; out.mime = mime;
  URL.revokeObjectURL(url);
  return out;
}

function prefillParams() {
  const p = new URLSearchParams();
  const y = el('#preYear')?.value || '';
  const yearMatch = y.match(/(\d{4})/);
  if (yearMatch) p.set('year', yearMatch[1]);
  else p.set('undated', '1');
  const medium = [...document.querySelectorAll('#v-upload select')].find(s => [...s.options].some(o => o.text === '蜡笔'));
  if (medium && medium.value && !medium.value.includes('不确定')) p.set('medium', medium.value);
  if (y.includes('春') || y.includes('夏') || y.includes('秋') || y.includes('冬')) p.set('precision', 'season');
  else if (y.includes('月')) p.set('precision', 'month');
  else p.set('precision', 'year');
  const batchName = el('#batchName')?.value; if (batchName) p.set('device', '线下拍摄');
  return p;
}

async function realUpload(files) {
  const imgs = files.filter(f => f.type.startsWith('image/')).slice(0, 100);
  if (!imgs.length) { toast('请选择图片文件'); return; }
  for (const f of imgs) queue.push({ id: ++qid, name: f.name, file: f, uri: URL.createObjectURL(f), progress: 0, fixed: false, meta: false, status: 'uploading' });
  renderQueue(); renderPipe(0);
  toast(`已加入 ${imgs.length} 张照片，开始上传与自动预处理…`);
  let okCount = 0;
  for (const q of queue.filter(x => x.status === 'uploading')) {
    try {
      const dv = await makeDerived(q.file);
      renderPipe(2);
      const p = prefillParams(); p.set('filename', q.name);
      const up = await xhrUpload('/api/admin/upload?' + p, q.file,
        { 'Content-Type': q.file.type || 'image/jpeg' }, pr => { q.progress = pr * .4; renderQueue(); });
      q.artId = up.id; q.progress = 45;
      renderQueue();
      let step = 0;
      for (const kind of ['thumb', 'view', 'zoom']) {
        await xhrUpload('/api/admin/derived/' + up.id, dv[kind],
          { 'Content-Type': dv.mime, 'X-Gallery-Kind': kind }, () => {});
        q.progress = 50 + (++step) * 12; renderQueue();
      }
      await patch('/api/admin/artworks/' + up.id + '/media',
        { lqip: dv.lqip, color: dv.color, colors: dv.colors, width: dv.width, height: dv.height });
      q.status = 'done'; q.fixed = true; q.meta = true; q.progress = 100; okCount++;
      renderPipe(5); renderQueue();
    } catch (e) { q.status = 'failed'; q.err = e.message; renderQueue(); toast(q.name + '：' + e.message); }
  }
  toast(`✓ ${okCount} 张已完成：原图归档 + 三档图片 + LQIP，可在队列里校正后批量发布`);
  await loadDash(); await loadLibrary();
}

renderQueue = function () {
  el('#qCount').textContent = queue.length + ' 张';
  el('#draftN').textContent = queue.filter(q => q.status !== 'done').length;
  el('#queue').innerHTML = queue.length ? queue.map(q => `<div class="qitem">
    <img class="qimg" src="${q.uri}" onclick="openEditor(${queue.indexOf(q)})">
    <div class="qi"><b>${esc(q.name)}</b><span>${q.status === 'uploading' ? '上传中…' : q.status === 'failed' ? '✕ ' + esc(q.err || '失败') : '✓ 已完成预处理'} · ${q.fixed ? '已校正' : '待校正'} · ${q.meta ? '已补元数据' : '待补元数据'}${q.artId ? ' · 作品 #' + q.artId : ''}</span>
      ${q.status === 'uploading' ? `<div class="prog"><i style="width:${q.progress}%;background:var(--yellow)"></i></div>` : ''}</div>
    <button class="btn sm soft" onclick="openEditor(${queue.indexOf(q)})">🖌 校正</button>
    <button class="btn sm soft" onclick="markMeta(${queue.indexOf(q)})">📝 补信息</button>
    ${q.status === 'done' ? '<span class="pill p-green">就绪</span>' : ''}</div>`).join('') :
    '<div class="empty">还没有照片，点上方区域选择拍好的照片上传 📷</div>';
  const done = queue.filter(q => q.status === 'done').length, ready = queue.filter(q => q.status === 'done' && q.fixed && q.meta).length;
  el('#pUp').textContent = done; el('#pFix').textContent = queue.filter(q => q.fixed).length;
  el('#pMeta').textContent = queue.filter(q => q.meta).length; el('#pPub').textContent = ready;
  el('#pBar').style.width = (queue.length ? ready / queue.length * 100 : 0) + '%';
  el('#pubBtn').disabled = ready === 0;
};
markMeta = function (i) { queue[i].meta = true; renderQueue(); toast('批次预填已应用到这张作品 ✓'); };
applyPrefill = function () { queue.forEach(q => { if (q.status === 'done') q.meta = true; }); renderQueue(); toast('批次预填已应用到本批 ✓'); };
autoFix = function () { queue.forEach(q => { if (q.status === 'done') q.fixed = true; }); renderPipe(5); renderQueue(); toast('已标记自动纠偏完成，可逐张打开校正工作台人工复核'); };
batchPublish = async function () {
  const picked = queue.filter(q => q.status === 'done' && q.fixed && q.meta && q.artId);
  if (!picked.length) { toast('先上传并完成预处理'); return; }
  try {
    const d = await post('/api/admin/artworks/bulk', { action: 'publish', ids: picked.map(q => q.artId) });
    queue = queue.filter(q => !picked.includes(q)); renderQueue();
    toast(`${d.changed} 张作品已发布，前台时间轴 / 画廊即时可见 ✓`);
    await loadDash(); await loadLibrary();
  } catch (e) { toast(e.message); }
};
saveEd = async function () {
  const q = queue[edIdx];
  q.fixed = true;
  const params = {};
  ['rRot', 'rSkew', 'rCrop', 'rBri', 'rCon', 'rSat', 'rWb'].forEach(id => { const e = el('#' + id); if (e) params[id] = Number(e.value); });
  if (q?.artId) {
    try { await patch('/api/admin/artworks/' + q.artId, { edit_params: params }); } catch (e) { toast(e.message); }
  }
  renderQueue(); closeEditor(); toast('校正参数已保存（原图归档保留，非破坏性）✓');
};

/* ---------- FR-B-35 创作时间补全 ---------- */
async function loadDates() {
  try {
    const list = await api('/api/admin/artworks/undated');
    undated = list.map(x => ({
      id: x.id, name: x.title || ('作品 #' + x.id), batch: x.batchName || '未分批',
      shot: (x.createdAt || '').slice(0, 10), suggest: x.suggested || '（无推断线索）',
      vague: !!x.vague, uri: x.thumb || x.uri, checked: false, inferred: false, done: false,
    }));
    drawDates();
  } catch (e) { toast('时间补全：' + e.message); }
}
drawDates = function () {
  const left = undated.filter(x => !x.done);
  el('#dateQueue').innerHTML = left.length ? left.map(x => `<div class="qitem">
    <input type="checkbox" ${x.checked ? 'checked' : ''} onchange="undated.find(d=>d.id===${x.id}).checked=this.checked;drawDates()">
    <img class="qimg" src="${x.uri}">
    <div class="qi"><b>${esc(x.name)}</b><span>批次：${esc(x.batch)} · 录入于 ${x.shot}</span>
      <div style="margin-top:4px"><span class="pill ${x.vague ? 'p-yellow' : 'p-red'}">${x.vague ? '仅模糊时间：约某年' : '创作时间为空'}</span> <span class="mini" style="margin-left:6px">${x.inferred ? '✨ 推断建议：' + esc(x.suggest) : '参考：' + esc(x.suggest)}</span></div></div>
    <button class="btn sm soft" onclick="quickDate(${x.id})">单独补录</button></div>`).join('') :
    '<div class="empty">🎉 创作时间已全部确认，时间轴与时光机数据完整</div>';
  el('#dWait').textContent = left.length;
  el('#dVague').textContent = left.filter(x => x.vague).length;
  el('#dDone').textContent = dateDone;
  el('#dateN').textContent = left.length; el('#dateN').style.display = left.length ? '' : 'none';
  el('#dBar').style.width = (dateDone / (dateDone + left.length || 1) * 100) + '%';
  el('#dTip').textContent = left.length ? `共 ${left.length} 件待确认 · 补完即可完整生成成长时间轴` : '全部补录完成 ✓';
  el('#applyDateBtn').disabled = !left.some(x => x.checked);
};
toggleAllDates = function () { const l = undated.filter(x => !x.done), v = !l.every(x => x.checked); l.forEach(x => x.checked = v); drawDates(); };
inferDates = async function () {
  try {
    const rows = await post('/api/admin/artworks/infer-dates', {});
    rows.forEach(r => { const x = undated.find(d => d.id === r.id); if (x) { x.inferred = true; x.suggest = r.suggest; } });
    drawDates(); toast('✨ 已按拍摄日期生成推断建议，请人工确认后再应用');
  } catch (e) { toast(e.message); }
};
quickDate = function (id) { const x = undated.find(d => d.id === id); if (x) x.checked = true; drawDates(); applyDates(); };
applyDates = async function () {
  const picked = undated.filter(x => !x.done && x.checked);
  if (!picked.length) { toast('先勾选要补录的作品'); return; }
  try {
    const d = await post('/api/admin/artworks/date-batch', {
      ids: picked.map(x => x.id), year: Number(el('#dateYear').value),
      season: el('#dateSeason').value === '不确定' ? null : el('#dateSeason').value,
      precision: PREC_CN[el('#datePrec').value] || 'year',
      display_date: el('#dateLabel').value.trim(),
    });
    dateDone += picked.length;
    await loadDates(); await loadDash(); await loadLibrary();
    toast(d.message);
  } catch (e) { toast(e.message); }
};

/* ---------- 互动审核 ---------- */
let AUDIT_REAL = [];
async function loadAudit() {
  try { AUDIT_REAL = await api('/api/admin/interactions?status=' + (auditTab || 'pending')); drawAudit(); }
  catch (e) { toast('审核：' + e.message); }
}
drawAudit = function () {
  const l = AUDIT_REAL;
  el('#auditList').innerHTML = l.length ? l.map((a, i) => `<div style="display:flex;gap:12px;padding:14px;border:1px solid var(--line);border-radius:11px;margin-bottom:10px;background:var(--bg)">
    <input type="checkbox" class="achk" data-id="${a.id}"><div style="flex:1"><div style="display:flex;gap:9px;align-items:center;margin-bottom:7px"><b style="font-size:12px">${esc(a.who || '匿名')}</b><span class="pill p-blue">${esc(a.role || '朋友')}</span><span class="mini">${esc((a.createdAt || '').replace('T', ' ').slice(0, 16))} · IP 已哈希</span></div>
    <div style="font-size:13px;line-height:1.7">${esc(a.content || '')}</div><div class="mini" style="margin-top:7px">→ 送给《${esc(a.artworkTitle || '一幅画')}》</div></div>
    ${auditTab === 'pending' ? `<div style="display:flex;flex-direction:column;gap:7px"><button class="btn sm green" onclick="auditOne(${i},true)">✓ 通过</button><button class="btn sm soft" onclick="auditOne(${i},false)">✕ 拒绝</button></div>` : `<span class="pill ${auditTab === 'approved' ? 'p-green' : 'p-red'}">${auditTab === 'approved' ? '已通过' : '已拒绝'}</span>`}</div>`).join('') :
    '<div class="empty">这一类暂时没有内容 ✨</div>';
  el('#tabPending').textContent = auditTab === 'pending' ? l.length : (document.querySelector('#tabPending')?.textContent || '0');
  el('#auditN').textContent = auditTab === 'pending' ? l.length : '';
};
el('#auditTabs').querySelectorAll('button').forEach(b => b.onclick = () => {
  el('#auditTabs').querySelectorAll('button').forEach(x => x.classList.remove('on')); b.classList.add('on');
  auditTab = b.dataset.t; loadAudit();
});
auditOne = async function (i, ok) {
  const a = AUDIT_REAL[i]; if (!a) return;
  try { await post('/api/admin/interactions/' + a.id + '/review', { status: ok ? 'approved' : 'rejected' }); await loadAudit(); await loadDash(); toast(ok ? '已通过，寄语会立刻贴到作品下方 ✉' : '已拒绝，不会公开展示'); }
  catch (e) { toast(e.message); }
};
bulkAudit = async function (ok) {
  const ids = [...document.querySelectorAll('.achk:checked')].map(c => Number(c.dataset.id));
  if (!ids.length) { toast('先勾选几条'); return; }
  try { for (const id of ids) await post('/api/admin/interactions/' + id + '/review', { status: ok ? 'approved' : 'rejected' }); await loadAudit(); await loadDash(); toast(`已${ok ? '通过' : '拒绝'} ${ids.length} 条 ✓`); }
  catch (e) { toast(e.message); }
};

/* ---------- 系统设置 ---------- */
async function loadSettings() {
  try {
    SETTINGS = await api('/api/admin/settings');
    const sws = [...document.querySelectorAll('#v-setting .card:first-child .setrow .switch')];
    const keys = ['interaction_master', null, 'face_blur_enabled'];
    sws.forEach((s, i) => {
      if (!keys[i]) return;
      s.classList.toggle('on', !!SETTINGS[keys[i]]);
      s.onclick = async () => {
        s.classList.toggle('on');
        try { await put('/api/admin/settings', { [keys[i]]: s.classList.contains('on') }); toast('设置已保存 ✓'); }
        catch (e) { s.classList.toggle('on'); toast(e.message); }
      };
    });
    const info = document.querySelector('#v-setting .alert');
    if (info) info.innerHTML = `💾 <span>图片流水线：<b>${SETTINGS.sharp ? '服务端 sharp' : '浏览器 Canvas 派生'}</b> · WebP 质量 ${SETTINGS.webp_quality}。</span>`;
  } catch (e) { toast('设置：' + e.message); }
}

/* ---------- 修改登录密码 ---------- */
async function changePassword() {
  const $old = el('#pwdOld'), $next = el('#pwdNew'), $again = el('#pwdNew2');
  const $msg = el('#pwdMsg'), $btn = el('#pwdSaveBtn');
  const bad = t => { $msg.textContent = t; $msg.style.color = '#C0533B'; };
  const oldPwd = $old.value, nextPwd = $next.value;
  if (!oldPwd || !nextPwd) return bad('请填写原密码与新密码');
  if (nextPwd.length < 8) return bad('新密码至少 8 位');
  if (nextPwd !== $again.value) return bad('两次输入的新密码不一致');
  $btn.disabled = true;
  $msg.style.color = '#8C8375'; $msg.textContent = '正在更新…';
  try {
    await post('/api/admin/password', { old: oldPwd, next: nextPwd });
    $old.value = $next.value = $again.value = '';
    localStorage.removeItem('gallery_token'); TOKEN = ''; ME = null;
    showLogin('密码已更新，请用新密码重新登录');
  } catch (e) {
    bad(e.message);
  } finally {
    $btn.disabled = false;
  }
}

/* ---------- 操作日志 ---------- */
async function loadLogs() {
  try {
    const rows = await api('/api/admin/logs');
    el('#logBody').innerHTML = rows.slice(0, 40).map(l => `<tr><td class="mini">${esc((l.created_at || '').replace('T', ' ').slice(0, 16))}</td><td>${esc(l.display_name || '系统')}</td><td>${esc(l.action)}</td><td>${esc(l.target || (l.detail || '').slice(0, 40))}</td><td><span class="pill ${l.result === 'success' ? 'p-green' : 'p-red'}">${l.result === 'success' ? '成功' : '失败'}</span></td></tr>`).join('');
  } catch (e) { /* 日志不影响使用 */ }
}

/* ---------- 画册 / 标签 / 档案 / 首页推荐位 ---------- */
async function loadAlbums() {
  try {
    const rows = await api('/api/admin/albums');
    el('#albumCards').innerHTML = rows.map(a => `<div style="display:flex;gap:12px;align-items:center;padding:11px 0;border-bottom:1px solid #F1EEE8">
      <div style="flex:1"><b style="font-size:13px">${esc(a.title)}</b><div class="mini" style="margin-top:4px">${esc(a.subtitle || '')} · ${a.cnt} 张</div></div>
      <span class="pill ${a.status === 'published' ? 'p-green' : a.status === 'draft' ? 'p-yellow' : 'p-gray'}">${a.status === 'published' ? '已发布' : a.status === 'draft' ? '策展中' : '已归档'}</span>
      <button class="btn sm soft" onclick="albumEdit(${a.id})">编辑</button></div>`).join('');
    const add = [...document.querySelectorAll('#v-album button')].find(b => b.textContent.includes('新建画册'));
    if (add) add.onclick = async () => {
      const t = prompt('新画册标题'); if (!t) return;
      try { await post('/api/admin/albums', { title: t }); await loadAlbums(); toast('已新建画册 ✓'); } catch (e) { toast(e.message); }
    };
  } catch (e) { toast('画册：' + e.message); }
}
async function albumEdit(id) {
  const action = prompt('画册操作：输入 publish 发布 / 输入标题文字修改标题', 'publish');
  if (!action) return;
  try { await patch('/api/admin/albums/' + id, action === 'publish' ? { status: 'published' } : { title: action }); await loadAlbums(); toast('画册已更新 ✓'); }
  catch (e) { toast(e.message); }
}
async function loadTags() {
  try {
    const rows = await api('/api/admin/tags'), g = {};
    rows.forEach(t => (g[t.category] = g[t.category] || []).push(t));
    el('#tagGroups').innerHTML = Object.entries(g).map(([k, ts]) => `<div class="card"><h3>${esc(k)} <span class="sub">${ts.length} 个标签</span></h3>
      <div class="chips">${ts.map(t => `<span class="chip">${esc(t.name)} <span style="opacity:.6;margin-left:4px">${t.cnt || 0}</span></span>`).join('')}</div></div>`).join('');
    const add = [...document.querySelectorAll('#v-tags button')].find(b => b.textContent.includes('新增标签'));
    if (add) add.onclick = async () => {
      const n = prompt('新标签名称'); if (!n) return;
      try { await post('/api/admin/tags', { category: '主题', name: n }); await loadTags(); toast('已新增标签 ✓'); } catch (e) { toast(e.message); }
    };
  } catch (e) { toast('标签：' + e.message); }
}
async function loadArtist() {
  try {
    const a = await api('/api/admin/artist');
    const inputs = document.querySelectorAll('#v-artist .card:first-child .inp');
    if (inputs[0]) inputs[0].value = a.nickname || '';
    if (inputs[1]) inputs[1].value = a.birth_month || '';
    const ta = document.querySelector('#v-artist textarea'); if (ta) ta.value = a.bio || '';
    el('#msList').innerHTML = (a.milestones || []).map(m => `<div style="display:flex;gap:10px;align-items:center;padding:8px 0;border-bottom:1px solid #F1EEE8;font-size:12px"><span class="pill p-yellow">${m.year}</span><span style="flex:1">${esc(m.text)}</span></div>`).join('');
    if (!document.querySelector('#artistSave')) {
      const b = document.createElement('button'); b.id = 'artistSave'; b.className = 'btn'; b.textContent = '💾 保存档案';
      b.onclick = async () => {
        try {
          await put('/api/admin/artist', { nickname: inputs[0]?.value, birth_month: inputs[1]?.value, bio: ta?.value, milestones: a.milestones || [] });
          toast('档案已保存 ✓');
        } catch (e) { toast(e.message); }
      };
      document.querySelector('#v-artist .ph')?.appendChild(b);
    }
  } catch (e) { /* 档案不影响使用 */ }
}
async function loadHome() {
  try {
    const m = await api('/api/meta');
    if (m.today) el('#todayImg').src = m.today.uri;
    const save = [...document.querySelectorAll('#v-home button')].find(b => b.textContent.includes('保存配置'));
    if (save) save.onclick = async () => {
      try { await put('/api/admin/settings', { weekly_rotation: true }); toast('首页配置已保存 ✓'); }
      catch (e) { toast(e.message); }
    };
    const change = [...document.querySelectorAll('#v-home button')].find(b => b.textContent.includes('更换作品'));
    if (change) change.onclick = async () => {
      const id = Number(prompt('输入要设为「今日一画」的作品 ID', String(m.today?.id || '')));
      if (!id) return;
      try { await put('/api/admin/settings', { today_artwork_id: id }); await loadHome(); toast('今日一画已更换 ✓'); }
      catch (e) { toast(e.message); }
    };
  } catch (e) { /* 推荐位不影响使用 */ }
}

/* ---------- 作品详情编辑（按 ID 载入并保存） ---------- */
(function detailEditor() {
  const ph = document.querySelector('#v-detail .ph');
  if (!ph) return;
  const wrap = document.createElement('span');
  wrap.innerHTML = `<input class="inp" id="detailId" placeholder="作品 ID" style="width:110px;margin-right:8px"><button class="btn soft" id="detailLoad">载入</button>`;
  ph.insertBefore(wrap, ph.lastElementChild);
  document.querySelector('#detailLoad').onclick = async () => {
    const id = Number(document.querySelector('#detailId').value);
    if (!id) { toast('先填作品 ID'); return; }
    try {
      const a = await api('/api/admin/artworks/' + id);
      const ins = document.querySelectorAll('#v-detail .card:first-child .inp');
      if (ins[0]) ins[0].value = a.title;
      if (ins[2]) ins[2].value = a.date || a.dateLabel;
      el('#detailImg').src = a.view || a.uri;
      el('#detailTags').innerHTML = a.tags.map(t => `<button class="chip on">${esc(t)}</button>`).join('') + '<button class="chip">＋ 添加</button>';
      window.__detailId = id; toast('已载入作品 #' + id);
    } catch (e) { toast(e.message); }
  };
  const save = [...document.querySelectorAll('#v-detail .ph button')].find(b => b.textContent.includes('保存并发布'));
  if (save) save.onclick = async () => {
    if (!window.__detailId) { toast('先点「载入」选择作品'); return; }
    const ins = document.querySelectorAll('#v-detail .card:first-child .inp');
    try {
      await patch('/api/admin/artworks/' + window.__detailId, { title: ins[0]?.value, status: 'published' });
      toast('已保存并发布 ✓'); await loadLibrary(); await loadDash();
    } catch (e) { toast(e.message); }
  };
})();
