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
