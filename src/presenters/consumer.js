import {presentReading,binaryOilLabel} from '../oil-status.js';

const labels={
 NO_OIL_DETECTED:'No oil detected',
 POSSIBLE_OIL:'Possible oil detected',
 OIL_CHECK_RETEST:'Oil check: retest needed',
 OIL_CHECK_UNVERIFIED:'Oil check: not verified',
 AWAITING_READING:'Awaiting oil check'
};
const reasons={
 SPECTRUM_OUTSIDE_TRAINING_RANGE:"Reading outside the model's training range",
 LOW_MODEL_CONFIDENCE:'Model confidence too low',
 MODEL_INPUT_INVALID:'Invalid model input',
 SENSOR_ERROR:'Sensor error',
 SATURATED:'Sensor signal saturated',
 MODEL_NOT_VALIDATED:'Oil detection model not independently validated',
 FILL_NOT_VERIFIED:'Sample fill not verified',
 UV_STATE_NOT_VERIFIED:'UV state not verified'
};
export const readingResults=Object.keys(labels).filter(x=>x!=='AWAITING_READING');
export function resultFor(classification){
 if(readingResults.includes(classification))return classification;
 if(classification==='NORMAL')return 'NO_OIL_DETECTED';
 if(['PETROLEUM','PETROLEUM_OIL'].includes(classification))return 'POSSIBLE_OIL';
 if(classification==='INTERFERENCE')return 'OIL_CHECK_RETEST';
 return 'OIL_CHECK_UNVERIFIED';
}
export function readingView(record,buoyId,buoyName){
 const reading=presentReading(record);
 const result=resultFor(reading.classification);
 const flags=Array.isArray(reading.qualityFlags)?reading.qualityFlags:[];
 const reason=Object.keys(reasons).find(flag=>flags.includes(flag));
 const signal=reading.schemaVersion===7&&['OIL_LIKE_SIGNAL','NO_OIL_LIKE_SIGNAL'].includes(reading.oilSignal)?reading.oilSignal:null;
 return {id:record.id,buoyId,buoyName:buoyName??buoyId,result,resultLabel:binaryOilLabel(signal)??labels[result],
  reason:reason?reasons[reason]:null,measuredAt:reading.measuredAt??null,receivedAt:reading.receivedAt??null,
  oilSignal:signal,experimental:reading.schemaVersion===7};
}
export function connectivity(device,now=Date.now()){
 if(device.status==='DISABLED')return 'DISABLED';
 const last=Date.parse(device.lastSeenAt??'');
 if(!Number.isFinite(last))return 'NEVER_SEEN';
 const configured=Number(process.env.OFFLINE_MINUTES);
 const age=(Number.isFinite(configured)&&configured>0?configured:60)*60000;
 return now>=last&&now-last<age?'ONLINE':'OFFLINE';
}
export function buoyView(device,access){
 const result=device.latestMeasurementId||device.latestClassification?resultFor(device.latestClassification):'AWAITING_READING';
 const signal=device.latestMeasurementSchema===7&&binaryOilLabel(device.latestOilSignal)?device.latestOilSignal:null;
 return {id:device.id,name:device.name??device.id,status:device.status??null,connectivity:connectivity(device),access,
  lastSeenAt:device.lastSeenAt??null,latestReading:{id:device.latestMeasurementId??null,result,
   resultLabel:binaryOilLabel(signal)??labels[result],oilSignal:signal,experimental:device.latestMeasurementSchema===7,measuredAt:device.lastMeasurementAt??null},
  batteryPercent:device.batteryPercent??null,signalStrengthDbm:device.signalStrengthDbm??null};
}
