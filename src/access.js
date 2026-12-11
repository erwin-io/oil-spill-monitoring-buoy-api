import {httpError} from './domain.js';
import {publicMonitoring} from './monitoring-mode.js';
import {subscriptionRef} from './subscriptions.js';

// Ownership and accepted viewer grants are the only customer access sources.
export async function accessLevel(db,user,id,tx=null){
 const ref=db.collection('devices').doc(id),device=await (tx?tx.get(ref):ref.get());
 if(!device.exists)return 'NONE';
 if(publicMonitoring()){
  if(!user?.uid)return 'NONE';
  const sub=subscriptionRef(db,user.uid,id);
  return (await (tx?tx.get(sub):sub.get())).exists?'VIEWER':'NONE';
 }
 if(device.data().ownerUid){
  if(device.data().ownerUid===user?.uid)return 'OWNER';
  if(!user?.uid)return 'NONE';
  const viewerRef=ref.collection('viewers').doc(user.uid);
  const viewer=await (tx?tx.get(viewerRef):viewerRef.get());
  return viewer.exists&&viewer.data().status==='ACTIVE'&&viewer.data().invitedBy===device.data().ownerUid?'VIEWER':'NONE';
 }
 return 'NONE';
}
export async function requireAccess(db,user,id,kind='READ',tx=null){
 const level=await accessLevel(db,user,id,tx);
 const permitted=kind==='READ'?level!=='NONE':kind==='OWNER'?level==='OWNER':
  level==='OWNER';
 if(!permitted)throw httpError('FORBIDDEN',403);
 return level;
}

export async function accessibleDeviceAccess(db,user){
 if(publicMonitoring()){
  const subscriptions=await db.collection('users').doc(user.uid).collection('monitoredDevices').get();
  const devices=await Promise.all(subscriptions.docs.map(async sub=>({id:sub.id,access:await accessLevel(db,user,sub.id)})));
  return devices.filter(item=>item.access!=='NONE');
 }
 const ids=new Set();
 // These two independent identity-scoped Firestore reads were sequential.
 // Read them concurrently while still verifying each candidate below.
 const [owned,shared]=await Promise.all([
  db.collection('devices').where('ownerUid','==',user.uid).get(),
  db.collection('users').doc(user.uid).collection('sharedDevices').get()
 ]);
 for(const doc of owned.docs)ids.add(doc.id);
 for(const doc of shared.docs)ids.add(doc.id);
 const verified=await Promise.all([...ids].map(async id=>({id,access:await accessLevel(db,user,id)})));
 return verified.filter(item=>item.access!=='NONE');
}
export async function accessibleDeviceIds(db,user){
 return (await accessibleDeviceAccess(db,user)).map(item=>item.id);
}
