# ezdeck — engineering plan, backlog and sprints

> **ezdeck** (formerly dropit). Repo-style file sharing for students:
> `ezdeck.vercel.app/<username>/<folder>` opens your files on any computer, no login.

---

## 1. Plan review

### Verdict
The stack (Next.js + Supabase + Vercel + Google sign-in) is a good fit. The plan
has **four gaps that would break it in production**, plus a few smaller ones.
All of them are fixed in the backlog below.

### Critical gaps

| # | Problem | Why it breaks | Fix |
|---|---------|---------------|-----|
| 1 | Uploading through Next.js API routes | Vercel serverless functions reject request bodies over ~4.5 MB. A pptx with video is 20–200 MB. | Browser uploads **directly to Supabase Storage** using signed upload URLs. Large files use resumable (TUS) uploads. The server never touches the file bytes. |
| 2 | Public storage bucket | A PIN means nothing if the file URL is public. | **Private bucket.** The server checks folder, expiry and PIN, then issues a **short-lived signed URL** (about 5 min). |
| 3 | Previewing PPTX in the browser | Browsers can't render PPTX. Office Online viewer needs a public URL, which conflicts with gap 2. LibreOffice can't run on Vercel. | ~~A background worker converting PPTX/DOCX to PDF~~ (dropped). **As built:** Office files open in Microsoft's viewer through our own 5-minute signed link, with animations and transitions ([ADR 0004](adr/0004-office-files-via-microsoft-viewer.md)). |
| 4 | 4-digit PIN | 10,000 combinations can be guessed in seconds without limits. Hashing alone doesn't help much either: a 10k space can be brute-forced offline if the DB leaks. | **Rate limiting is the real control** (in Postgres, atomic with the PIN check; see ADR 0003): 5 tries per minute per IP+folder, a hard lock per folder after 50 per hour. Store the PIN as an HMAC with a server-side pepper, so a DB leak alone isn't enough. |

### Smaller issues

- **Route collisions.** `/[username]/[folder]` sits at the root, so a user named `dashboard`, `api`, `login` or `auth` would break the app. Keep a **reserved-usernames list** and enforce it in the DB check constraint and the form.
- **Case-insensitive URLs.** Store usernames and slugs as lowercase `citext` with a format check (`^[a-z0-9](-?[a-z0-9])+$`, 3–20 characters).
- **Supabase free tier limits.** Projects pause after about a week of inactivity, storage is around 1 GB, and the per-file upload cap is around 50 MB on the free plan. *Check the current numbers on Supabase's pricing page before Sprint 2.* Start with a **50 MB per-file cap**. Hide storage behind a small `StorageAdapter` interface so a move to Cloudflare R2 later is one file (record it as ADR-002).
- **Vercel Hobby** only allows non-commercial use and daily crons. That's fine for a portfolio. Run scheduled jobs in Postgres with **pg_cron** instead of Vercel Cron.
- **Testing Google sign-in.** CI can't click through Google. In local, CI and staging, enable a Supabase **email+password test user** created with the admin API. Production allows Google only.
- **Login only for uploading: correct.** The viewer, PIN gate and download need no account. Everything under `/dashboard` and every write needs a session.

---

## 2. Architecture

```mermaid
flowchart LR
  subgraph Client
    P[Phone: uploader] -->|Google sign-in| N
    T[Teacher PC: viewer] --> N
  end
  N[Next.js on Vercel<br/>App Router, server actions] -->|SQL + RLS| DB[(Supabase Postgres)]
  N -->|signed URLs| ST[(Supabase Storage<br/>private bucket)]
  P -->|direct / resumable upload| ST
  MS[Microsoft Office viewer] -->|5-minute signed link| N
  C[Vercel Cron] -->|nightly cleanup| N
```

### Data model (v1)

```sql
profiles (id uuid pk -> auth.users, username citext unique, created_at)
folders  (id uuid pk, owner_id -> profiles, slug citext, pin_hmac text null,
          expires_at timestamptz, created_at, unique(owner_id, slug))
files    (id uuid pk, folder_id -> folders on delete cascade, name text,
          storage_path text, preview_path text null, mime text, size_bytes int,
          position int, status file_status, created_at)
          -- file_status: uploading | scanning | converting | ready | rejected
reports  (id uuid pk, folder_id, reason text, reporter_ip_hash text, created_at)
```

