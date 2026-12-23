# Deploying

Production runs on Coolify with MariaDB, and stores files in Cloudflare R2. Do the steps in
order. Anything in `<ANGLE_BRACKETS>` is a value you choose or copy from a console.

The product is Delightbox at `delightbox.app`. Not decided yet: `<REPO>` (suggested:
`delightbox`), Cloudflare proxy on or off, and the R2 location. See "Decisions to make first".

Secrets (passwords, API keys) are typed into Cloudflare and Coolify by you, never committed.

## Decisions to make first

| Decision                                            | Suggested                    | Why it matters                                                                                                   |
| --------------------------------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| R2 location                                         | **EU jurisdiction**          | Guarantees photos stay in the EU. **Cannot be changed after a bucket is created.** Changes the endpoint (below). |
| Cloudflare proxy (orange cloud) on `delightbox.app` | **On**                       | DDoS protection. Changes which header holds the visitor's IP (step 3.4).                                         |
| Git host                                            | Private GitHub repo `<REPO>` | Coolify's GitHub App deploys on every push to `main`.                                                            |

R2 endpoint, used below as `<R2_ENDPOINT>`:

- EU jurisdiction: `https://<ACCOUNT_ID>.eu.r2.cloudflarestorage.com`
- Otherwise: `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`

`<ACCOUNT_ID>` is on the R2 overview page under Account Details.

## 1. Cloudflare R2

### 1.1 Buckets

R2 object storage → Create bucket, three times. Choose the same location for all three.

| Bucket                  | Holds                                        |
| ----------------------- | -------------------------------------------- |
| `delightbox`            | Originals, previews and thumbnails (private) |
| `delightbox-backup`     | Nightly copy of originals (02:00 UTC)        |
| `delightbox-db-backups` | Coolify's database backups                   |

Leave public access **off** on all three (CLAUDE.md rule 2).

### 1.2 CORS on `delightbox`

Browsers upload straight to this bucket. Bucket → Settings → CORS Policy → Add CORS policy →
JSON tab. Paste `docs/r2-cors.json`. `ETag` must be exposed: multipart
uploads need each part's ETag to finish. Changes take up to 30 seconds to apply.

Then Bucket → Settings → Object lifecycle rules → Add rule: name `abort-unfinished-uploads`,
whole bucket, "Abort incomplete multipart uploads" after **1 day**. Large uploads that were
never finished stop taking space.

Alternative to both: once the app is deployed (3.5), run `node scripts/storage-setup.js` in
the app's Coolify terminal. It sets the same CORS rule (for `ORIGIN`) and lifecycle rule.

### 1.3 API tokens

R2 overview → Account Details → API Tokens → Manage → Create Account API token. Make two, each
with **Object Read & Write** and limited to specific buckets:

| Token name              | Buckets                           | Used by          |
| ----------------------- | --------------------------------- | ---------------- |
| `delightbox-app`        | `delightbox`, `delightbox-backup` | The app (step 8) |
| `delightbox-db-backups` | `delightbox-db-backups`           | Coolify backups  |

Each shows an Access Key ID and a Secret Access Key **once**. Put them straight into Coolify
(below) or your password manager.

## 2. Coolify: database

### 2.1 MariaDB

Project → Create New Resource → MariaDB. Pick the server, review the generated credentials,
Start. Do **not** make it publicly reachable. From its General page copy the **Internal URL**;
it becomes the app's `DATABASE_URL`, with `mysql://` as the scheme.

Check the database's character set is `utf8mb4` (MariaDB 11.x default).

### 2.2 R2 as backup storage

Storage (sidebar) → New storage → Type S3:

| Field                   | Value                                                     |
| ----------------------- | --------------------------------------------------------- |
| Name                    | `r2-db-backups`                                           |
| Bucket                  | `delightbox-db-backups`                                   |
| Region                  | `auto`                                                    |
| Endpoint                | `<R2_ENDPOINT>` (protocol https, host without `https://`) |
| Access Key / Secret Key | the `delightbox-db-backups` token                         |

Validate Connection & Continue.

### 2.3 Scheduled backups

Database → Backups → + Add:

