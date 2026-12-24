# חשמל חנקין — Electro Hankin

The production storefront **and** self-hosted admin CMS for **חשמל חנקין (Electro Hankin)**,
a Hebrew / RTL home-appliance and lighting retailer in Holon, Israel.

- **Live site:** https://electro-hankin.vercel.app
- **Catalog:** ~565 appliance products across 89 categories, plus a ~7,000-item lighting
  (תאורה) catalog — all editable through the admin panel.
- **Hosting:** static export plus serverless admin. A free tier alone does not authorize
  commercial use or guarantee zero cost.

It is a fast **static export** with **no database**: all content lives as **JSON files in
this repo**, and the admin panel writes content by **committing back to the repo via the
GitHub API**, which triggers a rebuild. Free, versioned, and trivially backed up.

---

## How it works (the core trick)

```
                         ┌─────────────────────────────────────────┐
                         │              This Git repo               │
                         │  src/data/*.json   (the "database")      │
                         │  public/images/**  (product/banner files)│
                         └───────▲───────────────────────┬──────────┘
        commit content          │                        │ push triggers builds
        via GitHub API          │                        │
                         ┌───────┴────────┐      ┌────────▼─────────┐   ┌──────────────┐
   admin user  ───────▶  │ Admin CMS +    │      │  Public site CI  │   │ Public site  │
   (Google login)        │ write API      │      │  (static build)  │──▶│ Vercel (CDN) │
                         │ (Azure Funcs)  │      └──────────────────┘   └──────────────┘
                         └────────────────┘
```

Two existing deployment targets (see usage restrictions below):

1. **Public site** — static export served by **Vercel** (free). Pure HTML/JS/images, no
   server. This is what customers hit: https://electro-hankin.vercel.app
2. **Admin + write API** — the same export **plus** tiny Azure Functions, hosted on
   **Azure Static Web Apps Free tier** (`jolly-bush-07bb10a03.7.azurestaticapps.net`). The
   `/admin/` panel lives here; the API verifies the admin and commits JSON/images to GitHub.

> The admin lives at `/admin/` on the Azure host and is `noindex`. If you open the admin on
> the public Vercel URL, a guard bounces you to the Azure (OAuth-authorized, API-backed) host.

---

## Tech stack

- **Next.js (App Router) static export** (`output: "export"`), React, TypeScript, Tailwind.
- **Data as JSON** in `src/data/` imported at build time → fully static pages.
- **Azure Functions (Node, ESM `.mjs`)** under `/api` for admin writes.
- **Google Identity Services** for admin login; the server verifies the ID token + an email
  allowlist.
- **PWA**: web manifest + hand-written service worker, installable (A2HS).

---

## Running locally

```bash
npm install          # first time only

npm run dev:full     # ⭐ storefront + admin together → http://localhost:8787/
                     #    admin panel at http://localhost:8787/admin/

npm run dev          # storefront only             → http://localhost:3000
npm run build        # static export               → ./out
npm run preview      # serve the built ./out + admin → http://localhost:8787/
```

**Recommended: `npm run dev:full`** — one command that starts the Next dev server (`:3000`,
hot reload) **and** the zero-dependency admin harness (`:8787`) together. Open
`http://localhost:8787/` and the whole site works, **admin included**.

Why not plain `npm run dev`? It runs only Next, which does **not** serve `/api/*` (those are
Azure Functions in production), so the admin panel 404s on its own. Use `dev:full` for any
admin work.

| Command           | What it does                                              |
|-------------------|----------------------------------------------------------|
| `npm run dev:full`| ⭐ Storefront **+ admin** together (`http://localhost:8787/`) |
| `npm run dev`     | Storefront dev server only (`http://localhost:3000`)     |
| `npm run dev:api` | Admin harness alone — needs `npm run dev` already running (`:8787/admin/`) |
| `npm run build`   | Static export to `./out` (runs the prebuild search index)|
| `npm run preview` | Serve the built `./out` + admin harness (`:8787`)        |
| `npm run start`   | Serve the production build                               |
| `npm run lint`    | ESLint                                                   |

`tools/admin-local.mjs` (used by `dev:full` / `dev:api` / `preview`) serves the `/api/*`
write API against your **local filesystem** and proxies the Next site, so the full admin
works **offline**. With `ADMIN_DEV=1` Google login is bypassed locally and edits write to
the real repo JSON/images and hot-reload instantly — no cloud setup needed to test.

