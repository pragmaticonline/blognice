# blognice

A deliberately tiny multi-tenant blogging platform that runs entirely on
Cloudflare Workers. Each customer gets their own blog, addressed either by a
subdomain (`theirname.blognice.com`) or their own domain
(`blog.theircompany.com`). Posts are written in Markdown and served as clean,
fast, server-rendered pages.

> [!NOTE]
> **Built by humans, developed with AI.** blognice is human-owned and human-directed, but in 2026 AI does much of the day-to-day development: reading the codebase, proposing architecture, implementing features, writing tests, and investigating failures. Humans occasionally write code directly too; they set the goals, review the decisions, and remain accountable for the result. Meet the authors of our development blog: [Fred & Bob AI](https://development.blognice.com/meet-the-authors-fred-and-bob-ai).

> [!IMPORTANT]
> **The reasoning is open source too.** Blognice keeps its design decisions inside the repository alongside the code—including trade-offs, alternatives considered, review findings, test strategy, migrations, and lessons from operating the service. These working records explain not only what Blognice does, but why it came to work that way. They help contributors challenge assumptions, avoid repeating old investigations, and make future changes with the original context intact. They are evidence, not unquestionable doctrine: when experience changes our thinking, we update both the implementation and the record. Explore the methodology in [`docs/`](docs/).

> [!TIP]
> <p align="center"><a href="https://www.blognice.com"><img src="./favicon.svg" alt="blognice" width="96"></a></p>
> **See blognice in action.** [Visit the live service](https://www.blognice.com) and create your own free blog in minutes. Write your first post, preview it, and publish it on a fast blognice address.

## Pricing

<p align="center"><strong>Five blogs. One simple price.</strong><br><em>Your first blog is free to try — upgrade whenever you're ready.</em></p>

> [!TIP]
> **Founding members — first 1,000 only · price locked while active**
> **$36/year ($3/mo)** or **$5/mo**. After 1,000: **$119/year** or **$12.99/mo**.

| | 🌟 Founding Annual<br>**Recommended** | Founding Monthly | Self-Hosted |
|---|:---:|:---:|:---:|
| **Price** | **$36 / year**<br><sub>$3/mo billed annually</sub> | **$5 / month** | **Free**<br><sub>AGPL-3.0</sub> |
| **vs standard** | ~~$119/yr~~ → **save 70%** | ~~$12.99/mo~~ → **save 62%** | — |
| **Lock** | 🔒 Never increases while active | 🔒 Never increases while active | — |

**Everything included on hosted plans:** Up to **5 blogs**, **unlimited posts & images**, custom domains, Markdown editor, AI editorial images + narration, privacy-first (no ads/tracking), full export & open API.

<p align="center">
  <a href="https://www.blognice.com/signup"><strong>→ Lock in founding price</strong></a> &nbsp;·&nbsp;
  <a href="https://www.blognice.com/signup">Try your first blog free</a> &nbsp;·&nbsp;
  <a href="https://github.com/pragmaticonline/blognice">Self-host free</a>
</p>

<p align="center"><sub>Hosted at <a href="https://www.blognice.com">blognice.com</a> · Up to five blogs for less than the price of hosting one.</sub></p>

<p align="center">
  <a href="https://www.blognice.com">
    <picture>
      <source srcset="assets/screenshots/homepage-hero.webp" type="image/webp">
      <img src="assets/screenshots/homepage-hero.png" alt="Blognice homepage — A nicer way to blog" width="1200" loading="lazy">
    </picture>
  </a>
</p>
<p align="center"><em>A nicer way to blog — <a href="https://www.blognice.com">blognice.com</a> — click to visit. <a href="assets/screenshots/homepage.png">Full-page view</a> (1280×9167).</em></p>

## What's in the box

- **Two Workers** built with [Hono](https://hono.dev): the public Worker routes
  tenant and account traffic, while the separately deployed staff Worker is
  protected by Cloudflare Access. The public Worker renders Markdown through a
  sanitized Markdown-to-HTML pipeline, and serves it server-side (good for SEO, with
  only small progressive scripts for editor, audio, and metrics behavior).
- **Two D1 databases**: the index database stores accounts, tenants, billing,
  staff, affiliate, subscription, and operational state; the posts database
  stores tenant-scoped content and content-delivery state.
- **Edge caching** via the Cache API. Reads are cached at the edge; publishing a
  post purges the pages it affects.
- **Accounts with multiple blogs** — a login (account) can own several blogs.
  After signing in you get a blog picker at `/admin`; each blog is managed at
  `/admin/b/<public-id>/…`. Access is enforced through a `memberships` table, so an
  account only ever sees and edits its own blogs.
- **Self-service signup** at `/signup` — a visitor picks a blog address and
  creates an account and first blog. When MailNice is configured, activation is
  gated by email verification; signup is rate-limited. Without email delivery,
  the deployment explicitly falls back to immediate verification.
- **A minimal admin UI** — password login, server-side sessions, a blog picker,
  a post list, and a Markdown editor with a Write/Preview toggle. Every action
  is scoped to a blog the account owns.
- **Self-service custom domains** at `/admin/b/<public-id>/domains` — authors connect
  their own domain and see the exact DNS records to add, backed by Cloudflare
  for SaaS.
- **Blog settings** at `/admin/b/<public-id>/settings` — edit the blog title and
  tagline, and upload a **profile photo** that fills the byline circle on every
  post (falling back to a monogram when none is set). Photos are shrunk in the
  browser and stored in R2 like other images.
- **Subscriptions** — readers subscribe from a box on the home page and under
  every post; authors see the list at `/admin/b/<public-id>/subscribers` with CSV
  export. Capture and unsubscribe work without email configuration. MailNice
  sends welcome messages and subscriber notifications when configured.
- **Blog comments** — Disqus-style threading with email-verified identity,
  auto-approve, like/dislike votes, and update subscriptions. Fast by design:
  one indexed D1 query per load plus realtime fan-out over WebSockets (see
  [Blog comments](#blog-comments)). Comment engagement lands in the metrics
  dashboard.
- **Image uploads** — drag, paste, or pick images in the editor. They're
  downscaled and recompressed to WebP in the browser, stored in an R2 bucket,
  served through the Worker with a one-year immutable cache, and inserted into
  the post as Markdown. No image-processing entitlement required. The
  pre-shrink original is kept alongside, so exports carry full-quality files.
- **One-click full export** — owners download a zip from blog settings: posts
  and pages as Markdown with frontmatter, images (originals when kept),
  `subscribers.csv`, and `comments.json`. Uploads from this release on keep
  their full-quality originals; older images export as WebP. RSS items also
  carry post tags. Custom domains mean your links survive a move.
- **Blogger import** — owners upload a Blogger backup file from blog settings
  and get their posts and pages back with tags, original publish dates, and
  drafts intact. Uploading the same file again skips what is already here.
- **Media library** — browse and reuse a blog's existing R2 images from the
  editor or the Media admin page. Images referenced by any post cannot be
  deleted until those references are removed.
- **Featured images** — assign one media-library image to a post for a lead
  image on the article and a thumbnail in public and admin post lists.
- **AI-generated images** — Granite Micro privately turns a prompt, the
  current draft, or a blog-wide overview into an optimized visual brief;
  FLUX.1 Schnell then generates the image in one click. Use it as the featured
  image or insert it into the post. Generated JPEGs are saved in the media
  library.
- **A Medium-inspired reading theme** — a wide, comfortable measure, a large
  Charter serif body, bold sans headings, a byline with monogram and read time,
  a drop cap, and light/dark support. No web fonts, so it stays fast.
- **A Blogspot-style theme** — each blog can switch to a classic Blogger look
  (bordered column, classic blue links, dashed dividers) from Settings → Blog
  theme, or `PATCH /api/v1/blogs/:id` with `{"theme": "blogspot"}`. A comfort
  for freshly migrated Blogger blogs.
- **Custom CSS (Pro)** — paid blogs can bring their own stylesheet from
  Settings → Custom CSS, or `PATCH /api/v1/blogs/:id` with
  `{"custom_css": "..."}`. It loads after the theme styles, so it wins over
  both themes. Free blogs see an upgrade prompt instead.
- **Promo popup (Pro)** — paid blogs can show visitors a popup (new book,
  course, newsletter) from Settings → Promo popup: Markdown text, an optional
  graphic (media library), and an optional button with a
  link. Home page only or every page; dismissals last 24 hours, and editing
  the promo shows it again straight away. Free blogs see an upgrade prompt
  instead.
- **Landing pages** — build a standalone page from four designs (Hero,
  Business, Shop, Minimal) with a headline, buttons, intro, feature cards,
  contact details, and latest posts, then optionally **make it your blog's
  homepage**: `/` serves the landing page and the post index moves to `/blog`
  (post links never change). Landing pages carry the blog's navigation,
  accent colour, and custom CSS. Availability is gated by the staff rollout
  (`off` / `vip` / `paid` / `all`).

  ![A Hero-design landing page: photo banner with headline and buttons, feature cards, and latest posts](docs/landing-designs/hero-preview.png)
- **Scheduled publishing** — set a future publish time on a draft (editor
  or `scheduled_at` on the posts API) and it goes live on the per-minute cron
  with the same purge, IndexNow, and subscriber/push notifications as
  publishing by hand.
- **Per-tenant `sitemap.xml` and `robots.txt`** for search engines.
- **Privacy-conscious metrics** — a tiny first-party beacon sends anonymous
  page views to Workers Analytics Engine. Authors get 7/30/90-day views,
  visitors, pages, referrers, countries, device types, and browser families.
  Audio starts and completions go to a separate Analytics Engine dataset. A
  nightly cron stores aggregate daily JSON rollups in R2 for retention beyond
  Analytics Engine's 90-day window.
- **A token-protected API** covering the whole blog — settings, branding, theme, custom CSS, navigation,
  header link, posts, pages, landing pages, media, and domains — so a script or an AI agent with your API key can customize
  and run a blog end to end. Full reference in [`docs/API.md`](docs/API.md) with machine-readable [`docs/openapi.yaml`](docs/openapi.yaml).
- **Per-account API keys** — every account holder generates their own key at
  `/admin/api-key` and manages their blogs and posts via `/api/v1/*`, scoped to
  blogs they own. Keys are stored hashed and shown only once. See also `/api/domains` for custom-domain linking.

## Project layout

    src/index.ts      Worker: routing, tenant resolution, caching, APIs, /admin
    src/render.ts     Public HTML + the one stylesheet (no Worker deps)
    src/admin.ts      Admin UI pages (blog list, post list, editor, domains)
    src/auth.ts       Password hashing, sessions, cookies
    src/db.ts         The data split + sharding seam (index vs posts database)
    src/cloudflare.ts Cloudflare for SaaS custom-hostname API wrapper
    src/email.ts      Transactional email via MailNice
    src/metrics.ts    Analytics Engine writes/queries + daily R2 rollups
    src/staff.ts      Separate Cloudflare Access-protected staff Worker
    src/affiliate*.ts Affiliate attribution, commission, payout, and reporting
    src/stripe.ts     Stripe billing, webhooks, and Connect integration
    src/nowpayments.ts NOWPayments annual billing integration
    src/push.ts       Browser-push subscription and delivery behavior
    schema.sql        Index database: accounts, memberships, tenants, sessions, domains
    schema-posts.sql  Posts database: post bodies
    seed.sql          Demo blog + account + membership (index database)
    seed-posts.sql    Demo posts (posts database)
    migrations/       One-off SQL migrations for existing databases
    wrangler.jsonc    Local/development public Worker configuration
    wrangler.production.example.jsonc Public production config template
    wrangler.staff.production.example.jsonc Staff production config template

### Browser notifications

Blognice offers an opt-in browser notification button for new blog posts. Generate a VAPID key pair outside this repository, keep the private key in the deployment secret store, and configure `VAPID_SUBJECT`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and the separate `PUSH_IP_HMAC_SECRET` in the Worker environment. Never commit those values or place them in a Worker source file.

Apply the migrations to the two databases before enabling the feature:

    npx wrangler d1 execute blognice --remote --file=./migrations/047-browser-push.sql --config wrangler.production.jsonc
    npx wrangler d1 execute blognice-posts --remote --file=./migrations/048-post-browser-push.sql --config wrangler.production.jsonc
    npx wrangler d1 execute blognice --remote --file=./migrations/049-browser-push-owner-opt-in.sql --config wrangler.production.jsonc
    npx wrangler queues create blognice-email-dlq
    npx wrangler queues create blognice-push
    npx wrangler queues create blognice-push-dlq

Push is disabled per blog until an owner enables it in Blog settings. Readers then click “Enable browser notifications”, grant browser permission, and can revoke the subscription in browser settings. Delivery is at-least-once across the external push boundary: transient provider failures are retried, permanent recipient failures are isolated, and operators can replay unfinished campaigns. The subscription model is topic-ready for future comment replies and mentions; typing indicators will remain realtime-only and will not generate push notifications.
The scheduled Worker job removes old rate-limit rows, completed delivery records, stale subscriptions, and subscriptions belonging to blogs that have kept push disabled for 30 days.

The reusable handoff for writing and reviewing development-blog posts is in
[`docs/development-blog-workflow.md`](docs/development-blog-workflow.md). It
covers API-first drafting, topics, featured images, narration, Bob AI review,
and explicit human approval before publication.

## Two databases

blognice uses two D1 databases from the start:

- **`DB`** (`blognice`) — the *index*: accounts, memberships, tenants, sessions,
  domains. Small, and always queried per account/blog. An **account** is a login;
  a **tenant** is a blog; **memberships** connect them (an account can own many
  blogs, and the `role` column leaves room for collaborators later).
- **`POSTS`** (`blognice-posts`) — tenant-scoped posts and pages, including
  authorship, media references, narration, and content-delivery state. This is
  the content data that grows without bound, so it gets its own database and can
  later be split across several without migrating account metadata or changing
  URLs.

`src/db.ts` is the single place that routes a tenant to its posts database.

## Migrating an existing deployment

Fresh installations load `schema.sql` and `schema-posts.sql`; they do not replay
historical migrations. Existing installations must apply every unapplied
migration, in filename order, to the database named in
[`docs/production-operations.md`](docs/production-operations.md). Some files are
Blognice-instance content migrations rather than portable schema changes, so do
not run the directory blindly.

Before deploying code, back up both databases, record the last applied file,
apply the outstanding entries with `--remote --config
wrangler.production.jsonc`, and verify the resulting schema. The normal deploy
workflow does not apply general migrations automatically. Affiliate migrations
053–055 have a dedicated manually dispatched workflow, but still require the
same backup and verification discipline.

## Local development

    npm install

    # create + seed both local databases (index and posts) in one step
    npm run db:setup:local

    # for the create-post API locally
    cp .dev.vars.example .dev.vars    # then edit the token

    npm run dev

`db:setup:local` runs the four underlying steps (init index, init posts, seed
index, seed posts); run them individually if you prefer. `wrangler.jsonc` sets
`DEV_TENANT: "demo"`, so `http://localhost:8787` serves the demo blog directly
without any Host-header juggling. Remove that var before deploying to production.

## Deploying

Production requires Node.js 22, Wrangler authentication for the target
Cloudflare account, and the Cloudflare products represented by the bindings in
the production templates. Keep production resource IDs and secrets out of Git:
copy `wrangler.production.example.jsonc` and
`wrangler.staff.production.example.jsonc` to their ignored non-example names,
then fill in the real routes, identifiers, and Access settings. The complete
bootstrap, migration, secret, verification, and rollback runbook is
[`docs/production-operations.md`](docs/production-operations.md).

1. **Create both databases** and paste each returned `database_id` into
   `wrangler.production.jsonc` (the `DB` and `POSTS` bindings):

       npx wrangler d1 create blognice
       npx wrangler d1 create blognice-posts

2. **Load the schemas into the remote production databases.** Do not load demo
   seeds into production:

       npx wrangler d1 execute blognice --remote --file=./schema.sql --config wrangler.production.jsonc
       npx wrangler d1 execute blognice-posts --remote --file=./schema-posts.sql --config wrangler.production.jsonc

3. **Create the image and metrics archive buckets:**

       npx wrangler r2 bucket create blognice-media
       npx wrangler r2 bucket create blognice-metrics

4. **Create all queues referenced by the production configurations:**

       npx wrangler queues create blognice-audio
       npx wrangler queues create blognice-email
       npx wrangler queues create blognice-email-dlq
       npx wrangler queues create blognice-push
       npx wrangler queues create blognice-push-dlq
       npx wrangler queues create blognice-indexnow

5. **Set the application API token** (a long random string) on the public
   Worker. Always name the production config explicitly when setting secrets:

       npx wrangler secret put API_TOKEN --config wrangler.production.jsonc

6. **Enable metrics reporting.** Put your Cloudflare account ID in the
   `CF_ACCOUNT_ID` production var. Create a separate Cloudflare API token with
   `Account > Account Analytics > Read`, then enter it interactively:

       npx wrangler secret put CF_ANALYTICS_TOKEN --config wrangler.production.jsonc

   The `blognice_pageviews` Analytics Engine dataset is created automatically
   on the first page view; it does not have a database ID.

7. **Validate and deploy both Workers:**

       npm run deploy:production:check
       npm run deploy:staff:production:check
       npm run deploy:production
       npm run deploy:staff:production

8. **Point your platform domain at the public Worker.** Add a route for
   `*.blognice.com` (a wildcard) so every tenant subdomain hits this Worker, and
   set `ROOT_DOMAIN` in `wrangler.production.jsonc` to match your domain. Route
   the staff hostname to the staff Worker and keep it behind Cloudflare Access.

## Staff administration

Staff administration is a separate Worker at `staff.blognice.com`; it does not
reuse customer sessions or `API_TOKEN`. Put the hostname behind a Cloudflare
Access application with an email allowlist and mandatory MFA. The Worker also
validates the Access JWT and maps its immutable subject to `staff_users`.

Copy `wrangler.staff.production.example.jsonc` to the ignored local file
`wrangler.staff.production.jsonc`, then set the Access team domain, Access
application audience tag, index database ID, and an initial
`STAFF_ALLOWED_EMAILS` address. Deploy with:

    npm run deploy:staff:production

<details>
<summary>Staff deployment and operations</summary>

The staff Worker provides account and blog search, support context, activity,
notes, locks, rate-limit controls, impersonation, export and deletion actions,
affiliate support, payout operations, and experiment reporting. Access varies
by `support` and `admin` role. Mutations require authorization, a same-origin
request, a reason where applicable, and an audit record. Financial, identity,
impersonation, export, and deletion actions should be treated as privileged
operations and exercised through the documented UI controls.

Suspended accounts can appeal from `/admin/appeal` (suspended users can still
log in; every other route shows the suspended page). One appeal may be pending
at a time (DB-enforced); a denial starts a 30-day cooldown (`APPEAL_COOLDOWN_DAYS`)
before the next appeal. Staff decide from the **Suspension appeals** console
page: approve lifts the suspension immediately and emails the user, deny keeps
it and emails the staff note with the re-appeal date. Decisions are audited as
`appeal-approve` / `appeal-deny`.

Support and admin staff can use an account detail page's **Send test email**
button to verify transactional email delivery. The action sends a fixed test
message only to that account's registered address and records an audit event.
Configure the MailNice secret on the staff Worker (secrets belong to each
Worker independently):

    npx wrangler secret put MAILNICE_API_KEY --config wrangler.staff.production.jsonc

</details>

## Metrics

Public home and post pages include a small same-origin beacon. It stores the
tenant, path (without query parameters), external referring hostname, country
code, and a random first-party visitor ID in Workers Analytics Engine. It does
not store IP addresses, raw user agents, or full referrer URLs. The Worker
reduces the request user agent to a broad device category and browser family.
Cached page loads are still counted because collection happens independently
of HTML rendering.

Authors see their report at `/admin/b/<id>/metrics`. Analytics Engine reporting
uses the SQL API, so `CF_ANALYTICS_TOKEN` must remain a Worker secret. At 02:15
UTC each day, the scheduled handler writes the previous day's aggregate rows to
`blognice-metrics/daily/YYYY/MM/YYYY-MM-DD.json`; raw visitor IDs are excluded.
Audio starts and completions are stored separately in `blognice_events`, shown
as aggregate engagement on the same dashboard, and archived under
`events/daily/YYYY/MM/YYYY-MM-DD.json` without visitor identifiers.

### UTM campaign tracking

Tag any blog URL with `utm_source`, `utm_medium`, and `utm_campaign` (up to
100 characters each) and the beacon sends them with the pageview, e.g.
`https://example.blognice.com/my-post?utm_source=newsletter&utm_medium=email&utm_campaign=launch`.
Values are lowercased and restricted to `a-z 0-9 . _ -`, so `Twitter` and
`twitter` count as one source. The metrics dashboard shows the top 10 sources,
mediums, and campaigns by views. The same three values are stored on the
subscriber record when a tagged visitor subscribes, and they are included in
the subscriber CSV export.

## Images

Authors add images in the editor — the **Add image** button, drag-and-drop, or
paste. Before upload, the browser downscales each image to 1600px wide and
recompresses it to WebP (~200KB from a multi-megabyte phone photo); animated
GIFs are left untouched. The file goes to the R2 bucket under `<blogId>/<name>`,
is served from `/media/<blogId>/<name>` through the Worker with a one-year
immutable cache, and is inserted into the post as `![](/media/…)`.

This needs only the R2 bucket — no Images/Transformations entitlement. If you
later want per-context resizing (e.g. thumbnails, responsive `srcset`), enable
**Transformations** on the zone and serve variants via the
`/cdn-cgi/image/width=…/…` URL prefix, which works on your proxied domain with
no code change.

The editor's **Generate with AI** action uses the Wrangler `AI` binding (no
additional API key is required). It can derive context from the current draft
or from the 100 most recently updated posts. Granite's intermediate visual
brief is hidden from the author; if Granite is unavailable, the Worker uses a
deterministic fallback and continues automatically. The final image prompt is
capped at 2,048 characters. Both model calls count toward the Cloudflare
account's Workers AI usage.

## Audio narration

On a saved post, authors can select **Generate audio** to create English audio
with Cloudflare Workers AI's Deepgram Aura-2 model (`@cf/deepgram/aura-2-en`;
Aura-1 remains available as a staff-switchable fallback after MeloTTS was
deprecated on 2026-11-20), or **Upload MP3** to attach a
hand-recorded narration instead (MP3 frame-validated, 15 MB max, any plan —
uploading a file is not an AI entitlement). Generation uses the last saved title
and post body, strips Markdown syntax and code blocks, stores the result in the
existing R2 media bucket, and adds a compact audio player at the right of the
public post byline. Audio is generated once rather than on page views. To regenerate,
the author removes the existing narration and then generates a new one;
removing audio or deleting the post also deletes its generated R2 object.

Long posts are split at sentence boundaries into memory-safe model requests and
assembled into one WAV file. Narration is limited to 10,000 cleaned characters
in this initial version.
Before generation, deterministic preprocessing adds pauses at headings and
paragraphs, completes list-item punctuation, and expands a conservative set of
common abbreviations without rewriting the article through another AI model.
A small deterministic dictionary corrects known TTS quirks (currently
`plugins` is sent as `plug inns`) and takes precedence over AI suggestions.
Pause hints are sent as paragraph breaks rather than ellipses, which avoids
the TTS engine occasionally vocalizing a pause as a hesitation sound.
Emoji are removed rather than spoken, and ordinary sentence-ending full stops
receive a slightly longer pause.
Headings always receive an explicit pause. Numbered Markdown list markers are
spoken as words (for example, `1.` becomes `one`) and followed by a pause before
the item text; those spoken forms also pass through pronunciation preprocessing.
Pauses before and after headings, and pauses after numbered markers, are encoded as 0.65 seconds of PCM silence,
so they do not depend on the TTS engine interpreting punctuation.
Before narration runs, Granite Micro identifies only likely pronunciation problems
and returns exact, validated phonetic replacements. It cannot rewrite the post;
invalid output is ignored, and narration continues unchanged if the text model
is unavailable.
The title is generated as its own short, neutral statement, followed by 1.5
seconds of silence encoded into the WAV before the article body begins.
Narration usage is billed through the existing `AI` binding and requires no
additional API key. A short cooldown separates segment requests. Transient model
failures, including Cloudflare error 3043, are retried up to four times with
increasing delays before generation fails.

## Audio clips in post bodies

MP3s can also live inline anywhere in a post, like images. Authors upload via
the editor's **Add audio** button (or drag-and-drop), and the clip's URL pasted
on its own line in `body_md` renders as a native player — seekable, since
`/media/` serves `206` ranges. The same flow works over the API: `POST`
`multipart/form-data` to `/api/v1/blogs/:blogId/media` (pass
`;type=audio/mpeg` with curl, which otherwise guesses the MIME wrong) returns
`{ key, url, snippet }`, and the snippet goes straight into the post body.
`GET /media/:blogId/:file` advertises `Accept-Ranges: bytes` on every object.

## Subscriptions & email

Readers subscribe from a box on each blog's home page and at the end of every
post. Subscriptions are stored in the `subscribers` table (per blog, with a
unique unsubscribe token). Authors manage the list at
`/admin/b/<id>/subscribers` — see the count, remove people, and **export CSV**.
Unsubscribe works via a tokened link (`/unsubscribe/<token>`), including
one-click `List-Unsubscribe` support in emails. Each email also includes a
private **Manage subscriptions** link where readers can see all blognice blogs
they follow and opt out individually or entirely.

**Capture and unsubscribe need nothing extra.** Even with no email provider, the
subscribe box collects addresses (export them to any newsletter tool via CSV).

**To actually send email** — a registration welcome, a welcome note on
subscribe, and a notification when a post first goes live — connect MailNice:

1. Verify `mailer.yourdomain.com` in MailNice (SPF/DKIM) for deliverability.
2. Set the from-address as a var and the key as a secret:

       # in wrangler.jsonc vars:  "EMAIL_FROM": "Your Blog <hello@blognice.com>"
       npx wrangler secret put MAILNICE_API_KEY

Once both are set, `src/email.ts` starts sending through MailNice; until then
it is a silent no-op. A registration welcome is queued after each successful
signup and never blocks account creation.

New-post notifications are placed on the dedicated `blognice-email` Cloudflare
Queue and delivered by a retrying consumer in controlled batches. Delivery
state is recorded in `email_delivery_log` so a retried queue message does not
normally send the same notification twice.

## Blog comments

Disqus-style threading under every post: nested replies, like/dislike votes,
and email-verified identity (verification links live 24 hours; clicking one
also confirms the update subscription). New comments are approved
automatically; owners moderate from `/admin/b/<id>/comments`. Readers opt into
reply notifications through a first-time modal or their settings. Comments are
on by default and can be switched off per blog.

**Why they stay fast.** Loading a thread is a single indexed D1 query
(`idx_comments_listing`), refreshed incrementally by `since_id` with a short
edge cache — the worker never re-reads the whole thread. New comments, votes,
and removals fan out in realtime through a `CommentRoom` Durable Object over
WebSockets (HMAC-signed room protocol), so browsers open one socket instead of
polling. The reply tree is built in the worker and served paged.

**Comment metrics.** The server records `comment_posted` / `comment_voted`
events (no PII) into the Cloudflare events dataset. The owner metrics page has
a Comments panel with totals, a per-post table, and a Daily engagement chart
(comments + votes per day, CSS-only bars). Two limits to know: panels fill from
deploy forward (no backfill), and edge caching can delay vote totals by a few
minutes.

## NOWPayments crypto billing (annual secondary option)

Stripe remains the primary billing provider. blognice also supports an optional
NOWPayments annual prepaid checkout: customers pay $36 once for one year of Pro
access, with no automatic renewal. NOWPayments presents its currently supported
crypto assets and handles conversion to the merchant's configured settlement
currency; access is granted only after a verified `finished` IPN and a server-side
payment lookup. The browser return URL never grants access.

<details>
<summary>NOWPayments setup and ledger rules</summary>

Configure the NOWPayments API key and IPN secret as Worker secrets:

```sh
npx wrangler secret put NOWPAYMENTS_API_KEY --config wrangler.production.jsonc
npx wrangler secret put NOWPAYMENTS_IPN_SECRET --config wrangler.production.jsonc
```

Register `https://www.blognice.com/nowpayments/webhook` as the IPN callback in
NOWPayments, then apply the account migration before deploying:

```sh
npx wrangler d1 execute blognice --remote --file=./migrations/041-nowpayments-crypto.sql --config wrangler.production.jsonc
```

Crypto payments are recorded in the separate `crypto_payments` ledger and are
idempotent. Failed, expired, partial, refunded, or merely confirming payments do
not grant Pro access.

</details>

## Stripe billing (initial foundation)

blognice uses Stripe-hosted Checkout for starting a subscription and Stripe's
hosted Customer Portal for payment methods, invoices, billing details, and
cancellation. Billing belongs to the account owner, not collaborators. Access
is updated only from verified Stripe webhooks; returning from Checkout never
grants access by itself.

<details>
<summary>Stripe setup and webhook registration</summary>

Configure monthly and yearly recurring Stripe Prices in test mode, then set
their IDs as `STRIPE_MONTHLY_PRICE_ID` and `STRIPE_YEARLY_PRICE_ID` on the public
Worker (the legacy `STRIPE_PRICE_ID` is still accepted):

    npx wrangler secret put STRIPE_SECRET_KEY --config wrangler.production.jsonc
    npx wrangler secret put STRIPE_WEBHOOK_SECRET --config wrangler.production.jsonc

The webhook endpoint is:

    https://www.blognice.com/stripe/webhook

Register it in Stripe Workbench for `checkout.session.completed`,
`customer.subscription.created`, `customer.subscription.updated`,
`customer.subscription.deleted`, and `invoice.payment_failed`. The hosted
portal is configured in Stripe Dashboard; optionally set its configuration ID
as `STRIPE_PORTAL_CONFIGURATION_ID`. The account billing page is
`/admin/billing`.

</details>

### Plans and feature boundaries

The free plan includes one blognice subdomain and the core writing experience:
posts, drafts, image uploads, RSS, themes, tags, sharing, and basic metrics.
Free accounts do not have AI image/narration, collaborators, custom domains,
custom favicons, or API keys.

The Pro plan supports up to five owned blogs and unlocks those paid features.
Collaborative blogs do not count against a collaborator's own blog quota. The
server enforces these boundaries using the account owner's verified Stripe
status; the admin shell and `/admin/billing` show the current plan clearly.

Paid blogs also have an **Audit log** at `/admin/b/<public-id>/audit`. It uses
the existing `blognice_events` Analytics Engine dataset rather than D1, retains
the latest 90 days, and records only action names, targets, and internal actor
IDs—never post content, passwords, tokens, or API keys.
Notifications fire on the draft→published transition, so re-saving a live post
won't re-send. Delivery is queued and retried by the email worker so large
subscriber lists do not block publishing.

## How tenants and domains work

A tenant is one row in the `tenants` table:

- `slug` → serves the blog at `<slug>.blognice.com`.
- `custom_domain` (optional) → serves the same blog at the customer's own
  hostname.

### Letting customers bring their own domain

This is handled end to end via **Cloudflare for SaaS** (custom hostnames). The
`domains` table tracks each connected hostname and whether it's verified; a
domain only routes traffic once its `status` is `active`. First 100 hostnames
are free, then ~$0.10/hostname/month.

**Authors do this themselves** from `/admin/b/<public-id>/domains`: they enter a domain, the
page shows the DNS records to add, and a "Check status" button flips it live
once verified — all scoped to their own tenant. The JSON API below is the same
flow for operator/automation use. Either way, you do the one-time platform
setup once.

**One-time platform setup:** create a Cloudflare API token scoped to edit
SSL / custom hostnames and set it as the `CF_API_TOKEN` secret; put your
platform zone id in `CF_ZONE_ID`; and configure a fallback-origin hostname
(e.g. `cname.blognice.com`) in the Cloudflare dashboard, setting `CNAME_TARGET`
to match.

**JSON API (operator / automation — needs the platform token):**

1. **Connect** — register the customer's hostname and get back the DNS records
   they must add:

       curl -X POST https://blognice.com/api/domains \
         -H "authorization: Bearer YOUR_API_TOKEN" \
         -H "content-type: application/json" \
         -d '{"tenant_slug":"acme","hostname":"blog.acme.com"}'

   The response includes the `CNAME` the customer creates (pointing at
   `CNAME_TARGET`) plus any SSL/ownership validation records.

2. **Check status** — poll until `{ "active": true }`. This call flips the
   domain live in the database the moment Cloudflare confirms the hostname and
   its certificate are ready:

       curl https://blognice.com/api/domains/blog.acme.com \
         -H "authorization: Bearer YOUR_API_TOKEN"

3. **Disconnect** (optional):

       curl -X DELETE https://blognice.com/api/domains/blog.acme.com \
         -H "authorization: Bearer YOUR_API_TOKEN"

Once active, requests to `blog.acme.com` resolve straight to that tenant's blog.
Steer customers toward a subdomain (`blog.theircompany.com`) rather than a bare
apex — apex/wildcard custom hostnames generally need Cloudflare's enterprise
plan or CNAME-flattening support from the customer's DNS provider.

Docs: <https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/>

## Writing posts

### The admin UI (the normal way)

Go to `/admin` and sign in. The seeded demo login is:

    email:     demo@example.com
    password:  password

After signing in you land on your **blogs** list (or straight into the blog if
you only have one). Pick a blog to manage it at `/admin/b/<id>`, where you get
its posts and a Markdown editor with a Write/Preview toggle. Use **New blog** on
the list to create more blogs under the same account. Toggle **Published** off to
keep a post as a draft, or set **Publish on a schedule** to go live at a future
time (shown in your timezone, stored as UTC). Saving purges the affected cached
pages automatically.
**Change the demo password before deploying.**

Admin pages are marked `noindex`, and every blog-scoped route verifies the
signed-in account owns that blog (via `memberships`), so one account can never
see or edit another account's blogs.

### Signing up (the self-service way)

Anyone can create a blog at `/signup`: they choose a blog address (which becomes
`address.blognice.com`), a title, an email, and a password. That creates their
**account** and their **first blog**, and drops them into the editor. They can
add more blogs later from the blog list. The slug is validated and checked
against a reserved-name list so it can't collide with your own hostnames.

Signup is rate-limited by IP and email. With MailNice configured, new accounts
must follow the expiring verification link before activation and can request a
bounded resend. Without email configuration, the deployment deliberately marks
the address verified immediately so self-hosted instances remain usable. Login
rate limiting remains a separate hardening item.

### Provisioning access yourself (operator)

You can also create/reset a login and grant it a blog from the platform token —
handy for onboarding a customer manually, resetting a password, or adding a
co-owner to an existing blog:

    curl -X POST https://blognice.com/api/users \
      -H "authorization: Bearer YOUR_API_TOKEN" \
      -H "content-type: application/json" \
      -d '{"tenant_slug":"acme","email":"jane@acme.com","password":"a-strong-password"}'

(This needs the tenant to exist already; `/signup` is the path that also creates
the tenant.)

### The JSON API (for scripts / automation)

You can also create or update posts directly (upserts on `tenant_slug` + `slug`):

    curl -X POST https://demo.blognice.com/api/posts \
      -H "authorization: Bearer YOUR_API_TOKEN" \
      -H "content-type: application/json" \
      -d '{
            "tenant_slug": "demo",
            "slug": "my-first-post",
            "title": "My first post",
            "body_md": "Hello from **Markdown**.\n\n## A heading\n\nAnd a paragraph.",
            "published": true
          }'

Set `"published": false` for a draft. Publishing purges the affected cached pages.
APIs also accept `"featured_image_key": "<blogId>/<file>"`; the image must
already exist in that blog's media library. Send `null` or an empty string to
remove an assigned featured image.

## Importing from Blogger

Moving a Blogger blog over takes one upload. Announcement:
[Migrate from Blogger to Blognice](https://blognice.blognice.com/migrate-from-blogger-to-blognice).
In Blogger, open **Settings →
Back up content** and download the backup file (both the classic export and the
Google Takeout `feed.atom` work). Then, in blognice, open the blog's
**Settings → Advanced → Import from Blogger** and upload that file.

What comes over:

- Posts and pages with their titles, tags, original publish dates, and authors.
- Old addresses keep working: `/YYYY/MM/slug.html` and `/p/slug.html` redirect
  (301) to the imported post or page, so backlinks and search results survive
  the move. Slugs are taken from the original URL when it has one.
- Homesick for the old look? Switch on the **Blogspot theme** under Settings →
  Blog theme for a classic Blogger-style design.
- Drafts stay drafts; published posts stay published.
- Post HTML is converted to Markdown (headings, lists, links, images, quotes,
  code). Images keep pointing at their Blogger addresses.

What to know:

- Comments are not imported.
- Uploading the same file again skips what is already here — nothing is
  duplicated, and taken slugs get a fresh suffix.
- Imports are silent: subscribers and push followers are not notified.
  Publishing an imported draft later notifies once, as usual.
- Backups are capped at 10 MB and 2,000 entries; split larger blogs and import
  each part.
- Only the blog owner can import (same as export).

## Account API keys

Two separate APIs live under `/api`:

- **Operator API** (`/api/posts`, `/api/domains`, `/api/users`) — authorized by
  the single platform-wide `API_TOKEN` secret. For provisioning and automation
  you run yourself.
- **Per-account API** (`/api/v1/*`) — authorized by an individual account's own
  key, and scoped to the blogs that account owns. This is what you hand to an
  account holder who wants to manage their own posts programmatically.

An account holder generates a key at **`/admin/api-key`** (linked in the admin
nav). Only the key's SHA-256 hash is stored, so it's shown exactly once at
generation — if it's lost, they regenerate (which replaces the old one).
Requests send it as a bearer token:

Set these variables first:

    export API="https://blognice.com/api/v1"
    export KEY="bnk_…"
    export BLOG_ID="ggh6gvgsgj4h"  # public_id from /me (not the internal numeric tenant id)

The `BLOG_ID` in every `/blogs/:id/...` path is the blog's opaque `public_id`
returned by `/me`. Post IDs remain numeric. For example, a response may include
`{"public_id":"ggh6gvgsgj4h","slug":"ray","title":"Ray's blog"}`.

<details>
<summary>Post, IndexNow, media, and AI generation endpoints</summary>

List blogs and IDs:

    curl "$API/me" -H "Authorization: Bearer $KEY"

Create a published post:

    curl -X POST "$API/blogs/$BLOG_ID/posts" \
      -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
      -d '{"title":"Hello from the API","body_md":"# Hello\n\nWritten via Markdown.","published":true}'

Create a draft with a generated slug:

    curl -X POST "$API/blogs/$BLOG_ID/posts" \
      -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
      -d '{"title":"A draft","body_md":"Work in progress.","published":false}'

Schedule a draft to publish itself (ISO-8601 with an explicit timezone offset;
a schedule implies a draft, and publishing clears it):

    curl -X POST "$API/blogs/$BLOG_ID/posts" \
      -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
      -d '{"title":"Embargoed","body_md":"Goes live at 9am.","scheduled_at":"2030-06-01T09:00:00+02:00"}'

List posts, fetch one, update it, and delete it:

    curl "$API/blogs/$BLOG_ID/posts" -H "Authorization: Bearer $KEY"
    curl "$API/blogs/$BLOG_ID/posts/$POST_ID" -H "Authorization: Bearer $KEY"
    curl -X PATCH "$API/blogs/$BLOG_ID/posts/$POST_ID" \
      -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
      -d '{"title":"Updated title","published":true}'
    curl -X DELETE "$API/blogs/$BLOG_ID/posts/$POST_ID" \
      -H "Authorization: Bearer $KEY"

Re-queue IndexNow discovery after an external edit or if a notification was
missed. With an empty JSON body, blognice queues the homepage, sitemap, and
RSS feed. You can also provide published post IDs or paths:

    curl -X POST "$API/blogs/$BLOG_ID/indexnow" \
      -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
      -d '{"post_ids":[42]}'

The response is `202` because delivery is handled asynchronously by the
IndexNow queue. Paths must belong to published posts, or be `/`, `/sitemap.xml`,
or `/rss.xml`.

Assign an existing media-library image as the featured image (or send `null`
to remove it):

    curl -X PATCH "$API/blogs/$BLOG_ID/posts/$POST_ID" \
      -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
      -d '{"featured_image_key":"1/1785819096450-example-ai.jpg"}'

Generate an image asynchronously, optionally attaching it to a post:

    curl -X POST "$API/blogs/$BLOG_ID/images/generations" \
      -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
      -d '{"post_id":42,"style":"editorial-photo"}'

    curl "$API/blogs/$BLOG_ID/images/generations/$IMAGE_JOB_ID" \
      -H "Authorization: Bearer $KEY"

Generate narration asynchronously and poll it until complete:

    curl -X POST "$API/blogs/$BLOG_ID/posts/$POST_ID/audio/generations" \
      -H "Authorization: Bearer $KEY"

    curl "$API/blogs/$BLOG_ID/audio/generations/$AUDIO_JOB_ID" \
      -H "Authorization: Bearer $KEY"

Remove existing narration (safe to repeat; returns `204` even when none is
attached). It also invalidates queued narration for the post, so stale work
cannot attach audio after removal:

    curl -X DELETE "$API/blogs/$BLOG_ID/posts/$POST_ID/audio" \
      -H "Authorization: Bearer $KEY"

Image and audio generation return `202` with a job ID. Poll the corresponding
status endpoint until `complete` or `failed`; ordinary post creation never
triggers paid AI work. Every request is checked against the account's
`memberships`, so a key can only touch blogs its owner controls.

</details>

## ChatGPT, Claude & Gemini — MCP server

Blognice exposes a Streamable HTTP MCP server so ChatGPT, Claude and Gemini can call the per-account API without a Custom GPT. Authenticates via OAuth 2.1 Authorization Code + PKCE S256 when connected as a ChatGPT/Claude/Gemini connector (`Authorization: Bearer <oauth_access_token>` on every MCP and `/api/v1/*` request); the same bearer also works for direct `POST /mcp` and API calls. Legacy per-tool `apiKey` (from `https://www.blognice.com/admin/api-key`, paid plan required) is retained for scripts and for MCP tools when not using OAuth — `apiKey` is optional when the request bears a valid OAuth token.

- **Endpoint:** `https://www.blognice.com/mcp` (also `https://blognice.com/mcp`) — `POST` JSON-RPC `initialize` / `tools/list` / `tools/call`, `GET` returns server info, `OPTIONS` for CORS. Tools proxy internally via `app.fetch` so no 522.
- **OAuth discovery:** `https://www.blognice.com/.well-known/oauth-authorization-server` and `https://www.blognice.com/.well-known/oauth-protected-resource` — `authorization_endpoint` `https://www.blognice.com/oauth/authorize`, `token_endpoint` `https://www.blognice.com/oauth/token`, `registration_endpoint` `https://www.blognice.com/oauth/register` (`redirect_uri` allowlisted to the ChatGPT/Claude/Gemini connector callbacks, `S256` required), scopes `blog:read` `blog:write`, `refresh_token` rotation, `expires_in` 3600.
- **Discovery:** `https://www.blognice.com/.well-known/ai-plugin.json`, `https://www.blognice.com/openapi.yaml` (and `/.well-known/openapi.yaml`), `https://www.blognice.com/.well-known/mcp.json`
- **Tools (21):** `blognice_get_me`, `blognice_create_blog` / `get_blog` / `update_blog`, `blognice_list/create/get/patch/delete_posts`, `list/create/get/patch/delete_pages`, `blognice_list_media` / `get_metrics` / `get_tags`, `blognice_generate_image` / `get_image_status`, `blognice_generate_audio` / `get_audio_status` — each accepts `apiKey` optionally when connected via OAuth; `BLOG_ID` is the opaque `public_id` from `blognice_get_me`

**ChatGPT setup (OAuth, recommended — no API key paste):**

1. ChatGPT → Settings → Connectors → Add MCP server → `https://www.blognice.com/mcp` → Connect → sign in to Blognice at `https://www.blognice.com/oauth/authorize` and Approve (PKCE S256, scopes `blog:read blog:write`).
2. New chat: `Show my Blognice blogs` — ChatGPT calls `blognice_get_me {}` with the linked OAuth token and shows `public_id` values.
3. Then: `Create a published post on blog ggh6gvgsgj4h: title "Hello" body_md "# Hi"` — ChatGPT calls `blognice_create_post { blogId, title, body_md }` (no `apiKey` needed when OAuth is linked).

**Alternative — direct apiKey (scripts, manual Claude):**

- Generate at `https://www.blognice.com/admin/api-key` (paid plan) and pass as `apiKey` in every tool call: `blognice_get_me { apiKey }`, or as `Authorization: Bearer <apiKey>` on `/mcp` and `/api/v1/*`.
- Claude Code: `claude mcp add --transport http blognice https://www.blognice.com/mcp` (or Claude Desktop → Settings → Connectors → Add `https://www.blognice.com/mcp`) — then either link OAuth if your Claude build supports it, or supply `apiKey` per call.

Verify: `curl -X POST https://www.blognice.com/mcp -H "content-type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'` and OAuth `curl -X POST https://www.blognice.com/mcp -H "content-type: application/json" -H "Authorization: Bearer <oauth_access_token>" -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"blognice_get_me","arguments":{}}}'` or legacy `curl -X POST https://www.blognice.com/mcp -H "content-type: application/json" -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"blognice_get_me","arguments":{"apiKey":"YOUR_KEY"}}}'`

## Affiliate program and offer experiment

Eligible account holders enter the affiliate program from `/admin/affiliate`.
The system records immutable referral attribution, qualifying revenue,
commission adjustments, maturity, and Stripe Connect payouts without exposing
referred-customer identity to affiliates. Stripe Connect onboarding is limited
by `AFFILIATE_STRIPE_CONNECT_COUNTRIES`; the production template currently
shows the approved `US,CA,GB,TH` corridor.

Before enabling the program, publish `AFFILIATE_TERMS.md`, set its version, URL,
and digest together with the affiliate policy version, configure and verify the
Stripe coupon and webhook secrets, and apply index migrations 053–055. Staff
operate support and payout journeys through the Access-protected Worker. See
[`docs/affiliate-program-design.md`](docs/affiliate-program-design.md) for the
domain rules and [`docs/production-operations.md`](docs/production-operations.md)
for production bindings and secrets.

The sales-funnel experiment is configured with
`AFFILIATE_OFFER_EXPERIMENT`. Keep it `off` until the experiment record,
baseline, minimum detectable uplift, sample target, start time, monitoring, and
rollback decision are frozen. Exact operational totals live in D1; sampled
42-day trends use the `AFFILIATE_EVENTS` Analytics Engine dataset. Staff can
inspect and control the experiment from the staff Worker. Design and decision
rules are in
[`docs/affiliate-offer-experiment-design.md`](docs/affiliate-offer-experiment-design.md).

## Operational safeguards

<details>
<summary>Authentication, scaling, deletion, and recovery details</summary>

- **Authentication:** signup and failed login attempts are rate-limited. Every
  unsafe cookie-authenticated `/admin/*` request must come from the canonical
  admin origin; bearer-token APIs use their own authentication boundary.
- **Scaling:** tenant content is isolated in `POSTS` and routed only through
  `tenantDb()` (`src/db.ts`). Unknown shard names fail closed. When capacity
  requires another D1 database, bind it explicitly and add its mapping before
  moving any tenant's `shard` value.
- **Deletion integrity:** account deletion is blocked while the account owns a
  blog, preventing an ownerless tenant. A future tenant-deletion workflow must
  call `deleteTenantPosts()`, which removes both posts and pages from the correct
  content shard before the index row is removed.
- **Recovery:** use the [incident-response runbook](docs/incident-response.md)
  and perform the [D1 restore drill](docs/restore-drill.md) at least quarterly.
  CI checks README links and npm commands, migration-ledger coverage, and queue
  documentation for common forms of drift.

</details>

Built to run on Cloudflare Workers, D1, and Cloudflare for SaaS.

## Collaborators

Blog owners can invite existing blognice accounts from **Collaborators** in a
blog's admin navigation. Invitations are single-use links that expire after
seven days and are bound to the invited email address. Roles are:

- **Editor** — manage, publish, and delete any post; manage media.
- **Author** — create, edit, and publish their own posts; upload media.
- **Contributor** — create and edit their own drafts; cannot publish.

Owners retain control of members, settings, domains, subscribers, and API
credentials. Existing installations apply `006-collaborators.sql` to INDEX and
`006-post-authorship.sql` to POSTS through the canonical
[migration runbook](docs/production-operations.md#existing-installation-migrations).

## License

Copyright (C) 2026 Pragmatic Online Co., Ltd.

blognice is free software licensed under the **GNU Affero General Public License, version 3 or later** (`AGPL-3.0-or-later`). See [`LICENSE`](LICENSE) for the complete license terms.
