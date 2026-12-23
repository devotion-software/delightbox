# Security review brief

Thank you for reviewing Delightbox before its beta. This brief says what the app is, what
matters most, and where the code for each part lives.

## What you're reviewing

Delightbox (delightbox.app) lets photographers deliver photo albums to their clients, sell
digital downloads and take print orders. Photographers pay us for storage each month.

- **Photographers** sign in with an emailed one-time code or a passkey. There are no
  passwords.
- **Clients** have no account. They open a gallery by its link, and may also need a PIN, an
  album password or an emailed code, depending on the album.
- **Buyers** pay the photographer, either online through the photographer's own Stripe
  account (Stripe Connect) or the photographer's own way. Each order has a private link.
- **Stripe** also bills photographers monthly for storage.

The stack is SvelteKit (adapter-node), MariaDB with Drizzle, Better Auth, Cloudflare R2,
Resend, and Stripe. The app runs on Coolify behind Cloudflare's proxy.

**The scope is logins, access rules and payments.** Design, performance and code style are out
of scope, unless one of them causes a security problem.

## What we most want to know

1. Can anyone read or change another photographer's data?
2. Can a client see a photo they shouldn't? That includes a photo in a gallery they haven't
   unlocked, or a clean (unwatermarked) copy before they've paid for it.
3. Can anyone take over a photographer's account, or skip a rate limit on codes, PINs or
   passwords?
4. Can a buyer pay less than the server's price, get something without paying, or make an
   order change status when it shouldn't?
5. Can a forged or repeated Stripe webhook change anything?

## The rules the code is meant to follow

These come from `CLAUDE.md`. Check them, rather than assuming they hold.

1. **Tenancy.** MariaDB has no row-level security. All data access goes through one layer
   that needs the photographer's ID. Only `src/lib/server/data/` may import the database, and
   an ESLint rule (`eslint.config.js`) enforces this.
2. **Private storage.** R2 buckets are private. Photos are served only through expiring links,
   issued after a server-side access check.
3. **Watermarks.** On a watermarked album, a client can load only watermarked copies until
   they're entitled to the clean file.
4. **Secrets.** PINs, album passwords and invite tokens are stored hashed. Every guess and
   every code request is rate-limited.
5. Photographers can't add their own HTML, CSS or JavaScript. Gallery design is validated
   data.
6. Sign-in and upload go through a documented API (`/api/v1`, OpenAPI at
   `/api/v1/openapi.json`) that the web app also uses.
7. Money is stored as whole pence. Stripe webhooks are verified and idempotent.

## Where to look

### 1. Sign-in and sessions

| File                                              | What it does                                                       |
| ------------------------------------------------- | ------------------------------------------------------------------ |
| `src/lib/server/auth/index.ts`                    | Better Auth setup: emailed codes, passkeys, sessions               |
| `src/lib/server/auth/access.ts`                   | Which paths need sign-in. `/api/v1` is private unless listed here. |
| `src/hooks.server.ts`                             | Applies `access.ts` to every request                               |
| `src/lib/server/auth/signup.ts`, `data/signup.ts` | Sign-up, which needs an invite code                                |
| `src/lib/server/admin.ts`                         | Platform admins, set by `ADMIN_EMAILS`                             |
| `src/lib/server/account-deletion.ts`              | Account deletion                                                   |
| `src/lib/server/api-keys.ts`, `data/api-keys.ts`  | Read-only API keys, and the fixed list of what they may read       |
| `src/lib/server/account-export.ts`                | The account export: every original, and the account's records      |

Questions:

- Is every route private unless it's meant to be public?
- Can a code be guessed, reused, or used for another email?
- Can a passkey be registered to someone else's account?
- Do sessions end when they should?
- Can an API key reach anything outside its list, or change anything?
- Does the export include anything secret, or anything belonging to someone else?

### 2. Tenancy

| File                                            | What it does                                                         |
| ----------------------------------------------- | -------------------------------------------------------------------- |
| `src/lib/server/data/layer.ts`, `data/index.ts` | `forPhotographer(id)`: the scoped data layer                         |
| `src/lib/server/api.ts`                         | Takes the photographer's ID from the session, never from the request |
| `src/lib/server/data/isolation.db.test.ts`      | Tests that each scoped function refuses another photographer's IDs   |

A few entry points are deliberately unscoped, and each says why in a comment at its top:

- `data/client-access.ts`: clients have no account;
- `clientOrders` (from `data/orders.ts`, wired up in `data/layer.ts`);
- `data/housekeeping.ts`: background tasks;
- the Stripe records used by webhooks;
- `findPortfolio` (`data/portfolio.ts`): the public portfolio page;
- `findApiKey` (`data/api-keys.ts`): finds the photographer from a key's hash.

Questions:

- Does any unscoped path start from an ID the client sent?
- Does any route take a photographer, album, photo or order ID from the request and trust it?

### 3. Client galleries and photo links

