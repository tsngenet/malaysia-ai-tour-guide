// Browser regression test doubles only. Loaded through test-only Vite aliases.
export const guest = async () => {
  window.__recordedFixture.writes.push('joined');
  return { sid: 'qa-departure', uid: 'qa-passenger', secret: 'qa-credential' };
};
export const memberTrip = async () => ({
  route: window.__recordedFixture.route,
  status: 'active',
  expires: new Date(Date.now() + 86400000).toISOString(),
});
export const client = null;
export const rpc = () => Promise.reject(Error('Unexpected RPC'));
export function subscribeDriverVehicle(sid, { onVehicle }) {
  window.__recordedFixture.watch.push(sid);
  const onFix = (e) => onVehicle(e.detail);
  window.addEventListener('qa-driver-position', onFix);
  return () => window.removeEventListener('qa-driver-position', onFix);
}
