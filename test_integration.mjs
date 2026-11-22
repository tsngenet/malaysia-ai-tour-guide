import { spawn } from 'node:child_process';

console.log('Testing Malaysia AI Live Tour Guide API & Static Server...');

const PORT = 3055;
const BASE = `http://localhost:${PORT}`;

const serverProc = spawn('node', ['server.mjs'], {
  env: { ...process.env, PORT: String(PORT) },
  stdio: 'inherit'
});

let failures = 0;

function check(name, passed, detail = '') {
  console.log(`[${passed ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
  if (!passed) failures += 1;
}

async function waitForServer(timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/health`);
      if (res.ok) return true;
    } catch {
      // Server not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return false;
}

async function runTests() {
  if (!(await waitForServer())) {
    console.error('Server did not become ready within 10s.');
    process.exitCode = 1;
    return;
  }

  try {
    const healthRes = await fetch(`${BASE}/health`);
    const health = await healthRes.json();
    check('TEST 1: /health response', health.ok === true, JSON.stringify(health));

    const rootRes = await fetch(`${BASE}/`);
    check('TEST 2: / static HTML status', rootRes.status === 200, `HTTP ${rootRes.status}`);

    const askEnRes = await fetch(`${BASE}/api/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: 'What snacks or food should I try?',
        place: 'Melaka Dutch Square',
        placeId: 'dutch-square',
        language: 'en',
        knowledgeContext: '[Restroom and Food]: Chicken rice balls and durian cendol near the river bridge.'
      })
    });
    const askEnData = await askEnRes.json();
    check('TEST 3: /api/ask EN answer', Boolean(askEnData.answer), askEnData.answer?.slice(0, 80));

    const askZhRes = await fetch(`${BASE}/api/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: '这里有什么着装要求？',
        place: 'Putra Mosque',
        placeId: 'putra-mosque',
        language: 'zh'
      })
    });
    const askZhData = await askZhRes.json();
    check('TEST 4: /api/ask ZH answer', Boolean(askZhData.answer), askZhData.answer?.slice(0, 80));

    const badRes = await fetch(`${BASE}/api/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    check('TEST 5: empty question rejection', badRes.status === 400, `HTTP ${badRes.status}`);

    if (failures > 0) {
      console.error(`\n${failures} integration test(s) FAILED.`);
      process.exitCode = 1;
    } else {
      console.log('\nAll integration tests PASSED successfully!');
    }
  } catch (err) {
    console.error('Integration test failed:', err);
    process.exitCode = 1;
  } finally {
    serverProc.kill();
  }
}

runTests();
