CREATE TABLE IF NOT EXISTS users (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 role text NOT NULL
 CHECK (role IN ('customer','restaurant','rider','admin')),
 name text NOT NULL,
 email text UNIQUE,
 password_hash text,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS demo_sessions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT (now() + interval '1 hour')
);
ALTER TABLE demo_sessions ADD COLUMN IF NOT EXISTS demo_admin_id uuid
 NOT NULL DEFAULT gen_random_uuid() UNIQUE;
CREATE INDEX IF NOT EXISTS demo_expiry ON demo_sessions(expires_at);
ALTER TABLE users ADD COLUMN IF NOT EXISTS demo_session_id uuid
 REFERENCES demo_sessions(id);
CREATE INDEX IF NOT EXISTS users_by_demo_session ON users (demo_session_id)
 WHERE demo_session_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS restaurants (
 id uuid PRIMARY KEY REFERENCES users(id),
 lat double precision NOT NULL,
 lng double precision NOT NULL
);
-- The CHECK makes exceeding capacity impossible, even if the code has a bug.
CREATE TABLE IF NOT EXISTS riders (
 id uuid PRIMARY KEY REFERENCES users(id),
 capacity int NOT NULL DEFAULT 2 CHECK (capacity > 0),
 active_orders int NOT NULL DEFAULT 0
 CHECK (active_orders >= 0 AND active_orders <= capacity)
);
CREATE TABLE IF NOT EXISTS orders (
 id uuid PRIMARY KEY,
 customer_id uuid NOT NULL REFERENCES users(id),
 restaurant_id uuid NOT NULL REFERENCES restaurants(id),
 rider_id uuid REFERENCES riders(id),
 status text NOT NULL DEFAULT 'PLACED' CHECK (status IN
 ('PLACED','ACCEPTED','READY','PICKED_UP','DELIVERED','CANCELLED')),
 payment_status text NOT NULL DEFAULT 'PENDING' CHECK (payment_status IN
 ('PENDING','PAID','REFUND_REQUIRED')),
 items jsonb NOT NULL,
 total numeric(12,2) NOT NULL CHECK (total >= 0),
 drop_lat double precision NOT NULL,
 drop_lng double precision NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 accepted_at timestamptz,
 ready_at timestamptz,
 picked_up_at timestamptz
);
CREATE INDEX IF NOT EXISTS orders_waiting
 ON orders (ready_at) WHERE status = 'READY' AND rider_id IS NULL;
CREATE TABLE IF NOT EXISTS idempotency_keys (
 customer_id uuid NOT NULL,
 key text NOT NULL,
 request_hash text NOT NULL,
 order_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (customer_id, key)
);
CREATE TABLE IF NOT EXISTS offers (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 order_id uuid NOT NULL REFERENCES orders(id),
 rider_id uuid NOT NULL REFERENCES riders(id),
 status text NOT NULL DEFAULT 'PENDING' CHECK (status IN
 ('PENDING','ACCEPTED','REJECTED','EXPIRED','CANCELLED')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL
);
-- The database itself forbids two live offers or two winners for one order.
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_offer
 ON offers (order_id) WHERE status = 'PENDING';
CREATE UNIQUE INDEX IF NOT EXISTS one_accepted_offer
 ON offers (order_id) WHERE status = 'ACCEPTED';
CREATE INDEX IF NOT EXISTS offers_by_rider ON offers (rider_id, status);
CREATE TABLE IF NOT EXISTS order_events (
 id bigserial PRIMARY KEY,
 order_id uuid NOT NULL REFERENCES orders(id),
 type text NOT NULL,
 data jsonb NOT NULL DEFAULT '{}',
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS orders_by_customer ON orders(customer_id);
CREATE INDEX IF NOT EXISTS offers_by_order ON offers(order_id);
CREATE INDEX IF NOT EXISTS events_by_order ON order_events (order_id, id);
CREATE TABLE IF NOT EXISTS webhook_events (
 id text PRIMARY KEY,
 received_at timestamptz NOT NULL DEFAULT now()
);

-- Derive scope from the customer, including pre-existing orders. Fail closed on
-- inconsistent legacy relationships. NULL is the ordinary application scope.
CREATE OR REPLACE VIEW scoped_orders AS
 SELECT o.*, c.demo_session_id
 FROM orders o JOIN users c ON c.id = o.customer_id
 JOIN users kitchen ON kitchen.id = o.restaurant_id
 WHERE kitchen.demo_session_id IS NOT DISTINCT FROM c.demo_session_id
 AND (o.rider_id IS NULL OR EXISTS (
   SELECT 1 FROM users r WHERE r.id = o.rider_id
   AND r.demo_session_id IS NOT DISTINCT FROM c.demo_session_id))
 AND (c.demo_session_id IS NULL OR EXISTS (
   SELECT 1 FROM demo_sessions s WHERE s.id = c.demo_session_id
   AND s.expires_at > clock_timestamp()));

CREATE OR REPLACE VIEW scoped_offers AS
 SELECT f.*, o.demo_session_id
 FROM offers f JOIN scoped_orders o ON o.id = f.order_id
 JOIN users r ON r.id = f.rider_id
 WHERE r.demo_session_id IS NOT DISTINCT FROM o.demo_session_id;
