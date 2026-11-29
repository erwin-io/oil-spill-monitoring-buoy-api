import {randomBytes} from 'node:crypto';
import {firebase} from './firebase.js';
import {queueRefresh} from './realtime-refresh.js';
import {makeKey,keyHash,httpError} from './domain.js';
import {validate,deviceId,createPairingIntent,confirmPairingV3,pairingReset} from './schemas.js';
import {createPairing,qrDigest} from './pairing-v3-core.js';

const refs=(db,id)=>({device:db.collection('devices').doc(id),
 credential:db.collection('deviceCredentials').doc(id),session:db.collection('devicePairV3').doc(id)});
export function firestoreStore(db){
 return {
  async read(id){const {device,session}=refs(db,id);
   const [d,s]=await Promise.all([device.get(),session.get()]);
   return {device:d.exists?d.data():null,session:s.exists?s.data():null};
  },
  async transact(id,fn,candidateUid=null,release=false){
   const {device,credential,session}=refs(db,id);
   try{return await db.runTransaction(async tx=>{
    const [dev,cred,pair]=await Promise.all([tx.get(device),tx.get(credential),tx.get(session)]);
    const current=pair.exists?pair.data():null;
    const uid=candidateUid??current?.candidateUid;
    const user=uid?await tx.get(db.collection('users').doc(uid)):null;
    const viewers=release?await tx.get(device.collection('viewers')):null;
    if(viewers&&viewers.size>100)throw httpError('TOO_MANY_VIEWERS',409);
    // A newly requesting user is checked by the existing userAuth middleware.
    const draft={device:dev.exists?{...dev.data()}:null,
     credential:cred.exists?{...cred.data()}:null,
     session:current?{...current}:null,
     users:uid&&user?.exists?{[uid]:user.data()}: {},
     releaseAccess:()=>{
      for(const v of viewers?.docs??[]){
       tx.delete(v.ref);
       tx.delete(db.collection('users').doc(v.id).collection('sharedDevices').doc(id));
      }
     }};
    const beforeOwner=draft.device?.ownerUid;
    const output=await fn(draft);
    if(draft.device&&dev.exists&&draft.device.ownerUid!==beforeOwner){
     tx.update(device,{ownerUid:draft.device.ownerUid,ownedAt:draft.device.ownedAt});
     queueRefresh(tx,db,{deviceId:id,uids:[beforeOwner,draft.device.ownerUid].filter(Boolean),resource:'ownership'});
    }
    if(draft.session)tx.set(session,draft.session);else if(pair.exists)tx.delete(session);
    return output;
   });}catch(e){
    if(e?.code===10||e?.code==='ABORTED'||e?.code==='aborted')throw httpError('PAIRING_CONFLICT',409);
    throw e;
   }
  }
 };
}
const pairing=()=>createPairing({store:firestoreStore(firebase().db),clock:{now:Date.now},
 random:()=>randomBytes(32).toString('base64url')});
const noStore=res=>res.set('Cache-Control','no-store');
export async function reset(req,res){
 const body=validate(pairingReset,req.body);
 void body;
 noStore(res);res.status(201).json(await pairing().reset(req.deviceId));
}
export async function request(req,res){
 const id=validate(deviceId,req.params.deviceId),{qrCredential}=validate(createPairingIntent,req.body);
 // User identity is verified by the production userAuth middleware, including
 // email verification, profile status and Firebase revocation checks.
 noStore(res);res.status(201).json(await pairing().request(id,req.user.uid,qrCredential));
}
export async function challenge(req,res){
 validate(pairingReset,req.body);
 noStore(res);res.status(201).json(await pairing().challenge(req.deviceId));
}
export async function confirm(req,res){
 const input=validate(confirmPairingV3,req.body);
 const output=await pairing().confirm(req.deviceId,input);
 req.cacheAffectedUsers=[output.ownerUid];
 noStore(res);res.json({protocol:3,deviceId:output.deviceId,intentId:output.intentId,
  challengeId:input.challengeId,state:output.state});
}
export async function status(req,res){
 const id=validate(deviceId,req.params.deviceId),intentId=validate(deviceId,req.params.intentId);
 noStore(res);res.json(await pairing().status(id,req.user.uid,intentId));
}
export async function cancel(req,res){
 const id=validate(deviceId,req.params.deviceId),intentId=validate(deviceId,req.params.intentId);
 noStore(res);res.json(await pairing().cancel(id,req.user.uid,intentId));
}
export async function release(req,res){
 const id=validate(deviceId,req.params.deviceId);
 const output=await pairing().release(id,req.user.uid);
 req.cacheAffectedUsers=[req.user.uid];
 noStore(res);res.json(output);
}
export async function rotateQr(req,res){
 const id=validate(deviceId,req.params.deviceId),db=firebase().db;
 const secret=makeKey(),{device,credential,session}=refs(db,id);
 await db.runTransaction(async tx=>{
  const [d,c]=await Promise.all([tx.get(device),tx.get(credential)]);
  if(!d.exists||!c.exists)throw httpError('NOT_FOUND',404);
  if(d.data().ownerUid)throw httpError('ALREADY_OWNED',409);
  tx.update(credential,{qrHash:qrDigest(secret),qrRotatedAt:new Date().toISOString()});
  tx.delete(session);
 });
 noStore(res);res.json({deviceId:id,qrPayload:{v:3,deviceId:id,credential:secret}});
}
