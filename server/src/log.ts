import { CONFIG } from './config';
export const log = (...a: unknown[]) => { if (CONFIG.log) console.log(new Date().toISOString().slice(11, 23), ...a); };
