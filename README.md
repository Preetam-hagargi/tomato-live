# Tomato Live
Food delivery dispatch and live tracking backend (Fastify, Postgres, Redis, BullMQ).
## Run
 cp .env.example .env
 docker compose up -d
 npm install
 npm run dev
API docs: http://localhost:3000/docs
## Test
 npm test # pure logic, no services needed
 npm run test:int # needs the server running
 npm run simulate # 200 orders, 100 riders
## How double assignment is prevented
1. The order row is locked (SELECT ... FOR UPDATE) for every offer and accept.
2. Partial unique indexes allow one pending and one accepted offer per order.
3. A CHECK constraint keeps active_orders within capacity.
4. Open offers count against capacity when choosing riders.
## Late accepts
The database compares expires_at with its own clock, so a late accept gets
410 OFFER_EXPIRED even if the timeout job has not run yet.
## Location scaling
A ping writes only to Redis (no SQL). Keys expire after 60 s. To grow further,
partition the GEO set by city and add API instances behind a load balancer.
## Realtime
GET /api/orders/:id/track (SSE). Events: snapshot, status, location, eta.
Send a Bearer token, or ?token= from a browser.
## Design choices and limits
- There is no menu service, so item prices come from the request. A production
 system must price orders on the server.
- ETA uses straight-line distance x 1.3 at 20 km/h, not a road router.
- Batching: a rider already collecting from the same restaurant is preferred
 when the two drops are within 1.5 km (BATCHING_ENABLED).
- Surge: with more than 20 orders waiting, the search radius widens.
- Support answers come from rules. With ANTHROPIC_API_KEY set, a model words
 them using tools; answers with unknown numbers are discarded.
