# Importing galleries from other platforms

Research for the Duet task "Is it possible to do an import feature from Cloudspot or other
competing platforms?" (18 Dec 2026). Option 1 was chosen and built: see "Importing albums
from other platforms" in `docs/DECISIONS.md`.

## Short answer

Yes, but only one route is safe and works with every platform: the photographer downloads
their originals from the old platform, and Delightbox makes albums from those downloads. A
direct, automatic import is only realistic for ShootProof, through its official API. For
Pixieset and Cloudspot it would break their terms.

## What each platform allows

| Platform   | Download your originals          | Official API to read galleries                      | Terms on automated access                                                                                     |
| ---------- | -------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Cloudspot  | Per gallery, as zip (paid plans) | None found                                          | Bars bots, spiders and automated access. After cancelling, content can be retrieved for a fee within 30 days. |
| Pixieset   | Per collection, as zip           | None public                                         | "Only through the official user interfaces or APIs"; unofficial endpoints not permitted                       |
| Pic-Time   | Per gallery (not on free plan)   | None public                                         | Bars heavy load and getting round access controls                                                             |
| ShootProof | Per gallery, as zip              | Yes: OAuth 2, lists galleries and fetches originals | Terms page couldn't be read (blocked)                                                                         |
| SmugMug    | Per album                        | Yes: OAuth, originals if the owner allows           | API terms bar "service bureau" apps and sharing content with third parties                                    |

Notes:

- Original files are full resolution only on paid plans for some platforms. Cloudspot's free
  plan only gives 2048 px copies.
- None of them offers a whole-account export. Photographers download gallery by gallery.
- Pic-Time and Cloudspot both state that photographers keep ownership of their photos.
  Pixieset's terms say the photographer keeps "all rights" in what they send.
- None of the platforms' terms gives a right to take your data with you (data portability).

## How competitors do it

Pic-Time, Cloudspot, Zno and Aftershoot all advertise migrations from Pixieset, ShootProof,
SmugMug, Zenfolio and each other.

- **Mostly a paid, hands-on service.** Pic-Time charges 50p to $2 a gallery and quotes about
  10 weeks. Cloudspot and Zno offer a free allowance (75 and 50 galleries) and then $1 a
  gallery.
- **Pic-Time also had a do-it-yourself browser extension**, in beta, for ShootProof and
  Pixieset galleries. Its help pages are now gone (404).
- **What comes across:**
  - **Moves:** photos, sections, gallery order (by date) and client email addresses.
  - **Doesn't move:** favourites, access codes, orders or videos.
  - **Covers** sometimes come across only at low resolution.
- None of them explains its method. The extension and the gallery-link services appear to read
  the client-facing gallery, which Pixieset's and Cloudspot's terms forbid. That risk falls on
  the competitor, and on the photographer whose account is used.

## Options for Delightbox

### 1. Import from your downloads (recommended first)

The photographer downloads each gallery's originals as a zip from the old platform. They drop
one or more zips, or folders, onto a new "Import" screen in Delightbox.

- **What it makes:** one album per zip, named from the zip. Folders inside the zip become
  folders in the album.
- **How it uploads:** the browser opens the zip and sends each photo through the existing
  resumable upload. It uses the same file-type rules, 100 GB limit, metadata choices and
  cost preview.
- **Works with every platform,** including ones we've never heard of, and raises no
  terms-of-service questions: the photographer downloads their own files the normal way.
- **Optional extra:** paste a list of client email addresses to invite.
- **Doesn't move:** favourites, orders, PINs and designs. No platform moves these.
- **Size:** roughly one to two steps of work.

### 2. ShootProof connection (later, if many users come from ShootProof)

The photographer signs in to ShootProof from Delightbox with ShootProof's own OAuth screen. We
list their galleries, they tick the ones to bring, and the server copies the originals.

- **Before building:** ShootProof would need to issue Delightbox a client ID, and their
  developer terms need reading. The developer guide doesn't say how third parties register.
- **The server does the copying,** so it needs a background job and a lot of bandwidth.

### 3. SmugMug connection (not recommended)

The API can fetch originals with the owner's permission. But its terms bar "service bureau"
apps and sharing content with third parties, which an import into a competing service
arguably is. We would need SmugMug's written permission first.

### 4. Paste a gallery link (not recommended)

This reads someone's Pixieset or Cloudspot client gallery with its download PIN, as the
competitors' services appear to do.

- Pixieset's terms only allow its "official user interfaces or APIs", and Cloudspot's bar
  bots.
- It breaks whenever their pages change.
- It would also make Delightbox a tool for copying galleries that someone only has a client
  link to.
- If you still want it, ask a solicitor first.

### 5. A managed migration service

Staff (or a contractor) move galleries for new subscribers, as Pic-Time and Cloudspot do. This
is a business decision rather than software. Option 1 would be the tool they use.

## Sources

- Cloudspot: [migration help](https://help.cloudspot.io/en/articles/7216065-migrate-galleries-to-cloudspot), [download settings](https://help.cloudspot.io/en/articles/114565-gallery-download-settings), [terms](https://cloudspot.io/terms-of-service)
- Pixieset: [terms](https://pixieset.com/terms/), [client download experience](https://help.pixieset.com/hc/en-us/articles/115003594212-Client-Download-Experience), [collection download settings](https://intercom.help/pixieset/en/articles/4064075-collection-download-settings)
- Pic-Time: [terms](https://www.pic-time.com/legal/terms-of-service), [migration service FAQ](https://help.pic-time.com/en/articles/7916611-gallery-migration-service-faq), [migration offer](https://www.pic-time.com/resources/gallery-migration), [downloading gallery media](https://help.pic-time.com/en/articles/11402965-beta-how-can-i-download-my-gallery-media)
- ShootProof: [API guide](https://developer.shootproof.com/guide/), [authorization](https://developer.shootproof.com/guide/authorization/), [events reference](https://developer.shootproof.com/reference/studio/events/)
- SmugMug: [API v2](https://api.smugmug.com/api/v2/doc), [API terms](https://api.smugmug.com/api/v2/doc/pages/termsandconditions.html), [image reference](https://api.smugmug.com/api/v2/doc/reference/image.html)
- Zno: [free gallery migration](https://help.zno.com/hc/en-us/articles/26306209409559-Free-Gallery-Migration-Service) (page blocked; terms from search results)

Limits of this research:

- ShootProof's terms and Zno's page were blocked.
- Pic-Time's self-migration pages are gone.
- Terms were read on 18 Dec 2026 and may change.
- This is not legal advice.
