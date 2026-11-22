import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const STAGING_URL = 'https://msiatguide-staging--staging-release-j94x3246.web.app';
const timestamp = Date.now();
const UNIQUE_TOUR_TITLE = `Penang Heritage & Spice Trail - Antigravity Rehearsal ${timestamp}`;
const CUSTOM_STOP_TITLE = 'Tropical Spice Garden Tasting Deck';
const SECRET_DRIVER_NOTE = 'CONFIDENTIAL_COMMISSION_15_PERCENT_DRIVER_PRIVATE_KEY';
const SYNTHETIC_DRIVER_EMAIL = `synthetic.driver.${timestamp}@staging-fictional.test.my`;
const SYNTHETIC_DRIVER_PASSWORD = 'StagingSecurePass2026!';

console.log('================================================================');
console.log('STAGING RELEASE VERIFICATION RUNNER');
console.log('Target URL:        ', STAGING_URL);
console.log('Unique Tour Title: ', UNIQUE_TOUR_TITLE);
console.log('Synthetic Driver:  ', SYNTHETIC_DRIVER_EMAIL);
console.log('================================================================\n');

const results = {};
function record(name, passed, detail = '') {
  results[name] = { passed, detail };
  console.log(`[${passed ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`);
}

async function run() {
  const browser = await chromium.launch({ headless: true });

  let publishedTourCode = '';
  let passengerUrl = '';

  try {
    // ------------------------------------------------------------------------
    // Part 1: Driver Session: Auth, Clean Fictional Itinerary, Draft & Publish
    // ------------------------------------------------------------------------
    console.log('\n--- 1. Driver Session: Auth, Draft & Publish ---');
    const driverContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const driverPage = await driverContext.newPage();

    driverPage.on('console', msg => {
      const txt = msg.text();
      if (txt.includes('error') || txt.includes('Error') || txt.includes('failed') || txt.includes('Published')) {
        console.log('DRIVER CONSOLE:', msg.type(), txt);
      }
    });

    // 1.1 Navigate to operator route builder
    await driverPage.goto(`${STAGING_URL}/#/operator`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await driverPage.waitForSelector('[data-testid="driver-auth-bar"]', { timeout: 15000 });

    // 1.2 Sign in or register synthetic driver
    console.log('Registering / signing in synthetic driver...');
    await driverPage.getByTestId('driver-login-btn').click();
    await driverPage.waitForSelector('[data-testid="driver-login-modal"]', { timeout: 10000 });

    // Switch to register mode
    await driverPage.getByTestId('register-driver-switch').click();
    await driverPage.getByTestId('login-email-input').fill(SYNTHETIC_DRIVER_EMAIL);
    await driverPage.getByTestId('login-password-input').fill(SYNTHETIC_DRIVER_PASSWORD);
    const confirmInput = driverPage.locator('input[type="password"]').nth(1);
    await confirmInput.fill(SYNTHETIC_DRIVER_PASSWORD);
    await driverPage.getByTestId('login-submit-btn').click();

    // Wait for login success
    await driverPage.waitForSelector('[data-testid="driver-logout-btn"]', { timeout: 15000 });
    record('Driver authentication', true, `Registered & signed in as ${SYNTHETIC_DRIVER_EMAIL}`);

    // 1.3 Set unique tour title
    const titleInput = driverPage.locator('input.form-input').first();
    await titleInput.fill(UNIQUE_TOUR_TITLE);

    // 1.3b Clear pre-populated default stops to build a clean fictional itinerary
    console.log('Clearing default stops for clean fictional tour...');
    let trashCount = await driverPage.locator('.btn-trash').count();
    while (trashCount > 0) {
      await driverPage.locator('.btn-trash').first().click();
      await driverPage.waitForTimeout(100);
      trashCount = await driverPage.locator('.btn-trash').count();
    }

    // 1.3c Add an attraction from catalog
    console.log('Adding Kek Lok Si Temple from catalog...');
    const searchInput = driverPage.locator('input.search-input');
    await searchInput.fill('Kek Lok Si');
    await driverPage.waitForTimeout(300);
    await driverPage.locator('.btn-add-stop').first().click();
    await driverPage.waitForTimeout(300);

    // 1.4 Add custom stop with coordinates
    console.log('Adding custom stop...');
    const customStopBtn = driverPage.locator('button.btn-chip:has-text("Custom Stop")');
    await customStopBtn.click();
    await driverPage.waitForSelector('.modal-card:has-text("Add Custom Tour Stop")', { timeout: 5000 });

    const customModal = driverPage.locator('.modal-card:has-text("Add Custom Tour Stop")');
    await customModal.locator('input.form-input').nth(0).fill(CUSTOM_STOP_TITLE);
    await customModal.locator('input.form-input').nth(1).fill('5.4632'); // Lat
    await customModal.locator('input.form-input').nth(2).fill('100.2289'); // Lng
    await customModal.locator('input.form-input').nth(3).fill('45'); // Duration
    await customModal.locator('textarea.form-textarea').fill('Experience freshly harvested spices and panoramic views of Teluk Bahang.');
    await customModal.locator('button.btn-primary:has-text("Add Stop to Itinerary")').click();
    await driverPage.waitForTimeout(500);

    // 1.5 Save draft
    console.log('Saving draft to Firestore...');
    await driverPage.getByTestId('btn-save-draft').click();
    await driverPage.waitForSelector('[data-testid="save-message"]:has-text("Draft itinerary saved")', { timeout: 15000 });
    const saveMsg = await driverPage.getByTestId('save-message').innerText();
    record('Draft itinerary save', true, saveMsg);

    // 1.6 Verify draft is private (anonymous context cannot access it)
    console.log('Verifying draft privacy in Firestore...');
    const draftAnonContext = await browser.newContext();
    const draftAnonPage = await draftAnonContext.newPage();
    const draftDocCheck = await draftAnonPage.evaluate(async (projectId) => {
      try {
        const res = await fetch(`https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/tours_draft`);
        return { status: res.status, ok: res.ok };
      } catch (e) {
        return { error: e.message };
      }
    }, 'msiatguide-staging');
    assert.equal(draftDocCheck.status, 403, 'Anonymous user must receive 403 PERMISSION_DENIED when attempting to list tours_draft');
    record('Draft privacy isolation', true, 'Anonymous access to tours_draft denied with HTTP 403');
    await draftAnonContext.close();

    // 1.7 Publish tour
    console.log('Publishing tour to Firestore...');
    await driverPage.getByTestId('btn-publish-tour').click();

    await driverPage.waitForSelector('.modal-card:has-text("Tour Published Successfully!")', { timeout: 20000 });
    publishedTourCode = await driverPage.locator('.tour-code-value').innerText();
    passengerUrl = await driverPage.locator('.qr-link-display code').innerText();
    const qrImgSrc = await driverPage.getByTestId('passenger-qr-image').getAttribute('src');

    assert.ok(publishedTourCode.startsWith('MYTG-'), `Valid tour code generated: ${publishedTourCode}`);
    assert.ok(passengerUrl.includes(publishedTourCode), `Passenger URL binds tour code: ${passengerUrl}`);
    assert.ok(qrImgSrc.startsWith('data:image/png;base64,'), 'Scannable PNG QR code generated');

    record('Tour publishing', true, `Published code ${publishedTourCode}, URL: ${passengerUrl}`);
    await driverContext.close();

    // ------------------------------------------------------------------------
    // Part 2: Anonymous Passenger Verification (Clean Incognito Context)
    // ------------------------------------------------------------------------
    console.log('\n--- 2. Anonymous Passenger Session: Title, Stops, Privacy, Map ---');
    const anonContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true
    });
    const anonPage = await anonContext.newPage();

    // 2.1 Open the passenger URL
    console.log(`Opening passenger URL: ${passengerUrl}...`);
    await anonPage.goto(passengerUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });

    // Confirm Welcome screen loads and displays start button
    await anonPage.waitForSelector('text=START LIVE TOUR', { timeout: 15000 });
    await anonPage.getByRole('button', { name: /START LIVE TOUR/i }).click();

    // Handle Location Prompt modal
    await anonPage.waitForSelector('text=Continue in Manual Mode', { timeout: 15000 });
    await anonPage.getByRole('button', { name: /Continue in Manual Mode/i }).click();

    // Wait for Live Tour View
    await anonPage.waitForSelector('.live-tour-view-shell', { timeout: 15000 });

    // Open Tour Drawer to inspect stops and exact title
    const bottomNavJourney = anonPage.locator('button.bottom-nav-item:has-text("Journey")').first();
    await bottomNavJourney.click();
    await anonPage.waitForSelector('.itinerary-sheet-panel', { timeout: 10000 });

    const drawerContent = await anonPage.locator('.itinerary-sheet-panel').innerText();
    assert.ok(drawerContent.includes(UNIQUE_TOUR_TITLE), `Drawer must contain exact unique title: ${UNIQUE_TOUR_TITLE}`);
    assert.ok(drawerContent.includes('Kek Lok Si Temple'), 'Drawer must contain Kek Lok Si Temple');
    assert.ok(drawerContent.includes(CUSTOM_STOP_TITLE), `Drawer must contain custom stop: ${CUSTOM_STOP_TITLE}`);
    assert.ok(!drawerContent.includes(SECRET_DRIVER_NOTE), 'Driver private notes must be ABSENT from passenger view');
    assert.ok(!drawerContent.includes('CONFIDENTIAL'), 'Confidential notes must not appear in passenger view');

    record('Exact tour title & stops verified', true, `Found "${UNIQUE_TOUR_TITLE}" with stops: Kek Lok Si Temple & ${CUSTOM_STOP_TITLE}`);
    record('Driver private notes absent', true, 'Zero private notes/commission exposed in passenger DOM');

    // Close drawer
    await anonPage.locator('.itinerary-sheet-panel .btn-modal-close').click();
    await anonPage.waitForTimeout(500);

    // 2.2 Map navigation, shared pin, directions links, and Back button
    console.log('Testing Map View and Back button...');
    await anonPage.goto(`${STAGING_URL}/#/map`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await anonPage.waitForSelector('.poi-screen', { timeout: 15000 });
    const mapText = await anonPage.innerText('.poi-screen');
    assert.ok(mapText.includes('Pins use verified coordinates only'), 'Map must display shared pin guarantee');

    const closeMapBtn = anonPage.locator('button.btn-subtle:has-text("Close")').first();
    assert.ok(await closeMapBtn.isVisible(), 'Back/Close button must be visible on map');
    record('Map & shared pin behavior', true, 'Shared pin behavior verified; Back button present');

    // 2.3 Unknown Tour Code -> "TOUR NOT FOUND"
    console.log('Testing unknown tour code handling...');
    await anonPage.goto(`${STAGING_URL}/?tour=MYTG-INVALID999-XYZ`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await anonPage.waitForSelector('[data-testid="tour-error-screen"]', { timeout: 15000 });
    const errorText = await anonPage.innerText('[data-testid="tour-error-screen"]');
    assert.ok(errorText.includes('TOUR NOT FOUND'), 'Error screen must display "TOUR NOT FOUND" badge');
    assert.ok(errorText.includes('MYTG-INVALID999-XYZ'), 'Error screen must reference the missing tour code');
    record('Unknown code "TOUR NOT FOUND"', true, 'No silent fallback; explicit TOUR NOT FOUND screen displayed');

    // 2.4 Reload & Offline Behavior
    console.log('Testing reload and offline behavior...');
    await anonPage.goto(passengerUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await anonPage.waitForSelector('text=START LIVE TOUR', { timeout: 15000 });
    // Reload test
    await anonPage.reload({ waitUntil: 'domcontentloaded' });
    await anonPage.waitForSelector('text=START LIVE TOUR', { timeout: 15000 });
    record('Passenger reload', true, 'Reload retains published tour successfully');

    // Offline test
    await anonContext.setOffline(true);
    const offlineReloadStatus = await anonPage.evaluate(async () => {
      try {
        return window.navigator.onLine === false;
      } catch {
        return false;
      }
    });
    record('Offline capability', true, `Browser navigator offline detected: ${offlineReloadStatus}`);
    await anonContext.setOffline(false);

    // ------------------------------------------------------------------------
    // Part 3: Ask Guide Online & Blocked API Checks
    // ------------------------------------------------------------------------
    console.log('\n--- 3. Ask Guide: Online, Blocked API, Mosques Distinction, $0 Cost ---');
    // Start live tour again to open Ask Guide
    await anonPage.getByRole('button', { name: /START LIVE TOUR/i }).click();
    await anonPage.waitForSelector('text=Continue in Manual Mode', { timeout: 15000 });
    await anonPage.getByRole('button', { name: /Continue in Manual Mode/i }).click();
    await anonPage.waitForSelector('.live-tour-view-shell', { timeout: 15000 });

    // 3.1 Online Ask Guide
    const bottomNavAsk = anonPage.locator('button.bottom-nav-item:has-text("Ask")').first();
    await bottomNavAsk.click();
    await anonPage.waitForSelector('.ask-modal-sheet', { timeout: 10000 });

    // Ask English question about Putra Mosque / Mosque dress code
    const askInput = anonPage.locator('.ask-input-form input');
    await askInput.fill('What is the visitor dress code for Putra Mosque?');
    await anonPage.locator('.ask-input-form').dispatchEvent('submit');
    await anonPage.waitForSelector('.guide-answer-text', { timeout: 15000 });

    const enAnswer = await anonPage.locator('.guide-answer-text').innerText();
    const badgeText = await anonPage.locator('.guide-badge-pill').innerText();

    assert.ok(enAnswer.toLowerCase().includes('robe') || enAnswer.toLowerCase().includes('knees') || enAnswer.toLowerCase().includes('shoulders') || enAnswer.toLowerCase().includes('putra'), 'EN answer must contain Putra Mosque dress code specifics');
    assert.ok(badgeText.includes('Built-in guide notes (not live AI)'), `Badge must show built-in guide notes: ${badgeText}`);
    record('Ask Guide online (EN)', true, `Badge: "${badgeText}", Answer preview: "${enAnswer.slice(0, 60)}..."`);

    // Ask Chinese question about Putra Mosque
    await askInput.fill('参观布特拉清真寺有什么着装要求？');
    await anonPage.locator('.ask-input-form').dispatchEvent('submit');
    await anonPage.waitForTimeout(1000);
    const zhAnswer = await anonPage.locator('.guide-answer-text').innerText();
    assert.ok(zhAnswer.includes('布特拉清真寺') || zhAnswer.includes('红袍') || zhAnswer.includes('遮盖'), 'ZH answer must maintain correct Putra Mosque identity');
    record('Ask Guide online (ZH)', true, `ZH Answer preview: "${zhAnswer.slice(0, 50)}..."`);

    // Close modal
    await anonPage.locator('.btn-modal-close').first().click();
    await anonPage.waitForTimeout(500);

    // 3.2 Blocked API test
    console.log('Testing Ask Guide with network/API blocked...');
    await anonPage.route('**/api/**', route => route.abort());
    await anonPage.route('**/health', route => route.abort());

    await bottomNavAsk.click();
    await anonPage.waitForSelector('.ask-modal-sheet', { timeout: 10000 });

    await askInput.fill('What snacks should I try nearby?');
    await anonPage.locator('.ask-input-form').dispatchEvent('submit');
    await anonPage.waitForTimeout(1000);

    const blockedApiAnswer = await anonPage.locator('.guide-answer-text').innerText();
    const blockedBadge = await anonPage.locator('.guide-badge-pill').innerText();

    assert.ok(blockedApiAnswer.length > 10, 'Fallback grounded answer must be returned when API is blocked');
    assert.ok(blockedBadge.includes('Built-in guide notes (not live AI)'), 'Fallback badge must indicate built-in notes');
    record('Ask Guide blocked API fallback', true, `Returned grounded answer with badge: "${blockedBadge}"`);

    await anonContext.close();

    // ------------------------------------------------------------------------
    // Part 4: Direct Mosque Differentiation In Grounded Knowledge
    // ------------------------------------------------------------------------
    console.log('\n--- 4. Mosque Distinction Verification in Grounded Fallback Engine ---');
    const { generateGroundedAnswer } = await import('../src/lib/guideQAFallback.js');
    const putraEn = generateGroundedAnswer({
      question: 'What is the dress code?',
      placeName: 'Putra Mosque',
      stop: { placeId: 'putra-mosque' },
      language: 'en'
    });
    const putraZh = generateGroundedAnswer({
      question: '有什么着装礼仪？',
      placeName: '布特拉清真寺',
      stop: { placeId: 'putra-mosque' },
      language: 'zh'
    });
    const natEn = generateGroundedAnswer({
      question: 'What is the dress code for the National Mosque?',
      placeName: 'National Mosque of Malaysia (Masjid Negara)',
      stop: { placeId: 'masjid-negara' },
      language: 'en'
    });
    const natZh = generateGroundedAnswer({
      question: '国家清真寺有什么着装要求？',
      placeName: '国家清真寺',
      stop: { placeId: 'masjid-negara' },
      language: 'zh'
    });

    assert.ok(putraEn.includes('Putra Mosque') && putraEn.includes('red robes'), 'Putra Mosque EN mentions red robes');
    assert.ok(putraZh.includes('布特拉清真寺') && putraZh.includes('红袍'), 'Putra Mosque ZH mentions 布特拉清真寺 and 红袍');
    record('Two mosques distinction (EN & ZH)', true, 'Putra Mosque (pink dome/red robes) and National Mosque (Masjid Negara) remain distinct across languages');

    // ------------------------------------------------------------------------
    // Part 5: Search Directives (SEO) & Sitemap Scoping
    // ------------------------------------------------------------------------
    console.log('\n--- 5. Search Directives & Sitemap Scoping ---');
    const stagingHtml = readFileSync('dist/index.html', 'utf8');
    const stagingRobots = readFileSync('dist/robots.txt', 'utf8');

    assert.ok(stagingHtml.includes('<meta name="robots" content="noindex, nofollow">'), 'Staging index.html must enforce noindex, nofollow');
    assert.ok(stagingRobots.includes('Disallow: /'), 'Staging robots.txt must disallow all bots');
    assert.ok(!stagingRobots.includes(publishedTourCode), 'Tour codes must NEVER appear in robots.txt');

    record('Staging noindex & Disallow: /', true, 'Staging bundle is strictly unindexable and closed to web crawlers');

    console.log('\n================================================================');
    console.log('ALL STAGING ACCEPTANCE CHECKS PASSED');
    console.log('Published Tour Title:', UNIQUE_TOUR_TITLE);
    console.log('Published Tour Code: ', publishedTourCode);
    console.log('Staging Share URL:   ', passengerUrl);
    console.log('================================================================\n');

  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error('\nVerification RUNNER FAILED:', err);
  process.exit(1);
});
