/** One-command offline pairing acceptance; no production app or credentials. */
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join,resolve,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createLocalApi} from '../tests/pairing-local-api.mjs';

const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
const project=resolve(root,'..');
const sibling=(shortName,repositoryName)=>{
 const options=[join(project,shortName),join(project,repositoryName)];
 const found=options.find(p=>existsSync(join(p,'package.json'))||existsSync(join(p,'firmware-manifest.json')));
 if(!found)throw new Error('Missing sibling repository: '+repositoryName);
 return found;
};
const appRoot=sibling('app','oil-spill-monitoring-buoy-app');
const deviceRoot=sibling('device','oil-spill-monitoring-buoy-device');
const reports=join(root,'tests','.test-output');
const steps=[];let simulator,apiServer,webServer,browser;
// Never pass a developer's real cloud credentials into offline child processes.
const isolatedEnv=Object.fromEntries(Object.entries(process.env).filter(([name])=>
 !/^(FIREBASE_|GOOGLE_|GCLOUD_|DEVICE_KEY_PEPPER$|VERCEL_|BG_TEST_FIREBASE_|BG_EXTERNAL_)/i.test(name)));
isolatedEnv.NODE_ENV='test';
const log=(name,ok,detail='')=>{steps.push({name,ok,detail});console.log((ok?'PASS ':'FAIL ')+name+(detail?' — '+detail:''))};
async function attempt(name,action){
 try{await action();log(name,true);return true}
 catch(error){log(name,false,error?.message??String(error));return false}
}
async function processRun(command,args,cwd){
 return new Promise((resolveRun,reject)=>{
  const p=spawn(command,args,{cwd,stdio:'inherit',shell:false,env:isolatedEnv});
  p.on('error',reject);p.on('exit',code=>code===0?resolveRun():reject(new Error(command+' returned '+code)));
 });
}
const listen=(server,port)=>new Promise((resolveListen,reject)=>{
 server.once('error',reject);server.listen(port,'127.0.0.1',()=>resolveListen(server.address().port));
});
const close=server=>new Promise(done=>server?server.close(()=>done()):done());
const request=async(url,method='GET',body,headers={})=>{
 const response=await fetch(url,{method,headers:{'Content-Type':'application/json',...headers},
  body:body===undefined?undefined:JSON.stringify(body)});
 const raw=await response.text();
 if(!response.headers.get('content-type')?.includes('application/json'))
  return {status:response.status,body:null};
 try{return {status:response.status,body:JSON.parse(raw)}}
 catch{throw new Error('Expected JSON from '+method+' '+new URL(url).pathname+'; HTTP '+response.status)}
};
const check=(condition,message)=>{if(!condition)throw new Error(message)};
async function main(){
 await mkdir(reports,{recursive:true});
 const python=process.env.BG_PYTHON||'python';
 await processRun(process.execPath,['--version'],root);
 await processRun(python,['--version'],root);
 log('Local Node and Python prerequisites',true);
 await attempt('API QR v3 unit tests',()=>processRun(process.execPath,['--test','tests/pairing-v3.test.js'],root));
 await attempt('Actual firmware pairing unit tests',()=>processRun(python,['-m','unittest','tests.test_pairing_v3'],deviceRoot));
 await attempt('Existing API regression suite',async()=>processRun(process.execPath,
  ['--test',...(await readdir(join(root,'tests'))).filter(x=>x.endsWith('.test.js')).map(x=>'tests/'+x)],root));
 await attempt('Existing Ionic regression suite',async()=>processRun(process.execPath,
  ['--test',...(await readdir(join(appRoot,'tests'))).filter(x=>x.endsWith('.test.mjs')).map(x=>'tests/'+x)],appRoot));
 await attempt('Existing firmware regression suite',()=>processRun(python,['-m','unittest','discover','-s','tests'],deviceRoot));
 const cli=join(appRoot,'node_modules','@angular','cli','bin','ng.js');
 const built=await attempt('Actual Ionic Add Device acceptance build',()=>
  processRun(process.execPath,[cli,'build','app','--configuration','pairing-test'],appRoot));
 let chromium;
 try{({chromium}=await import('../tests/pairing-e2e/node_modules/playwright/index.mjs'))}
 catch(error){log('Playwright and Chromium prerequisite',false,
  'Install tests/pairing-e2e dependencies and Chromium once before offline runs.');return}
 if(!existsSync(chromium.executablePath())){
  log('Playwright and Chromium prerequisite',false,'Pinned Chromium executable is missing.');return
 }
 log('Playwright and Chromium prerequisite',true);
 if(!built)return;
 const {app,fixture,tokens,trace}=createLocalApi();
 apiServer=app.listen(0,'127.0.0.1');
 await new Promise(done=>apiServer.once('listening',done));
 const api='http://127.0.0.1:'+apiServer.address().port;
 const staticRoot=join(appRoot,'www');
 webServer=createServer(async(req,res)=>{
  try{
   const path=resolve(staticRoot,'.'+decodeURIComponent(req.url.split('?')[0]));
   if(!path.startsWith(staticRoot+String.fromCharCode(92))&&path!==staticRoot){res.writeHead(403).end();return}
   const file=path===staticRoot?join(staticRoot,'index.html'):path;
   const type={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.json':'application/json'}[extname(file)]??'application/octet-stream';
   const bytes=await readFile(file);res.writeHead(200,{'Content-Type':type});res.end(bytes);
  }catch{res.writeHead(404).end()}
 });
 await listen(webServer,8181);
 const simPort=8182;
 simulator=spawn(python,[join(deviceRoot,'tools','pairing_simulator.py')],{
  cwd:deviceRoot,stdio:'ignore',env:{...isolatedEnv,BG_LOCAL_API:api,
   BG_LOCAL_DEVICE_ID:fixture.deviceId,BG_LOCAL_DEVICE_KEY:fixture.deviceKey,
   BG_LOCAL_SIM_PORT:String(simPort)}});
 const sim='http://127.0.0.1:'+simPort;
 let ready=false;
 for(let i=0;i<40;i++){
  try{if((await fetch(sim+'/health')).ok){ready=true;break}}catch{}
  await new Promise(done=>setTimeout(done,100));
 }
 check(ready,'Firmware simulator failed to start');
 const deviceHeaders={'X-Device-ID':fixture.deviceId,'X-Device-Key':fixture.deviceKey};
 const userHeaders=uid=>({Authorization:'Bearer '+tokens[uid]});
 const path='/api/v1/devices/'+fixture.deviceId;
 const qr={v:3,deviceId:fixture.deviceId,credential:fixture.qrCredential};
 const pairIntent=(uid,payload)=>request(api+path+'/pair-intents','POST',payload,userHeaders(uid));
 check((await pairIntent(fixture.users.owner,{qrCredential:qr.credential})).body.error.code==='PHYSICAL_RESET_REQUIRED','Reset required');
 check((await pairIntent(fixture.users.owner,{})).status===422,'Public ID rejected');
 check((await request(api+path+'/pair-intents','POST',{qrCredential:qr.credential})).status===401,'Auth required');
 check((await request(api+'/api/v1/devices/'+fixture.deviceId+'/claims','POST',{},userHeaders(fixture.users.owner))).status===404,'Legacy route disabled');
 check((await request(api+'/api/v1/device/pairing-reset','POST',{protocol:3})).status===401,'Device auth required');
 check((await request(sim+'/button/pair','POST',{})).body.state==='IDLE','PAIR without RESET rejected');
 log('Reset, private credential, authentication and legacy bypass checks',true);
 check((await request(sim+'/button/reset','POST',{})).body.state==='RESET_READY','Physical reset not accepted');
 check((await pairIntent(fixture.users.owner,{qrCredential:'Z'.repeat(43)})).status===403,'Wrong QR accepted');
 const rivals=await Promise.all([pairIntent(fixture.users.owner,{qrCredential:qr.credential}),
  pairIntent(fixture.users.other,{qrCredential:qr.credential})]);
 check(rivals.filter(r=>r.status===201).length===1,'Concurrent pairing requests selected multiple candidates');
 const candidate=rivals[0].status===201?fixture.users.owner:fixture.users.other;
 const current=rivals.find(r=>r.status===201).body;
 check(fixture.snapshot().device.ownerUid===null,'Ownership assigned before PAIR');
 await request(api+path+'/pair-intents/'+current.intentId,'DELETE',undefined,userHeaders(candidate));
 await request(sim+'/button/reset','POST',{});
 log('Atomic competing candidates and no early ownership',true);
 const expiryIntent=await pairIntent(fixture.users.owner,{qrCredential:qr.credential});
 check(expiryIntent.status===201,'Expiry fixture intent failed');
 fixture.clock.advance(300001);
 await request(sim+'/advance','POST',{ms:300001});
 check((await request(sim+'/button/pair','POST',{})).body.state==='EXPIRED','Expired reset permitted PAIR');
 const expired=await request(api+path+'/pair-intents/'+expiryIntent.body.intentId,'GET',undefined,userHeaders(fixture.users.owner));
 check(expired.body.state==='EXPIRED','API failed to expire intent');
 await request(sim+'/button/reset','POST',{});
 log('Virtual-clock expiration in API and firmware',true);
 browser=await chromium.launch({headless:true});
 const page=await browser.newPage();
 await page.addInitScript(value=>{window.__blueguardFixture=value},{api,token:tokens[fixture.users.owner],uid:fixture.users.owner});
 await page.goto('http://127.0.0.1:8181/');
 await page.getByLabel('Private QR payload').fill(JSON.stringify(qr));
 await page.getByRole('button',{name:'Use QR payload'}).click();
 await page.getByText('Press PAIR on your BlueGuard Buoy').waitFor();
 check(fixture.snapshot().device.ownerUid===null,'Browser intent assigned ownership');
 const deviceState=await request(sim+'/button/pair','POST',{});
 check(deviceState.body.state==='CONFIRMED','Firmware state machine did not confirm');
 const replay=await request(api+'/api/v1/device/pairing-confirmations','POST',
  {protocol:3,intentId:trace.lastChallenge.intentId,challengeId:trace.lastChallenge.challengeId,
   nonce:trace.lastChallenge.nonce},deviceHeaders);
 check(replay.status===409,'Replayed nonce accepted');
 await page.getByText('Device Connected Successfully').waitFor({timeout:10000});
 check(fixture.snapshot().device.ownerUid===fixture.users.owner,'Authoritative owner mismatch');
 log('Headless Ionic browser, firmware state machine and nonce replay rejection',true);
 await request(sim+'/button/reset','POST',{});
 check(fixture.snapshot().device.ownerUid===fixture.users.owner,'Reset took over owned device');
 check((await pairIntent(fixture.users.other,{qrCredential:qr.credential})).status===409,'Unauthorized takeover');
 fixture.invite(fixture.users.other);
 check(fixture.snapshot().device.ownerUid===fixture.users.owner,'Viewer became owner');
 check((await request(api+path+'/ownership','DELETE',undefined,userHeaders(fixture.users.other))).status===403,'Unauthorized release');
 check((await request(api+path+'/ownership','DELETE',undefined,userHeaders(fixture.users.owner))).status===200,'Authorized release failed');
 await request(sim+'/button/reset','POST',{});
 const newIntent=await pairIntent(fixture.users.other,{qrCredential:qr.credential});
 check(newIntent.status===201,'New owner could not request after release/reset');
 check((await request(sim+'/button/pair','POST',{})).body.state==='CONFIRMED','New owner was not confirmed');
 check(fixture.snapshot().device.ownerUid===fixture.users.other,'Second owner mismatch');
 log('Ownership persistence, viewer separation, release and new owner',true);
}
try{await main()}catch(error){log('Offline acceptance',false,error?.message??String(error))}
finally{
 try{await browser?.close()}catch{}
 simulator?.kill();
 await Promise.all([close(apiServer),close(webServer)]);
 const success=steps.length>0&&steps.every(s=>s.ok);
 const report=['# BlueGuard QR v3 offline pairing test','',
  'Executed: '+new Date().toISOString(),'Result: '+(success?'PASS':'FAIL'),'','| Check | Result | Detail |','|---|---|---|',
  ...steps.map(s=>`| ${s.name} | ${s.ok?'PASS':'FAIL'} | ${s.detail.replaceAll('|','/')} |`),'',
  'Scope: local API pairing composition, Ionic browser, CPython firmware simulator. Cloud credential environment variables are stripped from child processes; no Firebase connection is used.','',
  'Firestore transactions, TLS, ESP32 GPIO, A7670C LTE and native camera remain external acceptance.'].join('\n');
 await writeFile(join(reports,'pairing-report.md'),report+'\n');
 console.log(report);
 process.exitCode=success?0:1;
}
