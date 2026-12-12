import {firebase} from '../firebase.js';
import {userAuth,deviceScope} from '../security.js';
import {requireAccess} from '../access.js';
import * as service from '../services/consumer-monitoring.js';
import * as h from '../handlers.js';
import {cached,READ_TTL} from '../read-cache.js';

// V2 uses the same bounded per-process Node.js cache and invalidation as V1.
// Authentication and current membership are checked before every cache hit.
export function registerConsumerRoutes(R,{subscriptions,distributedRateLimit,invalidating,invalidateUser,validateMembership,validateDeviceAccess,validateAlertDetail}){
 const p='/api/v2';
 const read=fn=>async(req,res)=>{
  res.set('Cache-Control','private, no-store');
  res.json(await fn(firebase().db,req.user,req));
 };
 const remember=req=>ids=>{req.cacheDeviceIds=ids};
 const readingAccess=async(req,body,ids)=>{
  if(req.query.buoyId!==undefined){
   if(typeof req.query.buoyId!=='string'||ids.length!==1||ids[0]!==req.query.buoyId)return false;
   await requireAccess(firebase().db,req.user,req.query.buoyId);
   return true;
  }
  return validateMembership(req,body,ids);
 };
 // The dashboard has a nested buoy list; validate access levels as well as IDs.
 const dashboardAccess=(req,body,ids)=>validateMembership(req,{items:body.buoys},ids);
 R('get',p+'/dashboard',userAuth,cached('v2-dashboard',READ_TTL.dashboard,
  read((db,user,req)=>service.dashboard(db,user,remember(req))),dashboardAccess));
 R('get',p+'/buoys',userAuth,cached('v2-buoys',READ_TTL.device,
  read((db,user,req)=>service.listBuoys(db,user,req.query,remember(req))),validateMembership));
 R('get',p+'/buoys/:deviceId',userAuth,deviceScope,cached('v2-buoy',READ_TTL.device,
  read((db,user,req)=>service.getBuoy(db,user,req.params.deviceId)),validateDeviceAccess));
 R('put',p+'/buoys/:deviceId/subscription',userAuth,subscriptions.monitoringEnabled,
  distributedRateLimit('subscription',30),invalidating(invalidateUser,subscriptions.subscribe));
 R('delete',p+'/buoys/:deviceId/subscription',userAuth,subscriptions.monitoringEnabled,
  distributedRateLimit('subscription',30),invalidating(invalidateUser,subscriptions.unsubscribe));
 R('get',p+'/readings',userAuth,cached('v2-readings',READ_TTL.reading,
  read((db,user,req)=>service.listReadings(db,user,req.query,remember(req))),readingAccess));
 R('get',p+'/buoys/:deviceId/readings/:readingId',userAuth,deviceScope,
  cached('v2-reading-detail',READ_TTL.reading,read((db,user,req)=>service.readingDetail(db,user,req.params.deviceId,req.params.readingId))));
 R('get',p+'/buoys/:deviceId/readings/:readingId/technical',userAuth,deviceScope,
  cached('v2-technical',READ_TTL.reading,read((db,user,req)=>service.readingDetail(db,user,req.params.deviceId,req.params.readingId,true))));
 R('get',p+'/alerts',userAuth,cached('alerts',READ_TTL.alert,h.alerts,validateMembership));
 R('get',p+'/alerts/:alertId',userAuth,cached('alert-detail',READ_TTL.alert,h.alertDetail,validateAlertDetail));
 R('post',p+'/alerts/read-all',userAuth,distributedRateLimit('user_change',60),
  invalidating(req=>['alerts-user:'+req.user.uid],h.markAllAlertsRead));
 R('post',p+'/alerts/:alertId/read',userAuth,distributedRateLimit('user_change',60),
  invalidating(req=>['alerts-user:'+req.user.uid],h.markAlertRead));
}
