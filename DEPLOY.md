# ProFlow 上云部署指南（Vercel + Turso）

把 ProFlow 部署成**全团队可联网使用**的在线应用。前端托管在 Vercel，
后端是 Vercel Serverless 函数（`api/[...path].js`），数据存在 Turso（云端 SQLite）。

> ⚠️ 云端版本**不含笔记和 Hermes 助手**——它们读取你本机的 Obsidian 仓库 /
> 调用本机程序，任何云端都无法运行。本地用 `proflow-api/server.js` 仍是全功能。

云端可用：登录注册 · 项目 · 任务 · 看板 · 统计 · 活动 · 资料中心 · GitHub 联动。

---

## 一、准备 Turso 数据库（约 5 分钟，免费）

1. 打开 https://turso.tech 用 GitHub 账号注册登录。
2. 新建一个数据库（Create Database），地区选离你们近的（如 `nrt` 东京 / `sin` 新加坡）。
3. 拿到两样东西：
   - **Database URL**：形如 `libsql://proflow-xxx.turso.io`
   - **Auth Token**：在数据库的 “Tokens / Create Token” 里生成
   （也可用 CLI：`turso db show <name> --url` 和 `turso db tokens create <name>`）

## 二、把代码推到 GitHub

本仓库的 git 根目录在上层文件夹，建议**把 `proflow/` 作为独立仓库**推送：

```powershell
cd "C:\Users\tong'tong\Documents\实验项目\proflow"
git init
git add .
git commit -m "feat: ProFlow 团队管理 MVP + Vercel/Turso 云端后端"
# 在 GitHub 新建空仓库 proflow，然后：
git branch -M main
git remote add origin https://github.com/<你的用户名>/proflow.git
git push -u origin main
```

`.gitignore` 已排除 `node_modules`、`.env`、本地数据库和含密钥的本地配置文件。

## 三、导入 Vercel 并配置（约 5 分钟）

1. 打开 https://vercel.com 用 GitHub 登录，**Add New → Project**，选刚推送的 `proflow` 仓库。
2. **Root Directory**：如果你单独推了 `proflow/` 仓库就保持默认；
   如果推的是包含 `proflow/` 的上层仓库，这里要选 `proflow`。
3. Framework Preset 选 **Other**（纯静态 + 函数，无需框架）。
4. 展开 **Environment Variables**，添加三个：
   | 变量名 | 值 |
   |---|---|
   | `TURSO_DATABASE_URL` | 第一步的 Database URL |
   | `TURSO_AUTH_TOKEN` | 第一步的 Auth Token |
   | `SEED_PASSWORD` | **你自己的强密码**（种子演示账号初始密码，别用默认 proflow123） |
   | `INVITE_CODE`（可选但**强烈建议**） | 一个只发给团队成员的邀请码。设了之后，公网上别人就算打开网址也无法注册进你们的共享工作区。注册页会自动出现「邀请码」输入框。 |
5. 点 **Deploy**。等构建完成会给你一个网址，如 `https://proflow-xxx.vercel.app`。

## 四、初始化数据库（首次必做）

数据库表和种子数据会在**第一次有人访问时自动创建**（冷启动跑 `ensureReady()`）。
所以直接打开部署好的网址 → 进入登录页，用种子账号登录即可：

- 邮箱：`2974289698@qq.com`
- 密码：你在 `SEED_PASSWORD` 里设的值（没设则是 `proflow123`）

> 想本地先把表建好/检查，也可以：在 `.env` 填好 `TURSO_*` 后运行
> `npm install && node scripts/init-db.mjs`。

## 五、团队成员怎么用

- 把网址发给成员，各自用 **注册** 建账号，或你用种子账号登录后在「协作成员」里让他们注册。
- 这是**单一共享工作区**：所有成员看到同一批项目和任务（适合团队协作）。
- 改密码 / 加成员：注册接口已开放；如需禁止公开注册，可在 `api/[...path].js`
  的 `register` 分支加一道邀请码校验。

---

## 安全提醒（务必）

1. **改掉种子密码**：通过 `SEED_PASSWORD` 设强密码；上线后尽快用各自真实账号。
2. `TURSO_AUTH_TOKEN` 只放 Vercel 环境变量，**绝不提交进 git**。
3. GitHub 联动的 PAT 会存到数据库 `settings` 表（不再是本地文件），注意 token 权限最小化。

### GitHub PAT 该给哪些权限

在 GitHub → Settings → Developer settings → **Personal access tokens** 生成。两种都行：

- **Fine-grained token（推荐，权限更细）**：Repository access 选你要联动的仓库；
  Permissions 给只读即可 —— `Contents: Read-only`、`Issues: Read-only`、
  `Pull requests: Read-only`、`Metadata: Read-only`（必选）。ProFlow 只读取
  PR/Issue/里程碑/提交摘要，**不需要任何写权限**。
- **Classic token**：勾 `repo`（私有库需要）或仅 `public_repo`（只联动公开库）。

填入位置：登录后进「GitHub 仓库」页粘贴保存；验证通过才会存库。
**注册邀请码（INVITE_CODE）≠ 这个 PAT**，两者无关：前者管"谁能注册"，后者管"读哪个 GitHub 仓库"。

## 本地开发（两套并存）

- **本地全功能**（含笔记 + Hermes）：照旧 `cd proflow-api; node server.js` + `hermes-bridge`，
  浏览器开 `login.html`。前端会自动识别本地环境，直连 `127.0.0.1:8787`。
- **本地模拟云端后端**（验证 Turso 版逻辑，落 `file:` 库）：`node scripts/dev-cloud.cjs`（端口 8788）。

## 常见问题

- **打开网址是 404 / 空白**：确认 Root Directory 指向含 `login.html` 的目录；根路径 `/` 默认进 `index.html`，未登录会自动跳 `login.html`。
- **接口 500、报 DB 连接失败**：检查三个环境变量是否填对、Turso 数据库是否在线。
- **健康检查**：`GET https://你的域名/api/health` 应返回 `{"ok":true}`。
- **想重置数据**：在 Turso 控制台删表或删库重建，再触发一次访问即可重新种子。
