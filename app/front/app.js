/* =========================================================
   小小画家 · 线上画展  前台数据适配层 V1.1
   —— 复用原型的视觉/交互，把所有数据源与互动动作接到后端 API
   原型脚本在本文件之前执行；若 API 不可用，页面仍以演示数据展示，不白屏
   ========================================================= */
const api = async (path, opt = {}) => {
  const r = await fetch(path, opt);
  const j = await r.json();
  if (!j.ok) throw new Error(j.error || '请求失败');
  return j.data;
};
const post = (path, body) => api(path, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

let META = null, WALL = [], TIMELINE = null, ALBUM_ITEMS = {}, CMT_CACHE = {}, READY = false;

async function boot() {
  try {
    const [meta, list, wall, timeline] = await Promise.all([
      api('/api/meta'), api('/api/artworks?limit=300'), api('/api/wall'), api('/api/timeline'),
    ]);
    META = meta; WALL = wall; TIMELINE = timeline;
    ARTS = list.items;
    TOTAL = ARTS.length;
    YEARS = [...new Set(ARTS.map(a => a.year))].sort();
    if (meta.themes.length) THEMES = meta.themes;
    if (meta.mediums.length) MEDIUMS = meta.mediums;
    if (meta.colors.length) COLORS = meta.colors;
    ALBUMS = meta.albums;
    await Promise.all(ALBUMS.map(async (a, i) => {
      try { ALBUM_ITEMS[i] = (await api('/api/albums/' + a.id)).items; } catch { ALBUM_ITEMS[i] = []; }
    }));
    renderHomeReal();
    renderTimelineReal();
    bindFiltersReal();
    renderGallery();
    renderAlbumsReal();
    renderArtistReal();
    renderWallReal();
    updateFavN();
    READY = true;
    const m = location.search.match(/art=(\d+)/);
    if (m) openLb(Number(m[1]));
    document.title = `小小画家 · 线上画展（${TOTAL} 幅作品）`;
  } catch (e) {
    console.error('[gallery] 数据加载失败，使用演示数据', e);
    toast('暂时连不上展馆数据，请稍后再试');
  }
}

/* ---------- 首页 ---------- */
function renderHomeReal() {
  const today = META.today || [...ARTS].sort((a, b) => b.likes - a.likes)[0];
  if (!today) return;
  el('#todayFrame').innerHTML = `<img src="${today.uri}" alt="${esc(today.title)}" onclick="openLb(${today.id})">`;
  el('#todayTitle').textContent = today.title;
  el('#todaySub').innerHTML = `${today.dateLabel} · ${today.medium}${today.quote ? `　|　「${esc(today.quote.slice(0, 14))}…」` : ''}`;
  el('#stats').innerHTML = [
    [TOTAL, '幅画作'], ['1', '位小画家'], [YEARS.length, '横跨的年头'], [META.stats.likes, '收到的小红花'],
  ].map(x => `<div class="stat"><div class="n">${x[0]}</div><div class="l">${x[1]}</div></div>`).join('');
  const latest = [...ARTS].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 6);
  el('#latest').innerHTML = latest.map(a => cardHTML(a, { isNew: true })).join('');
  const pop = [...ARTS].sort((a, b) => b.likes - a.likes).slice(0, 6);
  el('#popular').innerHTML = pop.map((a, i) => cardHTML(a, { rank: i + 1 })).join('');
  bindCards(el('#latest')); bindCards(el('#popular')); bindCards(el('#todayFrame'));
}

