import { expect, Page, test } from '@playwright/test';
import { readMessage } from 'openpgp';
import { axeViolations } from './axe';

// The encryption subkey of the key in src/pgp.asc: a message encrypted to it is one only its owner can read
const ENCRYPTION_KEY_ID = '89fda293db74a9a9';

/** Page errors, console errors, CSP violations and requests anywhere but this site. */
function watch(page: Page, origin: string) {
  const problems: string[] = [];
  page.on('pageerror', e => problems.push(`Page error: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error') problems.push(`Console error: ${m.text()}`); });
  page.on('request', r => { if (new URL(r.url()).origin !== origin) problems.push(`Request to another origin: ${r.url()}`); });
  page.on('response', r => { if (r.status() >= 400) problems.push(`HTTP ${r.status()}: ${r.url()}`); });
  return problems;
}

async function encryptedTo(armoredMessage: string) {
  const message = await readMessage({ armoredMessage });
  return message.getEncryptionKeyIDs().map(id => id.toHex());
}

test('the /pgp form encrypts in the browser and hands the result to the email app', async ({ page, baseURL }) => {
  const problems = watch(page, new URL(baseURL!).origin);
  await page.goto('/pgp.html');
  await expect(page.locator('#pgp-form')).toBeVisible();
  expect(await axeViolations(page, 'pgp')).toEqual([]);

  // Nothing to encrypt yet
  await page.getByRole('button', { name: 'Encrypt' }).click();
  await expect(page.getByRole('status')).toHaveText('Write a message first.');

  await page.getByLabel('Message', { exact: true }).fill('Hello Noah, this is a test.');
  await page.getByRole('button', { name: 'Encrypt' }).click();
  const output = page.locator('#pgp-output');
  await expect(output).toHaveValue(/^-----BEGIN PGP MESSAGE-----/);
  const armored = await output.inputValue();
  expect(armored).not.toContain('Hello Noah');
  expect(await encryptedTo(armored)).toEqual([ENCRYPTION_KEY_ID]);

  // A short one goes straight into the email: to, a subject that says nothing, and the encrypted body
  const href = (await page.getByRole('link', { name: 'Open email' }).getAttribute('href'))!;
  expect(href.startsWith('mailto:noah.surprenant@gmail.com?subject=Encrypted%20message&body=-----BEGIN%20PGP%20MESSAGE-----')).toBe(true);
  await expect(page.locator('#pgp-too-long')).toBeHidden();
  expect(await axeViolations(page, 'pgp encrypted')).toEqual([]);

  // Editing the message hides the now out-of-date encrypted copy
  await page.getByLabel('Message', { exact: true }).fill('Changed');
  await expect(page.locator('#pgp-result')).toBeHidden();

  // A long one is too much for a mailto: link: the email opens empty, to be pasted into
  await page.getByLabel('Message', { exact: true }).fill('A long message. '.repeat(200));
  await page.getByRole('button', { name: 'Encrypt' }).click();
  await expect(page.locator('#pgp-too-long')).toBeVisible();
  expect(await page.getByRole('link', { name: 'Open email' }).getAttribute('href')).toBe('mailto:noah.surprenant@gmail.com?subject=Encrypted%20message');
  expect(await encryptedTo(await output.inputValue())).toEqual([ENCRYPTION_KEY_ID]);

  expect(problems).toEqual([]);
});

test('without OpenPGP.js the /pgp page says so instead of showing an empty form', async ({ page }) => {
  await page.route('**/assets/openpgp/openpgp.min.mjs', route => route.abort());
  await page.goto('/pgp.html');
  await expect(page.locator('#pgp-unavailable')).toBeVisible();
  await expect(page.locator('#pgp-form')).toBeHidden();
});

test('a key that will not load is reported as soon as the /pgp page opens', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/pgp.asc', route => route.fulfill({ status: 404, body: '' }));
  await page.goto('/pgp.html');
  await expect(page.getByRole('status')).toHaveText("Can't load my key (HTTP 404). Use your own email app or a terminal, below.");
  await expect(page.getByRole('button', { name: 'Encrypt' })).toBeDisabled();
  await expect(page.locator('#pgp-unavailable')).toBeHidden();
  // Typing doesn't clear it: Encrypt stays off with the reason still showing
  await page.getByLabel('Message', { exact: true }).fill('Hello');
  await expect(page.getByRole('status')).toHaveText("Can't load my key (HTTP 404). Use your own email app or a terminal, below.");
  await expect(page.getByRole('button', { name: 'Encrypt' })).toBeDisabled();
  expect(errors).toEqual([]);
});

test('a key that fails while Encrypt is waiting for it leaves Encrypt off', async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/pgp.asc', async route => { await held; await route.fulfill({ status: 404, body: '' }); });
  await page.goto('/pgp.html');
  await page.getByLabel('Message', { exact: true }).fill('Hello');
  await page.getByRole('button', { name: 'Encrypt' }).click();
  await expect(page.getByRole('status')).toHaveText('Encrypting...');
  release();
  await expect(page.getByRole('status')).toHaveText("Can't load my key (HTTP 404). Use your own email app or a terminal, below.");
  await expect(page.getByRole('button', { name: 'Encrypt' })).toBeDisabled();
});

test('the terminal theme links to the /pgp page, which exists', async ({ page }) => {
  await page.goto('/?theme=terminal#pgp');
  const link = page.getByRole('link', { name: 'noahsurprenant.com/pgp' });
  const href = (await link.getAttribute('href'))!;
  expect((await page.request.get(href)).status()).toBe(200);
});

// The fingerprint and key IDs are written out in several files. All of them have to match the key itself.
test('every copy of the fingerprint matches src/pgp.asc', async () => {
  const { readFile } = await import('node:fs/promises');
  const { readKey } = await import('openpgp');
  const key = await readKey({ armoredKey: await readFile('src/pgp.asc', 'utf8') });
  const fpr = key.getFingerprint();
  const upper = fpr.toUpperCase();
  const grouped = upper.match(/.{4}/g)!;
  const spaced = `${grouped.slice(0, 5).join(' ')}  ${grouped.slice(5).join(' ')}`;
  const keyoxide = `https://keyoxide.org/${upper}`;

  expect((await key.getEncryptionKey()).getKeyID().toHex()).toBe(ENCRYPTION_KEY_ID);
  expect(await readFile('src/assets/pgp/pgp-form.mjs', 'utf8')).toContain(`const FINGERPRINT = '${fpr}';`);
  const html = await readFile('src/pgp.html', 'utf8');
  expect(html).toContain(`${grouped.slice(0, 5).join(' ')}<br>${grouped.slice(5).join(' ')}`);
  expect(html).toContain(keyoxide);
  expect(html).toContain(`search?q=${upper}`);
  const shell = await readFile('src/app/themes/terminal/shell.ts', 'utf8');
  expect(shell).toContain(`PGP_FINGERPRINT = '${spaced}'`);
  expect(shell).toContain(`KEYOXIDE = '${keyoxide}'`);
  expect(await readFile('src/pgp.asc', 'utf8')).toContain(`Comment: Fingerprint: ${spaced}`);
});
