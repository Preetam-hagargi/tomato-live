# Tomato Live

[Open the live demo](https://tomato-live-alpha.vercel.app/) · [Backend API](https://tomato-live-api-x575.onrender.com) · [Health check](https://tomato-live-api-x575.onrender.com/health)

Tomato Live is a food delivery and dispatch demonstration. Follow one order through checkout, kitchen preparation, rider assignment and delivery, or use the admin lab to exercise the same APIs under concurrency. Payments and GPS movement in the demo are simulated. Orders, offers, transitions and tracking events come from the backend.

## Production verification

The combined API, PostgreSQL and Redis health check passed. In one automatic demo run, the browser recorded **23 API calls over 7 seconds**. The order was created, paid, assigned and delivered. The rider regained the occupied capacity slot, with **0 unfinished orders and 0 pending offers** remaining. This timing describes a single run.

## Deployed architecture

Vercel Hobby serves the React app. A Render Free web service runs Fastify and the embedded BullMQ worker together. Neon Free PostgreSQL stores orders and events. Render Free Key Value provides Redis-compatible queues, location indexes and Pub/Sub.

**Free-tier limits.** After inactivity, the API and worker can sleep together, so the first request may take longer. A Key Value restart clears in-memory queues and rider locations. PostgreSQL retains committed orders. Hosting and database usage are subject to free-tier quotas.

```mermaid
flowchart LR
  UI[React + TypeScript] -->|HTTPS and Bearer JWT| API[Fastify]
  API -->|Transactions| DB[(PostgreSQL)]
  API -->|Locations and budgets| R[(Redis)]
  API --> Q[BullMQ on Redis]
  Q --> W[Dispatch worker and sweeper]
  W --> DB
  W --> R
  R -->|Pub/Sub| API
  API -->|SSE snapshots and updates| UI
```

Vite builds the browser app. React Router handles deep links, TanStack Query separates cached data by active actor, and Tailwind CSS and Lucide provide styling and icons. PostgreSQL owns durable state and enforces assignment constraints. Redis stores short-lived positions, session budgets and tracking leases. BullMQ schedules dispatch and expiry checks. OpenAPI documentation is at `/docs`.

## Local development

Use Node.js 24, npm and Docker Compose. From the repository root run

```powershell
npm ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
docker compose up -d
```

Compose starts PostgreSQL 17 on host port 5433 and Redis 7 on 6380. Use the local connection settings from the example. Set **distinct random values** for JWT_SECRET and WEBHOOK_SECRET in the backend .env. Generate each separately with a password manager or `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Keep them private.

Set ENABLE_DEMO=true, PUBLIC_DEMO=false and ENABLE_EVAL=true **only on a local evaluation installation**. Restart the API after changes. Run `npm run dev` at the root. The server applies idempotent migrations under an advisory lock and starts an embedded worker by default. In another terminal run:

```powershell
cd frontend
npm ci
npm run dev
```

Open http://localhost:5173. Vite forwards /api and /health to http://localhost:3000. `docker compose stop` stops local dependencies without removing the volume.

## Try it

- Select Customer, place a menu order and simulate payment. Switch to Restaurant, accept it and mark it ready. Switch to Rider, go online, accept an offer, confirm pickup and complete delivery. Return to Customer or inspect the admin timeline.
- In Admin choose **Run Live Demo** for 1, 3 or 5 orders. Accelerated prep and movement use actual dispatch timing. The read-only admin observes. The runner uses each actor's own credentials for writes.
- Run the individual idempotency, transition, payment, rotation, capacity and concurrent acceptance scenarios. Start with no unfinished work. Capacity needs Rider 2 offline. An idle rider location expires after 60 seconds. Rotation waits for the real 30-second offer window. Stop prevents new actions. Previously submitted operations can still finish.
- The same tab keeps credentials in sessionStorage. A new demo replaces the local identities. It does not erase previous records. Sessions last one hour and the worker reclaims expired data in bounded batches. A shared session grants all its demo roles to the same visitor. Never use real customer data.

## Correctness and tracking

The order path is PLACED → ACCEPTED → READY → PICKED_UP → DELIVERED. Cancellation is possible before pickup subject to role rules. A paid cancellation requires a refund. The recorded DELIVERED event supplies delivered_at, otherwise it is null. The explorer shows a recent window of 25 session events.

Demo orders use the restaurant menu and server pricing. Legacy non-demo evaluation accepts supplied items. An Idempotency-Key is scoped to the customer and bound to the canonical request. Identical retries return one order. Reusing a key with different content conflicts. The webhook verifies HMAC-SHA256 over the timestamp and exact body, a five-minute freshness window, amount and unique event ID. The demo payment route requires the owning customer and signs the stored amount internally. Acceptance requires payment.

Dispatch searches fresh positions within the same session, expands the radius above 20 waiting orders and can prefer nearby drops from the same kitchen. Active orders and pending unexpired offers consume capacity. PostgreSQL locks the order and rider, checks capacity again and uses unique indexes to prevent competing assignments. Demo riders have two slots. Late accepts use the database clock. Rotation avoids recently tried riders for 120 seconds. Retried jobs recheck durable state and obsolete jobs become harmless. The three-second sweeper repairs missed work.

Use GET /api/orders/:id/track with a Bearer header. Events are snapshot, status, location and eta. Public demos reject query-only authentication. Legacy non-public clients may still use query tokens, but migrate to fetch with a header because URLs can leak via infrastructure logs. Redis disconnection ends the stream. The browser reconnects for a snapshot and periodically reconciles against the order API. Pub/Sub has no replay. ETA is heuristic, not road routing.

Support uses permission-checked order facts and rules. With ANTHROPIC_API_KEY configured, optional language-model wording uses tools and falls back to templates on failure or unsupported numbers. Leave it unset to avoid external processing and costs.

## Configuration

| Backend variable | Purpose and default |
| --- | --- |
| DATABASE_URL, REDIS_URL | Required service URLs. Use authenticated private endpoints. |
| JWT_SECRET, WEBHOOK_SECRET | Required independent signing keys. Production minimum 32 characters each. |
| HOST, PORT | Listen address and port. Defaults 0.0.0.0 and 3000. |
| ENABLE_DEMO, PUBLIC_DEMO | Demo off by default. With demo enabled public restrictions apply unless explicitly disabled locally. |
| ENABLE_EVAL, RUN_WORKER | Evaluation off by default in code. Embedded worker on by default. |
| TRUSTED_PROXIES | Empty by default. Comma-separated trusted proxy addresses or CIDRs. |
| CORS_ORIGINS | Empty for same origin. Comma-separated exact frontend origins without paths or trailing slashes. Production requires HTTPS. |
| RATE_LIMIT_MAX | 1200 requests/minute by default. Public mode uses client IP, local authenticated traffic uses a credential digest. |
| DEMO_SESSIONS_PER_MINUTE, DEMO_GLOBAL_SESSIONS_PER_MINUTE | 5 per peer per API instance, 12 globally in public mode. |
| DEMO_MAX_ORDERS | 50 per session, including terminal orders. |
| DEMO_LOCATIONS_PER_MINUTE, DEMO_SUPPORT_PER_MINUTE | 120 location writes and 10 support requests per session. |
| DEMO_MAX_STREAMS, DEMO_STREAMS_PER_MINUTE | 6 concurrent streams and 30 tracking opens per session. Redis leases expire after 45 seconds without renewal. |
| DISPATCH_RADIUS_KM, SURGE_RADIUS_KM, BATCHING_ENABLED | 5 km, 8 km, true. |
| ANTHROPIC_API_KEY, LLM_MODEL | Optional support key and model selection. |
| BASE_URL, DISPOSABLE_DEMO_TESTS | Test/simulator API address and explicit opt-in for isolated integration fixtures. |

Session limits cover all identities. Use an edge rate limit too, especially with multiple API replicas. Global session admission protects storage but may temporarily deny new visitors. Body size is limited to 1 MiB by default and 256 bytes for session creation.

## Validation

`npm test` runs unit tests. Use **fresh, dedicated** PostgreSQL and Redis instances for integration testing. Set the server and test shell to those same DATABASE_URL, REDIS_URL, JWT_SECRET and WEBHOOK_SECRET values. Use the local evaluation flags above and RUN_WORKER=true. Start the API with `npm start`. In another PowerShell terminal pointed at that disposable environment.

```powershell
$env:BASE_URL='http://127.0.0.1:3000'
$env:DISPOSABLE_DEMO_TESTS='true'
npm run test:int
```

The full suite creates and expires test sessions. Some tests skip without the explicit opt-in. Never target a shared installation. Run `npm run simulate -- 200 100` only on an isolated local evaluation setup to simulate 200 orders and 100 riders.

### Historical local results

The local simulator completed 200/200 deliveries in 93 seconds with zero reported double assignments and a maximum rider load of two. A separate local regression run passed 43 backend tests and 65 browser checks.

## Deployment checklist

1. Build the API with `docker build -t tomato-live-api .` or install with `npm ci --omit=dev` and run `npm start`. The Docker image runs as a non-root user. Inject runtime secrets outside the image. Use NODE_ENV=production, ENABLE_DEMO=true, PUBLIC_DEMO=true and ENABLE_EVAL=false. Public mode removes registration and evaluation routes. Use a dedicated database with no ordinary operational accounts.
2. Provide PostgreSQL with migration permissions and Redis with GEO, Pub/Sub, scripting and BullMQ support. Set Redis maxmemory-policy to **noeviction** and monitor memory. Use PostgreSQL TLS with sslmode=verify-full and rediss:// for Redis, providing trusted CA certificates for the actual hostnames. Test certificate validation against the chosen providers.
3. Run at least one worker. For a separate process set RUN_WORKER=false on the API and use `npm run worker` with the same services. Allow graceful SIGTERM shutdown. GET /health checks a SQL query and Redis ping. Check worker progress and queue backlog separately.
4. Run `cd frontend`, `npm ci`, then `npm run typecheck`, `npm run lint` and `npm run build`. Serve frontend/dist with SPA fallback to index.html. Route /api and /health to Fastify before the fallback or set VITE_API_BASE_URL at build time and allow the UI origin on the API. No production Vite proxy is provided.
5. Terminate HTTPS, disable SSE buffering and caching, allow long connections and forward Authorization. Trust only known proxies that overwrite incoming forwarded headers. Redact query strings and credentials in upstream logs. Configure independent monitoring and resource quotas. See [frontend setup](frontend/README.md).
