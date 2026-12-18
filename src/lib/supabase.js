/**
 * Initial MAIG Supabase auth/itinerary adapter. Deliberately not selected by
 * the app until passenger membership and departure transports are migrated.
 * Never use elevated credentials in this module.
 */
import { createClient } from '@supabase/supabase-js';
import { serializeTourStops, serializePublishedTourStops } from './tourSerialization.js';

export function createMaigSupabaseClient(url, key) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !/^[a-z0-9]+\.supabase\.co$/.test(parsed.hostname) || parsed.pathname !== '/' || parsed.search || parsed.hash || parsed.username || parsed.password) {
    throw Error('A dedicated Supabase project HTTPS origin is required');
  }
  if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key || '')) throw Error('A publishable Supabase key is required');
  return createClient(parsed.origin,key,{auth:{storageKey:'maig-supabase-staging-auth',persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
}
function unwrap(result) {
  if (result.error) throw new Error(result.error.message);
  return result.data;
}
export function driverSession(user) {
  if (!user || user.is_anonymous || !user.id || !user.email) return null;
  return {uid:user.id,email:user.email,displayName:user.email.split('@')[0] || 'Driver',role:'user'};
}
export function createMaigAuthItineraryService(client) {
  const requireDriver = async () => {
    const {user} = unwrap(await client.auth.getUser());
    const session = driverSession(user);
    if (!session) throw Error('Sign in as a driver');
    return session;
  };
  return {
    async loginDriver(email,password) {
      const {user} = unwrap(await client.auth.signInWithPassword({email:String(email).trim().toLowerCase(),password}));
      const session = driverSession(user);
      if (!session) throw Error('Driver authentication required');
      return session;
    },
    async registerDriver(email,password) {
      if (typeof password !== 'string' || password.length < 8) throw Error('Use a password with at least 8 characters.');
      const result = unwrap(await client.auth.signUp({email:String(email).trim().toLowerCase(),password}));
      if (!result.session) return {pendingEmailConfirmation:true};
      return driverSession(result.user);
    },
    async logoutDriver() { unwrap(await client.auth.signOut()); },
    onDriverAuthStateChanged(callback) {
      const {data} = client.auth.onAuthStateChange((_event,session)=>callback(driverSession(session?.user)));
      return ()=>data.subscription.unsubscribe();
    },
    async requestDriverPasswordReset(email) {
      unwrap(await client.auth.resetPasswordForEmail(String(email).trim().toLowerCase()));
    },
    async saveDraftTour(draft) {
      const driver = await requireDriver();
      if (!draft?.tourId) throw Error('Tour ID required');
      const payload={...draft,driverUid:driver.uid,stops:serializeTourStops(draft.stops || [])};
      unwrap(await client.from('maig_tour_drafts').upsert({
        tour_id:draft.tourId,driver_uid:driver.uid,payload,updated_at:new Date().toISOString()
      },{onConflict:'driver_uid,tour_id'}));
      return {ok:true,tourId:draft.tourId};
    },
    async fetchDraftTour(tourId) {
      const driver=await requireDriver();
      const row=unwrap(await client.from('maig_tour_drafts').select('payload').eq('driver_uid',driver.uid).eq('tour_id',tourId).maybeSingle());
      return row?.payload || null;
    },
    async publishTourSnapshot(snapshot) {
      const driver=await requireDriver();
      if (!snapshot?.tourId || !snapshot.code || !snapshot.stops?.length) throw Error('Tour, code and stops required');
      const code=String(snapshot.code).toUpperCase();
      const payload={tourId:snapshot.tourId,code,title:snapshot.title,publicationStatus:'published',stops:serializePublishedTourStops(snapshot.stops)};
      // Explicit public-field allowlist. Never copy draft notes or owner metadata.
      for (const field of ['availableLanguages','coordinates','routePolyline','summary','startTime','scheduleSummary','destination','publishedVersion']) {
        if (snapshot[field] != null) payload[field]=snapshot[field];
      }
      const inserted=await client.from('maig_tour_published').insert({tour_id:snapshot.tourId,driver_uid:driver.uid,code,payload}).select('tour_id').single();
      if (inserted.error?.code === '23505') {
        // Only the existing owner's RLS permits an update. A conflicting code
        // on another tour remains an error; zero affected rows is not success.
        unwrap(await client.from('maig_tour_published').update({code,payload,published_at:new Date().toISOString()})
          .eq('tour_id',snapshot.tourId).select('tour_id').single());
      } else unwrap(inserted);
      return {ok:true,tourId:snapshot.tourId,code};
    },
    async fetchPublishedTour(idOrCode) {
      const query=String(idOrCode || '').trim();
      if (!query) return null;
      const direct=unwrap(await client.from('maig_tour_published').select('payload').eq('tour_id',query).maybeSingle());
      if (direct) return direct.payload;
      const byCode=unwrap(await client.from('maig_tour_published').select('payload').eq('code',query.toUpperCase()).maybeSingle());
      return byCode?.payload || null;
    }
  };
}
