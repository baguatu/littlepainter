// 演示数据生成器：按 C3「一位孩子 · 每年约 30 张」生成 8 年 × 30 张 = 240 件
// 图片为程序生成的童趣 SVG（写入 derived/），替换为真实拍摄照片只需覆盖文件并更新 *_path
import fs from 'node:fs';
import path from 'node:path';
import { PATHS } from '../server/config.js';
import { q, setSetting, logOp, sortKey, displayDate, syncTags, ageAt, ARTIST } from '../server/db.js';

const FORCE = process.argv.includes('--force');
const existing = q.get('SELECT count(*) n FROM artwork').n;
if (existing && !FORCE) {
  console.log(`已有 ${existing} 件作品，跳过种子生成（如需重建：node scripts/seed.js --force）`);
  process.exit(0);
}
if (FORCE) {
  console.log('重建演示数据…');
  for (const t of ['interaction', 'album_item', 'album', 'image_job', 'artwork_tag', 'tag', 'story_asset', 'artwork', 'batch'])
    q.run(`DELETE FROM ${t}`);
  try { fs.rmSync(PATHS.derived, { recursive: true, force: true }); } catch {}
  fs.mkdirSync(PATHS.derived, { recursive: true });
}

function rng(seed) { return function () { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const r = rng(20261213);
const pick = a => a[Math.floor(r() * a.length)];

const PAL = {
  warm: { paper: '#FFF6E2', sky: '#BFE3F2', c: ['#F2705B', '#F5C443', '#7DBE7A', '#6CA6DC', '#A98BD1', '#3B3229'] },
  cool: { paper: '#F3F8FF', sky: '#D8ECFA', c: ['#4E8FD6', '#67C3B5', '#F5C443', '#F0809B', '#8A7BD1', '#3B3229'] },
  candy: { paper: '#FFF3F6', sky: '#FCE3EC', c: ['#F0809B', '#F5C443', '#A98BD1', '#7DBE7A', '#6CA6DC', '#3B3229'] },
  earth: { paper: '#F7F1E1', sky: '#E7EDD6', c: ['#C98A4B', '#8FA86A', '#E2B356', '#A76C5B', '#6E8FA0', '#3B3229'] },
};
const KINDS = ['house', 'fish', 'dino', 'rocket', 'tree', 'family', 'cat', 'rainbow', 'flower', 'car', 'bird'];
const THEMES = ['房子与家', '海底世界', '恐龙', '太空', '大树与鸟', '一家人', '小猫', '彩虹', '花与花瓶', '小汽车', '树枝上的鸟'];
const MEDIUMS = ['蜡笔', '水彩', '手指画', '彩铅', '马克笔', '水粉', '拼贴'];
const COLORS = [
  { k: 'red', hex: '#F0715B' }, { k: 'yellow', hex: '#F5C443' }, { k: 'green', hex: '#7DBE7A' },
  { k: 'blue', hex: '#6CA6DC' }, { k: 'purple', hex: '#A98BD1' },
];
const QUOTES = ['这是会飞的鱼，它要去云上面找朋友。', '太阳有六种颜色，因为早上和晚上不一样。', '恐龙不吃肉，它只吃彩虹糖。', '这是我们的家，屋顶是红色的，这样下雨也不会找不到。', '妈妈的手最大，所以要画得最长。', '小猫在等我从幼儿园回来。', '火箭上装了冰箱，这样太空里也能吃冰淇淋。', '树上住着三只鸟，它们是好朋友。', '我画的是明天的天气。'];
const STORIES = ['画完后举着纸在客厅里跑了三圈，非要给每个人看一遍。', '幼儿园布置的「我的家」，回家后又自己加了一朵花。', '那天刚下完雨，窗外有彩虹，趴在窗台看完就开始画。', '第一次尝试把两种颜色叠在一起，发现变成了新的颜色，兴奋了很久。', '画到一半说「手累了」，休息半小时回来坚持把尾巴补完。', '这张是从一整叠草稿里挑出来的，背面还画了另一半故事。'];
const TITLES = ['会飞的房子', '六种颜色的太阳', '住在云上的动物园', '我的家', '海底运动会', '不吃肉的恐龙', '去太空买冰淇淋', '三只小鸟', '打瞌睡的猫', '雨后的彩虹', '送给妈妈的花瓶', '开往幼儿园的车', '大树上的秘密基地', '一家人的星期天', '蓝色的鱼群'];
const NOTES = [
  ['画里那朵小花我看了好久，颜色搭配真大胆！', '外婆', '家人'],
  ['看到一年比一年敢用色了，继续画呀～', '李老师', '老师'],
  ['把这张设成了手机壁纸，每天都很开心。', '小姨', '家人'],
  ['火箭上装冰箱这个想法太妙了，哈哈。', '一位路过的大朋友', '朋友'],
  ['笔触越来越稳了，能感觉到那股认真劲儿。', '王老师', '老师'],
  ['六种颜色的太阳，希望每天都有这样的太阳。', '爸爸的同事', '朋友'],
  ['想看更多会飞的鱼！', '朵朵', '朋友'],
  ['从涂鸦到现在，一页一页翻下来有点感动。', '姑姑', '家人'],
];
const SEASONS = ['春', '夏', '秋', '冬'];

/** 简化的童趣 SVG：每种主题一个构图，色调由调色板决定 */
function artSVG(kind, palKey, seed) {
  const rr = rng(seed), P = PAL[palKey], c = P.c;
  const j = () => (r() * 4 - 2).toFixed(1);
  const sky = `<rect width='400' height='300' fill='${P.sky}'/>`;
  const ground = `<path d='M0 225 Q100 ${215 + j()} 200 226 T400 224 L400 300 L0 300Z' fill='${c[2]}' opacity='.9'/>`;
  const sun = (x, y, col) => `<g><circle cx='${x}' cy='${y}' r='27' fill='${col}'/>${Array.from({ length: 10 }, (_, i) => { const a = i * Math.PI / 5; return `<line x1='${x + Math.cos(a) * 33}' y1='${y + Math.sin(a) * 33}' x2='${x + Math.cos(a) * 45}' y2='${y + Math.sin(a) * 45}' stroke='${col}' stroke-width='4' stroke-linecap='round'/>`; }).join('')}</g>`;
  const cloud = (x, y, s = 1) => `<g transform='translate(${x} ${y}) scale(${s})'><ellipse cx='0' cy='0' rx='26' ry='15' fill='#fff' opacity='.9'/><ellipse cx='-18' cy='5' rx='17' ry='11' fill='#fff' opacity='.9'/><ellipse cx='18' cy='4' rx='19' ry='12' fill='#fff' opacity='.9'/></g>`;
  const flower = (x, y, col) => `<g transform='translate(${x} ${y})'><line x1='0' y1='0' x2='0' y2='22' stroke='${c[2]}' stroke-width='3'/>${Array.from({ length: 6 }, (_, i) => { const a = i * Math.PI / 3; return `<circle cx='${Math.cos(a) * 8}' cy='${Math.sin(a) * 8}' r='6' fill='${col}'/>`; }).join('')}<circle r='5' fill='${c[1]}'/></g>`;
  const house = (x, y) => `<g transform='translate(${x} ${y})'><path d='M-48 0 L0 -42 L48 0Z' fill='${c[0]}' stroke='${c[5]}' stroke-width='3'/><rect x='-40' y='0' width='80' height='60' fill='${c[1]}' stroke='${c[5]}' stroke-width='3'/><rect x='-11' y='28' width='22' height='32' fill='${c[3]}' stroke='${c[5]}' stroke-width='2.5'/><rect x='22' y='12' width='17' height='17' fill='${c[3]}' stroke='${c[5]}' stroke-width='2.5'/><rect x='-31' y='12' width='17' height='17' fill='${c[3]}' stroke='${c[5]}' stroke-width='2.5'/></g>`;
  const fish = (x, y, s = 1, col = c[0]) => `<g transform='translate(${x} ${y}) scale(${s})'><ellipse cx='0' cy='0' rx='48' ry='28' fill='${col}' stroke='${c[5]}' stroke-width='3'/><path d='M44 0 L78 -25 L78 25Z' fill='${c[1]}' stroke='${c[5]}' stroke-width='3'/><circle cx='-22' cy='-7' r='5' fill='${c[5]}'/><path d='M-5 -20 Q0 0 -5 20' stroke='${c[1]}' stroke-width='5' fill='none'/></g>`;
  let g;
  switch (kind) {
    case 'house': g = sky + cloud(70, 55, .9) + sun(325, 62, c[1]) + ground + house(190, 170) + flower(55, 235, c[0]) + flower(345, 248, c[4]); break;
    case 'fish': g = `<rect width='400' height='300' fill='${c[3]}' opacity='.55'/>` + fish(190, 140, 1.15) + fish(80, 235, .5, c[4]) + Array.from({ length: 7 }, () => `<circle cx='${40 + r() * 330}' cy='${30 + r() * 240}' r='${3 + r() * 7}' fill='none' stroke='#fff' stroke-width='2' opacity='.7'/>`).join(''); break;
    case 'dino': g = sky + cloud(300, 50, .8) + sun(65, 60, c[1]) + ground + `<g stroke='${c[5]}' stroke-width='3'><path d='M120 215 Q105 160 145 140 Q165 95 205 100 Q245 100 250 135 Q235 150 210 150 Q225 185 215 215Z' fill='${c[2]}'/><circle cx='222' cy='118' r='4' fill='${c[5]}'/>${Array.from({ length: 5 }, (_, i) => `<path d='M${145 + i * 17} ${140 - i * 8} l8 -12 l8 12Z' fill='${c[0]}'/>`).join('')}<path d='M145 215 v18 M190 215 v18' stroke-width='7'/></g>` + flower(55, 240, c[0]); break;
    case 'rocket': g = `<rect width='400' height='300' fill='#2F3A66'/>` + Array.from({ length: 26 }, () => `<circle cx='${r() * 400}' cy='${r() * 300}' r='${1 + r() * 2}' fill='#FFF3C4' opacity='${.4 + r() * .6}'/>`).join('') + `<circle cx='330' cy='60' r='30' fill='#F7E7A6'/>` + `<g transform='translate(190 160) rotate(18)'><path d='M0 -75 Q32 -30 28 35 L-28 35 Q-32 -30 0 -75Z' fill='${c[0]}' stroke='#fff' stroke-width='3'/><circle cy='-15' r='14' fill='${P.sky}' stroke='#fff' stroke-width='3'/><path d='M-14 38 Q0 78 14 38Z' fill='${c[1]}'/></g>`; break;
    case 'tree': g = sky + sun(330, 60, c[1]) + ground + `<path d='M188 230 L188 130 L212 130 L212 230Z' fill='#A9764B'/>` + [[170, 105, 45, c[2]], [230, 110, 40, c[2]], [200, 75, 50, c[0]], [145, 135, 30, c[1]], [255, 140, 30, c[1]]].map(a => `<circle cx='${a[0]}' cy='${a[1]}' r='${a[2]}' fill='${a[3]}' stroke='${c[5]}' stroke-width='3'/>`).join('') + flower(60, 240, c[4]); break;
    case 'family': { const person = (x, y, s, col) => `<g transform='translate(${x} ${y}) scale(${s})' stroke='${c[5]}' stroke-width='4' stroke-linecap='round'><circle cx='0' cy='-42' r='20' fill='${col}'/><path d='M0 -22 V20 M0 -8 L-22 8 M0 -8 L22 8 M0 20 L-16 48 M0 20 L16 48' fill='none'/></g>`; g = sky + sun(60, 55, c[1]) + ground + person(120, 205, 1.1, c[0]) + person(200, 205, 1.3, c[4]) + person(285, 205, .9, c[3]); break; }
    case 'cat': g = `<rect width='400' height='300' fill='${P.paper}'/><g stroke='${c[5]}' stroke-width='3'><path d='M110 250 Q100 170 145 165 L255 165 Q300 175 290 250Z' fill='${c[1]}'/><circle cx='200' cy='120' r='58' fill='${c[1]}'/><path d='M155 78 L150 30 L188 62Z' fill='${c[1]}'/><path d='M245 78 L250 30 L212 62Z' fill='${c[1]}'/><circle cx='180' cy='112' r='6' fill='${c[5]}' stroke='none'/><circle cx='220' cy='112' r='6' fill='${c[5]}' stroke='none'/></g>` + flower(350, 250, c[0]); break;
    case 'rainbow': g = sky + [0, 1, 2, 3, 4, 5].map(i => `<path d='M${40 + i * 13} 230 A${160 - i * 13} ${160 - i * 13} 0 0 1 ${360 - i * 13} 230' stroke='${c[i]}' stroke-width='13' fill='none' stroke-linecap='round'/>`).join('') + cloud(50, 225, 1.1) + cloud(350, 225, 1.1) + sun(330, 60, c[1]) + ground; break;
    case 'flower': g = `<rect width='400' height='300' fill='${P.paper}'/><path d='M165 200 L235 200 L222 285 L178 285Z' fill='${c[3]}'/>` + Array.from({ length: 7 }, (_, i) => { const x = 105 + i * 32, y = 95 + Math.sin(i * 1.3) * 45; return `<g><line x1='${x}' y1='${y}' x2='200' y2='205' stroke='${c[2]}' stroke-width='3'/>${Array.from({ length: 6 }, (_, k) => { const a = k * Math.PI / 3; return `<circle cx='${x + Math.cos(a) * 11}' cy='${y + Math.sin(a) * 11}' r='9' fill='${c[i % 5]}'/>`; }).join('')}<circle cx='${x}' cy='${y}' r='6' fill='${c[1]}'/></g>`; }).join(''); break;
    case 'car': g = sky + sun(330, 55, c[1]) + `<rect y='215' width='400' height='85' fill='#9C9384'/><g stroke='${c[5]}' stroke-width='3'><rect x='110' y='165' width='180' height='48' rx='10' fill='${c[0]}'/><path d='M145 165 L165 128 L235 128 L255 165Z' fill='${c[3]}'/><circle cx='150' cy='215' r='19' fill='${c[5]}'/><circle cx='255' cy='215' r='19' fill='${c[5]}'/></g>`; break;
    default: g = sky + cloud(80, 60, .8) + ground + `<path d='M0 170 Q150 150 400 165' stroke='#A9764B' stroke-width='9' fill='none'/>` + [[140, 130, c[0]], [240, 120, c[4]], [310, 145, c[1]]].map(b => `<g><ellipse cx='${b[0]}' cy='${b[1]}' rx='26' ry='19' fill='${b[2]}' stroke='${c[5]}' stroke-width='3'/><circle cx='${b[0] + 16}' cy='${b[1] - 9}' r='12' fill='${b[2]}'/></g>`).join('');
  }
  return `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 400 300'><rect width='400' height='300' fill='${P.paper}'/><g stroke-linecap='round'>${g}</g></svg>`;
}

const artist = ARTIST();
// 拍摄批次
const batchNames = ['2026-12 客厅地板上的一叠画', '2026-11 幼儿园带回来的', '2026-10 旧文件夹扫描'];
const batchIds = batchNames.map((name, i) => Number(q.run(
  'INSERT INTO batch(name,shot_at,device,operator_id,prefill) VALUES(?,?,?,1,?)',
  name, `2026-${String(12 - i).padStart(2, '0')}-0${i + 3}`, '手机拍摄', JSON.stringify({})).lastInsertRowid));

let id = 0, undatedCount = 0, draftCount = 0;
const allIds = [];
for (let year = 2018; year <= 2025; year++) {
  for (let i = 0; i < 30; i++) {
    id++;
    const ti = Math.floor(r() * KINDS.length);
    const pal = pick(Object.keys(PAL));
    const color = pick(COLORS);
    const medium = pick(MEDIUMS);
    const month = 1 + Math.floor(r() * 12), day = 1 + Math.floor(r() * 28);
    const roll = r();
    const precision = roll > .82 ? 'season' : roll > .72 ? 'year' : roll > .55 ? 'month' : 'day';
    const isUndated = r() < .05 && undatedCount < 12;   // C4：留 12 件待补录
    if (isUndated) undatedCount++;
    const draft = r() < .025 && draftCount < 6;
    if (draft) draftCount++;
    const label = isUndated ? '' : displayDate(year, month, day, precision);
    const title = pick(TITLES) + (r() > .55 ? ' · ' + THEMES[ti] : '');
    const likes = 3 + Math.floor(r() * 95), stickers = Math.floor(r() * 40);
    const comments = Math.floor(r() * 6);
    const lqip = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='20' height='15'><rect width='20' height='15' fill='${color.hex}'/></svg>`)}`;
    q.run(`INSERT INTO artwork(id,title,artist_id,batch_id,year,month,day,date_precision,sort_key,
      display_date,age_at_creation,original_path,thumb_path,view_path,zoom_path,lqip,width,height,
      dominant_color_key,dominant_colors,medium,theme,story_text,child_quote,status,published_at,
      like_count,sticker_count,comment_count,shot_at,created_by,date_reviewed)
      VALUES(?,?,1,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?)`,
      id, title, pick(batchIds), year, month, day, precision,
      sortKey(year, month, day, precision), label, ageAt(artist, year, month),
      `seed/${id}.svg`, `${id}/thumb.svg`, `${id}/view.svg`, `${id}/zoom.svg`,
      lqip, 400, 300, color.k, JSON.stringify([color.hex, color.hex]), medium, THEMES[ti],
      r() > .28 ? pick(STORIES) : null, r() > .18 ? pick(QUOTES) : null,
      draft ? 'draft' : 'published', draft ? null : `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      likes, stickers, comments, `2026-${String(10 + Math.floor(r() * 2)).padStart(2, '0')}-${String(1 + Math.floor(r() * 28)).padStart(2, '0')}`, isUndated ? 0 : 1);
    syncTags(id, [THEMES[ti], medium]);
    allIds.push(id);
    // 写派生图（三档 SVG 内容一致，真实部署时替换为不同尺寸 WebP）
    const dir = path.join(PATHS.derived, String(id));
    fs.mkdirSync(dir, { recursive: true });
    const svg = artSVG(KINDS[ti], pal, id * 37);
    for (const kind of ['thumb', 'view', 'zoom']) fs.writeFileSync(path.join(dir, `${kind}.svg`), svg);
    // 审核通过的留言
    for (let k = 0; k < comments; k++) {
      const n = pick(NOTES);
      q.run(`INSERT INTO interaction(type,target_id,vid_hash,actor_name,actor_role,content,status,created_at)
             VALUES('comment',?,?,?,?,?,'approved',?)`, id, `seed-${id}-${k}`, n[1], n[2], n[0],
      `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T10:00:00Z`);
    }
  }
}
// 待审核留言（后台审核台有活儿）
for (let k = 0; k < 6; k++) {
  const n = NOTES[k % NOTES.length];
  q.run(`INSERT INTO interaction(type,target_id,vid_hash,actor_name,actor_role,content,status)
         VALUES('comment',?,?,?,?,?,'pending')`, allIds[10 + k * 7], `pending-${k}`, n[1], n[2], n[0]);
}

// 画册（沿用 PRD/原型的四个策展主题）
const ALBUMS = [
  ['第一年：看不出是什么的画', '3–4 岁 · 涂鸦期', '那些被认真保存下来的「乱七八糟」'],
  ['我给世界上色', '色彩特展 · 2021–2023', '关于红、黄、蓝，还有六种颜色的太阳'],
  ['动物园住在我家', '主题画册 · 动物与想象', '会飞的鱼、不吃肉的恐龙、打瞌睡的猫'],
  ['年度汇报展 · 2025', '限时特展 · 已归档', '这一年最想留下来的 12 张'],
];
ALBUMS.forEach((a, i) => {
  const aid = Number(q.run(`INSERT INTO album(title,subtitle,foreword,status) VALUES(?,?,?,'published')`, a[0], a[1], a[2]).lastInsertRowid);
  const picks = allIds.filter(x => i === 0 ? x <= 30 : i === 1 ? x > 90 && x <= 180 : i === 2 ? x % 4 === 0 : x > 210).slice(0, 12);
  picks.forEach((artId, n) => q.run('INSERT OR IGNORE INTO album_item(album_id,artwork_id,sort_order,page_caption) VALUES(?,?,?,?)',
    aid, artId, n, n === 0 ? '翻开第一页' : null));
});

setSetting('today_artwork_id', allIds[Math.floor(allIds.length / 2)]);
logOp(1, 'seed.generate', null, { total: id, undated: undatedCount, drafts: draftCount });
console.log(`✓ 生成 ${id} 件作品（2018–2025，每年 30 张）`);
console.log(`  待补录创作时间 ${undatedCount} 件 · 草稿 ${draftCount} 件 · 待审核留言 6 条 · 画册 4 个`);
console.log(`  派生图目录 ${PATHS.derived}`);