---

## Editing content (admin panel)

Open `http://localhost:8787/admin/` locally, or the live admin on the Azure host. Tabs:

- **עמוד הבית (Homepage)** — hero banner image, promo tiles, seasonal carousels. Saves use
  **merge-on-save** so editing one region never clobbers another.
- **סטטיסטיקה (Store activity)** — read-only aggregates for the last 7, 30 or 90 complete
  Israel days. Disabled until the operator completes the checks below.
- **מוצרים (Products)** — create / edit / delete appliance products and the full lighting
  (תאורה) catalog: name, model, price, **sale price (מבצע)**, categories, image, stock,
  rich-text (WYSIWYG) description. Rows are clickable to edit.
- **קטגוריות (Categories)** — create / rename / delete; keeps `categories`, `nav` and
  `descendants` in sync.
- **מותג ופרטים (Brand & details)** — store name, logo (image + alt), **theme color picker**
  (drives the brand color, PWA `theme_color`, `<meta theme-color>` site-wide), **favicon
  uploader**, contact details, opening hours.
- **עמודים (Legal pages)** — edit מדיניות פרטיות / תקנון האתר / ביטולים והחזרות / הצהרת נגישות.
- **ייבוא/ייצוא (Import/Export)** — export the whole catalog (sorted by category) to **Excel**,
  edit prices/details in a spreadsheet, and import back. Empty state exports a template with
  dummy rows + Hebrew instructions.

Images are **resized/recompressed in the browser** (Canvas → JPEG/PNG) before upload, so the
function stays dependency-free and `out/` stays under the host's 250 MB cap.

### Optional store activity (off by default)

The current Vercel Hobby storefront plan excludes commercial use. The current admin
hosting subscription uses a personal developer credit restricted to development and
testing. **Neither is an approved production host for this feature.**
Do not activate without permission, an eligible commercial hosting arrangement,
a privacy/retention review and a verified **zero
additional cost** deployment, including commercial use, traffic limits and no paid
overages. Open-source software does not imply free commercial hosting. If no suitable
instance exists, leave both switches off. No vendor script or new database is required.

