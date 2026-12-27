# Tomato Live demo

[Open the live demo](https://tomato-live-alpha.vercel.app/) · [Backend API](https://tomato-live-api-x575.onrender.com) · [Health check](https://tomato-live-api-x575.onrender.com/health)

## Production verification

The combined API, PostgreSQL and Redis health check passed. In one automatic demo run, the browser recorded **23 API calls over 7 seconds**. The order was created, paid, assigned and delivered. The rider regained the occupied capacity slot, with **0 unfinished orders and 0 pending offers** remaining. This timing describes a single run.

## Deployed architecture

Vercel Hobby serves the React app. A Render Free web service runs Fastify and the embedded BullMQ worker together. Neon Free PostgreSQL stores orders and events. Render Free Key Value provides Redis-compatible queues, location indexes and Pub/Sub.

**Free-tier limits.** After inactivity, the API and worker can sleep together, so the first request may take longer. A Key Value restart clears in-memory queues and rider locations. PostgreSQL retains committed orders. Hosting and database usage are subject to free-tier quotas.

See [historical local results](../README.md#historical-local-results) for the separate simulator and regression runs.

## Local development

Use Node.js 24. From the repository root, start the local PostgreSQL and Redis services with
`docker compose up -d`. For a fresh checkout, copy the root `.env.example` to `.env` only if
the latter is missing. Configure the database, Redis and backend-only secrets there.

For local development with evaluation compatibility, set these flags in the root `.env`:

```dotenv
ENABLE_DEMO=true
PUBLIC_DEMO=false
```

Restart the backend after changing the configuration. Run `npm ci` on first setup,
then `npm run dev` from the root. In another terminal run `cd frontend`, `npm ci` on
first setup, and `npm run dev`. Open http://localhost:5173. Vite proxies /api and
/health to localhost:3000. Keep VITE_API_BASE_URL blank for this setup.
Never copy backend credentials to the frontend. This configuration is for local use.

Choose any role to create a session. Direct dashboard links offer a start button.
This tab keeps the session and rider selection through refreshes. Starting a new demo
discards the previous credentials locally. Server cleanup follows session expiry.

## Dashboards

The customer menu, simulated payment and tracking view share orders with the restaurant
board, simulated rider GPS and the read-only admin overview. In Admin, select 1, 3 or 5
orders and choose Run Live Demo. Use the six engineering cards individually in a clean
session. For capacity, wait for Rider 2 to go offline. Leaving Admin cancels the runner.
Check the order explorer for any submitted actions that completed after cancellation.

## Validation and hosting

Run `npm run typecheck`, `npm run lint` and `npm run build` here. Publish only
`dist/` to a static host. Route /customer, /restaurant, /rider and /admin to index.html.
For same-origin hosting, forward /api and /health to Fastify before applying SPA fallback.
For a separate API, set VITE_API_BASE_URL to its public HTTPS origin before building
and set CORS_ORIGINS on the server to the exact UI origin. Rebuild after a change.
The Vite proxy is development-only. Preserve Bearer headers, disable proxy buffering
for /api/orders/:id/track and keep SSE connections open across 15-second heartbeats.
Tokens belong in tab storage only. Never put them in URLs, screenshots or build variables.
See [backend and deployment notes](../README.md) for limits and production flags.
