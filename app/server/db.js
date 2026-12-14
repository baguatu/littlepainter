// SQLite 数据层：Node 22 内置 node:sqlite，零编译依赖，契合 2C2G
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import { CFG, PATHS, SCHEMA_CANDIDATES } from './config.js';

const schemaPath = SCHEMA_CANDIDATES.find(p => fs.existsSync(p));
if (!schemaPath) throw new Error('找不到 schema.sql');

export const db = new DatabaseSync(PATHS.db);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA synchronous = NORMAL;');
db.exec('PRAGMA cache_size = -16000;');   // 16MB，2C2G 下留足余量给 Nginx 与图片处理
db.exec('PRAGMA busy_timeout = 5000;');
db.exec('PRAGMA foreign_keys = ON;');
// 服务每次启动都执行 schema；索引未写 IF NOT EXISTS，这里统一补齐以保证幂等
const schemaSql = fs.readFileSync(schemaPath, 'utf8')
  .replace(/CREATE INDEX /g, 'CREATE INDEX IF NOT EXISTS ')
  .replace(/CREATE UNIQUE INDEX /g, 'CREATE UNIQUE INDEX IF NOT EXISTS ');
// 轻量迁移：老库补列；视图每次重建以应用最新定义
const cols = db.prepare('PRAGMA table_info(artwork)').all().map(c => c.name);
if (cols.length && !cols.includes('date_reviewed'))
  db.exec('ALTER TABLE artwork ADD COLUMN date_reviewed INTEGER NOT NULL DEFAULT 0');
if (cols.length && !cols.includes('theme'))
  db.exec('ALTER TABLE artwork ADD COLUMN theme TEXT');
db.exec('DROP VIEW IF EXISTS v_undated');
db.exec(schemaSql);

export const q = {
  all: (sql, ...p) => db.prepare(sql).all(...p),
  get: (sql, ...p) => db.prepare(sql).get(...p),
  run: (sql, ...p) => db.prepare(sql).run(...p),
};

export function setting(key, fallback = null) {
  const r = q.get('SELECT value FROM setting WHERE key = ?', key);
  if (!r) return fallback;
  try { return JSON.parse(r.value); } catch { return r.value; }
}
export function setSetting(key, value) {
  q.run(`INSERT INTO setting(key,value,updated_at) VALUES(?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now'))
         ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`,
    key, JSON.stringify(value));
}

export function logOp(userId, action, target = null, detail = null, result = 'success') {
  try { q.run('INSERT INTO operation_log(user_id,action,target,detail,result) VALUES(?,?,?,?,?)',
    userId, action, target, detail ? JSON.stringify(detail) : null, result); } catch { /* 日志失败不阻塞主流程 */ }
}

export function now() { return new Date().toISOString(); }

/** 计算 sort_key：year*10000 + month*100 + day，模糊时间取中值，保证时间轴稳定排序 */
export function sortKey(year, month, day, precision) {
  const y = Number(year) || 2000;
  if (precision === 'day' && month && day) return y * 10000 + Number(month) * 100 + Number(day);
  if (precision === 'month' && month) return y * 10000 + Number(month) * 100 + 15;
  if (precision === 'season' && month) return y * 10000 + Number(month) * 100 + 15;
  return y * 10000 + 6 * 100 + 15; // year / approx → 年中
}

/** 生成展示文案 */
export function displayDate(year, month, day, precision) {
  const y = Number(year) || 2000;
  const seasons = ['冬', '春', '春', '春', '夏', '夏', '夏', '秋', '秋', '秋', '冬', '冬'];
  if (precision === 'day' && month && day) return `${y}.${String(month).padStart(2, '0')}.${String(day).padStart(2, '0')}`;
  if (precision === 'month' && month) return `${y} 年 ${month} 月`;
  if (precision === 'season' && month) return `约 ${y} 年${seasons[Number(month) - 1] || '春'}`;
  if (precision === 'approx') return `约 ${y} 年`;
  return `${y} 年`;
}

