import { firebaseConfig, ownerEmails, writerEmails, isPlaceholderConfig } from "./firebase-config.js";
import { renderAll, renderListingSheet, withUnits, STAGES, TITLES, esc } from "./render.js";
import {
  b64url, unb64url, loadLock as loadLockFor, saveLock as saveLockFor,
  lockEnabledFor, makePinRecord, verifyPinRecord, pinProblem,
  recordFailedPin, pinLockedForMs, shouldRelock,
} from "./app-lock.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

let toastTimer;
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 2600);
}

const state = { user: null, data: null, cacheSyncedAt: "", statuses: {}, filters: {} };
let db = null, fs = null;
let authRef = null, authModRef = null; // for the in-app "set password" sheet
let countdownTimer = null;
/* App Lock session state. `unlocked` starts false on every open/reload and
   only flips when this account has no lock on this device, or when Face ID
   / PIN verifies. `sessionGen` invalidates Firestore callbacks that were
   already in flight when the app relocked or signed out, so a late
   snapshot can't repaint housing data behind the lock screen or re-cache it
   after a sign-out cleared it. */
let unlocked = false;
let hiddenAt = 0;
let sessionGen = 0;
let activeTab = "home";
let openListingId = null;
let enterAppFn = null;
let stopDataFn = null;
let signOutFn = null;
let lockScreenTimer = null;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const cleanEmail = (v) => String(v || "").trim().toLowerCase();
// localStorage is per-origin and Personal Dashboard shares this origin,
// so Daytona keeps its own key for the pending email-link sign-in.
const EMAIL_LINK_KEY = "daytona_email_for_signin";
// Private housing data is cached only in localStorage after an allowed,
// verified user signs in. It never goes in Cache Storage or the public shell.
const TRIP_CACHE_KEY = "daytona_housing_cache_v1";

const isValidTripData = (parsed) =>
  !!parsed && typeof parsed === "object" && !!parsed.trip;
function parseTripPayload(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    return isValidTripData(parsed) ? parsed : null;
  } catch { return null; }
}
function clearCachedTripData() {
  state.cacheSyncedAt = "";
  try { localStorage.removeItem(TRIP_CACHE_KEY); } catch {}
}
function readCachedTripData() {
  let envelope;
  try { envelope = JSON.parse(localStorage.getItem(TRIP_CACHE_KEY) || ""); }
  catch { clearCachedTripData(); return null; }
  const data = parseTripPayload(envelope?.payload);
  const syncedAt = typeof envelope?.syncedAt === "string" ? envelope.syncedAt : "";
  if (!data || Number.isNaN(new Date(syncedAt).getTime())) {
    clearCachedTripData();
    return null;
  }
  return { data, syncedAt };
}
function cacheTripData(raw, data = parseTripPayload(raw)) {
  if (!data || !isValidTripData(data)) return "";
  const syncedAt = new Date().toISOString();
  try {
    localStorage.setItem(TRIP_CACHE_KEY, JSON.stringify({ payload: raw, syncedAt }));
    state.cacheSyncedAt = syncedAt;
    return syncedAt;
  } catch { return ""; }
}
function formatSyncTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "an unknown time";
  return d.toLocaleString("en-US", {
    month: "short", day: "numeric", year: "numeric",
    hour: "numeric", minute: "2-digit", hour12: true,
  }).replace(/\s?(AM|PM)/i, (m) => m.trim().toLowerCase());
}
/* Owner-only build line: created only inside the unlocked owner app, and
   removed again by clearSensitiveDom, so it never exists on a gate screen.
   APP_VERSION matches the service worker cache name in sw.js. */
const APP_VERSION = "v11";
function fmtOwnerTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-US", {
    month: "short", day: "numeric", year: "numeric",
    hour: "numeric", minute: "2-digit", hour12: true,
  }).replace(/\s?(AM|PM)/i, (m) => m.trim().toLowerCase());
}

function renderOwnerMeta() {
  const app = $("#app");
  if (!app || app.hidden) return;
  let el = document.getElementById("ownerMeta");
  if (!el) {
    el = document.createElement("footer");
    el.id = "ownerMeta";
    el.className = "owner-meta";
    app.appendChild(el);
  }
  const when = state.cacheSyncedAt ? ` · Data updated ${fmtOwnerTime(state.cacheSyncedAt)}` : "";
  el.textContent = `${APP_VERSION}${when}`;
}
function setDataStatus(message = "") {
  const el = $("#dataStatus");
  if (!el) return;
  el.textContent = message;
  el.hidden = !message;
}
function showSavedDataStatus(reason = "checking") {
  if (!state.data) return;
  const synced = state.cacheSyncedAt
    ? ` Last synced ${formatSyncTime(state.cacheSyncedAt)}.`
    : "";
  const messages = {
    checking: `Showing saved housing data.${synced} Checking for updates...`,
    offline: `You're offline. Showing saved housing data.${synced}`,
    error: `Couldn't reach the cloud copy. Showing saved housing data.${synced}`,
    missing: `The cloud copy isn't available right now. Showing saved housing data.${synced}`,
    invalid: `The cloud copy couldn't be read. Showing saved housing data.${synced}`,
  };
  setDataStatus(messages[reason] || messages.checking);
}
function applyTripData(raw, data, { cache = true } = {}) {
  if (!unlocked) return; // locked or signed out: nothing lands in state or cache
  state.data = data;
  if (cache) cacheTripData(raw, data);
  render();
}

