# FeedWise

> A modern, intelligent RSS reader with AI-powered categorization

## ✨ Highlights

- **🤖 AI-Powered Organization** – Automatically categorize your feeds using intelligent analysis
- **🎨 Beautiful Interface** – Clean, distraction-free reading experience with dark/light themes
- **⚡ Smart Syncing** – Automatic content updates with deduplication
- **🔐 Flexible Permissions** – Role-based access for individuals and teams
- **📱 Anywhere Access** – Web-based reader available on any device

## 🌟 Core Features

### Intelligent Feed Management

- Subscribe to unlimited RSS feeds
- Automatic content fetching and updates
- AI-generated categories for easy organization
- Filter and browse by source or category
- Manual refresh when you need it now

### Reading Experience

- Clean, article-focused layout
- Dark and light theme options
- Automatic theme switching based on system preferences
- High-contrast, eye-friendly design
- Incremental content loading – only new articles appear

### User Management

- Multi-user support with individual accounts
- Three permission tiers:
  - **User** – Personal feed management
  - **Admin** – Backend oversight
  - **Super Admin** – Full platform control
- First registered user becomes Admin automatically

### Advanced Features

- Bookmarks ("save for later"), separate from the 👍/👎 rating signal
- Search over title + summary, backed by a generated `tsvector` (GIN) for
  Latin scripts and `pg_trgm` indexes for Chinese; recent searches are kept
  in the browser
- Scheduled auto-refresh with configurable intervals
- OPML import/export for easy migration
- Platform-wide configuration management
- Built-in scheduler controls (start/stop/restart)

## 🚀 Planned Features

- [ ] Read/unread status tracking

## 🐳 Background Worker & Deployment

Automatic syncing and AI scoring run in a long-lived worker process. In the
Docker image, `supervisord` starts both the Next.js server (`web`) and the
worker (`worker`); the worker can be disabled with `WORKER_ENABLED=false`.

This worker requires Docker/supervisor. Vercel serverless deployments cannot
run it, so there you only have manual refresh and previously computed scores.

### Heartbeat and home-page alert

The worker writes a `WORKER_HEARTBEAT` row after every cycle. When the
heartbeat has not moved for 2 × `SYNC_INTERVAL_MINUTES`, the home page shows a
dismissible banner under the navigation ("background sync stopped N hours ago")
linking to `/admin`. The rule lives in `src/lib/worker-health.ts` and
`GET /api/worker-health` evaluates it server-side.

Deployments with `WORKER_ENABLED=false` (Vercel, manual-refresh only) have no
worker and never show the banner. If the worker cannot write its heartbeat, it
logs `[worker] failed to write heartbeat` to `docker compose logs`.

### Health check

`GET /api/healthz` is an unauthenticated liveness probe for compose, a reverse
proxy or an uptime monitor:

```json
{"status":"ok","db":"ok","worker":"ok","heartbeatAt":"2026-12-04T14:50:11.600Z"}
```

- `200` when the database answers. A stale or missing heartbeat reports
  `status: "degraded"` and `worker: "stale"` but stays `200`: the app is still
  serving, only background syncing has stopped.
- `503` when the database is unreachable.
- `worker` is `disabled` on deployments without a worker.
- The body carries no configuration values, and failures expose the error type
  only (`"error": "PrismaClientInitializationError"`), never the message.

`docker-compose.yml` wires this into a container healthcheck (`wget` every 60 s,
120 s grace on start), so an unreachable database shows as `unhealthy` in
`docker inspect`. Only port 3000 is published; the embedded PostgreSQL is not
reachable from the host — use `docker exec <container> psql ...` when you need a
shell, or add a port mapping in a local override file.

The standalone server listens on `$HOSTNAME`; compose pins `HOSTNAME=0.0.0.0`
because Docker otherwise sets it to the container ID and the healthcheck's
`127.0.0.1` probe is refused.

### Published images

Images live in GitHub Container Registry at `ghcr.io/dovics/feedwise`. Every
push to `main` builds and publishes one via
`.github/workflows/docker.yml`; the workflow can also be re-run by hand from
the Actions tab (`workflow_dispatch`).

| Tag | When |
|---|---|
| `latest` | Every push to `main` |
| `sha-<short SHA>` | Every push to `main`, pinned to one commit |
| `v*` | Only when a matching git tag is pushed |

Pulling anonymously works only if the package's visibility is Public
(GitHub → Packages → `feedwise` → Settings). While it is private, log in with a
token that has `read:packages` first:

```bash
echo "$CR_PAT" | docker login ghcr.io -u <github-user> --password-stdin
docker pull ghcr.io/dovics/feedwise:latest
```

On a server, `docker compose pull` + `docker compose up -d` picks up a new
image if the compose file references `image: ghcr.io/dovics/feedwise:latest`
(commented out there by default; the default flow still builds locally).

To build and push from a workstation instead of CI, the same registry is used:

```bash
# needs a PAT with write:packages, logged in via `docker login ghcr.io`
npm run docker-build     # tag: ghcr.io/dovics/feedwise:$(git describe --tags --dirty --match='v*')
npm run docker-push
```

Override the repository name with `IMAGE=example.com/name npm run docker-build`
when mirroring elsewhere.

### Full-article fetching

The reader shows the full article body, not just the feed's teaser. The worker
fetches each item's `link`, extracts the main content with Readability, runs it
through a whitelist sanitizer (`src/lib/sanitize-html.ts`) and stores the
result in `Item.content`. `Item.description` and `Item.contentHash` are never
overwritten: the hash is the cross-user embedding/AI-score cache key.

The reader is a client component, so the sanitized HTML is prepared on the
server (`GET /api/items/[id]`); list responses only carry a small sanitized
`teaserHtml` for an instant first paint.

| Setting | Default | Purpose |
|---|---|---|
| `CONTENT_FETCH_ENABLED` | `true` | Turn body fetching off entirely |
| `CONTENT_FETCH_MAX_ITEMS_PER_CYCLE` | `100` | Items pulled per worker cycle |
| `CONTENT_FETCH_HOST_BLOCKLIST` | `t.me,telegram.*,news.ycombinator.com,producthunt.com,v2ex.com` | Hosts marked `SKIPPED` without a request; comma-separated, `*` allowed |
| `max_items_per_feed` | `300` | Per-feed row cap; the oldest items are deleted past it |

A body under 200 visible characters counts as an extraction failure (navigation
page, paywall stub). Items are retried up to 3 times, then marked `SKIPPED`.


## 📄 License

MIT