/** 由 artist.birth_month 与创作年份估算年龄 */
export function ageAt(artist, year, month) {
  if (!artist?.birth_month) return null;
  const [by, bm] = artist.birth_month.split('-').map(Number);
  if (!by) return null;
  let age = Number(year) - by - ((Number(month) || 6) < bm ? 1 : 0);
  return age >= 0 && age < 30 ? `约 ${age} 岁` : null;
}

/** 同步标签关联与 tag_text（FTS5 外部内容表） */
export function syncTags(artworkId, tagNames = []) {
  q.run('DELETE FROM artwork_tag WHERE artwork_id = ?', artworkId);
  for (const nameRaw of tagNames) {
    const name = String(nameRaw).trim().slice(0, 30);
    if (!name) continue;
    q.run('INSERT OR IGNORE INTO tag(category,name) VALUES(?,?)', '主题', name);
    const t = q.get('SELECT id FROM tag WHERE category=? AND name=?', '主题', name);
    if (t) q.run('INSERT OR IGNORE INTO artwork_tag(artwork_id,tag_id) VALUES(?,?)', artworkId, t.id);
  }
  const joined = q.all('SELECT t.name FROM tag t JOIN artwork_tag at ON at.tag_id=t.id WHERE at.artwork_id=?', artworkId)
    .map(r => r.name).join(' ');
  q.run('UPDATE artwork SET tag_text=? WHERE id=?', joined, artworkId); // 触发器同步 FTS
  return joined;
}

/** 作品行 → 前端统一 JSON（与原型字段对齐，减少改造成本） */
export function toArt(row, artist) {
  const colors = (() => { try { return JSON.parse(row.dominant_colors || '[]'); } catch { return []; } })();
  const hexMap = { red: '#F0715B', yellow: '#F5C443', green: '#7DBE7A', blue: '#6CA6DC', purple: '#A98BD1' };
  const colorKey = row.dominant_color_key || 'yellow';
  const tags = q.all('SELECT t.name FROM tag t JOIN artwork_tag at ON at.tag_id=t.id WHERE at.artwork_id=? ORDER BY t.name', row.id)
    .map(r => r.name);
  return {
    id: row.id,
    title: row.title,
    year: row.year, month: row.month, day: row.day,
    date_precision: row.date_precision,
    date: row.display_date || `${row.year}`,
    dateLabel: row.display_date || '创作时间待补录',
    precision: ['year', 'approx', 'season'].includes(row.date_precision) ? 'vague' : 'exact',
    undated: !row.display_date,
    theme: row.theme || tags[0] || '自由创作',
    tags, medium: row.medium || '未标注',
    color: colorKey, colorHex: hexMap[colorKey] || '#F5C443',
    colors,
    likes: row.like_count, stickers: row.sticker_count, comments: row.comment_count,
    quote: row.child_quote || '', story: row.story_text || '',
    hasAudio: false, hasStory: !!row.story_text,
    age: ageAt(artist, row.year, row.month),
    status: row.status, isFeatured: !!row.is_featured, hasFace: !!row.has_face,
    allowInteraction: !!row.allow_interaction,
    width: row.width, height: row.height, lqip: row.lqip,
    uri: mediaUrl(row.view_path || row.thumb_path),
    thumb: mediaUrl(row.thumb_path),
    view: mediaUrl(row.view_path || row.thumb_path),
    zoom: mediaUrl(row.zoom_path || row.view_path || row.thumb_path),
    createdAt: row.created_at, publishedAt: row.published_at,
  };
}

/** 把磁盘相对路径转成公开 URL；空路径回退到占位 SVG */
export function mediaUrl(rel) {
  if (!rel) return '/assets/placeholder.svg';
  const base = setting('media_base_url', '/media');
  return `${String(base).replace(/\/$/, '')}/${String(rel).replace(/^\//, '')}`;
}

export const ARTIST = () => q.get('SELECT * FROM artist WHERE id = 1');
