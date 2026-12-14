// Static (GitHub Pages) mode: data.enc.json is published encrypted by scripts/build-site.js.
// Signing in derives the AES key from username + password; the key (not the password) is kept in
// browser storage so the hourly data refreshes don't sign people out.
export const isStatic = !!window.TT_STATIC;

const STORE_KEY = 'tt_key';
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const toB64 = (u8) => btoa(String.fromCharCode(...u8));

async function fetchPayload() {
  const res = await fetch('data.enc.json', { cache: 'no-store' });
  if (!res.ok) throw new Error(`Could not load dashboard data (${res.status}).`);
  return res.json();
}

async function decrypt(rawKey, p) {
  const key = await crypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['decrypt']);
  const buf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(p.iv) }, key, b64(p.data));
  return JSON.parse(new TextDecoder().decode(buf));
}

function storedKey() {
  try { return sessionStorage.getItem(STORE_KEY) || localStorage.getItem(STORE_KEY); } catch { return null; }
}

export function signOut() {
  try { sessionStorage.removeItem(STORE_KEY); localStorage.removeItem(STORE_KEY); } catch { /* storage blocked */ }
}

export const hasSession = () => !!storedKey();

export async function signIn(username, password, remember) {
  const p = await fetchPayload();
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(`${username}\n${password}`), 'PBKDF2', false, ['deriveBits']);
  const raw = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: b64(p.salt), iterations: p.iterations }, base, 256));
  try {
    await decrypt(raw, p);
  } catch {
    throw new Error('Incorrect username or password.');
  }
  signOut();
  try { (remember ? localStorage : sessionStorage).setItem(STORE_KEY, toB64(raw)); } catch { /* storage blocked */ }
}

// Returns the decrypted bundle, or null when not signed in / the password has changed
export async function loadBundle() {
  const k = storedKey();
  if (!k) return null;
  const p = await fetchPayload();
  try {
    return await decrypt(b64(k), p);
  } catch {
    signOut();
    return null;
  }
}
