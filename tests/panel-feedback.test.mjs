import assert from 'node:assert/strict';
import test from 'node:test';
import { productName } from '../src/product-name.ts';
import { blocksPanel, expectedDowntime, probePanel } from '../src/panel-health.ts';
import { lockBodyScroll } from '../src/body-scroll.ts';

test('nested blocking screens restore scrolling when closed in either order',()=>{
  const body={style:{overflow:'auto'}};
  const outer=lockBodyScroll(body);const inner=lockBodyScroll(body);
  outer();assert.equal(body.style.overflow,'hidden');outer();assert.equal(body.style.overflow,'hidden');
  inner();assert.equal(body.style.overflow,'auto');
});

test('branding uses this panel hostname and safely falls back for IP/local/invalid origins', () => {
  assert.equal(productName('panel.example.net:8443'),'panel.example.net');
  assert.equal(productName('127.0.0.1:3102','panel.example.net'),'panel.example.net');
  assert.equal(productName('access.example.org','panel.example.net'),'panel.example.net');
  assert.equal(productName('access.example.org','http://invalid'),'access.example.org');
  assert.equal(productName('PANEL.EXAMPLE.NET.'),'panel.example.net');
  for (const host of ['',null,'127.0.0.1:3102','[2001:db8::1]:443','localhost','localhost:3102','foo.localhost','10.0.0.1','2130706433','bad-.example.net','user:password@example.net','example.net/?token=private','<img src=x>']) assert.equal(productName(host),'312.net');
  assert.equal(productName('панель.рф'),'xn--80aksgi6f.xn--p1ai');
});

test('only fresh blocking server actions produce a panel-wide busy state', () => {
  assert.equal(blocksPanel('update','running',true),true);
  assert.equal(blocksPanel('test-update:123','queued',true),true);
  for (const [action,state,fresh] of [['update','unknown',true],['update','failed',true],['update','succeeded',true],['update','running',false],['protocol_scan','running',true]]) assert.equal(blocksPanel(action,state,fresh),false);
  assert.equal(expectedDowntime(120_000,1),true);
  for (const until of [0,1,200_000,Infinity,NaN]) assert.equal(expectedDowntime(until,1),false);
});

test('availability probes are bounded read-only requests and distinguish server/gateway/malformed responses', async () => {
  let calls=0;
  const transport=async(path,init)=>{calls++;assert.equal(path,'/api/health');assert.equal(init.method,undefined);assert.equal(init.body,undefined);assert.equal(init.cache,'no-store');return new Response('{"ok":true}');};
  assert.equal(await probePanel(transport),null);assert.equal(calls,1);
  const identity='a'.repeat(32);
  const failure=await probePanel(async()=>new Response('private failure details',{status:500,headers:{'X-Request-ID':identity}}));
  assert.deepEqual(failure,{kind:'server',status:500,requestId:identity});
  assert.equal((await probePanel(async()=>new Response('upstream',{status:502}))).kind,'gateway');
  assert.equal((await probePanel(async()=>new Response('<html>bad proxy</html>'))).kind,'response');
  assert.equal((await probePanel(async()=>new Response('{"ok":false}'))).kind,'response');
  assert.equal((await probePanel(async()=>{throw new Error('private network content');})).kind,'network');
});
