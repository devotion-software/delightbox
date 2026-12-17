# Specification

## Users

- **Photographer (pays us):** uploads albums, designs them, controls access, sets prices, sees favourites and orders.
- **Client (no account):** opens a gallery, browses, favourites, downloads and buys.
- **Platform admin:** accounts, failed payments, content removal.

Home market is the UK, prices in GBP. Expected under 5,000 photos in year one.

## Version 1 scope

- Photographer sign-up and usage-based billing
- Sign-in by emailed code (with resend) or passkey
- Drag-and-drop, resumable upload; albums; cover photo
- Folders inside an album, shown to clients as sections. Arrange and reorder photos and folders by dragging, with touch and keyboard support
- Album access (below) and emailing gallery links
- Full gallery design control (below), presets, branding (logo, colour, business name)
- Single and whole-album full-resolution downloads; per-album download control (free, paid or off)
- Client favourites, exported as a file list
- Custom watermarks: logo or text, position and opacity, on or off per album
- Digital file sales
- Print orders and tracking, fulfilled by the photographer
- Usage and bill view, spending cap, cost preview at upload
- Album expiry, with a warning first
- Location data removed from shared photos, on by default (this includes originals a client downloads)
- Admin screen; account deletion

### Later (do not build now, but do not design them out)

Native iOS and Android upload apps; custom domains; Lightroom export plugin; video; print lab integration; gallery activity stats; selection limits for proofing; QR codes; client pays to keep an album alive; archive storage; referral credit; slideshow and add to home screen; face search and AI tagging; coupons and email campaigns; contracts, invoices, booking; client mobile apps; other languages; free positioning in the designer; animations; custom extra pages and forms.

## Album access

One option per album, changeable at any time. All checks happen on the server.

| Mode                      | Who gets in                                                                                                          |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Share link                | Anyone with the link                                                                                                 |
| PIN                       | Link plus a short number                                                                                             |
| Password                  | Link plus a password the photographer sets                                                                           |
| Invite only, named emails | Listed addresses only; each confirms with an emailed code, no account                                                |
| Invite only, invite link  | Anyone holding a private link. The album's normal address does not open it. The link can be switched off or replaced |

## Gallery design

Editorial, Studio and Cinematic are **starting points**, not fixed themes. After picking one, every setting can change. Designs are saved per album and as reusable presets, and edits show in a live preview.

```ts
type GalleryDesign = {
	version: 1;
	colors: { background: string; text: string; accent: string };
	fonts: { heading: string; body: string }; // library font or an uploaded one
	titleSize: number; // px, 20-80
	columns: number; // 1-5
	gap: number; // px, 0-32
	radius: number; // px, 0-24
	photoHeight: number; // px, 100-320 (row height in masonry rows)
	coverHeight: number; // px, 160-480
	align: 'left' | 'center' | 'right';
	menu: 'top' | 'side';
	grid: 'even' | 'masonry';
	masonryDirection: 'columns' | 'rows';
	titlePosition: 'below-cover' | 'on-cover';
	blocks: {
		type: 'cover' | 'title' | 'welcome' | 'menu' | 'buttons' | 'photos';
		visible: boolean;
	}[]; // ordered
	welcomeMessage: string;
};
```

- **Blocks** are dragged into order and can be hidden. With a side menu, title, menu and buttons sit in the side column.
- **Masonry columns:** equal widths, natural heights. Place each photo in the shortest column so order reads roughly left to right. Plain CSS columns fill top to bottom, which is wrong for date order.
- **Masonry rows:** equal heights, natural widths, justified rows. No cropping in either direction.
- **Contrast:** warn when text on background is below 4.5:1, or accent on background below 3:1. Button text is white or near-black, whichever contrasts more.
- Also editable: button labels, email wording, payment instructions, cover photo and focal point.

## Editor flow

A split screen: one question at a time on the left, live preview on the right. The progress bar jumps to any step. See `design/screenshots/admin-editor.png`.

