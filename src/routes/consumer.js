import {firebase} from '../firebase.js';
import {userAuth} from '../security.js';
import * as service from '../services/consumer-monitoring.js';
import * as h from '../handlers.js';

// Registration uses the same auth, rate limit and invalidation as V1.
export function registerConsumerRoutes(R,{subscriptions,distributedRateLimit,invalidating,invalidateUser}){
 const p='/api/v2';
 const read=fn=>async(req,res)=>{
  res.set('Cache-Control','private, no-store');
  res.json(await fn(firebase().db,req.user,req));
 };
 R('get',p+'/dashboard',userAuth,read((db,user)=>service.dashboard(db,user)));
 R('get',p+'/buoys',userAuth,read((db,user,req)=>service.listBuoys(db,user,req.query)));
 R('get',p+'/buoys/:deviceId',userAuth,read((db,user,req)=>service.getBuoy(db,user,req.params.deviceId)));
 R('put',p+'/buoys/:deviceId/subscription',userAuth,subscriptions.monitoringEnabled,
  distributedRateLimit('subscription',30),invalidating(invalidateUser,subscriptions.subscribe));
 R('delete',p+'/buoys/:deviceId/subscription',userAuth,subscriptions.monitoringEnabled,
  distributedRateLimit('subscription',30),invalidating(invalidateUser,subscriptions.unsubscribe));
 R('get',p+'/readings',userAuth,read((db,user,req)=>service.listReadings(db,user,req.query)));
 R('get',p+'/buoys/:deviceId/readings/:readingId',userAuth,
  read((db,user,req)=>service.readingDetail(db,user,req.params.deviceId,req.params.readingId)));
 R('get',p+'/buoys/:deviceId/readings/:readingId/technical',userAuth,
  read((db,user,req)=>service.readingDetail(db,user,req.params.deviceId,req.params.readingId,true)));
 // Reuse the existing alert/inbox implementation and personal read receipts.
 const noStore=handler=>async(req,res)=>{res.set('Cache-Control','private, no-store');return handler(req,res)};
 R('get',p+'/alerts',userAuth,noStore(h.alerts));
 R('get',p+'/alerts/:alertId',userAuth,noStore(h.alertDetail));
 R('post',p+'/alerts/read-all',userAuth,distributedRateLimit('user_change',60),
  invalidating(req=>['alerts-user:'+req.user.uid],h.markAllAlertsRead));
 R('post',p+'/alerts/:alertId/read',userAuth,distributedRateLimit('user_change',60),
  invalidating(req=>['alerts-user:'+req.user.uid],h.markAlertRead));
}
