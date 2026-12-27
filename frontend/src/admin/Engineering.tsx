export function Engineering() {
  return <>
    <details><summary>System architecture · How delivery works</summary>
      <h3>React → Fastify → PostgreSQL / Redis / BullMQ</h3>
      <p>React polls this overview and uses server-sent events (SSE) for customer tracking. Fastify verifies JWTs, checks session membership and enforces role and resource boundaries. Demo admins can read only their session’s operational data.</p>
      <h3>Order integrity</h3>
      <p>PostgreSQL stores orders, payments and events. Idempotency keys protect checkout retries from duplicate orders. Payment webhooks use HMAC signature verification. The order state machine checks each transition. Customer support grounds its answers in recorded order and delivery facts.</p>
      <h3>Dispatch design · individual decisions are not traced here</h3>
      <p>Redis indexes recent rider positions by session for proximity searches. Dispatch checks capacity against active work and outstanding offers. Time-limited offers rotate after rejection or expiry. BullMQ schedules background dispatch work. Transactional locks protect assignment and rider capacity when requests compete.</p>
    </details>
    <>
      <section><h2>Historical local validation</h2>
        <p>Previously reported runs · independent of this session</p>
        <h3>200/200 simulated deliveries · 93 seconds</h3>
        <p>0 reported double assignments · Maximum observed rider load of 2</p>
        <h3>33/33 backend tests passed</h3>
      </section>
    </>
  </>
}
