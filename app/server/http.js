// 极简 HTTP 层：原生 http + 流式静态直出，避免 Express 等常驻内存开销
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { CFG, PATHS } from './config.js';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

export function json(res, data, status = 200, headers = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(body);
}
export const ok = (res, data) => json(res, { ok: true, data });
export const fail = (res, msg, status = 400, code = null) => json(res, { ok: false, error: msg, code }, status);

export function readBody(req, max = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > max) { reject(Object.assign(new Error('请求体过大'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
export async function readJson(req, max) {
  const b = await readBody(req, max);
  if (!b.length) return {};
  try { return JSON.parse(b.toString('utf8')); } catch { throw Object.assign(new Error('JSON 格式错误'), { status: 400 }); }
}

/** 流式写盘：上传原图时不把 30MB 读进内存 */
export function streamToFile(req, dest, max = CFG.maxUploadBytes) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const tmp = `${dest}.part`;
    const ws = fs.createWriteStream(tmp);
    let size = 0, done = false;
    const onErr = e => { if (!done) { done = true; try { ws.destroy(); } catch {} try { fs.unlinkSync(tmp); } catch {} reject(e); } };
    req.on('data', c => {
      size += c.length;
      if (size > max) { onErr(Object.assign(new Error('文件超过大小限制'), { status: 413 })); req.destroy(); }
    });
    req.on('error', onErr);
    ws.on('error', onErr);
    ws.on('finish', () => {
      if (done) return;
      done = true;
      try { fs.renameSync(tmp, dest); } catch (e) { return reject(e); }
      resolve({ size, dest });
    });
    req.pipe(ws);
  });
}

export async function serveStatic(req, res, urlPath) {
  let rel = decodeURIComponent(urlPath.split('?')[0]);
  if (rel.includes('..') || rel.includes('\0')) return false;
  // 派生图 /media/xxx → data/derived/xxx（内容哈希文件名可永久缓存）
  let base, cached = false;
  if (rel.startsWith('/media/')) { base = PATHS.derived; rel = rel.slice('/media/'.length); cached = true; }
  else if (rel.startsWith('/admin/') || rel === '/admin') {
    base = CFG.adminDir; rel = rel === '/admin' ? '/index.html' : rel.slice('/admin'.length);
  } else { base = CFG.frontDir; if (rel === '/') rel = '/index.html'; }
  let file = path.join(base, rel);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    // SPA 回退（前台无路由，后台单页用 hash，这里只兜 index.html）
    if (!rel.endsWith('.html') && !path.extname(rel)) file = path.join(base, 'index.html');
    if (!fs.existsSync(file)) return false;
  }
  const ext = path.extname(file).toLowerCase();
  const stat = fs.statSync(file);
  const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag }); res.end(); return true; }
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': cached ? 'public, max-age=31536000, immutable'
      : ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    'ETag': etag,
    'X-Content-Type-Options': 'nosniff',
  });
  if (req.method === 'HEAD') { res.end(); return true; }
  try { await pipeline(fs.createReadStream(file), res); } catch { /* 客户端断开 */ }
  return true;
}

/** 极简路由：'GET /api/artworks/:id' → {method, keys, handler} */
export function router(routes) {
  const compiled = routes.map(([spec, handler, opts = {}]) => {
    const [method, pattern] = spec.split(' ');
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/:([A-Za-z_]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
    return { method, re, keys, handler, opts, specificity: (pattern.match(/:/g) || []).length };
  });
  // 精确路径优先于含参数的路径，避免 /artworks/undated 被 /artworks/:id 抢先匹配
  compiled.sort((a, b) => a.specificity - b.specificity);
  return async function dispatch(req, res, pathname) {
    for (const r of compiled) {
      if (r.method !== req.method) continue;
      const m = pathname.match(r.re);
      if (!m) continue;
      const params = {};
      r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      return r.handler({ req, res, params, opts: r.opts });
    }
    return false;
  };
}