/* ---------- 成长时间轴 ---------- */
function renderTimelineReal() {
  const groups = TIMELINE.groups || [];
  el('#yearJump').innerHTML = groups.map(g => `<button data-y="${g.year}">${g.label}</button>`).join('') + `<button data-y="all" class="on">全部</button>`;
  el('#yearJump').querySelectorAll('button').forEach(b => b.onclick = () => {
    el('#yearJump').querySelectorAll('button').forEach(x => x.classList.remove('on')); b.classList.add('on');
    const y = b.dataset.y;
    document.querySelectorAll('.year-group').forEach(g => g.style.display = (y === 'all' || g.dataset.y === y) ? '' : 'none');
    if (y !== 'all') document.querySelector(`.year-group[data-y="${y}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  const ms = {};
  (META.artist?.milestones || []).forEach(m => { (ms[m.year] = ms[m.year] || []).push('✦ ' + m.text); });
  el('#timelineBox').innerHTML = groups.map(g => {
    const list = g.items || [];
    if (!list.length) return '';
    const medium = list[0].medium || '';
    return `<div class="year-group" data-y="${g.year}">
      <div class="year-h"><b>${g.label}</b><span>${g.age ? `约 ${g.age} 岁 · ` : ''}这一年 ${list.length} 张</span><span class="mini">${esc(medium)} / ${esc(list[list.length - 1].medium || medium)}</span></div>
      ${(ms[g.year] || []).map(m => `<div class="milestone">${esc(m)}</div>`).join('')}
      <div class="year-row">${list.map(a => cardHTML(a)).join('')}</div></div>`;
  }).join('');
  bindCards(el('#timelineBox'));
}

/* ---------- 画廊筛选器（用真实字典重绘并绑定） ---------- */
function bindFiltersReal() {
  el('#fYear').innerHTML = fbtn(YEARS, 'year', v => v);
  el('#fTheme').innerHTML = fbtn(THEMES, 'theme', v => v);
  el('#fMedium').innerHTML = fbtn(MEDIUMS, 'medium', v => v);
  el('#fColor').innerHTML = COLORS.map(c => `<button class="dot ${S.filters.color === c.k ? 'on' : ''}" data-k="color" data-v="${c.k}" style="background:${c.hex}" title="${c.n}"></button>`).join('');
  document.querySelectorAll('.fbtn[data-k],.dot[data-k]').forEach(b => b.onclick = () => {
    const k = b.dataset.k, v = b.dataset.v;
    if (k === 'color') S.filters[k] = S.filters[k] === v ? '' : v;
    else S.filters[k] = String(S.filters[k]) === String(v) ? '' : (k === 'year' ? Number(v) : v);
    S.favOnly = false; S.limit = 24;
    document.querySelectorAll(`[data-k="${k}"]`).forEach(x => x.classList.toggle('on', String(x.dataset.v) === String(S.filters[k])));
    renderGallery();
  });
}

/* ---------- 画册 ---------- */
function renderAlbumsReal() {
  el('#albumList').innerHTML = ALBUMS.map((a, i) => {
    const items = ALBUM_ITEMS[i] || [], cover = items[0]?.uri || '/assets/placeholder.svg';
    return `<div class="album" onclick="openReader(${i})">
      <div class="cov"><img src="${cover}"><span class="cnt">${a.count || items.length} 张作品</span></div>
      <div class="txt"><h3>${esc(a.title)}</h3><p>${esc(a.subtitle || '')}<br>${esc(a.foreword || '')}</p><div class="tagline">📖 点开翻页看展 →</div></div></div>`;
  }).join('');
}
openReader = function (i) {
  RD.i = i; RD.page = 0;
  el('#reader').classList.add('on'); document.body.style.overflow = 'hidden'; renderRd();
};
rdLen = () => (ALBUM_ITEMS[RD.i] || []).length + 2;
renderRd = function () {
  const a = ALBUMS[RD.i], items = ALBUM_ITEMS[RD.i] || [], n = items.length + 2, p = RD.page;
  el('#rdTitle').textContent = `${a.title}　·　${p + 1} / ${n}`;
  el('#rdDots').innerHTML = Array.from({ length: n }, (_, k) => `<i class="${k === p ? 'on' : ''}"></i>`).join('');
  const cap = el('#rdCap'), img = el('#rdImg');
  if (p === 0) { cap.innerHTML = `<h3>${esc(a.title)}</h3><p>${esc(a.subtitle || '')}</p><p style="margin-top:12px">${esc(a.foreword || '')}</p>`; img.src = items[0]?.uri || '/assets/placeholder.svg'; img.style.opacity = '.85'; }
  else if (p === n - 1) { cap.innerHTML = `<h3>尾声</h3><p>谢谢你看到这里。<br>画还会一张张多起来，展也会一直办下去。<br><br>—— 馆长</p>`; img.src = items[items.length - 1]?.uri || '/assets/placeholder.svg'; img.style.opacity = '.5'; }
  else { const pick = items[p - 1]; cap.innerHTML = `<h3>${esc(pick.title)}</h3><p>${esc(pick.dateLabel)} · ${esc(pick.medium)}</p>${pick.caption ? `<p style="margin-top:14px;font-size:12px">${esc(pick.caption)}</p>` : pick.quote ? `<p style="margin-top:14px;font-size:12px">「${esc(pick.quote)}」</p>` : ''}`; img.src = pick.uri; img.style.opacity = '1'; }
};

/* ---------- 小画家主页 / 可视化 / 时光机 ---------- */
function renderArtistReal() {
  el('#avatarBox').innerHTML = `<img src="${ARTS[0]?.uri || '/assets/placeholder.svg'}">`;
  const st = META.stats;
  el('#artistStats').innerHTML = [[TOTAL, '幅作品'], [st.years, '年坚持'], [st.likes, '朵小红花'], [st.stickers, '枚贴纸'], [st.comments, '条寄语']]
    .map(x => `<div><b>${x[0]}</b><span>${x[1]}</span></div>`).join('');
  const bars = META.viz.yearBars;
  const maxN = Math.max(1, ...bars.map(b => b.n));
  el('#yearBars').innerHTML = bars.map((b, i) => `<div class="b"><i style="height:${Math.max(8, b.n / maxN * 100)}%;background:${COLORS[i % COLORS.length].hex}"></i><span>${String(b.year).slice(2)} · ${b.n}</span></div>`).join('');
  const cs = META.viz.colorStack;
  el('#colorStack').innerHTML = bars.map(b => {
    const list = cs.filter(c => c.year === b.year), sum = list.reduce((s, c) => s + c.n, 0) || 1;
    return `<div class="cr"><span style="width:34px">${String(b.year).slice(2)}</span><span class="seg2">${COLORS.map(c => {
      const n = list.find(x => x.k === c.k)?.n || 0;
      return `<i style="width:${n / sum * 100}%;background:${c.hex}"></i>`;
    }).join('')}</span></div>`;
  }).join('');
  const cloud = META.viz.themeCloud;
  const cMax = Math.max(1, ...cloud.map(c => c.n));
  el('#cloud').innerHTML = cloud.map((c, i) => `<span style="background:${COLORS[i % COLORS.length].hex}33;color:var(--ink);font-size:${11 + c.n / cMax * 7}px">${esc(c.name)}</span>`).join('');
  const top = [...ARTS].sort((a, b) => b.comments - a.comments)[0];
  el('#encourage').innerHTML = `共收到 <b style="color:var(--red)">${st.likes}</b> 朵小红花、<b style="color:var(--red)">${st.stickers}</b> 枚贴纸和 <b style="color:var(--red)">${st.comments}</b> 条认真写下的寄语。<br>最常用的鼓励是「🌈 好会配色」和「🦕 想象力满分」。<br>被留言最多的画是《${esc(top?.title || '—')}》。`;
  el('#milestones').innerHTML = (META.artist?.milestones || []).map(m => `<span class="pill" style="background:#FFF0D6;color:#996F16">${esc(m.text)}</span>`).join('');
  const tt = cloud.slice(0, 6).map(c => c.name);
  el('#tmThemes').innerHTML = tt.map(t => `<button class="fbtn ${t === tt[0] ? 'on' : ''}" data-t="${esc(t)}">${esc(t)}</button>`).join('');
  el('#tmThemes').querySelectorAll('button').forEach(b => b.onclick = () => {
    el('#tmThemes').querySelectorAll('button').forEach(x => x.classList.remove('on')); b.classList.add('on');
    window.tmLoad(b.dataset.t);
  });
  window.tmLoad = t => {
    const l = ARTS.filter(a => a.theme === t).sort((a, b) => a.year - b.year);
    if (l.length < 2) { toast('这个主题还不够对比，换一个试试'); return; }
    const old = l[0], nw = l[l.length - 1];
    el('#cmpOld').src = old.uri; el('#cmpNew').src = nw.uri;
    el('#cmpLblOld').textContent = `${old.year} · ${old.age || '约 ' + (old.year - 2015) + ' 岁'}`;
    el('#cmpLblNew').textContent = `${nw.year} · ${nw.age || '约 ' + (nw.year - 2015) + ' 岁'}`;
  };
  if (tt[0]) window.tmLoad(tt[0]);
}

/* ---------- 寄语墙 ---------- */
function renderWallReal() {
  const bgs = ['#FFF3D6', '#EAF3E7', '#FDE9EC', '#E8F0FA', '#F3EAFA', '#FFF0E2'];
  const list = WALL.map((n, i) => ({ w: n.who, r: n.role, t: n.text, to: n.to, bg: bgs[i % bgs.length], rot: -2 + ((i * 7) % 5) }));
  S.localCmts.forEach(c => list.unshift({ w: c.w, r: c.r, t: c.t, to: byId(c.id)?.title || '一幅画', bg: '#F1EDE5', rot: 1, pending: true }));
  el('#wallBox').innerHTML = (list.length ? list : [{ w: '馆长', r: '家人', t: '欢迎来逛展，留下一句想说的话吧。', to: '整个展馆', bg: bgs[0], rot: 0 }])
    .map(n => `<div class="note" style="background:${n.bg};--rot:${n.rot}deg">${n.pending ? '<span style="font-size:10px;opacity:.6">⏳ 待审核（仅自己可见）</span><br>' : ''}${esc(n.t)}<div class="to">→ 送给《${esc(n.to)}》</div><div class="who"><span>${esc(n.w)} · ${esc(n.r)}</span><span>♡</span></div></div>`).join('');
}

/* ---------- 灯箱：加载真实审核通过的留言 ---------- */
const _openLb0 = openLb;
openLb = function (id) {
  _openLb0(id);
  if (READY) loadComments(id);
};
async function loadComments(id) {
  if (CMT_CACHE[id]) { if (S.cur === id) renderLb(); return; }
  try {
    CMT_CACHE[id] = await api(`/api/artworks/${id}/comments`);
    if (S.cur === id && el('#lb').classList.contains('on')) renderLb();
  } catch (e) { /* 留言加载失败不影响看画 */ }
}

/* ---------- 互动：真实写入后端 ---------- */
doLike = async function () {
  const a = byId(S.cur), b = el('#likeBtn'); if (!a) return;
  try {
    const d = await post('/api/interactions', { type: 'like', target_id: a.id, toggle: true });
    if (d.toggled === 'off') S.liked = S.liked.filter(x => x !== a.id);
    else {
      S.liked.push(a.id);
      const r = b.getBoundingClientRect();
      for (let i = 0; i < 5; i++) {
        const f = document.createElement('div'); f.className = 'float'; f.textContent = '🌸';
        f.style.left = (r.left + r.width / 2 + (Math.random() * 80 - 40)) + 'px'; f.style.top = (r.top - 10) + 'px';
        f.style.animationDelay = (i * .08) + 's'; document.body.appendChild(f); setTimeout(() => f.remove(), 1400);
      }
      toast('小红花送到啦 🌸');
    }
    a.likes = d.like_count; save('little_liked', S.liked);
    el('#likeN').textContent = a.likes; b.classList.toggle('active', S.liked.includes(a.id));
  } catch (e) { toast(e.message); }
};

doStamp = async function (i) {
  const a = byId(S.cur), st = STICKERS[i]; if (!a || !st) return;
  try {
    const d = await post('/api/interactions', { type: 'sticker', target_id: a.id, sticker_code: st.e, actor_name: '', actor_role: '朋友' });
    a.stickers = d.sticker_count;
    const arr = S.stamped[a.id] || [];
    if (arr.length >= 8) { toast('这张画已经盖满贴纸啦～'); return; }
    arr.push({ e: st.e, x: 8 + Math.random() * 76, y: 8 + Math.random() * 70, rot: -25 + Math.random() * 50 });
    S.stamped[a.id] = arr; save('little_stamped', S.stamped);
    const el2 = document.createElement('div'); el2.className = 'stamped'; el2.textContent = st.e;
    el2.style.setProperty('--rot', arr[arr.length - 1].rot + 'deg'); el2.style.left = arr[arr.length - 1].x + '%'; el2.style.top = arr[arr.length - 1].y + '%';
    el('#lbLeft').appendChild(el2); toast(`「${st.n}」盖好啦！`);
  } catch (e) { toast(e.message); }
};

submitCmt = async function () {
  const t = el('#cText').value.trim(); if (!t) { toast('先写点什么吧 🖍️'); return; }
  try {
    await post('/api/interactions', {
      type: 'comment', target_id: S.cur,
      actor_name: el('#cName').value.trim() || '一位路过的大朋友', actor_role: el('#cRole').value, content: t.slice(0, 200),
    });
    S.localCmts.push({ id: S.cur, w: el('#cName').value.trim() || '一位路过的大朋友', r: el('#cRole').value, t: t.slice(0, 200) });
    save('little_cmts', S.localCmts);
    el('#cText').value = '';
    renderLb(); renderWallReal();
    toast('已提交，馆长审核通过后就会贴上寄语墙 ✉');
  } catch (e) { toast(e.message); }
};

toggleFav = function () {
  const a = byId(S.cur), i = S.favs.indexOf(a.id);
  if (i >= 0) { S.favs.splice(i, 1); toast('已取消收藏'); }
  else { S.favs.push(a.id); toast('已放进「我的喜欢」♥'); post('/api/interactions', { type: 'favorite', target_id: a.id, toggle: true }).catch(() => {}); }
  save('little_favs', S.favs); updateFavN();
  el('#favInLb').textContent = S.favs.includes(a.id) ? '♥ 已收藏' : '♡ 收藏';
  el('#favInLb').classList.toggle('active', S.favs.includes(a.id));
};

function shareCurrent() {
  const id = S.cur;
  const url = location.origin + '/?art=' + id;
  navigator.clipboard?.writeText(url).catch(() => {});
  post('/api/shares/' + id, {}).catch(() => {});
  toast('🔗 作品链接已复制，可以发给家人朋友啦');
}

boot();
