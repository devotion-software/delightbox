# Photo gallery platform (name not yet chosen)

A usage-billed SaaS where photographers deliver albums to clients, sell digital downloads and take print orders.

## Read first

- `docs/SPEC.md`: what to build
- `docs/PHASES.md`: order of work and acceptance checks
- `design/README.md`: how to read the mockups and screenshots
- `docs/DECISIONS.md`: owner decisions; these override the mockups

## Stack (decided, do not swap without asking)

SvelteKit (`adapter-node`), MariaDB, Drizzle ORM (`mysql2` driver), Better Auth (email one-time codes and passkeys, no account passwords), Resend, Cloudflare R2, Stripe (billing) and Stripe Connect (photographer sales), hosted on Coolify.

Check each library's current documentation before using it. Do not rely on remembered APIs.

## Rules that must hold

1. **Tenancy.** MariaDB has no row-level security. All data access goes through one layer that requires the photographer's ID. Test that one account cannot read or change another's data.
2. **R2 is private.** Photos are served only through expiring links, issued after a server-side access check.
3. **Watermarks.** On watermarked albums, a client can load only watermarked copies until entitled to the clean file.
4. **Secrets and access.** PINs, album passwords and invite tokens are stored hashed. Rate-limit every guess and code request.
5. **No custom code from photographers.** No custom HTML, CSS or JavaScript. Gallery design is validated data.
6. **API first.** Sign-in and upload go through a documented API that the web app also uses (native apps come later).
7. **Money** is stored as integer pence. Stripe webhooks are verified and idempotent.

## How to work

- Build one phase at a time. Show the plan for a phase before writing its code.
- The owner can code but wants you to write it. Explain choices briefly.
- Write tests for tenancy, access control, billing arithmetic and order status changes.
- Keep secrets in environment variables. Maintain `.env.example`.
- Migrations must work with the previous release still running (Coolify overlaps old and new
  containers during a deploy). Add columns and tables first; remove old ones in a later release.
- Ask before building on anything not in the spec or `docs/DECISIONS.md`.
