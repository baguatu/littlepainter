// 小小画家 · 线上画展 服务入口
// 单机 2C2G：仅一个 Node 进程（HTTP + 内置 Worker），Nginx 负责静态直出与限流
import http from 'node:http';
import { CFG, PATHS } from './config.js';
import { ensureAdminExists } from './auth.js';
import { currentUser } from './auth.js';
import { ok, fail, serveStatic, router } from './http.js';
import { publicRoutes } from './api-public.js';
import { adminRoutes } from './api-admin.js';
import { startWorker, sharpAvailable, getSharp } from './image.js';

await getSharp();
ensureAdminExists();

const dispatch = router([...publicRoutes, ...adminRoutes]);

// 轻量内存限流（Nginx 层已有 limit_req，这里做进程内兜底）
const buckets = new Map();
function rateLimited(req) {
  const key = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'x').split(',')[0].trim();
  const min = Math.floor(Date.now() / 60000);
  const k = `${key}:${min}`;
  const n = (buckets.get(k) || 0) + 1;
  buckets.set(k, n);
  if (buckets.size > 3000) for (const [kk] of buckets) if (!kk.endsWith(':' + min)) buckets.delete(kk);
  return req.method === 'GET' || req.method === 'HEAD' ? n > 600 : n > 120;
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  let pathname;
  try { pathname = new URL(req.url, 'http://localhost').pathname; }
  catch { return fail(res, '非法请求', 400); }
  if (rateLimited(req)) return fail(res, '请求太频繁，稍等一下再试', 429);
  // 原图目录 /data/gallery/original 公网不可达
  if (pathname.startsWith('/original/') || pathname.startsWith('/data/') || pathname.startsWith('/api/admin/../'))
    return fail(res, '禁止访问', 403);

  try {
    if (pathname === '/healthz') return ok(res, { status: 'ok', time: new Date().toISOString() }); // Nginx / 运维探活
    if (pathname.startsWith('/api/')) {
      if (pathname.startsWith('/api/admin/') && pathname !== '/api/admin/login') {
        const u = currentUser(req);
        if (!u) return fail(res, '请先登录后台', 401, 'NEED_LOGIN');
        req.user = u;
      }
      const handled = await dispatch(req, res, pathname);
      if (handled !== false) return;
      return fail(res, '接口不存在', 404);
    }
    if (await serveStatic(req, res, pathname)) return;
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 · 没有这一页');
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) console.error('[error]', req.method, pathname, e);
    if (!res.headersSent) fail(res, status === 500 ? '服务器开小差了' : e.message, status);
    else res.end();
  }
});

server.listen(CFG.port, CFG.host, () => {
  console.log('────────────────────────────────────────────');
  console.log(' 小小画家 · 线上画展  V1.1');
  console.log(` 前台   http://${CFG.host}:${CFG.port}/`);
  console.log(` 后台   http://${CFG.host}:${CFG.port}/admin/`);
  console.log(` API    http://${CFG.host}:${CFG.port}/api/health`);
  console.log(` 数据   ${PATHS.db}`);
  console.log(` 图片流水线  ${sharpAvailable() ? '服务端 sharp' : '浏览器 Canvas 派生（零依赖模式）'}`);
  console.log('────────────────────────────────────────────');
});

startWorker();

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { server.close(() => process.exit(0)); });
