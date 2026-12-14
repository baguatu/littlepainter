// 前台公开 API：C1 完全公开 → 无鉴权、无访问控制，仅 vid 防刷
import { q, setting, toArt, ARTIST, logOp } from './db.js';
import { visitor } from './auth.js';
import { ok, fail, readJson } from './http.js';

const PUB = "status='published'";
const HEX = { red: '#F0715B', yellow: '#F5C443', green: '#7DBE7A', blue: '#6CA6DC', purple: '#A98BD1' };
const COLOR_NAMES = { red: '红橙', yellow: '明黄', green: '草绿', blue: '天蓝', purple: '紫粉' };
const BAD_WORDS = ['广告', '加微信', '扫码', '代购', '赌博', '博彩', '私聊', '联系方式'];

function artList(where, params, order, limit, offset) {
  const rows = q.all(`SELECT a.* FROM artwork a WHERE ${where} ${order} LIMIT ? OFFSET ?`, ...params, limit, offset);
  const artist = ARTIST();
  return rows.map(r => toArt(r, artist));
}

export const publicRoutes = [
  ['GET /api/health', ({ res }) => ok(res, { status: 'ok', time: new Date().toISOString() })],

  // ---------- 全站元数据（一次请求拿到筛选字典、档案、统计、画册、开关） ----------
  ['GET /api/meta', ({ res }) => {
    const artist = ARTIST();
    const years = q.all(`SELECT DISTINCT year FROM artwork WHERE ${PUB} ORDER BY year`).map(r => r.year);
    const themes = q.all(`SELECT DISTINCT theme FROM artwork WHERE ${PUB} AND theme IS NOT NULL AND theme<>'' ORDER BY theme`).map(r => r.theme);
    const mediums = q.all(`SELECT DISTINCT medium FROM artwork WHERE ${PUB} AND medium IS NOT NULL AND medium<>'' ORDER BY medium`).map(r => r.medium);
    const colorKeys = q.all(`SELECT DISTINCT dominant_color_key k, count(*) n FROM artwork WHERE ${PUB} AND dominant_color_key IS NOT NULL GROUP BY k ORDER BY n DESC`)
      .map(r => ({ k: r.k, n: COLOR_NAMES[r.k] || r.k, hex: HEX[r.k] || '#F5C443', count: r.n }));
    const s = q.get(`SELECT count(*) n, coalesce(sum(like_count),0) likes, coalesce(sum(sticker_count),0) stickers, coalesce(sum(comment_count),0) comments FROM artwork WHERE ${PUB}`);
    const albums = q.all(`SELECT al.*, (SELECT count(*) FROM album_item ai WHERE ai.album_id=al.id) cnt
                          FROM album al WHERE al.status='published' ORDER BY al.id DESC`);
    const todayId = setting('today_artwork_id', null);
    const today = todayId ? q.get(`SELECT * FROM artwork WHERE id=? AND ${PUB}`, todayId) : null;
    ok(res, {
      artist: artist ? {
        id: artist.id, nickname: artist.nickname, birthMonth: artist.birth_month,
        bio: artist.bio, milestones: JSON.parse(artist.milestones || '[]'),
      } : null,
      years, themes, mediums, colors: colorKeys,
      stats: { total: s.n, likes: s.likes, stickers: s.stickers, comments: s.comments, years: years.length, artists: 1 },
      albums: albums.map(a => ({ ...a, count: a.cnt })),
      today: today ? toArt(today, artist) : null,
      settings: {
        siteVisibility: 'public',
        interactionMaster: setting('interaction_master', true),
        commentPreAudit: setting('comment_pre_audit', true),
        mediaBaseUrl: setting('media_base_url', '/media'),
      },
      // 原型统计用：按主色调分布 / 年份分布 / 主题词频
      viz: {
        yearBars: q.all(`SELECT year, count(*) n FROM artwork WHERE ${PUB} GROUP BY year ORDER BY year`),
        colorStack: q.all(`SELECT year, dominant_color_key k, count(*) n FROM artwork WHERE ${PUB} AND dominant_color_key IS NOT NULL GROUP BY year, k ORDER BY year`),
        themeCloud: q.all(`SELECT theme name, count(*) n FROM artwork WHERE ${PUB} AND theme IS NOT NULL AND theme<>'' GROUP BY theme ORDER BY n DESC`),
      },
    });
  }],

  // ---------- 作品列表：筛选 / 搜索 / 排序 / 分页 ----------
  ['GET /api/artworks', ({ req, res }) => {
    const u = new URL(req.url, 'http://x');
    const g = k => (u.searchParams.get(k) || '').trim();
    const where = [PUB], p = [];
    if (g('year')) { where.push('a.year=?'); p.push(Number(g('year'))); }
    if (g('theme')) { where.push('a.theme=?'); p.push(g('theme')); }
    if (g('medium')) { where.push('a.medium=?'); p.push(g('medium')); }
    if (g('color')) { where.push('a.dominant_color_key=?'); p.push(g('color')); }
    const ids = g('ids');
    if (ids) {
      const list = ids.split(',').map(Number).filter(Boolean).slice(0, 300);
      where.push(`a.id IN (${list.map(() => '?').join(',') || 'NULL'})`); p.push(...list);
    }
    const kw = g('q');
    if (kw.length >= 3) {
      // trigram 中文子串检索（外部内容表）
      where.push(`a.id IN (SELECT rowid FROM artwork_fts WHERE artwork_fts MATCH ?)`); p.push(kw);
    } else if (kw) {
      // 1~2 字中文词：trigram 无法命中，回退 LIKE（约 270 件，<1ms）
      where.push(`(a.title||' '||coalesce(a.tag_text,'')||' '||coalesce(a.story_text,'')||' '||coalesce(a.medium,'')) LIKE ?`);
      p.push(`%${kw}%`);
    }
    const sort = g('sort') || 'created_desc';
    const order = ({
      created_desc: 'ORDER BY a.sort_key DESC, a.id DESC',
      created_asc: 'ORDER BY a.sort_key ASC, a.id ASC',
      hot: 'ORDER BY (a.like_count*2+a.sticker_count+a.comment_count) DESC, a.id DESC',
      random: 'ORDER BY (a.id * 1103515245 + 12345) % 997',
    })[sort] || 'ORDER BY a.sort_key DESC, a.id DESC';
    const limit = Math.min(Math.max(Number(g('limit')) || 60, 1), 300);
    const offset = Math.max(Number(g('offset')) || 0, 0);
    const w = where.join(' AND ');
    const total = q.get(`SELECT count(*) n FROM artwork a WHERE ${w}`, ...p).n;
    ok(res, { items: artList(w, p, order, limit, offset), total, limit, offset, sort });
  }],

  // ---------- 时间轴：按创作年份分组（含「时间待补」临时分组） ----------
  ['GET /api/timeline', ({ res }) => {
    const artist = ARTIST();
    const rows = q.all(`SELECT * FROM artwork WHERE ${PUB} ORDER BY sort_key ASC, id ASC`);
    const groups = new Map();
    for (const r of rows) {
      const key = r.display_date ? String(r.year) : 'undated';
      if (!groups.has(key)) groups.set(key, { year: key, label: r.display_date ? `${key} 年` : '时间待补', age: r.display_date ? r.year - 2015 : null, items: [] });
      groups.get(key).items.push(toArt(r, artist));
    }
    const milestones = artist ? JSON.parse(artist.milestones || '[]') : [];
    ok(res, { groups: [...groups.values()], milestones });
  }],

  // ---------- 单件详情 + 审核通过的留言 + 相关作品 ----------
  ['GET /api/artworks/:id', ({ res, params }) => {
    const row = q.get(`SELECT * FROM artwork WHERE id=? AND ${PUB}`, Number(params.id) || 0);
    if (!row) return fail(res, '作品不存在或尚未发布', 404);
    const artist = ARTIST();
    const comments = q.all(`SELECT id, actor_name, actor_role, content, created_at FROM interaction
                            WHERE target_id=? AND type='comment' AND status='approved' ORDER BY created_at DESC LIMIT 50`, row.id)
      .map(c => ({ id: c.id, who: c.actor_name || '一位路过的大朋友', role: c.actor_role || '朋友', text: c.content, at: c.created_at }));
    const related = q.all(`SELECT * FROM artwork WHERE ${PUB} AND id<>? AND (theme=? OR year=?) ORDER BY sort_key DESC LIMIT 6`,
      row.id, row.theme || '', row.year).map(r => toArt(r, artist));
    q.run('UPDATE artwork SET view_count=view_count+1 WHERE id=?', row.id);
    ok(res, { art: toArt(row, artist), comments, related, artist: artist ? { nickname: artist.nickname } : null });
  }],

  // ---------- 寄语墙：全站已审核通过的留言 ----------
  ['GET /api/wall', ({ res }) => {
    const rows = q.all(`SELECT i.id, i.actor_name, i.actor_role, i.content, i.created_at, a.title
                        FROM interaction i JOIN artwork a ON a.id=i.target_id
                        WHERE i.type='comment' AND i.status='approved' AND a.status='published'
                        ORDER BY i.created_at DESC, i.id DESC LIMIT 24`);
    ok(res, rows.map(r => ({
      id: r.id, who: r.actor_name || '一位路过的大朋友', role: r.actor_role || '朋友',
      text: r.content, to: r.title, at: r.created_at,
    })));
  }],

  ['GET /api/artworks/:id/comments', ({ res, params }) => {
    const id = Number(params.id) || 0;
    const rows = q.all(`SELECT id, actor_name, actor_role, content, created_at FROM interaction
                        WHERE target_id=? AND type='comment' AND status='approved' ORDER BY created_at DESC LIMIT 50`, id);
    ok(res, rows.map(c => ({ id: c.id, who: c.actor_name || '一位路过的大朋友', role: c.actor_role || '朋友', text: c.content, at: c.created_at })));
  }],

  // ---------- 画册（在线翻页，无导出） ----------
  ['GET /api/albums', ({ res }) => {
    ok(res, q.all(`SELECT al.*, (SELECT count(*) FROM album_item ai WHERE ai.album_id=al.id) cnt
                   FROM album al WHERE al.status='published' ORDER BY al.id DESC`).map(a => ({ ...a, count: a.cnt })));
  }],
  ['GET /api/albums/:id', ({ res, params }) => {
    const a = q.get(`SELECT * FROM album WHERE id=? AND status='published'`, Number(params.id) || 0);
    if (!a) return fail(res, '画册不存在', 404);
    const artist = ARTIST();
    const items = q.all(`SELECT art.*, ai.page_caption, ai.sort_order FROM album_item ai
                         JOIN artwork art ON art.id=ai.artwork_id WHERE ai.album_id=? AND ${'art.status=\'published\''}
                         ORDER BY ai.sort_order`, a.id).map(r => ({ ...toArt(r, artist), caption: r.page_caption }));
    ok(res, { album: a, items });
  }],

  // ---------- 互动：小红花 / 贴纸 / 收藏 / 留言 ----------
  ['POST /api/interactions', async ({ req, res }) => {
    if (!setting('interaction_master', true)) return fail(res, '馆长已暂时关闭互动', 403, 'INTERACTION_OFF');
    let b;
    try { b = await readJson(req); } catch (e) { return fail(res, e.message, e.status || 400); }
    const type = String(b.type || '');
    const targetId = Number(b.target_id) || 0;
    const art = q.get(`SELECT * FROM artwork WHERE id=? AND ${PUB}`, targetId);
    if (!art) return fail(res, '作品不存在', 404);
    if (!art.allow_interaction) return fail(res, '这张画已关闭互动', 403);
    if (!['like', 'sticker', 'favorite', 'comment'].includes(type)) return fail(res, '不支持的互动类型', 400);

    const v = visitor(req, res);
    // 内容型互动（留言）先审后发；计数型互动立即生效
    const isContent = type === 'comment';
    const content = String(b.content || '').trim().slice(0, 200);
    if (isContent && !content) return fail(res, '先写点什么吧', 400);
    if (isContent && BAD_WORDS.some(w => content.includes(w))) return fail(res, '内容含不合适的信息，换个说法吧', 400);
    const stickerCode = String(b.sticker_code || '').slice(0, 20);
    const actorName = String(b.actor_name || '').trim().slice(0, 20) || '一位路过的大朋友';
    const actorRole = String(b.actor_role || '朋友').slice(0, 10);

    // 点赞 / 收藏 允许当天取消（toggle）
    const existing = q.get(`SELECT id FROM interaction WHERE target_id=? AND vid_hash=? AND type=? AND action_day=date('now')`,
      targetId, v.vidHash, type);
    if (existing && ['like', 'favorite'].includes(type) && b.toggle !== false) {
      q.run('DELETE FROM interaction WHERE id=?', existing.id);
      const col = type === 'like' ? 'like_count' : null;
      if (col) q.run(`UPDATE artwork SET ${col}=max(0,${col}-1) WHERE id=?`, targetId);
      const cur = q.get('SELECT like_count, sticker_count, comment_count FROM artwork WHERE id=?', targetId);
      return ok(res, { toggled: 'off', ...cur });
    }
    try {
      const r = q.run(`INSERT INTO interaction(type,target_id,vid_hash,actor_name,actor_role,sticker_code,content,ip_hash,status)
                       VALUES(?,?,?,?,?,?,?,?,?)`, type, targetId, v.vidHash, actorName, actorRole,
        stickerCode, isContent ? content : null, v.ipHash, isContent && setting('comment_pre_audit', true) ? 'pending' : 'approved');
      if (!isContent) {
        const col = { like: 'like_count', sticker: 'sticker_count', favorite: null }[type];
        if (col) q.run(`UPDATE artwork SET ${col}=${col}+1 WHERE id=?`, targetId);
      } else if (!setting('comment_pre_audit', true)) {
        q.run('UPDATE artwork SET comment_count=comment_count+1 WHERE id=?', targetId);
      }
      const cur = q.get('SELECT like_count, sticker_count, comment_count FROM artwork WHERE id=?', targetId);
      return ok(res, {
        id: Number(r.lastInsertRowid), toggled: 'on', status: isContent ? 'pending' : 'approved',
        message: isContent ? '已提交，馆长审核通过后就会贴上寄语墙 ✉' : '谢谢你的鼓励 🌸', ...cur,
      });
    } catch (e) {
      if (String(e.message).includes('UNIQUE')) return fail(res, '今天已经送过这份鼓励啦，明天再来～', 429, 'DAILY_LIMIT');
      throw e;
    }
  }],

  // 分享计数（失败不影响使用）
  ['POST /api/shares/:id', ({ res, params }) => {
    q.run('UPDATE artwork SET share_count=share_count+1 WHERE id=?', Number(params.id) || 0);
    ok(res, { url: `/?art=${Number(params.id) || 0}` });
  }],
];
