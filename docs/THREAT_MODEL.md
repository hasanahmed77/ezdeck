# Threat model (STRIDE-lite)

What could go wrong with ezdeck, what stops it, and where that control lives. Written for Sprint 7
(S-04) against the system **as built**; every mitigation links to the code, migration or test that
enforces it. Residual risks are at the end, stated plainly.

## What we're protecting

| Asset | Why it matters |
| --- | --- |
| **Uploaded files** | Students' slides, reports, sometimes personal material. Must be readable only through a folder link the owner shared (and its PIN, if set). |
| **PINs** | 4 digits: only 10,000 possibilities. The control is rate limiting, not the PIN's strength. |
| **Accounts** | A Google identity plus a username. Whoever holds one can replace or delete that person's files. |
| **Service keys** | `SUPABASE_SECRET_KEY` (bypasses row-level security), `PIN_SECRET` (signs PINs, access cookies, Office links), `CRON_SECRET`. |
| **Availability on presentation day** | The whole point is that the link works in front of a class. |

## Trust boundaries and entry points

```mermaid
flowchart LR
  V["Visitor's browser<br/>(untrusted, anonymous)"] -->|HTTPS| N
  O["Owner's browser<br/>(signed in with Google)"] -->|HTTPS| N
  O -->|"TUS upload to a reserved path"| ST
  N["Next.js on Vercel<br/>(trusted server)"] -->|"user JWT, RLS applies"| DB
  N -->|"secret key, server-only"| DB
  N -->|"5-minute signed URLs"| ST
  DB[("Supabase Postgres<br/>RLS + column grants")]
  ST[("Supabase Storage<br/>private bucket")]
  MS["Microsoft Office viewer<br/>(third party)"] -->|"fetches a 5-minute HMAC link"| N
  C["Vercel Cron"] -->|"Bearer CRON_SECRET"| N
```

Entry points: public folder and present pages (`/<user>/<folder>`, `/<user>/<folder>/<n>`), file
download and Office-link routes, the PIN and report server actions, the owner's dashboard and its
server actions, direct uploads to Storage, the admin page, the cleanup cron route, and Google
sign-in (OAuth through Supabase Auth).

## Threats and mitigations

### S: Spoofing

| Threat | Mitigation as built | Enforced by |
| --- | --- | --- |
| Acting as another user | Google sign-in via Supabase Auth; the server verifies the ES256 session JWT locally (`getClaims()`) on every request, never trusting client claims | [`src/lib/auth/session.ts`](../src/lib/auth/session.ts), [`e2e/auth.spec.ts`](../e2e/auth.spec.ts) |
| Forging a PIN access cookie | Cookie is HMAC-signed over folder id, PIN HMAC and expiry with a key derived from `PIN_SECRET`; changing the PIN invalidates every cookie | [`src/lib/pin.ts`](../src/lib/pin.ts), [`src/lib/pin.test.ts`](../src/lib/pin.test.ts), [`e2e/privacy.spec.ts`](../e2e/privacy.spec.ts) |
| Calling the cleanup cron | `Authorization: Bearer CRON_SECRET`, compared in constant time; everything else gets 401 | [`src/app/api/cron/cleanup/route.ts`](../src/app/api/cron/cleanup/route.ts), [`e2e/cleanup.spec.ts`](../e2e/cleanup.spec.ts), [`e2e/deployed/`](../e2e/deployed/smoke.spec.ts) |
| Dev test login used in production | The form is hidden unless `NEXT_PUBLIC_SHOW_TEST_LOGIN`, and the server action independently refuses unless `ENABLE_TEST_LOGIN`; production sets neither | [`src/app/auth/actions.ts`](../src/app/auth/actions.ts), deployed smoke test "no dev login" |

### T: Tampering

