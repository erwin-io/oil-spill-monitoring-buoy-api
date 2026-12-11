/** Public monitoring is the production default. Local/preview tests opt in.
 * An explicit false remains an emergency rollback, without data migration.
 */
export function publicMonitoring(env=process.env){
 const flag=env.BLUEGUARD_PUBLIC_MONITORING;
 if(flag==='true')return true;
 if(flag!==undefined&&flag!=='')return false;
 return env.VERCEL_ENV==='production'||env.VERCEL_TARGET_ENV==='production';
}