/* ---------- Gate screens ---------- */
function showGate(html) { $("#gate").innerHTML = `<div class="gate-card">${html}</div>`; $("#gate").hidden = false; $("#app").hidden = true; }
const brandHead = (title = "Daytona Housing") => `<div class="brand-head"><h1>${esc(title)}</h1></div>`;
function showSetup() {
  showGate(`
    ${brandHead()}
    <div class="gate-body">
      <p class="muted">The app is ready; it just needs Firebase connected.</p>
      <div class="stack">
        <p>Fill in <code>firebaseConfig</code> and the owner emails in <code>js/firebase-config.js</code>, enable Google sign-in and Firestore, then paste the rules from <code>firestore.rules</code>.</p>
        <p class="note">Step-by-step details are in README.md. Until the config is filled in, the app stops at this screen and shows no data.</p>
      </div>
    </div>`);
}
function showSignIn(handlers, error = "", busy = false, notice = "", emailOverride = "") {
  const onGoogle = typeof handlers === "function" ? handlers : handlers?.google;
  const onEmailLink = typeof handlers === "function" ? null : handlers?.emailLink;
  const onPasteLink = typeof handlers === "function" ? null : handlers?.pasteLink;
  const onPassword = typeof handlers === "function" ? null : handlers?.password;
  const onReset = typeof handlers === "function" ? null : handlers?.resetPassword;
  const savedEmail = cleanEmail(emailOverride || localStorage.getItem(EMAIL_LINK_KEY) || "");
  showGate(`
    ${brandHead()}
    <div class="gate-body">
    <p class="muted">Sign in to see the housing search. Only the allowed emails can view it.</p>
    <div class="stack">
      ${notice ? `<p class="note">${esc(notice)}</p>` : ""}
      ${error ? `<p class="note down">${esc(error)}</p>` : ""}
      <button id="signInBtn" class="btn btn-primary btn-block" type="button" ${busy ? "disabled" : ""}>${busy ? "Working..." : "Sign in with Google"}</button>
      ${onPassword ? `<div class="form-grid">
        <label>Email<input id="emailLinkInput" type="email" inputmode="email" autocomplete="email" maxlength="160" value="${esc(savedEmail)}" placeholder="you@example.com"></label>
        <form id="passwordForm" class="form-grid">
          <label>Password<input id="passwordInput" type="password" autocomplete="current-password" maxlength="256" placeholder="Your dashboard password"></label>
          <button class="btn btn-block" type="submit" ${busy ? "disabled" : ""}>Sign in with password</button>
        </form>
        <button id="resetPasswordBtn" class="btn btn-ghost btn-block" type="button" ${busy ? "disabled" : ""}>Set or reset password by email</button>
        <p class="note">First time here? Tap "Set or reset password by email" and Firebase emails you a link where you choose your own password. That email has its own generous daily limit, unlike the 5-a-day sign-in links. The same password will work across the dashboards once each one gets this form.</p>
      </div>` : ""}
      ${onEmailLink ? `<div class="form-grid">
        <button id="emailLinkBtn" class="btn btn-block" type="button" ${busy ? "disabled" : ""}>Send sign-in link</button>
        <p class="note">Passwordless one-time link. Firebase only sends 5 of these a day for all four dashboards together, so password or Google is the reliable way in.</p>
      </div>` : ""}
      ${onPasteLink ? `<form id="pasteLinkForm" class="form-grid">
        <label>Paste sign-in link<input id="pasteLinkInput" type="text" inputmode="url" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="4096" placeholder="Paste the full link from your email" required></label>
        <button class="btn btn-block" type="submit" ${busy ? "disabled" : ""}>Complete sign-in</button>
        <p class="note">In the Home Screen app, request a sign-in link, copy it from your email, paste it here.</p>
      </form>` : ""}
    </div>
    </div>`);
  $("#signInBtn").addEventListener("click", onGoogle);
  $("#passwordForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    // The password goes straight to Firebase Auth over HTTPS. It is never
    // stored, logged, or rendered back into the page.
    onPassword(cleanEmail($("#emailLinkInput").value), $("#passwordInput").value);
  });
  $("#resetPasswordBtn")?.addEventListener("click", () => onReset(cleanEmail($("#emailLinkInput").value)));
  $("#emailLinkBtn")?.addEventListener("click", () => onEmailLink(cleanEmail($("#emailLinkInput")?.value || "")));
  $("#pasteLinkForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    // The pasted link is passed straight to the auth handler. It is never
    // rendered back into the page, logged, or stored.
    onPasteLink(cleanEmail($("#emailLinkInput")?.value || ""), $("#pasteLinkInput").value);
  });
}
const authErrorText = (err) => {
  const code = String(err?.code || "auth/unknown");
  const msg = String(err?.message || "Sign-in failed.").replace(/^Firebase:\s*/, "").slice(0, 240);
  return `Sign-in failed (${code}). ${msg}`;
};
const PASTED_LINK_ERROR = "That does not look like a Daytona Housing sign-in link. Copy the full link from the email and paste it again.";
function parsePastedSignInLink(raw) {
  const text = String(raw || "").trim();
  const match = text.match(/https:\/\/[^\s<>"']+/i);
  if (!match) return null;
  let url;
  try { url = new URL(match[0].replace(/[.,;:!?)\]}]+$/, "")); } catch { return null; }
  const authDomain = String(firebaseConfig.authDomain || "").toLowerCase();
  if (
    url.protocol !== "https:" ||
    url.username || url.password ||
    (url.port && url.port !== "443") ||
    url.hostname.toLowerCase() !== authDomain ||
    url.pathname !== "/__/auth/action" ||
    url.searchParams.get("mode") !== "signIn" ||
    !url.searchParams.get("oobCode")
  ) return null;
  const apiKey = url.searchParams.get("apiKey");
  if (apiKey && apiKey !== firebaseConfig.apiKey) return null;
  const continueUrl = url.searchParams.get("continueUrl");
  if (continueUrl) {
    let target;
    try { target = new URL(continueUrl); } catch { return null; }
    if (
      target.protocol !== "https:" ||
      target.hostname !== "certifiedinsomnia.github.io" ||
      target.pathname !== "/daytona-dashboard/"
    ) return null;
  }
  return url;
}
const pastedLinkErrorText = (err) => {
  const code = String(err?.code || "");
  if (/invalid-action-code|expired-action-code/.test(code)) {
    return "This sign-in link has expired or was already used. Request a new sign-in link, then copy the newest link from your email and paste it here. Do not tap the link first.";
  }
  if (/invalid-email|missing-email/.test(code)) {
    return "Enter the same email the sign-in link was sent to, then paste the link again.";
  }
  if (/operation-not-allowed/.test(code)) {
    return "Email link sign-in is not enabled yet in Firebase Authentication.";
  }
  if (/network-request-failed|too-many-requests/.test(code)) {
    return `Sign-in could not reach Firebase (${code}). Check your connection, wait a moment, and try the same link again.`;
  }
  return authErrorText(err);
};
function showDenied(email, onSignOut) {
  showGate(`
    ${brandHead()}
    <div class="gate-body">
      <h2>No access</h2>
      <p class="muted">The account ${esc(email)} is not on this dashboard's owner list.</p>
      <div class="stack"><button id="deniedOut" class="btn btn-block" type="button">Sign out</button></div>
    </div>`);
  $("#deniedOut").addEventListener("click", onSignOut);
}

/* ---------- App Lock: Face ID (WebAuthn) / PIN, per device + account ----------
   Mirrors the Charlotte / Personal Dashboard lock. This dashboard has one
   viewer for now, but the config stays keyed by the signed-in uid (see
   js/app-lock.js), so adding a viewer later needs no lock rework. The lock
   is opt-in: no lock on this device, no lock screen. */
const loadLock = () => loadLockFor(localStorage, state.user);
const saveLock = (cfg) => saveLockFor(localStorage, state.user, cfg);
const lockEnabled = () => lockEnabledFor(localStorage, state.user);
const verifyPin = (pin) => verifyPinRecord(pin, loadLock()?.pin);

const webauthnAvailable = () => !!(window.PublicKeyCredential && navigator.credentials?.create && navigator.credentials?.get);
async function registerFaceId() {
  if (!webauthnAvailable()) throw new Error("unsupported");
  const cred = await navigator.credentials.create({ publicKey: {
    challenge: crypto.getRandomValues(new Uint8Array(32)),
    rp: { name: "Daytona Housing" },
    // A random user handle, not the uid or email: Personal shares this
    // origin (so it shares the WebAuthn relying party), and several apps can
    // register on one device. Random handles keep every credential
    // distinct, and nothing identifying rides along in the passkey label.
    user: { id: crypto.getRandomValues(new Uint8Array(16)), name: "daytona-dashboard", displayName: "Daytona Housing" },
    pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "preferred" },
    attestation: "none",
    timeout: 60000,
  }});
  if (!cred?.rawId) throw new Error("no-credential");
  return b64url(cred.rawId);
}
async function verifyFaceId() {
  const cfg = loadLock();
  if (!cfg?.webauthn?.credId || !webauthnAvailable()) return false;
  // allowCredentials pins the prompt to this account's own credential, so
  // another app's Face ID registration on the same phone can't answer
  // this challenge. userVerification "required" means the browser won't
  // return an assertion without a real Face ID / device-PIN check.
  const assertion = await navigator.credentials.get({ publicKey: {
    challenge: crypto.getRandomValues(new Uint8Array(32)),
    allowCredentials: [{ type: "public-key", id: unb64url(cfg.webauthn.credId) }],
    userVerification: "required",
    timeout: 60000,
  }});
  return !!assertion;
}

