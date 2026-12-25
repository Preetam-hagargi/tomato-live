import test from 'node:test';
import assert from 'node:assert/strict';
import { sign, verifySignature } from '../../src/modules/payments/signature.js';
const body = Buffer.from('{"id":"evt_1"}');
const now = 1_800_000_000;
const header = `t=${now},v1=${sign('s', now, body)}`;
test('accepts a good signature', () => {
 assert.equal(verifySignature(header, body, 's', now), true);
});
test('rejects wrong secret, changed body, old time and junk', () => {
 assert.equal(verifySignature(header, body, 'x', now), false);
 assert.equal(verifySignature(header, Buffer.from('{}'), 's', now), false);
 assert.equal(verifySignature(header, body, 's', now + 301), false);
 assert.equal(verifySignature('t=1,v1=zz', body, 's', now), false);
 assert.equal(verifySignature(undefined, body, 's', now), false);
});