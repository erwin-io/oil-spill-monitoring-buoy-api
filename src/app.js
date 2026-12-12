import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import {rateLimit} from 'express-rate-limit';
import swaggerUi from 'swagger-ui-express';
import swagger from './swagger.js';
import {randomUUID} from 'node:crypto';
import * as h from './handlers.js';
import {registerConsumerRoutes} from './routes/consumer.js';
import {publicMonitoring} from './monitoring-mode.js';
import * as subscriptions from './subscriptions.js';
import {ingestOptical} from './optical.js';
import * as transfer from './transfer.js';
import * as pairing from './pairing-v3.js';
import * as sessions from './push-sessions.js';
import * as avatar from './avatar.js';
import * as emailAction from './auth-email.js';
import {dispatch,offlineSweep} from './jobs.js';
import {userAuth,deviceAuth,requireRole,deviceScope,deviceOwnerScope,deviceOperatorScope,asyncRoute,errorHandler,distributedRateLimit} from './security.js';
import {httpError} from './domain.js';
import {firebase} from './firebase.js';
import {accessibleDeviceIds,accessibleDeviceAccess,requireAccess} from './access.js';
import {cached,invalidating,READ_TTL} from './read-cache.js';
const app=express();app.disable('x-powered-by');app.set('trust proxy',1);
// Capacitor 7's default Android WebView origin is https://localhost
// (not the Ionic dev server's http://localhost:8100); iOS uses capacitor://localhost.
// These are CORS origins, NOT authentication bypasses. All protected routes
// still verify Firebase ID tokens or per-device credentials.
const nativeOrigins=['https://localhost','capacitor://localhost'];
const origins=new Set([...nativeOrigins,...(process.env.ALLOWED_ORIGINS??'').split(',').map(x=>x.trim()).filter(Boolean)]);
app.use((req,res,next)=>helmet(req.path.startsWith('/swagger')?{contentSecurityPolicy:false}:{})(req,res,next));
// Browser/Capacitor preflight responses can be cached by the WebView for one
// hour. This does not cache protected GET data and does not relax the origin
// allowlist. DevTools "Disable cache" can defeat browser-side caching.
app.use(cors({
 origin:(o,cb)=>!o||origins.has(o)?cb(null,true):cb(httpError('ORIGIN_DENIED',403)),
 maxAge:3600,
 exposedHeaders:['X-BlueGuard-Cache','X-Request-Id','Server-Timing']
}));
app.use(express.json({limit:'24kb',strict:true}));app.use((req,res,next)=>{
 req.requestId=randomUUID();res.set('x-request-id',req.requestId);
 const started=Date.now();
 res.once('finish',()=>{
  // Deliberately exclude raw path/query, IP, body, credentials and response contents.
  console.log(JSON.stringify({event:'api.request',timestamp:new Date().toISOString(),
   requestId:req.requestId,method:req.method,route:req.route?.path??'unmatched',
   status:res.statusCode,durationMs:Date.now()-started}));
 });
 next();
});
app.use(rateLimit({windowMs:60000,limit:120,standardHeaders:'draft-7',legacyHeaders:false}));
const R=(m,path,...handlers)=>app[m](path,...handlers.map(fn=>fn.length===3?fn:asyncRoute(fn)));
R('get','/health',h.readiness);R('get','/swagger.json',(req,res)=>res.json(swagger));app.use('/swagger',swaggerUi.serve,swaggerUi.setup(swagger));
const p='/api/v1';
// Staged cutover blocks ownership mutations without deleting historical records.
app.use(p,(req,res,next)=>{
 if(!publicMonitoring())return next();
 const path=req.path.toLowerCase().replace(/\/+$/,'')||'/';
 if(/^\/devices\/[^/]+\/(?:qr-credential|pair-intents|ownership|invitations|viewers|transfer)(?:\/|$)/.test(path)||
    /^\/device\/pairing-/.test(path))return next(httpError('OWNERSHIP_RETIRED',410));
 if(req.method==='GET'&&(path==='/invitations'||path==='/transfers/incoming'))
  return userAuth(req,res,err=>err?next(err):res.json({items:[]}));
 if(req.method==='POST'&&path==='/device/measurements')return next(httpError('LEGACY_TELEMETRY_RETIRED',410));
 if((req.method==='PUT'&&/^\/devices\/[^/]+\/config$/.test(path))||
    (req.method==='PATCH'&&/^\/alerts\/[^/]+\/acknowledge$/.test(path)))
  return next(httpError('READ_ONLY_MONITORING',403));
 next();
});
// A warm-instance cache never bypasses Firebase token/profile validation.
// Lists also re-check current ownership/sharing on every cache hit, to avoid
// exposing stale devices after a revocation or transfer.
const sameIds=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&
 [...a].sort().every((id,index)=>id===[...b].sort()[index]);