| Threat | Mitigation as built | Enforced by |
| --- | --- | --- |
| Editing or deleting someone else's folders and files | Row-level security on every table; writes limited by column-level grants (an owner can't set `is_admin`, `disabled_at`, or another `owner_id`) | [`supabase/migrations/`](../supabase/migrations), pgTAP: [`profiles_folders_rls`](../supabase/tests/database/profiles_folders_rls.test.sql), [`reports_admin`](../supabase/tests/database/reports_admin.test.sql) |
| Uploading into someone else's storage path | The server reserves an `uploading` row first; the storage policy only allows writes to a path matching the caller's own reserved row (`objects.name`), and `finishUpload` verifies the object before marking it ready | [ADR 0002](adr/0002-direct-resumable-uploads.md), [`files_storage_rls`](../supabase/tests/database/files_storage_rls.test.sql) |
| Changing a signed link (Office viewer) to reach another file | `exp` and `sig` are an HMAC over file id, PIN state and expiry; links minted more than 5 minutes ahead are refused; a forged signature gets 404 | [`src/lib/office-link.ts`](../src/lib/office-link.ts), [`office-link.test.ts`](../src/lib/office-link.test.ts), [`e2e/viewer.spec.ts`](../e2e/viewer.spec.ts) |
| Script injection | React escapes output; a CSP allows only our own scripts, Supabase, and Microsoft's viewer as the single frame source | [`src/lib/security-headers.ts`](../src/lib/security-headers.ts), [`e2e/moderation.spec.ts`](../e2e/moderation.spec.ts) |
| Clickjacking the PIN or upload forms | `frame-ancestors 'none'` and `X-Frame-Options: DENY` | same as above, plus the deployed smoke suite |

### R: Repudiation

| Threat | Mitigation as built | Enforced by |
| --- | --- | --- |
| "I never took that link down" | Admin takedowns, restores and dismissals are logged as structured events with the admin's id; reports keep reason, time and resolution | [`src/app/admin/actions.ts`](../src/app/admin/actions.ts), [`src/lib/log.ts`](../src/lib/log.ts), `reports` table |
| Attacks leave no trace | PIN and report rate-limit hits and refused cron calls are logged (`pin_rate_limited`, `report_rate_limited`, `cron_unauthorized`); unhandled server errors are logged once via `onRequestError` | [`src/instrumentation.ts`](../src/instrumentation.ts) |

### I: Information disclosure

| Threat | Mitigation as built | Enforced by |
| --- | --- | --- |
| Guessing a PIN | 5 wrong tries per visitor per minute and 50 per folder per hour, checked atomically in Postgres with the PIN itself. Load-tested in CI: of 600 distributed guesses only 50 were checked, of 120 single-IP guesses only 5 | [ADR 0003](adr/0003-pin-rate-limiting-in-postgres.md), [`pins_and_expiry`](../supabase/tests/database/pins_and_expiry.test.sql), [`e2e/privacy.spec.ts`](../e2e/privacy.spec.ts), [`loadtest/`](../loadtest/viewer-and-pin.js) |
| A database leak exposing PINs | PINs are stored as HMAC(`PIN_SECRET`, folder id, PIN), so a leaked table alone can't be brute-forced offline; visitor IPs are stored only as HMACs | [`src/lib/pin.ts`](../src/lib/pin.ts) |
| Reading files without the link | The bucket is private; files are served only through 5-minute signed URLs, minted by the server after the folder (and PIN) checks | [`src/lib/viewer.ts`](../src/lib/viewer.ts), [`e2e/viewer.spec.ts`](../e2e/viewer.spec.ts) "files stay private" |
| Expired or taken-down folders still serving | The viewer checks missing, removed, expired and locked before anything is signed; the nightly cron deletes expired folders' bytes | [`src/lib/viewer.ts`](../src/lib/viewer.ts), [`e2e/cleanup.spec.ts`](../e2e/cleanup.spec.ts), [`e2e/moderation.spec.ts`](../e2e/moderation.spec.ts) |
| Analytics identifying visitors | Page views use Vercel Web Analytics (no cookies, anonymised). Presentation counts store only folder, file and time, no IP or visitor id, in a table only the server can read or write; admins see totals | [`supabase/migrations/20261208000000_presentation_opens.sql`](../supabase/migrations/20261208000000_presentation_opens.sql), [`presentation_opens`](../supabase/tests/database/presentation_opens.test.sql), [`e2e/analytics.spec.ts`](../e2e/analytics.spec.ts) |
| Secrets in logs or error reports | The logger redacts PIN, password, token, key, cookie and signature fields and drops query strings; Sentry (off unless a DSN is set) has every data-collection category disabled | [`src/lib/log.ts`](../src/lib/log.ts), [`log.test.ts`](../src/lib/log.test.ts) |
| The service key reaching the browser | Only `NEXT_PUBLIC_*` values are inlined; the admin client is `server-only` and the key is a Vercel production secret | [`src/lib/supabase/admin.ts`](../src/lib/supabase/admin.ts) |
| A shared PC remembering things | No login on the presenting PC; PIN cookies are per folder, `httpOnly`, 12 hours | [`src/app/[username]/[slug]/actions.ts`](../src/app/[username]/[slug]/actions.ts) |

