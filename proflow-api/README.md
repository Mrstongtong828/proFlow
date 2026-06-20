# ProFlow · 团队任务后端 API

第 2 步：从「单机任务持久化」升级为**多用户团队系统**——
用户系统 + 会话认证 + 任务归属（单一共享工作区，「发布任务」= 指派给指定成员）。

## 技术

- **零依赖**：Node 内置 `node:sqlite`（需 Node ≥ 22.5）+ `node:crypto`，无需 `npm install`
- **密码**：`scrypt` 加盐哈希，数据库只存盐 + 哈希，绝不存明文
- **会话**：登录后发 Bearer Token（`crypto.randomBytes`），有效期 30 天，受保护接口需带
- 数据库：`proflow-api/data/proflow.db`（首次启动自动建库并写入 4 名演示成员 + 演示任务）

## 启动

双击 `start.bat`，或：

```powershell
node server.js
```

看到「团队任务 API 已启动」即可。保持窗口开着，打开 ProFlow 的**登录页** `login.html`。

> 带防重复启动保护，端口被占用时新实例自动退出。

## 演示账号

首次启动自动创建 4 名成员，初始密码均为 `proflow123`：

| 邮箱 | 姓名 | 角色 |
|------|------|------|
| `2974289698@qq.com` | 吴彤彤 | 项目负责人 |
| `wang@example.com` | 王同学 | 前端开发 |
| `chen@example.com` | 陈晨 | UI 设计师 |
| `teacher@example.com` | 李老师 | 毕设导师 |

也可以在登录页点「注册」自助创建新账号。

## 接口

### 认证 `/api/auth/*`

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/auth/register` | 注册 `{ name, email, password }` → `{ user, token }`（密码 ≥ 6 位） |
| POST | `/api/auth/login` | 登录 `{ email, password }` → `{ user, token }` |
| POST | `/api/auth/logout` | 登出（销毁当前会话，需带 Token） |
| GET | `/api/auth/me` | 当前登录用户（需带 Token） |

### 成员 / 任务（**均需登录**，请求头带 `Authorization: Bearer <token>`）

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/users` | 成员列表（用于「指派给」下拉，不含密码字段） |
| GET | `/api/tasks` | 任务列表（共享工作区，全员可见）；`?mine=1` 只看指派给我的 |
| POST | `/api/tasks` | 发布任务，`{ title, project, priority, due, assignee_id }`，不传 `assignee_id` 则指派给自己 |
| PATCH | `/api/tasks/:id` | 更新部分字段，如 `{ "done": true }` 或改派 `{ "assignee_id": 3 }` |
| DELETE | `/api/tasks/:id` | 删除任务 |

任务字段额外带：`creator_id` / `creator_name`（发布者）、`assignee_id` / `assignee_name` / `assignee_color`（被指派者）。

### 权限规则

- 列表、发布：任意已登录成员
- 修改（PATCH）：**发布者**或**被指派者**
- 删除（DELETE）：**仅发布者**
- 未带有效 Token 访问受保护接口 → `401`；越权操作 → `403`