function clearSensitiveDom() {
  state.data = null;
  state.cacheSyncedAt = "";
  setDataStatus("");
  $$(".tab-page").forEach((el) => { el.innerHTML = ""; });
  const om = document.getElementById("ownerMeta"); if (om) om.remove();
  const dlg = $("#sheet");
  if (dlg.open) dlg.close();
  dlg.innerHTML = "";
  // A "Copied: ..." toast can carry a confirmation code, so it goes too.
  const t = $("#toast");
  t.textContent = "";
  t.classList.remove("show");
}
function relock() {
  if (!state.user || !lockEnabled()) return;
  unlocked = false;
  sessionGen++; // in-flight snapshots from the unlocked session are now stale
  if (stopDataFn) stopDataFn();
  clearSensitiveDom(); // housing data leaves the DOM before the lock screen shows
  showLockScreen();
}
function showLockScreen(error = "", { autoFace = true, holdMs = 0 } = {}) {
  clearTimeout(lockScreenTimer); lockScreenTimer = null;
  // A Face ID prompt or PIN hash can resolve after the sign-out escape.
  // Every handler below checks it's still answering for the same account,
  // so a late success can't unlock a session that no longer exists.
  const user = state.user;
  const still = () => !!user && state.user === user;
  const cfg = loadLock() || {};
  const waitMs = pinLockedForMs(cfg);
  const pinDisabled = waitMs > 0 || holdMs > 0;
  showGate(`
    ${brandHead()}
    <div class="gate-body">
    <h2>Locked</h2>
    <p class="muted">Unlock to view the housing search.</p>
    <div class="stack">
      ${cfg.webauthn ? `<button id="lockFaceBtn" class="btn btn-primary btn-block" type="button">Unlock with Face ID</button>` : ""}
      ${cfg.pin ? `<form id="lockPinForm" class="form-grid">
        <label>6-digit PIN<input id="lockPinInput" class="pin-input" type="password" inputmode="numeric" autocomplete="off"
          pattern="[0-9]{6}" maxlength="6" ${pinDisabled ? "disabled" : ""}></label>
        <button class="btn ${cfg.webauthn ? "" : "btn-primary"} btn-block" type="submit" ${pinDisabled ? "disabled" : ""}>Unlock with PIN</button>
      </form>` : ""}
      ${waitMs ? `<p class="note down">Too many wrong tries. The PIN works again in ${Math.ceil(waitMs / 1000)}s${cfg.webauthn ? ", or use Face ID" : ""}. Signing out below always works.</p>` : ""}
      ${error ? `<p class="note down">${esc(error)}</p>` : ""}
      <button id="lockEscapeBtn" class="btn btn-ghost btn-block" type="button">Sign out and use Google sign-in</button>
      <p class="note">Signing out removes your app lock and the saved copy on this device. Your data stays in your account.</p>
    </div>
    </div>`);
  const unlock = () => {
    if (!still() || !enterAppFn) return;
    clearTimeout(lockScreenTimer); lockScreenTimer = null;
    const c = loadLock(); if (c) { c.fails = 0; c.lockUntil = 0; saveLock(c); }
    unlocked = true;
    enterAppFn();
  };
  $("#lockFaceBtn")?.addEventListener("click", async () => {
    try { if (await verifyFaceId()) unlock(); else if (still()) showLockScreen("Face ID did not verify. Try again or use your PIN.", { autoFace: false }); }
    catch { if (still()) showLockScreen("Face ID was cancelled or unavailable. Use your PIN, or sign out and use Google sign-in.", { autoFace: false }); }
  });
  $("#lockPinForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const pin = $("#lockPinInput").value.trim();
    const c = loadLock() || {};
    if (pinLockedForMs(c) > 0) { showLockScreen("", { autoFace: false }); return; }
    if (await verifyPin(pin)) { unlock(); return; }
    if (unlocked || !still()) return; // Face ID won, or signed out, mid-hash
    const { cfg: next, delayMs } = recordFailedPin(c);
    saveLock(next);
    const left = 5 - next.fails;
    showLockScreen(`Wrong PIN.${left > 0 ? ` ${left} ${left === 1 ? "try" : "tries"} before a temporary lock.` : ""}`,
      { autoFace: false, holdMs: delayMs });
  });
  // The escape hatch is always here, lockout or not: nobody gets trapped
  // outside their own trip because a phone forgot a face or a PIN.
  $("#lockEscapeBtn").addEventListener("click", async () => {
    clearTimeout(lockScreenTimer); lockScreenTimer = null;
    if (signOutFn) await signOutFn();
  });
  // Re-enable the PIN on schedule after a wrong-try pause or a temporary
  // lock, without re-firing the Face ID prompt at someone who's typing.
  const refreshMs = Math.max(holdMs, waitMs ? waitMs + 250 : 0);
  if (refreshMs) lockScreenTimer = setTimeout(() => { if (!unlocked && still()) showLockScreen("", { autoFace: false }); }, refreshMs);
  if (cfg.webauthn && autoFace && !error) {
    verifyFaceId().then((ok) => { if (ok && !unlocked) unlock(); }).catch(() => {});
  }
}
function checkRelock() {
  if (unlocked && lockEnabled() && shouldRelock(hiddenAt)) relock();
  hiddenAt = 0;
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  checkRelock();
});
window.addEventListener("pagehide", () => { hiddenAt = Date.now(); });
// iOS Home Screen apps do not always fire visibilitychange on resume.
window.addEventListener("pageshow", checkRelock);
window.addEventListener("focus", checkRelock);