1. The business owner must manually register under the provider's terms and retain
   control of a dedicated [GoatCounter API](https://www.goatcounter.com/help/api)
   site on the approved instance. Disable individual pageview storage and
   **disable session collection in the site's settings** as well as
   using `no_sessions` in the payload; otherwise repeated events may be deduplicated.
   Set the reporting user's timezone to **UTC**. Verify repeated identical events and
   hourly totals with synthetic data on an isolated instance before enabling traffic.
2. On an approved production Functions host only, set `ANALYTICS_STORE_ORIGIN` to
   the exact public `site.deployUrl`, `GOATCOUNTER_ORIGIN` to the provider origin,
   separate `GOATCOUNTER_COUNT_TOKEN` (count only) and `GOATCOUNTER_STATS_TOKEN`
   (stats only), then `ANALYTICS_ENABLED=1`. The report requires the existing
   `X-Admin-Token`, Google client and admin allowlist. Local admin always shows disabled.
   Optional `SEARCH_CONSOLE_EMAIL` and `SEARCH_CONSOLE_KEY` are server-only service
   account settings for authorized read access to the storefront URL-prefix property.
   [Search Console](https://developers.google.com/webmaster-tools/v1/searchanalytics/query)
   uses Pacific dates and can lag. Only selected high-impression terms are shown.
   The admin also links directly to Google's page performance report for the
   canonical URL-prefix property, even with automatic import or counting off.
   Opening it requires a Google account with access; the link grants no permissions.
3. Only on the public production build set `NEXT_PUBLIC_STORE_ANALYTICS=1` and set
   `NEXT_PUBLIC_ANALYTICS_API_ORIGIN` to the **approved admin API** origin, not the
   provider. All origins must be canonical HTTPS DNS origins without path, slash,
   port or credentials. There is no implicit fallback. The storefront uses a
   credential-free plain text POST; admin reads always stay same-origin. The service
   worker bypasses both `/api/` and cross-origin calls. Verify the storefront's
   `connect-src` allows the approved origin. To stop, turn off the server flag and
   rebuild without the public flag. No historical backfill.

`POST /api/analytics-count` accepts a fixed action or a page code (including validated
appliance product/category IDs) with at most one entry-source or cart-return code.
No URLs, customer identifiers, cart contents or search strings are forwarded. Estimates
can miss blocked, offline or rate-limited calls; origin checks do not prove human traffic.
The per-instance batching limit is not a spending cap. Staff should enter through the
admin links or open the storefront with `#staff`; the exclusion lasts within that
document, not across independent direct visits. Reloading does not create a new entry.
Only committed in-app transitions from a nonempty cart without a send click count as
returns. A send counts once toward business WhatsApp clicks and is not a sale.
Lighting detail views count in aggregate without sending query IDs. Rankings use the
current active main catalog only. `GET /api/analytics?days=7` reads up to eight pages
of 100 paths and withholds incomplete totals.

Offline regressions: install root and `api` dependencies. Run `node --test tests/analytics.test.mjs`.
For browser proof install `playwright-core` locally with `npm install --no-save playwright-core`,
then exercise both build configurations in Google Chrome offline with intercepted
requests and synthetic responses. Never publish the test export:

```bash
NEXT_PUBLIC_STORE_ANALYTICS=1 NEXT_PUBLIC_ANALYTICS_API_ORIGIN=https://analytics.example.invalid npx next build
node --test tests/analytics-browser.mjs
NEXT_PUBLIC_STORE_ANALYTICS=0 NEXT_PUBLIC_ANALYTICS_API_ORIGIN='' npx next build
ANALYTICS_TEST_DISABLED=1 node --test --test-name-pattern='storefront export without' tests/analytics-browser.mjs
```

For the optional provider integration test, use Node 22.13+ with `node:sqlite`
and an absolute path to a trusted, SQLite-enabled GoatCounter executable. The
tested upstream source is `zgo.at/goatcounter/v2@v2.7.1-0.20260927232337-c031008a8d28`
(Go module checksum `h1:1N3yUcYpa6EDMftnC00DoZD3e2M1NHU58hhfKzd66cU=`).
Verify the module and dependencies, then build `./cmd/goatcounter` with CGO enabled.

```bash
GOATCOUNTER_TEST_BIN=/absolute/path/to/goatcounter node --test tests/analytics-goatcounter.mjs
```

The test creates a temporary SQLite site and synthetic credentials, starts only on
IPv4 loopback and removes the fixture afterwards. It substitutes the Google identity
verification and network destination, not the provider responses. It checks repeated
events, Israel date cutoffs, contact totals, disabled sessions and zero individual
hit rows. This revision can reject the first request while updating a token's last-use
time. The adapter retries only its specific pre-ingestion JSON 404 once within the
original timeout; it never replays an uncertain write. Verify the exact deployment
version separately before activation.

**Publish latency:** an admin save commits JSON/images to `main`, which triggers CI and a
rebuild/redeploy on both hosts — content goes live in **~2–3 minutes**.

---

## Configuring authentication

Admin login is **Google Sign-In** restricted to an **email allowlist**.

1. **Google OAuth client** — project `electro-hankin`, app in *Testing* mode. The Client ID
   lives in `public/admin-auth.json` (`googleClientId`). Authorized JS origins must include
   the Azure admin host + `http://localhost:8787` + `http://localhost:3000`. Only the
   approved test-user Gmails (the `ADMIN_EMAILS` allowlist) can sign in.
2. **GitHub token (admin saves)** — a fine-grained PAT with **Contents: Read & write** on
   this repo only, set as the Azure app setting **`GITHUB_TOKEN`** (never committed). The
   API commits content changes back to the repo with it.

> The Google ID token is sent in a custom **`X-Admin-Token`** header (Azure SWA overwrites
> `Authorization` on managed-function calls). The server verifies it against Google +
> `ADMIN_EMAILS`.

---

## Deployment

Two targets build from `main` automatically on every push:

### Public site — Vercel (free)
Static export. `.vercelignore` excludes `/api`, `staticwebapp.config.json`, `/.github`,
`/out`. Canonical/OG/sitemap/robots all point at `https://electro-hankin.vercel.app`.
Vercel CLI deploys must use **`--archive=tgz`** (the repo has >5,000 files → per-file upload
rate limit otherwise).

### Admin + API — Azure Static Web Apps (free)
`.github/workflows/azure-static-web-apps.yml` builds the export **and** the `/api` Functions
and deploys to SWA Free. Headers/CSP are enforced in `staticwebapp.config.json`.

### Environment variables / secrets (Azure app settings — never commit real values)

| Name                               | Purpose                                            |
|------------------------------------|----------------------------------------------------|
| `GITHUB_TOKEN`                     | Fine-grained PAT, Contents R/W on this repo — admin commits |
| `GITHUB_REPO`                      | `yanivGoltshian/myStore`                           |
| `GITHUB_BRANCH`                    | `main`                                             |
| `GOOGLE_CLIENT_ID`                 | OAuth client ID (admin login)                      |
| `ADMIN_EMAILS`                     | Comma-separated admin allowlist                    |
| `BREVO_API_KEY`                    | **Newsletter only** — Brevo secret key (server-side send) |
| `BREVO_LIST_ID`                    | **Newsletter only** — Brevo contact-list id (optional; the admin JSON wins) |
| `AZURE_STATIC_WEB_APPS_API_TOKEN`  | Repo secret — SWA deploy token (GitHub Actions)    |
| `ADMIN_DEV=1`                      | **Local only** — bypass Google login in the harness|

Public, non-secret runtime config lives in `public/admin-auth.json` (`googleClientId`) and
`src/data/site.json` (store name, URLs, hours, social).

---

## Newsletter signup (Brevo) — ships OFF

An optional email-newsletter signup lives in the footer. It is **disabled by default** —
nothing newsletter-related renders until the owner turns it on. Sending, the contact list,
and legal unsubscribe are handled by **[Brevo](https://www.brevo.com/)** (free tier: 300
emails/day, unlimited contacts), so it stays $0/mo. The master switch is
`src/data/newsletter-settings.json` (`enabled`, read at build time); the public Vercel copy
has no Functions, so the form POSTs cross-origin to the Azure SWA `newsletter-subscribe`
Function, which holds the secret key and re-checks the switch at runtime.

### Activate it in one command

```bash
npm run newsletter:setup          # interactive: prompts for the Brevo key
# or, fully non-interactive:
BREVO_API_KEY=xkeysib-… npm run newsletter:setup -- --enable --yes
```

The script (`tools/newsletter-setup.mjs`) automates every owner step:

1. validates your **Brevo API key** ([get one here](https://app.brevo.com/settings/keys/api));
2. **creates a Brevo contact list** (or reuses `--list-id <n>`) and captures its id;
3. sets the **Azure SWA app settings** `BREVO_API_KEY` (secret) + `BREVO_LIST_ID`
   (auto-discovers the SWA via `az`; needs `az login` first);
4. with `--enable`, flips the master switch ON, commits `newsletter-settings.json`, and
   pushes — Azure + Vercel rebuild in ~1–2 min and the form appears site-wide.

It is idempotent and **never prints or commits the API key**. Useful flags:
`--config-only` (set secrets but stay OFF), `--dry-run`, `--list-id <n>`,
`--swa-name/--swa-rg` (skip auto-discovery), `--help`. You can also flip the toggle by hand
in the admin → **ניוזלטר** tab once the SWA secrets are set.

---

## Project structure

```
src/
  app/           Next.js App Router pages (home, category, product, lighting, cart,
                 legal, contact, admin SPA, manifest route)
  components/    storefront + admin/ UI components
  data/          *.json — the "database" (products, categories, nav, homepage, site, pages)
  lib/           data loaders, cart context
public/
  images/        product, lighting, brand assets
  lighting/      cat-*.json — the ~7k lighting catalog (runtime-loaded)
api/             Azure Functions (ESM): lib/{auth,http,backend,github,store}.mjs + functions/*
tools/           admin-local.mjs (offline admin harness), dev-full.mjs,
                 newsletter-setup.mjs (Brevo + SWA activation), image scripts
scripts/         gen-search-index.mjs (prebuild)
```

---

## Related

- **Template:** a genericized, publishable version of this exact architecture lives in
  **`EcomStoreTemplate`** — clone that to spin up a brand-new store.
- **Skill:** both were built with the **`low-cost-static-storefront`** GitHub Copilot CLI
  skill, a reusable playbook that encodes this architecture (JSON-as-database, the
  GitHub-backed write API, browser-side image optimization, the auth/CSP gotchas, and the
  $0 deploy model) so a new store can be scaffolded in minutes.

> This is a **private** repo holding live store content. Never commit secrets (`.env`,
> `api/local.settings.json`, tokens) — they belong in Azure app settings / GitHub secrets.
