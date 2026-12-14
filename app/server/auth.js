// 鉴权与防刷：全部基于 node:crypto，无第三方依赖
import crypto from 'node:crypto';
import { CFG } from './config.js';
import { q } from './db.js';

export function hashPassword(pw, salt = crypto.randomBytes(16).toString('hex')) {
  const h = crypto.scryptSync(String(pw), salt, 32).toString('hex');
  return `scrypt$${salt}$${h}`;
}
export function verifyPassword(pw, stored) {
  const [alg, salt, hex] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !salt || !hex) return false;
  const h = crypto.scryptSync(String(pw), salt, 32);
  const expected = Buffer.from(hex, 'hex');
  return h.length === expected.length && crypto.timingSafeEqual(h, expected);
}

const b64 = buf => Buffer.from(buf).toString('base64url');
export function signToken(payload) {
  const head = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64(JSON.stringify({ ...payload, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + CFG.tokenTtl }));
  const sig = crypto.createHmac('sha256', CFG.secret).update(`${head}.${body}`).digest('base64url');
  return `${head}.${body}.${sig}`;
}
export function verifyToken(token) {
  if (!token) return null;
  const [head, body, sig] = String(token).split('.');
  if (!head || !body || !sig) return null;
  const expect = crypto.createHmac('sha256', CFG.secret).update(`${head}.${body}`).digest();
  const got = Buffer.from(sig, 'base64url');
  if (expect.length !== got.length || !crypto.timingSafeEqual(expect, got)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (p.exp && p.exp < Math.floor(Date.now() / 1000)) return null;
    return p;
  } catch { return null; }
}

export function hmac(value) {
  return crypto.createHmac('sha256', CFG.secret).update(String(value ?? '')).digest('hex');
}

/** 匿名访客 id：只存哈希，不存原始 vid / IP */
export function visitor(req, res) {
  const cookies = parseCookies(req.headers.cookie);
  let vid = cookies.gvid;
  if (!vid || !/^[a-f0-9]{32}$/.test(vid)) {
    vid = crypto.randomBytes(16).toString('hex');
    res.setHeader('Set-Cookie', `gvid=${vid}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax`);
  }
  return {
    vid,
    vidHash: hmac(vid),
    ipHash: hmac((req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim()),
  };
}
export function parseCookies(str = '') {
  const out = {};
  for (const part of String(str).split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function currentUser(req) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : parseCookies(req.headers.cookie).gtoken;
  const p = verifyToken(token);
  if (!p?.uid) return null;
  const u = q.get('SELECT id, username, role, display_name, status FROM user WHERE id=?', p.uid);
  return u && u.status === 'active' ? u : null;
}

export function ensureAdminExists() {
  const u = q.get('SELECT * FROM user WHERE username=?', CFG.adminUser);
  if (!u) {
    q.run('INSERT INTO user(username,password_hash,role,display_name) VALUES(?,?,?,?)',
      CFG.adminUser, hashPassword(CFG.adminPassword), 'admin', '馆长');
    return;
  }
  // 首次部署时把 schema 里的占位密码替换为真实密码；之后改密码请用后台接口
  if (String(u.password_hash).includes('REPLACE_WITH')) {
    q.run('UPDATE user SET password_hash=? WHERE id=?', hashPassword(CFG.adminPassword), u.id);
  }
}
