/** Optional operator-assisted real buoy acceptance. Never imported by offline tests. */
import {createInterface} from 'node:readline/promises';
import {stdin,stdout} from 'node:process';

const {BG_HARDWARE_API:base,BG_HARDWARE_DEVICE_ID:id,
 BG_HARDWARE_USER_TOKEN:token,BG_HARDWARE_QR_CREDENTIAL:credential}=process.env;
if(process.env.BG_HARDWARE_ACK!=='DEDICATED_TEST_DEVICE'||!base||!id||!token||!credential)
 throw new Error('Require an explicitly acknowledged dedicated hardware test device and test account');
const url=new URL(base);
if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||
 !/^[A-Za-z0-9_-]{1,80}$/.test(id)||!/^[A-Za-z0-9_-]{32,128}$/.test(credential))
 throw new Error('Invalid HTTPS endpoint, device ID or QR credential');
const path='/api/v1/devices/'+encodeURIComponent(id);
const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
async function call(method,suffix,body){
 const r=await fetch(new URL(path+suffix,url),{method,headers,
  body:body===undefined?undefined:JSON.stringify(body)});
 const data=await r.json();
 if(!r.ok)throw new Error('Hardware API '+method+' '+suffix+' returned HTTP '+r.status+
  ' '+(data?.error?.code??'UNKNOWN'));
 return data;
}
const prompt=createInterface({input:stdin,output:stdout});
try{
 console.log('Use only a dedicated unowned test buoy. Observe physical LED/serial and LTE diagnostics.');
 await prompt.question('Physically press RESET on that buoy, wait for its cloud-ready indication, then press Enter: ');
 const intent=await call('POST','/pair-intents',{qrCredential:credential});
 if(intent.protocol!==3||intent.deviceId!==id||intent.state!=='WAITING_FOR_PAIR')
  throw new Error('Unexpected QR v3 intent response');
 console.log('Intent accepted. Verify the physical buoy is waiting, then press its separate PAIR button.');
 await prompt.question('After pressing physical PAIR, press Enter to poll ownership: ');
 const deadline=Date.now()+90000;
 let status;
 do{
  status=await call('GET','/pair-intents/'+encodeURIComponent(intent.intentId));
  if(status.state==='CONFIRMED')break;
  if(!['WAITING_FOR_PAIR','PENDING'].includes(status.state))
   throw new Error('Hardware pairing ended in '+status.state);
  await new Promise(done=>setTimeout(done,2000));
 }while(Date.now()<deadline);
 if(status?.state!=='CONFIRMED')throw new Error('Timed out waiting for device confirmation');
 const device=await call('GET','');
 if(device.access!=='OWNER'||device.id!==id)throw new Error('Owner readback did not match test device');
 console.log('PASS: real device confirmed QR v3 ownership over the configured HTTPS endpoint.');
 console.log('Still verify wrong CA/hostname rejection, secure flash, power-cycle persistence and native scanner separately.');
}finally{prompt.close()}
