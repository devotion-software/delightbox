# Decisions

Owner answers to the Phase 1 questions, 2026-12-14. Where these differ from `design/`, these win.

## Product

- No target niche. Nothing school-specific.
- No commission on sales.
- Product name **Delightbox**, domain **delightbox.app** (owner, 2026-12-15). Internal names
  (local database and user, buckets, containers, dev keys) are "delightbox" too (owner,
  2026-12-18). "Gallery" stays only as the name of the client-facing feature (a client's view of
  an album: `GalleryView`, `/api/v1/galleries`, `src/lib/gallery`).
- Sign-up is by invite code until billing ships (Phase 3), then open.

## Billing and expiry

- 5p per GB is charged on fractions of a GB (100 GB average = £4.95).
- Expiry warnings go to the photographer only.

## Gallery design

- Starting points follow the table in `design/README.md`, except Editorial has the cover **on**.
  Studio stays white; Cinematic stays #121212. Other colour variants in the pictures can be presets.
- `GalleryDesign` gains `showDate`, `showFilenames` and `showCounts` (booleans).
- "Send selection" (proofing) is later, not V1.
- Folders: the "All" view shows every folder as a headed section; the menu jumps to a section.
  Photos without a folder form an untitled section at the top.

## Access and security

- PINs are 6 digits. PINs and passwords are shown once when generated or set, never again (stored hashed).
- Gallery address: `/{studio-slug}/{album-slug}-{8 random chars}`, so it is readable but not guessable.
- A client's access lasts 30 days in a cookie scoped to that album.
- Location data is stripped in the browser before upload, so stored originals have none. A per-album
  "keep location" setting (off by default) skips the stripping.

## Infrastructure

- Owner has a Coolify server, a domain, Cloudflare R2 and Resend.
- Local development: Docker Compose with MariaDB and SeaweedFS standing in for R2. (MinIO was the
  plan, but it no longer publishes Docker images.) Ports follow the owner's other projects: MariaDB :3315.
- Background jobs: a job table in MariaDB, run by a worker inside the Node app. A separate worker
  container is acceptable later.
- API: `/api/v1/...` with an OpenAPI document. Native apps use bearer tokens; the web app uses cookies.
- Fonts are self-hosted (no Google Fonts requests). Library: Cormorant Garamond, Playfair Display,
  DM Serif Display, Space Grotesk, Manrope, Inter. Uploaded fonts are in Phase 1 but built last.

## Phase 1 scope

- The editor's "client actions" settings are saved in Phase 1, but client buttons stay hidden until
  each feature ships.
- The dashboard hides money and order figures until Phase 3.
- If time runs short, uploaded fonts and masonry rows are built after everything else.

## Database layer (2026-12-15)

- Drizzle ORM replaces Prisma (owner's choice). MySQL dialect with the `mysql2` driver, which Drizzle
  documents for MySQL; Drizzle does not document MariaDB, so MariaDB-specific gaps are ours to test.
- Pinned to the stable line (`drizzle-orm` 0.45.x, `drizzle-kit` 0.31.x), which Better Auth supports.
  Revisit 1.0 once it is out of release candidate.
- Schema changes go through `drizzle-kit generate` (reviewed SQL files, committed) and are applied with
  the migrator at deploy. No `drizzle-kit push` outside throwaway local databases.
- Known drizzle-kit issues on MariaDB: column renames and CHECK constraints. So: no CHECK constraints
  (validate in code), and hand-check any generated rename.
- Primary keys are random string IDs made in the app, not auto-increment, so inserts never need
  `RETURNING` and IDs are not guessable.
- Only the tenancy data layer may import the database client; a lint rule enforces it.

## Schema (step 2, 2026-12-15)

- `photographer` is its own table, linked to Better Auth's `user` table in step 6. Billing and
  branding stay out of the auth library's tables; studio staff logins stay possible later.
- Deleted albums are kept for 30 days (`album.deleted_at`) and can be restored.
- Each feature step adds its own tables (email queue and rate limits in step 5, upload tracking in
  step 8, invites and client sessions in step 13).
- IDs: 25 lowercase letters and digits, because MariaDB's default collation ignores case.
- JSON columns use our own `validatedJson` type: MariaDB returns JSON as text, Drizzle's `json()`
  does not parse it, and validating on read stops a bad row from reaching a page.
- A folder holding photos cannot be deleted, and nor can its album, until the photos are moved or
  deleted. Deletion code always removes photos first (it must delete their files anyway).

## Data layer (step 3, 2026-12-15)

- All photographer data goes through `forPhotographer(id)` in `src/lib/server/data/`. The only
  unscoped entry points are `createPhotographer` (sign-up) and `findGalleryByKey` (clients).
- Another photographer's ID gives "not found", the same as a missing ID, so nobody can learn that
  someone else's album exists.
- An album's slug follows its title. Old links keep working because lookups use only the 8-character
  key; the gallery page will redirect to the current address.
- Reserved photographer slugs are listed in `src/lib/server/slugs.ts`.
- Deleted albums cannot be restored after 30 days, even if the purge job has not run yet.
- `isolation.db.test.ts` fails if any `forPhotographer` function lacks an isolation case, so new
  functions cannot skip one.

## Deploy (step 4, 2026-12-15)

- Production only for now; a staging copy is added in Coolify before the beta.
- The app container applies migrations as it starts, before serving. Coolify's pre-deployment
  command is not used: it runs in the old container and is skipped on the first deploy.
- Coolify keeps the old container serving until the new one passes its health check, so both
  versions briefly share the database. Every migration must work with the previous release:
  add first, remove in a later release.
- Daily database backup at 03:00 to the `delightbox-db-backups` R2 bucket, kept 30 days in R2 and
  7 days on the server. Restore tested with `scripts/restore-test.sh`.
- **Waiting on the product name:** Git repo (private GitHub, Coolify GitHub App), domain, whether
  DNS goes through Cloudflare's proxy (suggested: yes), and R2 location (suggested: EU
  jurisdiction, which cannot be changed after a bucket is created).

## Rate limits and email (step 5, 2026-12-15)

- Rate limits live in MariaDB (shared by old and new containers during a deploy) as sliding
  windows. Keys are SHA-256 hashes: no emails or IPs are stored. All limits are in
  `src/lib/server/limits.ts`. Refused attempts still count.
- All email goes through the `email_outbox` table and a worker inside the app. Sign-in codes are
  sent first and tried immediately; 20 a day and 200 a month are kept for them. Other email
  waits for the next reset (midnight UTC, or the 1st of the month) once its share is used.
- Emails carrying a secret are wiped once sent, or failed and wiped when the secret expires.
  Sent and failed emails are deleted after 90 days. An account deletion deletes its emails.
- No per-photographer email limit before the beta. **Upgrade Resend before the beta**: 100 a day
  will run out quickly with real photographers. Then set `EMAIL_DAILY_LIMIT=0` (no daily cap).
