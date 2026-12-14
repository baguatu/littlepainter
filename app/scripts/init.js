// 初始化 / 管理员密码自检
//   node scripts/init.js            确保管理员账号存在并把密码重置为 GALLERY_ADMIN_PASSWORD（默认 gallery123456）
//   node scripts/init.js --check    只校验现有密码哈希是否匹配，不修改
import { CFG } from '../server/config.js';
import { q } from '../server/db.js';
import { hashPassword, verifyPassword } from '../server/auth.js';

const checkOnly = process.argv.includes('--check');
const u = q.get('SELECT * FROM user WHERE username=?', CFG.adminUser);
if (!u) {
  if (checkOnly) { console.log('账号不存在，请运行 node scripts/init.js'); process.exit(1); }
  q.run('INSERT INTO user(username,password_hash,role,display_name) VALUES(?,?,?,?)',
    CFG.adminUser, hashPassword(CFG.adminPassword), 'admin', '馆长');
  console.log('✓ 已创建管理员账号', CFG.adminUser);
} else {
  const okPwd = verifyPassword(CFG.adminPassword, u.password_hash);
  if (checkOnly) {
    console.log(`账号 ${u.username} / 角色 ${u.role} / 状态 ${u.status}`);
    console.log(`密码哈希与当前配置：${okPwd ? '匹配 ✓' : '不匹配 ✗（运行 node scripts/init.js 重置）'}`);
    process.exit(okPwd ? 0 : 1);
  }
  q.run('UPDATE user SET password_hash=?, status=\'active\' WHERE id=?', hashPassword(CFG.adminPassword), u.id);
  console.log('✓ 已重置管理员密码为当前配置值');
}
