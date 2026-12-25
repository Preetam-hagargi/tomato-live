import test from 'node:test';
import assert from 'node:assert/strict';
import { canTransition, roleMayRequest }
 from '../../src/modules/orders/state.js';
test('only legal transitions', () => {
 assert.ok(canTransition('PLACED', 'ACCEPTED'));
 assert.ok(canTransition('READY', 'CANCELLED'));
 assert.ok(!canTransition('PLACED', 'READY'));
 assert.ok(!canTransition('PICKED_UP', 'CANCELLED'));
 assert.ok(!canTransition('DELIVERED', 'PLACED'));
});
test('roles are limited', () => {
 assert.ok(!roleMayRequest('customer', 'READY', 'CANCELLED'));
 assert.ok(!roleMayRequest('rider', 'PLACED', 'ACCEPTED'));
 assert.ok(roleMayRequest('restaurant', 'PLACED', 'ACCEPTED'));
});