- Local email goes to Mailpit (http://localhost:8030). `npm run dev` applies migrations first.

## Sign-in (step 6a, 2026-12-15)

- Better Auth 1.7 at `/api/v1/auth`. Its tables are written out in `schema.ts` in our style;
  a test fails if an upgrade expects a field we do not have.
- Only the endpoints we use are reachable over HTTP (`HTTP_PATHS` in `auth/create.ts`);
  passwords, verification links, account deletion and the rest answer 404.
- Codes: 6 digits, 10 minutes, 3 tries each, stored hashed; at most 1 a minute and 5 an hour
  per address. The email body is wiped once sent.
- An address with no account and no sign-up in progress gets **no email at all**, with the
  same response as a known one (owner: a "no account" email is unnecessary). Nobody can find
  out which addresses have accounts.
- Sign-up: invite code + email + business name → code → account. The invite is used only when
  the account is created, atomically, so a single-use code cannot make two accounts. The
  database hook refuses any user without a claimed invite, whatever endpoint is called.
- Invite codes: `XXXX-XXXX-XXXX` (no 0/O/1/I/L), stored as SHA-256, made with
  `npm run invite` (or `node scripts/invite.js` in the container).
- Sessions last 30 days, extended once a day while used. No cookie cache, so signing a device
  out works at once. Native apps use bearer tokens.
- Better Auth's own rate limiter is off (it counts per container); ours covers every
  endpoint in its before-hook.
- Passkeys can be added only when signed in. Server side is in place; pages are step 6b.
- `photographer.user_id` links an account to its sign-in. A user cannot be deleted while a
  photographer points at it: account deletion will go through the purge first.

## Sign-in pages and passkeys (step 6b, 2026-12-15)

- Pages: `/signin`, `/signup`, `/welcome/passkey` (offered after a code sign-in),
  `/dashboard` and `/account/security`. They call the same
  `/api/v1/auth` endpoints a native app would.
- Styling follows `design/admin-dashboard.dc.html` (Manrope, self-hosted from npm). The theme
  follows the system light/dark setting until the dashboard's switch arrives in step 7.
- The code field is one input (`autocomplete="one-time-code"`), so pasting and the phone's
  code suggestion work; it signs in on the sixth digit.
- Passkeys are offered in the email field's autofill as well as by a button.
- "Not now" on the passkey offer is remembered per browser (one-year cookie), because a passkey
  belongs to a device.
- The devices list is built on the server and devices are signed out by ID, so other devices'
  session tokens never reach the page (Better Auth's client list would include them).
- After sign-in, `?next=` is followed only for paths on this site.
- Browser tests run against their own `delightbox_e2e` database, wiped and migrated each run, and
  include an accessibility check (axe) on every page. Passkeys are tested with Chromium's
  virtual authenticator.

## Dashboard and albums (step 7, 2026-12-15)

- Dashboard follows the mockup with only "Stored" in the summary; money and orders appear
  in Phase 3. Orders is not in the nav yet.
- "Stored" includes albums in Recently deleted: their files are kept, and billed, until
  the 30-day purge (step 8). Recently deleted says so.
- Sizes use decimal units (1 GB = 1,000,000,000 bytes), as billing will.
- "Upload new album" opens a dialog: title, optional shoot date, starting point (Editorial
  selected). It creates the album and opens its page, where upload arrives in step 8.
- Albums without a cover photo show the mockup's landscape drawing in one of its three
  colourways, chosen from the album ID.
- The album page edits title and shoot date and manages folders (add, rename, delete; deleting
  asks first and keeps the photos, without a folder). Reordering is step 10; sharing steps 12–13.
- Deleting an album asks first and is undone from Recently deleted for 30 days.
- Theme switch ("Dark theme" / "Light theme") is per browser, in a cookie the server reads,
  so the page never flashes the wrong theme. With no choice made it follows the system.
- Sign out and Security moved into an Account menu, to keep the header as in the mockup.
- SvelteKit's built-in forgery check is replaced by ours (`crossSiteRefused` in
  `src/lib/server/auth/access.ts`): SvelteKit's refuses body-less POST and DELETE requests
  without an Origin header, which native apps using bearer tokens cannot send. Ours refuses
  any cookie-carrying request that changes something unless it comes from our own origin.

## Upload (step 8a, 2026-12-15)

- JPEG only, up to 200 MB per file. Browsers cannot reliably make previews from HEIC or RAW.
  **Replaced on 17 Dec 2026:** any file, up to 100 GB (see "Any file type, step 1" below).
- The browser makes a preview (2560 px long edge) and thumbnail (800 px) as JPEG, quality
  0.85, turned the right way up from the EXIF orientation. They carry no metadata.
- Location data: the browser removes the EXIF GPS block (values wiped, entry removed) and any
  XMP packet with GPS coordinates, plus extended XMP. Nothing else in the original changes and
  the picture is not re-saved. Place names (IPTC city etc.) are kept: they are not coordinates.
- The server checks every upload before it goes live: sizes as declared, all three files
  JPEG, dimensions as declared, and no GPS data unless the album keeps location. A failed check
  deletes the upload. So native apps using the API cannot skip location removal.
- Files go straight from the browser to the private bucket with presigned links (1 hour).
  Originals over 16 MiB go in 8 MiB parts. The photo row is created at the start, marked
  pending, and hidden from counts, lists, the cover and storage totals until checked.
- Resuming: adding the same file again (same name, size and modified time) carries on its
  unfinished upload, sending only missing parts. Unfinished uploads from earlier visits are
  listed on the album page with a Cancel button. Step 8b clears ones abandoned for a day.
- A file with the same name and size as a photo already in the album is skipped.
- Files are prepared and registered one at a time, in the order added, so the album keeps
  that order; three files are sent at once, and a large file's parts three at a time.
- The first photo to finish uploading becomes the cover; "Use as cover" changes it. Deleting
  the cover makes the album's first remaining photo the cover.
- The photographer sees thumbnails through links that expire after an hour, issued after the
  album lookup that only the owner passes (rule 2). Clients get theirs from step 9.
- Deleting photos removes the rows and queues the files for deletion (step 8b).
- Local development: `npm run dev` creates the SeaweedFS bucket and sets its CORS rule
  (`scripts/storage-setup.js`); the browser tests use their own bucket, `delightbox-photos-e2e`.
- Not yet checked against R2: presigned links for parts. Cloudflare documents presigned
  whole-file uploads, not parts. They work on SeaweedFS; check once R2 exists (DEPLOY.md).

## Housekeeping (step 8b, 2026-12-15)

- Background tasks run inside every app container. The `scheduled_task` table holds each
  task's next run and a lock, taken with one conditional UPDATE, so a task runs in one container
  at a time, also while Coolify runs the old and new release side by side. A container that
  dies mid-task loses its lock when it runs out (the task's time limit plus five minutes).
- On shutdown a long task stops at its next batch; the rest is done on its next run.
- Files are deleted through the `storage_deletion` queue, written in the same transaction that
  deletes the rows (photo deletion, upload cancel, album purge). The queue is worked every
  minute and straight after a deletion. A failed batch is retried after 1 minute, doubling to at
  most 6 hours, and never given up. Unfinished multipart uploads are cancelled with their files.
- Each file is deleted from both the photo bucket and the backup bucket (owner, 8b plan):
  deletion on request means deleted. Deleted albums can still be restored for 30 days.
- Tasks: deleting queued files (every minute), purging albums deleted over 30 days ago,
  cancelling uploads unfinished for 24 hours (not in deleted albums: the purge does those),
  removing expired rate-limit windows and sign-up claims (each hourly), and backing up
  originals nightly at 02:00 UTC.
- Backup: originals only (spec), copied inside storage (CopyObject), four at a time, the copy's
  size checked, then `photo.backed_up_at` set. A failed copy is tried again the next night.
  The `S3_BUCKET_BACKUP` setting is required so backups cannot be switched off by omission.
- Signup claims were never cleared before this step; the hourly task now does it.
- The tasks find work across all photographers (`data.housekeeping`, IDs only) and make every
  change through `forPhotographer(id)`.

## Serving photos (step 9, 2026-12-15)

- One module issues photo links (`photo-links.ts`), after the caller's access check: the
  owner's album lookup, or `galleryAccess` for clients. It picks the copies a viewer may load:
  thumbnail and preview only, never the original (downloads are Phase 2, with entitlements).
  Watermarked copies (rule 3, Phase 2) will be chosen in that one place.
- Links are signed as if made at the start of the hour and last 2 hours (owner, step 9 plan).
  The same URL all hour lets browsers reuse cached files; a link always has an hour left.
  A copied image URL works for up to 2 hours, and unpublishing stops new links at once but
  not ones already given out.
- R2 does not document `response-cache-control` on presigned links, so it is not used. Repeat
  loads revalidate with the file's ETag (a 304 with no body).
- Client API: `GET /api/v1/galleries/{key}` and `/photos` (200 a page, cursor), no session.
  Album order for clients: photos without a folder first, then each folder; empty folders
  are left out. Clients see filename and dimensions, not sizes, dates or upload details.
- Unknown key, draft, deleted and expired all give the same 404. Other access modes answer
  401 `locked` with the mode and no album details until the visitor unlocks it (step 13).
- Rate limits per IP: 600 gallery requests in 10 minutes; 30 unknown keys in 10 minutes
  (only misses count as guesses).
- Gallery responses are `private, no-store` and `noindex`.
- The gallery page at `/{studio}/{album-slug}-{key}` is drawn from the album's design (step 11).
  An old slug redirects (308) to the current address. It loads every photo at once; links are
  fetched again 10 minutes before expiry, when the tab is shown again after that, and when an
  image fails (at most every 30 seconds).
- Albums are published from the editor's last step (step 12). A published album shows an
  "Open gallery" link and an Unpublish button on its page.

## Arranging (step 10, 2026-12-15)

- Drag library: **svelte-dnd-action** (owner, step 10 plan). Chosen over @dnd-kit/svelte
  (pre-1.0, an Android touch bug), Pragmatic drag and drop and SortableJS (no keyboard
  dragging). A prototype with 2,000 photos in 31 sections started a drag in about 45 ms, kept
  pace while crossing sections and had no long tasks.
- Mouse: drag straight away. Touch: hold 200 ms, so swipes still scroll. Keyboard: Space
  picks up, arrows move one place, Tab moves to the next section, Space drops, Escape cancels;
  the library announces each step to screen readers (in English).
- Several photos: drag any selected photo and the whole selection moves, in album order, to
  where it is dropped. The others stay in place, dimmed, during the drag, so nothing shifts
  under the pointer. Pointer only: with the keyboard, use "Move to…".
- "Move to…" in the selection toolbar: start or end of any section.
- API: `POST /albums/{id}/photos/place` (photos, folder, before which photo) replaces the data
  layer's older reorder and move; `PUT /albums/{id}/folders/order` (every folder). A place is
  relative to another photo, so it cannot undo changes made elsewhere: if that photo has moved,
  409 `stale_position`. A folder list that is not exactly the current folders is 409
  `stale_order` (it was 400 before).
- Each drop is saved at once, in order. "Saved" is shown; on failure the page reloads the
  server's order and says it was put back. No undo button: drag it back.
- Empty folders show as drop targets. Folders are dragged by a handle, so their rename and
  delete buttons still work.
- Not yet tried on real phones: emulated touch passes in tests; check on an iPhone and an
  Android phone (DEPLOY.md, after the first deploy).

## Gallery page design (step 11, 2026-12-15)

- One component, `GalleryView.svelte`, draws a gallery from its design; the editor (step 12)
  will use it as the live preview.
- The design reaches the page only as CSS custom properties built from checked values; font
  names come from our own table. The welcome message is plain text (blank lines make
  paragraphs). No photographer text reaches CSS or HTML.
- Fonts are self-hosted from Fontsource (OFL), Latin and Latin Extended only. A page declares
  just its two fonts and preloads their Latin files; browsers fetch other ranges only if used.
- Muted text, lines and soft fills are mixed from the text and background colours; muted text
  stays at 4.5:1 where possible. Button text is white or near-black, whichever contrasts more.
  `contrastWarnings()` is ready for the editor (text 4.5:1, accent 3:1).
- Blocks follow the saved order; hidden ones are left out. With a side menu, title, menu and
  buttons go in a side column (sticky on wide screens, on top on phones). Title on cover puts
  the title, date and a "View gallery" link over the cover with a dark gradient; without a
  cover photo the title shows as normal. The buttons block is empty until downloads,
  favourites and prints ship.
- The menu jumps to each section and marks the one in view. Photos without a folder are
  "Photos" in the menu and have no heading.
- Layouts use stored photo sizes. Even grid: tiles cropped to 4:5 (as the Studio picture).
  Masonry columns: shortest column first, no cropping. Masonry rows: justified rows near the
  row height, last row not stretched. Under 600 px wide at most 2 columns (rows at 60% height),
  under 900 px at most 3. The server guesses phone or computer from the browser's headers so
  the first paint is laid out for the right width; the browser re-measures.
- Starting points changed to match the mockups: Editorial puts the title above the cover and
  has a 480 px cover; Cinematic has a 480 px cover (the mockup's 680 is above the spec's 480
  limit) and 300 px rows (the mockup's 380 is above the 320 limit).
- Images use the 800 px thumbnail or the preview, whichever suits the tile size (`srcset`).

## Editor (step 12, 2026-12-15)

- `/albums/{id}/design?step=…`: the eight questions from the spec, one at a time, with a
  progress bar that jumps to any step. Its own full-screen layout (no admin header).
- Live preview: the real gallery page in a frame (`/albums/{id}/preview`, owner only, not
  cached), at computer width (1280 px, scaled to fit) or phone width (390 px). The editor sends
  each change as a message; the frame accepts messages only from the page that framed it and
  checks every design against the schema before drawing it. On phones the preview opens over
  the questions.
- Design changes save automatically half a second after the last change (one save at a time,
  always the latest), through `PUT /api/v1/albums/{id}/design`. Leaving the editor saves first.
- Step 1 handles folders (add, rename, delete, reorder). Photos are still moved on the album page.
- Step 2 replaces the design with a starting point or preset but keeps the welcome message.
- Step 3 has quick colour sets from the mockups (Paper, Graphite, Sand, Sage) and warns below
  4.5:1 for text and 3:1 for the accent.
- Step 5 shows only the sliders that apply: columns for the even grid and masonry columns, row
  height for masonry rows (the even grid crops to 4:5, so it has no height setting).
- Step 6 has the page blocks (drag, touch or keyboard), the welcome message, and the cover:
  choose a photo, then click or use the arrow keys to set the focal point.
- Step 7 chooses who can open the gallery (see "Album access", step 13).
- Step 8 saves favourites, downloads (free or off; paid is shown but disabled until online
  sales) and print orders through `PATCH /albums/{id}`, then publishes.
- Publishing (`POST /albums/{id}/publish`) needs at least one finished photo (409
  `empty_album`). `POST /albums/{id}/unpublish` takes it offline; so does Unpublish on the album
  page.
- Presets: "Save as preset" on every step; rename and delete in step 2; the new-album dialog
  offers them too. API: `GET/POST /presets`, `PATCH/DELETE /presets/{id}`.
- The album API now includes the album's design, cover focal point, client actions and
  publish time (the owner's own data; nothing secret).
- A side menu keeps the title in the side column even when "title on cover" is chosen.
- Owner photo links in the preview last at least an hour; a preview left open longer needs a
  reload (the frame does not refresh links itself).

## Album access (step 13, 2026-12-15)

- The five modes from the spec: share link, PIN, password, invite only by named emails, invite
  only by private link. All checks happen on the server (`src/lib/server/gallery-access.ts`,
  `client-unlock.ts`); unlocked pages and the client API use the same rules.
- Unlocking gives a client session for that album only: a random token in an httpOnly,
  SameSite=Lax cookie named `gallery_{key}`, valid 30 days. Only the token's SHA-256 is stored
  (`client_session`). A session counts only while its access version matches the album's.
- Changing the mode, the PIN, the password, or replacing or switching off the invite link
  bumps the album's access version, which signs every client out. Saving the same settings
  again does not. Removing an invited address signs out only that person (their sessions
  are deleted with the invite).
- The photographer who owns an album can always open its gallery while signed in.
- Locked page: plain, the studio name and one form. Nothing about the album (title, cover,
  photos) is shown or sent until unlocked. Forms work without JavaScript.
- PINs: 6 digits, generated by the server or typed by the photographer. PINs and passwords
  (8 to 100 characters) are stored as scrypt hashes (N=2^15, r=8, p=3: OWASP's 32 MiB
  setting, so bursts of guesses cannot use up a small container's memory; the settings are
  stored in each hash and can be raised later). Shown once, when set; the editor can only
  replace them.
- Named emails: up to 500 addresses an album, stored lower-cased. A client types their email
  and gets a 6-digit code by email (10 minutes, 5 tries, only the newest code works, used up
  on success). The answer is the same whether or not the address is listed, and only listed
  addresses get an email. No "you're invited" email yet: the photographer shares the address
  (invitation emails come with step 14).
- Invite link: `/i/{token}`, 32 random characters, stored as SHA-256, shown once. Opening it
  starts a session and redirects to the gallery's normal address. The normal address alone
  shows "This gallery opens from a private link". `i` is now a reserved studio slug.
- Rate limits: every PIN, password and code guess counts against 10 per album and IP in 15
  minutes and 50 per album in an hour (refused attempts count against the rule that refused
  them; see step 15 for the album rule). Code requests: 5 per
  email and 20 per IP an hour. Wrong answers all give the same message (`wrong_answer`).
- Client API: `POST /galleries/{key}/unlock` (`{pin}` or `{password}`), `POST
/galleries/{key}/code` (always 202) and `POST /galleries/{key}/code/verify`. They set the
  same cookie. A native client app would need a header-borne token later; not built.
- Photographer API: `GET/PUT /albums/{id}/access`, `GET/POST /albums/{id}/invites`,
  `DELETE /albums/{id}/invites/{inviteId}`, `POST/DELETE /albums/{id}/invite-link`.
- Housekeeping removes expired sessions and used-up or expired codes every hour.

## Branding and gallery emails (step 14)

- Branding page (`/account/branding`): business name, studio address, brand colour, logo and
  the default gallery email wording. Everything goes through `GET/PATCH /me/branding`,
  `PUT/DELETE /me/logo` and `GET/PUT/DELETE /me/email-wording`.
- Studio address: 3 to 50 characters, lower-case letters, numbers and single dashes; reserved
  words refused (`brand` and `i` included). A taken address is a 409 (`slug_taken`). Old
  gallery links redirect, as for any address change.
- Logos are the one exception to "R2 is private": they are served publicly at
  `/brand/{photographer}/logo-{random}.{ext}`, so they show in emails. Only the current logo
  is served (others 404); the address changes with each upload, so it is cached for good.
  Served with `nosniff` and a CSP that blocks scripts.
- Logos: PNG, JPEG or WebP only, never SVG (it can carry script; since 17 Dec an SVG is drawn
  into a PNG on upload, see "Owner feedback after the first deploy"). The server reads the type
  and size from the file's own bytes, whatever it claims to be. Up to 500 KB (adapter-node's
  request body limit is 512 KB) and 16 to 4000 pixels a side. The web app shrinks logos in
  the browser to at most 800 × 400 WebP first. Replaced and removed logos are queued for
  deletion. On dark gallery designs the photographer needs a logo that works there: the page
  shows it on white and on black. No separate dark logo yet.
- Where branding shows: galleries (the logo replaces the studio name in the header and side
  column; the cover keeps the name), locked pages (logo, and the button in the brand colour),
  gallery emails and client code emails (logo and button colour). The brand colour does not
  recolour albums: the editor's colour step offers a "Your brand" set.
- Send by email: from a published album's page or editor step 8. Up to 50 people a send, one
  email each, from "{Business} via Delightbox" at the app's address, with Reply-To set to
  the photographer's sign-in email. Subject and message are plain text with `{album}`,
  `{studio}` and `{date}` filled in.
- What the email says about access: PINs and passwords are stored hashed so they cannot be
  included; the email says one is needed. Named-email albums add the recipients to the
  guest list. Invite-link albums need "make a new link": the old link stops working (the
  token is hashed, so the existing one cannot be re-sent). Invite-link emails are wiped from
  the outbox after 7 days so the link is not kept in plain text.
- At most 200 gallery emails a day per photographer (rolling 24 hours), checked before
  sending; a send that would pass it is refused (409 `daily_send_limit`). When the app's own
  email quota is used up, gallery emails wait in the queue and the album page shows them as
  "Waiting to send".
- Overlap during a deploy: the new columns are all optional. An old release's worker can
  send a queued gallery email without the sender name and Reply-To; that window is minutes.

## Uploaded fonts (step 15)

- Editor step 4 has "Your fonts": upload a WOFF2, WOFF, TTF or OTF file (up to 500 KB, the
  same body limit as logos) with a name, after ticking "I have a licence to use this font on
  the web". The format is read from the file's own header; anything else is refused. At most
  10 fonts a photographer. Uploaded fonts appear after the library fonts for headings and
  body text in every album.
- A design stores `upload:{id}`. The CSS family name is `U{id}`, made by our code; the font's
  name is only ever shown as text, never written into CSS (rule 5). Font addresses must match
  our own `/brand/{photographer}/font-{random}.{ext}` pattern or the design falls back.
- Fonts are public at `/brand/...` like logos: galleries anyone with the link can open need
  them. Only fonts still in the table are served (cached for good, `same-origin` resource
  policy). Browsers sanitise fonts before using them.
- Deleting a font moves the albums (deleted ones too) and presets that use it to Playfair
  Display for headings and Inter for text, after a warning listing them, and queues the file
  for deletion. Account deletion queues every font. A design that refers to a font the
  photographer does not have (another account's, or deleted) draws a standard font.
- API: `GET/POST /fonts` (the file as the body, `?name=` and `?licence=confirmed`),
  `PATCH/DELETE /fonts/{id}`, `GET /fonts/{id}/usage`.
- Not built: one font file per weight or style (each upload is one family at one style), and
  reading the family name from the file.

## Phase 1 checks (step 15)

- `e2e/phase1.e2e.ts`:
  - Two shoots from the same starting point, changed only through settings (colours, fonts,
    side menu, masonry rows, spacing), are checked to differ in colour, heading font, menu
    and layout, on a computer and a phone. Screenshots go to `test-results/phase1/`.
  - Every photographer page (dashboard, album, branding, security, all eight editor steps
    and the preview) and every client page (gallery, photo viewer, all four locked pages) at
    360 × 740: no sideways scrolling, no accessibility failures, and no control smaller than
    24 × 24 pixels (WCAG 2.2 AA target size; links in running text are exempt).
  - Every photographer endpoint in the API document returns 401 without sign-in.
- `src/lib/server/route-audit.spec.ts` lists every server route as photographer, client or
  public (with the reason). A new route fails the test until it is listed. Photographer routes
  must need sign-in and read data only through `forPhotographer(locals.photographerId!)` or
  `dataFor(event)`; client routes must go through the gallery access check.
- Fixed by these checks: small tap targets (header links, checkboxes, the editor's back
  link, the sharing panel's links) and the starting-point buttons' accessible names.
- Browser tests run without the email quota (`playwright.config.ts`); quotas are covered by
  unit and database tests.
- Security read-through of rules 1, 2, 4 and 5 (tenancy, private storage, secrets and rate
  limits, design data). Fixed:
  - Sign-in redirects: `?next=/.//evil.com` became `//evil.com` after parsing (an open
    redirect). `safeNext` now checks the parsed result.
  - Sign-in and gallery codes were left in the queued email's subject line after sending;
    the subject is now wiped with the body.
  - The studio slugs `albums`, `signout`, `theme` and `welcome` were not reserved; a test
    now checks every top-level app path is.
- Also fixed after the review (owner, 2026-12-15):
  - Album lockout: refused guesses counted towards the album's own limit (50 an hour), so
    anyone with a gallery's address could keep every client of a PIN, password or named-email
    album out with one wrong guess a minute. Now a call refused by a narrower rule (per IP)
    does not count towards the wider ones after it (per album). While the album limit is
    closed, an IP's first try in the last half hour still gets through; IPs that have already
    guessed are refused. So a flood cannot stop a client's first try, and guessing a PIN
    while the album is closed needs a new IP address per guess.
  - Retry times: the first rule that refuses gives the wait, not the longest of all rules.
  - Named-email code requests answer before looking the address up; the code is saved and
    emailed afterwards, so response times no longer show who is invited. If the server stops
    in between (a deploy), that code is not sent and the client asks again.
  - Left as they are: an invited client's code requests (5 an hour) and a photographer's
    sign-in codes (5 an hour) can still be used up by someone who knows the address, but each
    of those requests emails the real person a working code, and photographers with a passkey
    are not affected. The per-email limits stop the address being flooded with email.
- Still needs the owner (Phase 1 is not complete until these are done):
  - The deploy (step 4): GitHub repository, Coolify, R2 buckets, database backups. Then
    check presigned part uploads against R2 (step 8a).
  - Two real shoots: upload them and confirm they look clearly different using only
    settings.
  - A real iPhone and Android phone on the deployed site: upload, arrange (touch dragging),
    editor, gallery, locked pages. Passkeys and secure cookies need https, so this waits for
    the deploy.

## Phase 2 answers (owner, 2026-12-15)

- A watermarked album with free downloads gives the clean original: the watermark protects
  viewing. The editor warns when both are on (steps 17 and 19).
- Clients not invited by email give a name (no email) before their first favourite.
- Zips are offered per folder and for a client's favourites too, as well as the whole album.
- 30 days after expiry an album is deleted for good (not moved to Deleted for another 30).
- Zips stream through the app server; its bandwidth is acceptable for now.

## Favourites (step 16)

- One list per client per album. An invited client's (named emails) follows their confirmed
  email, so it is the same on every device. Anyone else's follows a random token in a cookie
  for that album (`favourites_{key}`, httpOnly, a year); only its SHA-256 is stored. Clearing
  cookies or changing browser starts a new list.
- Those clients give their name (up to 80 characters) in a dialog before their first pick,
  so the photographer knows whose list it is. They can change it through the API.
- Hearts sit on each photo (top right, 44 px, the mockups' dark disc) and in the viewer. The
  buttons block shows "Favourites (n)", which shows only the client's picks; pressed again,
  "Show all photos". If the photographer hides the buttons block, hearts still work but there
  is no filter. A heart changes at once and is saved in the background; a failed save puts it
  back and says so.
- The editor's preview shows hearts when favourites are on; they work there but save nothing.
  Turning favourites off hides the hearts and the API refuses changes (403); lists are kept.
- The photographer sees each list with at least one photo on the album page (newest change
  first): name or email, count, thumbnails, "Copy file names" (comma-separated, for
  Lightroom's Filename filter), "Download CSV" (Filename, Folder, in the order picked; cells
  that a spreadsheet would run as a formula start with a quote mark) and Remove.
- Limits: 300 favourite changes per IP in 10 minutes; 10 new named lists per IP an hour; 500
  lists per album (409 `list_limit`), so made-up visitors cannot grow the page without end.
  The photographer can remove a made-up list.
- Client API: `GET/PATCH /galleries/{key}/favourites`, `PUT/DELETE
/galleries/{key}/favourites/{photoId}` (the first PUT without an invited email needs
  `{name}`: 400 `name_needed`). Photographer API: `GET /albums/{id}/favourites`, `DELETE
/albums/{id}/favourites/{listId}`, `GET /albums/{id}/favourites/{listId}/export` (CSV).
- Deleting a photo takes it off every list; deleting an album or account removes its lists.
- The gallery access check now passes on the session's confirmed email (`galleryAccess`), and
  a valid session is looked up before the share-link and owner shortcuts so its email is known.

## Single downloads (step 17)

- When an album's downloads are free, the photo viewer has a Download button. It saves the
  full-size original under the photo's own file name. "Download all" and zips are step 18;
  tiles have no download button (kept uncluttered).
- `GET /galleries/{key}/photos/{photoId}/download` runs the gallery's access check, then the
  download check (downloads free; the photo is a finished one in this album), then redirects
  (302) to a 15-minute storage link for the original. A download already running finishes
  after the link expires. Refusals: 403 `downloads_off` (off, or paid until Phase 4), 401
  `locked`, 404 for a photo that is not in the album. 300 downloads per IP an hour.
- Originals go out only through `photo-links.ts` (`download`), as every other link does.
- The file name is set on the link with `response-content-disposition`: an ASCII name for old
  browsers and the exact UTF-8 name (RFC 6266). Quotes, slashes and control characters become
  "_". SeaweedFS honours it (tested); R2 does not document it, so it is a deploy check
  (docs/DEPLOY.md). If R2 ignores it, `DOWNLOADS_VIA_APP=1` sends downloads through the app,
  which always names them. That path is not covered by the browser tests.
- Downloads carry the same location data as the stored original: none, unless the album keeps
  location.
- The owner can download through their own gallery too (they pass the access check), but the
  album page has no download button.

## Album zips (step 18)

Owner-approved choices: our own zip writer, so downloads can resume; 2 zips at once per IP, 6
per container, 30 zip requests an hour per IP; one Download button with a list of choices.

- When downloads are free, the gallery's buttons block shows **Download**. It opens a list of
  zips: All photos, each folder that has photos, and Your favourites (once the visitor has
  some), each with its photo count and size. An album with nothing but the whole-album zip
  shows **Download all**, a plain link. No button when downloads are off.
- `GET /galleries/{key}/zip` gives the whole album; `?folder={id}` gives one folder and
  `?favourites` the visitor's favourites. It runs the gallery's access check, then the same
  download check as single downloads. Refusals: 403 `downloads_off` (or `favourites_off`),
  401 `locked`, 404 for another album's folder, and 404 `no_photos` when there is nothing to
  zip. `HEAD` gives the size without the zip.
- **Inside the zip**, the whole album has loose photos at the top and each folder as a folder.
  Folder and favourites zips are flat. Names are the photos' own names, cleaned as for single
  downloads. A name used twice in one folder becomes "name (2).jpg", ignoring case (Windows
  and Macs do). Dates are the date taken, or else the upload date. The zip's own name follows
  the album: `rosa-and-theo.zip`, `rosa-and-theo-ceremony.zip`, `rosa-and-theo-favourites.zip`.
- **The writer** is `zip.ts`, about 300 lines. Files are stored, not compressed, because
  JPEGs don't shrink. It writes ZIP64 records only past 4 GiB or 65,535 photos, and (since
  17 Dec 2026, when files went up to 100 GB) for a single file of 4 GiB or more. It is checked against an independent reader (`yauzl`, test-only), and
  was also checked by hand with `unzip -t` and Python's `zipfile`.
- **Streaming:** zips go through the app (Phase 2 answers), one original at a time from
  storage. Reading storage waits for the client, so memory stays small at any size. When the
  client goes away, storage reads stop. If an original is missing or the wrong size, the
  download stops short (the browser shows it failed); the app never sends a broken zip.
- **Resuming:** a zip's bytes depend only on its list of photos, so its exact size is known
  up front. Once every photo has a checksum, the response has `Accept-Ranges: bytes` and a
  strong ETag. A browser that lost its connection asks for the rest (Range with If-Range) and
  gets exactly that, read from the middle of the right original. A changed album (another
  ETag) gets the whole zip again.
- **Checksums:** `photo.crc32` (added in this release; nothing removed) is filled by the
  `checksum-originals` task every minute. It reads each new original once from storage; R2
  doesn't charge for reads from the app. The same task fills in photos uploaded before this
  release. Until a photo has its checksum, zips that include it work it out while streaming
  (a zip "data descriptor") and send `Accept-Ranges: none`: they download fine, but can't
  resume.
- **Limits:** 30 zip requests an hour per IP; resumes count. At most 2 zips stream at once
  per IP and 6 per container, counted in memory; a deploy's two containers briefly allow
  twice that. Over the limit is a 429 with `Retry-After: 60`.
- **Watermarks:** a watermarked album with free downloads gives clean originals in zips too
  (Phase 2 answers). Paid downloads (Phase 4) will be refused here until then.
- Phase 2's acceptance check: `e2e/zips.e2e.ts` puts a 500-photo album in place, downloads it
  through the gallery's Download button and checks every entry's name, size and checksum. It
  also waits for the checksum task, then cuts a download off part-way and resumes it to the
  same bytes.

## Watermarks (step 19)

Owner-approved choices: a logo watermark keeps its own copy of the logo; text in the library
fonts or the photographer's uploaded fonts; a watermark that any album uses (deleted albums
included) cannot be deleted; placeholder tiles, never clean photos, while copies are made.

- **Watermarks** are a list on the Branding page, like presets (20 each). Each is the
  photographer's logo, or text of up to 60 characters in a font and colour. It sits in one of
  9 positions or is tiled across the photo, at 5–50% of the photo's width and 10–100%
  opacity. The form shows a sample photo drawn by the server with the same code as the real
  copies (`POST /watermarks/sample`, 300 per 10 minutes per photographer).
- **Logo copies:** making a logo watermark copies the current Branding logo
  (`{photographer}/brand/watermark-….png`, not served publicly). A new Branding logo later
  changes no album until the photographer ticks "Use my current logo" on the watermark.
- **Text** is drawn without system fonts: fontkit turns the text into outlines from the font
  files (the same @fontsource files the galleries use, or the uploaded font), and sharp draws
  those. A character the font lacks is refused when saving ("This font has no "写""), so a
  watermark never shows boxes. Each library font has its Latin and Latin Extended files.
- **Choosing one:** None or one per album, in the editor's last step and on the album page
  (`PATCH /albums/{id}` with `watermarkId`). When downloads are free, both say clients can
  still download the clean originals (Phase 2 answers).
- **Copies:** the `watermark-copies` task runs every minute. It draws on each photo's clean
  2560 px preview and shrinks that to the 800 px thumbnail; it never reads originals. Copies
  are stored beside the photo's other files as `wm-{version}-preview.jpg` and
  `-thumb.jpg`, are deleted with the photo, and are not backed up (they can be made again).
- **Versions:** every edit gives the watermark a new random version. A photo's copies record
  the version that made them, so after an edit, or when an album switches watermark, the task
  makes them again and queues the old files for deletion. If the watermark changes while a
  copy is being drawn, the late copy is thrown away, not saved.
- **Rule 3:** `photo-links.ts` is still the only place that picks which file a link points
  at. On a watermarked album a client gets the copies made with the album's current
  watermark, or a plain placeholder tile (`/watermark-pending.svg`, with "Preparing") while
  they are being made; never the clean preview. The photos API marks those photos
  `waiting: true`, and the gallery checks again every 20 seconds while any are. The album page
  shows "Watermarking 120 of 500" (also `watermarking` on `GET /albums/{id}`).
- **The photographer** sees clean photos on the album page. The editor's preview shows
  watermarked copies where they are ready, and clean ones until then.
- **Downloads** are unchanged: single downloads and zips give the clean original only when
  downloads are free (step 17, 18). Paid downloads arrive in Phase 4.
- **Database** (added in this release; nothing removed): a `watermark` table, `album.watermark_id`,
  and `photo.watermark_version`, `watermark_preview_key`, `watermark_thumb_key`.
- **Images:** sharp 0.35 (prebuilt for Alpine's musl; no system packages needed). Copies are
  JPEG quality 85 (thumbnails 80) without metadata.

## Album expiry (step 20)

Owner-approved choices: new albums never expire unless the photographer sets a date; a date
set less than 14 days away is still warned of, the next morning; clients of an expired
gallery get the same 404 as any missing gallery.

- **Setting it:** the editor's last step and the album page have **Expiry**: Never, or the
  last day the gallery opens, with quick choices of 3 months, 6 months and 1 year. In the API
  it is `expiresOn` (YYYY-MM-DD, or null) on `PATCH /albums/{id}`. A day before today is
  refused. Albums show `expiresOn`, `expiresAt` and `deletesAt`.
- **The day** is a UK day: the gallery stops opening at midnight at its end, UK time, in
  summer and winter alike (`src/lib/expiry.ts`). `album.expires_at` holds that instant.
- **Warning:** the `expiry-warnings` task runs every morning (08:00 UTC). It emails the
  photographer, never clients, about each album expiring within 14 days: the last day, the
  day it will be deleted, and a button to the album page. Each date is warned of once
  (`album.expiry_warned_at`, added in this release); a new date is warned of again.
- **After expiry:** the gallery, its photos, downloads, zips and favourites all give 404, as
  for a missing gallery (they share the one gallery lookup). Its link can't be emailed (409
  `expired`). The photographer still sees and edits it; the dashboard greys it out and says
  "Expired", and the album page gives the day it will be deleted.
- **Reopening:** choosing a later date or Never brings the gallery back at the same address.
- **Deletion:** 30 days after expiry the album is deleted for good, with its photos and
  copies, by the existing `purge-expired-albums` task (hourly), not moved to Recently
  deleted first (Phase 2 answers).

## Phase 2 checks (step 20)

- `e2e/phase2.e2e.ts` opens every screen Phase 2 added, in use, at 360 × 740: the
  favourites name prompt and view, the Download list, the viewer's download link, the
  preparing tiles of a watermarked album, the Watermarks form with its sample, the album
  page's favourites, watermark and expiry panels, the editor's last step and the dashboard.
  Each has no sideways scrolling, no accessibility failures and no control under 24 × 24
  pixels. Screenshots go to `test-results/phase2/`.
- The 500-photo acceptance check is `e2e/zips.e2e.ts` (step 18). Sign-in on every endpoint
  and the route audit cover the new routes (the Phase 1 checks read the API document and
  every route file).
- Fixed by these checks: a waiting tile's visible "Preparing" did not match its accessible
  name; the editor's "Open gallery" link and the expiry choices were under 24 pixels.
- Security read-through of what Phase 2 added (downloads, zips, favourites, watermarks,
  expiry). It confirmed:
  - `photo-links.ts` is still the only code that signs viewing links, and a watermarked
    album's client links only ever point at copies made with its current watermark (rule 3);
  - originals go out only after the download check, and zips stream only photos of that
    album;
  - every new photographer function has an isolation test, and the watermark logo copies
    are not served by the public brand route;
  - the favourites CSV guards against spreadsheet formulas;
  - the watermark sample is rate-limited and bounded (60 characters, set sizes).
  - Accepted risk: uploaded fonts are now read on the server (fontkit) to draw text. Only
    the photographer's own fonts are read for their own watermarks, files are at most
    500 KB and checked on upload, and a font that fails to read fails that copy, which is
    retried; it can't affect other accounts.

## Storage billing (step 21)

Owner, Phase 3 plan: we work out each bill ourselves and send Stripe one invoice a month (step
22); no card is needed until usage passes 1 GB; no VAT until the accountant answers ("VAT not
charged"); days before an account existed count as zero. Also accepted, for later steps: a
failed payment blocks uploads and shows a banner while Stripe retries, and after 30 days unpaid
the admin decides (galleries are never changed automatically); a "Report this gallery" link
emails the admin; invite codes stay for the beta, and sign-up opens after the "Before the beta"
review.

- **Arithmetic** (`src/lib/billing.ts`, shared with the browser): the average stored over the UK
  calendar month, less 1 GB (10^9 bytes), at 5p a GB, fractions charged, rounded to the nearest
  penny with halves up, and at least £1 once the average is over 1 GB. Sums are BigInt
  byte-days, so 50 TB accounts stay exact. The SPEC table is a unit test.
- **Samples:** `usage_snapshot` holds one row per photographer per UK day: finished originals,
  albums in Recently deleted included (their files are kept until the purge). The
  `sample-usage` task runs hourly and inserts only days not yet sampled, so the first run after
  midnight sets the day and a missed run is made up an hour later. A day with no row takes the
  day before's value; there is no catch-up for days the server was down all day.
- **This month:** today counts what is stored now until it is sampled. The estimate assumes
  today's storage stays to the end of the month.
- **Cost preview:** `GET /api/v1/me/billing/preview?bytes=` returns what the upload adds to a
  full month (`monthlyPence`) and to this month's estimate (`thisMonthPence`). The uploader
  shows the monthly figure once photos are chosen; it never blocks (the spending cap is step 23).
- The dashboard shows this month's estimate (linking to Billing) beside Stored, as in the mockup.

## Stripe billing (step 22)

Owner, step 22 plan: with no card at billing time, Stripe emails the invoice with a link to
pay, due in 14 days; Stripe sends receipts and payment emails; the £1 minimum stays.

- **Switch:** `BILLING_ENABLED=1` with `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`. Off, the
  monthly task records nothing and card setup answers 409 `billing_off`. The app refuses to
  start with it on and a key missing.
- **Card:** Stripe Checkout in setup mode (`currency: gbp`), on Stripe's page. We keep the
  customer ID, the payment method ID and the brand, last four and expiry shown on the Billing
  page. Coming back from Checkout saves the card at once (`?card_session=`); the
  `checkout.session.completed` webhook does the same if the photographer never comes back.
  Either way the session must belong to the photographer's own Stripe customer. A new card
  becomes the customer's invoice default, the old one is detached, and bills the old card
  could not pay are tried again.
- **Monthly run:** the `monthly-invoices` task runs hourly. From the 2nd (UK) it records last
  month's bill for each photographer who existed before the month ended (one row per
  photographer and month, by a unique key), then sends unsent bills to Stripe. £0 bills are
  kept as `free` and never sent. A bill is one Stripe invoice with one line ("Storage, May
  2031: average 40.2 GB"), footer "VAT not charged.", metadata with our invoice ID.
- **Sending is safe to repeat:** each Stripe call has an idempotency key from our invoice ID;
  the Stripe invoice ID is saved as soon as it exists, so a retry carries on with the same
  invoice; the line is added only while the draft is empty. A failed send is retried hourly,
  up to 5 times, with the error kept on the row for the admin (step 24).
- **Charging:** finalised with `auto_advance` (so Stripe's own retries apply), then paid at
  once. A declined card is not an error for us: the invoice is sent and the webhook records the
  failure. No card: `send_invoice`, due in 14 days, and Stripe emails it.
- **Webhooks** (`/api/stripe/webhook`, CLAUDE.md rule 7): the signature is checked against the
  raw body first. An event ID already in `stripe_event` is acknowledged and skipped; others are
  applied, then recorded. If applying fails, the 500 makes Stripe send it again; every handler
  is safe to run twice. There is no job queue, so events are applied during the request (they
  are small). Records older than 30 days are removed.
- **Order:** Stripe does not promise event order. Each invoice keeps the time of the last event
  applied, and an older event is ignored; paid and void can only be replaced by a newer
  paid, void or uncollectible, so a late or same-second failure cannot undo a payment.
- **Unpaid:** failed or needing confirmation shows a banner on every page, and a notice with
  Stripe's pay link on the Billing page. Blocking uploads for it is step 23.
- **Tests:** `stripe-fake.ts` stands in for Stripe in the database tests; webhook signatures
  are tested against the real SDK's checker (no network). Nothing here was run against Stripe's
  test mode yet: that needs the owner's test keys (docs/DEPLOY.md).
- **Trying a month's invoice locally** (test mode): insert `usage_snapshot` rows for last month
  over 1 GB for your account, then set the task due:
  `UPDATE scheduled_task SET next_run_at = NOW() WHERE name = 'monthly-invoices';`

## Spending limit and upload pauses (step 23)

Owner, step 23 plan: the limit is compared with the monthly bill at the new storage level;
files are checked one by one; no card is asked for while card payments are off; no emails.

- **Limit:** `photographer.spend_cap_pence`, null for none, at least £1 (the bill minimum),
  whole pence, at most £100,000. Set on the Billing page or `PATCH /api/v1/me/billing`. A limit
  below what is already stored is allowed: uploads pause at once and the page says so.
- **What pauses new uploads** (`uploadBlock` in `src/lib/billing.ts`, one rule for the server,
  the preview and the tests), in this order: an unpaid bill (`payment_overdue`); with card
  payments on, no card and storage passing 1 GB (`card_needed`); the monthly bill at the new
  level passing the limit (`spending_cap`). Each is a 409 with a plain `message`.
- **What counts:** finished originals (Recently deleted included, as on the bill) plus uploads
  in progress plus the new file, so files sent together cannot pass the limit between them.
- **Checked when an upload starts**, inside its transaction, which first locks the
  photographer's row: starts are checked one at a time. The lock must come before any other
  read, because in MariaDB's repeatable read the first plain read fixes the snapshot; a test
  with three uploads at once found that. Resuming an upload is never refused, and nothing
  else (galleries, downloads, sharing, design) is affected.
- **Before uploading:** the preview API returns `block` for the chosen photos, and the uploader
  shows the reason with a Billing link. When the server refuses a file, the uploader marks it
  "Paused: see billing", pauses the files still waiting, and shows the reason with Try again.
- **Fixed in passing:** step 22's Add, Replace and Remove card buttons called
  `/api/v1/api/v1/...` (`request()` adds the prefix itself). The browser tests run with card
  payments off, so they never pressed those buttons; the limit form found the mistake.
- Overdue emailed invoices (no card, 14 days unpaid) do not pause uploads: Stripe sends no
  status change for them that we record. Left for the admin screen (step 24).

## Admin (step 24)

Owner, step 24 plan: admins see a reported album's photos only from an open report, and each
look is recorded; suspended and taken-down galleries show the same 404 as an address that does
not exist; an admin's normal sign-in is enough (DEPLOY advises a passkey); invite codes can be
made in the admin area.

- **Who:** `ADMIN_EMAILS` (environment). An admin signs in like anyone else, so needs an
  account. `hooks.server.ts` gives `/admin` a 404 to everyone else (signed-out visitors go to
  sign-in), and every admin load and action calls `requireAdmin(event)` again; the route audit
  checks both.
- **Data:** `data/admin.ts`, unscoped and documented: it reads across accounts by design, so
  photographer routes may not use it (route audit). Every change runs in a transaction that
  writes `admin_action` (who, what, which account, album or report, reason). Reasons are 3 to
  1,000 characters.
- **Suspend:** `photographer.suspended_at`, `suspend_reason`. Galleries stop opening (404),
  new uploads pause (block code `suspended`, checked first), sharing by email is refused. The
  photographer can still sign in and sees a banner with the reason.
- **Take down an album:** `album.taken_down_at`, `takedown_reason`. Its gallery stops opening
  and it cannot be published or sent again until restored; the album page says "Removed by
  Delightbox" with the reason. Photos are kept; nothing is deleted.
- **Reports:** "Report this gallery" in every gallery footer and on locked pages, to
  `/report/{key}`: a category, what they saw (10 to 2,000 characters) and an optional email.
  Limited to 5 an hour per IP; the page names only the studio. Stored in `content_report`;
  admins are emailed the category and album, not the details. The photographer is not told
  who reported. The admin can show the album's photos (thumbnails through the normal expiring
  links) only while the report is open, and each showing is recorded on the account.
- **Accounts list:** storage, card, failed bills, emailed bills open more than 15 days, and
  send errors, with filters. The account page shows albums, bills, the estimate and the record.
- **Invites:** made and revoked at `/admin/invites` (revoking sets uses left to 0). The code is
  shown once; only its hash is stored, as with `npm run invite`.

## Account deletion (step 25)

Owner, step 25 plan: delete straight away after an emailed code (no grace period); a card that
does not pay the final bill stops a photographer's deletion; a photographer cannot delete
while suspended or while one of their albums has an open report (an admin still can); the
Stripe customer is kept, with the card removed. Sign-up stays invite-only through the beta.

- **Photographer:** Account → Security → Delete account (`/account/delete`), or
  `POST /api/v1/me/deletion` then `DELETE /api/v1/me` with `{code}`. The page lists what goes.
  The code is 6 digits, stored hashed in `deletion_code`, 10 minutes, 3 tries, the newest only;
  requests are limited to 1 a minute and 5 an hour per account, tries to 10 an hour. The email
  says plainly that the code deletes the account.
- **Refused** (409, with a message): `suspended`, `report_open`, `payment_overdue` (a failed
  bill), and `final_bill_unpaid` when the card does not pay the final bills.
- **Admin:** the account page's Delete account form needs a reason and the business name typed.
  An unpaid final bill does not stop an admin. Recorded as `delete_account` with the account
  ID and reason only.
- **Order** (`src/lib/server/account-deletion.ts`): final bills, then the card removed, then
  the purge, then a confirmation email.
  - Final bills (`closingBills` in `src/lib/server/billing.ts`): last month if it has no bill
    yet, and this month so far, with the rest of the month counting as nothing stored (as days
    before an account existed do). The usual rules apply: free up to 1 GB, £1 minimum. With a
    card they are charged at once; without one Stripe emails them and deletion goes ahead.
    With card payments off nothing is billed.
  - If a card declines, the month's bill stays (as a failed bill, so uploads pause) and the
    rest of that month is not billed later. Accepted: rare, and small.
- **Purge** (`purge.account`, one transaction): galleries stop opening at once; albums,
  photos, folders, presets, fonts, watermarks, favourites, invites, client sessions, usage,
  bills and the account's emails go with the photographer; then the sign-in user, which takes
  its sessions and passkeys. Files are queued for deletion from both buckets.
- **Kept:** the Stripe customer and its invoices (the accounting record), the admin record and
  content reports (account and album IDs only), and database backups for up to 30 days.
- The confirmation email is not linked to the account, so the purge does not remove it. It
  gives the final bill's total, if any.

## Phase 3 checks (step 25)

- `e2e/phase3.e2e.ts` opens every screen Phase 3 added at 360 × 740:
  - Billing with a limit set, and Delete account before and after the code is sent;
  - the report form empty, with errors and sent;
  - every admin page: accounts, one account, reports, one report with its photos, invites.

  Each has no sideways scrolling, no accessibility failures and no control under 24 × 24
  pixels. Screenshots go to `test-results/phase3/`.

- Fixed by these checks: the admin tables scrolled the whole page sideways on a phone; each
  now scrolls inside a named region that keyboards can focus.
- Sign-in on every endpoint (the Phase 1 check reads the API document) and the route audit
  cover the new routes; the audit also requires `requireAdmin(event)` in every admin load and
  action.
- Not yet checked: real Stripe test mode, real phones, and the "done when" (3–5 photographers
  in a beta). The "Before the beta" review of logins, access rules and payments is still to do.

## Selling and Stripe Connect (step 26)

Owner, Phase 4 plan: clients buy single photos at a per-photo price plus an optional
whole-album price; buyers reach files through a private order link; on watermarked albums,
buying unlocks only the clean download; full refunds only; VAT is the photographer's business
(no Stripe Tax); with online payment on but Stripe not ready, paid downloads stay unavailable.
Owner, during step 26: use Stripe's **Accounts v2** API (Stripe's docs say v1 Connect is for
existing platforms; new platforms should start on v2).

- **The photographer is the seller.** Each connects their own Stripe account: a full Stripe
  Dashboard, Stripe's fees charged to them (`fees_collector: 'stripe'`), refunds and disputes
  handled by Stripe with them (`losses_collector: 'stripe'`; this cannot be changed later).
  Payments in step 28 are direct charges on their account. We take no commission.
- **Account made by us, details given to Stripe.** "Connect Stripe" makes a v2 account
  (`identity.country: gb`, `defaults.currency: gbp`, card payments requested, contact email
  and business name from Delightbox) and opens Stripe's sign-up pages (an account link, single
  use, never emailed). The idempotency key is per photographer per day, so a double click
  makes one account. Sign-up asks for everything Stripe will eventually need
  (`collection_options.fields: eventually_due`), so selling is not interrupted later.
- **Status comes from Stripe, read fresh.** Coming back from Stripe reads the account at once.
  Account events (v2 thin events, at `/api/stripe/account-events`, their own signing secret)
  only say "this account changed": we read the account again, so late, repeated or
  out-of-order events cannot leave a wrong status. Each reading keeps its time and an older
  one is not applied. Events are recorded in `stripe_event` like billing's.
- **Statuses:** card payments active → `active` (selling works, even if Stripe wants more
  details later; the page then offers "Update details on Stripe"); restricted, rejected or
  unsupported → `restricted`; details due now → `details_needed`; otherwise `pending`. A
  closed account is forgotten.
- **Online payment on or off.** On (the default): clients pay by card through the
  photographer's Stripe account. Off: clients see the photographer's plain-text payment
  instructions (up to 2,000 characters) and the photographer marks orders paid (step 29).
  `src/lib/selling.ts` says what, if anything, stops a photographer selling; step 27 uses it
  for the Paid downloads option.
- **Disconnect** forgets the link on our side only. The Stripe account, its money and its
  history stay the photographer's; they can remove Delightbox in their Stripe Dashboard. Live
  accounts where Stripe carries losses cannot be deleted by a platform anyway. Connecting again
  on another day makes a new account.
- **Switch:** `CONNECT_ENABLED=1` with `STRIPE_SECRET_KEY` and `STRIPE_ACCOUNT_EVENTS_SECRET`;
  the app refuses to start with it on and a secret missing. Off, connecting answers 409
  `connect_off`, and photographers can still sell with online payment off.
- **Stripe Dashboard link:** login links are for Express accounts only, so the page links to
  `dashboard.stripe.com`, where photographers sign in with their own Stripe login.
- **Tests:** `seller-fake.ts` stands in for Stripe in the database tests; account-event
  signatures and the status mapping are tested against the real SDK (no network). Browser
  tests run with Connect off. Nothing was run against Stripe's test mode yet: that needs the
  owner's keys and the platform set up (docs/DEPLOY.md).

## Prices and the basket (step 27)

Owner, step 27 plan (recommendations accepted): prices per album with defaults on Account →
Selling; 30p to £10,000; Paid needs selling ready; prices show but buying closes if selling
stops; the basket lives in the client's browser; the server prices it; a favourites shortcut
and a "whole album costs less" hint.

- **Prices** are whole pence on the album (`photo_price_pence`, `album_price_pence`) and, as
  defaults, on the photographer. From 30p (Stripe's lowest card payment in pounds) to £10,000;
  a whole-album price must be more than one photo's. The rules live in `src/lib/prices.ts`,
  shared by the server, the editor and the gallery.
- **Turning Paid on** needs a price per photo and nothing stopping the photographer selling
  (`sellingBlock`, step 26); the API answers 409 `cannot_sell` with the reason. Each price not
  given takes the default from Account → Selling; a price cleared on purpose stays cleared. An
  album already paid stays paid if selling stops later, so its other settings still save.
  Turning Paid off keeps the prices for next time.
- **Clients** of a paid album see no Download buttons (single downloads and zips stay refused
  until bought, step 28). The viewer has "Add to basket · £3.00"; the gallery's buttons have
  "Basket (n)" and "Whole album · £20.00". When selling is stopped, the gallery says "Photos
  can't be bought right now" and offers no basket.
- **The basket** is kept in the browser (`localStorage`, one per gallery, `basket_{key}`):
  clients have no account. It holds single photos or the whole album; choosing the whole album
  keeps the single photos underneath, so going back restores them. It shows prices from the
  page at once; opening it asks the server (`POST /galleries/{key}/basket/quote`), which drops
  photos no longer in the album. Checkout (step 28) prices it again on the server, so a price
  changed meanwhile is the one charged and shown before paying.
- **Hints:** "Add your favourites (n)" adds the client's favourites; when single photos cost
  as much as the whole album or more, the basket offers the whole album.
- **The quote** needs the same access as the gallery (PIN, password or invite), counts towards
  the gallery's request limit, and never shows the payment instructions (only whether some are
  set, to decide whether buying is open).
- **Database** (added in this release; nothing removed): `album.photo_price_pence`,
  `album.album_price_pence`, `photographer.default_photo_price_pence`,
  `photographer.default_album_price_pence`.

## Checkout and orders (step 28)

Owner, step 28 plan (recommendations accepted): checkout in the basket; Stripe Checkout on
the photographer's own account, cards only; offline orders await payment; a private order
link; downloads of clean originals once paid; "Bought · Download" in the gallery; whole-album
orders cover later photos; downloads last while the album does; order numbers from #1001;
order emails; entitlement read from paid orders.

- **Checkout** is a step inside the basket: email and name (nothing else), then "Pay £X"
  (online) or "Place order" (offline). `POST /api/v1/galleries/{key}/orders` prices the basket
  again from the album's current prices, so the server's total is the one charged. It needs
  the same access as the gallery and is limited to 20 an hour per IP.
- **Online payment** is a Stripe Checkout page created on the photographer's own account
  (a direct charge: Stripe's fees are theirs, we take nothing), cards only, which includes
  Apple Pay and Google Pay where the buyer has them. The page lasts an hour. Stripe sends the
  buyer to the order page, which asks Stripe at once; the webhook
  (`/api/stripe/connect-webhook`, its own signing secret, events applied once) does the same
  if they never come back. Only the account the order was placed on can pay or expire it. An
  order still on Stripe's page has status `checkout`: the photographer never sees it, and it
  is removed when the page expires. Housekeeping asks Stripe about any still unconfirmed two
  hours on, and removes only those Stripe says expired (step 30). If Stripe cannot open
  the page, no order is left behind. Stripe's own receipt also goes to the buyer when the
  photographer has receipts on in their Stripe settings.
- **Online payment off:** the order is placed as Awaiting payment; the order page and the
  buyer's email show the photographer's payment instructions. Marking it paid arrives in step 29.
- **The order link** is `/orders/{token}`: 32 random characters, stored only as a hash. It is
  in the buyer's email and remembered in their browser (`orders_{key}` in `localStorage`).
  Unknown links count as guesses: 30 per 10 minutes per IP, like gallery keys. The page is not
  indexed and sends no referrer.
- **Downloads** unlock when the order is paid (`paid`, `in_progress` or `sent`): one by one,
  or "Download all" as a zip (resumable, like album zips). They are always the clean
  originals, also on watermarked albums (rule 3: the buyer is now entitled to them). A
  whole-album order covers every photo in the album, including photos added later. They last
  while the album does: once it expires, is deleted or taken down, the order page stays and
  says the files are no longer available.
- **In the gallery**, photos bought in this browser show "Bought · Download" in the viewer,
  and the basket lists "Your orders".
- **Order numbers** count up per photographer from #1001.
- **Emails:** to the buyer, "Your photos from {album} are ready" (paid) or "Your order #n: how
  to pay" (awaiting payment), in the studio's branding, replies going to the photographer;
  their body is wiped a week after sending because the link is a secret. To the photographer,
  "New order #n: £X". The photographer is told as soon as an online order is paid. The buyer's email goes when
  they return to the order page, since only they hold its link; if they never return, the
  order is still paid and Stripe's receipt (when on) is their record.
- **Database** (added in this release; nothing removed): tables `client_order` and
  `client_order_item`. There is no separate entitlement table: what a buyer may download is
  read from their paid orders. Items keep the file name and price at the time of the order.

## Orders and refunds (step 29)

Owner, step 29 plan (recommendations accepted): an Orders page with the mockup's four
columns; digital orders go straight to Sent once paid; Mark paid, Cancel, full refunds (from
the app and from the Stripe Dashboard); the dashboard's "Orders waiting"; status emails
without the order link, plus "Send a new link".

- **Orders page** (`/orders`, "Orders" in the main menu): the columns Awaiting payment, Paid,
  In progress and Sent, then refunded and cancelled orders folded away. A card opens the
  order's details (`/orders?order={id}`). `/orders` itself needs sign-in; `/orders/{token}`
  stays the buyers' private page (`accessFor` treats only the exact path as private).
- **Digital orders go straight to Sent** once paid, by Stripe or by Mark paid: nothing is left
  to do. Paid and In progress are for print orders (Phase 5). Downloads are unlocked in Paid,
  In progress and Sent.
- **Actions:** Mark paid and Cancel apply only to orders awaiting payment (placed with online
  payment off). Refund applies to paid orders and is always the whole amount. Each change only
  happens from the status it expects, so a double click or a late Stripe event cannot apply
  it twice; anything else answers 409 `wrong_status`.
- **Refunds paid online** go through Stripe on the photographer's own account, by payment,
  with an idempotency key per order: one refund however often it is asked. The order shows
  Refunded as soon as Stripe accepts it. If Stripe refuses or cannot be reached, the order
  stays paid and the page says so. **Paid their own way:** "Mark refunded" records that they
  returned the money; nothing goes to Stripe.
- **Refunds in the Stripe Dashboard** reach us as `charge.refunded` from the photographer's
  account (only orders paid on that account are touched). In full: the order is refunded and
  the buyer emailed. In part: recorded and shown ("£X refunded in Stripe"); the order stays
  paid, since partial refunds are not ours to interpret.
- **A refund the bank sends back** (`refund.failed`, rare, up to 30 days later): the money is
  still the photographer's, so the order is paid again, downloads unlock, and the photographer
  is emailed to sort it out with the buyer.
- **Emails to the buyer** at each change: paid ("your photos are ready"), cancelled and
  refunded, in the studio's branding with replies to the photographer. Order links are stored
  only as hashes, so these emails cannot repeat the link; they point to the email of the day
  the order was placed. **Send a new link** emails a fresh link (20 an hour per photographer);
  the old one stops working.
- **Dashboard:** "Orders waiting" counts orders awaiting payment, paid or in progress, and
  links to the Orders page. The album page lists the album's orders.
- **Not here:** disputes and chargebacks, which Stripe handles with the photographer.
- **Database** (added in this release; nothing removed): `client_order.status_changed_at`,
  `refunded_at`, `refunded_pence`, `stripe_refund_id`, and an index on the payment.

## Phase 4 checks (step 30)

Owner, step 30 plan (recommendations accepted): phone checks of every Phase 4 screen; orders
shown on account deletion (warn, don't refuse); a Stripe run-through for the owner; an
independent review of the payment code, with real findings fixed.

- `e2e/phase4.e2e.ts` opens every screen Phase 4 added at 360 × 740: Selling (paying their own
  way, and each Stripe account state), the editor's Paid option, the album page when selling
  stops and with orders, the Orders page (empty, with orders, an order's details, the refund
  question, and in the dark theme), the paid gallery, the viewer (in basket, bought), the
  basket (photos, whole album, "Your orders"), checkout with errors, and the buyer's order
  page (awaiting payment, paid, refunded, files gone). Each has no sideways scrolling, no
  accessibility failures and no control under 24 × 24 pixels. Screenshots go to
  `test-results/phase4/`.
- **Account deletion** lists the orders that go ("buyers' order links and downloads stop
  working at once") and, when Stripe is connected, says the Stripe account stays theirs and
  later refunds are made in their Stripe Dashboard. Orders, their items and the Stripe
  connection go with the account (tested). Deletion is not refused for orders: deleting an
  album already ends its buyers' downloads.
- **Independent review** (a fresh agent reading the code, not these notes). It found no way
  to download clean originals without a paid order, to pay less than the server's price, or
  to reach another photographer's orders. Fixed from its findings:
  - The buyer's email with their link was skipped when Stripe's webhook confirmed payment
    before they came back. It now goes once per order (`buyer_emailed_at`), when a caller
    holding the link first sees the order paid.
  - Housekeeping deleted unconfirmed checkouts after two hours without asking Stripe, so a
    payment whose webhook failed could be lost. Now each is checked with Stripe: paid ones
    are recorded (and the photographer told), expired ones removed, and any Stripe cannot
    answer for are kept.
  - A refund Stripe's event recorded before our own click finished answered 409; it now
    succeeds and keeps the refund's ID. A bounced refund now reopens orders refunded in the
    Stripe Dashboard too (no refund ID is stored for those).
  - Refunding again after a bounced refund could replay the first refund (same idempotency
    key). The key now includes when the order last changed status.
  - Order totals are capped at £999,999.99 (Stripe's largest card payment; the column fits).
  - Every order request now counts against a per-IP limit (600 per 10 minutes), as gallery
    requests do, since an unconfirmed order asks Stripe.
  - Stripe account readings are timed before asking Stripe, so of two overlapping readings
    the later one wins.
  - Reviewed and left: an IP over the token-guess limit still gets valid orders (the same as
    gallery keys; tokens are 32 random characters). Emails are queued in the database right
    after each status change; only a database failure between the two writes could lose one.
- **Owner run-through:** `docs/DEPLOY.md` 3.5.4 covers Stripe test mode step by step (it
  confirms refunds by payment on a connected account, and that Dashboard refunds reach us),
  then the live £1 sale and refund.
- Not yet checked: real Stripe (test or live), real phones, and the "Before the beta" review
  by a person who codes.
- **Database** (added in this release; nothing removed): `client_order.buyer_emailed_at`.

## Price list (step 31)

Owner, Phase 5 plan (recommendations accepted, 2026-12-17): print orders ship at launch; one
price list per photographer for every album with prints on; products with sizes and prices;
one flat UK postage price per order; turning prints on needs a priced size and nothing
stopping selling; crops chosen by the client at the size's shape; prints and downloads in
one basket and one order; addresses by Stripe Checkout (online) or our form (offline);
Paid → In progress → Sent with optional tracking; a zip of cropped print files for the
photographer; whole-order refunds only.

- **Price list** (Account → Price list, `GET`/`PUT /api/v1/me/price-list`): products (such as
  "Lustre print") in order, each with sizes in order. A size has an optional name ("A4"), a
  width and height in inches or centimetres to one decimal place (stored as whole tenths, so
  A4 is 210 × 297 in cm), and a price from 30p to £10,000. A size without a price is not for
  sale. Up to 20 products of up to 30 sizes; sizes 0.5 to 300. Rules in `src/lib/price-list.ts`,
  shared by the server and the page.
- **Saved whole.** The page edits the list and sends it all at once; items with an ID are
  changed, new ones added, anything left out deleted, in one transaction that locks the
  photographer's row (two saves at once take turns). An ID that is not the photographer's, sent
  twice, or a size sent under another product, answers 404 and changes nothing. Orders will
  keep their own copy of the size and price (step 33), so changing the list never changes an
  order.
- **Postage** is one price per order (£0 to £1,000, default £0 = free), UK addresses only.
- **"Start with common sizes"** fills an empty list with a Print product of 6 × 4, 7 × 5,
  10 × 8 in and A4, unpriced, for the photographer to price before saving.
- **Turning print orders on** (editor step 8, or `PATCH /albums/{id}`) needs a priced size
  (409 `no_print_sizes`) and nothing stopping selling (409 `cannot_sell`). As with paid
  downloads, an album that already has them keeps them if either changes later; the gallery
  then simply offers no prints while nothing is priced. Albums that had the switch on before
  this step keep it.
- **Clients** get `prints` with the gallery: priced sizes only, products without any left out,
  the postage, and whether buying is open now (as for downloads); null when print orders are
  off or nothing is priced. The gallery's own ordering arrives in step 32.
- **Tests:** the rules (unit), saving, refusals and tenancy (database, including isolation
  cases with another photographer's product and size IDs), turning prints on, what the
  gallery is told, and the page on a phone in light and dark (`e2e/prints.e2e.ts`,
  screenshots in `test-results/prints/`). The price list goes with the account on deletion.
- **Database** (added in this release; nothing removed): tables `print_product` and
  `print_size`, and `photographer.postage_pence`.

## Choosing prints (step 32)

Owner, step 32 plan (recommendations accepted): "Order a print" in the viewer and "Order
prints" in the gallery; a print panel with product, size, crop and quantity; our own crop
frame (touch, mouse and keyboard); crops stored as fractions of the photo; a soft-print
warning below 150 pixels per inch that never blocks; prints and downloads in one basket;
the server prices prints and postage; checkout of prints waits for step 33.

- **Where clients start.** The viewer has "Order a print" on every photo. The gallery's
  buttons have "Order prints": the basket if it already has prints, otherwise the viewer on
  the first photo with its print panel open. Both show only while buying is open.
- **The print panel** (`PrintPanel.svelte`, full screen on phones): product (when there is
  more than one), size with its price, the crop, quantity 1 to 20, and "Add to basket · £X".
  Postage is stated. A print in the basket opens the same panel from the basket ("Change").
  After adding, the viewer says what was added (a status message).
- **The crop** (`CropFrame.svelte`) is always the size's shape. It starts as the biggest
  centred crop that fits, turned to match the photo; "Make portrait" / "Make landscape" turns
  it. Drag moves it; pinch, the mouse wheel and Zoom in / Zoom out zoom it, down to a tenth of
  the biggest. Arrow keys move it (Shift for bigger steps) and + and − zoom: the frame is a
  focusable `role="application"` so screen readers pass the keys on. It never leaves the
  photo. Changing size or turning starts the crop again.
- **Stored** as fractions of the photo as shown, turned the right way up (x, y, w, h from 0
  to 1): the same on the preview and on the original. The server accepts a crop only inside
  the photo, within 1% of the size's shape either way round, and no smaller than a tenth of
  the biggest. On watermarked albums clients crop the watermarked preview; the photographer
  gets the clean original (step 34).
- **Soft prints:** below 150 pixels per inch on the long side the panel says "This photo may
  look soft at this size". It never stops the order: the photographer decides.
- **The basket** keeps print lines (photo, size, quantity, crop, and an ID made in the browser)
  next to downloads, in the same saved basket; baskets saved before this step still load.
  At most 50 print lines; a photo may have several. It shows Downloads and Prints (headings
  when both), each print with a preview of its crop, postage once, and the total. The basket
  now exists for albums with prints, paid downloads, or both.
- **Prices** come from one function (`pricePrints`) used by the browser for instant totals
  and by `POST /galleries/{key}/basket/quote`, which now takes `prints`. Lines whose photo is
  gone, whose size is no longer priced, or whose crop does not fit are left out and listed
  (`prints.dropped`); the basket removes them and says so. Postage is added once when there
  are prints. `totalPence` stays the downloads only; `grandTotalPence` is everything. The
  quote answers 409 `not_for_sale` only when the album sells neither downloads nor prints.
- **Until step 33** a basket with prints showed "Ordering prints opens soon" and no checkout;
  step 33 removed that.
- **Tests:** crop maths and pricing (unit), the basket's print lines, saving and dropped
  lines (unit), the quote (prices, postage, dropped lines, limits, a locked gallery), and a
  client on a phone: the panel, keyboard and touch-pinch cropping, the soft warning, portrait,
  the mixed basket, changing a print, keeping the basket after a reload
  (`e2e/prints.e2e.ts`).
- **Database:** no change.

## Checkout with prints (step 33)

- **One order, one payment.** Prints and downloads in one basket are one order, paid once.
  Prints are kept in their own table (`client_order_print`), a copy of what was chosen:
  product name, size, unit price, quantity and crop (millionths of the photo as shown). Later
  changes to the price list or the album never change an order. The release before this one
  never reads that table, so the two can run side by side during a deploy.
- **Priced again when placed** from the current price list, with the same crop checks as
  the basket. If any print no longer fits (size withdrawn, price gone, crop wrong, photo
  gone), nothing is placed: 400 with a `prints` issue, and the basket refreshes to show what
  changed. Prints switched off on the album: 400 too. The £999,999.99 cap covers downloads,
  prints and postage together. At most 50 print lines and 20 copies each.
- **Postage** is the price list's flat UK price, once per order with prints, part of the
  total, kept on the order (`postage_pence`).
- **The address.** UK only (postage is priced for the UK).
  - Online payment: Stripe's page asks for it (`shipping_address_collection`, GB only) and
    shows postage as one fixed shipping option ("UK postage", or "Free UK postage"). We read
    it from `collected_information.shipping_details` when payment is confirmed (on return, by
    webhook, or by the hourly settle), in the same write that marks the order paid.
  - Online payment off: the checkout form asks for recipient (defaults to the buyer's name),
    two address lines, town, county (optional) and a UK postcode, tidied to "LS1 1AA".
  - Stored on the order (`ship_*` columns). Shown to the photographer, and on the buyer's
    order page.
- **Statuses.** An order with any prints stops at **Paid** when paid (by Stripe or Mark paid),
  so the photographer can post it; downloads unlock at Paid as before. Downloads-only orders
  still go straight to Sent. A refund the bank sends back reopens a print order at Paid.
  In progress and Sent for prints are step 34.
- **The buyer's order page** lists the prints with a preview of each crop (the album's client
  copies, watermarked where the album is), postage and the address, and "{studio} will post
  your prints" once paid. An order of prints only has no downloads block (`downloads: null`).
- **Emails:** the buyer's order and how-to-pay emails and the photographer's "New order" email
  list each print and the address ("Post to: …"); the photographer's links to the order.
  Mark paid and refund emails talk about prints when there are some.
- **The photographer's Orders page** shows prints and postage as lines and the address under
  "Post to". Crop previews, Start and Mark sent, and the print files are step 34.
- **APIs:** order endpoints and `/api/v1/me/orders` gain `prints`, `printCopies`,
  `postagePence` and `shipping`; `POST /galleries/{key}/orders` takes `prints` and
  `shipping`.
- **To check in Stripe test mode** (DEPLOY 3.5.5): that the address arrives on the webhook
  and on reading the session, on the photographer's own account.
- **Tests:** placing (offline with the address, online with Stripe's address and postage,
  downloads-only unchanged), refusals, statuses and emails (database); isolation of print rows
  and account deletion; Stripe's address read from a signed event with the real SDK; the
  address rules (unit); and a phone run-through from print to paid (`e2e/prints.e2e.ts`).
- **Database:** migration 0023 adds `client_order_print` and, on `client_order`,
  `postage_pence`, `print_copies` and the `ship_*` columns. Added only.

## Fulfilment (step 34)

- **Print files.** "Download print files" on an order with prints (`GET
/api/v1/me/orders/{id}/print-files`) gives a zip with a folder "Order 1004 – Bea Buyer":
  `order.txt` (buyer, address, each print with its crop in pixels and DPI, postage, total)
  and one JPEG per print line, such as `01 Lustre print 10x8in ×2 – PR_1.jpg` (copies in the
  name, not repeated files).
  - Each is cut from the **clean original** at full resolution, turned the right way up
    (`autoOrient`, then `extract`), quality 95 with no colour subsampling, the colour profile
    kept, and DPI set so the long side opens at the print size.
  - Every other piece of metadata is dropped, **GPS included**. sharp's `withDensity` alone
    keeps the camera's EXIF, so a fresh EXIF block is written first (`withExif({ IFD0: {} })`).
  - **Made as it downloads**; nothing is stored, so nothing counts towards storage. The zip
    has no length and cannot resume (`print-zip.ts`, a small writer for files made on the
    fly; album zips keep `zip.ts`). Each crop holds the original in memory, so a container
    crops one file at a time across all print zips, each photographer has one print zip at a
    time and a container three, and 30 an hour per account.
  - A print whose photo was deleted (or whose album was deleted) is listed in `order.txt` as
    "File no longer available" and has no file. A photo still listed whose original is
    missing stops the zip short, never a zip with a file left out silently.
- **Statuses.** For orders with prints only (409 `no_prints` otherwise):
  - **Start** (`POST …/start`): Paid → In progress.
  - **Mark sent** (`POST …/send`, `{ tracking? }`): from Paid or In progress → Sent.
  - Both are compare-and-set, so a double click applies once.
- **Tracking** is optional: a number or an `https://` link, up to 200 characters (another
  scheme with `://` is refused). Links show as links; anything else as text. It can be
  corrected on a Sent order (`PATCH /api/v1/me/orders/{id}`), without emailing again.
- **Emails to the buyer**, in the studio's branding, pointing to the email with their link:
  Start → "your prints are being prepared"; Mark sent → "your prints are on their way", with
  the tracking. Mark paid on a print order now says to start on the prints.
- **The Orders page:** Paid cards with prints have **Start**; In progress cards **Mark sent**
  (opens the order at the tracking form). The order shows crop previews (the photographer's
  own clean thumbnails), Download print files, Start, Mark sent with the tracking field, and
  once sent the tracking with Change tracking.
- **The buyer's page** reads Paid → Being prepared → Posted for orders with prints, with
  "posted your prints on {date}" and the tracking.
- **Tests:** crops, DPI, names, the sheet, real crops of a JPEG turned by EXIF, GPS removed,
  the streamed zip read back by an independent reader, one crop at a time (unit); statuses,
  emails, tracking rules and another photographer refused (database and isolation); and a
  phone run-through from paid to posted with the zip checked (`e2e/prints.e2e.ts`).
- **Database:** migration 0024 adds `client_order.tracking`. Added only.

## Phase 5 checks (step 35)

Owner, step 35 plan (recommendations accepted): phone checks of every Phase 5 screen; tests of
the "done when"; originals kept for print orders not yet sent; an independent review of the
print code, with real findings fixed.

- **Phone checks.** `e2e/phase5.e2e.ts` opens the print screens not already opened on a phone
  in `e2e/prints.e2e.ts`: the Orders board with a print order in every column, order details
  when Paid (Start, previews), In progress (the Mark sent form) and Sent (a long tracking link,
  changing it), the Delete album warning, the dark theme; a basket of prints only (A4 in cm),
  and the buyer's order page awaiting payment, being prepared, posted with a link, refunded,
  and with a photo deleted since. Each has no sideways scrolling, no accessibility failures
  and no control under 24 × 24 pixels. Screenshots go to `test-results/phase5/`.
- **Done when.** Two database tests take a print order to Sent, one paid online (fake Stripe)
  and one paid the photographer's own way, and check every email in order.
- **Originals kept for print orders not yet sent.** An album is not purged (after its restore
  window, or 30 days after expiry) while any print order from it is Paid or In progress; it
  goes once each is sent, refunded or cancelled. Clients still cannot open it, and its photos
  still count as stored. The Delete album dialog lists such orders. Print files (and the
  photographer's crop previews) now work for a deleted album still in its restore window.
- **Independent review** (a fresh agent reading the code, not these notes). It found no way
  to pay less than the server's price, reach another photographer's orders, price list or
  print files, show clients a clean image of a watermarked album, run script through a
  tracking link, or escape the zip's folder. Fixed from its findings:
  - Buyer names, address lines and tracking are one line: line breaks and other control
    characters are refused (and flattened in addresses from Stripe and in `order.txt`), so
    no one can add fake lines, such as a second "Post to", to the order sheet.
  - A photo sharp cannot open (over its pixel limit, or damaged) no longer stops the print
    zip: it is listed in `could-not-make.txt` and the rest are made. A missing original
    still stops the zip.
  - Reviewed and left:
    - **The first deploy of print checkout.** If an online print order were paid while the
      step 32 release still ran beside the new one, the old code would mark it Sent without
      its address. It cannot happen in practice: prints need a price list, which only the new
      release can save, so no album sells prints until the overlap is over.
    - **A refund the bank sends back** reopens a print order at Paid even if it had been sent;
      the photographer is emailed and decides whether to post again.
    - **An email can be lost** if the database fails between a status change and queueing its
      email (as in Phase 4).
    - **Prices changed between basket and checkout** are charged at the new price when paying
      the photographer's own way (online buyers see the total on Stripe's page). Downloads
      have always worked this way; the order page and email show the total.
- Not yet checked: real Stripe (test or live), real phones and inboxes, large originals on
  the server, and the "Before the beta" review by a person who codes.
- **Database:** no change.

## Owner feedback after the first deploy (Duet tasks, 17 Dec 2026)

Changes the owner asked for after trying the live site:

- **Sign-up code message.** Signing up always emails a code (to a new address, or to one that
  already has an account), so the code screen says "We've sent a 6-digit code to …". Signing in
  keeps "If there's an account for …", which reveals nothing.
- **Wording.** "Upload new album" is now "Create new album". Every album's button says "Manage",
  drafts included (it said "Finish" for drafts).
- **Admin link.** Platform admins (`ADMIN_EMAILS`) see Admin in the Account menu. Others don't,
  and /admin still answers 404 to them.
- **Appearance page.** The theme switch moved from the header to Account → Appearance: Match
  this device, Light or Dark, saved as you choose. It still uses the `/theme` form and cookie,
  so it applies to this browser only.
- **Background.** Photographer screens have a faint grey line drawing behind them, fixed while
  the page scrolls; in the dark theme it is faint white. Each area has its own, chosen by the
  owner from the "Background pattern options" design: Albums, mountain ridges along the bottom;
  an album, a film strip across the lower right; Orders, a camera outline at the bottom right;
  Account pages, a lens aperture at the top right; sign-in and sign-up, line-drawn peaks at the
  bottom right; platform admin, contour lines. The full-screen editor has none. The drawings
  are SVG files used only as CSS masks (`src/lib/backgrounds/`). Client galleries are
  unchanged: their look comes only from the gallery design.
- **SVG logos.** Allowed, without breaking rule 5: the server draws the SVG into a PNG (at most
  800 × 400, as the web app does for other logos, with transparency kept) using sharp's librsvg,
  and only the PNG is stored and served. The SVG itself is never kept. Before drawing, an SVG is
  refused if it links to anything outside itself (other than embedded PNG, JPEG, GIF or WebP
  data), or uses a DOCTYPE, entities, XInclude or CSS `@import`. An SVG with no size, or one that
  would need a canvas over 16 million pixels, is refused too. The API takes `image/svg+xml`;
  the 500 KB limit applies to the SVG as uploaded.
- **The stuck upload** was the R2 bucket's CORS rule, not yet set at the time; it is set now
  (DEPLOY 1.2). No code change.
- **Database:** no change.

## Any file type, step 1 (Duet task, 17 Dec 2026)

The owner's decisions: no file type is refused; clients download exactly what the
photographer uploaded, when downloads are allowed; any file can be up to 100 GB ("the
photographer will be paying for it"). Files without a preview can still be favourited and
bought. HEIC previews use only decoders the device already has (no HEVC decoder is shipped,
so there is no patent question). Later steps, also decided: metadata choices at upload covering
all metadata (step 2); per-file buy and print settings, and a print JPEG the photographer
uploads for anything the server cannot print from, counting towards storage (step 3); HEIC in
Chrome, Edge and Firefox through the device's decoder (step 4).

Step 1, as built:

- **Originals are stored exactly as uploaded**, under `original.<extension>` (the file name's,
  when it is plain). JPEGs are the one exception, as before: location is removed in the
  browser unless the album keeps it. Step 2 replaces this with the photographer's choice.
  Until then, the uploader says so when the album removes location.
- **How it is sent.** A JPEG goes up as `image/jpeg` and is checked as before (dimensions, no
  GPS). Anything else goes up as `application/octet-stream`. The server then reads its real
  type from its first megabyte (`file-type`, MIT), and records it on the photo
  (`photo.mime_type`; `application/octet-stream` when not recognised). A file sent as a JPEG
  that is not one is refused (`not_jpeg`). Storage's own guess at a type is never used.
- **Previews in the browser**, where it can make one:
  - images it decodes itself: PNG, GIF, WebP, AVIF, BMP; HEIC and TIFF in Safari;
  - TIFF elsewhere, through `utif2` (MIT), loaded only when a TIFF is added;
  - camera raw files (CR2, CR3, NEF, ARW, DNG, ORF, RAF, RW2 and others, by extension), from
    the largest ordinary JPEG inside them, turned upright from the file's own orientation
    (TIFF tag, or a CR3's CMT1 block);
  - videos it can play, from a frame one second in.
    Files over 500 MB are not read into memory for this (videos excepted: they stream).
- **No preview:** the photo row has `has_preview = false`, and no preview or thumbnail is
  stored. Owners and clients see a file tile with its type (from the extension) and name. It
  is never the cover, gets no watermarked copies, and can be favourited, bought and
  downloaded like any photo. Clients' layouts treat it as a square.
- **Prints** are offered only of JPEG originals with a preview, until step 3. The order check
  drops any other print as no longer offered.
- **Downloads** are always attachments. A JPEG goes as `image/jpeg`; anything else as
  `application/octet-stream`, whatever storage recorded, so nothing uploaded is ever shown
  in a browser as a page.
- **100 GB files.** Upload parts stay 8 MiB, growing in whole MiB for files that would need more
  than 10,000 parts (10 MiB at 100 GB). The nightly backup copies files over 1 GiB in 1 GiB
  parts (a single copy request is limited to 5 GiB). Zips use ZIP64 sizes for files of 4 GiB or
  more, checked against `yauzl`, Info-ZIP `unzip -t` and Python's `zipfile`. A file's checksum
  for resumable zips still takes one read of the whole file (roughly 15 minutes at 100 GB);
  until then its zips cannot resume.
- **API:** `POST …/uploads` takes `contentType` (`image/jpeg`, the default, or
  `application/octet-stream`) and `hasPreview` (default true; when false, preview and thumbnail
  sizes and dimensions are 0, and their links come back null). Photos gain `mimeType` and
  `hasPreview`; client photos gain `hasPreview` and `printable`. Links are null without a
  preview.
- **Database:** `photo.has_preview` (boolean, default true), added only; the release still
  running during a deploy ignores it.

## Any file type, step 2: metadata choices (Duet task, 17 Dec 2026)

The owner's decisions: "Metadata choices cover all metadata not just location"; the choice is
per album, with an account default that new albums copy. Accepted with the plan: raw files
always keep camera data and maker notes; the server checks location only.

- **Kinds:** location, date and time taken, camera (body, lens, settings, serial numbers),
  creator (artist, copyright, owner, contact), captions (titles, descriptions, keywords,
  comments) and everything else (maker notes, software, edit history, embedded thumbnails).
  Place names (IPTC/XMP city, state, country) count as location.
- **Choices:** "Remove location" (the default, as before), "Remove everything", "Keep
  everything", or the kinds one by one. Account → Uploads sets the default for new albums; each
  album's Metadata panel changes its own. Changing the default leaves existing albums alone.
- **Always kept:** colour profiles and orientation. The picture or video itself is never
  re-saved: only metadata changes, in `src/lib/metadata`, the same code on both sides.
- **What can be removed, by format:**
  - JPEG, PNG, WebP: every kind. Small blocks are cut out (XMP, IPTC, comments, text chunks);
    EXIF is edited entry by entry.
  - TIFF, HEIC, AVIF: every kind, edited in place so no offset in the file moves (an XMP item in
    HEIC/AVIF is overwritten with an empty packet of the same size).
  - Raw files (TIFF-based ones such as CR2, NEF, ARW, DNG, ORF, RW2, PEF, and CR3): location,
    dates, creator and captions, in place, including the JPEG previews inside them.
  - MP4, MOV and other ISO videos: location only, by renaming the location boxes `free`.
  - Anything else (PDF, RAF, MKV, …): nothing. The uploader notes it on the file, which goes up
    as it is.
- **XMP and IPTC blocks** are removed whole when they hold any kind being removed; the other
  kinds in them go too, and are recorded as removed.
- **Recorded** on the photo as `metadata_removed`. With dates removed, the date taken is not
  kept either (the server drops `takenAt`).
- **Server check:** when the album removes location and the file is a format location can be
  removed from, the server reads the file's structure (a few small range reads, even for a
  100 GB video) and refuses it (`location_data`) if location is still there. JPEGs inside raw
  files are not read on the server. Other kinds are the photographer's own choice and not
  checked.
- **API:** albums gain `metadataRemove` (PATCH and views); `keepLocation` stays, kept in step
  (it adds location to the choice or takes it out). `GET`/`PUT /api/v1/me/uploads` read and set
  the account default. Uploads take `metadataRemoved`.
- **Database:** `photographer.metadata_remove`, `album.metadata_remove` and
  `photo.metadata_removed`, nullable JSON, added only. Null on an album means its choice comes
  from `keep_location`, so the release still running during a deploy (which reads and writes
  only `keep_location`) keeps working.
- **Tests** build real files with sharp (JPEG, PNG, WebP, AVIF) and by hand (TIFF, raw, CR3,
  MOV, a 100 GB MP4 read through a fake source), and check results with `exifr` (MIT, test
  only) and libvips, including that the pixels are unchanged.
- **Not tested yet:** real camera raw and HEIC files from cameras and phones, and real videos
  from phones. To do in step 5.

## Any file type, step 3: what clients can do with each file (Duet task, 18 Dec 2026)

The owner: photographers choose which files can be bought or printed, and a file printed
through the platform needs a high-resolution JPEG that counts towards storage. Answers to the
step 3 questions, all the recommended options:

- **Download switch, one per file.** On (the default): downloadable, free or paid as the
  album's downloads say. Off: view only, in free and paid albums alike. View-only files still
  show, can be favourited, and can be printed if prints are allowed.
- **Whole album:** includes only downloadable files, including ones added later. A file
  bought on its own stays the buyer's if the photographer makes it view only afterwards. Making
  a file downloadable again brings it back into whole-album orders already paid.
- **Prints switch, one per file** (default on). Clients can order prints of a file when it is
  on, the file has a preview (clients choose the crop on it), and there is a JPEG to print
  from: a JPEG original prints from itself; anything else needs a **print JPEG**.
- **Print JPEG:** uploaded by the photographer for one photo, sent straight to storage like
  originals, never shown or given to clients. Checked on completion: arrived at the declared
  size, sent as `image/jpeg`, really a JPEG, and the same shape as the photo within 1% (so
  clients' crops, which are fractions of the picture, fit it). Refusals: `wrong_size`,
  `wrong_type`, `not_jpeg`, `wrong_shape`. Up to 500 MB. Replacing or removing one deletes the
  old file. A JPEG original may have one too (a print-tuned edit, say); prints then use it.
- **Resolution:** warn only. Clients see the existing "may look soft" warning below 150 ppi,
  worked out on the photo's own size; the photographer sees the print JPEG's pixel size.
  Nothing is refused for being small.
- **Storage:** print JPEGs count towards stored bytes, the bill and the spending cap like
  originals; one being uploaded counts towards the upload checks. One left unfinished for a
  day is cancelled, and kept ones are backed up like originals.
- **Fulfilment:** print files are cut from the print JPEG when there is one, else the original.
- **Screens:** in the album, select photos and choose "Clients can…": Download or buy, View
  only, Order prints, No prints. Tiles are labelled "View only", "No prints" and "Needs print
  JPEG". With one photo selected: Add, Replace or Remove print JPEG.
- **API:** `POST /api/v1/albums/{id}/photos/selling`; `POST`/`DELETE
/api/v1/albums/{id}/photos/{photoId}/print-jpeg`, then `.../complete` or `.../cancel`. Owner
  photo views gain `downloadable`, `printable`, `canPrint`, `needsPrintJpeg` and `printJpeg`;
  client photo views gain `downloadable`. Downloads of a view-only file answer 403
  `not_downloadable`.
- **Database:** `photo.downloadable` and `photo.printable` (default true), nullable
  `print_key`, `print_bytes`, `print_width`, `print_height`, `print_backed_up_at`, and a
  `print_upload` table, added only. The release still running during a deploy ignores them:
  everything stays downloadable and printable as before.
- **Not covered:** a file without a preview cannot be printed, even with a print JPEG, because
  clients have nothing to choose a crop on. Step 4 (HEIC previews in more browsers) makes more
  files printable.

## Any file type, step 4: HEIC previews in Chrome, Edge and Firefox (Duet task, 18 Dec 2026)

The owner chose device decoders only: nothing that decodes HEVC is shipped, so there is no
patent licence question.

- **Order tried:** the browser's own decoding first (Safari opens HEIC itself), then the
  computer's HEVC decoder through WebCodecs (`VideoDecoder`), then the file tile as before.
- **How:** `src/lib/heic/heif.ts` reads the file's structure (the main picture, its grid of
  tiles, each tile's bytes, the HEVC settings and the turn: `irot` and `imir`, applied in the
  order listed). `src/lib/upload/heic.ts` checks the settings with `isConfigSupported`,
  decodes each tile as a still frame, draws it into place and cuts off the tiles' overhang.
  The usual preview and thumbnail are made from that. Only the preview is new; the original
  is uploaded unchanged.
- **Limits:** up to 200 megapixels and 4096 tiles, 30 seconds. Past those, or if anything
  fails, the file is a tile.
- **Without a decoder** the uploader notes "No preview: this browser cannot read HEIC photos on
  this computer", and says Safari, or a computer that can play HEVC video, would make one.
- **Tested:** real HEIC files from macOS (`sips`), as iPhones make them (512-pixel tiles, the
  Main Still Picture profile): structure and turns in unit tests; previews in Google Chrome on
  a Mac (colours of each quarter, a quarter turn); the fallback in Playwright's Chromium, which
  has no HEVC decoder. A 48-megapixel HEIC made its preview in under a second.
- **Not tested yet:** Edge and Firefox (Playwright cannot drive the installed Firefox),
  Windows and Android, and photos straight from iPhones and Android phones (step 5). `clap`
  (a crop some cameras store) is ignored; iPhones do not use it.

## Any file type, step 5: phone checks and an independent review (18 Dec 2026)

**Phone checks** (`e2e/file-types-phone.e2e.ts`, 360 px wide: no sideways scrolling,
accessibility, tap targets, screenshots in `test-results/file-types-phone/`): Account →
Uploads, the album's Metadata panel, the uploader's notes, the grid with a selection and
labels, and the client's viewer. Two problems found in the viewer, both older than this work:

- **The viewer had none of the gallery's design.** It is a dialog outside the gallery's
  element and, unlike the basket, print and download dialogs, was never given the design's
  variables, so it was see-through with unstyled buttons (since Phase 1). It now gets them.
- **On phones its buttons fell below the screen.** The photo was sized as if the controls
  took one row; on a phone they take two or three, so "Add to basket", "Order a print" and
  "Close" needed scrolling. The photo now takes the height the controls leave.

**Independent review** of steps 1 to 4 (a separate reviewer, given the code and not my
conclusions). Fixed:

- **A print JPEG could be saved unchecked.** If a second upload started while the first was
  being checked, finishing saved the second. Finishing now names the upload it checked and
  refuses another (`print_jpeg_replaced`); every print JPEG change, and deleting photos, takes
  the photographer's lock, so they happen one at a time.
- **Print files fell back to any original.** With its print JPEG removed after an order, a
  video or raw file would have been read whole into memory. Only a JPEG original is used now;
  otherwise the order sheet says the file needs a print JPEG.
- **Abandoned print uploads in deleted albums** blocked the clean-up job. They are left for the
  album's purge, as other uploads are.
- **The HEIC reader trusted malformed item locations** and could allocate without limit; it
  now checks every location against the box and the file. Decoders are closed after a time-out
  or an error, and a file may have at most 16 sets of HEVC settings.
- **The album page offered print JPEGs only for files that are not JPEGs**; it now offers them
  for any printable photo, as decided in step 3.

Accepted, not changed:

- During a deploy, the old release (still running) does not know the new columns: a
  location choice it saves is overwritten by the new release's metadata choice, a photo it
  deletes leaves its print JPEG (none exist before this release), and a usage sample it takes
  leaves print JPEGs out for that day. All only while both run, for minutes.
- Upload links do not fix the file's size, so after an upload is checked the photographer
  could replace the file with a larger one within the link's hour and pay for the declared
  size. This was already true of originals; the size is checked again when backed up.

iPhone and iPad (checked in Safari on the iOS Simulator):

- **iOS turns Photo Library picks into JPEGs** before the page gets them. Uploads worked and
  previews came out turned correctly, but the files were JPEGs, not the HEIC originals. A web
  page cannot stop this: WebKit decides from settings only the app embedding it can set.
- **Owner decision: tell them.** On iPhone and iPad the uploader says Photo Library picks become
  JPEGs and that Choose files, then Choose Files (the Files app) uploads originals. WebKit's
  source says the Files picker hands over files unchanged; not yet confirmed on a device.
- iPads say they are Macs, so a "Mac" with a touch screen counts as an iPad. This is advice only.

## Interface fixes from owner feedback (18 Dec 2026)

- **Orders waiting is a badge on the Orders button**, on every page, instead of a number on
  the dashboard. No badge when nothing is waiting; over 99 shows "99+".
- **This month's estimate and storage are in the Account menu**, not on the dashboard. They
  take several queries, so the layout streams them in after the page rather than holding up
  every page; the menu shows "…" for that moment.
- **The whole album card opens the album.** The Manage link's area is stretched over the card,
  so there is still one link per album for screen readers and keyboards.
- **Icons.** The Delightbox icon (devotion-assets, light tile) is the favicon on every page,
  with a 32px PNG, an Apple touch icon and a web manifest (192, 512 and maskable).
- **Photographers can add their own browser icon** (owner decision): Branding → Browser icon.
  Their galleries, locked pages included, show it instead of the Delightbox icon. Any SVG, PNG,
  JPEG or WebP up to 500 KB is drawn on the server into a 256px square PNG, centred on
  transparency, and only that PNG is kept and served (public, like logos; an SVG never is).
  API: `PUT`/`DELETE /api/v1/me/icon`; the branding view has `icon`.

## Turning selling off (owner feedback, 18 Dec 2026)

Owner decisions: one switch for the whole account, on Account → Selling; turning it off
**pauses** what albums sell rather than changing them.

- **On by default.** Off, the account is a plain gallery site: no Orders button, no Price list,
  and Account → Selling shows only the switch. The album page and the design editor show no
  selling choices, except a short "paused" note on an album that was already selling.
- **What clients see.** The gallery lookup reports a paid album as view-only and print orders
  as off, so every client path (gallery, viewer, basket, quotes, orders, downloads) treats it
  as a plain gallery. Free downloads stay free. The album keeps its own settings and prices, so
  turning selling back on restores everything as it was.
- **Buyers keep what they paid for**: order links do not depend on the gallery's settings.
- **It waits for open orders.** Turning off is refused (409 `orders_open`) while an order is
  awaiting payment, paid or in progress, or a client opened Stripe's payment page in the last
  two hours (the page lasts one). Placing an order locks the photographer's row and checks the switch inside
  the same transaction that turning off locks, so an order cannot slip in between.
- API: `sellingEnabled` on `GET`/`PATCH /api/v1/me/selling`, and the `selling_off` block.
- Billing for storage (what the photographer pays Delightbox) is not affected.

## Album categories (owner feedback, 18 Dec 2026)

Owner decisions: an album can be in **several** categories (tags), and the Albums page filters by
them with a row of buttons.

- Categories are the photographer's own labels for finding albums; clients never see them.
  Up to 50 per account, names up to 60 characters and unique ignoring case.
- **Albums page:** buttons for All and each category (with its album count), and "Edit
  categories", a dialog to add, rename and delete. The chosen filter is in the address
  (`?category=`), so Back and reloads keep it. Albums in Recently deleted are not counted.
- **Album page:** a Categories panel to tick the album's categories (saved as you tick) and add
  a new one with the album already in it.
- Deleting a category keeps its albums. Deleting an album removes its links with it.
- API: `GET/POST /api/v1/categories`, `PATCH/DELETE /api/v1/categories/{id}`,
  `GET/PUT /api/v1/albums/{id}/categories`, and `categoryIds` on each album in
  `GET /api/v1/albums`. The link table carries the photographer ID in both foreign keys, so an
  album can only be linked to the same photographer's category.
- Not built yet (ask first): grouping albums by category on a public studio page.

## Public portfolio (owner, 18 Dec 2026)

Owner decisions: a page of the photographer's chosen albums at `/{studio}`.

- Any album except invite-only can be listed; a PIN or password album asks for it when opened.
- The portfolio has its own small design.
- Categories can show as filter buttons (off by default).
- Search engines are kept out unless the photographer switches them in.

Built in three steps:

1. Data and API.
2. The public page.
3. The Portfolio screen.

**Step 1 (data and API)**

- `photographer.portfolio_enabled` (off by default) and `photographer.portfolio`: validated
  JSON settings (`src/lib/portfolio/schema.ts`). Null means the default.
- `album.portfolio_position`: null when the album isn't listed.
- **Settings are data only.** Colours are hex, fonts come from the library or the
  photographer's uploads, and numbers have ranges. The intro is plain text, up to 1,000
  characters. Contact details are checked values that Delightbox turns into links:
  - email;
  - phone;
  - website (https only, so it can't run script);
  - Instagram name;
  - Facebook page name.
- **Restyling.** "Start from" a starting point or a preset replaces only the look (colours,
  fonts, title size, columns, gap, corners, alignment), keeping the intro, contact details and
  switches. Columns are capped at 4.
- **Which albums can be listed**
  - Drafts can be listed; they show once published.
  - Invite-only and taken-down albums are refused (409 `not_listable`).
  - Making an album invite-only takes it off the portfolio, in the same update as the change
    of access.
  - Deleted albums keep their place, after the live ones, so a restore puts them back.
- API:
  - `GET/PATCH /api/v1/me/portfolio`: `enabled`, then either `settings` (replaces them all)
    or `startFrom`;
  - `PUT /api/v1/me/portfolio/albums`: the exact list, in order;
  - `GET/PUT /api/v1/albums/{id}/portfolio`: `listed`, added at the end.

**Step 2 (the public page at `/{studio}`)**

- **What shows.** An album shows only if all of these hold:
  - it is listed;
  - it is published, not deleted and not expired;
  - it is not taken down, and the account is not suspended;
  - it is not invite-only.

  The page lookup (`findPortfolio`) checks each of these itself, separately from the
  listing rules.

- **Locked albums.** PIN and password albums show their cover and title, marked "Private".
  Opening one asks for its PIN or password as usual.
- **Covers** are expiring links, made only for albums that pass those checks. A watermarked
  album shows its watermarked cover, or the "waiting" image until that copy is made.
- **Off, missing or suspended:** the same 404 "Not Found" page as an address that never
  existed. The signed-in photographer sees their own portfolio with a note that only they can
  see it.
- **Old addresses.** After a studio address change, the old one doesn't redirect to the
  portfolio; gallery links still redirect, by their key.
- **Caching and search engines.** Never cached (`private, no-store`), because cover links
  expire. Marked `noindex` (header and meta tag) unless it is on and the photographer allows
  search engines.
- **Page head.** The title is the business name and the description is the intro's first
  paragraph. The browser icon is the photographer's own, if they uploaded one. There's no
  `og:image`, because cover links expire.
- **Layout.** The logo (or business name) is the heading, followed by the intro paragraphs and
  the contact links.
  - Category filters show when switched on. Like the Albums page, they use `?category=`.
  - Cards wrap and line up like the header, using the chosen columns. Tablets show at most 2
    columns, phones 1.
  - Covers are 800 px thumbnails, or the larger preview when there's 1 column.

**Step 3 (the Portfolio screen)**

- **Account → Portfolio** (`/account/portfolio`), also in the Account menu. It has:
  - the on/off switch and a "View portfolio" link;
  - the albums on the portfolio, reordered by dragging or with the ↑ and ↓ buttons (keyboard
    and touch), with Remove;
  - the other albums, with Add. Invite-only and taken-down albums say why they can't be added.
  - Notes on listed albums that aren't showing: "Shows once published", "Expired", "Private".
- **Look.** "Start from" Editorial, Studio, Cinematic or any of the photographer's presets.
  Then the gallery editor's own colour and font pickers (with font upload), sliders, cover
  shape and alignment.
- **About you and options.** The intro, the contact details, and the categories and
  search-engine switches.
- **Saving.** Album changes save at once. Look, details and options save together with "Save
  changes", and invalid fields are explained beside each one.
- **Live preview.** The preview is drawn by the same component as the public page
  (`PortfolioView`). It shows the listed albums visitors would see, and its columns follow the
  preview's own width.
- **Album page:** a Portfolio panel with "Show on my portfolio". It says when the album will
  show only once published, and when the portfolio is off. Invite-only albums show why they
  can't be added.
- Everything goes through the step 1 API. "Start from" happens in the browser, so unsaved
  changes are kept until "Save changes".

## Importing albums from other platforms (owner, 18 Dec 2026)

The research is in `docs/research/IMPORTS.md`. The owner chose to import from the zips and
folders a photographer downloads from their old platform. There's no direct connection to
another platform, and nothing reads their client gallery pages: Pixieset's and Cloudspot's
terms forbid automated access.

- **Where.** Albums → Import albums (`/albums/import`). Everything happens in the browser.
  Zips are read there, and files go up through the normal upload, so the file-type rules,
  the 100 GB limit, the metadata choice, previews, the cost estimate and the spending cap all
  apply as usual.
- **Zips** are read without a library (`src/lib/import/zip.ts`):
  - Only the zip's index is read up front.
  - Uncompressed files are sent as slices of the zip.
  - Compressed files are unpacked one at a time, when their turn to upload comes, by the
    browser's own `DecompressionStream('deflate-raw')`. Checked in Chrome, Node and Safari's
    engine (iOS Simulator).
  - It handles ZIP64 and non-English names, including older Windows zips.
  - Password-protected and damaged zips are refused with a reason. A file that unpacks to
    more than the zip says it holds is stopped.
- **Zip to album** (`src/lib/import/plan.ts`):
  - One zip or top-level folder makes one draft album, named from the zip, tidied, and
    editable before importing.
  - A single folder wrapping everything is skipped. The next level of folders becomes album
    folders, and deeper ones join their top folder.
  - Zips found inside a dropped folder become albums of their own.
  - A gallery split across zips ("(1 of 3)", "Part 2") is joined back into one album.
  - Files are put in number order (IMG_2 before IMG_10).
  - macOS and Windows housekeeping files, empty files, and files packed in a way the browser
    can't open are left out, and the screen says how many.
- **One design and one metadata choice** for the whole import, chosen on the review screen.
- **Carrying on.** Each imported album stores an import key (`album.import_key`): a short
  code made from the zip names, file count and size, without the file names themselves.
  `POST /api/v1/imports` finds the album with that key, or makes it, inside a lock on the
  photographer, so two tabs make one album.
  - Folders are matched by name, ignoring case.
  - An existing album keeps any title, design or metadata changes made since.
  - Uploads then skip files already in the album (same name and size), and resume unfinished
    ones.
  - An album in Recently deleted isn't carried on; a new one is made.
- **Not brought across:** favourites, orders, client passwords, PINs and gallery designs. No
  platform exports them.
- **Known limit.** Two files with the same name and size in different folders of one album:
  the second is skipped as "already there", because uploads are matched by name and size
  within an album.

## Status endpoint on @devotion/monitor (Duet task, 18 Dec 2026)

- `/api/v1/health` is served by `@devotion/monitor` v1.0.0, so the admin monitor at
  devotion.software can show Delightbox's version, commit and checks. The path is unchanged,
  because Coolify's health check and the Cloudflare Tunnel check use it.
- **Installed as GitHub's tarball of the tag**
  (`https://github.com/devotion-software/monitor/archive/refs/tags/v1.0.0.tar.gz`), not as
  `github:devotion-software/monitor#v1.0.0`. The `github:` form is recorded in the lockfile as
  `git+ssh://`, which `npm ci` in the build image (no git, no SSH key) can't fetch. The tarball
  is fetched over HTTPS and checked against its hash in the lockfile. To upgrade, change the
  tag in the address.
- One check, `database`, critical: 503 when it fails, as before. With the token, the monitor
  shows the database's own error.
- **Public answer changed** from `{"status":"ok","database":"ok"}` to `{"ok":true,"status":"ok"}`.
  Coolify only looks at the HTTP code, so nothing else depends on the body.
- `MONITOR_TOKEN` must be at least 32 characters if set. Unset, the details are never shown.
  `SOURCE_COMMIT` comes from Coolify's "Include Source Commit in Build".
- Results are reused for 5 seconds, so repeated calls can't flood the database.

## Error reporting with Sentry (owner, 18 Dec 2026)

- **Matches Wrappy's setup**, as asked ("check how wrappy and availabliss use sentry and match
  that"): `@sentry/sveltekit` (pinned, 11.28.0), started in `src/instrumentation.server.ts` and
  `src/hooks.client.ts`, `sentryHandle` before the app's own `handle`, `handleErrorWithSentry`
  for unknown errors only, `reportError` for background and caught failures, browser events
  through the app's own tunnel, release from `SOURCE_COMMIT`, source maps uploaded only when
  the build has `SENTRY_AUTH_TOKEN`. Off unless `SENTRY_DSN` is set, and never in tests.
- **From Availabliss:** Sentry's own `dataCollection` switches are all off (on top of Wrappy's
  scrubbing), the token is a Docker build secret rather than a build argument (an argument
  stays readable in the image's history), and trace headers go only to our own server.
- **Scrubbing for Delightbox:** besides Wrappy's IDs, tokens and query strings, gallery
  addresses become `:gallery` (the slug often names the client and the key is the secret), bare
  gallery keys after `/galleries/` and `/report/` become `:key`, and invite codes and email
  addresses are replaced in messages.
- **No session replay** (Availabliss records some): galleries are clients' private photos.
- Background reporting covers the 8 caught-failure logs, failed scheduled tasks and the email
  worker's own errors (`onError` on the scheduler and worker). A single email that fails is
  recorded in the outbox, not sent to Sentry.

## API keys, export, policy pages, home page, CI (owner, 22 Dec 2026)

The owner asked for the six open items from a project review. Choices made while building:

### API keys for a photographer's own website

- Account → API keys, and `/api/v1/me/api-keys`. Up to 10. A key (`dbx_` and 32 random
  characters) is shown once; its SHA-256 and last four characters are stored.
- **Read only, from a fixed list** (`src/lib/server/api-keys.ts`): albums, one album, its folders,
  photos and categories, an original, categories and the portfolio. A new endpoint is out of
  reach until added there. Keys can't reach clients, favourites, orders, bills, access settings
  or other keys.
- A key sees **every album, drafts and private ones included**, because it acts for the
  photographer. The page says so, and says to use it from a server only. No CORS is offered.
- Albums we have taken down answer 404, and a suspended account's keys stop working.
- 1,200 requests in 10 minutes for each key; 30 wrong keys in 10 minutes for each IP.
- New endpoint `GET /api/v1/albums/{id}/photos/{photoId}/original`: the photographer's original,
  as a redirect to a 15-minute link.

### Account export

- Account → Export, and `GET /api/v1/me/export?include=everything|data|prints`: one zip of every
  original in its album and folder, with the account's records as JSON and CSV, the logo and
  uploaded fonts. Print JPEGs are separate. `GET /api/v1/albums/{id}/export` is one album.
- The same account always gives the same bytes, so a dropped download can resume, once the
  checksum task has seen every file (print JPEGs have no checksum, so that zip can't).
- **Left out:** anything stored hashed, albums in Recently deleted, and the photos of albums we
  took down (their records are included). Suspended accounts can still export.
- 60 downloads an hour for each account.

### Policy pages

- Drafts at `/terms`, `/privacy` and `/acceptable-use`, written from what the code does. They say
  "Draft, not in force", are marked noindex and are linked from nowhere until every detail in
  `src/lib/legal.ts` is filled in (`docs/DEPLOY.md` 7).
- **For the solicitor:** the liability limit, the processor terms, transfers outside the UK, and
  the notice periods (30 days for prices and terms, 90 days for closing), which are suggestions.
- **For the accountant:** VAT, and how long invoices must be kept.
- **To check:** where R2 keeps the photos. The storage address in use has no `.eu.` in it, so the
  bucket doesn't look like an EU-only one. That can't be changed after a bucket is made, so
  decide before the beta whether it matters.

### Home page

- The page is drawn from the same design settings as a gallery. Choosing Editorial, Studio or
  Cinematic restyles all of it. The sample album is drawn art, not photos of real people.
- The price slider uses the real billing sums (`src/lib/billing.ts`).

### Remaking previews, and CI

- `scripts/remake-previews.js` restores missing files and previews (`docs/DEPLOY.md` 5.1). The
  AWS command there before copied only files named `original.jpg`, so it would have missed every
  other format.
- `.github/workflows/tests.yml` runs every check and test. It doesn't hold back a deploy.
- Browser tests take `E2E_PORT`, for when another project's tests are using port 4173, and
  `E2E_BUILT=1` to use the build already made.
