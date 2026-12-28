# Life on a Shelf

A private journal that behaves like a bookshelf. Each **volume** is a book on
the shelf: a week, a month or a year, whichever you choose. A **page** is one
day's entry: words, and optionally video. Spines get thicker the more was
written, so the shelf shows the shape of your attention from across the room.
The **Atlas** reads the whole journal back as a picture.

Built as a [Turborepo](https://turborepo.com) monorepo with Bun workspaces:

- [`apps/web`](apps/web): the [TanStack Start](https://tanstack.com/start) app,
  deployed as a Cloudflare Worker, with [Clerk](https://clerk.com) for sign-in,
  MongoDB for pages and Cloudflare R2 for video. See its
  [README](apps/web/README.md) for the architecture.
- [`packages/mongo`](packages/mongo): `@repo/mongo`, the data layer. The
  journal collections, the shelf aggregation, and the period-key helpers the
  UI and server share. See its [README](packages/mongo/README.md).

## What it looks like

![The shelf by day](docs/media/01-shelf-day.jpg)

![The shelf at night](docs/media/02-shelf-night.jpg)

Every volume is bound the same way and stamped in foil; the cloth, the
thickness and the height are what differ. Hover pulls a book toward you.

![A book pulled out of the row](docs/media/07-hover-pull-out.png)

![The cover editor with its live preview](docs/media/08-cover-editor-closeup.png)

![The atlas, cut by day](docs/media/09-atlas-grid-closeup.png)

More in [`docs/media`](docs/media), including a
[36-second walkthrough](docs/media/10-walkthrough.webm).

## Bring a journal over, take it with you

The shelf imports from the places people already keep a diary, and exports
to a form any app can read, so nothing is locked in.

- **Day One**: in Day One choose Export, then JSON, and drop the `.zip` on
  `/import` as it comes. Entries become pages on the day they were written
  (in the time zone they were written in), tags come along, photos and
  videos are attached to their pages, and Day One's Markdown escaping is
  taken off the prose. Two entries on one day become one page, one below the
  other.
- **A folder of Markdown**: Obsidian or Logseq daily notes, or any folder of
  pages named by date (`2024-03-01.md`). Front matter supplies `title`,
  `tags`, `mood` and `date`; `![[image.png]]` embeds and `![caption](path)`
  links are attached from the same folder and taken out of the text.
- **An export from this shelf**: `/settings` has "Download the zip": every
  page as Markdown with front matter under `pages/<year>/`, every photo and
  clip under `media/<date>/`, plus `volumes.json` (names and cloth colours)
  and `settings.json`. Dropped back on `/import`, it rebuilds the shelf
  exactly, named volumes and all.

Imports never overwrite: a day that already has a page keeps it and takes
the imported text on below a rule, and importing the same export twice
changes nothing. The zip is read in the browser and sent in batches, so a
few thousand entries with their photos take seconds, and a stopped import
can be dropped again to carry on where it left off.

## Develop

```bash
bun install
bun run dev
```

That starts the web app on <http://localhost:3000> and a local MongoDB (a real
`mongod`, downloaded on first run, data kept in `.mongo-data`). No Docker.
Local dev also gets a simulated R2 bucket, so video works without an account.

You need Clerk keys in `apps/web/.env.local` (copy `.env.example`). `MONGODB_URI`
can stay at its local default, or point at an Atlas cluster to work against
real data. Sign in with the "Dev login (local only)" link on `/login` once
`DEV_LOGIN_EMAIL` / `DEV_LOGIN_PASSWORD` are set and `bun run create-dev-user`
has been run in `apps/web`.

To see the shelf full, write three years of plausible pages for the dev user:

```bash
cd apps/web
bun run seed            # adds pages for days that have none
bun run seed --clear    # tears out every page first
```

Other commands, all from the root:

- `bun run check`: Ultracite lint plus typecheck across the workspace
- `bun run test`: period keys, the shelf aggregation, media-key authorization,
  the import dialects and the zip round trip (`bun test` inside a workspace
  runs just that package)
- `bun run build`: production build of the Worker
- `bun run deploy`: build and deploy (see below)

## Deploy

Local development needs none of this.

### 1. Cloudflare

```bash
cd apps/web
bunx wrangler login
```

If you belong to more than one account, set `CLOUDFLARE_ACCOUNT_ID` in
`apps/web/.env.local`.

### 2. MongoDB Atlas

The local database only exists on your machine. Create an
[Atlas](https://www.mongodb.com/atlas) cluster (the free tier is enough), a
database user with read/write on your database, and under **Network Access**
allow `0.0.0.0/0`: Workers have no fixed egress IPs. Copy the `mongodb+srv://`
connection string with the database name in its path, then create the indexes
once:

```bash
cd packages/mongo
MONGODB_URI='mongodb+srv://user:pass@cluster.mongodb.net/life-on-a-shelf' bun run ensure-indexes
```

### 3. Secrets on the Worker

`.env.local` never leaves your machine. Set each of these before the first
deploy; each command prompts for the value:

```bash
cd apps/web
wrangler secret put MONGODB_URI
wrangler secret put CLERK_SECRET_KEY
wrangler secret put CLERK_PUBLISHABLE_KEY
wrangler secret put VITE_CLERK_PUBLISHABLE_KEY
```

Never set `DEV_LOGIN_EMAIL` / `DEV_LOGIN_PASSWORD` on a deployed Worker. Their
absence is what disables the dev-login route.

### 4. Ship it

```bash
bun run deploy
```

Open `/api/health` on the printed URL. It pings the database and says which
optional pieces are wired, never their values:

```json
{"status":"ok","db":"ok","media":true,"billing":false,"analytics":false,"devLogin":false,"userId":null}
```

`status` is `degraded` (HTTP 503) when MongoDB does not answer; `devLogin`
must be `false` on anything deployed. This deploys the **text-only**
journal, which works on any Cloudflare account.

### 5. Media (optional): R2 for video and photos

Pages can carry video and photos; the bytes go in an R2 bucket, never in
MongoDB. R2's free tier (10 GB storage, 1M Class A / 10M Class B operations a
month, free egress) covers a personal journal comfortably, but Cloudflare
requires a payment method on the account before R2 can be enabled. Enable it
in the dashboard, then:

```bash
cd apps/web
bunx wrangler r2 bucket create life-on-a-shelf-media
bun run deploy:media
```

`deploy:media` deploys the `media` environment from `wrangler.jsonc`, which is
the same Worker plus the `MEDIA` binding. Without the binding the editor says
in one line that video needs R2 and stays text-only; nothing errors. The media
routes never make the bucket public: every object key starts with the owner's
user id and `/api/media/*` refuses any key outside the signed-in user's prefix.

### 6. Billing (optional): Stripe for Bound

The free plan (Shelf) holds 250 MB of photos and video and keeps the default
bindings; Bound holds 25 GB and unlocks naming and recolouring volumes. Plans
live on the reader's settings document and are read by the media route and the
cover editor's server function. Without Stripe the Worker runs the free plan
only and the settings page says billing is not connected.

To connect it, create two recurring prices in Stripe (monthly and yearly), a
webhook endpoint for `https://<your-worker>/api/billing/webhook` subscribed to
`checkout.session.completed`, `customer.subscription.updated` and
`customer.subscription.deleted`, then:

```bash
cd apps/web
wrangler secret put STRIPE_SECRET_KEY
wrangler secret put STRIPE_WEBHOOK_SECRET
wrangler secret put STRIPE_PRICE_MONTHLY
wrangler secret put STRIPE_PRICE_YEARLY
```

Checkout starts from `/settings`; cancelling and card changes go through
Stripe's Customer Portal from the same page, and the webhook drops the plan
back to free (and the media allowance with it) when a subscription ends.
Locally, with `DEV_LOGIN_EMAIL` set, `GET /api/dev-plan?plan=bound` (or
`free`) switches the signed-in dev user between plans so both can be tried.

### 7. Analytics (optional): PostHog

Twelve product events and nothing else: `signed_up`, `import_started`,
`import_finished`, `page_written`, `shelf_reshelved`, `cover_edited`,
`media_uploaded`, `quota_hit`, `share_image_created`, `export_started`,
`plan_upgraded`, `plan_cancelled`. Properties are counts, kinds, sizes and
plans; no text from a page is ever in one. Without a key nothing is sent.

```bash
cd apps/web
wrangler secret put POSTHOG_KEY          # the events the Worker sends
# and for the browser, at build time:
VITE_POSTHOG_KEY=phc_... bun run deploy
```

`POSTHOG_HOST` / `VITE_POSTHOG_HOST` default to `https://us.i.posthog.com`;
set them to the EU host if the project lives there.

## License

[MIT](LICENSE)
