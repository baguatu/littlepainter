-- ============================================================
-- 小小画家 · 线上画展  SQLite 建表脚本
-- 目标：SQLite >= 3.40（需 FTS5 trigram / RETURNING / JSON1）
-- 用法：sqlite3 /data/gallery/db/gallery.db < schema.sql
-- ============================================================
PRAGMA journal_mode = WAL;
PRAGMA synchronous  = NORMAL;
PRAGMA cache_size   = -64000;   -- 64 MB 页缓存
PRAGMA busy_timeout = 5000;
PRAGMA foreign_keys = ON;
PRAGMA temp_store   = MEMORY;

-- ---------- 后台账号 / 权限 / 日志（先建，供其他表外键引用） ----------
CREATE TABLE IF NOT EXISTS user (
  id            INTEGER PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,             -- argon2id
  role          TEXT NOT NULL CHECK(role IN ('admin','auditor','provider')),
  display_name  TEXT,
  last_login_at TEXT,
  status        TEXT NOT NULL DEFAULT 'active',
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS operation_log (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER REFERENCES user(id),
  action     TEXT NOT NULL,
  target     TEXT,
  detail     TEXT,
  result     TEXT NOT NULL DEFAULT 'success',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_log_time ON operation_log(created_at DESC);

-- ---------- 小画家（严禁存真实姓名/学校/住址） ----------
CREATE TABLE IF NOT EXISTS artist (
  id            INTEGER PRIMARY KEY,
  nickname      TEXT    NOT NULL,
  birth_month   TEXT,                       -- 'YYYY-MM'，用于自动算年龄
  avatar_path   TEXT,
  bio           TEXT,
  milestones    TEXT    NOT NULL DEFAULT '[]',  -- JSON: [{year, text}]
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ---------- 拍摄批次 ----------
CREATE TABLE IF NOT EXISTS batch (
  id            INTEGER PRIMARY KEY,
  name          TEXT    NOT NULL,
  shot_at       TEXT,                       -- 拍摄日期
  device        TEXT,
  operator_id   INTEGER REFERENCES user(id),
  prefill       TEXT    NOT NULL DEFAULT '{}', -- JSON: 创作时间/精度/材质/标签
  status        TEXT    NOT NULL DEFAULT 'open'
                CHECK(status IN ('open','processing','done')),
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ---------- 作品（核心表） ----------
CREATE TABLE IF NOT EXISTS artwork (
  id                INTEGER PRIMARY KEY,
  title             TEXT    NOT NULL DEFAULT '未命名',
  artist_id         INTEGER NOT NULL REFERENCES artist(id),
  batch_id          INTEGER REFERENCES batch(id),

  -- 创作时间（≠拍摄时间 ≠上传时间）
  year              INTEGER NOT NULL,
  month             INTEGER,
  day               INTEGER,
  date_precision    TEXT    NOT NULL DEFAULT 'year'
                    CHECK(date_precision IN ('day','month','season','year','approx')),
  sort_key          INTEGER NOT NULL,       -- year*10000+month*100+day，模糊取中值
  display_date      TEXT    NOT NULL DEFAULT '',  -- 原文展示「约 2021 年春」；空=待馆长补录（FR-B-35）
  age_at_creation   TEXT,                  -- 自动计算，可人工覆盖
  date_reviewed     INTEGER NOT NULL DEFAULT 0,  -- FR-B-35：馆长已确认过创作时间（0 才进待补录队列）

  -- 图片（原图归档 + 三档派生）
  original_path     TEXT    NOT NULL,
  thumb_path        TEXT,
  view_path         TEXT,
  zoom_path         TEXT,
  lqip              TEXT,                   -- 20px webp base64
  width             INTEGER,
  height            INTEGER,
  dominant_color_key TEXT,                  -- red/yellow/green/blue/purple → 色卡找画
  dominant_colors   TEXT    NOT NULL DEFAULT '[]',  -- JSON 主色数组
  phash             TEXT,                   -- 感知哈希，用于去重
  edit_params       TEXT    NOT NULL DEFAULT '{}',  -- JSON：旋转/四点裁切/亮度/白平衡；原图永不修改

  -- 元数据
  medium            TEXT,
  theme             TEXT,                    -- 主主题（对应标签字典「主题」类，用于筛选/时光机同年同题）
  paper_size        TEXT,
  story_text        TEXT,
  child_quote       TEXT,
  tag_text          TEXT    NOT NULL DEFAULT '',  -- 标签拼接文本，供 FTS5 外部内容表检索，应用层维护
  milestone         TEXT,
  shot_at           TEXT,                   -- EXIF 拍摄时间
  shot_device       TEXT,

  -- 状态与展示
  status            TEXT    NOT NULL DEFAULT 'draft'
                    CHECK(status IN ('draft','pending','published','archived')),
  visibility        TEXT    NOT NULL DEFAULT 'public'
                    CHECK(visibility IN ('public','link_only','password')),  -- C1 固定 public，后两者仅为未来扩展保留、本版不启用
  allow_interaction INTEGER NOT NULL DEFAULT 1,
  watermark         INTEGER NOT NULL DEFAULT 1,
  has_face          INTEGER NOT NULL DEFAULT 0,
  is_featured       INTEGER NOT NULL DEFAULT 0,
  sort_order        INTEGER NOT NULL DEFAULT 0,

  -- 冗余计数（避免 COUNT 查询）
  view_count        INTEGER NOT NULL DEFAULT 0,
  like_count        INTEGER NOT NULL DEFAULT 0,
  sticker_count     INTEGER NOT NULL DEFAULT 0,
  comment_count     INTEGER NOT NULL DEFAULT 0,
  share_count       INTEGER NOT NULL DEFAULT 0,

  published_at      TEXT,
  created_by        INTEGER REFERENCES user(id),
  updated_by        INTEGER REFERENCES user(id),
  created_at        TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at        TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX idx_art_pub_sort ON artwork(status, sort_key DESC);
CREATE INDEX idx_art_year     ON artwork(year, status);
CREATE INDEX idx_art_artist   ON artwork(artist_id, status);
CREATE INDEX idx_art_medium   ON artwork(medium, status);
CREATE INDEX idx_art_theme    ON artwork(theme, status);
CREATE INDEX idx_art_color    ON artwork(dominant_color_key, status);
CREATE INDEX idx_art_batch    ON artwork(batch_id);
CREATE INDEX idx_art_featured ON artwork(is_featured, status);
CREATE INDEX idx_art_phash    ON artwork(phash);

-- ---------- 标签 ----------
CREATE TABLE IF NOT EXISTS tag (
  id         INTEGER PRIMARY KEY,
  category   TEXT NOT NULL,          -- 主题/材质/场景/情绪/色彩
  name       TEXT NOT NULL,
  color      TEXT,
  use_count  INTEGER NOT NULL DEFAULT 0,
  UNIQUE(category, name)
);
CREATE TABLE IF NOT EXISTS artwork_tag (
  artwork_id INTEGER NOT NULL REFERENCES artwork(id) ON DELETE CASCADE,
  tag_id     INTEGER NOT NULL REFERENCES tag(id)     ON DELETE CASCADE,
  PRIMARY KEY (artwork_id, tag_id)
);
CREATE INDEX idx_at_tag ON artwork_tag(tag_id, artwork_id);

-- ---------- 画册 / 特展 ----------
CREATE TABLE IF NOT EXISTS album (
  id          INTEGER PRIMARY KEY,
  title       TEXT NOT NULL,
  subtitle    TEXT,
  foreword    TEXT,
  epilogue    TEXT,
  cover_path  TEXT,
  start_at    TEXT,
  end_at      TEXT,
  status      TEXT NOT NULL DEFAULT 'draft'
              CHECK(status IN ('draft','published','archived')),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS album_item (
  album_id     INTEGER NOT NULL REFERENCES album(id)  ON DELETE CASCADE,
  artwork_id   INTEGER NOT NULL REFERENCES artwork(id) ON DELETE CASCADE,
  sort_order   INTEGER NOT NULL,
  page_caption TEXT,
  PRIMARY KEY (album_id, artwork_id)
);
CREATE INDEX idx_album_item ON album_item(album_id, sort_order);

-- ---------- 故事素材（花絮图 / 语音） ----------
CREATE TABLE IF NOT EXISTS story_asset (
  id         INTEGER PRIMARY KEY,
  artwork_id INTEGER NOT NULL REFERENCES artwork(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK(kind IN ('photo','audio')),
  path       TEXT NOT NULL,
  duration   INTEGER,
  caption    TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_story_art ON story_asset(artwork_id, kind);

-- ---------- 统一互动表（点赞/贴纸/评论/语音/收藏/投票/起名/画谜） ----------
CREATE TABLE IF NOT EXISTS interaction (
  id           INTEGER PRIMARY KEY,
  type         TEXT NOT NULL CHECK(type IN
                 ('like','sticker','comment','voice','favorite','vote','naming','guess')),
  target_id    INTEGER NOT NULL REFERENCES artwork(id) ON DELETE CASCADE,
  vid_hash     TEXT NOT NULL,             -- HMAC(vid, SECRET)，不存原始 vid/IP
  actor_name   TEXT,
  actor_role   TEXT,
  sticker_code TEXT,                      -- 贴纸种类
  content      TEXT,
  asset_path   TEXT,
  action_day   TEXT NOT NULL DEFAULT (date('now')),  -- 用于每日一次的唯一约束
  ip_hash      TEXT,
  status       TEXT NOT NULL DEFAULT 'pending'
               CHECK(status IN ('pending','approved','rejected')),
  reviewed_by  INTEGER REFERENCES user(id),
  reviewed_at  TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_inter_target ON interaction(target_id, status, type);
CREATE INDEX idx_inter_audit  ON interaction(status, created_at);
CREATE INDEX idx_inter_vid    ON interaction(vid_hash, created_at);

-- 防刷核心：同一 vid 对同一作品同一类型每天只能一次
CREATE UNIQUE INDEX uq_inter_daily ON interaction(target_id, vid_hash, type, action_day)
  WHERE type IN ('like','sticker','vote','favorite');

-- ---------- 图片任务队列（SQLite 表即队列） ----------
CREATE TABLE IF NOT EXISTS image_job (
  id           INTEGER PRIMARY KEY,
  artwork_id   INTEGER NOT NULL REFERENCES artwork(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL DEFAULT 'ingest'
               CHECK(kind IN ('ingest','rebuild')),
  status       TEXT NOT NULL DEFAULT 'pending'
               CHECK(status IN ('pending','doing','done','failed')),
  attempts     INTEGER NOT NULL DEFAULT 0,
  last_error   TEXT,
  claimed_at   TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  finished_at  TEXT
);
CREATE INDEX idx_job_claim ON image_job(status, created_at);
CREATE INDEX idx_job_art   ON image_job(artwork_id, status);

-- ---------- 系统设置（KV） ----------
CREATE TABLE IF NOT EXISTS setting (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
INSERT OR IGNORE INTO setting(key, value) VALUES
  ('site_visibility',        '"public"'),   -- C1 已确认完全公开，后台不提供切换
  ('interaction_master',     'true'),
  ('comment_pre_audit',      'true'),
  ('watermark_enabled',      'true'),
  ('face_blur_enabled',      'true'),
  ('media_base_url',         '"/media"'),
  ('cdn_enabled',            'false'),
  ('webp_quality',           '80'),
  ('capacity_alert_ratio',   '0.8'),
  ('today_artwork_id',       'null'),
  ('weekly_rotation',        'false');

-- ---------- 全文检索（trigram 支持中文子串） ----------
-- 注意：trigram 以 3 字符切片，查询串 >= 3 字符才可用 MATCH；
--       1~2 字中文词（如「彩虹」「恐龙」）由应用层回退到 LIKE '%q%'。
--       本版仅约 270 件作品，LIKE 全表扫描 < 1ms，无需额外分词器。
CREATE VIRTUAL TABLE IF NOT EXISTS artwork_fts USING fts5(
  title, story_text, child_quote, tag_text,
  content='artwork', content_rowid='id', tokenize='trigram'
);

-- 外部内容表：FTS 列名对应 artwork 实际列；触发器同步，tag_text 由应用层在打标签时拼接写入
CREATE TRIGGER IF NOT EXISTS artwork_ai AFTER INSERT ON artwork BEGIN
  INSERT INTO artwork_fts(rowid, title, story_text, child_quote, tag_text)
  VALUES (new.id, new.title, coalesce(new.story_text,''), coalesce(new.child_quote,''), coalesce(new.tag_text,''));
END;
CREATE TRIGGER IF NOT EXISTS artwork_ad AFTER DELETE ON artwork BEGIN
  INSERT INTO artwork_fts(artwork_fts, rowid, title, story_text, child_quote, tag_text)
  VALUES ('delete', old.id, old.title, coalesce(old.story_text,''), coalesce(old.child_quote,''), coalesce(old.tag_text,''));
END;
CREATE TRIGGER IF NOT EXISTS artwork_au AFTER UPDATE ON artwork BEGIN
  INSERT INTO artwork_fts(artwork_fts, rowid, title, story_text, child_quote, tag_text)
  VALUES ('delete', old.id, old.title, coalesce(old.story_text,''), coalesce(old.child_quote,''), coalesce(old.tag_text,''));
  INSERT INTO artwork_fts(rowid, title, story_text, child_quote, tag_text)
  VALUES (new.id, new.title, coalesce(new.story_text,''), coalesce(new.child_quote,''), coalesce(new.tag_text,''));
END;

-- ---------- 创作时间补全视图（FR-B-35） ----------
-- 待补录 = 展示文案为空，或仅有模糊精度；后台工作台按 batch 分组展示
CREATE VIEW IF NOT EXISTS v_undated AS
SELECT a.id, a.title, a.year, a.date_precision, a.display_date,
       a.batch_id, b.name AS batch_name, a.shot_at, a.original_path
FROM artwork a LEFT JOIN batch b ON b.id = a.batch_id
WHERE (a.display_date = '' OR a.date_precision IN ('year','approx')) AND a.date_reviewed = 0;

-- ---------- 初始数据 ----------
INSERT OR IGNORE INTO artist(id, nickname, birth_month, bio, milestones) VALUES
 (1, '小满', '2015-02', '从 3 岁那年第一张「看不出是什么」的涂鸦开始画起。',
  '[{"year":2018,"text":"3 岁 · 人生第一张涂鸦"},{"year":2021,"text":"幼儿园画画比赛 · 小小色彩奖"}]');

INSERT OR IGNORE INTO user(id, username, password_hash, role, display_name) VALUES
 (1, 'curator', 'REPLACE_WITH_ARGON2ID_HASH', 'admin', '馆长');
