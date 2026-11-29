import test from 'node:test';
import assert from 'node:assert/strict';
import {localPairing} from './pairing-memory.js';

const error=code=>e=>e.code===code;
test('reset, private QR, distinct confirmation and authoritative owner',async()=>{
 const x=localPairing(),id=x.deviceId,uid=x.users.owner;
 await assert.rejects(x.pairing.request(id,uid,x.qrCredential),error('PHYSICAL_RESET_REQUIRED'));
 await x.pairing.reset(id);
 await assert.rejects(x.pairing.request(id,uid,'X'.repeat(43)),error('INVALID_QR_CREDENTIAL'));
 const intent=await x.pairing.request(id,uid,x.qrCredential);
 assert.equal(x.snapshot().device.ownerUid,null);
 const challenge=await x.pairing.challenge(id);
 await assert.rejects(x.pairing.confirm(id,{...challenge,nonce:'X'.repeat(43)}),error('INVALID_PAIRING_NONCE'));
 await x.pairing.confirm(id,challenge);
 assert.equal(x.snapshot().device.ownerUid,uid);
 await assert.rejects(x.pairing.confirm(id,challenge),error('ALREADY_OWNED'));
 await assert.rejects(x.pairing.reset(id),error('ALREADY_OWNED'));
 assert.equal((await x.pairing.status(id,uid,intent.intentId)).state,'CONFIRMED');
});
test('expiry, replay, concurrent requests and release',async()=>{
 const x=localPairing(),id=x.deviceId;
 await x.pairing.reset(id);x.clock.advance(300001);
 await assert.rejects(x.pairing.request(id,x.users.owner,x.qrCredential),error('PHYSICAL_RESET_REQUIRED'));
 await x.pairing.reset(id);
 const concurrent=await Promise.allSettled([
  x.pairing.request(id,x.users.owner,x.qrCredential),
  x.pairing.request(id,x.users.other,x.qrCredential)]);
 assert.equal(concurrent.filter(x=>x.status==='fulfilled').length,1);
 const selected=concurrent[0].status==='fulfilled'?x.users.owner:x.users.other;
 const challenge=await x.pairing.challenge(id);
 x.clock.advance(300001);
 await assert.rejects(x.pairing.confirm(id,challenge),error('PAIRING_NOT_PENDING'));
 await x.pairing.reset(id);
 const next=await x.pairing.request(id,selected,x.qrCredential);
 await assert.rejects(x.pairing.confirm(id,challenge),error('PAIRING_NOT_PENDING'));
 const valid=await x.pairing.challenge(id);await x.pairing.confirm(id,valid);
 x.invite(x.users.other);
 await assert.rejects(x.pairing.release(id,x.users.other),error('FORBIDDEN'));
 await x.pairing.release(id,selected);
 assert.equal(x.snapshot().device.ownerUid,null);
 assert.deepEqual(x.snapshot().viewers,{});
 await x.pairing.reset(id);
 const other=selected===x.users.owner?x.users.other:x.users.owner;
 const fresh=await x.pairing.request(id,other,x.qrCredential);
 const last=await x.pairing.challenge(id);
 await x.pairing.confirm(id,last);
 assert.equal(x.snapshot().device.ownerUid,other);
 assert.notEqual(fresh.intentId,next.intentId);
});
