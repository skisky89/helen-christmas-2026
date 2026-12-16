const STORAGE_KEY = 'hc26_family_key';
const SYNC_URL_STORAGE_KEY = 'hc26_apps_script_url';

function b64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export function parseAndCleanHash() {
  const rawHash = window.location.hash || '';
  if (!rawHash || rawHash.length < 2) {
    return { key: null, sync: null };
  }
  const params = new URLSearchParams(rawHash.slice(1));
  const key = params.get('key');
  const sync = params.get('sync');
  if (key || sync) {
    try {
      window.history.replaceState(
        null,
        '',
        window.location.pathname + window.location.search
      );
    } catch {
      // Ignore if history API is restricted
    }
  }
  return { key, sync };
}

export function getStoredFamilyKey() {
  try {
    return localStorage.getItem(STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function saveStoredFamilyKey(key) {
  try {
    localStorage.setItem(STORAGE_KEY, key);
  } catch {
    // Ignore storage quota issues
  }
}

export function clearStoredFamilyKey() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export function getStoredSyncUrl() {
  try {
    return localStorage.getItem(SYNC_URL_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function saveStoredSyncUrl(url) {
  try {
    const clean = (url || '').trim();
    if (clean) {
      localStorage.setItem(SYNC_URL_STORAGE_KEY, clean);
    } else {
      localStorage.removeItem(SYNC_URL_STORAGE_KEY);
    }
  } catch {
    // Ignore
  }
}

export async function decryptEncJson(url, passphrase) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`Could not load encrypted data (${res.status})`);
  }
  const enc = await res.json();
  const subtle = window.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API is unavailable in this browser context.');
  }

  const keyMaterial = await subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  const aesKey = await subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: b64ToBytes(enc.salt),
      iterations: enc.iter,
      hash: 'SHA-256'
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );

  const plainBuf = await subtle.decrypt(
    { name: 'AES-GCM', iv: b64ToBytes(enc.iv) },
    aesKey,
    b64ToBytes(enc.ct)
  );

  return JSON.parse(new TextDecoder().decode(plainBuf));
}
