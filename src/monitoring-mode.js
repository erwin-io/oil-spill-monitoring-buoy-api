/** Staged POC cutover. Never silently turn legacy ownership into a subscription. */
export const publicMonitoring=()=>process.env.BLUEGUARD_PUBLIC_MONITORING==='true';
