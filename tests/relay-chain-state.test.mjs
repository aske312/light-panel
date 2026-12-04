import assert from 'node:assert/strict';
import test from 'node:test';
import { changeChain, confirmedChainResult, UnconfirmedChainError } from '../src/relay-chain-state.ts';
import { ApiRequestError, UnknownMutationError } from '../src/api-request.ts';

test('a lost chain write reads the chain once without retrying either hop', async () => {
  const calls=[];
  const receipt={ id:'a'.repeat(32), operation_id:'b'.repeat(32), state:'partial' };
  const result=await changeChain(async (path,init) => { calls.push({path,init}); if (init) throw new UnknownMutationError(); return receipt; },receipt.id,{action:'enable'},true);
  assert.equal(result,receipt);assert.equal(calls.length,2);
  assert.equal(calls[0].init.method,'POST');assert.equal(calls[1].init,undefined);
  assert.equal(calls[1].path,`/relay-agent/chains/${receipt.id}`);
});

test('a rejected chain change is not read or resent; an unreadable result remains unknown', async () => {
  let count=0;
  await assert.rejects(changeChain(async()=>{count++;throw new ApiRequestError('Conflict',409);},'a'.repeat(32),{},false),error=>error.status===409);
  assert.equal(count,1);count=0;
  await assert.rejects(changeChain(async()=>{count++;throw new Error('offline');},'a'.repeat(32),{},false),UnconfirmedChainError);
  assert.equal(count,2);
});

test('only the originating operation and a known terminal result can settle a chain command', () => {
  const operation={chain_id:'a'.repeat(32),operation_id:'b'.repeat(32)};
  const receipt={id:operation.chain_id,operation_id:operation.operation_id,state:'ready'};
  assert.equal(confirmedChainResult(receipt,operation),true);
  for (const patch of [{id:'c'.repeat(32)},{operation_id:'c'.repeat(32)},{state:'unknown'},{state:'pending'},{state:'invented'}]) {
    assert.equal(confirmedChainResult({...receipt,...patch},operation),false);
  }
});
