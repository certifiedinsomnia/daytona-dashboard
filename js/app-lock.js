// App Lock logic that doesn't touch the DOM: storage keying, PIN hashing,
// and lockout timing. Kept separate from app.js so it can be unit-tested
// in node without Firebase or a browser. The WebAuthn calls and screens
// live in app.js, since they need a real device anyway.
//
// The lock is per device and per account, and it's opt-in: each person
// turns it on for their own account on their own phone. Storage is keyed
// by the signed-in user's Firebase uid (opaque, so the key doesn't carry
// an email address), which means one person's lock can never gate, or be
// removed by, another person's sign-in on the same device. Biometrics
// never leave the device: only the public credential ID is stored. The
// PIN is stored only as a salted PBKDF2-SHA256 hash. This blocks the
// interface on top of Google sign-in; it doesn't encrypt the offline trip
// copy, and Firestore rules remain the real boundary.

export const PIN_ITERATIONS = 310000; // same as Personal Dashboard
export const RELOCK_AFTER_MS = 5 * 60 * 1000;
const KEY_PREFIX = "daytona_app_lock_v1:";

export const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
export const unb64 = (str) => Uint8Array.from(atob(str), (c) => c.charCodeAt(0));
export const b64url = (buf) => b64(buf).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const unb64url = (str) => unb64(str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - str.length % 4) % 4));

/* One storage key per signed-in account. Firebase always provides a uid;
   the cleaned email is only a fallback for a user object without one.
   No identity means no key, and no key means no lock: someone who hasn't
   signed in (or hasn't opted in) is never gated. */
export function lockStorageKey(user) {
  const uid = String(user?.uid || "").trim();
  if (uid) return KEY_PREFIX + "uid:" + encodeURIComponent(uid);
  const email = String(user?.email || "").trim().toLowerCase();
  if (email) return KEY_PREFIX + "email:" + encodeURIComponent(email);
  return null;
}

const isPinRecord = (p) =>
  !!p && typeof p.salt === "string" && p.salt.length > 0 &&
  typeof p.hash === "string" && p.hash.length > 0;
const isWebauthnRecord = (w) => !!w && typeof w.credId === "string" && w.credId.length > 0;

/* Read this account's lock config from a Storage-like object. Malformed
   methods are dropped rather than trusted, so a corrupted record can't
   crash the lock screen or strand someone outside their own trip. */
export function loadLock(storage, user) {
  const key = lockStorageKey(user);
  if (!key) return null;
  let v;
  try { v = JSON.parse(storage.getItem(key) || "null"); } catch { return null; }
  if (!v || v.v !== 1) return null;
  const cfg = {
    v: 1,
    fails: Number.isFinite(v.fails) && v.fails > 0 ? Math.floor(v.fails) : 0,
    lockUntil: Number.isFinite(v.lockUntil) && v.lockUntil > 0 ? v.lockUntil : 0,
  };
  if (isPinRecord(v.pin)) cfg.pin = v.pin;
  if (isWebauthnRecord(v.webauthn)) cfg.webauthn = { credId: v.webauthn.credId };
  return cfg.pin || cfg.webauthn ? cfg : null;
}
export function saveLock(storage, user, cfg) {
  const key = lockStorageKey(user);
  if (!key) return;
  try {
    if (cfg && (cfg.pin || cfg.webauthn)) storage.setItem(key, JSON.stringify(cfg));
    else storage.removeItem(key);
  } catch { /* storage unavailable: the lock simply doesn't persist */ }
}
export const lockEnabledFor = (storage, user) => loadLock(storage, user) !== null;

/* ---------- PIN ---------- */
async function pinHash(pin, saltBytes, iterations) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: saltBytes, iterations }, key, 256);
  return new Uint8Array(bits);
}
export async function makePinRecord(pin) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { salt: b64(salt), hash: b64(await pinHash(pin, salt, PIN_ITERATIONS)), iter: PIN_ITERATIONS };
}
export async function verifyPinRecord(pin, record) {
  if (!isPinRecord(record)) return false;
  // Trust the stored iteration count only within sane bounds, so a
  // tampered record can't hang the unlock with an absurd workload.
  const iter = Number.isInteger(record.iter) && record.iter >= 1 && record.iter <= 2000000
    ? record.iter : PIN_ITERATIONS;
  let got, want;
  try {
    got = await pinHash(String(pin ?? ""), unb64(record.salt), iter);
    want = unb64(record.hash);
  } catch { return false; }
  if (got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got[i] ^ want[i];
  return diff === 0;
}
const WEAK_PINS = new Set(["000000","111111","123456","654321","121212","112233","123123","666666","888888","999999","012345","123321"]);
export function pinProblem(pin) {
  if (!/^\d{6}$/.test(pin)) return "PIN must be exactly 6 digits.";
  if (WEAK_PINS.has(pin) || /^(\d)\1{5}$/.test(pin)) return "That PIN is too easy to guess. Pick another one.";
  return "";
}

/* ---------- Lockout and relock timing (same shape as Personal) ---------- */
// Every wrong PIN earns a growing pause before the next try. From the
// fifth wrong try the PIN itself locks for a while: 30s, doubling each
// time, capped at 15 minutes. Face ID and the sign-out escape stay
// available the whole time, so the lockout slows guessing without ever
// trapping the owner.
export function recordFailedPin(cfg, now = Date.now()) {
  const next = { ...cfg, fails: (cfg?.fails || 0) + 1, lockUntil: cfg?.lockUntil || 0 };
  if (next.fails >= 5) {
    next.lockUntil = now + Math.min(30 * 2 ** (next.fails - 5), 900) * 1000;
  }
  const delayMs = Math.min(1000 * 2 ** Math.min(next.fails, 4), 16000);
  return { cfg: next, delayMs };
}
export const pinLockedForMs = (cfg, now = Date.now()) => Math.max(0, (cfg?.lockUntil || 0) - now);
// Strictly more than five minutes hidden relocks; exactly five doesn't.
export const shouldRelock = (hiddenAt, now = Date.now()) =>
  !!hiddenAt && now - hiddenAt > RELOCK_AFTER_MS;