Row-level security: owners can read and write only their own rows. The public
viewer reads through a server-only path that checks expiry and PIN before
returning anything.

### Routes

| Route | Auth | Purpose |
|-------|------|---------|
| `/` | none | Sign in (canvas screen 1) |
| `/auth/callback` | none | OAuth callback |
| `/onboarding` | session | Pick a username |
| `/dashboard` | session | Your folders |
| `/dashboard/new` | session | New folder |
| `/dashboard/[slug]` | session | Inside a folder: files, order, settings |
| `/[username]/[slug]` | none (PIN if set) | Viewer |
| `/[username]/[slug]/[n]` | none (PIN if set) | Present file n |

---

## 3. Extra technology — what's justified

You were right that **Celery is overkill**, but background jobs really are needed here.

| Add | Justified because | Verdict |
|-----|-------------------|---------|
| ~~Supabase Queues (pgmq) + a worker service~~ | Planned for conversion and malware scanning. Office files went to Microsoft's viewer instead (ADR 0004), so the worker had no job left worth its hosting. | **Dropped** |
| ~~Upstash Redis~~ | Planned for rate limiting; replaced by Postgres in Sprint 4 (ADR 0003): atomic with the PIN check, one fewer vendor | **Replaced** |
| **Nightly cleanup** | Expired folders' rows and storage objects. Built on Vercel Cron (Storage refuses SQL deletes, so pg_cron couldn't remove files) | **Yes** |
| **Resumable uploads (TUS)** | Large files over bad campus Wi-Fi | **Yes** |
| ~~Supabase Realtime~~ | Only needed for a live "converting…" status | **Dropped** with the worker |
| ~~ClamAV in the worker~~ | Dropped with the worker; the type allowlist and reports + takedowns remain (see the threat model) | **Dropped** |
| **Sentry + k6 load test** | Real error tracking and real performance numbers for the README | **Yes** |
| Kafka, Kubernetes, microservices, GraphQL | No problem here needs them. Experienced reviewers read them as padding. | **No** |

---

## 4. How we work (Scrum, adapted for a solo dev)

Full Scrum ceremonies are theater for one person. Keep the parts that produce evidence:

