# 小小画家 · 线上画展

> 一位孩子的绘画作品线上展馆。把线下拍摄的画作整理、补录创作时间后公开展出，
> 让亲友可以随时翻看、留言、互动。
>
> 前台完全公开，后台由馆长管理；**单台 2 核 2G 轻量服务器即可运行，零强制第三方依赖**。

**在线预览**：<http://124.220.187.124/> 　·　**后台入口**：`/admin/`（需管理员登录）

---

## 一、项目定位

这是一个从需求文档、高保真原型到技术方案、代码实现完整走下来的个人项目，规模按真实场景收敛：

- 作品来自**一位孩子**，每年约 30 张，由馆长线下拍摄后上传
- 早期画作常缺创作时间，后台提供**创作时间补全工作台**，支持批量补录与模糊时间（如"2021 年春"）
- 前台**完全公开、无需登录**；本版本**不开放观众投稿**，**不提供年度画册导出**
- 展示与交互尽量丰富：画廊、时间轴、画册、留言墙、点赞贴纸、搜索、沉浸式灯箱，并适配手机端

需求范围与取舍记录在 `01_产品需求文档_PRD.md`，原型见 `02_` / `03_` 两份 HTML。

---

## 二、功能一览

### 前台（公开访问）

| 模块 | 说明 |
| --- | --- |
| 画廊 | 响应式瀑布流，按年份 / 主题 / 标签筛选，渐进式加载（LQIP 占位） |
| 时间轴 | 按创作年份串起作品，支持模糊时间的作品单独呈现 |
| 画册 |  curated 主题画册与翻页阅读器 |
| 作品灯箱 | 大图查看、三档派生图切换、沉浸模式、上下作品导航、移动端上下布局 |
| 留言与互动 | 留言墙、点赞、贴纸；评论**先审后发**，唯一索引防止重复刷 |
| 搜索 | 中文全文检索（FTS5 `trigram`），1–2 字短词自动回退 `LIKE` |
| 小画家档案 | 单档案展示，昵称化，不出现真实姓名与学校 |

### 后台（管理员）

| 模块 | 说明 |
| --- | --- |
| 登录 | JWT（HMAC-SHA256）+ scrypt 密码哈希 |
| 作品上传 | 流式接收原图，自动排队生成派生图，支持批量 |
| 创作时间补全 | 待补录列表 + 批量补录，是本版本的核心工作台 |
| 作品管理 | 增删改查、归档、标签与主题维护 |
| 内容审核 | 留言 / 贴纸审核与开关 |
| 数据看板 | 作品量、互动量、访客趋势 |
| 系统设置 / 日志 | 公开范围锁定、互动总开关、操作日志可追溯 |
| 修改密码 | 系统设置页校验原密码后更新登录密码，改完需重新登录 |
| 导出 / 备份 | 元数据 CSV 导出、数据库与图片备份脚本 |

---

## 三、技术实现

| 层 | 选型 |
| --- | --- |
| 运行时 | Node.js >= 22.5（ESM、原生 `http`、内置 `node:sqlite`） |
| 数据库 | SQLite，WAL 模式、FTS5 `trigram` 全文索引、幂等索引、老库缺列自动迁移 |
| 鉴权 | 自实现 JWT（HMAC-SHA256）+ scrypt；访客 vid / IP **只存 HMAC 哈希** |
| 图片 | 原图与派生图分离；三档 WebP/SVG + LQIP，无依赖时用 Canvas 降级生成，`sharp` 可选 |
| 前端 | 原生 HTML / CSS / JavaScript，无构建步骤，四档响应式断点 |
| 网关 | Nginx：`/media/` 静态直出并永久缓存，页面与 `/api/` 反向代理，限流 |
| 进程 | systemd 托管，内存上限 200M，进程内 `unref` 定时器充当图片 Worker |
| 依赖 | **零强制第三方依赖**（仅 `sharp` 为可选加速） |

```mermaid
flowchart LR
    A[浏览器 / 手机] --> B[Nginx :80]
    B -->|/media/ 静态直出| C[(/data/gallery/derived)]
    B -->|页面与 /api/ 反代| D[Node 22 :3000]
    D --> E[(SQLite WAL + FTS5)]
    D -->|进程内 Worker| F[派生图生成]
    D --> G[原图目录 仅本地可达]
```

设计目标是在 2 核 2G 上长期稳定运行：按约 240–270 件作品估算，数据与派生图合计约 1.2 GB，常驻内存约 16 MB。完整容量与资源预算见 `04_技术开发方案_架构设计.md`。

---

## 四、快速开始（本地）

环境要求：**Node.js 22.5 及以上**（用到 `node:sqlite`，低版本无法运行）。

