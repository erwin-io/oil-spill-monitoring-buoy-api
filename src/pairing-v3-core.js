/** The only customer pairing state machine. Adapters are supplied at composition. */
import {createHash,timingSafeEqual} from 'node:crypto';

const TTL=5*60_000;
const fail=(code,status)=>Object.assign(new Error(code),{code,status});
const same=(a,b)=>{
 const x=Buffer.from(a??'','hex'),y=Buffer.from(b??'','hex');
 return x.length===32&&y.length===32&&timingSafeEqual(x,y);
};
const validId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(x);
const validSecret=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{32,128}$/.test(x);
const digest=(purpose,value)=>createHash('sha256').update(purpose+'\0'+value).digest('hex');
export const qrDigest=value=>digest('qr-v3',value);
const nonceDigest=value=>digest('nonce-v3',value);

/** store.transact(id, fn, candidateUid?, releaseAccess?) commits a private draft atomically. */
export function createPairing({store,clock,random}){
 if(!store?.transact||!store?.read||!clock?.now||!random)throw new TypeError('Pairing adapters required');
 const now=()=>clock.now();
 const active=(session)=>session&&session.expiresAt>now();
 const deviceOK=d=>{
  if(!d.device||!d.credential)throw fail('DEVICE_NOT_FOUND',404);
  if(d.device.status!=='ACTIVE'||d.credential.enabled!==true)throw fail('DEVICE_DISABLED',403);
  if(d.device.ownerUid)throw fail('ALREADY_OWNED',409);
 };
 const result=(id,s)=>({protocol:3,deviceId:id,intentId:s.intentId,state:s.state,
  expiresAt:new Date(s.expiresAt).toISOString()});
 const requireId=id=>{if(!validId(id))throw fail('VALIDATION_ERROR',422)};
 return {
  async reset(id){
   requireId(id);
   return store.transact(id,d=>{
    deviceOK(d);
    const resetId=random(),expiresAt=now()+TTL;
    d.session={protocol:3,resetId,expiresAt,state:'RESET',intentId:null,candidateUid:null,nonceHash:null};
    return {protocol:3,deviceId:id,state:'RESET',expiresAt:new Date(expiresAt).toISOString()};
   });
  },
  async request(id,uid,qrCredential){
   requireId(id);
   if(!validId(uid)||!validSecret(qrCredential))throw fail('VALIDATION_ERROR',422);
   return store.transact(id,d=>{
    deviceOK(d);
    if(!same(qrDigest(qrCredential),d.credential.qrHash))throw fail('INVALID_QR_CREDENTIAL',403);
    if(!active(d.session)||d.session.state!=='RESET')throw fail('PHYSICAL_RESET_REQUIRED',409);
    const user=d.users[uid];
    if(!user||user.status!=='ACTIVE')throw fail('ACCOUNT_DISABLED',403);
    const intentId=random();
    d.session={...d.session,intentId,candidateUid:uid,state:'WAITING_FOR_PAIR'};
    return result(id,d.session);
   },uid);
  },
  async challenge(id){
   requireId(id);
   return store.transact(id,d=>{
    deviceOK(d);
    const s=d.session;
    if(!active(s)||s.state!=='WAITING_FOR_PAIR')throw fail('PAIR_INTENT_REQUIRED',409);
    const nonce=random(),challengeId=random();
    d.session={...s,state:'PENDING',challengeId,nonceHash:nonceDigest(nonce)};
    return {protocol:3,deviceId:id,intentId:s.intentId,challengeId,nonce,
     expiresAt:new Date(s.expiresAt).toISOString()};
   });
  },
  async confirm(id,{intentId,challengeId,nonce}){
   requireId(id);
   if(!validId(intentId)||!validId(challengeId)||!validSecret(nonce))throw fail('VALIDATION_ERROR',422);
   return store.transact(id,d=>{
    deviceOK(d);
    const s=d.session;
    if(!active(s)||s.state!=='PENDING'||s.intentId!==intentId||s.challengeId!==challengeId)
     throw fail('PAIRING_NOT_PENDING',409);
    if(!same(nonceDigest(nonce),s.nonceHash))throw fail('INVALID_PAIRING_NONCE',403);
    if(d.users[s.candidateUid]?.status!=='ACTIVE')throw fail('ACCOUNT_DISABLED',403);
    d.device.ownerUid=s.candidateUid;d.device.ownedAt=new Date(now()).toISOString();
    d.session={...s,state:'CONFIRMED',nonceHash:null,challengeId:null};
    return {protocol:3,deviceId:id,intentId,state:'CONFIRMED',ownerUid:s.candidateUid};
   });
  },
  async status(id,uid,intentId){
   requireId(id);
   const d=await store.read(id),s=d?.session;
   if(!s||s.intentId!==intentId||s.candidateUid!==uid)throw fail('NOT_FOUND',404);
   const state=s.state==='CONFIRMED'&&d.device.ownerUid!==uid?'ALREADY_OWNED':
    !active(s)&&s.state!=='CONFIRMED'&&s.state!=='CANCELLED'?'EXPIRED':s.state;
   return {...result(id,s),state};
  },
  async cancel(id,uid,intentId){
   requireId(id);
   return store.transact(id,d=>{
    const s=d.session;
    if(!s||s.intentId!==intentId||s.candidateUid!==uid)throw fail('NOT_FOUND',404);
    if(s.state==='CONFIRMED')throw fail('ALREADY_CONFIRMED',409);
    d.session={...s,state:'CANCELLED',nonceHash:null,challengeId:null};
    return result(id,d.session);
   });
  },
  async release(id,uid){
   requireId(id);
   return store.transact(id,d=>{
    if(!d.device||d.device.ownerUid!==uid)throw fail('FORBIDDEN',403);
    d.device.ownerUid=null;d.device.ownedAt=null;d.session=null;
    d.releaseAccess?.(uid);
    return {deviceId:id,state:'RELEASED'};
   },null,true);
  }
 };
}
