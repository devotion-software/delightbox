# Delightbox

Photographers deliver albums to clients, sell downloads and take print orders.
Start with `CLAUDE.md`, then `docs/SPEC.md`, `docs/PHASES.md` and `docs/DECISIONS.md`.

## Local setup

Needs Node 22.17+ (`nvm use`) and Docker.

```bash
cp .env.example .env
npm install
npm run db:up        # MariaDB :3315, SeaweedFS (stands in for R2) :8333, Mailpit :8030
npm run dev          # applies migrations, then http://localhost:5173
```

`npm run db:up` also creates the `delightbox_test` database and the three buckets the
first time it runs. `npm run db:down` stops everything; data is kept in Docker volumes.

## Sign-in

Better Auth, at `/api/v1/auth/*`: emailed 6-digit codes and passkeys, no passwords. Native
apps send `Authorization: Bearer <token>` (from the `set-auth-token` header after sign-in).
Sign-up needs an invite code until billing ships:

```bash
npm run invite -- --uses 1 --days 30 --note "Sam Taylor"
```

Then open http://localhost:5173/signup (or `POST /api/v1/signup` with
`{ email, inviteCode, businessName }`) and sign in with the emailed code, which arrives in
Mailpit locally. The API is described at `/api/v1/openapi.json`.

- `src/lib/server/auth/create.ts`: the Better Auth set-up and which of its endpoints are
  reachable over HTTP (all others answer 404).
- `src/lib/server/auth/access.ts`: which paths need a signed-in photographer. Everything
  under `/api/v1` is private unless listed there.
- `locals.photographerId`, set in `src/hooks.server.ts` from the session, is the only source of
  a photographer ID for `forPhotographer()`.

## Albums API

`/api/v1/albums` and `/api/v1/albums/{id}/folders` (listed in `/api/v1/openapi.json`). The
web pages use form actions that call the same data-layer functions.

- `src/lib/server/api.ts`: JSON body parsing and the error format (`404 not_found`,
  `400 invalid_input` with `issues`, `415` for anything but `application/json`).
- `src/lib/server/views.ts`: what the API and pages may show of a row. Fields are listed one
  by one, so new columns (and PIN or password hashes) never leak by default.
- Another photographer's album answers 404, the same as a missing one.
- Requests that change something and carry cookies must come from our own pages (Origin
  header), checked in `src/hooks.server.ts`; bearer-token requests are exempt.

## API keys and export

A photographer's website can read their albums with a key from Account → API keys
(`src/lib/server/api-keys.ts` lists what a key may read). Account → Export downloads everything
(`src/lib/server/account-export.ts`). See `docs/DECISIONS.md` (22 Dec 2026).

## Upload

Browsers (and apps) send photos straight to the private bucket with presigned links; the server
starts the upload and checks the files before the photo goes live. See `docs/DECISIONS.md`
(step 8a) for the rules.

- `src/lib/upload/`: the browser side: preparing files (location removal, preview, thumbnail)
  and the upload queue.
- `src/lib/jpeg/`: JPEG header reading and location removal, shared by browser and server.
- `src/lib/server/uploads.ts`: starting, checking and cancelling uploads.
- `src/lib/server/storage/`: the bucket (presigned links, multipart, deletes).
- `npm run storage:setup`: CORS and lifecycle rules on the bucket (`npm run dev` runs it with
  `--create` against SeaweedFS).

## Gallery design

