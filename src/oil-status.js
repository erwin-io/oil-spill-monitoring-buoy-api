// Canonical consumer oil-check states. V7 is a pilot, not a validated detector.
const retestFlags=new Set(['SPECTRUM_OUTSIDE_TRAINING_RANGE','LOW_MODEL_CONFIDENCE','MODEL_INPUT_INVALID','SENSOR_ERROR','SATURATED']);
export function pilotOilStatus(flags=[],reported){
 return reported==='OIL_CHECK_RETEST'||(Array.isArray(flags)&&flags.some(flag=>retestFlags.has(flag)))
  ?'OIL_CHECK_RETEST':'OIL_CHECK_UNVERIFIED';
}
export function oilCheckLabel(status){
 return status==='OIL_CHECK_RETEST'?'Oil check: retest needed':'Oil check: not verified';
}
export function presentReading(record){
 if(record.schemaVersion!==7)return record;
 const classification=pilotOilStatus(record.qualityFlags,record.classification);
 // Old reports and hashes remain intact in Firestore. Only the read view
 // translates old wire codes; never infer a signal from old spectral counts.
 const {reportedClassification,...rest}=record;
 return {...rest,classification,oilCheckLabel:oilCheckLabel(classification),
  ...(reportedClassification!==undefined?{reportedClassification:
   ['NORMAL','PETROLEUM_OIL','INTERFERENCE','INCONCLUSIVE'].includes(reportedClassification)
    ?pilotOilStatus(record.qualityFlags,classification):pilotOilStatus(record.qualityFlags,reportedClassification)}:{})};
}
export function binaryOilLabel(signal){
 return signal==='OIL_LIKE_SIGNAL'?'OIL':signal==='NO_OIL_LIKE_SIGNAL'?'NO OIL':null;
}
export function presentDevice(device,latest){
 if(device.latestMeasurementSchema!==7||!device.latestClassification)return device;
 const flags=device.latestQualityFlags??(latest?.schemaVersion===7?latest.qualityFlags:undefined);
 const classification=pilotOilStatus(flags,device.latestClassification);
 const candidate=device.latestOilSignal===undefined?latest?.oilSignal:device.latestOilSignal;
 const latestOilSignal=binaryOilLabel(candidate)?candidate:null;
 return {...device,latestClassification:classification,latestOilCheckLabel:oilCheckLabel(classification),latestOilSignal,
  ...(flags?{latestQualityFlags:flags}:{})};
}
export function readingOrder(value,fallback){
 if(value===undefined)return fallback;
 if(value==='measuredAt'||value==='receivedAt')return value;
 return null;
}