### D: Denial of service

| Threat | Mitigation as built | Enforced by |
| --- | --- | --- |
| Filling storage | 50 MB per file (client, server and bucket), per-user quota, 60 uploads an hour, type allowlist | [`src/lib/files.ts`](../src/lib/files.ts), [`files.test.ts`](../src/lib/files.test.ts), [`e2e/files.spec.ts`](../e2e/files.spec.ts) |
| Abandoned uploads and old folders piling up | Nightly cleanup: uploads stuck over a day, folders expired over a day, old PIN attempts and resolved reports | [`src/lib/cleanup.ts`](../src/lib/cleanup.ts), [`e2e/cleanup.spec.ts`](../e2e/cleanup.spec.ts) |
| Spamming reports | 5 reports an hour per visitor (HMAC'd IP), in Postgres | [`reports_admin`](../supabase/tests/database/reports_admin.test.sql) |
| Viewer load on presentation day | Load-tested at 50 concurrent viewers with 0% errors (see the README for the latest numbers) | [`.github/workflows/loadtest.yml`](../.github/workflows/loadtest.yml) |

### E: Elevation of privilege

| Threat | Mitigation as built | Enforced by |
| --- | --- | --- |
| Becoming an admin | `profiles.is_admin` can only be set from SQL (no grant to `authenticated`); `/admin` returns 404 to everyone else, and every admin action re-checks | [`src/lib/admin.ts`](../src/lib/admin.ts), [`reports_admin`](../supabase/tests/database/reports_admin.test.sql), [`e2e/moderation.spec.ts`](../e2e/moderation.spec.ts) |
| Server actions called directly | Every owner action re-reads the session and relies on RLS; every admin action calls `requireAdmin()` first | [`src/app/dashboard/[slug]/actions.ts`](../src/app/dashboard/[slug]/actions.ts), [`src/app/admin/actions.ts`](../src/app/admin/actions.ts) |
| Open redirects after sign-in | `?next=` is accepted only as a same-site path | [`src/lib/auth/safe-next.ts`](../src/lib/auth/safe-next.ts) |

## Residual risks (honest)

- **PINs are short by design.** Rate limits cap guessing at 50 a folder an hour, so a determined
  attacker could get through in about 200 hours of continuous guessing, and the per-folder limit
  also locks out legitimate visitors during an attack. Anything sensitive is better kept with a
  short expiry. A longer PIN option is the obvious next step.
- **Microsoft's viewer sees Office files.** Word, Excel and PowerPoint files are fetched by
  Microsoft to render them ([ADR 0004](adr/0004-office-files-via-microsoft-viewer.md)), through a
  5-minute signed link. Owners who can't accept that should upload PDFs.
- **`'unsafe-inline'` scripts.** Kept so pages stay statically prerendered; nonces would make every
  page dynamic. React's escaping and the strict `frame-ancestors`, `object-src` and `base-uri`
  rules carry the weight.
- **No malware scanning.** A ClamAV worker (J-04) was planned and dropped with the background-jobs epic. The type allowlist (PDF,
  Office documents, images, video) keeps executables out, but a malicious document is possible.
- **Single admin, manual takedowns.** Reports wait for a human.
- **Rate limits key on `x-forwarded-for`.** On Vercel that header is set by the platform; anywhere
  else (the Docker image) it must be set by a trusted proxy in front, or one client can claim many
  IPs. The per-folder limit still holds.
