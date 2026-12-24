import { createMaigSupabaseClient, createMaigAuthItineraryService } from './supabase.js';

const url = import.meta.env.VITE_MAIG_SUPABASE_URL;
const key = import.meta.env.VITE_MAIG_PUBLISHABLE_KEY;

export const client = url && key ? createMaigSupabaseClient(url, key) : null;
const auth = client && createMaigAuthItineraryService(client);
function required() {
  if (!auth) throw Error('MAIG sign-in is not configured for this build.');
  return auth;
}
export const loginDriver = (...args) => required().loginDriver(...args);
export const registerDriver = (...args) => required().registerDriver(...args);
export const logoutDriver = () => required().logoutDriver();
export const requestDriverPasswordReset = (...args) => required().requestDriverPasswordReset(...args);
export const saveDraftTour = (t) => required().saveDraftTour(t);
export const publishTourSnapshot = (t) => required().publishTourSnapshot(t);
export const fetchPublishedTour = (id) => required().fetchPublishedTour(id);
export function onDriverAuthStateChanged(callback) {
  if (!auth) {
    callback(null);
    return () => {};
  }
  return auth.onDriverAuthStateChanged(callback);
}
export async function accessToken() {
  required();
  const {
    data: { session },
  } = await client.auth.getSession();
  if (!session?.access_token || session.user.is_anonymous) throw Error('Sign in as the driver.');
  return session.access_token;
}
export async function rpc(name, params) {
  required();
  const { data, error } = await client.rpc(name, params);
  if (error) throw Error(error.message);
  return data;
}
export const driverTrip = (action, sid = null, payload = {}) => rpc('maig_driver', { action, sid, payload });
export const memberTrip = (sid, credential, action = 'read', payload = {}) =>
  rpc('maig_member', { sid, credential, action, payload });
export async function guest(mode, key, expected) {
  const store = 'maig-member-';
  if (mode === 'join') {
    const sid = localStorage.getItem('maig-invite-' + key);
    if (sid && localStorage.getItem(store + sid)) return guest('trip', sid);
    const record = await rpc('maig_join', { invitation: key });
    localStorage.setItem(store + record.sid, JSON.stringify(record));
    localStorage.setItem('maig-invite-' + key, record.sid);
    return record;
  }
  const record = JSON.parse(localStorage.getItem(store + key) || 'null');
  if (!record?.secret || record.sid !== key || (expected && expected !== record.uid))
    throw Error('Open this link on the device used to join.');
  return record;
}