`src/lib/design/` holds the design schema, starting points, fonts, colour maths and photo
layouts; `src/lib/components/gallery/` draws a gallery from a design. See `docs/DECISIONS.md`
(step 11). The editor (`src/routes/(editor)/`, `src/lib/components/editor/`) changes a design
with a live preview and publishes the album (step 12). Who can open a gallery (PIN, password,
named emails, private link) and client sessions are in `src/lib/server/gallery-access.ts` and
`client-unlock.ts` (step 13). Branding (`branding.ts`, `logo.ts`, the `/account/branding`
page and the public logo route `src/routes/brand`) and emailing gallery links
(`gallery-mail.ts`) are step 14. Uploaded fonts (`font-file.ts`, `data/fonts.ts`) and the Phase 1
checks (`e2e/phase1.e2e.ts`, `src/lib/server/route-audit.spec.ts`) are step 15. Favourites
(`favourites.ts`, `favourite-lists.ts`, `data/favourites.ts`, `src/lib/gallery/favourites.svelte.ts`)
are step 16, the start of Phase 2. Single downloads (`downloads.ts`, `download-name.ts`) are
step 17. Album zips (`zip.ts`, `zip-entries.ts`, `album-zips.ts`, and the `checksum-originals`
task in `jobs/tasks.ts`) are step 18. Watermarks (`watermarks.ts`, `watermark-render.ts`,
`watermark-fonts.ts`, `data/watermarks.ts`, the `watermark-copies` task, and the Watermarks
section of the Branding page) are step 19. Album expiry (`src/lib/expiry.ts`,
`expiry-warnings.ts`, `ExpiryPicker.svelte`) and the Phase 2 checks (`e2e/phase2.e2e.ts`) are
step 20. Storage billing (`src/lib/billing.ts` for the arithmetic, `src/lib/server/billing.ts`,
`data/usage.ts`, the `sample-usage` task and the Account → Billing page) is step 21, the start
of Phase 3. Stripe billing (`stripe-gateway.ts` is every call to Stripe, `stripe-billing.ts`
the cards, monthly invoices and webhook events, `stripe-fake.ts` the fake used by tests,
`data/billing.ts`, and `/api/stripe/webhook`) is step 22. The spending limit and upload pauses
(`uploadBlock` in `src/lib/billing.ts`, checked in `data/uploads.ts`) are step 23. The admin
area (`src/routes/admin`, `data/admin.ts`, `src/lib/server/admin.ts`; `ADMIN_EMAILS`) and
gallery reports (`src/routes/report`, `content-reports.ts`) are step 24. Account deletion
(`account-deletion.ts`, wired in `accounts.ts`; `/account/delete`) and the Phase 3 checks
(`e2e/phase3.e2e.ts`) are step 25. Selling (Phase 4) starts at step 26: photographers'
own Stripe accounts through Stripe Accounts v2 (`seller-gateway.ts`, `seller-fake.ts`,
`selling.ts`, `data/selling.ts`; `src/lib/selling.ts` decides whether a photographer can sell),
the Account → Selling page and `/api/stripe/account-events`. Prices and the basket
(`src/lib/prices.ts`, `src/lib/gallery/basket.svelte.ts`, `BasketDialog.svelte`, and
`/api/v1/galleries/{key}/basket/quote`) are step 27. Checkout and orders are step 28:
`src/lib/server/orders.ts` (placing, paying and what an order unlocks), the order API under
`/api/v1/orders/{token}`, the order page `/orders/{token}`, and the payments webhook
`/api/stripe/connect-webhook`. The photographer's Orders page (`/orders`), Mark paid, cancel
and refunds (`/api/v1/me/orders`) are step 29. Step 30 checks Phase 4: `e2e/phase4.e2e.ts`
and the Stripe run-through in `docs/DEPLOY.md` 3.5.4.

Print orders (Phase 5): the price list is step 31: `src/lib/price-list.ts` (its rules, shared
with the browser), `src/lib/server/data/price-list.ts`, Account → Price list, and
`/api/v1/me/price-list`. Choosing prints is step 32: crops and print pricing in
`src/lib/price-list.ts`, `CropFrame.svelte` and `PrintPanel.svelte`, print lines in the basket
(`src/lib/gallery/basket.svelte.ts`), and prints in `/api/v1/galleries/{key}/basket/quote`.
Checkout with prints is step 33: print lines, postage and the address in
`src/lib/server/orders.ts` and `src/lib/server/data/orders.ts`, address rules in
`src/lib/orders.ts`, Stripe's address in `src/lib/server/seller-gateway.ts`. Fulfilment is
step 34: print files in `src/lib/server/print-files.ts` and `print-zip.ts`, Start and Mark
sent in `src/lib/server/orders.ts`. Browser tests are in `e2e/prints.e2e.ts`.

