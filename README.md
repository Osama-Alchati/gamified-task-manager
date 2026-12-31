# Questline — Gamified Task Manager

> Turn your projects into interactive RPG quest maps. Milestones are levels on an overworld map, daily tasks live inside them, and clearing a level earns XP, grows your streak, and unlocks dependent levels.

**Live App:** [https://gamified-task-manager-tau.vercel.app](https://gamified-task-manager-tau.vercel.app)  
Try it immediately in **Guest Mode** (saved locally in your browser) or sign in with **GitHub / Google** to sync your worlds across devices via Neon PostgreSQL.

---

## Key Features

- **Interactive DAG Overworld Map:** Visual level progression with cycle detection (`wouldCreateCycle`), automatic parent→child unlocking, boss levels, stepping-stone edges, fog-of-war on locked nodes, and smooth pan/zoom.
- **Builder Mode:** Drag levels on the canvas, branch new milestones, link/unlink dependencies (with cycle protection), and customize titles, icons, and XP bounties.
- **Multi-World Switcher & Templates:** Create and switch between multiple worlds (`Blank Canvas`, `Full-Stack Launch`, `Skill Mastery`, `Fitness Quest`), customize themes (`forest`, `desert`, `space`), and open direct `/worlds/[worldId]` links.
- **Gamification Engine:** XP curve, character levels, boss bounties, timezone-aware daily streaks (with clean streak reversal on task uncheck), 14-day activity heatmap, floating `+XP` effects, confetti, and optional 8-bit sound effects.
- **Rich Task Drawer & Markdown Notes:** Add, edit, toggle, and delete tasks with safe Markdown preview (XSS-safe URL allowlist) and clickable `- [ ]` / `- [x]` sub-checklists.
- **Activity Drawer:** Slide-over history log (desktop & mobile) with `All`, `Progress`, and `Edits` filters.
- **0 ms Optimistic Sync:** TanStack Query v5 FIFO mutation queue with instant UI feedback, automatic rollback on server errors, and `localStorage` snapshot resilience.
- **Multi-User Auth + Guest Mode:** Auth.js v5 (GitHub & Google OAuth) backed by Neon PostgreSQL for signed-in users, plus zero-friction local **Guest Mode** for visitors without signing up.

---

## Tech Stack

- **Framework:** Next.js `16.5` (App Router, Turbopack, `cacheComponents`), React `19`, TypeScript `5`
- **Styling & Animation:** Tailwind CSS `4`, Framer Motion, Canvas Confetti, Lucide Icons
- **State & Data Sync:** TanStack Query `v5`, Zustand
- **Database & ORM:** PostgreSQL (Neon Serverless) + Prisma `6` (with atomic in-memory fallback when `DATABASE_URL` is unset)
- **Authentication:** Auth.js `v5` (`next-auth@beta` + `@auth/prisma-adapter`) with GitHub & Google OAuth
- **Deployment:** Vercel (auto-deployed from `main`)

---

## Quick Start (Local Development)

### Prerequisites
- Node.js `20+` and `npm`
- *(Optional)* A PostgreSQL database (e.g. [Neon](https://neon.tech)) and GitHub/Google OAuth credentials

### 1. Clone & Install
```bash
git clone https://github.com/Osama-Alchati/gamified-task-manager.git
cd gamified-task-manager
npm install
```

### 2. Configure Environment Variables (Optional)
The app runs out of the box with zero `.env` setup (using an in-memory demo repository). To enable PostgreSQL persistence and multi-user OAuth:

```bash
cp .env.example .env
```

Fill in `.env` (never commit `.env` — it is ignored by `.gitignore`):
- `DATABASE_URL` & `DIRECT_URL` — Neon PostgreSQL pooled & direct connection strings
- `AUTH_SECRET` — random secret (`node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`)
- `AUTH_GITHUB_ID` / `AUTH_GITHUB_SECRET` — from GitHub Developer Settings → OAuth Apps
- `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET` — from Google Cloud Console → Google Auth Platform → Clients

Then apply Prisma migrations:
```bash
npx prisma migrate dev
```

### 3. Run Locally
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000).

---

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start local Next.js development server |
| `npm run build` | Production build (`next build`) |
| `npm run lint` | Run ESLint across the codebase |
| `npm test` | Run all **54 automated tests** across 21 suites (no external DB or OAuth required) |
| `npx tsc --noEmit` | Strict TypeScript typecheck |

---

## Project Structure

| Path | Purpose |
|---|---|
| `app/api/` | Dynamic REST API routes (`/api/questline`, `/api/worlds`, `/api/levels`, `/api/tasks`, `/api/activity`, `/api/preferences`, `/api/auth/*`) |
| `app/worlds/[worldId]/` | Direct dynamic world route |
| `auth.ts` & `lib/auth.ts` | Auth.js v5 config (GitHub/Google OAuth + Prisma adapter) and session bridge |
| `components/questline/` | Map canvas, HUD, Task Drawer, Activity Drawer, World Modal, Auth Modal, Markdown renderer |
| `lib/server/world-repository.ts` | Dual `PrismaQuestRepository` & `MemoryQuestRepository` with atomic DAG/XP/streak guards |
| `lib/client/` | Typed API client, TanStack Query optimistic FIFO sync (`useQuestlineSync`), Guest Mode, and auth session hook |
| `lib/questline/engine.ts` | Core quest engine, deterministic seed, timezone-aware streak logic |
| `lib/dag.ts`, `lib/gamification.ts`, `lib/graph-layout.ts`, `lib/markdown.ts`, `lib/world-templates.ts` | Pure DAG, XP/streak, layout, safe Markdown AST, and world template modules |
| `prisma/schema.prisma` & `prisma/migrations/` | PostgreSQL schema & versioned SQL migrations |
| `tests/` | Automated unit, integration, API, optimistic sync, and regression tests |
| `docs/ROADMAP.md` | Phased roadmap and design decisions |

---

## Architecture Conventions

- **Camera vs. Business State:** Pan/zoom viewport state stays separate from task/world state so moving around the map never triggers unnecessary re-renders or API calls.
- **Optimistic Mutations:** Task toggles and edits update the UI in `0 ms` and roll back cleanly with a toast if the server rejects the request.
- **Transactional DAG Safety:** Every dependency change validates acyclicity with `wouldCreateCycle` inside the write transaction.