/* ---------- App Lock settings (header button, works without housing data) ---------- */
function openSheet(title, bodyHtml) {
  const dlg = $("#sheet");
  dlg.innerHTML = `<div class="sheet-inner">
    <div class="sheet-head"><h2>${esc(title)}</h2><button class="btn btn-ghost" type="button" data-close>Close</button></div>
    ${bodyHtml}</div>`;
  if (!dlg.open) dlg.showModal();
  $("[data-close]", dlg).addEventListener("click", () => dlg.close());
  return dlg;
}
function openAppLockSettings() {
  if (!state.user || !unlocked) return;
  const cfg = loadLock();
  const on = !!cfg;
  const methods = [cfg?.webauthn ? "Face ID" : "", cfg?.pin ? "PIN" : ""].filter(Boolean).join(" + ");
  const dlg = openSheet("App Lock", `
    <div class="group">
      <p>${on ? `App Lock is on for this account on this device: <b>${esc(methods)}</b>. Opening the app asks you first, and it locks again after the app has been in the background for more than 5 minutes.`
               : "App Lock is off. Add Face ID or a PIN so opening the app asks you first, without signing in to Google again."}</p>
      <p class="note">Signed in as ${esc(state.user.email || "")}. This setting applies only to your account on this device.</p>
      <p class="note">Biometrics never leave your phone, and the PIN is stored only as a salted hash. Honestly, though: this lock blocks the interface. It doesn't encrypt the trip copy saved on this device for offline use, so it isn't a substitute for your phone's own lock.</p>
    </div>
    <div class="section-head"><h2>Face ID</h2>${cfg?.webauthn ? `<span class="badge brand">On</span>` : ""}</div>
    <article class="card">
      <p class="note">${webauthnAvailable()
        ? "Your phone may call this a passkey for this site. Only its public credential ID is saved here."
        : "Face ID isn't available in this browser. You can still set a PIN below."}</p>
      ${webauthnAvailable() ? `<div class="row-actions">
        <button class="btn ${cfg?.webauthn ? "" : "btn-primary"}" type="button" data-lock="faceid">${cfg?.webauthn ? "Re-register Face ID" : "Enable Face ID"}</button>
        ${cfg?.webauthn ? `<button class="btn btn-danger" type="button" data-lock="remove-faceid">Remove Face ID</button>` : ""}
      </div>` : ""}
    </article>
    <div class="section-head"><h2>PIN</h2>${cfg?.pin ? `<span class="badge brand">On</span>` : ""}</div>
    <article class="card">
      <p class="note">A 6-digit PIN works as a backup when Face ID can't see you. Wrong tries pause the PIN, then lock it for a while.</p>
      <div class="row-actions">
        <button class="btn ${!cfg?.pin && !webauthnAvailable() ? "btn-primary" : ""}" type="button" data-lock="pin">${cfg?.pin ? "Change PIN" : "Set PIN"}</button>
        ${cfg?.pin ? `<button class="btn btn-danger" type="button" data-lock="remove-pin">Remove PIN</button>` : ""}
      </div>
    </article>
    <div class="section-head"><h2>Sign-in password</h2></div>
    <article class="card">
      <p class="note">Set a password here while you're signed in, and you won't need the emailed sign-in links again. Firebase only sends 5 of those a day for all four dashboards together. Your password is yours: this app never sees it stored anywhere, and Firebase keeps only a salted hash.</p>
      <div class="row-actions">
        <button class="btn" type="button" data-lock="password">Set or change password</button>
      </div>
    </article>
    ${on ? `<div class="row-actions">
      <button class="btn" type="button" data-lock="now">Lock now</button>
      <button class="btn btn-danger" type="button" data-lock="off">Turn off App Lock</button>
    </div>
    <p class="note mt6">Signing out also removes your lock on this device, so you'd set it up again next time.</p>` : ""}`);
  dlg.querySelectorAll("[data-lock]").forEach((btn) =>
    btn.addEventListener("click", () => handleLockAction(btn.dataset.lock)));
}
function pinSheet({ title, current = false, onDone }) {
  const dlg = openSheet(title, `
    <form id="pinSheetForm" class="form-grid">
      ${current ? `<label>Current PIN<input name="currentPin" class="pin-input" type="password" inputmode="numeric" autocomplete="off" pattern="[0-9]{6}" maxlength="6" required></label>` : ""}
      <label>New 6-digit PIN<input name="newPin" class="pin-input" type="password" inputmode="numeric" autocomplete="new-password" pattern="[0-9]{6}" maxlength="6" required></label>
      <label>Confirm new PIN<input name="confirmPin" class="pin-input" type="password" inputmode="numeric" autocomplete="new-password" pattern="[0-9]{6}" maxlength="6" required></label>
      <p class="note down" id="pinSheetError" hidden></p>
      <button class="btn btn-primary btn-block" type="submit">Save PIN</button>
    </form>`);
  $("#pinSheetForm", dlg).addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const err = (m) => { const el = $("#pinSheetError", dlg); el.textContent = m; el.hidden = false; };
    if (current && !(await verifyPin(String(fd.get("currentPin") || "")))) { err("Current PIN is wrong."); return; }
    const pin = String(fd.get("newPin") || "");
    const problem = pinProblem(pin);
    if (problem) { err(problem); return; }
    if (pin !== String(fd.get("confirmPin") || "")) { err("PINs do not match."); return; }
    await onDone(pin);
    openAppLockSettings();
  });
}
/* Changing an existing lock takes a fresh Face ID or PIN check first, so a
   phone grabbed during the unlocked window can't quietly swap in someone
   else's face or PIN, or turn the lock off. */