const validateMembership=async(req,body,allowedIds)=>{
 const db=firebase().db;
 const current=await accessibleDeviceAccess(db,req.user);
 if(!sameIds(current.map(item=>item.id),allowedIds))return false;
 // A Viewer can become Owner without changing their authorized buoy IDs.
 // Access levels are retrieved in the SAME pass as membership checks.
 if(Array.isArray(body?.items)){
  const byId=new Map(current.map(item=>[item.id,item.access]));
  if(body.items.some(item=>typeof item?.access==='string'&&item.access!==byId.get(item.id)))return false;
 }
 return true;
};
const validateDeviceAccess=(req,body)=>body?.access===req.deviceAccess;
const validateAlertDetail=async(req,body)=>{
 if(typeof body?.deviceId!=='string')return false;
 await requireAccess(firebase().db,req.user,body.deviceId);
 return true;
};
const userTag=req=>req.user?.uid?'user:'+req.user.uid:null;
const deviceTag=req=>'device:'+(req.params?.deviceId??req.deviceId);
const changedUsers=req=>(req.cacheAffectedUsers??[]).map(uid=>'user:'+uid);
const invalidateUser=(req)=>[userTag(req),...changedUsers(req)];
const invalidateDevice=(req)=>[deviceTag(req),userTag(req),...changedUsers(req)];

R('get',p+'/auth/email/config',emailAction.authEmailConfig);
R('post',p+'/auth/email/verification',emailAction.unverifiedIdentity,
  distributedRateLimit('auth_email_verify',5),emailAction.requestVerification);
R('post',p+'/auth/email/password-reset',
  distributedRateLimit('auth_email_reset',8),emailAction.requestPasswordReset);

