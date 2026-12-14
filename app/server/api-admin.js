// 后台管理 API：JWT 鉴权由 index.js 统一拦截，handler 内用 req.user
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { CFG, PATHS } from './config.js';
import { q, setting, setSetting, logOp, toArt, ARTIST, sortKey, displayDate, syncTags, ageAt } from './db.js';
import { verifyPassword, hashPassword, signToken } from './auth.js';
import { ok, fail, readJson, streamToFile, json } from './http.js';
import { enqueue, saveDerived, derivedReady, sharpAvailable, getSharp } from './image.js';

const PUB = "status='published'";
const ALLOWED_SETTINGS = ['interaction_master', 'comment_pre_audit', 'watermark_enabled', 'face_blur_enabled',
  'webp_quality', 'capacity_alert_ratio', 'today_artwork_id', 'weekly_rotation', 'media_base_url'];

function art(id) { return q.get('SELECT * FROM artwork WHERE id=?', Number(id) || 0); }
function needArt(res, id) { const a = art(id); if (!a) fail(res, '作品不存在', 404); return a; }

export const adminRoutes = [
  // ---------- 登录（唯一无需 JWT 的后台接口） ----------
  ['POST /api/admin/login', async ({ req, res }, skipAuth) => {
    let b; try { b = await readJson(req); } catch (e) { return fail(res, e.message, 400); }
    const u = q.get('SELECT * FROM user WHERE username=? AND status=\'active\'', String(b.username || '').trim());
    if (!u || !verifyPassword(b.password || '', u.password_hash)) {
      logOp(u?.id || null, 'login', b.username || '', null, 'failed');
      return fail(res, '账号或密码不正确', 401);
    }
    q.run(`UPDATE user SET last_login_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`, u.id);
    logOp(u.id, 'login', u.username);
    const token = signToken({ uid: u.id, role: u.role });
    res.setHeader('Set-Cookie', `gtoken=${token}; Path=/; Max-Age=${CFG.tokenTtl}; HttpOnly; SameSite=Lax${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
    ok(res, { token, user: { id: u.id, username: u.username, role: u.role, displayName: u.display_name } });
  }, { noAuth: true }],

  ['GET /api/admin/me', ({ req, res }) => ok(res, req.user)],
  ['POST /api/admin/password', async ({ req, res }) => {
    const b = await readJson(req);
    const u = q.get('SELECT * FROM user WHERE id=?', req.user.id);
    if (!verifyPassword(b.old || '', u.password_hash)) return fail(res, '原密码不正确', 400);
    if (String(b.next || '').length < 8) return fail(res, '新密码至少 8 位', 400);
    q.run('UPDATE user SET password_hash=? WHERE id=?', hashPassword(b.next), u.id);
    logOp(u.id, 'change_password', u.username);
    ok(res, { changed: true });
  }],

  // ---------- 数据看板 ----------
  ['GET /api/admin/dashboard', ({ res }) => {
    const c = q.get(`SELECT
      (SELECT count(*) FROM artwork) total,
      (SELECT count(*) FROM artwork WHERE status='published') published,
      (SELECT count(*) FROM artwork WHERE status='draft') draft,
      (SELECT count(*) FROM artwork WHERE status='pending') pending,
      (SELECT count(*) FROM interaction WHERE status='pending') audit,
      (SELECT count(*) FROM v_undated) undated,
      (SELECT count(*) FROM image_job WHERE status IN ('pending','doing')) jobs,
      (SELECT coalesce(sum(like_count+sticker_count+comment_count),0) FROM artwork) interactions,
      (SELECT count(*) FROM artwork WHERE created_at >= date('now','-30 day')) monthNew`);
    const trend = q.all(`SELECT date(created_at) d, count(*) n FROM interaction
                         WHERE created_at >= date('now','-7 day') GROUP BY d ORDER BY d`);
    const top = q.all(`SELECT id,title,like_count,sticker_count,comment_count FROM artwork WHERE ${PUB}
                       ORDER BY (like_count*2+sticker_count+comment_count) DESC LIMIT 5`);
    const recent = q.all(`SELECT id,title,status,display_date,created_at FROM artwork ORDER BY created_at DESC LIMIT 6`);
    const todos = [];
    if (c.audit) todos.push({ text: `${c.audit} 条留言等待审核`, action: '去审核', view: 'audit' });
    if (c.draft) todos.push({ text: `${c.draft} 张照片还在「待整理」草稿池`, action: '继续整理', view: 'upload' });
    if (c.undated) todos.push({ text: `${c.undated} 件作品待补录创作时间`, action: '去补全', view: 'dates' });
    ok(res, { ...c, trend, top, recent, todos, sharp: sharpAvailable(), scale: '一位孩子 · 每年约 30 张' });
  }],

  // ---------- 拍摄批次 ----------
  ['GET /api/admin/batches', ({ res }) => ok(res, q.all(`SELECT b.*, (SELECT count(*) FROM artwork a WHERE a.batch_id=b.id) cnt
                                                          FROM batch b ORDER BY b.id DESC LIMIT 50`))],
  ['POST /api/admin/batches', async ({ req, res }) => {
    const b = await readJson(req);
    const r = q.run('INSERT INTO batch(name,shot_at,device,operator_id,prefill) VALUES(?,?,?,?,?)',
      String(b.name || '未命名批次').slice(0, 80), b.shot_at || null, b.device || null, req.user.id,
      JSON.stringify(b.prefill || {}));
    logOp(req.user.id, 'batch.create', String(r.lastInsertRowid), b.name);
    ok(res, { id: Number(r.lastInsertRowid) });
  }],

  // ---------- 流式上传原图（body 为 raw image，元数据走 query） ----------
  ['POST /api/admin/upload', async ({ req, res }) => {
    const u = new URL(req.url, 'http://x'); const g = k => (u.searchParams.get(k) || '').trim();
    const filename = path.basename(g('filename') || 'photo.jpg').replace(/[^\w.\-()\u4e00-\u9fa5]/g, '_');
    const ext = (path.extname(filename).toLowerCase().match(/\.(jpe?g|png|webp|heic|tiff?|bmp)$/) || ['.jpg'])[0];
    const id = crypto.randomBytes(8).toString('hex');
    const rel = `${new Date().toISOString().slice(0, 7).replace('-', '')}/${id}${ext === '.jpg' ? '.jpg' : ext}`;
    const dest = path.join(PATHS.original, rel);
    let written;
    try { written = await streamToFile(req, dest, CFG.maxUploadBytes); }
    catch (e) { return fail(res, e.message || '上传失败', e.status || 500); }
    if (written.size < 100) { try { fs.unlinkSync(dest); } catch {} return fail(res, '文件内容为空', 400); }

    const year = Number(g('year')) || new Date().getFullYear();
    const precision = g('precision') || 'year';
    const undated = g('undated') === '1' || g('year') === '';
    const month = Number(g('month')) || null, day = Number(g('day')) || null;
    const dp = undated ? '' : displayDate(year, month, day, precision);
    const a = q.run(`INSERT INTO artwork(title,artist_id,batch_id,year,month,day,date_precision,sort_key,
        display_date,age_at_creation,original_path,medium,theme,story_text,child_quote,status,created_by,
        dominant_color_key,shot_at,shot_device)
      VALUES(?,1,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      (g('title') || filename.replace(/\.[^.]+$/, '')).slice(0, 80),
      Number(g('batch_id')) || null, year, month, day, precision,
      sortKey(year, month, day, precision), dp, ageAt(ARTIST(), year, month), rel,
      g('medium') || null, g('theme') || null, g('story') || null, g('quote') || null,
      g('status') === 'published' ? 'published' : 'draft', req.user.id,
      g('color') || null, g('shot_at') || null, g('device') || null);
    const artworkId = Number(a.lastInsertRowid);
    if (g('theme')) syncTags(artworkId, [g('theme')]);
    const jobId = enqueue(artworkId);
    logOp(req.user.id, 'artwork.upload', String(artworkId), { filename, bytes: written.size });
    ok(res, { id: artworkId, jobId: Number(jobId), original: rel, bytes: written.size,
      needClientDerived: !sharpAvailable(), filename });
  }],

  // ---------- 前端 Canvas 生成的派生图落盘（零依赖部署路径） ----------
  ['POST /api/admin/derived/:id', async ({ req, res, params }) => {
    const a = needArt(res, params.id); if (!a) return;
    const kind = String(req.headers['x-gallery-kind'] || 'view');
    const buf = await readJsonRaw(req);
    try { saveDerived(a.id, kind, buf); }
    catch (e) { return fail(res, e.message, 400); }
    if (derivedReady(a.id)) {
      q.run(`UPDATE image_job SET status='done', finished_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
             WHERE artwork_id=? AND status IN ('pending','doing')`, a.id);
    }
    ok(res, { kind, bytes: buf.length, ready: derivedReady(a.id) });
  }],
  ['PATCH /api/admin/artworks/:id/media', async ({ req, res, params }) => {
    const a = needArt(res, params.id); if (!a) return;
    const b = await readJson(req);
    q.run(`UPDATE artwork SET lqip=?, dominant_color_key=?, dominant_colors=?, width=?, height=?,
           updated_by=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`,
      b.lqip || null, b.color || null, JSON.stringify(b.colors || []),
      b.width || null, b.height || null, req.user.id, a.id);
    ok(res, { updated: true });
  }],
  ['GET /api/admin/jobs', ({ res }) => ok(res, {
    sharp: sharpAvailable(),
    jobs: q.all(`SELECT j.*, a.title FROM image_job j JOIN artwork a ON a.id=j.artwork_id
                 ORDER BY j.id DESC LIMIT 30`),
    counts: q.all('SELECT status, count(*) n FROM image_job GROUP BY status'),
  })],

  // ---------- 作品库 ----------
  ['GET /api/admin/artworks', ({ req, res }) => {
    const u = new URL(req.url, 'http://x'); const g = k => (u.searchParams.get(k) || '').trim();
    const where = ['1=1'], p = [];
    if (g('status')) { where.push('status=?'); p.push(g('status')); }
    if (g('year')) { where.push('year=?'); p.push(Number(g('year'))); }
    if (g('batch')) { where.push('batch_id=?'); p.push(Number(g('batch'))); }
    if (g('undated') === '1') where.push(`id IN (SELECT id FROM v_undated)`);
    if (g('q')) { where.push(`(title LIKE ? OR coalesce(tag_text,'') LIKE ?)`); p.push(`%${g('q')}%`, `%${g('q')}%`); }
    const w = where.join(' AND ');
    const total = q.get(`SELECT count(*) n FROM artwork WHERE ${w}`, ...p).n;
    const limit = Math.min(Number(g('limit')) || 40, 200), offset = Math.max(Number(g('offset')) || 0, 0);
    const rows = q.all(`SELECT * FROM artwork WHERE ${w} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`, ...p, limit, offset);
    ok(res, { items: rows.map(r => toArt(r, ARTIST())), total, limit, offset });
  }],
  ['GET /api/admin/artworks/:id', ({ res, params }) => {
    const a = needArt(res, params.id); if (!a) return;
    const out = toArt(a, ARTIST());
    ok(res, { ...out, raw: { batch_id: a.batch_id, story_text: a.story_text, child_quote: a.child_quote,
      edit_params: a.edit_params, original_path: a.original_path, watermark: a.watermark,
      allow_interaction: a.allow_interaction, has_face: a.has_face } });
  }],
  ['PATCH /api/admin/artworks/:id', async ({ req, res, params }) => {
    const a = needArt(res, params.id); if (!a) return;
    const b = await readJson(req);
    const map = { title: 'title', medium: 'medium', theme: 'theme', story_text: 'story_text',
      child_quote: 'child_quote', status: 'status', display_date: 'display_date', year: 'year',
      month: 'month', day: 'day', date_precision: 'date_precision', is_featured: 'is_featured',
      allow_interaction: 'allow_interaction', watermark: 'watermark', has_face: 'has_face',
      edit_params: 'edit_params', dominant_color_key: 'dominant_color_key', milestone: 'milestone' };
    const sets = [], p = [];
    for (const [k, col] of Object.entries(map)) {
      if (b[k] === undefined) continue;
      let v = b[k];
      if (['is_featured', 'allow_interaction', 'watermark', 'has_face'].includes(k)) v = v ? 1 : 0;
      if (k === 'edit_params') v = JSON.stringify(v || {});
      if (k === 'status' && !['draft', 'pending', 'published', 'archived'].includes(v)) continue;
      sets.push(`${col}=?`); p.push(v ?? null);
    }
    if (b.year !== undefined || b.date_precision !== undefined || b.month !== undefined) {
      const y = b.year ?? a.year, m = b.month ?? a.month, d = b.day ?? a.day, pr = b.date_precision ?? a.date_precision;
      sets.push('sort_key=?'); p.push(sortKey(y, m, d, pr));
    }
    if (b.status === 'published') { sets.push(`published_at=coalesce(published_at, strftime('%Y-%m-%dT%H:%M:%fZ','now'))`); }
    if (sets.length) {
      sets.push(`updated_by=?`, `updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')`); p.push(req.user.id, a.id);
      q.run(`UPDATE artwork SET ${sets.join(',')} WHERE id=?`, ...p);
    }
    if (b.tags !== undefined) syncTags(a.id, b.tags);
    else if (b.theme !== undefined && b.theme) syncTags(a.id, [b.theme]);
    logOp(req.user.id, 'artwork.update', String(a.id), b);
    ok(res, toArt(art(a.id), ARTIST()));
  }],
  ['DELETE /api/admin/artworks/:id', ({ req, res, params }) => {
    const a = needArt(res, params.id); if (!a) return;
    q.run(`UPDATE artwork SET status='archived', updated_by=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`, req.user.id, a.id);
    logOp(req.user.id, 'artwork.archive', String(a.id), a.title);
    ok(res, { archived: true });
  }],
  ['POST /api/admin/artworks/bulk', async ({ req, res }) => {
    const b = await readJson(req);
    const ids = (b.ids || []).map(Number).filter(Boolean).slice(0, 200);
    if (!ids.length) return fail(res, '未选择作品', 400);
    const ph = ids.map(() => '?').join(',');
    let changed = 0;
    if (b.action === 'publish') {
      changed = q.run(`UPDATE artwork SET status='published', published_at=coalesce(published_at,strftime('%Y-%m-%dT%H:%M:%fZ','now')) WHERE id IN (${ph})`, ...ids).changes;
    } else if (b.action === 'draft' || b.action === 'archive') {
      const st = b.action === 'draft' ? 'draft' : 'archived';
      changed = q.run(`UPDATE artwork SET status=? WHERE id IN (${ph})`, st, ...ids).changes;
    } else if (b.action === 'medium' || b.action === 'theme') {
      const col = b.action === 'medium' ? 'medium' : 'theme';
      changed = q.run(`UPDATE artwork SET ${col}=? WHERE id IN (${ph})`, String(b.value || '').slice(0, 30) || null, ...ids).changes;
      if (col === 'theme') ids.forEach(id => syncTags(id, [b.value || '']));
    } else if (b.action === 'delete') {
      changed = q.run(`UPDATE artwork SET status='archived' WHERE id IN (${ph})`, ...ids).changes;
    } else return fail(res, '不支持的批量操作', 400);
    logOp(req.user.id, 'artwork.bulk', b.action, { ids, changed });
    ok(res, { changed });
  }],

  // ---------- FR-B-35 创作时间补全工作台 ----------
  ['GET /api/admin/artworks/undated', ({ res }) => {
    const artist = ARTIST();
    const rows = q.all(`SELECT a.*, b.name batch_name FROM artwork a LEFT JOIN batch b ON b.id=a.batch_id
                        WHERE a.id IN (SELECT id FROM v_undated) ORDER BY coalesce(a.batch_id,99999), a.id`);
    ok(res, rows.map(r => ({ ...toArt(r, artist), batchId: r.batch_id, batchName: r.batch_name || '未分批',
      vague: !!r.display_date, suggested: r.shot_at ? `约 ${String(r.shot_at).slice(0, 4)} 年（按拍摄日期推断）` : '（无推断线索）' })));
  }],
  ['POST /api/admin/artworks/infer-dates', ({ res }) => {
    const rows = q.all(`SELECT a.id, a.shot_at, b.shot_at bshot, b.name bname FROM artwork a
                        LEFT JOIN batch b ON b.id=a.batch_id WHERE a.id IN (SELECT id FROM v_undated)`);
    ok(res, rows.map(r => ({ id: r.id, suggest: (r.shot_at || r.bshot)
      ? `约 ${String(r.shot_at || r.bshot).slice(0, 4)} 年（按拍摄日期推断，需人工确认）` : '（无推断线索）' })));
  }],
  ['POST /api/admin/artworks/date-batch', async ({ req, res }) => {
    const b = await readJson(req);
    const ids = (b.ids || []).map(Number).filter(Boolean).slice(0, 200);
    if (!ids.length) return fail(res, '未选择作品', 400);
    const year = Number(b.year) || new Date().getFullYear();
    const precision = ['day', 'month', 'season', 'year', 'approx'].includes(b.precision) ? b.precision : 'year';
    const seasonMonth = { 春: 4, 夏: 7, 秋: 10, 冬: 1 };
    const month = Number(b.month) || seasonMonth[b.season] || null;
    const day = Number(b.day) || null;
    const label = String(b.display_date || '').trim() || displayDate(year, month, day, precision);
    const sk = sortKey(year, month, day, precision);
    const ph = ids.map(() => '?').join(',');
    const changed = q.run(`UPDATE artwork SET year=?, month=?, day=?, date_precision=?, sort_key=?,
      display_date=?, age_at_creation=?, date_reviewed=1, updated_by=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE id IN (${ph})`, year, month, day, precision, sk, label, ageAt(ARTIST(), year, month), req.user.id, ...ids).changes;
    logOp(req.user.id, 'artwork.date_batch', label, { ids, precision, year });
    ok(res, { changed, label, sortKey: sk, message: `已补录 ${changed} 件为「${label}」，时间轴与时光机已即时刷新` });
  }],

  // ---------- 互动审核 ----------
  ['GET /api/admin/interactions', ({ req, res }) => {
    const u = new URL(req.url, 'http://x');
    const st = (u.searchParams.get('status') || 'pending').trim();
    const rows = q.all(`SELECT i.*, a.title artwork_title FROM interaction i LEFT JOIN artwork a ON a.id=i.target_id
                        WHERE i.status=? ORDER BY i.created_at DESC LIMIT 100`, st);
    ok(res, rows.map(r => ({ id: r.id, type: r.type, targetId: r.target_id, artworkTitle: r.artwork_title,
      who: r.actor_name, role: r.actor_role, content: r.content, stickerCode: r.sticker_code,
      status: r.status, createdAt: r.created_at })));
  }],
  ['POST /api/admin/interactions/:id/review', async ({ req, res, params }) => {
    const b = await readJson(req);
    const status = b.status === 'approved' ? 'approved' : 'rejected';
    const r = q.get('SELECT * FROM interaction WHERE id=?', Number(params.id) || 0);
    if (!r) return fail(res, '记录不存在', 404);
    if (r.status !== 'pending') return fail(res, '已审核过了', 400);
    q.run(`UPDATE interaction SET status=?, reviewed_by=?, reviewed_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`,
      status, req.user.id, r.id);
    if (status === 'approved' && r.type === 'comment')
      q.run('UPDATE artwork SET comment_count=comment_count+1 WHERE id=?', r.target_id);
    logOp(req.user.id, 'interaction.review', String(r.id), { status, type: r.type });
    ok(res, { status, id: r.id });
  }],

  // ---------- 画册 / 策展器 ----------
  ['GET /api/admin/albums', ({ res }) => ok(res, q.all(`SELECT al.*, (SELECT count(*) FROM album_item ai WHERE ai.album_id=al.id) cnt
                                                        FROM album al ORDER BY al.id DESC`))],
  ['POST /api/admin/albums', async ({ req, res }) => {
    const b = await readJson(req);
    const r = q.run(`INSERT INTO album(title,subtitle,foreword,status) VALUES(?,?,?,?)`,
      String(b.title || '新画册').slice(0, 80), b.subtitle || null, b.foreword || null,
      b.status === 'published' ? 'published' : 'draft');
    logOp(req.user.id, 'album.create', String(r.lastInsertRowid), b.title);
    ok(res, { id: Number(r.lastInsertRowid) });
  }],
  ['PATCH /api/admin/albums/:id', async ({ req, res, params }) => {
    const b = await readJson(req);
    const sets = [], p = [];
    for (const k of ['title', 'subtitle', 'foreword', 'status']) if (b[k] !== undefined) { sets.push(`${k}=?`); p.push(b[k]); }
    if (b.ids) {
      q.run('DELETE FROM album_item WHERE album_id=?', Number(params.id));
      b.ids.forEach((id, i) => q.run('INSERT OR IGNORE INTO album_item(album_id,artwork_id,sort_order) VALUES(?,?,?)', Number(params.id), Number(id), i));
    }
    if (sets.length) q.run(`UPDATE album SET ${sets.join(',')} WHERE id=?`, ...p, Number(params.id));
    ok(res, { updated: true });
  }],
  // ---------- 标签字典 ----------
  ['GET /api/admin/tags', ({ res }) => ok(res, q.all(`SELECT t.*, (SELECT count(*) FROM artwork_tag at WHERE at.tag_id=t.id) cnt
                                                      FROM tag t ORDER BY t.category, t.id`))],
  ['POST /api/admin/tags', async ({ req, res }) => {
    const b = await readJson(req);
    const r = q.run('INSERT OR IGNORE INTO tag(category,name,color) VALUES(?,?,?)',
      b.category || '主题', String(b.name || '').trim().slice(0, 30), b.color || null);
    logOp(req.user.id, 'tag.create', b.name);
    ok(res, { id: Number(r.lastInsertRowid) });
  }],

  // ---------- 小画家档案（唯一一份，不提供新增/切换） ----------
  ['GET /api/admin/artist', ({ res }) => {
    const a = ARTIST();
    ok(res, a ? { ...a, milestones: JSON.parse(a.milestones || '[]') } : null);
  }],
  ['PUT /api/admin/artist', async ({ req, res }) => {
    const b = await readJson(req);
    q.run(`UPDATE artist SET nickname=?, birth_month=?, bio=?, milestones=?,
           updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=1`,
      String(b.nickname || '小画家').slice(0, 20), b.birth_month || null, b.bio || null,
      JSON.stringify(b.milestones || []));
    logOp(req.user.id, 'artist.update', '1', { nickname: b.nickname });
    ok(res, { updated: true });
  }],

  // ---------- 系统设置（site_visibility 固定 public，不可改） ----------
  ['GET /api/admin/settings', ({ res }) => {
    const all = Object.fromEntries(q.all('SELECT key,value FROM setting').map(r => {
      try { return [r.key, JSON.parse(r.value)]; } catch { return [r.key, r.value]; }
    }));
    ok(res, { ...all, sharp: sharpAvailable(), version: '1.1.0', locked: ['site_visibility'] });
  }],
  ['PUT /api/admin/settings', async ({ req, res }) => {
    const b = await readJson(req); let n = 0;
    for (const [k, v] of Object.entries(b)) {
      if (!ALLOWED_SETTINGS.includes(k)) continue;
      setSetting(k, v); n++;
    }
    logOp(req.user.id, 'settings.update', null, b);
    ok(res, { changed: n });
  }],

  // ---------- 日志 / 元数据 CSV 导出（不含年度画册导出） ----------
  ['GET /api/admin/logs', ({ res }) => ok(res, q.all(`SELECT l.*, u.display_name FROM operation_log l
                                                      LEFT JOIN user u ON u.id=l.user_id ORDER BY l.id DESC LIMIT 100`))],
  ['GET /api/admin/export.csv', ({ res }) => {
    const rows = q.all(`SELECT id,title,year,month,day,date_precision,display_date,medium,theme,status,
                        like_count,sticker_count,comment_count,created_at FROM artwork ORDER BY year, sort_key`);
    const head = ['id', '标题', '创作年', '月', '日', '精度', '展示文案', '材质', '主题', '状态', '小红花', '贴纸', '留言', '录入时间'];
    const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = '\uFEFF' + [head.map(esc).join(','), ...rows.map(r => Object.values(r).map(esc).join(','))].join('\r\n');
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="artworks.csv"' });
    res.end(csv);
  }],
];

// 读取 raw body（派生图上传），限制 20MB
async function readJsonRaw(req) {
  const chunks = []; let size = 0;
  return new Promise((resolve, reject) => {
    req.on('data', c => { size += c.length; if (size > 20 * 1024 * 1024) { reject(Object.assign(new Error('派生图过大'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
