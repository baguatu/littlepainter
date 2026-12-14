// 端到端冒烟测试：覆盖前台浏览 / 互动 / 审核 / 时间补全 / 上传流水线 / 后台管理
// 用法：node scripts/check.js（服务需已启动；可用 BASE_URL / GALLERY_ADMIN_PASSWORD 覆盖）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 生产部署时自动读取 /etc/gallery.env（已有环境变量优先，便于临时覆盖）
const ENV_FILE = '/etc/gallery.env';
if (fs.existsSync(ENV_FILE)) {
  for (const line of fs.readFileSync(ENV_FILE, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
  }
}
const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const PASSWORD = process.env.GALLERY_ADMIN_PASSWORD || 'gallery123456';
const DATA_DIR = process.env.GALLERY_DATA || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
let pass = 0, failed = 0, TOKEN = '', COOKIE = '', UNIQUE_CMT = '';

async function req(p, opt = {}) {
  const h = new Headers(opt.headers || {});
  if (TOKEN && p.startsWith('/api/admin/')) h.set('Authorization', 'Bearer ' + TOKEN);
  if (COOKIE) h.set('Cookie', COOKIE);
  let r = await fetch(BASE + p, { ...opt, headers: h });
  if (r.status === 429 && !opt._retried) {           // 撞上进程内限流窗口，等一拍重试一次
    await new Promise(res => setTimeout(res, 1600));
    return req(p, { ...opt, _retried: true });
  }
  const sc = r.headers.get('set-cookie');
  if (sc && sc.startsWith('gvid=')) COOKIE = sc.split(';')[0];
  const ct = r.headers.get('content-type') || '';
  const body = ct.includes('json') ? await r.json() : await r.text();
  return { status: r.status, body, data: body?.data };
}
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log('  ✓ ' + name + (extra ? ' — ' + extra : '')); }
  else { failed++; console.log('  ✗ ' + name + (extra ? ' — ' + extra : '')); }
}
const J = (p, b) => req(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) });
const P = (p, b) => req(p, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) });

console.log('\n【1】前台公开接口');
{
  const h = await req('/api/health'); check('健康检查', h.status === 200 && h.data.status === 'ok');
  const m = await req('/api/meta');
  check('全站元数据', m.data?.years?.length === 8, `${m.data?.stats?.total} 件作品 / ${m.data?.years?.length} 个年份`);
  check('完全公开设置', m.data?.settings?.siteVisibility === 'public');
  check('唯一小画家档案', m.data?.artist?.nickname === '小满');
  check('画册与可视化', m.data?.albums?.length === 4 && m.data?.viz?.yearBars?.length === 8);
  const a = await req('/api/artworks?limit=5');
  check('作品列表', a.data?.items?.length === 5 && a.data?.total > 200, `总计 ${a.data?.total}`);
  const f = await req('/api/artworks?year=2021&limit=3');
  check('年份筛选', f.data?.items?.every(x => x.year === 2021));
  const c = await req('/api/artworks?color=red&limit=3');
  check('色卡找画', c.data?.items?.every(x => x.color === 'red'));
  const s = await req('/api/artworks?q=太阳&limit=5');
  check('中文全文检索', s.data?.total > 0, `命中 ${s.data?.total}`);
  const short = await req('/api/artworks?q=彩虹&limit=5');
  check('2 字中文词 LIKE 回退', short.status === 200);
  const t = await req('/api/timeline');
  check('成长时间轴', t.data?.groups?.length >= 8, `${t.data?.groups?.length} 组（含「时间待补」临时分组）`);
  const d = await req('/api/artworks/5');
  check('作品详情与留言', d.data?.art?.id === 5 && Array.isArray(d.data?.comments));
  const al = await req('/api/albums/1');
  check('画册翻页内容', al.data?.items?.length > 0, `${al.data?.items?.length} 页`);
  const w = await req('/api/wall');
  check('寄语墙', w.data?.length > 0, `${w.data?.length} 条`);
  const img = await req('/media/1/thumb.svg');
  check('派生图直出', img.status === 200);
}

console.log('\n【2】前台互动（完全公开 / 无需登录）');
{
  const l = await J('/api/interactions', { type: 'like', target_id: 5, toggle: true });
  check('送小红花', l.data?.toggled === 'on' && l.data?.like_count > 0);
  const l2 = await J('/api/interactions', { type: 'like', target_id: 5, toggle: true });
  check('当天取消点赞', l2.data?.toggled === 'off');
  const st = await J('/api/interactions', { type: 'sticker', target_id: 5, sticker_code: '🌈' });
  check('盖贴纸', st.data?.status === 'approved');
  const dup = await J('/api/interactions', { type: 'sticker', target_id: 5, sticker_code: '🌈' });
  check('每日一次防刷', dup.status === 429 && dup.body?.code === 'DAILY_LIMIT');
  UNIQUE_CMT = '冒烟测试留言-' + Date.now() + '：画得真棒！';
  const c = await J('/api/interactions', { type: 'comment', target_id: 5, content: UNIQUE_CMT, actor_name: '测试访客', actor_role: '朋友' });
  check('留言先审后发', c.data?.status === 'pending');
  const before = await req('/api/artworks/5/comments');
  check('未审核留言不公开', !before.data.some(x => x.text.includes(UNIQUE_CMT)));
}