| File                                               | What it does                                                      |
| -------------------------------------------------- | ----------------------------------------------------------------- |
| `src/lib/server/gallery-access.ts`                 | Whether a visitor may open a gallery                              |
| `src/lib/server/client-unlock.ts`, `unlock-api.ts` | PINs, passwords, emailed codes and invite links, with rate limits |
| `src/lib/server/secrets.ts`                        | Hashing: scrypt for PINs and passwords, SHA-256 for long tokens   |
| `src/lib/server/photo-links.ts`                    | **The only code that issues photo links**                         |
| `src/lib/server/served-photos.ts`                  | Which copy each viewer gets (watermarked or clean)                |
| `src/lib/server/downloads.ts`, `album-zips.ts`     | Download permissions and zips                                     |
| `src/routes/api/v1/galleries/[key]/`               | The client API                                                    |

Questions:

- Can a client get a link to an original or a clean copy on a watermarked album?
- Do links expire?
- Does a draft, expired or deleted album stay closed?
- Can a client's session for one album open another album?
- Does the public portfolio at `/{studio}` show only listed, published albums, and never a cover
  from a private one without its access check?

### 3a. Files people upload

Photographers can upload any type of file, and import whole galleries from other platforms' zips.

| File                                                                  | What it does                                           |
| --------------------------------------------------------------------- | ------------------------------------------------------ |
| `src/lib/server/uploads.ts`, `src/lib/files.ts`                       | Checks an upload and works out its type from its bytes |
| `src/lib/server/data/photos.ts` (`setSelling`), `data/print-jpegs.ts` | View-only files, and separate JPEGs to print from      |
| `src/lib/import/`, `src/routes/api/v1/imports/`                       | Reads zips in the browser, then uses the normal upload |

Questions:

- Can an uploaded file (HTML or SVG, say) run as a page on our own address?
- Can a client download a file marked view only, by itself or in a zip?
- Can a client ever get a print JPEG?

### 4. Rate limits and the visitor's IP

| File                                                 | What it does                  |
| ---------------------------------------------------- | ----------------------------- |
| `src/lib/server/limits.ts`                           | Every limit, with its numbers |
| `src/lib/server/rate-limit.ts`, `data/rate-limit.ts` | How attempts are counted      |

The visitor's IP comes from `CF-Connecting-IP`, set by `ADDRESS_HEADER`.

**Known gap.** The server's web ports are still open to the internet, so someone who finds the
server's IP can send a fake `CF-Connecting-IP`. A Cloudflare Tunnel will close this before the
beta (`docs/DEPLOY.md` 3.7). Please don't spend time proving this gap. Do check whether limits
that are counted per album or per account, not per IP, still protect each secret on their own.

### 5. Payments

| File                                                              | What it does                                              |
| ----------------------------------------------------------------- | --------------------------------------------------------- |
| `src/routes/api/stripe/webhook/+server.ts`                        | Monthly billing events (platform account)                 |
| `src/routes/api/stripe/connect-webhook/+server.ts`                | Payments on photographers' accounts                       |
| `src/routes/api/stripe/account-events/+server.ts`                 | Photographers' Stripe account changes                     |
| `stripe_event` table, `src/lib/server/data/schema.ts`             | Makes handling each event idempotent                      |
| `src/lib/server/orders.ts`, `data/orders.ts`                      | Placing orders, re-pricing, statuses, refunds             |
| `src/lib/orders.ts`                                               | Status rules and input validation shared with the browser |
| `src/lib/server/order-api.ts`                                     | The buyer's private order link (token stored hashed)      |
| `src/lib/price-list.ts`, `data/price-list.ts`                     | Print prices and postage (`pricePrints`)                  |
| `src/lib/server/billing.ts`, `stripe-billing.ts`, `data/usage.ts` | Storage metering and monthly bills                        |
| `src/lib/server/seller-gateway.ts`, `stripe-gateway.ts`           | Every call to Stripe                                      |

Questions:

- Is every webhook's signature checked before it is used?
- Is a repeated event a no-op?
- Is the price always computed on the server?
- Can an order skip a status, for example to Sent without being paid, or be refunded twice?
- Does the buyer's order link give access to anything else?

### 6. Error reports

`src/lib/sentry.ts` removes secrets from error reports before they go to Sentry. Can a gallery
address, token, PIN or email address get through?

## Already reviewed and accepted

Two earlier reviews were done by an AI agent, not a person. Their findings, including those
fixed and those left with reasons, are in `docs/DECISIONS.md` under "Phase 4 checks" (step 30)
and "Phase 5 checks" (step 35). Please don't re-report anything listed there as left, unless
you think the reason is wrong. That counts as a finding, and we'd like to hear it.

## Running it

```bash
npm install
npm run db:up      # MariaDB, SeaweedFS (stands in for R2) and Mailpit, in Docker
npm run dev        # http://localhost:5173; emails appear at http://localhost:8030
npm run invite -- --uses 1 --days 30 --note "Reviewer"   # an invite code to sign up
npm run test:all   # unit, database and browser tests
```

Stripe isn't needed locally. The database tests use fakes in `stripe-fake.ts` and
`seller-fake.ts`. To exercise real Stripe flows, put Stripe **test-mode** keys in `.env`; see
`docs/DEPLOY.md` 3.4.

**Please test only on your own machine.** Don't send attacks to `delightbox.app` without asking
first, since it shares a server with other sites.

## What to send back

For each finding:

- what an attacker could do;
- how to reproduce it;
- the file and line;
- how serious you think it is (high, medium or low).

Also list anything you checked and found sound: that's useful too. A rough time box of one to
two days is plenty. If something here looks too big to check in that time, tell us what you'd
leave out.