```bash
git clone git@github.com:baguatu/littlepainter.git
cd littlepainter/app

./start.sh            # Windows 用 start.bat；首次启动自动生成演示数据
# 前台  http://127.0.0.1:3000/
# 后台  http://127.0.0.1:3000/admin/

npm run seed          # 手动灌入 240 件演示数据（--force 会清空重建，慎用）
npm run check         # 55 项端到端验收
npm run init          # 创建 / 重置管理员账号（--check 只校验不修改）
```

`npm start` 等价于 `node server/index.js`，不会自动生成演示数据；想开箱即用请用 `start.sh`。

数据默认写在 `app/data/`（`db/`、`original/`、`derived/`、`tmp/`），生产环境用 `GALLERY_DATA` 指向独立数据目录。

---

## 五、生产部署（2 核 2G 单机）

参考配置都在 `deploy/`，目标机为 CentOS 7 / systemd 219，目录布局如下：

| 路径 | 内容 |
| --- | --- |
| `/opt/gallery/` | 应用代码（`app/` 下的内容） |
| `/data/gallery/` | 数据：`db/`、`original/`、`derived/`、`tmp/` |
| `/etc/gallery.env` | 环境变量，**权限 600，属主运行用户** |
| `/etc/systemd/system/gallery-api.service` | 进程托管 |
| `/app/nginx/conf/nginx.conf` + `gallery.conf` | Nginx 主配置与唯一站点 |

```bash
# 1. 建立运行用户与目录
useradd -r -s /sbin/nologin gallery
mkdir -p /data/gallery && chown -R gallery:gallery /data/gallery

# 2. 配置环境变量（模板 deploy/.env.example）
cp deploy/.env.example /etc/gallery.env && chmod 600 /etc/gallery.env

# 3. 注册服务
cp deploy/gallery-api.service /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now gallery-api

# 4. Nginx：主配置 http{} 末尾 include gallery.conf，然后重载
nginx -t && nginx -s reload
```

### 关键环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` / `HOST` | `3000` / `127.0.0.1` | 只监听本机，由 Nginx 反代 |
| `GALLERY_DATA` | `app/data` | 数据根目录，生产设为 `/data/gallery` |
| `GALLERY_ADMIN_USER` | `curator` | 后台账号 |
| `GALLERY_ADMIN_PASSWORD` | 留空 | **必须设置为强密码**，留空会使用代码内置的不安全默认值 |
| `GALLERY_SECRET` | 留空 | 留空则自动生成并落盘 `db/.secret`；建议 `openssl rand -hex 32` 显式指定 |
| `GALLERY_MAX_UPLOAD` | `33554432` | 单图上限 32 MB |
| `GALLERY_TOKEN_TTL` | `604800` | 后台登录有效期（秒） |
| `GALLERY_WORKER_POLL` | `1500` | 图片 Worker 轮询间隔（ms） |

`deploy/backup.sh` 与 `deploy/smoke.sh` 分别用于定时备份和部署后冒烟检查。

---

## 六、安全与隐私

- **首次部署必做**：设置 `GALLERY_ADMIN_PASSWORD` 与独立的 `GALLERY_SECRET`，把 `/etc/gallery.env` 设为 600；切勿把 env、密钥、数据库、备份包提交进仓库
- **密钥轮换**：删除 `db/.secret` 后重启服务会自动生成新密钥；已签发的后台 token 随即失效，需重新登录（访客匿名哈希也会变化）
- **原图隔离**：原图目录不在任何 Nginx 配置中，公网不可达；对外只有 `/media/` 下的派生图
- **儿童隐私**：昵称化展示，不收集真实姓名 / 学校，不开放儿童注册；访客 vid 与 IP 只以 HMAC 哈希入库，评论先审后发
- **本仓库内容**：只包含源码与文档；`app/data/`、`.secret`、`*.key`、备份归档、`.workbuddy/` 等均由 `.gitignore` 排除

---

## 七、文档索引

| 文件 | 内容 |
| --- | --- |
| `01_产品需求文档_PRD.md` | 需求文档：前台 53 项 / 后台 34 项功能、优先级与验收标准 |
| `02_前台展示原型.html` | 前台高保真交互原型 |
| `03_后台管理原型.html` | 后台高保真交互原型 |
| `04_技术开发方案_架构设计.md` | 架构、数据模型、接口、容量预算与部署方案 |
| `index.html` | 项目总览页 |
| `deploy/` | Nginx、systemd、环境变量模板、备份与冒烟脚本 |
| `app/scripts/check.js` | 55 项端到端验收脚本 |

---

**V1.1** · 最近更新：2026-12-14