1. Organise photos into folders
2. Starting point
3. Colours
4. Fonts
5. Layout
6. Page blocks
7. Access
8. Client actions: favourites, downloads, print orders, then Publish

The mockup does **not** cover watermark, expiry, pricing, wording, cover photo choice or email invitations being sent. These need screens in the same style.

## Dashboard

Album cards with cover, photo count, size and status; summary of this month's charge, storage used and orders waiting; orders as columns (Awaiting payment, Paid, In progress, Sent); light and dark themes. Billing, price list, branding and admin screens are not designed: follow the same style.

## Payments and print orders

- Each photographer connects their own Stripe account and is the seller. Use Stripe Connect with "Stripe handles pricing" (no platform fees). We take **no commission**.
- Photographers set products, sizes, prices and postage.
- Online payment is on by default; each photographer can turn it off, and then needs no Stripe account.
- **On:** client picks photos, sizes and crops, enters an address, pays on Stripe. Order is Paid.
- **Off:** client places the order and sees the photographer's payment instructions. Order is Awaiting payment until the photographer marks it Paid.
- Then **Paid -> In progress -> Sent**, with an optional tracking number. The client is emailed at each change and has a private order link.
- The photographer gets the chosen files and crops and prints however they like.
- Digital downloads unlock when Stripe confirms payment, or when the photographer marks the order Paid.

## Platform billing

- First 1 GB free.
- Above that, 5p per extra GB per month.
- £1 monthly minimum for anyone over 1 GB.
- Based on the average size of **original** files over the month. Backup is included in the price.
- Show the added cost before an upload, current usage and charge, and a spending cap.

| Average stored | Monthly bill    |
| -------------- | --------------- |
| 1 GB           | £0.00           |
| 10 GB          | £1.00 (minimum) |
| 21 GB          | £1.00           |
| 100 GB         | £4.95           |
| 500 GB         | £24.95          |

## Architecture

- The uploader's browser makes preview and thumbnail sizes, then uploads all three straight to a private R2 bucket with presigned, resumable uploads.
- Changing a watermark remakes watermarked copies in a server background job.
- The app streams whole-album zips itself. Mind server memory and bandwidth.
- A nightly job copies new originals to a second R2 bucket. Previews are not backed up.
- Coolify runs scheduled MariaDB backups to a separate bucket. Test a restore before the beta.
- Email through Resend. The free tier is 3,000 a month and 100 a day, shared by sign-in codes, invites and order updates, so queue sends and handle the limit.

Suggested entities: Photographer (plus Better Auth tables), Album, Folder, Photo, DesignPreset, Watermark, Invite, ClientSession, Favourite, Product, Order, OrderItem, DownloadEntitlement, UsageSnapshot, Invoice.

## Privacy and legal

Albums show people, including children. Needed: UK GDPR terms with photographers, deletion on request, a breach plan, acceptable-use terms and a way to report content. Terms make photographers responsible for print quality, delivery and reprints. VAT and refund terms need an accountant's or solicitor's answer.

## Confirmed defaults (owner, 2026-12-14)

- 1 GB = 1,000,000,000 bytes. Sample usage daily, average over the calendar month, charge fractions of a GB, round the bill to the nearest penny.
- Reaching the spending cap blocks new uploads; galleries stay online.
- Expiry: warn 14 days before, then hide the album, delete 30 days later.
- One level of folders. A photo is in at most one folder; photos without a folder are allowed.
- Favourites follow the invited email where known, otherwise a browser cookie.
- Clients get no theme switcher. The one in the gallery mockups is a design demo.

See `docs/DECISIONS.md` for everything else decided so far.

## Open decisions

- Product name: decided, **Delightbox** (docs/DECISIONS.md).
- Print orders at launch, or after the first paying users? Decided: at launch (owner planned Phase 5 after Phase 4, 2026-12-17).