R('post',p+'/auth/bootstrap',distributedRateLimit('bootstrap',30),invalidating(invalidateUser,h.bootstrap));R('get',p+'/auth/me',userAuth,cached('me',10000,h.me,validateMembership));
R('patch',p+'/auth/me',userAuth,distributedRateLimit('user_change',60),invalidating(invalidateUser,h.updateOwnProfile));
R('put',p+'/auth/avatar',userAuth,distributedRateLimit('avatar_upload',12),express.raw({type:['image/jpeg','image/png','image/webp'],limit:'2mb'}),invalidating(invalidateUser,avatar.putAvatar));
R('delete',p+'/auth/avatar',userAuth,distributedRateLimit('avatar_delete',6),invalidating(invalidateUser,avatar.deleteAvatar));
R('get',p+'/monitoring/config',userAuth,(req,res)=>res.json({publicMonitoring:publicMonitoring()}));
R('put',p+'/devices/:deviceId/subscription',userAuth,subscriptions.monitoringEnabled,distributedRateLimit('subscription',30),invalidating(invalidateUser,subscriptions.subscribe));
R('delete',p+'/devices/:deviceId/subscription',userAuth,subscriptions.monitoringEnabled,distributedRateLimit('subscription',30),invalidating(invalidateUser,subscriptions.unsubscribe));
R('post',p+'/device/optical-measurements',deviceAuth,subscriptions.monitoringEnabled,distributedRateLimit('telemetry',240),invalidating(invalidateDevice,ingestOptical));
R('get',p+'/devices',userAuth,cached('devices',READ_TTL.device,h.listDevices,validateMembership));R('post',p+'/devices',userAuth,requireRole('ADMIN'),distributedRateLimit('user_change',60),invalidating(()=>['scope:devices','scope:alerts'],h.registerDevice));
R('get',p+'/devices/:deviceId',userAuth,deviceScope,cached('device',READ_TTL.device,h.getDevice,validateDeviceAccess));R('patch',p+'/devices/:deviceId',userAuth,requireRole('ADMIN'),distributedRateLimit('user_change',60),invalidating(invalidateDevice,h.updateDevice));
R('post',p+'/devices/:deviceId/rotate-key',userAuth,requireRole('ADMIN'),distributedRateLimit('user_change',60),invalidating(invalidateDevice,h.rotateKey));
R('post',p+'/devices/:deviceId/qr-credential',userAuth,requireRole('ADMIN'),distributedRateLimit('pair_admin',6),pairing.rotateQr);
R('post',p+'/device/pairing-reset',deviceAuth,distributedRateLimit('pair_reset',6),pairing.reset);
R('post',p+'/devices/:deviceId/pair-intents',userAuth,distributedRateLimit('pair_intent',6),pairing.request);
R('get',p+'/devices/:deviceId/pair-intents/:intentId',userAuth,pairing.status);
R('delete',p+'/devices/:deviceId/pair-intents/:intentId',userAuth,distributedRateLimit('pair_cancel',12),pairing.cancel);
R('post',p+'/device/pairing-challenges',deviceAuth,distributedRateLimit('pair_start',6),pairing.challenge);
R('post',p+'/device/pairing-confirmations',deviceAuth,distributedRateLimit('pair_confirm',12),invalidating(invalidateDevice,pairing.confirm));
R('delete',p+'/devices/:deviceId/ownership',userAuth,deviceOwnerScope,distributedRateLimit('pair_release',3),invalidating(invalidateDevice,pairing.release));
R('post',p+'/devices/:deviceId/invitations',userAuth,deviceOwnerScope,distributedRateLimit('invite',10),invalidating(invalidateDevice,h.inviteViewer));
R('get',p+'/invitations',userAuth,cached('invitations',20000,h.myInvitations));
R('post',p+'/devices/:deviceId/invitations/accept',userAuth,distributedRateLimit('invite_accept',15),invalidating(invalidateDevice,h.acceptInvitation));
R('delete',p+'/devices/:deviceId/viewers/:viewerUid',userAuth,deviceOwnerScope,distributedRateLimit('invite',10),invalidating(invalidateDevice,h.revokeViewer));
R('post',p+'/devices/:deviceId/transfer',userAuth,deviceOwnerScope,distributedRateLimit('transfer',6),invalidating(invalidateDevice,transfer.startTransfer));
R('delete',p+'/devices/:deviceId/transfer',userAuth,deviceOwnerScope,distributedRateLimit('transfer',6),invalidating(invalidateDevice,transfer.cancelTransfer));
R('get',p+'/transfers/incoming',userAuth,cached('transfers',20000,transfer.incomingTransfers));
R('post',p+'/devices/:deviceId/transfer/accept',userAuth,distributedRateLimit('transfer_accept',6),invalidating(invalidateDevice,transfer.acceptTransfer));
R('post',p+'/device/measurements',deviceAuth,distributedRateLimit('telemetry',240),invalidating(invalidateDevice,h.ingestMeasurement));R('post',p+'/device/health',deviceAuth,distributedRateLimit('telemetry',240),invalidating(invalidateDevice,h.ingestHealth));
R('get',p+'/devices/:deviceId/measurements',userAuth,deviceScope,cached('measurements',READ_TTL.reading,h.history));R('get',p+'/devices/:deviceId/measurements/latest',userAuth,deviceScope,cached('latest',READ_TTL.reading,h.latest));
R('get',p+'/devices/:deviceId/health',userAuth,deviceScope,cached('health',READ_TTL.reading,h.healthHistory));
R('get',p+'/device/config',deviceAuth,h.deviceConfig);R('get',p+'/devices/:deviceId/config',userAuth,deviceScope,cached('config',20000,h.userConfig));
R('put',p+'/devices/:deviceId/config',userAuth,deviceOperatorScope,distributedRateLimit('user_change',60),invalidating(invalidateDevice,h.putConfig));
R('post',p+'/notifications/read-all',userAuth,distributedRateLimit('user_change',60),invalidating(req=>['alerts-user:'+req.user.uid],h.markAllAlertsRead));
R('get',p+'/alerts',userAuth,cached('alerts',READ_TTL.alert,h.alerts,validateMembership));R('get',p+'/alerts/:alertId',userAuth,cached('alert-detail',READ_TTL.alert,h.alertDetail,validateAlertDetail));R('post',p+'/alerts/:alertId/read',userAuth,distributedRateLimit('user_change',60),invalidating(req=>['alerts-user:'+req.user.uid],h.markAlertRead));R('patch',p+'/alerts/:alertId/acknowledge',userAuth,distributedRateLimit('user_change',60),invalidating(req=>['user:'+req.user.uid,...changedUsers(req),...(req.cacheDeviceIds??[]).map(id=>'device:'+id)],h.acknowledge));
R('post',p+'/notifications/sessions',userAuth,distributedRateLimit('push_session',12),sessions.createPushSession);
R('post',p+'/notifications/sessions/:sessionId/refresh',userAuth,distributedRateLimit('push_session',12),sessions.refreshPushSession);
R('delete',p+'/notifications/sessions/:sessionId',userAuth,distributedRateLimit('push_session',12),sessions.revokePushSession);
R('post',p+'/notifications/register-device',userAuth,distributedRateLimit('push_register',30),h.registerPush);R('delete',p+'/notifications/unregister-device',userAuth,distributedRateLimit('push_register',30),h.unregisterPush);
R('get',p+'/realtime/config',userAuth,(req,res)=>{res.set('Cache-Control','no-store');const key=process.env.PUSHER_KEY??'',cluster=process.env.PUSHER_CLUSTER??'';const enabled=process.env.PUSHER_ENABLED==='true'&&!!process.env.PUSHER_APP_ID&&!!process.env.PUSHER_SECRET&&/^[A-Za-z0-9_-]{5,120}$/.test(key)&&/^[a-z0-9-]{2,20}$/.test(cluster);res.json(enabled?{enabled:true,key,cluster}:{enabled:false});});
R('post',p+'/realtime/auth',userAuth,distributedRateLimit('realtime_auth',120),h.pusherAuth);
R('get',p+'/jobs/dispatch',dispatch);R('get',p+'/jobs/offline',offlineSweep);
registerConsumerRoutes(R,{subscriptions,distributedRateLimit,invalidating,invalidateUser,validateMembership,validateDeviceAccess,validateAlertDetail});
app.use((req,res,next)=>next(httpError('NOT_FOUND',404)));app.use(errorHandler);
export default app;