console.log('\n【3】后台鉴权与看板');
{
  const no = await req('/api/admin/dashboard');
  check('未登录拦截', no.status === 401);
  TOKEN = '';
  const lg = await J('/api/admin/login', { username: 'curator', password: PASSWORD });
  check('馆长登录', lg.status === 200 && !!lg.data?.token);
  TOKEN = lg.data?.token || '';
  const me = await req('/api/admin/me'); check('当前用户', me.data?.username === 'curator');
  const d = await req('/api/admin/dashboard');
  check('数据看板', d.data?.total >= 240, `${d.data?.published} 已发布 / ${d.data?.audit} 待审核 / ${d.data?.undated} 待补时间`);
  check('待办清单联动', Array.isArray(d.data?.todos) && d.data.todos.length > 0);
}

console.log('\n【4】FR-B-35 创作时间补全');
{
  const u = await req('/api/admin/artworks/undated');
  check('待补录队列', u.data?.length > 0, `${u.data?.length} 件`);
  const id = u.data[0].id;
  const inf = await J('/api/admin/artworks/infer-dates', {});
  check('按拍摄日期推断', inf.data?.length === u.data.length);
  const r = await J('/api/admin/artworks/date-batch', { ids: [id], year: 2022, season: '春', precision: 'season', display_date: '约 2022 年春' });
  check('批量补录并重算排序键', r.data?.changed === 1 && r.data?.sortKey > 0);
  const u2 = await req('/api/admin/artworks/undated');
  check('补录后移出队列', u2.data.length === u.data.length - 1);
  const t = await req('/api/timeline');
  check('时间轴即时刷新', t.status === 200);
}

console.log('\n【5】互动审核');
{
  const p = await req('/api/admin/interactions?status=pending');
  const target = p.data.find(x => (x.content || '').includes(UNIQUE_CMT));
  check('待审核列表含新留言', !!target);
  if (target) {
    const r = await J('/api/admin/interactions/' + target.id + '/review', { status: 'approved' });
    check('审核通过', r.data?.status === 'approved');
    const after = await req('/api/artworks/5/comments');
    check('通过后前台可见', after.data.some(x => x.text.includes(UNIQUE_CMT)));
  }
}

console.log('\n【6】上传 → 派生图 → 发布 全链路');
let newId = 0;
{
  const svg = fs.readFileSync(path.join(DATA_DIR, 'derived', '1', 'thumb.svg'));
  const p = new URLSearchParams({ filename: 'smoke-test.jpg', year: '2025', precision: 'year', medium: '蜡笔', theme: '彩虹' });
  const up = await req('/api/admin/upload?' + p, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: svg });
  check('原图流式上传', up.status === 200 && up.data?.id > 0, `作品 #${up.data?.id}`);
  newId = up.data?.id || 0;
  for (const kind of ['thumb', 'view', 'zoom']) {
    const r = await req('/api/admin/derived/' + newId, { method: 'POST', headers: { 'Content-Type': 'image/webp', 'X-Gallery-Kind': kind }, body: svg });
    check('派生图落盘 ' + kind, r.data?.ready === (kind === 'zoom'));
  }
  const m = await P('/api/admin/artworks/' + newId + '/media', { lqip: 'data:image/svg+xml;base64,AA==', color: 'yellow', colors: ['#F5C443'], width: 400, height: 300 });
  check('LQIP 与主色写入', m.data?.updated === true);
  const jobs = await req('/api/admin/jobs');
  check('图片任务队列完成', !jobs.data.jobs.some(j => j.artwork_id === newId && j.status === 'pending'));
  const pub = await J('/api/admin/artworks/bulk', { action: 'publish', ids: [newId] });
  check('批量发布', pub.data?.changed === 1);
  const front = await req('/api/artworks?limit=300');
  check('前台立即可见', front.data?.items?.some(x => x.id === newId));
  const detail = await req('/api/admin/artworks/' + newId);
  check('后台详情可编辑', detail.data?.id === newId);
  const ed = await P('/api/admin/artworks/' + newId, { title: '冒烟测试作品' });
  check('元数据更新', ed.data?.title === '冒烟测试作品');
}

console.log('\n【7】设置 / 导出 / 日志 / 静态资源');
{
  const s = await req('/api/admin/settings');
  check('系统设置读取', s.data?.site_visibility === 'public' && 'sharp' in s.data);
  const u = await req('/api/admin/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ webp_quality: 80 }) });
  check('设置写入', u.data?.changed === 1);
  const lock = await req('/api/admin/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ site_visibility: 'password' }) });
  check('公开范围锁定不可改', lock.data?.changed === 0);
  const csv = await req('/api/admin/export.csv');
  check('元数据 CSV 导出', csv.status === 200 && String(csv.body).includes('标题'));
  const logs = await req('/api/admin/logs');
  check('操作日志可追溯', logs.data?.length > 0);
  for (const p of ['/', '/admin/', '/app.js', '/admin/app.js', '/assets/placeholder.svg']) {
    const r = await req(p); check('静态资源 ' + p, r.status === 200);
  }
}

console.log('\n【8】清理测试作品');
if (newId) {
  const d = await req('/api/admin/artworks/' + newId, { method: 'DELETE' });
  check('归档测试作品', d.data?.archived === true);
}

console.log(`\n═══════════════════════════════════════`);
console.log(` 通过 ${pass} 项，失败 ${failed} 项`);
console.log(`═══════════════════════════════════════\n`);
process.exit(failed ? 1 : 0);
