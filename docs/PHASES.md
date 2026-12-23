# Build phases

About 16 weeks at 10 hours a week; beta after week 12. These are estimates. Finish each phase's checks before the next.

## 1. Galleries (weeks 1-8)

- [x] Project skeleton, Drizzle schema, tenancy data layer and isolation tests
- [x] Coolify deploy and R2 buckets (live at delightbox.app)
- [ ] Database backups: check they are running, and do the restore test (`docs/DEPLOY.md` 5)
- [x] Sign-up, emailed codes with resend, passkeys
- [x] Albums, folders, resumable upload, location-data removal
- [x] Drag to arrange photos and folders (mouse, touch, keyboard)
- [x] Access modes: share link, PIN, password, invite only
- [x] Emailing gallery links, branding
- [x] Gallery design controls, block ordering, presets, the three starting points

**Done when:** two real shoots look clearly different using only settings, and both work on a phone.

Built and checked in tests (step 15, `docs/DECISIONS.md` "Phase 1 checks"). Still to do: two
real shoots, and real phones.

## 2. Delivery (weeks 9-10)

- [x] Downloads, streamed zips, download control
- [x] Favourites and file-list export
- [x] Custom watermarks, album expiry

**Done when:** a 500-photo album downloads cleanly.

Checked in tests with 500 photos (step 18, `e2e/zips.e2e.ts`), and every Phase 2 screen on a
phone (step 20, `docs/DECISIONS.md` "Phase 2 checks"). Still to check after the deploy: a
large album on R2, on a real phone and on a slow connection.

## 3. Billing (weeks 11-12)

- [x] Storage metering, 1 GB free, £1 minimum, monthly Stripe billing
- [x] Usage view, cost preview, spending cap
- [x] Admin screen, account deletion

**Done when:** 3-5 photographers join a beta.

Built in steps 21-25 and checked in tests against a fake Stripe, with every Phase 3 screen on a
phone (step 25, `docs/DECISIONS.md` "Phase 3 checks"). Still to do by the owner: a Stripe
test-mode run with real keys (docs/DEPLOY.md, Stripe billing), and inviting the
beta photographers.

## 4. Digital sales (weeks 13-14)

- [x] Stripe Connect, online payment on/off, paid downloads, refunds

**Done when:** a real £1 sale is made and refunded.

Built in steps 26-30 and checked in tests against a fake Stripe, with every Phase 4 screen on
a phone and an independent review of the payment code (step 30, `docs/DECISIONS.md` "Phase 4
checks"). Still to do by the owner: the Stripe test-mode run-through and the real £1 sale and
refund (`docs/DEPLOY.md` 3.5.4).

## 5. Print orders (weeks 15-16)

- [x] Price list, cropping, order dashboard, statuses, emails

**Done when:** test orders reach Sent with online payment both on and off, with each email received.

Built in steps 31-35 and checked in tests against a fake Stripe: both "done when" orders taken
to Sent with every email (database tests), every Phase 5 screen on a phone, and an independent
review of the print code (step 35, `docs/DECISIONS.md` "Phase 5 checks"). Still to do by the
owner: the run-through with Stripe test mode and real inboxes (`docs/DEPLOY.md` 3.5.5),
including that Stripe sends the address on the webhook, and print files from large originals
on the server.

## Before the beta

- [ ] A person who codes reviews logins, access rules and payments
- [ ] Database restore tested
