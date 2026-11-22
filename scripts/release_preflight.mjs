#!/usr/bin/env node
/**
 * Release preflight verifier for Malaysia AI Tour Guide.
 *
 * Usage:
 *   node scripts/release_preflight.mjs staging
 *   node scripts/release_preflight.mjs production
 *
 * Optional flags:
 *   --allow-dirty   continue even if the git working tree is not clean
 *   --check-cloud   additionally list current Firebase Hosting releases (requires CLI auth)
 *
 * The script NEVER deploys. It verifies that a candidate build is internally
 * consistent and prints the identifiers you must record in the release plan.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';

const ROOT = process.cwd();
const mode = process.argv[2];
const allowDirty = process.argv.includes('--allow-dirty');
const checkCloud = process.argv.includes('--check-cloud');

const PROJECTS = {
  staging: {
    projectId: 'msiatguide-staging',
    envFile: '.env.staging',
    other: 'msiatguide.firebaseapp.com'
  },
  production: {
    projectId: 'msiatguide',
    envFile: '.env.production',
    other: 'msiatguide-staging'
  }
};

const problems = [];
const notes = [];

function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', shell: process.platform === 'win32' });
  if (r.status !== 0) {
    problems.push(`Command failed: ${cmd} ${args.join(' ')}\n${(r.stderr || r.stdout || '').slice(-1200)}`);
    return null;
  }
  return r.stdout || '';
}

function check(condition, message) {
  if (condition) console.log(`  PASS  ${message}`);
  else {
    console.log(`  FAIL  ${message}`);
    problems.push(message);
  }
}

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

if (!mode || !PROJECTS[mode]) {
  console.error('Usage: node scripts/release_preflight.mjs staging|production [--allow-dirty] [--check-cloud]');
  process.exit(2);
}

const target = PROJECTS[mode];

console.log(`\n=== Release preflight: ${mode} (${target.projectId}) ===\n`);

// 1. Git state
console.log('[1/6] Git state');
const head = run('git', ['rev-parse', 'HEAD'])?.trim();
const branch = run('git', ['rev-parse', '--abbrev-ref', 'HEAD'])?.trim();
const dirty = run('git', ['status', '--porcelain'])?.trim();
console.log(`  commit: ${head}`);
console.log(`  branch: ${branch}`);
if (dirty && !allowDirty) problems.push(`Working tree is not clean:\n${dirty}`);
else check(!dirty || allowDirty, `working tree ${dirty ? 'dirty (allowed)' : 'clean'}`);

// 2. Environment file
console.log('\n[2/6] Environment configuration');
const envPath = path.join(ROOT, target.envFile);
if (!existsSync(envPath)) {
  problems.push(`Missing ${target.envFile} — build cannot be bound to ${target.projectId}.`);
  console.log(`  FAIL  ${target.envFile} missing`);
} else {
  const env = readFileSync(envPath, 'utf8');
  const id = /^VITE_FIREBASE_PROJECT_ID=(.*)$/m.exec(env)?.[1]?.trim();
  const key = /^VITE_FIREBASE_API_KEY=(.*)$/m.exec(env)?.[1]?.trim();
  check(id === target.projectId, `${target.envFile} binds ${target.projectId} (found: ${id || 'unset'})`);
  check(
    Boolean(key) && !key.includes('HERE') && !key.includes('demo-'),
    'API key is configured (not a placeholder or demo key)'
  );
  check(/^VITE_USE_FIREBASE_EMULATOR=false$/m.test(env), 'emulators explicitly disabled');
}

// 3. Tests
console.log('\n[3/6] Test suites');
run('npm', ['test']);
run('npm', ['run', 'test:unit']);
console.log('  (see suite output above; failures were recorded)');

// 4. Build
console.log('\n[4/6] Build');
run('npm', ['run', 'build', '--', '--mode', mode]);
const dist = path.join(ROOT, 'dist');
check(existsSync(path.join(dist, 'index.html')), 'dist/index.html exists');

// 5. Bundle + metadata assertions
console.log('\n[5/6] Built artifact assertions');
const scripts = readdirSync(path.join(dist, 'assets')).filter((f) => f.endsWith('.js'));
const bundle = scripts.map((f) => readFileSync(path.join(dist, 'assets', f), 'utf8')).join('\n');
const html = readFileSync(path.join(dist, 'index.html'), 'utf8');
const manifest = JSON.parse(readFileSync(path.join(dist, 'manifest.webmanifest'), 'utf8'));
const robots = readFileSync(path.join(dist, 'robots.txt'), 'utf8');

check(bundle.includes(target.projectId), `bundle contains ${target.projectId}`);
check(!bundle.includes(target.other), `bundle does not contain ${target.other}`);
check(!/127\.0\.0\.1:8080|127\.0\.0\.1:9099/.test(bundle), 'no emulator addresses in bundle');
check(manifest.theme_color === '#C8102E' && manifest.background_color === '#FFFDF8', 'China-red PWA theme');
check(Array.isArray(manifest.icons) && manifest.icons.length >= 4, 'PWA icons present in manifest');

for (const icon of ['/favicon.svg', '/apple-touch-icon.png', '/icons/icon-192.png', '/icons/icon-512.png']) {
  check(existsSync(path.join(dist, icon.replace(/^\//, ''))), `asset ${icon} exists`);
}

if (mode === 'staging') {
  check(/noindex/.test(html) && /Disallow: \//.test(robots), 'staging is noindex + Disallow: /');
} else {
  check(!/noindex/.test(html) && /Allow: \//.test(robots), 'production is indexable');
  check(robots.includes('sitemap.xml'), 'production robots references sitemap');
}

// 6. Artifact identity
console.log('\n[6/6] Artifact identity');
const files = [];
function walk(dir, prefix = '') {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const rel = prefix ? `${prefix}/${entry}` : entry;
    if (statSync(full).isDirectory()) walk(full, rel);
    else files.push(rel);
  }
}
walk(dist);
files.sort();
const hash = createHash('sha256');
for (const rel of files) hash.update(rel).update(sha256(path.join(dist, rel)));
console.log(`  commit:      ${head}`);
console.log(`  branch:      ${branch}`);
console.log(`  mode:        ${mode}`);
console.log(`  firebase:    ${target.projectId}`);
console.log(`  dist sha256: ${hash.digest('hex')}`);
console.log(`  files:       ${files.length}`);

if (checkCloud) {
  console.log('\n[cloud] Current Hosting releases (read-only)');
  run('npx', ['firebase-tools', 'hosting:releases:list', '--project', target.projectId, '-n', '5']);
}

console.log('\n=== Result ===');
if (problems.length) {
  console.log(`BLOCKED — ${problems.length} issue(s):`);
  problems.forEach((p) => console.log(` - ${p}`));
  process.exit(1);
}
console.log('PASS — candidate is internally consistent. Record the identifiers above in the release plan.');
notes.forEach((n) => console.log(n));
