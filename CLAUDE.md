# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

ProFlow (个人项目管理中心) is a **static multi-page web app** (~18 `.html` pages) backed by **three independent, zero-dependency Node services** for local use. The frontend is hand-written vanilla JS + a single CSS file, and the local backends use only Node built-ins.

The UI and all comments/docs are in Chinese. Match that when editing.

**Two backend deployments (parallel, kept in sync):**
- **Local** — `proflow-api/server.js` (full features incl. notes + Hermes), uses `node:sqlite`, file DB. Unchanged, zero-dep.
- **Cloud** — `api/[...path].js` (Vercel serverless function) + `lib/db.js` (libSQL/Turso), the "cloud twin" of server.js covering only the deployable MVP routes (auth/users/projects/tasks/stats/activity/resources/github). **Notes + Hermes are local-only and return 501 in the cloud.** This is the one place with an `npm` dependency (`@libsql/client`). See `DEPLOY.md`.
- The frontend auto-detects environment (`auth.js` / `app.js`): local → `http://127.0.0.1:8787`; hosted → same-origin `/api`. When editing a backend route, **update both `server.js` and `api/[...path].js`** to keep them in sync.

## Running

Open the frontend by serving the repo root statically (or opening `login.html` in a browser). The two core services must be started separately:

```powershell
# Team API + notes + GitHub + resources (port 8787) — requires Node >= 22.5 (uses node:sqlite)
cd proflow-api ; node server.js          # or double-click start.bat

# Hermes assistant bridge (port 8765) — spawns the local `hermes` CLI
cd hermes-bridge ; node server.js        # or start.bat / run-hidden.vbs (already auto-starts on login)
```

- All services bind **127.0.0.1 only** (local use; never expose publicly). Each has dupe-launch protection (exits if its port is taken).
- Health checks (no auth): `GET http://127.0.0.1:8787/health`, `GET http://127.0.0.1:8765/health`.
- **Reset data**: delete `proflow-api/data/proflow.db` and restart — it re-seeds 4 demo members (password `proflow123`) + seed tasks.
- **Ports are hardcoded on both sides.** If you change `PROFLOW_API_PORT` (8787) or `HERMES_BRIDGE_PORT` (8765), also update the matching `API` / `PROFLOW_API` / `BRIDGE_URL` constants in `js/auth.js`, `js/app.js`, and `js/hermes-assistant.js`.

## Frontend architecture

Pages are plain HTML shells. Two scripts drive every protected page, loaded before the page-specific module:

- **`js/app.js`** — runs on every internal page (NOT `login.html`). On `DOMContentLoaded` it injects the shared sidebar + topbar + quick-add modal into the `#app` slot, so the 18 pages stay visually identical without duplicating chrome. It also contains the synchronous **auth guard** (no `proflow_token` → immediate redirect to `login.html`), the `NAV`/`ICONS` definitions, and all generic interactions (mobile menu, search filter via `[data-search]`, tabs, modals, number/progress animations, kanban drag-drop, logout). Each page declares its identity via `<body data-page="..." data-title="...">`.
- **`js/auth.js`** — defines the global `window.Auth` module: `login/register/logout`, `token()`/`user()` (persisted in `localStorage` as `proflow_token` / `proflow_user`), `requireAuth()`, and **`authFetch()`** — the wrapper every protected call must use; it attaches the Bearer token and auto-logs-out on `401`.

Page-specific modules (`js/tasks.js`, `notes.js`, `files.js`, `github.js`, `github-cards.js`, `focus.js`, `hermes-assistant.js`) all start by checking `window.Auth` / `Auth.token()` and route their requests through `Auth.authFetch`. Styling is one file, `css/style.css`, driven by CSS variables (light/dark theme).

Note: `js/swap.js`, `js/scroll.js`, `js/validate.js` are standalone coursework demos (交换图像 / 连续滚动 / 表单验证 for the《网页设计》assignment) — they are not part of the app's auth/data flow.

## Backend: proflow-api (port 8787)

Single `server.js`, raw `http` + `node:sqlite` (`DatabaseSync`) + `node:crypto`. DB at `proflow-api/data/proflow.db`. Concerns within the one file:

- **Auth** — `scrypt` salted hashes (never plaintext); login issues a 30-day Bearer token. Protected routes require `Authorization: Bearer <token>` → else `401`.
- **Tasks** — a single shared workspace (all members see all tasks). Each task has a *creator* and an *assignee* ("publishing a task" = assigning it). Permission rules: any logged-in member can list/create; **PATCH** allowed for creator or assignee; **DELETE** for creator only (→ `403` on violation).
- **Notes** — reads/writes **real `.md` files in a local Obsidian vault** (configured via `vault.config.json` `vaultPath` or env `PROFLOW_VAULT`, switchable at runtime). All paths are sanitized: vault-relative `.md`/images only, rejecting `..` traversal, absolute-path escape, and dot-dirs (`.obsidian`, `.git`, `.trash`, …). Images resolve via a whole-vault filename-fallback index for Obsidian's `![[file.png]]` syntax. Obsidian *plugin* rendering (Dataview, Kanban, etc.) is intentionally not reproducible.
- **Resources / GitHub** — `/api/resources` curates external doc links (Tencent Docs / IMA / local / link, kind auto-detected from URL). `/api/github/*` stores a PAT and proxies repo/PR/issue summaries.

Read `proflow-api/README.md` for the full endpoint table and the rationale behind the backend-mediated vault/resource design.

## Backend: hermes-bridge (port 8765)

`server.js` `spawn`s the local `hermes` CLI (`hermes -z "<prompt>" --continue <session> --cli`) because browsers can't run local executables. Multi-turn context is kept per-browser via `--continue <session>`; calls are serialized per session to avoid corrupting context. `HERMES_BIN` defaults to the detected path under `%LocalAppData%\hermes\...`. See `hermes-bridge/README.md`.
