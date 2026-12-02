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
  // Part 2
  { path: '/products', name: 'products' },
  { path: '/research', name: 'research' },
  { path: '/outreach', name: 'outreach' },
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

  // Part 2 detail page: the research report of the first contact in the list.
  await page.goto(BASE + '/research', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('h1', { timeout: 20000 }).catch(() => undefined);
  await page.waitForTimeout(1500);
  const researchHref = await page.locator('a[href^="/research/"]').first().getAttribute('href').catch(() => null);
  if (researchHref) {
    await page.goto(BASE + researchHref, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: 'Research report' }).waitFor({ timeout: 30000 }).catch(() => undefined);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: OUT + '/research-detail.png', fullPage: true });
    console.log('/research/:contactId -> captured (' + researchHref + ')');
  }

  // Part 2: open the approved draft so the review panel is on screen.
  await page.goto(BASE + '/outreach', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('h1', { timeout: 20000 }).catch(() => undefined);
  await page.waitForTimeout(1500);
  const draftButton = page.locator('table button').first();
  if (await draftButton.count()) {
    await draftButton.click();
    await page.waitForTimeout(2000);
    await page.screenshot({ path: OUT + '/outreach-detail.png', fullPage: true });
    console.log('/outreach (draft open) -> captured');
  }

  console.log('console errors:', errors.length);
  for (const err of errors.slice(0, 10)) console.log('  !', err);
  await browser.close();
}

main().catch((err) => {
  console.error('screenshot run failed:', err.message);
  process.exit(1);
});