| Field                                 | Value                                       |
| ------------------------------------- | ------------------------------------------- |
| Frequency                             | `0 3 * * *` (03:00 daily, server time zone) |
| Save to S3                            | on, storage `r2-db-backups`                 |
| Local: backups to keep / days to keep | `7` / `7`                                   |
| S3: backups to keep / days to keep    | `30` / `30`                                 |

Run one backup now from the same page, so step 5 has a file to test.

## 3. Coolify: app

### 3.1 Create

Project → Create New Resource → Private repository (GitHub App) → `<REPO>`, branch `main`.
Build pack: **Dockerfile**. Dockerfile Location: `/Dockerfile`. Ports Exposes: `3000`.

Do **not** publish a host port ("Ports Mappings" empty): Coolify only does rolling updates
(keep the old container until the new one is healthy) when no host port is published.

### 3.2 Domain

General → Domains: `https://delightbox.app`. Coolify's proxy issues the certificate.

If the Cloudflare proxy is on: Cloudflare SSL/TLS mode **Full (strict)**.

### 3.3 Health check

Healthcheck (sidebar), Check type HTTP:

| Field                                       | Value                   |
| ------------------------------------------- | ----------------------- |
| Method / Scheme / Host                      | GET / http / 127.0.0.1  |
| Port                                        | `3000`                  |
| Path                                        | `/api/v1/health`        |
| Expected code                               | `200`                   |
| Interval / Timeout / Retries / Start period | `10` / `5` / `3` / `30` |

Use `127.0.0.1`, not `localhost`: inside the Alpine image `localhost` resolves to the IPv6
address `::1` first, and the app listens on IPv4 only (`0.0.0.0`), so the check is refused.
Coolify tries `curl` and then `wget`; "curl: not found" in its log is expected.

The health check returns 503 when the database is unreachable, so a deploy that cannot reach
the database never replaces a working one.

The same endpoint feeds the admin monitor at devotion.software (`@devotion/monitor`). Anyone
gets only `{"ok":true,"status":"ok"}`. A request with `Authorization: Bearer <MONITOR_TOKEN>`
also gets the version, commit, uptime and each check. To set it up:

1. In Coolify, set `MONITOR_TOKEN` to the output of `openssl rand -hex 32`, marked secret.
2. In the admin monitor, edit Delightbox and paste the same token into "Health token".
3. In Coolify → General, turn on **Include Source Commit in Build**, so `SOURCE_COMMIT` is set
   in the running container and the commit shows.
4. Redeploy. Delightbox's details in the monitor should show its version, commit and the
   `database` check.

### 3.4 Environment variables

| Name             | Value                                                           |
| ---------------- | --------------------------------------------------------------- |
| `DATABASE_URL`   | Internal URL from 2.1 (`mysql://...`)                           |
| `ORIGIN`         | `https://delightbox.app`                                        |
| `ADDRESS_HEADER` | Cloudflare proxy on: `CF-Connecting-IP`. Off: `X-Forwarded-For` |
| `XFF_DEPTH`      | Only when `ADDRESS_HEADER` is `X-Forwarded-For`: `1`            |
| `MONITOR_TOKEN`  | `openssl rand -hex 32`, marked secret (see 3.3)                 |

`ADDRESS_HEADER` decides which visitor IP the rate limits see (step 5). With the Cloudflare
proxy on, the server must not be reachable except through Cloudflare; otherwise someone can
send a fake `CF-Connecting-IP` straight to it. 3.7 does this with a Cloudflare Tunnel. 3.6
checks that the IP the app sees is the visitor's real one.

Email (step 5):

| Name                                        | Value                                                                      |
| ------------------------------------------- | -------------------------------------------------------------------------- |
| `RESEND_API_KEY`                            | From Resend → API Keys, "Sending access" only, limited to `delightbox.app` |
| `EMAIL_FROM`                                | e.g. `Delightbox <hello@delightbox.app>` (must be on the verified domain)  |
| `EMAIL_DAILY_LIMIT` / `EMAIL_MONTHLY_LIMIT` | `100` / `3000` on Resend's free plan; `0` = no limit                       |

