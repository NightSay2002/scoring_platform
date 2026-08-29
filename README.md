# Tech Competition Scoring Platform

Internal scoring and operations web app for technology competitions, with separate experiences for `admin`, `judge`, and `team`.

## Stack

- Next.js 16 + React 19 + TypeScript
- Tailwind CSS 4
- Prisma ORM
- NextAuth credentials login
- SQLite demo datasource (default), PostgreSQL-ready schema

## Core Workflow

1. Admin creates a competition.
2. Admin selects a competition and creates categories under it.
3. Admin creates scoring criteria under each category, with active criteria weight totaling exactly `100%`.
4. Team selects competition + category and submits project data.
5. Admin approves submission.
6. Judge selects competition + category + team and submits scores.

## Current Feature Set

### Admin

- Competition management (multi-competition setup)
- Category management scoped by selected competition
- Criterion management scoped by selected category
- Server-side weight guard for active criteria (`<= 100%`, scoring requires exactly `100%`)
- Team management with competition/category linkage
- Account management for Admin / Judge / Team
- Comments review with filters
- Leaderboard with:
  - overall ranking
  - per-category ranking
  - per-judge score cards
  - criterion-level score breakdown and comments
- CSV export endpoints for results/comments
- Approved Works judge-abstention management:
  - Admin can select any Chief Judge or Judge, select a competition, and manage per-team abstentions
  - applying an abstention requires confirmation and permanently deletes that judge's existing score, score details, and comments for the team
  - reopening restores the judge to that team's expected scoring count

### Chief Judge

- Can use the Approved Works abstention management panel for Judge accounts
- Cannot manage Admin or other Chief Judge accounts
- Uses the same score-deletion confirmation and recalculation rules as Admin

### Judge

- Can access approved works across competitions (subject to judge visibility settings)
- Competition/category filtering in team list
- Scoring form with:
  - criterion numeric input with range validation
  - criterion comment
  - overall judge comment
  - draft save and final submit
  - edit-after-submit behavior from admin setting
- Navigation between previous/next team
- Completion progress indicators
- Per-team conflict-of-interest abstention from Approved Works
  - requires confirmation before applying
  - deletes that judge's existing draft/submitted score and comments
  - removes that judge from the team's expected count, pending list, average, progress, ranking, and result export calculations
  - can be cancelled by the judge, including when Admin or Chief Judge applied the abstention on the judge's behalf, to restore the judge to the team's expected scoring count
  - abstention and reopening remain available after the scoring deadline; creating or editing scores remains closed

### Team

- Submission form with competition + category selection
- Draft save and submit for approval
- Approval lifecycle: `DRAFT` -> `PENDING` -> `APPROVED` / `REJECTED`
- Review status page with judge activity and averages

### UX / Localization

- English/Chinese language toggle
- Role-based protected navigation and route middleware
- Global back-to-top button appears in the lower-right corner after scrolling
- Judge score card blocks support horizontal drag/scroll and a viewport-bounded, vertically scrollable detail modal
- Score-card color gradient reflects low/mid/high score bands

## SQLite Concurrency Protection

The app includes lock mitigation for concurrent judge writes:

- SQLite `WAL` mode enabled at runtime
- `busy_timeout` configured at runtime
- Automatic write retry with backoff for lock/timeout-like errors

Implementation:

- `src/lib/prisma.ts` (`ensureSqlitePragmas`)
- `src/lib/sqlite-write-retry.ts` (`withSqliteWriteRetry`)
- Applied in write-heavy actions:
  - `src/actions/scoring.ts`
  - `src/actions/team.ts`

Configurable env vars:

- `SQLITE_BUSY_TIMEOUT_MS` (default `5000`)
- `SQLITE_WRITE_RETRIES` (default `3`)
- `SQLITE_WRITE_RETRY_DELAYS_MS` (default `300,700,1200`)

## Project Structure

```text
prisma/
  schema.prisma
  init.sql
  seed.ts
src/
  actions/
    auth.ts
    scoring.ts
    team.ts
  app/
    (auth)/login
    (protected)/admin
    (protected)/judge
    (protected)/team
    api/auth/[...nextauth]
    api/export/results
    api/export/comments
  components/
    admin/
    auth/
    i18n/
    judge/
    layout/
    shared/
    team/
  lib/
    data.ts
    i18n.ts
    i18n-server.ts
    prisma.ts
    sqlite-write-retry.ts
    utils.ts
    validators.ts
  auth.ts
middleware.ts
```

## Main Routes

- `/login`
- `/admin`
- `/admin/teams`
- `/admin/comments`
- `/admin/leaderboard`
- `/admin/settings`
- `/judge`
- `/judge/teams`
- `/judge/teams/[teamId]`
- `/team`
- `/team/submission`
- `/team/results`

## Prisma Models

- `User`
- `Competition`
- `Category`
- `Criterion`
- `Team`
- `TeamAssignment` (legacy per-team assignments)
- `CategoryAssignment` (award-category judge assignments)
- `JudgeTeamAbstention` (per-team judge conflict-of-interest exclusions)
- `Score`
- `ScoreItem`
- `Settings`
- `ScoreAudit`

Highlights:

- `Score` unique key: `@@unique([teamId, judgeId])`
- Category is competition-scoped: `@@unique([competitionId, name])`
- Team account can be linked directly to one team (`ownerUserId`)

## Seed Data

`prisma/seed.ts` creates:

- 1 admin account
- 3 judge accounts
- 5 team accounts
- 2 competitions
- 3 categories in main competition + 2 categories in secondary competition
- 5 scoring criteria per main category:
  - Innovation 20%
  - Technical Execution 10%
  - Impact 30%
  - Presentation 20%
  - Feasibility 20%
- team assignments, approved/pending submissions, sample scores/comments/audits

Demo credentials:

- Admin: `admin@techscore.local` / `Demo123!`
- Judge: `maya@techscore.local` / `Demo123!`
- Judge: `daniel@techscore.local` / `Demo123!`
- Judge: `aisha@techscore.local` / `Demo123!`
- Team: `team1@techscore.local` / `Demo123!`
- Team: `team2@techscore.local` / `Demo123!`
- Team: `team3@techscore.local` / `Demo123!`

## Local Development

```bash
npm install
DATABASE_URL=file:./dev.db npm run db:setup
DATABASE_URL=file:./dev.db npm run dev -- -p 9747
```

Open [http://localhost:9747](http://localhost:9747).

## Available Scripts

- `npm run dev`
- `npm run build`
- `npm run start`
- `npm run lint`
- `npm run db:setup`
- `npm run db:generate`
- `npm run db:seed`
- `npm run db:migrate:category-assignments` (idempotent production migration; also converts legacy team assignments)
- `npm run db:migrate:judge-team-abstentions` (idempotent conflict-of-interest abstention migration)
- `npm run db:push` (alias to `db:setup`)

## Notes / Constraints

- Default local MVP uses SQLite (`DATABASE_URL=file:./dev.db`, resolved relative to `prisma/schema.prisma`).
- Runtime uploads are stored under `runtime-uploads/` and served through authenticated `/uploads/...` routes. Keep this directory persistent across deployments.
- Set `SUPPORT_EMAIL` to the address used by the login page's forgot-password link.
- The login form mounts after initial hydration to prevent password-manager or security browser extensions from causing DOM hydration mismatches.
- If Prisma client generation fails on Windows with `EPERM` for query engine rename, ensure no process is holding `node_modules/.prisma/client/*` and rerun `npm run db:generate`.
- CSV export is implemented; XLSX export is not included yet.
