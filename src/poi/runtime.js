import { useCallback, useEffect, useState } from 'react';
import { createPoiStore, createPrivateStore } from '../poi/store.js';
import { ROLES } from '../poi/access.js';
import {onDriverAuthStateChanged} from '../lib/backend.js';
// The catalogue is device-local. Only admin-controlled claims can elevate the UI role.
export const poiStore = createPoiStore();
export const privateStore = createPrivateStore();

export const DEMO_ROLES_ENABLED = !!import.meta.env.DEV;
const DEMO_KEY = 'mytguide_demo_role_v1';
const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn());

let authRole = 'passenger';
let authUid = '';
if (typeof window !== 'undefined') {
  onDriverAuthStateChanged(user=>{
    authUid=user?.uid || '';
    authRole=!user?'passenger':user.role==='admin'?'admin':['reviewer','operator'].includes(user.role)?'reviewer':'driver';
    emit();
  });
}

export function getRole() {
  if (DEMO_ROLES_ENABLED) {
    try { const r = sessionStorage.getItem(DEMO_KEY); if (ROLES.includes(r)) return r; } catch { /* ignore */ }
  }
  return authRole;
}
export function setRole(role) {
  if (!DEMO_ROLES_ENABLED) return;
  try { sessionStorage.setItem(DEMO_KEY, role); } catch { /* ignore */ }
  emit();
}
export const actorFor = (role) => ({ uid: authUid || `local-${role}`, role });

export function notifyPoiChange() { emit(); }

export function usePoiRuntime() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const fn = () => setTick((t) => t + 1);
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  }, []);
  const role = getRole();
  const mutate = useCallback((fn) => { const r = fn(); emit(); return r; }, []);
  return { role, actor: actorFor(role), pois: poiStore.list(), mutate };
}