Before sending, verify `delightbox.app` in Resend → Domains and add the DNS records it shows
(SPF, DKIM, and a DMARC record). Until then Resend only sends to your own account address.

Sign-in (step 6):

| Name                 | Value                                                                                               |
| -------------------- | --------------------------------------------------------------------------------------------------- |
| `BETTER_AUTH_SECRET` | Generate with `openssl rand -base64 32`. Mark it secret in Coolify. Changing it signs everyone out. |
| `APP_NAME`           | `Delightbox` (shown in emails and by passkey prompts)                                               |

Passkeys belong to the host name in `ORIGIN`. Passkeys made on one domain do not work on
another, so settle the final domain before inviting real photographers.

Photo storage (step 8), with the `delightbox-app` token from 1.3:

| Name                   | Value                            |
| ---------------------- | -------------------------------- |
| `S3_ENDPOINT`          | `<R2_ENDPOINT>`                  |
| `S3_REGION`            | `auto`                           |
| `S3_ACCESS_KEY_ID`     | `delightbox-app` Access Key ID   |
| `S3_SECRET_ACCESS_KEY` | `delightbox-app` Secret (secret) |
| `S3_BUCKET_PHOTOS`     | `delightbox`                     |
| `S3_BUCKET_BACKUP`     | `delightbox-backup`              |

After the first deploy, on a real iPhone and Android phone: hold a photo on an album page and
drag it to another place, and drag a folder by its handle (step 10 was tested only with
emulated touch).

After the first deploy, upload a photo larger than 16 MB once to check that R2 accepts
uploads in parts from the browser (see `docs/DECISIONS.md`, step 8a).

After the first deploy, check that R2 names downloads (step 17): publish an album with free
downloads, open a photo and press Download. The file must save under the photo's own name
(for example `IMG_2041.jpg`), not as `original`. If it does not, set `DOWNLOADS_VIA_APP=1` in
Coolify and redeploy: downloads then pass through the app, which always names them, at the
cost of the server's bandwidth.

After the first deploy, check album zips (step 18) through Cloudflare. Use an album of a few
hundred photos with free downloads, and wait a few minutes after upload for the checksums.
Press Download, then All photos, and turn Wi-Fi off part-way. Turn it back on and resume the
download in the browser: it should carry on, not start again. `curl -sI` on the zip address
should show `accept-ranges: bytes` and an `etag`. If Cloudflare drops them, add a Cache Rule
that bypasses the cache for `/api/v1/galleries/*/zip`. Also open the zip on a phone: iPhone
saves it to Files, Android to Downloads.

After the first deploy, check watermarks (step 19): make a text watermark on the Branding
page and choose it for a published album. The gallery shows "Preparing" tiles, then the
watermarked photos within a couple of minutes. If the tiles never change, check the
`watermark-copies` row in `scheduled_task` (below) for an error; image drawing uses sharp,
whose Alpine build ships inside the image.

Stripe billing (step 22). Leave `BILLING_ENABLED` empty until you are ready to charge: usage
and bills are still shown, nothing goes to Stripe, and no bills are recorded.

| Name                    | Value                                                        |
| ----------------------- | ------------------------------------------------------------ |
| `BILLING_ENABLED`       | `1` to save cards and send monthly invoices                  |
| `STRIPE_SECRET_KEY`     | Stripe → Developers → API keys: the secret key (mark secret) |
| `STRIPE_WEBHOOK_SECRET` | The endpoint's signing secret, `whsec_...` (below)           |

In Stripe (test mode first, then again in live mode):

1. Developers → Webhooks → Add endpoint: `https://delightbox.app/api/stripe/webhook`. Choose
   these events only: `checkout.session.completed`, `invoice.finalized`, `invoice.paid`,
   `invoice.payment_failed`, `invoice.payment_action_required`, `invoice.voided`,
   `invoice.marked_uncollectible`. Copy its signing secret into `STRIPE_WEBHOOK_SECRET`.
2. Settings → Billing: turn on emails to customers for successful payments (receipts), for
   failed payments, and for payments that need the customer to confirm (3-D Secure), so they
   get Stripe's link. Turn on Smart Retries for failed payments. Check the exact names in the
   dashboard; Stripe moves them from time to time.
