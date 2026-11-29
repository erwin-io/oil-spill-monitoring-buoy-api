/** Only imported from the isolated test entry. Never exported by production app. */
import {randomBytes} from 'node:crypto';
import {createPairing,qrDigest} from '../src/pairing-v3-core.js';

export function localPairing(){
 let ms=Date.UTC(2026,10,30,0,0,0);
 const deviceId='BG_LOCAL_'+randomBytes(6).toString('hex');
 const qrCredential=randomBytes(32).toString('base64url');
 const deviceKey=randomBytes(32).toString('base64url');
 const users={owner:'local_'+randomBytes(8).toString('hex'),other:'local_'+randomBytes(8).toString('hex')};
 let record={device:{status:'ACTIVE',ownerUid:null},credential:{enabled:true,qrHash:qrDigest(qrCredential)},
  session:null,users:{[users.owner]:{status:'ACTIVE'},[users.other]:{status:'ACTIVE'}},viewers:{}};
 let tail=Promise.resolve();
 const store={
  async read(id){return id===deviceId?structuredClone(record):null},
  transact(id,fn){
   const task=tail.then(async()=>{
    const copy=structuredClone(record);
    if(id!==deviceId)copy.device=null;
    copy.releaseAccess=()=>{copy.viewers={}};
    const result=await fn(copy);
    delete copy.releaseAccess;
    if(id===deviceId)record=copy;
    return result;
   });
   tail=task.catch(()=>{});
   return task;
  }
 };
 const clock={now:()=>ms,advance:n=>{ms+=n}};
 const pairing=createPairing({store,clock,random:()=>randomBytes(32).toString('base64url')});
 return {pairing,store,clock,deviceId,qrCredential,deviceKey,users,
  snapshot:()=>structuredClone(record),invite:uid=>{record.viewers[uid]=true}};
}
