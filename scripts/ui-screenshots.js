const { chromium } = require('playwright');

const BASE = process.env.UI_BASE || 'http://127.0.0.1:3000';
const OUT = process.env.UI_OUT || '/workspace/opengtm/screenshots';

const PAGES = [
  { path: '/', name: 'overview' },
  { path: '/icps', name: 'icps' },
  { path: '/companies', name: 'companies' },
  { path: '/contacts', name: 'contacts' },
  { path: '/qualification', name: 'qualification' },
  { path: '/jobs', name: 'jobs' },
  { path: '/settings', name: 'settings' },
  { path: '/export', name: 'export' },
];

async function main() {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  page.on('pageerror', (err) => errors.push(String(err)));

  for (const target of PAGES) {
    await page.goto(BASE + target.path, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForSelector('h1', { timeout: 20000 }).catch(() => undefined);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: OUT + '/' + target.name + '.png', fullPage: true });
    const heading = await page.locator('h1').first().textContent().catch(() => null);
    console.log(target.path.padEnd(18), '->', (heading || 'no heading').trim());
  }

  // Detail pages driven by the first company and contact in the list.
  await page.goto(BASE + '/companies', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('table', { timeout: 20000 }).catch(() => undefined);
  await page.waitForTimeout(1000);
  const companyLink = page.locator('a[href^="/companies/"]').first();
  if (await companyLink.count()) {
    await companyLink.click();
    await page.waitForSelector('h1', { timeout: 20000 }).catch(() => undefined);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: OUT + '/company-detail.png', fullPage: true });
    console.log('/companies/:id     -> captured');
  }
  await page.goto(BASE + '/contacts', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('h1', { timeout: 20000 }).catch(() => undefined);
  await page.waitForTimeout(1200);
  const contactLink = page.locator('a[href^="/contacts/"]').first();
  if (await contactLink.count()) {
    await contactLink.click();
    await page.waitForSelector('h1', { timeout: 20000 }).catch(() => undefined);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: OUT + '/contact-detail.png', fullPage: true });
    console.log('/contacts/:id     -> captured');
  }

  console.log('console errors:', errors.length);
  for (const err of errors.slice(0, 10)) console.log('  !', err);
  await browser.close();
}

main().catch((err) => {
  console.error('screenshot run failed:', err.message);
  process.exit(1);
});