3. Settings → Business: the public business name and support email shown on invoices.

Locally: put test keys in `.env`, set `BILLING_ENABLED=1`, and run
`stripe listen --forward-to localhost:5173/api/stripe/webhook`; it prints the `whsec_...`
secret to use. Add a card with Stripe's test card `4242 4242 4242 4242`. To try a month's
invoice without waiting, see `docs/DECISIONS.md` (step 22).

### 3.4.1 Background tasks

Each app container runs the housekeeping tasks (deleting files, purging albums deleted over
30 days ago, cancelling uploads abandoned for a day, the nightly backup of originals,
checksumming new originals for album zips, making watermarked copies, emailing expiry
warnings each morning, sampling storage for billing, sending monthly invoices from the 2nd,
removing expired records). A lock in the `scheduled_task` table means each runs in one container at a
time. To see their last runs (Coolify → database → terminal, or any SQL client):

```sql
SELECT name, last_finished_at, last_result, last_error, next_run_at FROM scheduled_task;
SELECT COUNT(*), MAX(attempts), MAX(last_error) FROM storage_deletion;
```

A growing `storage_deletion` count with errors means the app cannot delete from R2: check the
`delightbox-app` token. Rows are retried every few minutes, up to every six hours, until it works.

### 3.4.2 Error reporting (Sentry)

Errors always go to the container's logs. To have them sent to [Sentry](https://sentry.io) too:

