import { resolveAiProvider } from '../../ai-provider-config.mjs';
import { getAiIntegrationStatus } from '../../ai-model-catalogue.mjs';

/**
 * Read-only safe status for the server-side AI guide integration.
 * Calls the provider model catalogue (GET /v1/models) but never generates a
 * chat completion and never returns credential values.
 */
export async function onRequestGet({ env = {}, fetch: fetchOverride }) {
  const provider = resolveAiProvider(env);
  const status = await getAiIntegrationStatus(env, provider, { fetchImpl: fetchOverride || fetch });
  return Response.json(
    {
      ...status,
      secretNames: {
        hcnsec: Boolean(env.MAIG_Staging || env.HCNSEC_API_KEY),
        custom: Boolean(env.AI_API_KEY),
        gemini: Boolean(env.GEMINI_API_KEY)
      },
      rateLimit: {
        perMinute: Number(env.AI_RATE_LIMIT_PER_MIN || 30),
        dailyLimit: Number(env.AI_DAILY_LIMIT || 500)
      }
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