async function confirmUnlock(actionLabel) {
  const cfg = loadLock() || {};
  if (cfg.webauthn) {
    try { if (await verifyFaceId()) return true; } catch { /* fall through to PIN */ }
  }
  if (!cfg.pin) return false;
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    const dlg = openSheet(actionLabel, `
      <form id="confirmPinForm" class="form-grid">
        <label>Enter your PIN to continue<input name="pin" class="pin-input" type="password" inputmode="numeric" autocomplete="off" pattern="[0-9]{6}" maxlength="6" required></label>
        <p class="note down" id="confirmPinError" hidden>Wrong PIN.</p>
        <button class="btn btn-primary btn-block" type="submit">Confirm</button>
      </form>`);
    dlg.addEventListener("close", () => done(false), { once: true });
    $("#confirmPinForm", dlg).addEventListener("submit", async (e) => {
      e.preventDefault();
      if (await verifyPin(String(new FormData(e.target).get("pin") || ""))) { done(true); dlg.close(); }
      else $("#confirmPinError", dlg).hidden = false;
    });
  });
}
function passwordSheet() {
  const dlg = openSheet("Sign-in password", `
    <form id="passwordSheetForm" class="form-grid">
      <p class="note">Signed in as ${esc(state.user.email || "")}. Choose at least 10 characters. A password manager entry for this site works well.</p>
      <label>New password<input name="newPassword" type="password" autocomplete="new-password" minlength="10" maxlength="256" required></label>
      <label>Confirm new password<input name="confirmPassword" type="password" autocomplete="new-password" minlength="10" maxlength="256" required></label>
      <p class="note down" id="passwordSheetError" hidden></p>
      <button class="btn btn-primary btn-block" type="submit">Save password</button>
    </form>`);
  $("#passwordSheetForm", dlg).addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const err = (m) => { const el = $("#passwordSheetError", dlg); el.textContent = m; el.hidden = false; };
    const pw = String(fd.get("newPassword") || "");
    if (pw.length < 10) { err("Use at least 10 characters."); return; }
    if (pw !== String(fd.get("confirmPassword") || "")) { err("Passwords do not match."); return; }
    if (!authRef?.currentUser || !authModRef) { err("Sign-in isn't ready yet. Reopen the app and try again."); return; }
    try {
      // updatePassword only works on the already signed-in, allowed
      // account. There's no sign-up anywhere in this app.
      await authModRef.updatePassword(authRef.currentUser, pw);
      toast("Password saved. You can sign in with it next time.");
      openAppLockSettings();
    } catch (e2) {
      const code = String(e2?.code || "");
      err(/requires-recent-login/.test(code)
        ? "Firebase wants a fresh sign-in first, because this session is older than a few minutes. Sign out, use \"Set or reset password by email\" on the sign-in screen instead, and that emailed link lets you choose the password directly."
        : /weak-password/.test(code) ? "Firebase thinks that password is too weak. Make it longer."
        : authErrorText(e2));
    }
  });
}
async function handleLockAction(action) {
  if (!state.user || !unlocked) return;
  if (action === "password") { passwordSheet(); return; }
  if (action === "now") { relock(); return; }
  if (action === "faceid") {
    if (lockEnabled() && !(await confirmUnlock("Confirm to change Face ID"))) { openAppLockSettings(); return; }
    try {
      const credId = await registerFaceId();
      const cfg = loadLock() || { v: 1, fails: 0, lockUntil: 0 };
      cfg.webauthn = { credId };
      saveLock(cfg);
      toast("Face ID lock is on");
    } catch { toast("Face ID setup was cancelled or is not available on this device."); }
    openAppLockSettings();
    return;
  }
  if (action === "pin") {
    const cfg = loadLock();
    // Changing a PIN proves the current PIN in the sheet itself. Adding
    // one next to an existing Face ID lock takes a Face ID check first.
    if (cfg && !cfg.pin && !(await confirmUnlock("Confirm to add a PIN"))) { openAppLockSettings(); return; }
    pinSheet({ title: cfg?.pin ? "Change PIN" : "Set PIN", current: !!cfg?.pin, onDone: async (pin) => {
      const next = loadLock() || { v: 1, fails: 0, lockUntil: 0 };
      next.pin = await makePinRecord(pin);
      next.fails = 0; next.lockUntil = 0;
      saveLock(next);
      toast("PIN lock is on");
    }});
    return;
  }
  if (action === "remove-faceid" || action === "remove-pin" || action === "off") {
    const label = action === "off" ? "Confirm to turn off App Lock"
      : action === "remove-pin" ? "Confirm to remove the PIN" : "Confirm to remove Face ID";
    if (!(await confirmUnlock(label))) { toast("App Lock is still on."); openAppLockSettings(); return; }
    if (action === "off") {
      saveLock(null);
      toast("App Lock is off");
    } else {
      const cfg = loadLock() || { v: 1, fails: 0, lockUntil: 0 };
      if (action === "remove-pin") { delete cfg.pin; cfg.fails = 0; cfg.lockUntil = 0; }
      else delete cfg.webauthn;
      saveLock(cfg); // removing the last method removes the lock entirely
      toast(lockEnabled() ? (action === "remove-pin" ? "PIN removed" : "Face ID removed") : "App Lock is off");
    }
    openAppLockSettings();
  }
}
$("#appLockBtn").addEventListener("click", openAppLockSettings);

/* ---------- Rendering ---------- */
const canWrite = () => writerEmails.includes(String(state.user?.email || "").toLowerCase());
const uiState = () => ({ statuses: state.statuses, filters: state.filters, canWrite: canWrite() });
function render() {
  if (!unlocked || !state.data) return;
  const searchFocused = document.activeElement?.matches?.("[data-search]");
  const pages = renderAll(state.data, uiState());
  for (const [key, html] of Object.entries(pages)) $(`[data-page="${key}"]`).innerHTML = html;
  renderOwnerMeta();
  // The CSP (style-src 'self') blocks inline style attributes, so bar
  // widths travel as data attributes and get applied through the CSSOM,
  // which the policy allows. Without this every bar renders full width.
  $$("[data-w]").forEach((el) => { el.style.width = `${el.dataset.w}%`; });
  $$("[data-l]").forEach((el) => { el.style.left = `${el.dataset.l}%`; });
  if (searchFocused) { const b = $("[data-search]"); if (b) { b.focus(); b.setSelectionRange(b.value.length, b.value.length); } }
}
function switchTab(tab) {
  if (!TITLES[tab]) tab = "home";
  activeTab = tab;
  $$(".nav-btn").forEach((b) => b.classList.toggle("is-active", b.dataset.tab === tab));
  $$(".tab-page").forEach((p) => { p.hidden = p.dataset.page !== tab; });
  $("#pageTitle").textContent = TITLES[tab][0];
  $("#pageSub").textContent = TITLES[tab][1];
  window.scrollTo({ top: 0 });
}
function showDataUnavailable() {
  // Trip data is updated by Muse through the backend service account, and
  // firestore.rules gives this client no write at all, so there's no import
  // screen here anymore. This only shows when the device has no saved copy
  // either; a saved copy always wins over an empty screen.
  if (!unlocked) return;
  $("#gate").hidden = true; $("#app").hidden = false;
  setDataStatus("");
  switchTab("home");
  $('[data-page="home"]').innerHTML = `
    <article class="card brand-card">
      <div class="brand-head"><h2>Daytona Housing</h2></div>
      <div class="brand-card-body">
      <h3>Housing data isn't available yet</h3>
      <p class="note group mt6">This device doesn't have a saved copy, and the cloud copy couldn't be loaded. Message Muse to check or update the housing data, then reopen the app.</p>
      </div>
    </article>`;
}

/* ---------- Listing sheet: one place to work one listing ----------
   Progress lives in the single progress document as a JSON payload
   string, which is exactly the shape firestore.rules already allows
   ({payload, updatedAt}, payload a string of at most 50000 chars, Duy
   the only writer). Stage, steps, notes, reply log and edited drafts
   all ride inside that payload, so the shared rules don't change. */
async function saveProgress(what = "Saved") {
  if (!db || !fs || !canWrite()) return false;
  const payload = JSON.stringify({ statuses: state.statuses });
  if (payload.length > 49000) { toast("Progress is too large to save. Trim old reply logs."); return false; }
  try {
    await fs.setDoc(fs.doc(db, "daytonaHousing", "progress"),
      { payload, updatedAt: fs.serverTimestamp() });
    toast(what); return true;
  } catch { toast("Couldn't save. Check your connection."); return false; }
}
function patchListing(id, patch) {
  const prev = state.statuses[id] || {};
  state.statuses = { ...state.statuses,
    [id]: { ...prev, ...patch, updatedAt: new Date().toISOString() } };
}
function openListing(id) {
  const l = state.data?.listings?.find((x) => x.id === id);
  if (!l) return;
  openListingId = id;
  const dlg = openSheet(withUnits(l.title), renderListingSheet(state.data, uiState(), id));
  dlg.addEventListener("close", () => { if (openListingId === id) openListingId = null; }, { once: true });
}
const refreshSheet = () => { if (openListingId) openListing(openListingId); };

