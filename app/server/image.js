// 图片流水线：SQLite image_job 表即队列，Worker 异步生成三档 WebP + LQIP
// 有 sharp 时服务端处理；无 sharp 时由后台页面用 Canvas 生成派生图后提交（零依赖部署路径）
import fs from 'node:fs';
import path from 'node:path';
import { CFG, PATHS } from './config.js';
import { q } from './db.js';

let sharp = null, sharpChecked = false;
export async function getSharp() {
  if (sharpChecked) return sharp;
  sharpChecked = true;
  try { sharp = (await import('sharp')).default; } catch { sharp = null; }
  return sharp;
}
export const sharpAvailable = () => sharp !== null;

const SPECS = [
  { kind: 'thumb', width: 400 },
  { kind: 'view', width: 1200 },
  { kind: 'zoom', width: 2400 },
];
const HEXMAP = [
  ['red', '#F0715B'], ['yellow', '#F5C443'], ['green', '#7DBE7A'],
  ['blue', '#6CA6DC'], ['purple', '#A98BD1'],
];
function colorKey(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  if (max - min < 28) return 'yellow';
  if (r > g && r > b) return b > g * 1.15 ? 'purple' : 'red';
  if (g >= r && g >= b) return 'green';
  return 'blue';
}
export function derivedDir(artworkId) { return path.join(PATHS.derived, String(artworkId)); }
export function relPath(artworkId, kind, ext = 'webp') { return `${artworkId}/${kind}.${ext}`; }

/** 前端提交派生图落盘 */
export function saveDerived(artworkId, kind, buffer) {
  if (!['thumb', 'view', 'zoom'].includes(kind)) throw new Error('不支持的派生图类型');
  const dest = path.join(derivedDir(artworkId), `${kind}.webp`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buffer);
  q.run(`UPDATE artwork SET ${kind}_path=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`,
    relPath(artworkId, kind), artworkId);
  return dest;
}

/** 三档是否齐备 */
export function derivedReady(artworkId) {
  return SPECS.every(s => fs.existsSync(path.join(derivedDir(artworkId), `${s.kind}.webp`)));
}

/** 服务端 sharp 处理一个任务 */
async function processWithSharp(job, art) {
  const S = await getSharp();
  const src = path.join(PATHS.original, art.original_path);
  if (!fs.existsSync(src)) throw new Error('原图不存在: ' + art.original_path);
  const img = S(src, { failOn: 'none', limitInputPixels: 60000000 });
  const meta = await img.metadata();
  const { width, height } = meta;
  for (const s of SPECS) {
    const buf = await S(src, { failOn: 'none' }).rotate().resize({ width: s.width, withoutEnlargement: true })
      .webp({ quality: CFG.webpQuality }).toBuffer();
    saveDerived(art.id, s.kind, buf);
  }
  const lqipBuf = await S(src, { failOn: 'none' }).resize({ width: 20 }).webp({ quality: 35 }).toBuffer();
  const lqip = `data:image/webp;base64,${lqipBuf.toString('base64')}`;
  const stats = await S(src, { failOn: 'none' }).resize({ width: 64, height: 64, fit: 'cover' }).stats();
  const ch = stats.channels;
  const dom = [0, 1, 2].map(i => `#${[0, 1, 2].map(j => Math.round(ch[j]?.mean ?? 200)).map(v => v.toString(16).padStart(2, '0')).join('')}`)[0];
  const r = ch[0]?.mean ?? 200, g = ch[1]?.mean ?? 200, b = ch[2]?.mean ?? 200;
  const key = colorKey(r, g, b);
  q.run(`UPDATE artwork SET width=?, height=?, lqip=?, dominant_color_key=?, dominant_colors=?,
         updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`,
    width || null, height || null, lqip, key, JSON.stringify([dom, HEXMAP.find(x => x[0] === key)?.[1] || dom]), art.id);
  return { width, height, key };
}

/** 认领并执行一批任务；无 sharp 时只检查前端派生图是否已齐 */
export async function runJobs(max = 3) {
  const jobs = q.all(`SELECT * FROM image_job WHERE status='pending' ORDER BY created_at LIMIT ?`, max);
  let handled = 0;
  for (const job of jobs) {
    const claimed = q.run(`UPDATE image_job SET status='doing', attempts=attempts+1,
      claimed_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND status='pending'`, job.id);
    if (!claimed.changes) continue;
    const art = q.get('SELECT * FROM artwork WHERE id=?', job.artwork_id);
    if (!art) { q.run(`UPDATE image_job SET status='failed', last_error='作品已删除', finished_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`, job.id); continue; }
    try {
      const S = await getSharp();
      if (S) await processWithSharp(job, art);
      else if (!derivedReady(art.id)) {
        // 等前端提交派生图，放回队列（不占用 CPU）
        q.run(`UPDATE image_job SET status='pending' WHERE id=?`, job.id);
        continue;
      }
      q.run(`UPDATE image_job SET status='done', finished_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`, job.id);
      handled++;
    } catch (e) {
      q.run(`UPDATE image_job SET status=?, last_error=?, finished_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`,
        job.attempts >= 3 ? 'failed' : 'pending', String(e.message).slice(0, 300), job.id);
    }
  }
  return handled;
}

let timer = null;
export function startWorker() {
  if (timer) return;
  timer = setInterval(() => { runJobs().catch(() => {}); }, CFG.pollIntervalMs);
  timer.unref?.();
  runJobs().catch(() => {});
}

export function enqueue(artworkId, kind = 'ingest') {
  return q.run('INSERT INTO image_job(artwork_id,kind) VALUES(?,?)', artworkId, kind).lastInsertRowid;
}
