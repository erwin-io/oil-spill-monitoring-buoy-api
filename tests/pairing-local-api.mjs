/** Pairing-only Express composition for offline acceptance. Never imported by src/app.js. */
import express from 'express';
import {timingSafeEqual} from 'node:crypto';
import {localPairing} from './pairing-memory.js';

const equal=(a,b)=>{
 const x=Buffer.from(a??''),y=Buffer.from(b??'');
 return x.length===y.length&&timingSafeEqual(x,y);
};
export function createLocalApi(){
 const fixture=localPairing();
 const trace={lastChallenge:null};
 const tokens=Object.fromEntries(Object.values(fixture.users).map(uid=>[uid,uid+'_test_token']));
 const app=express();app.use(express.json({limit:'8kb'}));
 app.use((req,res,next)=>{res.set('Cache-Control','no-store');next()});
 app.use((req,res,next)=>{
  if(req.headers.origin==='http://127.0.0.1:8181'){
   res.set('Access-Control-Allow-Origin',req.headers.origin);
   res.set('Access-Control-Allow-Headers','authorization,content-type');
   res.set('Access-Control-Allow-Methods','GET,POST,DELETE,OPTIONS');
  }
  if(req.method==='OPTIONS')return res.sendStatus(204);
  next();
 });
 const user=(req,res,next)=>{
  const token=(req.get('authorization')??'').replace(/^Bearer /,'');
  const uid=Object.keys(tokens).find(key=>equal(tokens[key],token));
  if(!uid)return res.status(401).json({error:{code:'AUTH_REQUIRED'}});
  req.uid=uid;next();
 };
 const device=(req,res,next)=>{
  if(req.get('x-device-id')!==fixture.deviceId||!equal(req.get('x-device-key'),fixture.deviceKey))
   return res.status(401).json({error:{code:'DEVICE_AUTH_FAILED'}});
  next();
 };
 const route=(handler,code)=>async(req,res,next)=>{
  try{const value=await handler(req);res.status(code??(req.method==='POST'?201:200)).json(value)}catch(e){next(e)}
 };
 const v='/api/v1';
 app.post(v+'/device/pairing-reset',device,route(req=>{
  if(req.body?.protocol!==3||Object.keys(req.body).length!==1)throw {code:'VALIDATION_ERROR',status:422};
  return fixture.pairing.reset(fixture.deviceId)}));
 app.post(v+'/device/pairing-challenges',device,route(async req=>{
  if(req.body?.protocol!==3||Object.keys(req.body).length!==1)throw {code:'VALIDATION_ERROR',status:422};
  trace.lastChallenge=await fixture.pairing.challenge(fixture.deviceId);
  return trace.lastChallenge}));
 app.post(v+'/device/pairing-confirmations',device,route(async req=>{
  if(req.body?.protocol!==3||Object.keys(req.body).sort().join('|')!=='challengeId|intentId|nonce|protocol')
   throw {code:'VALIDATION_ERROR',status:422};
  const out=await fixture.pairing.confirm(fixture.deviceId,req.body);
  return {protocol:3,deviceId:out.deviceId,intentId:out.intentId,challengeId:req.body.challengeId,state:out.state};
 },200));
 app.post(v+'/devices/:id/pair-intents',user,route(req=>fixture.pairing.request(req.params.id,req.uid,req.body?.qrCredential)));
 app.get(v+'/devices/:id/pair-intents/:intent',user,route(req=>fixture.pairing.status(req.params.id,req.uid,req.params.intent)));
 app.delete(v+'/devices/:id/pair-intents/:intent',user,route(req=>fixture.pairing.cancel(req.params.id,req.uid,req.params.intent)));
 app.delete(v+'/devices/:id/ownership',user,route(req=>fixture.pairing.release(req.params.id,req.uid)));
 app.use((error,req,res,next)=>res.status(error.status??500).json({error:{code:error.code??'INTERNAL_ERROR'}}));
 return {app,fixture,tokens,trace};
}
