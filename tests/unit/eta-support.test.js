import test from 'node:test';
import assert from 'node:assert/strict';
import { distanceKm, estimateEta } from '../../src/modules/tracking/eta.js';
import { classifyDelay, templateAnswer, onlyKnownNumbers }
 from '../../src/modules/support/classify.js';
const pickup = { lat: 12.97, lng: 77.59 };
const drop = { lat: 12.98, lng: 77.59 };
test('distance and ETA behave sensibly', () => {
 assert.ok(Math.abs(distanceKm(pickup, drop) - 1.11) < 0.02);
 const eta = (rider) => estimateEta(
 { status: 'PICKED_UP', pickup, drop, rider, assigned: true });
 assert.ok(eta(pickup) > eta(drop));
 assert.equal(eta(null), null);
});
test('support never invents an ETA', () => {
 const facts = { offers: [], rider: null, eta_seconds: null,
 order: { status: 'PICKED_UP', payment_status: 'PAID', rider_id: 'r' } };
 const reasons = classifyDelay(facts);
 assert.equal(reasons[0].code, 'RIDER_OFFLINE');
 assert.match(templateAnswer(facts, reasons), /cannot give a reliable/);
 assert.equal(onlyKnownNumbers('About 7 minutes', [{ eta_minutes: 12 }]), false);
});