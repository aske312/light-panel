import assert from 'node:assert/strict';
import test from 'node:test';
import { activateAgent, activationReceipt, routeState, UnconfirmedActivationError } from '../src/relay-agent-state.ts';
import { ApiRequestError, UnknownMutationError } from '../src/api-request.ts';

const operation = { id: 'a'.repeat(32), enabled: false, revision: 3 };
const receipt = { ...operation, state: 'applied', observed_enabled: false, revision: 5 };

test('a lost activation response reads its receipt without replaying the mutation', async () => {
  const calls = [];
  const result = await activateAgent(async (path, init) => {
    calls.push({ path, init });
    if (init) throw new UnknownMutationError();
    return receipt;
  }, operation);
  assert.deepEqual(result, receipt);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].init.method, 'PUT');
  assert.deepEqual(JSON.parse(calls[0].init.body), { enabled: false, revision: 3 });
  assert.equal(calls[1].init, undefined);
  assert.equal(calls[0].path, calls[1].path);
});

test('a rejected revision is surfaced without reading or resending the command', async () => {
  let count = 0;
  await assert.rejects(activateAgent(async () => { count++; throw new ApiRequestError('Conflict', 409); }, operation), error => error.status === 409);
  assert.equal(count, 1);
});

test('an absent receipt after a lost response stays unknown rather than becoming a rejected command', async () => {
  let count = 0;
  await assert.rejects(activateAgent(async (_path, init) => {
    count++;
    if (init) throw new UnknownMutationError();
    throw new ApiRequestError('Not found', 404);
  }, operation), UnconfirmedActivationError);
  assert.equal(count, 2);
});

test('unrelated, malformed or contradictory receipts cannot confirm success', () => {
  for (const invalid of [null, {}, { ...receipt, id: 'b'.repeat(32) }, { ...receipt, enabled: true },
    { ...receipt, observed_enabled: true }, { ...receipt, revision: 2 }, { ...receipt, state: 'unknown' }]) {
    assert.throws(() => activationReceipt(invalid, operation));
  }
  assert.equal(activationReceipt({ ...receipt, state: 'pending' }, operation).state, 'pending');
  assert.equal(activationReceipt({ ...receipt, state: 'failed' }, operation).state, 'failed');
});

test('disabled and unknown route states do not become listener failures or verified traffic', () => {
  assert.equal(routeState({ state: 'disabled' }).tone, 'muted');
  assert.equal(routeState({ state: 'something-new' }).label, 'Нет данных');
  assert.equal(routeState({ state: 'failed' }).tone, 'failed');
  assert.equal(routeState({ state: 'listening', target_verified: false }).label, 'Порт открыт');
});
