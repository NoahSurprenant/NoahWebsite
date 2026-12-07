// The /pgp page's "encrypt it here" form. Everything happens in the browser: the message is encrypted with
// /pgp.asc by OpenPGP.js (served from this site), and only the encrypted text goes into the visitor's own
// email app. This page sends nothing anywhere.
import { createMessage, encrypt, readKey } from '/assets/openpgp/openpgp.min.mjs';

const EMAIL = 'noah.surprenant@gmail.com';
// An email's subject is never encrypted, so it says nothing about the message
const SUBJECT = 'Encrypted message';
const FINGERPRINT = '54c2b9fa247e3a29714ab972222222f481e242df';
// Some email apps cut a longer mailto: link short, so past this the body is pasted by hand
const MAX_LINK = 2000;

const $ = (id) => document.getElementById(id);
const message = $('pgp-message');
const button = $('pgp-encrypt');
const result = $('pgp-result');
const output = $('pgp-output');
const mail = $('pgp-mail');
const tooLong = $('pgp-too-long');
const status = $('pgp-status');

// Checked against the fingerprint here, so a wrong or stale /pgp.asc is never used. (It can't guard against the site
// itself being changed: whoever could change the key file could change this script too.)
const key = fetch('/pgp.asc')
  .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))))
  .then((armoredKey) => readKey({ armoredKey }))
  .then((k) => (k.getFingerprint() === FINGERPRINT ? k : Promise.reject(new Error('the key file does not match the fingerprint'))));

// Said straight away rather than on Encrypt, and kept: Encrypt stays off and the message stays up from then on
let keyError;
const keyFailed = (e) => `Can't load my key (${e.message}). Use your own email app or a terminal, below.`;
key.catch((e) => {
  keyError = e;
  button.disabled = true;
  status.textContent = keyFailed(e);
});

// Only reached once OpenPGP.js has loaded
$('pgp-unavailable').hidden = true;
$('pgp-form').hidden = false;

$('pgp-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const text = message.value.trim();
  if (!text) {
    status.textContent = 'Write a message first.';
    return;
  }
  button.disabled = true;
  status.textContent = 'Encrypting...';
  try {
    const armored = await encrypt({ message: await createMessage({ text }), encryptionKeys: await key });
    const base = `mailto:${EMAIL}?subject=${encodeURIComponent(SUBJECT)}`;
    const withBody = `${base}&body=${encodeURIComponent(armored.replace(/\r?\n/g, '\r\n'))}`;
    const fits = withBody.length <= MAX_LINK;
    output.value = armored;
    mail.href = fits ? withBody : base;
    tooLong.hidden = fits;
    result.hidden = false;
    status.textContent = 'Encrypted. Only I can read it now.';
  } catch (e) {
    status.textContent = keyError ? keyFailed(keyError) : `Could not encrypt: ${e.message}`;
  } finally {
    button.disabled = Boolean(keyError);
  }
});

// Editing the message again means the encrypted copy is out of date
message.addEventListener('input', () => {
  result.hidden = true;
  if (!keyError) status.textContent = '';
});

$('pgp-copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(output.value);
    status.textContent = 'Copied.';
  } catch {
    output.select();
    status.textContent = 'Select the text and copy it.';
  }
});
