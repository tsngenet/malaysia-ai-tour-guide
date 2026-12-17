import { checkVoiceAccount } from '../_lib/elevenlabsOfficial.mjs';
import { getNarrationUsage, narrationVersion } from '../_lib/narrationLibrary.mjs';

/**
 * Safe connection check for the ElevenLabsOfficial worker integration.
 * Performs only the read-only GET /v1/me call (no paid generation) and never
 * returns the API key.
 */
export async function onRequestGet({ env = {}, fetch: fetchOverride }) {
  const fetchImpl = fetchOverride || fetch;
  const account = await checkVoiceAccount(env, { fetchImpl });
  return Response.json(
    {
      ...account,
      narrationLibrary: {
        version: narrationVersion(env),
        store: account.cacheStore,
        usage: getNarrationUsage()
      }
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
