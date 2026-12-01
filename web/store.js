import { firebaseConfig } from './config.js';
const mod = firebaseConfig ? await import('./store-firebase.js') : await import('./store-local.js');
export const db = mod.db;
export const auth = mod.auth;
