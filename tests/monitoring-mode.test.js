import test from 'node:test';
import assert from 'node:assert/strict';
import {publicMonitoring} from '../src/monitoring-mode.js';

test('public monitoring defaults on in Vercel production only',()=>{
 assert.equal(publicMonitoring({VERCEL_ENV:'production'}),true);
 assert.equal(publicMonitoring({VERCEL_TARGET_ENV:'production'}),true);
 assert.equal(publicMonitoring({VERCEL_ENV:'preview'}),false);
 assert.equal(publicMonitoring({NODE_ENV:'production'}),false);
 assert.equal(publicMonitoring({}),false);
});
test('explicit activation and emergency rollback override defaults',()=>{
 assert.equal(publicMonitoring({BLUEGUARD_PUBLIC_MONITORING:'true'}),true);
 assert.equal(publicMonitoring({VERCEL_ENV:'production',BLUEGUARD_PUBLIC_MONITORING:'false'}),false);
 assert.equal(publicMonitoring({VERCEL_ENV:'production',BLUEGUARD_PUBLIC_MONITORING:'invalid'}),false);
});