document.addEventListener("click", async (e) => {
  const open = e.target.closest("[data-open-listing]");
  if (open) { openListing(open.dataset.openListing); return; }
  // "Work on this" on a card opens the sheet at the follow-up form, so the
  // request always carries a reason. The request itself is recorded by the
  // sheet button below.
  const work = e.target.closest("[data-work-listing]");
  if (work) { openListing(work.dataset.workListing);
    $("#followUpHead")?.scrollIntoView({ block: "start" }); return; }
  const id = openListingId;
  if (!id || !e.target.closest("#sheet")) return;
  const now = () => new Date().toISOString();
  if (e.target.closest("[data-copy-sheet]")) {
    const box = $("#sheetDraft");
    const text = box ? box.value
      : state.data?.drafts?.find((d) => d.listingId === id)?.text || "";
    try {
      await navigator.clipboard.writeText(text);
      const c = $("#copyConfirm");
      // Copying is not sending. Only Duy's explicit tap marks it sent.
      if (c && canWrite()) { c.hidden = false; c.scrollIntoView({ block: "nearest" }); }
      else toast("Message copied");
    } catch { toast("Copy failed. Long-press the text to select it."); }
    return;
  }
  if (!canWrite()) return;
  const cur = state.statuses[id] || {};
  // Follow-up request: written to the progress document, which a scheduled
  // Muse check reads. The app can't wake Muse, and the UI says so.
  if (e.target.closest("[data-followup-ask]")) {
    const reason = $("#followUpReason")?.value || "Check availability";
    const note = ($("#followUpNote")?.value || "").trim().slice(0, 240);
    patchListing(id, { followUp: { reason, note, requestedAt: now() } });
    // Only claim Muse is on it once the request really reached Firestore.
    if (!await saveProgress("Muse is on it. The next scheduled check will pick this up.")) {
      state.statuses = { ...state.statuses, [id]: cur }; render(); refreshSheet(); return;
    }
    render(); refreshSheet(); return;
  }
  if (e.target.closest("[data-followup-cancel]")) {
    const { followUp, ...rest } = cur;
    state.statuses = { ...state.statuses, [id]: { ...rest, updatedAt: now() } };
    render(); refreshSheet(); await saveProgress("Follow-up request cancelled"); return;
  }
  if (e.target.closest("[data-copy-dismiss]")) { $("#copyConfirm").hidden = true; return; }
  if (e.target.closest("[data-mark-messaged]")) {
    patchListing(id, { status: "Messaged",
      steps: { ...(cur.steps || {}), messageSent: now() },
      log: [...(cur.log || []), { at: now(), kind: "Sent", text: "Message sent by Duy." }] });
    render(); refreshSheet(); await saveProgress("Marked Messaged"); return;
  }
  if (e.target.closest("[data-advance]")) {
    const l = state.data.listings.find((x) => x.id === id);
    const stage = cur.status || l.defaultStatus || "New";
    const next = STAGES[Math.min(STAGES.indexOf("Booked"), STAGES.indexOf(stage) + 1)];
    patchListing(id, { status: next });
    render(); refreshSheet(); await saveProgress(`Moved to ${next}`); return;
  }
  if (e.target.closest("[data-save-draft]")) {
    patchListing(id, { draft: $("#sheetDraft")?.value ?? "" });
    await saveProgress("Draft edits saved"); return;
  }
  if (e.target.closest("[data-reset-draft]")) {
    const { draft, ...rest } = cur;
    state.statuses = { ...state.statuses, [id]: { ...rest, updatedAt: now() } };
    refreshSheet(); await saveProgress("Original draft restored"); return;
  }
  if (e.target.closest("[data-save-notes]")) {
    patchListing(id, { notes: $("#sheetNotes")?.value ?? "" });
    await saveProgress("Notes saved"); return;
  }
  if (e.target.closest("[data-add-reply]")) {
    const text = ($("#sheetReply")?.value || "").trim();
    if (!text) { toast("Write the reply first."); return; }
    const l = state.data.listings.find((x) => x.id === id);
    const stage = cur.status || l.defaultStatus || "New";
    patchListing(id, {
      status: STAGES.indexOf(stage) < STAGES.indexOf("Replied") ? "Replied" : stage,
      steps: { ...(cur.steps || {}), reply: now() },
      log: [...(cur.log || []), { at: now(), kind: "Reply", text }] });
    render(); refreshSheet(); await saveProgress("Reply logged"); return;
  }
});
document.addEventListener("input", (e) => {
  if (!e.target.matches("[data-search]")) return;
  state.filters.q = e.target.value;
  render();
  const box = $("[data-search]");
  if (box) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); }
});

/* ---------- Actions ---------- */
document.addEventListener("click", async (e) => {
  const goto = e.target.closest("[data-goto]");
  if (goto) {
    switchTab(goto.dataset.goto);
    const target = goto.dataset.gotoTarget;
    if (target) {
      // Two frames: the tab was hidden a moment ago, so the browser needs
      // a layout pass before the target has a position to scroll to.
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const el = document.getElementById(target);
        if (!el) return;
        // A collapsed stage (New, Ruled out) has to open first, or the
        // jump would land on a closed summary with nothing under it.
        if (el.tagName === "DETAILS") el.open = true;
        el.closest("details")?.setAttribute("open", "");
        el.scrollIntoView({ block: "start" });
      }));
    }
    return;
  }
  const nav = e.target.closest(".nav-btn");
  if (nav) { switchTab(nav.dataset.tab); return; }
  const copy = e.target.closest("[data-copy]");
  if (copy) {
    const value = copy.dataset.copy;
    try { await navigator.clipboard.writeText(value); toast(`Copied: ${value}`); }
    catch {
      const ta = document.createElement("textarea");
      ta.value = value; document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); toast(`Copied: ${value}`); }
      catch { toast("Copy failed. Long-press to select manually."); }
      ta.remove();
    }
    return;
  }
});