### 笔记 `/api/notes/*`（**需登录**，直接读写本地 Obsidian 仓库的真实 `.md` 文件）

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/notes` | 列出仓库内全部 `.md`（递归，按修改时间倒序，跳过 `.obsidian` 等点目录） |
| GET | `/api/notes/status` | 实时连接状态：`{ connected, vault, name, count }`（前端状态徽章每 5 秒轮询；未连接时也可用） |
| GET | `/api/notes/vaults` | 枚举本机 Obsidian 登记过的仓库（读 `obsidian.json`）+ 当前连接（未连接时也可用） |
| POST | `/api/notes/vault` | 一键连接/切换仓库 `{ path }`，校验目录存在后热更新并持久化（无效路径 → `400`） |
| GET | `/api/notes/vault` | 当前仓库路径与名称 |
| GET | `/api/notes/asset?path=文件名&token=` | 服务仓库内图片（`![[img]]` / `![](rel)` 内联展示用；含全库文件名回退；`<img>` 用 `?token=` 鉴权；非图片/越界 → `404`） |
| GET | `/api/notes/file?path=相对路径` | 读取单篇内容 |
| POST | `/api/notes` | 新建 `{ path, content }`（同名已存在 → `409`，可带子文件夹自动创建） |
| POST | `/api/notes/rename` | 重命名/移动 `{ from, to }`（目标已存在 → `409`，自动建目标文件夹） |
| PUT | `/api/notes/file` | 保存/覆盖 `{ path, content }` |
| DELETE | `/api/notes/file?path=相对路径` | 删除该 `.md` 文件 |

**仓库配置**：`proflow-api/vault.config.json` 里的 `vaultPath`，或用环境变量 `PROFLOW_VAULT` 覆盖（改后重启生效）。
当前连接：`D:\tongtong`。

**安全防护**：所有路径都经过校验——只允许仓库内的 `.md`/图片，拒绝 `..` 越界、绝对路径逃逸、`.obsidian`/`.git`/`.trash` 等点目录（实测 `../`、`%2f`、`C:\Windows\...`、越界 rename、`.md` 当图片取均被拒）。前端 `notes.html` 提供「左侧**可折叠文件夹树** + 右侧预览/编辑」工作台，支持新建 / 保存 / **重命名·移动** / 删除，编辑保存即写回真实文件，并支持 `[[wikilink]]` 互跳与「在 Obsidian 打开」。

### 一键连接 Obsidian + 实时状态

笔记页右上角有**「🔗 连接 Obsidian」**按钮与**在线状态徽章**：点击弹出面板，列出本机 Obsidian 登记过的仓库（也可手动粘贴绝对路径），选中即热切换并持久化；状态徽章每 5 秒轮询 `/api/notes/status`，**绿点=已连接（显示仓库名+笔记数）**，灰点=未连接/后端离线。

> 浏览器出于安全无法读取本机文件夹的真实路径，因此「选择仓库」由**后端**枚举 Obsidian 的 `obsidian.json` 提供，手动路径也必须是后端所在电脑上的真实目录——这是纯前端文件选择框做不到的，所以走了后端方案。

### Obsidian 图片与插件

- **图片现在能显示了**：渲染器支持 Obsidian 的 `![[图片.png]]` 嵌入语法和标准 `![](相对路径)`，图片经 `/api/notes/asset` 从仓库读出（你的图片实际在 `附件/` 子目录，靠**全库文件名回退**自动找到）。
- **Callout 提示框**：`> [!note]` / `> [!warning]` / `> [!tip]` 等会渲染成带色块的提示框。
- **插件效果无法还原**：Dataview、Kanban、Excalidraw、Templater 等是 Obsidian 插件在其自有 JS 运行时里渲染的，普通网页没有这套运行时，**原理上无法在本站复现**。需要插件效果请仍用 Obsidian 本体（笔记里的「在 Obsidian 打开」按钮可直接跳过去）。

## 资料中心（腾讯文档 / IMA / 本地 / 链接）

「文件资料」页升级为**资料中心 Hub**：统一收录外部资料并直达，不读取内容、只做收录+打开+预览。

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/resources` | 列出全部收录（共享工作区，带添加人） |
| POST | `/api/resources` | 收录 `{ url, title?, project?, kind? }`，不传 `kind` 时按 URL **自动识别** |
| DELETE | `/api/resources/:id` | 移除收录（只删这条记录，不动原文档/文件） |

**自动识别规则**：`docs.qq.com`/`doc.weixin.qq.com` → `tencent_doc`；`ima.qq.com`/`imacopilot:` → `ima`；`X:\…`/`file:`/`\\…` → `local`；其余 → `link`。

**前端能力**：
- **腾讯文档** —— 卡片「在浏览器打开」+ 「内嵌预览」（iframe；若文档禁止内嵌会空白，提示改用浏览器打开）。
- **本地 IMA** —— 因 IMA 知识库内容在云端 + 不可解析的本地缓存，**无法读取内容**；改为收录 IMA 链接卡片 + **「打开 IMA」**按钮，经本机已注册的 `imacopilot://` 协议一键拉起桌面应用。
- **本地文件** —— 卡片显示路径，「打开位置」（`file://`，受浏览器安全策略限制）+ 「复制路径」。
- **链接** —— 直接新标签打开。

> 为什么不直接同步内容：腾讯文档要走开放平台 OAuth（需注册应用+审批），IMA 没有公开本地接口。链接收录 + 协议唤起是本机零依赖、立刻可用的可靠方案。

## 全站登录守卫与任务↔笔记联动

- **登录守卫**：`js/app.js` 统一拦截——任意内页未登录都会被踢回 `login.html`，侧栏/顶栏自动显示当前登录用户的头像与姓名，顶栏新增「退出登录」按钮（`login.html` 不加载 app.js，不受影响）。
- **任务引用笔记**：任务标题里写 `[[笔记名]]` 或 `[[笔记名|别名]]`，在任务清单里渲染成 🔗 链接，点击跳转 `notes.html?open=笔记名` 并自动打开对应 `.md`（按标题或路径解析）。

## 健康检查

`GET /health` → `{ ok: true, ... }`（不需登录）。

## 配置

| 环境变量 | 默认 | 说明 |
|----------|------|------|
| `PROFLOW_API_PORT` | `8787` | 端口（改了要同步改 `js/auth.js` 与 `js/tasks.js` 里的 `API`） |

## 重置数据

删除 `data/proflow.db` 后重启，会重新生成演示成员与种子任务。

## 安全

只监听 `127.0.0.1`，仅本机使用，不要暴露到公网。生产环境还需启用 HTTPS、限流与更强的会话管理。
