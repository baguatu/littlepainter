// 全局配置：所有路径基于 app/ 目录，便于整包拷贝到服务器任意位置
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const APP_ROOT = path.resolve(__dirname, '..');
export const REPO_ROOT = path.resolve(APP_ROOT, '..');

function env(key, fallback) {
  const v = process.env[key];
  return v === undefined || v === '' ? fallback : v;
}

export const CFG = {
  port: Number(env('PORT', '3000')),
  host: env('HOST', '127.0.0.1'),
  dataDir: path.resolve(env('GALLERY_DATA', path.join(APP_ROOT, 'data'))),
  frontDir: path.join(APP_ROOT, 'front'),
  adminDir: path.join(APP_ROOT, 'admin'),
  // 生产环境务必设置 SECRET；未设置时每次启动随机，重启后登录失效（安全默认）
  secret: env('GALLERY_SECRET', ''),
  adminUser: env('GALLERY_ADMIN_USER', 'curator'),
  adminPassword: env('GALLERY_ADMIN_PASSWORD', 'gallery123456'),
  tokenTtl: Number(env('GALLERY_TOKEN_TTL', '604800')), // 7 天
  maxUploadBytes: Number(env('GALLERY_MAX_UPLOAD', String(32 * 1024 * 1024))),
  pollIntervalMs: Number(env('GALLERY_WORKER_POLL', '1500')),
  webpQuality: Number(env('GALLERY_WEBP_QUALITY', '80')),
};

// 目录约定
export const PATHS = {
  db: path.join(CFG.dataDir, 'db', 'gallery.db'),
  original: path.join(CFG.dataDir, 'original'),
  derived: path.join(CFG.dataDir, 'derived'),
  tmp: path.join(CFG.dataDir, 'tmp'),
};

for (const d of [path.dirname(PATHS.db), PATHS.original, PATHS.derived, PATHS.tmp]) {
  fs.mkdirSync(d, { recursive: true });
}

// 未配置 SECRET 时生成随机值并落盘，保证重启后 token/vid 哈希仍稳定
const secretFile = path.join(CFG.dataDir, 'db', '.secret');
if (!CFG.secret) {
  if (fs.existsSync(secretFile)) CFG.secret = fs.readFileSync(secretFile, 'utf8').trim();
  else {
    CFG.secret = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(secretFile, CFG.secret, { mode: 0o600 });
  }
}

export const SCHEMA_CANDIDATES = [
  path.join(APP_ROOT, 'server', 'schema.sql'),
  path.join(REPO_ROOT, 'deploy', 'schema.sql'),
];
