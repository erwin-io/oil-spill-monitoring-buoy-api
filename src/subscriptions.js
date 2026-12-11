import {httpError} from './domain.js';
import {firebase} from './firebase.js';
import {queueRefresh} from './realtime-refresh.js';
import {publicMonitoring} from './monitoring-mode.js';

const idPattern=/^[A-Za-z0-9_-]{1,80}$/;
export function subscriptionRef(db,uid,id){
 return db.collection('users').doc(uid).collection('monitoredDevices').doc(id);
}
export function monitoringEnabled(req,res,next){
 if(!publicMonitoring())return next(httpError('MONITORING_NOT_ENABLED',503));
 next();
}
export async function changeSubscription(db,uid,id,subscribe){
 if(!uid||!idPattern.test(id))throw httpError('INVALID_DEVICE_ID',422);
 const device=db.collection('devices').doc(id),ref=subscriptionRef(db,uid,id);
 await db.runTransaction(async tx=>{
  const current=await tx.get(ref);
  if(subscribe){
   const target=await tx.get(device);
   if(!target.exists||target.data().status!=='ACTIVE')throw httpError('DEVICE_NOT_AVAILABLE',404);
   if(current.exists)return;
   tx.create(ref,{deviceId:id,createdAt:new Date().toISOString()});
  }else{
   if(!current.exists)return;
   tx.delete(ref);
  }
  // Only this user's list changed; do not broadcast per-viewer telemetry.
  queueRefresh(tx,db,{uid,resource:'devices'});
 });
 return {deviceId:id,subscribed:subscribe};
}
export async function subscribe(req,res){
 res.json(await changeSubscription(firebase().db,req.user.uid,req.params.deviceId,true));
}
export async function unsubscribe(req,res){
 res.json(await changeSubscription(firebase().db,req.user.uid,req.params.deviceId,false));
}