/* ---------- Boot ---------- */
async function boot() {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  if (isPlaceholderConfig) { showSetup(); return; }

  const [{ initializeApp }, authMod, fsMod] = await Promise.all([
    import("https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js"),
    import("https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js"),
    import("https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js"),
  ]);
  fs = fsMod;
  const app = initializeApp(firebaseConfig);
  const auth = authMod.getAuth(app);
  authRef = auth; authModRef = authMod;
  // Default persistence is local: Duy signs in once and stays signed in.
  db = fsMod.getFirestore(app);
  const provider = new authMod.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  let unsub = null, unsubProgress = null;
  let pendingAuthError = "";
  // Complete an email-link sign-in when returning from the emailed link.
  if (authMod.isSignInWithEmailLink(auth, window.location.href)) {
    const saved = cleanEmail(localStorage.getItem(EMAIL_LINK_KEY) || "");
    if (saved) {
      try {
        await authMod.signInWithEmailLink(auth, saved, window.location.href);
        localStorage.removeItem(EMAIL_LINK_KEY);
        history.replaceState(null, "", window.location.pathname);
      } catch (err) { pendingAuthError = authErrorText(err); }
    } else {
      pendingAuthError = "Enter the same email the sign-in link was sent to, then tap Send sign-in link to finish. In the Home Screen app, copy the link from your email and paste it below instead of tapping it.";
    }
  }
  // Complete a redirect sign-in (mobile flow) and surface the real error.
  try { await authMod.getRedirectResult(auth); }
  catch (err) { pendingAuthError = pendingAuthError || authErrorText(err); }

  const signInHandlers = {
    google: () => startSignIn(),
    emailLink: (email) => startEmailLink(email),
    pasteLink: (email, link) => completePastedSignInLink(email, link),
    password: (email, pw) => startPassword(email, pw),
    resetPassword: (email) => startPasswordReset(email),
  };
  const allowedEmail = (email) => ownerEmails.map((x) => x.toLowerCase()).includes(email);
  async function startPassword(email, pw) {
    if (!EMAIL_RE.test(email)) { showSignIn(signInHandlers, "Enter your email first.", false, "", email); return; }
    // No sign-up, and no password attempts for anyone off the list.
    if (!allowedEmail(email)) { showSignIn(signInHandlers, "That email isn't on this dashboard's list.", false, "", email); return; }
    if (!pw) { showSignIn(signInHandlers, "Enter your password, or tap \"Set or reset password by email\" if you haven't chosen one yet.", false, "", email); return; }
    showSignIn(signInHandlers, "", true, "", email);
    try {
      await authMod.signInWithEmailAndPassword(auth, email, pw);
      // onAuthStateChanged takes over: allowed-email gate, App Lock, data.
    } catch (err) {
      const code = String(err?.code || "");
      const text = /invalid-credential|wrong-password|user-not-found/.test(code)
        ? "That email and password didn't match. If you haven't set a password yet, tap \"Set or reset password by email\" and Firebase will email you a link where you choose one."
        : /too-many-requests/.test(code)
        ? "Too many tries in a row, so Firebase is pausing password sign-in for a bit. Wait a few minutes, or use Google."
        : authErrorText(err);
      showSignIn(signInHandlers, text, false, "", email);
    }
  }
  async function startPasswordReset(email) {
    if (!EMAIL_RE.test(email)) { showSignIn(signInHandlers, "Enter your email first, then tap this again.", false, "", email); return; }
    if (!allowedEmail(email)) { showSignIn(signInHandlers, "That email isn't on this dashboard's list.", false, "", email); return; }
    showSignIn(signInHandlers, "", true, "", email);
    try {
      // Password-reset emails have their own quota (150/day on Spark),
      // separate from the 5/day sign-in links that ran out on 17/12/2026.
      await authMod.sendPasswordResetEmail(auth, email, {
        url: "https://certifiedinsomnia.github.io/daytona-dashboard/",
        handleCodeInApp: false,
      });
      showSignIn(signInHandlers, "", false, `Password email sent to ${email}. Open it, choose your password on Firebase's page, then come back here and sign in with the password. Check Spam if it doesn't show up in a minute or two.`, email);
    } catch (err) {
      showSignIn(signInHandlers, authErrorText(err), false, "", email);
    }
  }
  async function completePastedSignInLink(emailInput, rawLink) {
    const email = cleanEmail(emailInput || localStorage.getItem(EMAIL_LINK_KEY) || "");
    if (!EMAIL_RE.test(email)) {
      showSignIn(signInHandlers, "Enter the same email the sign-in link was sent to, then paste the link again.", false, "", emailInput);
      return;
    }
    const link = parsePastedSignInLink(rawLink);
    if (!link || !authMod.isSignInWithEmailLink(auth, link.href)) {
      showSignIn(signInHandlers, PASTED_LINK_ERROR, false, "", email);
      return;
    }
    showSignIn(signInHandlers, "", true, "", email);
    try {
      await authMod.signInWithEmailLink(auth, email, link.href);
      localStorage.removeItem(EMAIL_LINK_KEY);
      // onAuthStateChanged takes over from here: owner gate, then the trip
      // data, inside this same PWA.
    } catch (err) {
      showSignIn(signInHandlers, pastedLinkErrorText(err), false, "", email);
    }
  }
  async function startEmailLink(email) {
    if (!EMAIL_RE.test(email)) { showSignIn(signInHandlers, "Enter a valid email address.", false, "", email); return; }
    showSignIn(signInHandlers, "", true);
    try {
      // Opened the emailed link on a different device/browser than the one
      // that requested it: the entered email completes that sign-in.
      if (authMod.isSignInWithEmailLink(auth, window.location.href)) {
        await authMod.signInWithEmailLink(auth, email, window.location.href);
        localStorage.removeItem(EMAIL_LINK_KEY);
        history.replaceState(null, "", window.location.pathname);
        return;
      }
      await authMod.sendSignInLinkToEmail(auth, email, {
        url: "https://certifiedinsomnia.github.io/daytona-dashboard/", // planned Pages URL; keep in sync with the repo name at deploy
        handleCodeInApp: true,
      });
      localStorage.setItem(EMAIL_LINK_KEY, email);
      showSignIn(signInHandlers, "", false, `Sign-in link sent to ${email}. In the Home Screen app, copy the link from your email and paste it below. Do not tap the link first, or it will open in Chrome and be used up.`, email);
    } catch (err) {
      const code = String(err?.code || "");
      const hint = /operation-not-allowed|unauthorized-continue-uri|invalid-continue-uri/.test(code)
        ? " Email link sign-in may not be enabled yet in Firebase Authentication."
        : "";
      showSignIn(signInHandlers, authErrorText(err) + hint, false, "", email);
    }
  }
  async function startSignIn() {
    showSignIn(signInHandlers, "", true);
    try {
      // Popup on every device, diagnosed 17/12/2026. The old mobile
      // redirect flow can't work here: this app runs on
      // certifiedinsomnia.github.io while authDomain is
      // duy-personal-dashboard.firebaseapp.com, and modern browsers
      // partition third-party storage, so the sign-in helper loses the
      // state it saved and Firebase surfaces auth/internal-error. The
      // backend itself checked out clean that night (authorized domains,
      // Google provider, OAuth redirect URI, API-key referrers), and
      // Firebase's own fix list for non-Firebase hosting starts with
      // using a popup. The popup must open straight from the tap.
      await authMod.signInWithPopup(auth, provider);
    } catch (err) {
      const code = String(err?.code || "");
      const text = /popup-blocked/.test(code)
        ? "The browser blocked the Google popup. Allow popups for this site, or sign in with your password below."
        : /popup-closed|cancelled-popup/.test(code)
        ? "The Google window closed before sign-in finished. Try again, or use your password below."
        : /account-exists-with-different-credential/.test(code)
        ? "This email already has a password-style account here. Sign in with your password below instead."
        : authErrorText(err) + " Your password below doesn't depend on Google at all.";
      showSignIn(signInHandlers, text);
    }
  }

  // Personal Dashboard shares this origin, and it's the only app here with
  // Firestore offline persistence, so a firestore/* IndexedDB database on
  // this origin holds its rentals and phone numbers. Signing out of the
  // shared Auth session here should take that copy with it. Best effort:
  // an open Personal tab blocks the delete, and some browsers can't list
  // databases, so this never blocks or breaks the sign-out itself.
  async function clearSharedFirestoreCache() {
    const names = new Set([`firestore/[DEFAULT]/${firebaseConfig.projectId}/main`]);
    try {
      if (indexedDB.databases) {
        for (const d of await indexedDB.databases()) {
          if (d.name?.startsWith("firestore/")) names.add(d.name);
        }
      }
    } catch { /* listing unsupported: the known name above still gets tried */ }
    await Promise.all([...names].map((name) => new Promise((resolve) => {
      let done = false;
      const finish = () => { if (!done) { done = true; resolve(); } };
      setTimeout(finish, 1500);
      try {
        const req = indexedDB.deleteDatabase(name);
        req.onsuccess = finish; req.onerror = finish; req.onblocked = finish;
      } catch { finish(); }
    })));
  }

  function stopData() {
    if (unsub) { unsub(); unsub = null; }
    if (unsubProgress) { unsubProgress(); unsubProgress = null; }
    clearInterval(countdownTimer); countdownTimer = null;
  }
  stopDataFn = stopData;

  async function explicitSignOut() {
    // Stop listening first, and mark this session stale: a snapshot that
    // was already in flight must not re-cache the trip copy we're about
    // to clear, or repaint it behind the sign-in screen.
    unlocked = false;
    sessionGen++;
    stopData();
    clearTimeout(lockScreenTimer); lockScreenTimer = null;
    // Signing out removes this account's app lock on this device (that's
    // what makes it a real escape from a forgotten PIN: getting back in
    // takes Google sign-in). The key is per account, so the other
    // person's lock here stays exactly as they left it.
    saveLock(null);
    // Privacy first: an explicit sign-out removes the private local copy
    // even if Firebase takes a moment to finish signing out. Personal and Charlotte
    // share this origin and Auth session, so the sibling apps' pending sign-in
    // emails go too.
    clearCachedTripData();
    for (const key of [EMAIL_LINK_KEY, "pd_email_for_signin", "charlotte_email_for_signin"]) {
      try { localStorage.removeItem(key); } catch { /* storage unavailable */ }
    }
    clearSensitiveDom();
    try { await authMod.signOut(auth); } catch { /* still clear the local copies */ }
    await clearSharedFirestoreCache();
  }
  signOutFn = explicitSignOut;
  $("#signOutBtn").addEventListener("click", explicitSignOut);
  window.addEventListener("offline", () => { if (unlocked && state.data) showSavedDataStatus("offline"); });
  window.addEventListener("online", () => { if (unlocked && state.data) showSavedDataStatus("checking"); });

  authMod.onAuthStateChanged(auth, (user) => {
    stopData();
    unlocked = false;
    sessionGen++;
    enterAppFn = null;
    clearTimeout(lockScreenTimer); lockScreenTimer = null;
    state.user = user;
    if (!user) {
      // A missing/expired session doesn't erase the offline copy. Only an
      // explicit sign-out or a denied account does that; the cache still
      // isn't rendered until Auth confirms an allowed verified user (and,
      // if that account opted in, until App Lock opens).
      clearSensitiveDom();
      showSignIn(signInHandlers, pendingAuthError);
      pendingAuthError = "";
      return;
    }
    const email = String(user.email || "").toLowerCase();
    if (!user.emailVerified || !ownerEmails.map((x) => x.toLowerCase()).includes(email)) {
      clearCachedTripData();
      clearSensitiveDom();
      showDenied(user.email || "", explicitSignOut);
      return;
    }
    activeTab = "home";
    // Everything that touches housing data lives in enterApp, and enterApp
    // only runs unlocked. While locked, the saved copy isn't even read
    // into memory and no Firestore listener exists, so there's nothing
    // behind the lock screen to peek at. This client still only ever
    // reads daytonaHousing/main; App Lock adds no Firestore writes.
    enterAppFn = () => {
      const gen = ++sessionGen;
      const live = () => unlocked && gen === sessionGen && state.user === user;
      stopData();
      $("#gate").hidden = true; $("#app").hidden = false;
      switchTab(activeTab);

      // Render the last good copy immediately, then let Firestore refresh it.
      const cached = readCachedTripData();
      if (cached) {
        state.data = cached.data;
        state.cacheSyncedAt = cached.syncedAt;
        render();
        showSavedDataStatus(navigator.onLine === false ? "offline" : "checking");
      } else {
        state.data = null;
        state.cacheSyncedAt = "";
        $$(".tab-page").forEach((el) => { el.innerHTML = ""; });
        $('[data-page="home"]').innerHTML = `<div class="empty"><p>Loading housing data...</p></div>`;
        setDataStatus(navigator.onLine === false ? "You're offline, and this device doesn't have a saved copy yet." : "");
      }

      unsub = fsMod.onSnapshot(fsMod.doc(db, "daytonaHousing", "main"), { includeMetadataChanges: true }, (snap) => {
        if (!live()) return; // relocked or signed out while this was in flight
        const raw = snap.exists() ? snap.data()?.payload : "";
        if (!raw) {
          if (state.data) { showSavedDataStatus("missing"); return; }
          showDataUnavailable();
          return;
        }
        const parsed = parseTripPayload(raw);
        if (!parsed) {
          if (state.data) { showSavedDataStatus("invalid"); return; }
          showDataUnavailable();
          return;
        }
        const fromFirestoreCache = snap.metadata?.fromCache === true;
        if (fromFirestoreCache && state.data && state.cacheSyncedAt) {
          // Keep the original sync time; a memory-cache snapshot isn't a
          // fresh server sync.
          state.data = parsed;
          render();
          showSavedDataStatus(navigator.onLine === false ? "offline" : "checking");
          return;
        }
        applyTripData(raw, parsed);
        if (navigator.onLine === false || fromFirestoreCache) showSavedDataStatus("offline");
        else setDataStatus("");
      }, () => {
        if (!live()) return;
        if (state.data) {
          showSavedDataStatus(navigator.onLine === false ? "offline" : "error");
          return;
        }
        showDataUnavailable();
      });
      unsubProgress = fsMod.onSnapshot(fsMod.doc(db, "daytonaHousing", "progress"), (snap) => {
        if (!live()) return;
        try { state.statuses = JSON.parse(snap.data()?.payload || "{}").statuses || {}; } catch { state.statuses = {}; }
        if (state.data) render();
      }, () => {});
      // Keep countdown fresh without re-reading Firestore.
      countdownTimer = setInterval(() => { if (live() && state.data) render(); }, 60000);
    };
    if (lockEnabled()) {
      clearSensitiveDom();
      showLockScreen();
    } else {
      // Opt-in means opt-in: no lock for this account on this device, no
      // lock screen, exactly as the app behaved before.
      unlocked = true;
      enterAppFn();
    }
  });
}
boot().catch((err) => showSignIn(() => location.reload(), authErrorText(err)));

document.addEventListener("change", async (e) => {
  const fl = e.target.closest("[data-filter]");
  if (fl) { state.filters[fl.dataset.filter] = fl.value; render(); return; }
  const id = openListingId;
  if (!id || !canWrite()) return;
  const cur = state.statuses[id] || {};
  const step = e.target.closest("[data-step]");
  if (step) {
    const steps = { ...(cur.steps || {}) };
    if (step.checked) steps[step.dataset.step] = new Date().toISOString();
    else delete steps[step.dataset.step];
    patchListing(id, { steps });
    render(); refreshSheet(); await saveProgress("Step saved"); return;
  }
  const sel = e.target.closest("[data-sheet-stage]");
  if (sel) {
    patchListing(id, { status: sel.value });
    render(); refreshSheet(); await saveProgress("Stage saved");
  }
});
