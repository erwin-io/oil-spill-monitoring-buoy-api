import {createHash} from 'node:crypto';
import {FieldPath} from 'firebase-admin/firestore';
import {httpError} from '../domain.js';
import {accessibleDeviceAccess,requireAccess} from '../access.js';
import {deviceSummary} from './device-summary.js';
import {readingView,buoyView,readingResults} from '../presenters/consumer.js';

const MAX_BUOYS=100;
const ID=/^[A-Za-z0-9_-]{1,80}$/;
const fail=(code,message,status=400)=>{throw httpError(code,status,message)};
const validId=(id)=>typeof id==='string'&&ID.test(id);
const desc=(a,b)=>a===b?0:a>b?-1:1;
const dateBoundary=(value)=>{
 if(value===undefined)return null;
 if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value)||
    !Number.isFinite(Date.parse(value))||new Date(value).toISOString().replace('.000Z','Z')!==value)
  fail('INVALID_DATE','Use a UTC timestamp with whole seconds, for example 2026-12-12T00:00:00Z.');
 // Prefix includes both firmware whole seconds and server milliseconds.
 return value.slice(0,-1);
};
function pageSize(value,defaultSize,max){
 if(value===undefined)return defaultSize;
 if(typeof value!=='string'||!/^\d{1,3}$/.test(value)||Number(value)<1||Number(value)>max)
  fail('INVALID_LIMIT','Limit must be between 1 and '+max+'.');
 return Number(value);
}
export function readingOptions(query={}){
 for(const key of Object.keys(query))if(!['buoyId','order','from','to','result','cursor','limit'].includes(key))
  fail('INVALID_FILTER','Unknown reading filter.');
 const order=query.order??'receivedAt';
 if(!['receivedAt','measuredAt'].includes(order))fail('INVALID_READING_ORDER','Order must be receivedAt or measuredAt.');
 const buoyId=query.buoyId??null;
 if(buoyId!==null&&!validId(buoyId))fail('INVALID_DEVICE_ID','Invalid buoy ID.');
 const result=query.result??null;
 if(result!==null&&!readingResults.includes(result))fail('INVALID_RESULT','Unknown oil-check result.');
 const from=dateBoundary(query.from),to=dateBoundary(query.to);
 if(from&&to&&from>=to)fail('INVALID_DATE_RANGE','From must precede to.');
 return {order,buoyId,result,from,to,limit:pageSize(query.limit,20,50),cursor:query.cursor};
}
function scopeKey(user,ids,options){
 return createHash('sha256').update(JSON.stringify([user.uid,ids,options.order,options.buoyId,options.result,options.from,options.to])).digest('hex');
}
export function encodeCursor(scope,row){
 return Buffer.from(JSON.stringify({v:1,scope,time:row.time,buoyId:row.buoyId,id:row.id})).toString('base64url');
}
export function decodeCursor(value,scope,ids,options){
 if(value===undefined)return null;
 try{
  if(typeof value!=='string'||value.length>1024||!(/^[A-Za-z0-9_-]+$/).test(value))throw Error();
  const c=JSON.parse(Buffer.from(value,'base64url').toString('utf8'));
  if(c.v!==1||c.scope!==scope||!ids.includes(c.buoyId)||!validId(c.id)||
    !(typeof c.time==='string'&&c.time.length<=40&&Number.isFinite(Date.parse(c.time))||
      c.time===null&&options.order==='measuredAt'&&!options.from&&!options.to))throw Error();
  return c;
 }catch{fail('INVALID_CURSOR','Cursor is invalid or the filters or subscriptions have changed. Start again.');}
}
export function compareRows(a,b){
 // Match Firestore descending string order, with explicitly null time last.
 return (a.time===null?b.time===null?0:1:b.time===null?-1:desc(a.time,b.time))||
  desc(a.buoyId,b.buoyId)||desc(a.id,b.id);
}
async function membership(db,user,selected=null){
 if(selected)return [{id:selected,access:await requireAccess(db,user,selected)}];
 const rows=await accessibleDeviceAccess(db,user);
 return rows.sort((a,b)=>a.id===b.id?0:a.id<b.id?-1:1);
}
function bounded(rows){
 if(rows.length>MAX_BUOYS)fail('TOO_MANY_BUOYS','Select a buoy to read its logs. The combined view supports up to 100 buoys.',422);
}
async function batches(items,fn){
 const output=[];
 for(let i=0;i<items.length;i+=10)output.push(...await Promise.all(items.slice(i,i+10).map(fn)));
 return output;
}
async function summaries(db,rows){
 const output=await batches(rows,async ({id,access})=>{
  const doc=await db.collection('devices').doc(id).get();
  return doc.exists?buoyView(await deviceSummary(doc),access):null;
 });
 return output.filter(Boolean);
}
export async function listBuoys(db,user,query,onMembership=()=>{}){
 const rows=await membership(db,user);
 onMembership(rows.map(row=>row.id));
 const limit=pageSize(query.limit,30,100);
 const index=query.cursor===undefined?-1:rows.findIndex(x=>x.id===query.cursor);
 if(query.cursor!==undefined&&index<0)fail('INVALID_CURSOR','Unknown buoy cursor.');
 const page=rows.slice(index+1,index+1+limit);
 return {items:await summaries(db,page),nextCursor:rows.length>index+1+limit?page.at(-1).id:null};
}
export async function getBuoy(db,user,id){
 if(!validId(id))fail('INVALID_DEVICE_ID','Invalid buoy ID.');
 const rows=await membership(db,user,id);
 const items=await summaries(db,rows);
 if(!items.length)fail('NOT_FOUND','Buoy not found.',404);
 return items[0];
}
async function readingPage(db,user,rows,options,names){
 bounded(rows);
 const ids=rows.map(x=>x.id);
 const scope=scopeKey(user,ids,options);
 const cursor=decodeCursor(options.cursor,scope,ids,options);
 const pages=await batches(ids,async buoyId=>{
  let q=db.collection('devices').doc(buoyId).collection('measurements');
  if(options.from)q=q.where(options.order,'>=',options.from);
  if(options.to)q=q.where(options.order,'<',options.to);
  q=q.orderBy(options.order,'desc').orderBy(FieldPath.documentId(),'desc');
  if(cursor){
   // At equal time, larger buoy IDs have already been emitted. Smaller
   // buoy IDs may still have records at that time.
   if(buoyId===cursor.buoyId)q=q.startAfter(cursor.time,cursor.id);
   else if(buoyId>cursor.buoyId)q=q.startAfter(cursor.time);
   else q=q.startAt(cursor.time);
  }
  const snapshot=await q.limit(options.limit+1).get();
  return snapshot.docs.map(doc=>({id:doc.id,buoyId,time:doc.data()[options.order]??null,
   record:{...doc.data(),id:doc.id}}));
 });
 const merged=pages.flat().sort(compareRows);
 // The scan window is bounded even when a requested result is very rare.
 // Advance over examined rows, not only matches, to avoid skipping or looping.
 const scanned=merged.slice(0,options.limit);
 const items=scanned.map(row=>readingView(row.record,row.buoyId,names.get(row.buoyId)))
  .filter(row=>!options.result||row.result===options.result);
 return {items,nextCursor:merged.length>options.limit?encodeCursor(scope,scanned.at(-1)):null,
  order:options.order};
}
export async function listReadings(db,user,query,onMembership=()=>{}){
 const options=readingOptions(query);
 const rows=await membership(db,user,options.buoyId);
 onMembership(rows.map(row=>row.id));
 bounded(rows);
 const names=new Map(await batches(rows,async ({id})=>{
  const doc=await db.collection('devices').doc(id).get();
  return [id,doc.data()?.name??id];
 }));
 return readingPage(db,user,rows,options,names);
}
export async function readingDetail(db,user,buoyId,id,technical=false){
 if(!validId(buoyId)||!validId(id))fail('INVALID_ID','Invalid buoy or reading ID.');
 await requireAccess(db,user,buoyId);
 const device=db.collection('devices').doc(buoyId);
 const [buoy,doc]=await Promise.all([device.get(),device.collection('measurements').doc(id).get()]);
 if(!doc.exists||!buoy.exists)fail('NOT_FOUND','Reading not found.',404);
 const record={...doc.data(),id:doc.id};
 const reading=readingView(record,buoyId,buoy.data().name);
 if(!technical)return reading;
 // Explicit allowlist: no credentials, digest or internal transport metadata.
 const fields=['schemaVersion','sensor','excitationMode','opticalProfile','uvOn','repeatCount','qualityFlags',
  'spectral','totalFluorescence','confidence','firmwareVersion','modelVersion','calibrationVersion','diagnostics','source'];
 const details=Object.fromEntries(fields.filter(key=>record[key]!==undefined).map(key=>[key,record[key]]));
 if(record.schemaVersion===7){delete details.confidence;delete details.totalFluorescence;}
 return {...reading,technical:details};
}
export async function dashboard(db,user,onMembership=()=>{}){
 const rows=await membership(db,user);
 onMembership(rows.map(row=>row.id));
 bounded(rows);
 const buoys=await summaries(db,rows);
 const names=new Map(buoys.map(b=>[b.id,b.name]));
 const [recent,counts]=await Promise.all([
  readingPage(db,user,rows,readingOptions({limit:'5',order:'measuredAt'}),names),
  batches(rows,({id})=>db.collection('alerts').where('deviceId','==',id).where('status','==','OPEN').count().get())
 ]);
 return {buoys,buoyCount:buoys.length,openAlertCount:counts.reduce((n,c)=>n+c.data().count,0),recentReadings:recent.items,
  readingOrder:recent.order};
}
