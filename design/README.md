# Design references

| Screen | Picture | Source |
| --- | --- | --- |
| Photographer dashboard | `screenshots/admin-dashboard.png` | `admin-dashboard.dc.html` |
| Album editor | `screenshots/admin-editor.png` | `admin-editor.dc.html` |
| Gallery start: Editorial | `screenshots/gallery-editorial.png` | `gallery-editorial.dc.html` |
| Gallery start: Studio | `screenshots/gallery-studio.png` | `gallery-studio.dc.html` |
| Gallery start: Cinematic | `screenshots/gallery-cinematic.png` | `gallery-cinematic.dc.html` |

Look at the pictures, then read the source for exact colours, spacing, type and behaviour.

The `.dc.html` files are mockups from a design tool and will not run on their own. The markup is between `<x-dc>` tags (`{{name}}` is a value, `sc-for` a loop, `sc-if` a condition). The logic is the `Component` class, and `renderVals()` supplies the values. Rebuild them as Svelte components; do not copy the runtime.

- Names, photos, prices and orders are made-up sample data. Photos are drawn placeholders.
- Web fonts may show as fallbacks in the pictures. The source names the intended fonts.
- The editor picture shows step 1 only. Read the source for steps 2-8.
- The mockup's drag code is mouse-only. Use a drag library with touch and keyboard support.
- Where a mockup and `docs/SPEC.md` disagree, the spec wins.

## Starting point values

| Setting | Editorial | Studio | Cinematic |
| --- | --- | --- | --- |
| Background / text / accent | #ffffff / #161616 / #161616 | #ffffff / #161616 / #161616 | #121212 / #f2f2f0 / #f2f2f0 |
| Heading / body font | Cormorant Garamond / Inter | Space Grotesk / Inter | Manrope / Manrope |
| Title size | 52 | 30 | 48 |
| Columns / gap / radius | 3 / 16 / 0 | 3 / 8 / 8 | 4 / 4 / 0 |
| Alignment / menu | centre / top | left / side | left / top |
| Cover / title | off / below | off / below | on / on cover |
| Grid | masonry columns | even | masonry rows |

The Grid row follows the gallery pictures; the editor mockup does not set it. The pictures also show other colour variants and a large cover on Editorial, so where they differ from this table, confirm with the owner.
