# ezdeck

[![CI](https://github.com/hasanahmed77/ezdeck/actions/workflows/ci.yml/badge.svg)](https://github.com/hasanahmed77/ezdeck/actions/workflows/ci.yml)
[![Deployed smoke tests](https://github.com/hasanahmed77/ezdeck/actions/workflows/deployed.yml/badge.svg)](https://github.com/hasanahmed77/ezdeck/actions/workflows/deployed.yml)
[![Load test](https://github.com/hasanahmed77/ezdeck/actions/workflows/loadtest.yml/badge.svg)](https://github.com/hasanahmed77/ezdeck/actions/workflows/loadtest.yml)

**Upload once. Present anywhere.** Put your slides at a short link like
`ezdeck.vercel.app/zary/thesis-defense`, then type it on the lab PC, the projector laptop or a
friend's Mac and press Present. No USB stick, and no logging in to anything on someone else's
computer.

**Live: [ezdeck.vercel.app](https://ezdeck.vercel.app)**

![Demo: naming a folder, uploading a deck, opening the link and presenting it with the arrow keys](docs/demo.gif)

## What it does

- **Folders are links.** Sign in with Google on your own phone, name a folder, upload. The folder
  name is the link, short enough to type from memory.
- **Presents in the browser.** PDFs page by page (pdf.js), PowerPoint with its animations and
  transitions (through Microsoft's viewer), images and video. Full screen, arrow keys, number keys
  to jump between files.
- **Private when it needs to be.** An optional 4-digit PIN (rate limited in Postgres), automatic
  expiry after 7 days, 30 days or a semester, and a report button with admin takedowns.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    V["Visitor<br/>(no login)"]
    O["Owner<br/>(Google sign-in)"]
  end
  subgraph Vercel
    N["Next.js 16<br/>App Router, server actions<br/>proxy (session refresh)"]
    C["Vercel Cron<br/>nightly cleanup"]
  end
  subgraph Supabase
    A["Auth<br/>(Google OAuth, JWTs)"]
    DB[("Postgres<br/>RLS + column grants<br/>PIN rate limits")]
    ST[("Storage<br/>private bucket")]
  end
  MS["Microsoft Office viewer"]

  V -->|"folder and present pages"| N
  O -->|"dashboard, server actions"| N
  O -->|"resumable TUS upload<br/>to a reserved path"| ST
  O -.->|sign in| A
  N -->|"user JWT: RLS applies"| DB
  N -->|"secret key, server-only"| DB
  N -->|"5-minute signed URLs"| ST
  MS -->|"5-minute HMAC link"| N
  C -->|"Bearer CRON_SECRET"| N
```

- Files never pass through Vercel (its functions cap request bodies at about 4.5 MB): the browser
  uploads straight to Storage, to a path the server reserved first ([ADR 0002](docs/adr/0002-direct-resumable-uploads.md)).
- Authorization lives in the database as row-level security, tested with pgTAP. The server's secret
  key is used only after the app's own checks: public viewing, cleanup and admin.
- Visitors get 5-minute signed URLs. Office files go to Microsoft's viewer through our own
  short-lived HMAC link, which redirects to a signed URL ([ADR 0004](docs/adr/0004-office-files-via-microsoft-viewer.md)).

## Decisions (ADRs)

| ADR                                                        | Decision                                                        |
| ---------------------------------------------------------- | --------------------------------------------------------------- |
| [0001](docs/adr/0001-supabase-as-the-backend.md)           | Supabase (Postgres, Auth, Storage) as the backend               |
| [0002](docs/adr/0002-direct-resumable-uploads.md)          | Direct, resumable uploads to Storage, to a server-reserved path |
| [0003](docs/adr/0003-pin-rate-limiting-in-postgres.md)     | PINs as HMACs, rate limited in Postgres instead of Redis        |
| [0004](docs/adr/0004-office-files-via-microsoft-viewer.md) | Office files presented through Microsoft's web viewer           |

Security: [threat model (STRIDE-lite)](docs/THREAT_MODEL.md), with every mitigation linked to the
code or test that enforces it.

## How it's tested

| Level              | Tool                     | What                                                                                                                    | Runs                                                  |
| ------------------ | ------------------------ | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Unit and component | Vitest + Testing Library | 194 tests: validation, PIN crypto, signed links, expiry, logging, headers, QR codes, UI components                      | Every PR                                              |
| Database           | pgTAP                    | 71 tests: RLS on every table, storage policies, PIN rate limits, admin rules, server-only usage counts                  | Every PR, against real Postgres                       |
| End to end         | Playwright               | 32 tests: sign-in, folders, uploads (resumable), viewer + QR codes, PINs, moderation, usage counts, cleanup, axe audits | Every PR, against a production build + local Supabase |
| Deployed smoke     | Playwright               | 7 read-only checks of the public paths and headers                                                                      | After every Vercel deployment                         |
| Office, live       | Playwright               | START, arrow keys and full screen in Microsoft's real viewer                                                            | `npm run test:office`                                 |
| Container          | Docker                   | The image builds, serves the app and runs as a non-root user                                                            | Every PR                                              |
| Load               | k6                       | Viewer and PIN endpoint under load                                                                                      | On demand, and when the load test changes             |

### Load test

Three scenarios at once against a production build and local Supabase on a GitHub-hosted runner
(app, database and k6 sharing one VM, so these are conservative):
[`loadtest/viewer-and-pin.js`](loadtest/viewer-and-pin.js).

| Request (50 concurrent viewers)    | Median | p95    | Max    |
| ---------------------------------- | ------ | ------ | ------ |
| Folder page                        | 96 ms  | 253 ms | 311 ms |
| Present page                       | 111 ms | 273 ms | 328 ms |
| Download hop (307 to a signed URL) | 57 ms  | 150 ms | 208 ms |
| PIN attempt                        | 16 ms  | 118 ms | 311 ms |

- **Viewers:** 4,632 requests, 0% errors, p95 252 ms (target < 500 ms).
- **Distributed PIN attack** (a new IP for every guess, 600 guesses): only **50** were checked
  against the PIN, the per-folder hourly cap; the other 550 were refused.
- **Single-IP brute force** (120 guesses): only **5** checked, the per-visitor per-minute cap.

## Running it

Requires Node 22+ and Docker Desktop (for local Supabase).

```bash
npm install
npm run db:start           # local Supabase in Docker; prints the URL and keys
cp .env.example .env.local # paste the publishable and secret keys from db:start
npm run db:reset           # apply migrations + seed the local test account
npm run dev
```

Locally, sign in with the **dev test account** under the Google button (credentials in
`.env.example`). Google sign-in is configured on the hosted Supabase project; see the comment in
`supabase/config.jsonc` to try it locally. Microsoft's viewer can't reach localhost, so try Office
decks at `localhost:3000/system/office` (dev only), which presents a public sample deck.

### Outside Vercel (Docker)

```bash
docker build -t ezdeck \
  --build-arg NEXT_PUBLIC_SUPABASE_URL=https://<project>.supabase.co \
  --build-arg NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<publishable key> \
  --build-arg NEXT_PUBLIC_SITE_URL=https://<your host> .
docker run -p 3000:3000 -e SUPABASE_SECRET_KEY=<secret> -e PIN_SECRET=<32+ chars> ezdeck
```

`NEXT_PUBLIC_*` values are baked into the browser bundle at build time; secrets are runtime
variables only. Put a proxy that sets `X-Forwarded-For` in front of it, since the PIN rate limits
key on visitor IPs.

### Observability

Server logs are JSON lines (`level`, `event`, fields), with PINs, tokens, keys and signatures
redacted, and every unhandled server error is logged once via `onRequestError`. Set
`NEXT_PUBLIC_SENTRY_DSN` to also send errors to Sentry; without it, no Sentry code is loaded.

### Usage analytics

- **Page views:** Vercel Web Analytics, with no cookies and anonymised visitors. Turn it on in the
  Vercel project's Analytics tab.
- **Product numbers** come from ezdeck's own tables and show to admins on `/admin`: signups,
  folders created, files uploaded and presentations opened, for the last 7 and 30 days and all
  time. A presentation is recorded as just the folder, the file and the time: no IP, visitor id or
  user agent, and only the server can read or write the counts (row-level security, pgTAP-tested).

## Scripts

| Script                         | What it does                                                 |
| ------------------------------ | ------------------------------------------------------------ |
| `npm run dev`                  | Dev server on :3000                                          |
| `npm run lint` / `typecheck`   | ESLint / route typegen + `tsc`                               |
| `npm test`                     | Unit and component tests (Vitest)                            |
| `npm run test:e2e`             | Playwright against a production build on :3117               |
| `npm run test:office`          | PowerPoint in Microsoft's live viewer (needs the internet)   |
| `npm run test:deployed`        | Read-only smoke suite against production (or `DEPLOYED_URL`) |
| `npm run db:start` / `db:stop` | Start or stop local Supabase                                 |
| `npm run db:reset`             | Recreate the local DB from migrations + seed                 |
| `npm run db:test`              | pgTAP database tests                                         |
| `npm run db:types`             | Generate `src/lib/supabase/database.types.ts`                |

## Layout

```
src/
  app/                 routes: home, dashboard, onboarding, admin, /<user>/<folder>[/<n>], cron
  components/ui/       design-system components (Button, Input, Segmented, Row, MonoUrl, logo)
  lib/                 viewer, PINs, signed links, expiry, cleanup, logging, security headers
  lib/supabase/        browser, server, proxy and admin clients
  instrumentation.ts   server error logging (+ optional Sentry)
  proxy.ts             session refresh + optimistic route protection
supabase/              config, migrations, seed, pgTAP tests
e2e/                   Playwright: full suite, deployed/ smoke suite, *.live Office test
loadtest/              k6 script and seed
scripts/               share-image generator
docs/                  plan, ADRs, threat model, demo
```

## How it was built

Scrum-style, in 8 sprints: a [plan and backlog](docs/PLAN.md) with story points, a
[project board](https://github.com/users/hasanahmed77/projects/3), one PR per sprint with CI
green before merge, and ADRs for the decisions that mattered.

Next.js 16 (App Router, Cache Components) · Supabase (Postgres, Auth, Storage) · Tailwind CSS 4 ·
pdf.js · Vitest · Playwright · pgTAP · k6 · GitHub Actions · Vercel · Docker
