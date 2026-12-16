#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const subtle = webcrypto.subtle;

function b64ToBytes(b64) {
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

function decodeTerms(encodedList) {
  return encodedList.map((b) => Buffer.from(b, 'base64').toString('utf8'));
}

async function webCryptoDecrypt(encObj, passphrase) {
  const keyMaterial = await subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const key = await subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: b64ToBytes(encObj.salt),
      iterations: encObj.iter,
      hash: 'SHA-256'
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );
  const plainBuf = await subtle.decrypt(
    { name: 'AES-GCM', iv: b64ToBytes(encObj.iv) },
    key,
    b64ToBytes(encObj.ct)
  );
  return JSON.parse(new TextDecoder().decode(plainBuf));
}

async function run() {
  const keysPath = path.join(rootDir, 'private-src', 'keys.json');
  const fileKeys = fs.existsSync(keysPath)
    ? JSON.parse(fs.readFileSync(keysPath, 'utf8'))
    : {};
  const familyKey = process.env.FAMILY_KEY || fileKeys.familyKey;
  const parentsPin = process.env.PARENTS_PIN || fileKeys.parentsPin;
  if (!familyKey || !parentsPin) {
    throw new Error('Missing FAMILY_KEY / PARENTS_PIN');
  }

  const familyEnc = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'family.enc.json'), 'utf8'));
  const parentsEnc = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'parents.enc.json'), 'utf8'));

  const fam = await webCryptoDecrypt(familyEnc, familyKey);
  if (!fam?.meta?.title || !fam?.attractions?.length) {
    throw new Error('Family decryption missing expected keys');
  }
  console.log(`OK: family.enc.json decrypted via Web Crypto (${fam.attractions.length} attractions, ${fam.dining.length} dining, ${fam.itinerary.length} days)`);

  const par = await webCryptoDecrypt(parentsEnc, parentsPin);
  if (!par?.vehicle?.zones?.length || !par?.packingLists?.length) {
    throw new Error('Parents decryption missing expected keys');
  }
  console.log(`OK: parents.enc.json decrypted via Web Crypto (${par.vehicle.zones.length} cargo zones, ${par.packingLists.length} packing lists)`);

  let wrongFamFailed = false;
  try {
    await webCryptoDecrypt(familyEnc, 'wrong-passphrase-check');
  } catch {
    wrongFamFailed = true;
  }
  let wrongPinFailed = false;
  try {
    await webCryptoDecrypt(parentsEnc, '999');
  } catch {
    wrongPinFailed = true;
  }
  if (!wrongFamFailed || !wrongPinFailed) {
    throw new Error('Wrong passcode did not fail decryption!');
  }
  console.log('OK: Wrong passcodes rejected by AES-GCM auth check');

  const famText = JSON.stringify(fam).toLowerCase();
  const forbiddenInFamily = decodeTerms([
    'c2FudGEgdG90ZQ==',
    'c3RvY2tpbmcgdG90ZQ==',
    'c3Rvd2Vk',
    'b3BhcXVlIGJsYWNr',
    'ZXhwZWRpdGlvbg==',
    'Zm9ydCB3YWx0b24='
  ]);
  for (const term of forbiddenInFamily) {
    if (famText.includes(term)) {
      throw new Error(`Spoiler term "${term}" found inside family-data.json!`);
    }
  }
  console.log('OK: Zero spoiler/parents-vault terms inside family payload');

  const forbiddenPublic = [
    ...decodeTerms([
      'cmljaGFyZHNvbg==',
      'bGVlc2E=',
      'NDA0LTI1OQ==',
      'bGVlc2FnaWxsZW4=',
      'NDA2NDAxMw==',
      'Zm9ydCB3YWx0b24=',
      'c3RvY2tpbmc=',
      'ZXhwZWRpdGlvbg==',
      'c2FudGE='
    ]),
    familyKey.toLowerCase()
  ];

  const checkFiles = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'private-src' || entry.name === '.git' || entry.name === 'node_modules') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else checkFiles.push(full);
    }
  }
  walk(rootDir);

  const leaks = [];
  for (const f of checkFiles) {
    if (/\.(webp|jpg|png|ico)$/i.test(f)) continue;
    const content = fs.readFileSync(f, 'utf8').toLowerCase();
    for (const term of forbiddenPublic) {
      if (content.includes(term)) {
        leaks.push(`${path.relative(rootDir, f)}: "${term}"`);
      }
    }
  }
  if (leaks.length > 0) {
    throw new Error(`Privacy scan failed! Found leaked terms:\n${leaks.join('\n')}`);
  }
  console.log(`OK: Privacy scan clean across ${checkFiles.length} public files`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