## Arranging

Photos and folders are dragged with `svelte-dnd-action` (mouse, touch, keyboard).
`src/lib/arrange/` holds the layout logic (it mirrors the server's `photos.place`) and the save
queue; the album page's `PhotoGrid.svelte` and folder list use them. See `docs/DECISIONS.md`
(step 10).

## Client galleries

Clients open `/{studio}/{album-slug}-{key}` without an account. `src/lib/server/gallery-access.ts`
decides whether a visitor may open a gallery; `src/lib/server/photo-links.ts` is the only code
that issues photo links; `src/lib/gallery/photos.svelte.ts` keeps links fresh in the browser.
The public API is `GET /api/v1/galleries/{key}` and `/photos` (see `docs/DECISIONS.md`, step 9).

## Background tasks

`src/lib/server/jobs/`: the scheduler and housekeeping tasks (file deletion queue, 30-day
album purge, abandoned uploads, nightly backup of originals, checksums, watermarked copies,
expiry warnings, daily usage samples for billing, expired records). They start with
the server; see `docs/DECISIONS.md` (step 8b). `npm run test:db` also tests storage against
SeaweedFS, so `npm run db:up` must be running.

## Email

Every email goes through the `email_outbox` table and a worker started with the server
(`src/hooks.server.ts`). Locally it goes to Mailpit: read it at http://localhost:8030.
Send email with `sendEmail()` from `src/lib/server/email/index.ts`.

## Rate limits

All limits are in `src/lib/server/limits.ts`.

## Checks

| Command            | What it runs                                                                       | Needs Docker |
| ------------------ | ---------------------------------------------------------------------------------- | ------------ |
| `npm run check`    | Svelte and TypeScript type checks                                                  | no           |
| `npm run lint`     | Prettier and ESLint (includes the tenancy rule)                                    | no           |
| `npm test`         | Unit and component tests                                                           | no           |
| `npm run test:db`  | Tests against MariaDB (`delightbox_test`)                                          | yes          |
| `npm run test:e2e` | Builds the app and drives it with Playwright, on its own `delightbox_e2e` database | yes          |
| `npm run test:all` | All three test commands                                                            | yes          |

The first `test:e2e` needs browsers: `npx playwright install chromium`.

## Database

Drizzle ORM with the `mysql2` driver. Tables live in `src/lib/server/data/schema.ts`; the
gallery design validator and starting points live in `src/lib/design/`.

```bash
npm run db:generate   # write a SQL migration from schema changes into drizzle/
npm run db:migrate    # apply migrations to DATABASE_URL (drizzle-kit)
npm run db:migrate:deploy   # same, with production dependencies only (used at deploy)
```

`npm run test:db` empties `delightbox_test` and applies every migration before it runs, so the
tests always use the schema that will be deployed.

Review and commit every generated migration. Do not use `drizzle-kit push`: it has known
MariaDB bugs (see `docs/DECISIONS.md`).

## Data layer and tenancy

Only files in `src/lib/server/data/` may import the database client; ESLint fails the
build otherwise. Everything else uses the data layer (CLAUDE.md rule 1):

```ts
import { forPhotographer } from '#lib/server/data/index.ts';

const data = forPhotographer(photographerId); // every function is limited to this photographer
await data.albums.list();
```

When you add a function to `forPhotographer`, add an isolation case for it in
`src/lib/server/data/isolation.db.test.ts`. A test fails until you do.

## Deploying

See `docs/DEPLOY.md`. The production image is built from `Dockerfile`; it applies
migrations on start, then serves on port 3000.

## Health check

`GET /api/v1/health` returns 200 when the database is reachable and 503 when it is not.
Coolify uses it to decide whether a deploy is healthy.
