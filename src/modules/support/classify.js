const minutes = (from, now) => (from ? (now - new Date(from)) / 60000 : 0);
// Pure rules: facts in, delay reasons out. Ops can trust and test these.
export function classifyDelay(f, now = Date.now()) {
 const reasons = [];
 const add = (code, detail) => reasons.push({ code, detail });
 const { order, offers, rider } = f;
 if (order.status === 'CANCELLED') add('CANCELLED', 'The order was cancelled');
 if (['CANCELLED', 'DELIVERED'].includes(order.status)) return reasons;
 if (order.payment_status === 'PENDING') {
 add('AWAITING_PAYMENT', 'Payment has not been confirmed');
 } else if (order.status === 'PLACED' && minutes(order.created_at, now) > 5) {
 add('RESTAURANT_NOT_ACCEPTED', 'The restaurant has not accepted yet');
 }
 if (order.status === 'ACCEPTED' && minutes(order.accepted_at, now) > 20) {
 add('KITCHEN_SLOW', 'The kitchen is taking longer than usual');
 }
 if (order.status === 'READY' && !order.rider_id) {
 const missed = offers.filter(
 (o) => ['EXPIRED', 'REJECTED'].includes(o.status)).length;
 if (missed) add('OFFERS_MISSED', `${missed} rider offer(s) were not accepted`);
 if (minutes(order.ready_at, now) > 2) {
 add('NO_RIDER_AVAILABLE', 'No nearby rider has taken the order yet');
 }
 }
 if (order.rider_id && !rider) {
 add('RIDER_OFFLINE', 'The assigned rider has not sent a location recently');
 }
 if (order.status === 'READY' && order.rider_id
 && minutes(order.ready_at, now) > 10) {
 add('PICKUP_DELAYED', 'The food is ready but not yet picked up');
 }
 if (order.status === 'PICKED_UP' && minutes(order.picked_up_at, now) > 30) {
 add('TRANSIT_SLOW', 'Delivery is taking longer than usual');
 }
 return reasons;
}
const STATUS_TEXT = {
 PLACED: 'has been placed and is waiting for the restaurant',
 ACCEPTED: 'is being prepared',
 READY: 'is ready at the restaurant',
 PICKED_UP: 'is on the way to you',
 DELIVERED: 'has been delivered',
 CANCELLED: 'was cancelled',
};
export function templateAnswer(f, reasons) {
 let text = `Your order ${STATUS_TEXT[f.order.status]}.`;
 if (reasons.length) {
 text += ` ${reasons.map((r) => r.detail).join('. ')}.`;
 } else if (!['DELIVERED', 'CANCELLED'].includes(f.order.status)) {
 text += ' Our records show no specific delay.';
 }
 if (f.eta_seconds != null) {
 text += ` Estimated arrival in about ${Math.ceil(f.eta_seconds / 60)} minutes.`;
 } else if (!['DELIVERED', 'CANCELLED'].includes(f.order.status)) {
 text += ' I cannot give a reliable arrival time right now.';
 }
 return text;
}
// Rejects any answer containing a number that no tool returned.
export function onlyKnownNumbers(answer, toolResults) {
 const numbers = (s) => s.match(/\d+(\.\d+)?/g) ?? [];
 const known = new Set(numbers(JSON.stringify(toolResults)));
 return numbers(answer).every((n) => known.has(n));
}