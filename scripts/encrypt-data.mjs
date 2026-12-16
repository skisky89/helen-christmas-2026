#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function loadKeys() {
  const keysPath = path.join(rootDir, 'private-src', 'keys.json');
  const fileKeys = fs.existsSync(keysPath)
    ? JSON.parse(fs.readFileSync(keysPath, 'utf8'))
    : {};
  const familyKey = process.env.FAMILY_KEY || fileKeys.familyKey;
  const parentsPin = process.env.PARENTS_PIN || fileKeys.parentsPin;
  if (!familyKey || !parentsPin) {
    throw new Error('Missing FAMILY_KEY / PARENTS_PIN (set env vars or private-src/keys.json)');
  }
  return { familyKey, parentsPin };
}

function encryptPayload(jsonText, passphrase, iterations) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(
    Buffer.from(passphrase, 'utf8'),
    salt,
    iterations,
    32,
    'sha256'
  );
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(Buffer.from(jsonText, 'utf8')),
    cipher.final()
  ]);
  const tag = cipher.getAuthTag();
  const combined = Buffer.concat([encrypted, tag]);

  return {
    v: 1,
    alg: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iter: iterations,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    ct: combined.toString('base64')
  };
}

const { familyKey, parentsPin } = loadKeys();

const familySrc = path.join(rootDir, 'private-src', 'family-data.json');
const parentsSrc = path.join(rootDir, 'private-src', 'parents-data.json');
const familyOut = path.join(rootDir, 'data', 'family.enc.json');
const parentsOut = path.join(rootDir, 'data', 'parents.enc.json');

const familyJson = JSON.stringify(JSON.parse(fs.readFileSync(familySrc, 'utf8')));
const parentsJson = JSON.stringify(JSON.parse(fs.readFileSync(parentsSrc, 'utf8')));

const familyEnc = encryptPayload(familyJson, familyKey, 200000);
const parentsEnc = encryptPayload(parentsJson, parentsPin, 310000);

fs.mkdirSync(path.join(rootDir, 'data'), { recursive: true });
fs.writeFileSync(familyOut, JSON.stringify(familyEnc, null, 2) + '\n', 'utf8');
fs.writeFileSync(parentsOut, JSON.stringify(parentsEnc, null, 2) + '\n', 'utf8');

console.log(`Encrypted family payload -> ${path.relative(rootDir, familyOut)} (${fs.statSync(familyOut).size} bytes)`);
console.log(`Encrypted parents payload -> ${path.relative(rootDir, parentsOut)} (${fs.statSync(parentsOut).size} bytes)`);