1. In Sentry, make a **SvelteKit** project (the free plan is plenty; choose the EU data region
   when making the organisation, since galleries are UK clients' photos). Copy its DSN.
2. In Coolify, set `SENTRY_DSN` to it. It is not a secret. Optionally `SENTRY_ENVIRONMENT`
   (default `production`) and `SENTRY_TRACES_SAMPLE_RATE` (default `0.1`).
3. Optional, so browser and server stack traces point at our source: in Sentry → Settings →
   Auth Tokens, make an organisation token. In Coolify, add `SENTRY_ORG` and `SENTRY_PROJECT` as
   build variables, and `SENTRY_AUTH_TOKEN` as a **build secret** (the Dockerfile mounts it for
   the build step only, so it is not kept in the image). Without it the build still works.
4. Redeploy, with "Include Source Commit in Build" on (3.3), so `SOURCE_COMMIT` names the
   release and matches the uploaded source maps.

What is sent: unexpected server errors (`handleError` in `src/hooks.server.ts`), browser errors,
failed background tasks, email worker and caught failures (`src/lib/server/report-error.ts`), and
10% of requests as performance traces. Browser events go through the app's own address, which
forwards them to Sentry. Events carry the route and the signed-in user's ID only: no IP
address, cookies, headers, request bodies, query strings, or database values. Gallery
addresses, link tokens, IDs, invite codes and email addresses are replaced before sending
(`src/lib/sentry.ts`). There is no session replay. List Sentry as a processor when the privacy
terms are written.

### 3.5 Deploy

Deploy. On start the container applies migrations (`scripts/start.sh`) and then serves. If a
migration fails, the container never becomes healthy and the previous one keeps serving.

Check: `https://delightbox.app/api/v1/health` returns `{"ok":true,"status":"ok"}`.

### 3.5.1 Invite a photographer

Sign-up needs an invite code until billing ships. In Coolify, open the app → Terminal and run:

```sh
node scripts/invite.js --uses 1 --days 30 --note "Sam Taylor"
```

It prints the code once; only its hash is stored. Send the code to the photographer yourself.
Once an admin is set up (3.5.2), codes can also be made at `/admin/invites`.

Selling through Stripe (step 26). Leave `CONNECT_ENABLED` empty until you are ready: the
Account → Selling page then says online payment is not available yet, and photographers can
still sell with online payment off (they take payment their own way). Connect uses the same
`STRIPE_SECRET_KEY` as billing.

| Name                            | Value                                                            |
| ------------------------------- | ---------------------------------------------------------------- |
| `CONNECT_ENABLED`               | `1` to let photographers connect their own Stripe account        |
| `STRIPE_ACCOUNT_EVENTS_SECRET`  | The account-events destination's signing secret, `whsec_...`     |
| `STRIPE_CONNECT_WEBHOOK_SECRET` | The payments destination's signing secret, `whsec_...` (step 28) |

In Stripe (test mode first, then again in live mode):

1. Connect → Get started (or Settings → Connect): set up the platform. Choose a **platform**
   where sellers have their **own full Stripe Dashboard**, pay **Stripe's fees themselves**,
   and where **Stripe handles refunds and disputes** with them. We take no application fee.
   Fill in the platform profile and branding (name, icon, colour) shown on Stripe's sign-up
   pages. Check the exact names in the dashboard; Stripe moves them from time to time.
2. Developers → Webhooks → Add destination: events from your own account (not connected accounts), **Payload style** **Thin**, API version as offered. Events: `v2.core.account.updated`,
   `v2.core.account.closed`,
   `v2.core.account[configuration.merchant].capability_status_updated`,
   `v2.core.account[requirements].updated`. Endpoint:
   `https://delightbox.app/api/stripe/account-events`. Copy its signing secret into
   `STRIPE_ACCOUNT_EVENTS_SECRET`.
3. Developers → Webhooks → Add destination: events from **Connected accounts**, **Payload
   style** **Snapshot**, API version as offered. Events: `checkout.session.completed`,
   `checkout.session.expired`, `charge.refunded` and `refund.failed` (the last two from step
   29: refunds made in the Stripe Dashboard, and refunds the bank sends back). Endpoint: `https://delightbox.app/api/stripe/connect-webhook`.
   Copy its signing secret into `STRIPE_CONNECT_WEBHOOK_SECRET` (step 28).

Locally: with test keys in `.env`, set `CONNECT_ENABLED=1` and run
`stripe listen --forward-thin-to localhost:5173/api/stripe/account-events --thin-events 'v2.core.account.*'`
(check `stripe listen --help` for the current flag names); it prints the `whsec_...` secret
to use. For payments, in a second terminal:
`stripe listen --forward-connect-to localhost:5173/api/stripe/connect-webhook --events checkout.session.completed,checkout.session.expired,charge.refunded,refund.failed`,
and put the secret it prints in `STRIPE_CONNECT_WEBHOOK_SECRET`. Test cards such as
`4242 4242 4242 4242` pay on Stripe's page. Then Account → Selling → Connect Stripe, and in Stripe's test sign-up use its test
values (for example the test phone code `000 000`, and the "use test document" options).

### 3.5.2 Admin (step 24)

1. Make yourself an account: create an invite code (3.5.1) and sign up with it at `/signup`.
2. In Coolify, set `ADMIN_EMAILS` to that email (comma-separate several) and redeploy.
3. Sign in and open `https://delightbox.app/admin`. Anyone not on the list gets a 404.
4. **Add a passkey** (Account → Security) for the admin account. Sign-in is by emailed code or
   passkey; with admin powers on the account, a passkey avoids relying on email alone.

Visitors' reports ("Report this gallery") are emailed to everyone in `ADMIN_EMAILS`, so the
list must be addresses that are read.

### 3.5.3 Deleting accounts (step 25)

Photographers delete their own account under Account → Security → Delete account, with an
emailed code. Admins delete one from its page in `/admin` (type the business name and a
reason). Either way, bills up to today go to Stripe first, the card is removed, and everything
the account owns is deleted at once; its files leave both buckets through the hourly deletion
task. The Stripe customer and its invoices stay in Stripe as the accounting record.

Database backups still hold a deleted account for up to 30 days (7 on the server), and are
not edited. If a backup is ever restored, delete again any account deleted since it was taken:
the admin record (`admin_action`, `delete_account`) lists those deleted by an admin; for
self-deletions, compare the restored `photographer` table with the live one before the restore.

### 3.5.4 Selling: the Stripe run-through (step 30)

Do this in **test mode** first (test keys, `CONNECT_ENABLED=1`, both webhook destinations from
3.5.1 in test mode, or `stripe listen` locally), then the last part in live mode.

1. **Connect.** A test photographer account: Account → Selling → Connect Stripe. Use Stripe's
   test values on its sign-up pages. Back on the Selling page it should say Stripe is ready.
2. **Sell.** Online payment on, default prices set. On an album: design → "What can clients
   do?" → Paid; publish.
3. **Buy, coming back.** In a private window, open the gallery, add two photos, Check out,
   pay with `4242 4242 4242 4242` (any future date, any CVC). You land on the order page:
   Paid, with downloads. Check the buyer's email ("Your photos … are ready", with the link)
   and the photographer's ("New order #1001"). Download one photo and the zip.
4. **Buy, not coming back.** Another order; on Stripe's page pay, then close the tab before
   it returns. The order still shows as Sent on the Orders page within a minute (the
   webhook). Open the link from the browser's "Your orders": the buyer's email goes then.
5. **Abandon.** Another order; leave Stripe's page unpaid. It never shows on the Orders page,
   and it is gone about an hour later (Stripe's `checkout.session.expired`).
6. **Refund from the app.** Orders → the first order → Refund → confirm. Check: the order is
   Refunded, the downloads stop, the buyer is emailed, and Stripe's Dashboard (as the
   connected account) shows the refund. _This confirms refunding by payment works on a
   connected account._
7. **Refund from Stripe.** In the connected account's Dashboard, refund the second order in
   full. Within a minute it shows Refunded here and the buyer is emailed. _This confirms a
   Dashboard refund sends `charge.refunded` to our endpoint._ Try a partial refund on
   another order too: it stays Sent, with "£X refunded in Stripe".
8. **Online payment off.** Turn it off, add payment instructions, order again: Awaiting
   payment, instructions on the page and in the email. Mark paid → downloads unlock.
9. **Webhook deliveries.** Developers → Webhooks → each destination: no failed deliveries.

**Live mode, Phase 4's "done when":** with live keys and live webhook destinations, connect
your own business as a photographer, set a £1 price on a test album, buy one photo with your
own card, download it, then refund it from the Orders page. Check the refund arrives on your
card statement.

### 3.5.5 Selling prints: the run-through (steps 33-35)

In **test mode**, with the 3.5.4 setup:

1. **Price list.** Account → Price list: one product, a priced size, postage £3.50. On an
   album, design → Print orders → On; publish.
2. **Prints online.** In a private window, order one print and one download. Stripe's page
   should show the print line, the download, "UK postage £3.50", and ask for a UK address
   (no other countries). Pay with `4242 4242 4242 4242`. The order page says Paid, shows the
   address you gave and "{studio} will post your prints", and has the download.
3. **The address by webhook.** Another print order; pay, then close the tab before it
   returns. Within a minute the Orders page shows it Paid **with the address**. _This
   confirms `collected_information.shipping_details` arrives on the webhook for a direct
   charge on the connected account._ If the address is missing, stop and report it.
4. **Free postage.** Set postage to £0; Stripe's page says "Free UK postage".
5. **Online payment off.** Order a print: the checkout asks for the address; a US zip code is
   refused. Awaiting payment shows the address; Mark paid → Paid (not Sent).
6. **Print files (step 34).** On a paid print order, Download print files. Open each JPEG:
   the crop matches what the buyer chose, it is the right way up, and its print size (in
   Preview → Tools → Adjust Size, or Photoshop) is the size ordered. Try it on an order of
   several large originals: note how long it takes on the server, and that the app stays
   responsive meanwhile.
7. **Posting.** Start → the buyer is emailed "being prepared". Mark sent with a tracking
   link → emailed "on their way" with the link; their order page says Posted, with the link.

**Phase 5's "done when":** one print order with online payment on (item 2) and one with it
off (item 5) both taken to Sent. Check every email arrived, at a real inbox:

| Order   | Emails, in order                                                                                                        |
| ------- | ----------------------------------------------------------------------------------------------------------------------- |
| Online  | You: "New order" with the address. Buyer: "Your print order … is paid" with the link, "being prepared", "on their way". |
| Own way | Buyer: "how to pay". You: "New order". Buyer: "is paid", "being prepared", "on their way".                              |

Then delete the album: the warning lists any print orders not yet sent.

### 3.6 Check the visitor IP (once, and after any proxy change)

Rate limits depend on the app seeing each visitor's real IP.

1. Set `DEBUG_CLIENT_IP=1` and redeploy.
2. On your phone, using mobile data (not Wi-Fi), open `https://delightbox.app/api/v1/debug/client-ip`.
3. `address` must match what a "what is my IP" site shows on the same phone. If it shows a
   Cloudflare or private (10.x, 172.16-31.x, 192.168.x) address, fix `ADDRESS_HEADER` /
   `XFF_DEPTH` and repeat.
4. Remove `DEBUG_CLIENT_IP` and redeploy.

### 3.7 Cloudflare Tunnel: no open web ports

A small `cloudflared` container on the server keeps an outbound connection open to Cloudflare,
and visitors reach the site through it. Ports 80, 443 and 8000 can then be closed to the whole
internet: there is no Cloudflare IP list to keep up to date, no way to send a fake
`CF-Connecting-IP`, and no certificate renewals to depend on. The Coolify dashboard
(`coolify.devotion.software`) goes through the same tunnel. Based on Coolify's "All Resources"
and dashboard tunnel guides and Cloudflare's "Create a tunnel (dashboard)" (read 2026-12-17);
labels move, so follow the screen where they differ.

The order matters: nothing is closed until everything works through the tunnel.

**1. Keep a way back in.** Check `http://<SERVER_IP>:8000` opens the Coolify dashboard, and that
you can SSH to the server. If the dashboard is ever unreachable later, from your computer run
`ssh -L 8000:localhost:8000 root@<SERVER_IP>` and open `http://localhost:8000`.

**2. Create the tunnel.** Cloudflare dashboard → Networking → Tunnels → Create a tunnel. Name it
`delightbox`, choose the **Docker** tab and copy only the token from the command shown (the long
value after `--token`, starting `eyJ`). Keep this page open.

**3. Run cloudflared in Coolify.** Project → + New → search **Cloudflared** → in its Environment
Variables paste the token into the tunnel token variable (mark it secret) → Deploy. Back in
Cloudflare the connector shows as connected; press Continue.

**4. Point the hostnames at the tunnel.** Cloudflare's DNS will not replace an existing record,
so for each hostname below first delete its A (and AAAA) record pointing at the server, in DNS
→ Records of its zone. Each site is down for the minute between deleting and adding. Then on
the tunnel → Routes → Add route → Published application:

| Subdomain | Domain              | Path  | Service URL           |
| --------- | ------------------- | ----- | --------------------- |
| (empty)   | `delightbox.app`    | empty | `http://127.0.0.1:80` |
| `coolify` | `devotion.software` | empty | `http://127.0.0.1:80` |

Add `www` the same way if `www.delightbox.app` exists. Each route makes a proxied CNAME to
`<tunnel id>.cfargotunnel.com`; if one does not, add it by hand (the tunnel ID is under the
tunnel's details). Use `127.0.0.1`, not `localhost` (see 3.3). Both go to Coolify's proxy on
port 80, which sends each host name to the right container; it no longer needs to serve HTTPS.

**5. Stop Coolify redirecting to HTTPS.** Cloudflare already serves HTTPS to visitors; the hop
from `cloudflared` to the proxy is plain HTTP on the server itself, so a redirect would loop
("too many redirects").

- The app → Domains: keep `https://delightbox.app`, set **Redirect HTTP to HTTPS** to
  **Disabled**, and redeploy.
- Coolify Settings → General: keep the URL `https://coolify.devotion.software` and turn off
  its redirect to HTTPS. Coolify routes its live updates (`/app`) and terminal (`/terminal/ws`)
  from that URL itself: add no separate routes, and set no `PUSHER_*` or `TERMINAL_*` overrides.

**6. Check it all works through the tunnel.**

- `https://delightbox.app` loads and you can sign in; `/api/v1/health` says ok.
- `https://coolify.devotion.software` loads, and a resource's Terminal and its live deploy log
  work (these use the live connection). If the page loads but those do not, check step 5.
- Repeat 3.6 (the visitor IP). `ADDRESS_HEADER` stays `CF-Connecting-IP`.

**7. Close the ports.** Every other site this Coolify server hosts stops working once 80 and 443
close, unless it is routed through the tunnel too (steps 4 and 5 for its host name; its domain
must be on Cloudflare). If any cannot be, keep 80 and 443 open: the tunnel still works, but
someone who finds the server's IP can reach Delightbox directly with a fake `CF-Connecting-IP`
and get past its rate limits.

In your server host's firewall (not `ufw`: Docker opens its ports past it), allow inbound
**only SSH (22)**, ideally from your own IP. Remove 80, 443, 8000, 6001 and 6002. Outbound stays open (the tunnel, R2, Resend and Stripe need it). Then:

- the site and dashboard still load (step 6);
- `curl -m 10 http://<SERVER_IP>:8000` and
  `curl -m 10 --resolve delightbox.app:443:<SERVER_IP> https://delightbox.app` both time out.

**If the site goes down later,** check the Cloudflared service is running in Coolify (its logs
name the problem) and the tunnel shows as healthy in Cloudflare. A cloudflared that cannot reach
the proxy gives a 502 from Cloudflare.

## 4. Migrations and rolling deploys

During a deploy the old and new containers run at the same time against the same database.
Every migration must work with the previous release: add columns and tables first, start using
them, and remove old ones in a later release. Never rename or drop in the same release that
stops using something.

## 5. Restore test

Required before the beta (docs/PHASES.md). Do it once now as well.

1. Download the newest file from `delightbox-db-backups` (R2 dashboard, or Coolify → Backups).
2. Locally: `npm run db:up`, then `sh scripts/restore-test.sh <file>`.
3. The script accepts `.sql` and `.sql.gz`. If Coolify's backup file is another format,
   note it here and the script will be updated.
4. It loads the backup into a throwaway local database, prints row counts, and checks the
   migrations and that every photo has its album. Record the result below.

| Date | Backup file | Result | By  |
| ---- | ----------- | ------ | --- |
|      |             |        |     |

To restore production for real, use Coolify → database → Backups → Import backup. Stop the app
first and take a fresh backup of the current state.

### 5.1 Restoring photos

`delightbox-backup` holds a copy of every original and print JPEG (not previews or thumbnails),
made the night after upload, under the same keys. Deleting a photo, or purging an album, removes
its backup copy too.

To put missing files back, open Coolify → the app → Terminal and run:

```sh
node scripts/remake-previews.js --check --restore
node scripts/remake-previews.js --restore
```

The first command only lists what it would do. The second copies missing originals and print JPEGs
back from the backup, remakes missing previews and thumbnails, and clears the mark on missing
watermarked copies so the app remakes those within a few minutes. Files that are still there are
never changed, so it is safe to run again. Add `--photographer <id>` or `--album <id>` to do part.

- It works from the photos in the database. Restore the database first if that was lost too.
- It lists files it can't make a preview for: HEIC and camera raw files, which only a browser can
  read, and files over 500 MB. Their originals are still restored and can be downloaded.
- Originals over 5 GB are listed, not copied. Copy those with the AWS CLI and the
  `delightbox-app` token:

```sh
aws s3 cp s3://delightbox-backup/<key> s3://delightbox/<key> --endpoint-url <R2_ENDPOINT>
```

## 6. Tests on GitHub

`.github/workflows/tests.yml` runs the type check, lint and every test on each push to `main` and
each pull request. Coolify deploys `main` without waiting for it. To make a failed test stop a
deploy, turn off Coolify's automatic deploy and call its deploy webhook from the workflow's end
instead (not set up).

## 7. Policy pages

`/terms`, `/privacy` and `/acceptable-use` are drafts, and say so. To publish them:

1. Have a solicitor check them, and the accountant answer the VAT and record-keeping questions.
2. Replace every `[square bracket]` left in `src/routes/(legal)/`.
3. Fill in every detail in `src/lib/legal.ts`. The draft notice goes, and links appear on the home
   page and sign-up.