- **Sprints:** 1 week. Each ends with a tagged release (`v0.N.0`) and a deploy.
- **Board:** GitHub Projects with columns **Backlog → Ready → Sprint → In progress → In review → Done**. Custom fields: *Points*, *Epic*, *Sprint*. The burndown comes from Projects insights.
- **Stories:** each story is a GitHub Issue: "As a …, I want …, so that …", acceptance criteria, test notes.
- **Flow:** one branch per issue → PR → CI must pass → squash-merge. Conventional commits.
- **Planning** (Monday, 30 min): pull stories up to the velocity.
- **Review** (Sunday): release notes with a demo GIF.
- **Retro:** three bullets in `docs/retros/sprint-N.md`.
- **ADRs:** decisions go in `docs/adr/` (0001 Supabase, 0002 direct resumable uploads, 0003 PIN HMAC + rate limiting in Postgres, 0004 Office files via Microsoft's viewer).

**Definition of Ready:** acceptance criteria written, points estimated, dependencies done.

**Definition of Done:** acceptance criteria met · tests at the right level (§5) merged and green in CI · types strict, lint clean · RLS covered if the story touches the DB · deployed to preview · keyboard and screen-reader basics checked.

**Story points:** Fibonacci (1, 2, 3, 5, 8). Assumed velocity is **about 18 points/week** for a part-time student. Adjust after Sprint 1 using real numbers.

---

## 5. Test strategy

| Level | Tool | What it covers |
|-------|------|----------------|
| Unit | Vitest | Username/slug validation, reserved words, expiry math, PIN HMAC, rate-limit keys, file-type detection, reorder logic |
| Component | Vitest + Testing Library | PIN input (auto-advance, paste, backspace), segmented control, upload row states |
| Integration | Vitest against **local Supabase in Docker** (`supabase start`) | Server actions and route handlers with a real DB and storage: create folder, signed upload, viewer access with expired/PIN/ready states |
| Database | pgTAP (`supabase test db`) | RLS: user A can't read or write user B's folders or files, anonymous users can't read tables directly |
| End-to-end | Playwright | Sign in (test user) → claim username → new folder → upload → open viewer in a fresh browser context → PIN gate → expiry. Includes axe accessibility checks. |
| Load | k6 (once, Sprint 7) | Viewer and PIN endpoint under concurrency. Results go in the README. |

CI (GitHub Actions) on every PR: lint → typecheck → unit → integration and pgTAP
(Supabase CLI in the runner) → build → Playwright against the Vercel preview URL.

---

## 6. Product backlog

Points in brackets. **Planned: 152 points (146 at launch + 6 for growth); 27 dropped with the background-jobs epic (E6).**

### E0 Foundations (13)
- **F-01** [2] Next.js (App Router, TS strict), ESLint, Prettier, npm, folder structure
- **F-02** [3] Supabase CLI local dev, migrations in repo, generated DB types
- **F-03** [3] GitHub Actions CI: lint, typecheck, unit, build, Playwright smoke test
- **F-04** [2] Vercel project, preview deploys, env vars, separate staging and prod Supabase projects
- **F-05** [3] Design tokens and base components from the canvas (Button, Input, Segmented, Row, Mono URL)

### E1 Auth and identity (11)
- **A-01** [3] As a student, I can sign in with Google so I can upload. *(Supabase Auth, `@supabase/ssr`, callback route)*
- **A-02** [2] Middleware protects `/dashboard/*`. Viewer routes stay public.
- **A-03** [5] As a new user, I pick a short username. *(profiles table + RLS, format rules, reserved list, case-insensitive, live availability check)*
- **A-04** [1] Account menu and sign out

### E2 Folders (12)
- **D-01** [3] folders table, RLS, unique (owner, slug)
- **D-02** [3] As a user, I create a folder by naming it. *(shared zod schema for client and server)*
- **D-03** [3] As a user, I see my folders with file count, expiry countdown and copy link
- **D-04** [3] As a user, I delete a folder and its files are removed from storage

### E3 Files (18)
- **U-01** [5] Private bucket + storage policies. Signed upload URLs. Direct browser-to-storage upload.
- **U-02** [5] Resumable uploads with progress, retry and cancel
- **U-03** [3] Type allowlist and size cap enforced in client, server and bucket config. Per-user quota.
- **U-04** [2] As a user, I remove a file from a folder
- **U-05** [3] As a user, I drag to reorder files (keyboard-accessible too)

### E4 Viewer (16)
- **V-01** [5] As anyone, I open `/<user>/<folder>` and see the files with no login. *(server-rendered; 404 and expired states)*
- **V-02** [2] Downloads use short-lived signed URLs
- **V-03** [5] Present mode: PDF full screen in the browser (pdf.js), arrow keys, images too
- **V-04** [2] Keyboard: `1–9` opens a file, `Esc` goes back
- **V-05** [2] `noindex`, no caching of protected responses, reserved routes enforced

### E5 Expiry and PIN (14)
- **P-01** [3] Keep-for setting (7 days / 30 days / semester). Expired folders are hidden immediately.
- **P-02** [3] Set and remove a 4-digit PIN (HMAC with server pepper)
- **P-03** [5] PIN gate: auto-submit on the 4th digit. A signed httpOnly cookie grants access to that folder only.
- **P-04** [3] Rate limits: PIN tries per IP+folder and per folder, uploads per user. *(Built in Postgres instead of Upstash; see ADR 0003.)*

### E6 Background jobs (30): dropped, except J-05

Office files present through Microsoft's viewer instead of being converted ([ADR 0004](adr/0004-office-files-via-microsoft-viewer.md)),
so the queue and worker had nothing left to justify hosting them. Closed as not planned.

- ~~**J-01** [5] Enqueue a job when an upload completes (pgmq)~~
- ~~**J-02** [5] Worker service (Node, Docker, Fly.io)~~
- ~~**J-03** [8] PPTX/DOCX → PDF conversion with LibreOffice headless~~
- ~~**J-04** [5] ClamAV scan~~
- **J-05** [3] Nightly cleanup of expired folders: rows and storage objects. *(Shipped in Sprint 6 on Vercel Cron.)*
- ~~**J-06** [2] Live status via Supabase Realtime~~
- ~~**J-07** [2] `docker compose up` runs the worker next to local Supabase~~

### E7 Safety (9)
- **S-01** [2] "Report this link" + reports table
- **S-02** [3] Role-gated admin page to review reports and take folders down
- **S-03** [2] Security headers / CSP, `nosniff`, `Content-Disposition` on downloads
- **S-04** [2] Threat model doc (STRIDE-lite) in `docs/`

### E8 Quality and launch (23)
- **Q-01** [5] Full Playwright suite of critical paths, run against preview deploys in CI
- **Q-02** [3] pgTAP RLS test suite
- **Q-03** [2] Sentry + structured logs
- **Q-04** [3] Accessibility audit with axe + fixes
- **Q-05** [3] k6 load test of viewer and PIN endpoint, results published
- **Q-06** [3] README: architecture diagram, ADR index, demo GIF, live link, CI badge
- **Q-07** [2] Sign-in page polish, Open Graph image, favicon
- **Q-08** [2] *(Optional)* Dockerfile for the Next.js app using `output: "standalone"`, showing it can run outside Vercel

### E9 Growth (6), added after launch

Every presentation puts ezdeck in front of a room of potential users. These make that moment
recruit, and measure whether it does.

- **G-01** [2] QR code on the folder page and full screen in the presenter, so the audience can scan and get the slides (#71)
- **G-02** [1] A subtle "Shared with ezdeck · make your own" line on public folder pages, never on the projector (#72)
- **G-03** [3] Privacy-friendly analytics: Vercel Web Analytics (no cookies) plus signups, folders, uploads and presentations opened, counted in our own database and shown to admins (#73)

---

## 7. Sprint plan: 8 one-week sprints, plus a growth sprint

| Sprint | Goal | Stories | Pts |
|--------|------|---------|-----|
| **0** | Skeleton deployed, can sign in | F-01 – F-05, A-01 | 16 |
| **1** | Username + folders | A-02, A-03, A-04, D-01, D-02, D-03 | 17 |
| **2** | Uploading works | U-01, U-02, U-03, U-04, D-04 | 18 |
| **3** | **MVP: present from a real classroom PC** | V-01 – V-05, U-05 | 19 |
| **4** | Privacy controls | P-01 – P-04, Q-02 | 17 |
| **5** | ~~Background jobs I~~ → presenting Office files: the PDF nudge, then Microsoft's viewer (ADR 0004) | ~~J-01, J-02, J-03, J-07~~ | 20 |
| **6** | Safety + nightly cleanup | ~~J-04~~, J-05, ~~J-06~~, S-01, S-02, S-03 | 17 |
| **7** | Hardening and launch | Q-01, Q-03 – Q-08, S-04 | 22 |
| **8** | Growth (added after launch) | G-01, G-02, G-03 | 6 |
| | | **Total** | **152** |

**At the end of Sprint 3, start using it yourself.** Use it for your own
presentations and get classmates on it. A line like "Used by 60+ students
across 4 courses" impresses recruiters more than any technology on this page.
Real usage between Sprints 4 and 7 will also reorder this backlog, which is
how Scrum is supposed to work.

Buffer: plan for **8–10 weeks**. If velocity in Sprint 1 comes out under 15,
drop J-06, S-02 and Q-05 to a "v1.1" milestone rather than stretching sprints.

---

## 8. What reviewers will look for

1. A **live link** and a **demo GIF** at the top of the README
2. **Real users** and a number to back it up
3. A **green CI badge** and tests at every level, including RLS tests
4. **ADRs and a threat model**: they show the reasons behind decisions
5. **Decisions you can defend** (dropping the worker for Microsoft's viewer, rate limiting in Postgres) and **k6 numbers**: proof of thinking past CRUD
6. A clean commit history, with closed issues linked to PRs and sprints on the board
