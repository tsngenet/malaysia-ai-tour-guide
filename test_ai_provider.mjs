import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { resolveAiProvider, isGeminiEndpoint } from './ai-provider-config.mjs';

test('saved MAIG secret and HCNSEC alias select the HCN endpoint', () => {
  for (const name of ['MAIG_Staging', 'HCNSEC_API_KEY']) {
    const config = resolveAiProvider({ [name]: 'test-hcn' });
    assert.equal(config.customEndpoint, 'https://api.hcnsec.cn/v1/chat/completions');
    assert.equal(config.customKey, 'test-hcn');
    assert.equal(config.geminiApiKey, undefined);
  }
});

test('custom and Gemini credentials remain separate', () => {
  const config = resolveAiProvider({ AI_ENDPOINT: 'https://example.test/chat', AI_API_KEY: 'custom', GEMINI_API_KEY: 'gemini', MAIG_Staging: 'hcn' });
  assert.equal(config.customKey, 'custom');
  assert.equal(config.geminiApiKey, 'gemini');
  assert.equal(isGeminiEndpoint('https://generativelanguage.googleapis.com/v1beta'), true);
  assert.equal(isGeminiEndpoint('https://generativelanguage.googleapis.com.evil.test/'), false);
  assert.equal(isGeminiEndpoint('https://example.test/googleapis.com'), false);
  assert.equal(resolveAiProvider({ AI_TIMEOUT_MS: 'invalid' }).timeoutMs, 12000);
  assert.equal(resolveAiProvider({ AI_TIMEOUT_MS: '60000' }).timeoutMs, 30000);
});

// Run the real HTTP server with a fake upstream. No external credentials or calls.
async function withServer(env, scenario, run) {
  const preload = `
    globalThis.fetch = async (url, options) => {
      if (options.redirect !== 'manual') throw new Error('Redirect protection missing');
      const payload = JSON.parse(options.body);
      if (${JSON.stringify(scenario)} === 'timeout') {
        return new Promise((resolve, reject) => {
          options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
        });
      }
      if (${JSON.stringify(scenario)} === 'unauthorized') return new Response('{}', { status: 401 });
      const answer = JSON.stringify({ url, authorization: options.headers.Authorization,
        googleKey: options.headers['x-goog-api-key'], model: payload.model,
        context: payload.messages?.[0]?.content });
      return Response.json(String(url).includes('generativelanguage.googleapis.com')
        ? { candidates: [{ content: { parts: [{ text: answer }] } }] }
        : { choices: [{ message: { content: answer } }] });
    };
    await import(${JSON.stringify(new URL('./server.mjs', import.meta.url).href)});
  `;
  const childEnv = { ...process.env };
  for (const key of ['MAIG_Staging', 'HCNSEC_API_KEY', 'AI_ENDPOINT', 'AI_API_KEY', 'GEMINI_API_KEY', 'AI_MODEL']) delete childEnv[key];
  const child = spawn(process.execPath, ['--input-type=module', '-e', preload], {
    env: { ...childEnv, PORT: '0', ...env }, stdio: ['ignore', 'pipe', 'pipe']
  });
  // Discover the ephemeral port without reserving a fixed port in concurrent tests.
  // The server log below includes its actual bound port.
  let output = '';
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  try {
    const base = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Server startup timed out ' + stderr)), 5000);
      child.stdout.on('data', chunk => {
        output += chunk;
        const match = output.match(/port (\d+)/);
        if (match) { clearTimeout(timer); resolve('http://127.0.0.1:' + match[1]); }
      });
      child.once('exit', code => { clearTimeout(timer); reject(new Error('Server exited ' + code + stderr)); });
    });
    await run(async () => {
      const response = await fetch(base + '/api/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: 'What can I see?', place: 'Melaka', knowledgeContext: 'Approved museum exhibit', language: 'ms' }) });
      assert.equal(response.status, 200);
      return response.json();
    });
  } finally {
    child.kill();
    await once(child, 'exit');
  }
}

test('MAIG alias reaches chat, includes context and caches the answer', async () => {
  await withServer({ MAIG_Staging: 'test-hcn', AI_MODEL: 'configured-model' }, 'success', async ask => {
    const result = await ask();
    assert.equal(result.provider, 'custom');
    assert.equal(result.cached, false);
    assert.equal(result.ttsLang, 'ms-MY');
    const upstream = JSON.parse(result.answer);
    assert.equal(upstream.url, 'https://api.hcnsec.cn/v1/chat/completions');
    assert.equal(upstream.authorization, 'Bearer test-hcn');
    assert.equal(upstream.model, 'configured-model');
    assert.match(upstream.context, /Approved museum exhibit/);
    assert.equal((await ask()).cached, true);
  });
});

test('custom endpoint uses its own key when Gemini is also configured', async () => {
  await withServer({ AI_ENDPOINT: 'https://custom.test/chat', AI_API_KEY: 'custom-key', GEMINI_API_KEY: 'google-key' }, 'success', async ask => {
    const result = await ask();
    assert.equal(result.provider, 'custom');
    assert.equal(JSON.parse(result.answer).authorization, 'Bearer custom-key');
  });
});

test('Gemini keeps its dedicated header and response format', async () => {
  await withServer({ GEMINI_API_KEY: 'google-key' }, 'success', async ask => {
    const result = await ask();
    assert.equal(result.provider, 'gemini');
    const upstream = JSON.parse(result.answer);
    assert.equal(upstream.googleKey, 'google-key');
    assert.equal(upstream.authorization, undefined);
  });
});

for (const scenario of ['timeout', 'unauthorized']) {
  test(`upstream ${scenario} returns the existing local fallback`, async () => {
    await withServer({ MAIG_Staging: 'test-hcn', AI_TIMEOUT_MS: '100' }, scenario, async ask => {
      const result = await ask();
      assert.equal(result.provider, 'local-fallback');
      assert.equal(typeof result.answer, 'string');
      assert.ok(result.answer.length > 0);
    });
  });
}
