// Pure rendering for a project tracker, not a set of reference tabs.
// Home says where the project stands, Pipeline groups listings by stage,
// and each listing sheet holds everything needed to work that listing:
// facts, checklist, editable draft, notes, reply log, and actions.
// Every statistic recomputes from the listings on each render. Scams,
// weekly bait, Airbnb, hotels, and New Smyrna never enter the headline
// Daytona sample. Units ride with numbers: rent is always $/month.
export const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const TITLES = {
  home: ["Home", "Where the housing project stands"],
  pipeline: ["Pipeline", "Listings by stage"],
  pricing: ["Pricing", "Median rent, in $/month"],
  listings: ["Listings", "Search every candidate"],
};
export const STAGES = ["New", "Shortlisted", "Messaged", "Replied", "Video call", "Lease review", "Booked", "Ruled out"];
export const STATUSES = STAGES;
export const STEPS = [
  ["address", "Address or cross streets confirmed"],
  ["flood", "Flood question answered (November 2026, where the lot ponded, floor)"],
  ["term", "Preferred Feb 14-16 through May 8 term confirmed, or agreed fallback"],
  ["cost", "All-in monthly cost confirmed in writing"],
  ["messageSent", "Message sent"],
  ["reply", "Reply received"],
  ["videoCall", "Live video walkthrough done"],
  ["lease", "Lease reviewed (exact address, full term)"],
  ["deposit", "Deposit paid"],
];
export const money = (n) => n == null ? "—" : "$" + Math.round(n).toLocaleString("en-US");
export const perMonth = (n) => n == null ? "—" : money(n) + "/month";
const listingsWord = (n) => `${n} listing${n === 1 ? "" : "s"}`;
export function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
// Unpriced leads stay out of every median: a missing price isn't a zero.
const stat = (all) => { const xs = all.filter((x) => x.price != null);
  return xs.length ? { n: xs.length, med: median(xs.map((x) => x.price)),
  lo: Math.min(...xs.map((x) => x.price)), hi: Math.max(...xs.map((x) => x.price)) } : null; };
const groupBy = (xs, k) => [...new Set(xs.map((x) => x[k]))].filter(Boolean)
  .map((v) => [v, stat(xs.filter((x) => x[k] === v))]).filter(([, s]) => s).sort((a, b) => a[1].med - b[1].med);
export const progressOf = (l, ui) => ui.statuses?.[l.id] || {};
export const statusOf = (l, ui) => progressOf(l, ui).status || l.defaultStatus || "New";
const badgeClass = (s) => ["Booked", "Replied", "Video call", "Lease review"].includes(s) ? "up"
  : s === "Ruled out" ? "down" : s === "Messaged" ? "warn" : "brand";
const byPriority = (a, b) => (a.priority || 4) - (b.priority || 4) || (a.price || 9999) - (b.price || 9999);
// Listing notes came from search reports, where rent sometimes lost its
// unit ("$950 headline", "$49 over target"). Put /month back on rent
// amounts, and leave deposits, weekly prices, and stay totals alone,
// because their own words already carry the unit.
export const withUnits = (v) => {
  const text = String(v ?? "").replace(/(\d\.\d\d) \((\d+)\)/g, "$1 stars ($2 reviews)");
  return text.replace(/\$\d{1,3}(?:,\d{3})*(?:\.\d{2})?(?:-\$?\d{1,3}(?:,\d{3})*(?:\.\d{2})?)?(?:\/\$\d{1,3}(?:,\d{3})*)?/g,
    (m, offset) => {
      const after = text.slice(offset + m.length, offset + m.length + 30);
      if (/^\/(month|week|night)/.test(after)) return m;
      // Deposits, stay totals, weekly and biweekly prices already carry
      // their unit in the words right after the amount.
      if (/^[^.,;)]{0,24}\b(deposit|stay|total|biweekly|cleaning|application|reservation|service calls)\b/i.test(after)) return m;
      if (/^ in Dec\b/.test(after)) return m; // "Normal weekly ~$551 in Dec"
      return m + "/month";
    });
};
const tx = (v) => esc(withUnits(v));
/* ---- 90-day fallback cost ------------------------------------------------
   Duy clarified 18/12/2026 (9:48pm PT) that a 90-day minimum is an
   acceptable fallback: the extra nights become an unhurried move-out,
   and a 3-5 day buffer is normal anyway. Preferred stays Feb 14-16
   through May 8, which is 81-84 nights if she leaves May 8-9, so a
   90-night minimum adds roughly 6-9 nights. Only listings the data
   marks minimumNights: 90 get this estimate. A lease running "through
   May" doesn't, because rent to May 31 would be far more than a week.
   Prorated as rent in $/month divided by 30 nights; hosts may count a
   3-month term by the calendar instead, which shaves about a night. */
export function ninetyDayEstimate(l) {
  if (l.termFit !== "ninety" || l.minimumNights !== 90) return null;
  const rent = l.allIn ?? l.price;
  if (!rent) return null;
  const perNight = rent / 30;
  return { rent, perNight, lowNights: 6, highNights: 9,
    low: Math.round(perNight * 6), high: Math.round(perNight * 9),
    label: l.minimumLabel || "90-day" };
}
const ninetyCardLine = (l) => { const e = ninetyDayEstimate(l); return e
  ? `<p class="term-estimate num"><b>${esc(e.label)} minimum, acceptable fallback:</b> extra ${e.lowNights}-${e.highNights} nights est. ${money(e.low)}-${money(e.high)} total, as move-out buffer</p>` : ""; };

/* ---- "Worth living" score, out of 10 ------------------------------------
   One rubric for every listing, computed here from the structured fields
   the backend writes (areaTier, driveMin, bath, price, termFit, stale,
   amen, reviews, scoreFlags). Area carries the most weight on purpose:
   Duy's whole point is that the cheapest room in a ruled-out corridor
   isn't a good room, so ruled-out areas are capped at 4.0 no matter how
   cheap or close they are. Nothing here is hand-tuned per listing except
   the named red-flag deductions in the data, which the sheet shows. */
const AREA_POINTS = {
  "top": [3.0, "32124 or mainland Ormond, Duy's top area"],
  "gated": [2.8, "Guard-gated community: guard houses, barcode entry, roving patrol"],
  "portorange": [2.6, "Port Orange, lowest violent crime locally"],
  "nsb": [2.5, "Mainland New Smyrna, quiet but a backup"],
  "conditional-ok": [2.1, "32117 corridor, but a known gated complex that passes Duy's bar"],
  "conditional": [1.6, "32117 corridor, conditional until the address and parking check out"],
  "other-known": [1.4, "Known area outside Duy's priorities"],
  "other-unknown": [1.0, "Area unconfirmed, so it can't earn area points yet"],
  "ruledout": [0.2, "Ruled out for area, flood, scam or timing"],
};
const band = (v, rows) => rows.find(([lim]) => v <= lim)[1];
export function scoreOf(l) {
  const parts = [];
  const add = (label, pts, max, why) => parts.push({ label, pts: Math.round(pts * 100) / 100, max, why });
  const [areaPts, areaWhy] = AREA_POINTS[l.areaTier] || AREA_POINTS["other-unknown"];
  add("Area safety and priority", areaPts, 3.0, areaWhy);
  add("Drive to the VA clinic", l.driveMin == null ? 0.3
    : band(l.driveMin, [[6,1.5],[10,1.35],[14,1.2],[18,1.0],[22,0.8],[27,0.6],[999,0.4]]), 1.5,
    l.driveMin == null ? "No location in the post, so no honest drive" : `${l.driveMin} min est.${l.driveMi ? `, about ${l.driveMi} mi` : ""}, door to door on a weekday morning`);
  add("Private bathroom", l.bath === "Private" ? 1.2 : l.bath === "Shared" ? 0.3 : 0.6, 1.2,
    l.bath === "Private" ? "Her own bathroom" : l.bath === "Shared" ? "Shared bathroom, which Duy strongly wanted to avoid" : "Bathroom not stated");
  const price = l.allIn ?? l.price;
  add("Price vs the monthly target", price == null ? 0.5
    : band(price, [[850,1.3],[950,1.2],[1100,1.05],[1200,0.85],[1300,0.65],[1450,0.45],[1600,0.3],[99999,0.1]]), 1.3,
    price == null ? "No price in the post yet" : `${perMonth(price)}${l.allIn ? " all in" : ""}, ${price <= 1100 ? money(1100-price)+"/month under target" : money(price-1100)+"/month over target"}`);
  // ninety sits just under exact (1.15 of 1.3), not down with the poor
  // fits: Duy would take 90 days happily and use the extra nights to move
  // out without rushing. The only real cost is the prorated rent below.
  // "through-may" stays at 0.9 because that lease may run to May 31.
  const termPts = { exact: 1.3, ninety: 1.15, flexible: 1.0, "through-may": 0.9, late: 0.6, unknown: 0.5, long: 0.2 }[l.termFit] ?? 0.5;
  const est = ninetyDayEstimate(l);
  add("Term fit, Feb 14-16 through May 8", Math.max(0, termPts - (l.stale ? 0.3 : 0)), 1.3,
    ({ exact: "Stated term covers Feb 14-16 through May 8 outright",
       flexible: "Short minimum stated, so the preferred dates should fit if they're open",
       ninety: "90-day or 3-month minimum against 81-84 nights. That's an acceptable fallback, since the extra nights become an unhurried move-out and a 3-5 day buffer is normal anyway"
         + (est ? `. Extra ${est.lowNights}-${est.highNights} nights est. ${money(est.low)}-${money(est.high)} total at ${perMonth(est.rent)} prorated` : ""),
       "through-may": "Lease runs through May 2027, so it covers the May 8 last clinic day, but rent may run well past move-out",
       late: "Opens a few days after the move-in window",
       unknown: "Term not stated, so February is a guess",
       long: "6 months or more as listed" }[l.termFit] || "Term unclear")
    + (l.stale ? ". Stale calendar, so availability needs a direct answer" : ""));
  const amen = l.amen || {};
  const amenPts = ["laundry","wifi","parking"].reduce((n,k) => n + (amen[k] ? 0.3 : amen[k] === false ? 0 : 0.1), 0);
  add("Laundry, wifi, parking", amenPts, 0.9,
    ["laundry","wifi","parking"].map((k) => `${k} ${amen[k] ? "yes" : amen[k] === false ? "no" : "unstated"}`).join(", "));
  add("Reviews", l.reviews == null ? 0.25 : l.reviews >= 3 ? 0.8 : l.reviews >= 1 ? 0.55 : 0.15, 0.8,
    l.reviews == null ? "No review system on this source" : l.reviews ? `${l.reviews} review${l.reviews===1?"":"s"} on the listing` : "No reviews yet");
  const flags = l.scoreFlags || [];
  if (flags.length) add("Red flags", -flags.reduce((n,f) => n + f[1], 0), 0,
    flags.map((f) => `${f[0]} (-${f[1].toFixed(1)})`).join("; "));
  let total = parts.reduce((n,x) => n + x.pts, 0);
  const capped = l.areaTier === "ruledout" && total > 4.0;
  if (capped) { parts.push({ label: "Ruled-out cap", pts: Math.round((4.0-total)*100)/100, max: 0,
    why: "Ruled-out places cap at 4.0/10 however cheap or close they are" }); total = 4.0; }
  const missing = [!l.addressKnown && "address", (l.termFit === "unknown" || l.stale) && "term or February dates",
    l.bath === "Unknown" && "bathroom", l.price == null && "price"].filter(Boolean);
  return { total: Math.max(0, Math.min(10, Math.round(total * 10) / 10)), parts,
    provisional: missing.length > 0, missing };
}
export const driveLabel = (l) => l.driveMin == null ? "drive unknown"
  : `${l.driveMin} min est.${l.driveMi ? ` · ${l.driveMi} mi` : ""}`;
const star = (l) => { const sc = scoreOf(l);
  return `<span class="score num"><span class="star" aria-hidden="true">★</span> ${sc.provisional ? "~" : ""}${sc.total.toFixed(1)}/10</span>${sc.provisional ? ` <span class="badge warn">provisional</span>` : ""}`; };
const byDrive = (a, b) => (a.driveMin ?? 999) - (b.driveMin ?? 999) || scoreOf(b).total - scoreOf(a).total;
const byScore = (a, b) => scoreOf(b).total - scoreOf(a).total || byDrive(a, b);

/* Follow-up requests. The app records the request in the progress
   document; it cannot wake Muse, so a scheduled check reads that
   document and does the work. Open request: progress.followUp. When the
   backend finishes it clears followUp and appends to followUpLog with a
   result and a date, which is what the sheet shows afterwards. */
export const FOLLOW_UP_REASONS = ["Check availability", "Verify area and address",
  "Draft or refresh the message", "Chase a reply", "Other"];
const whenFull = (iso) => iso ? new Date(iso).toLocaleString("en-US",
  { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
const openFollowUp = (l, ui) => progressOf(l, ui).followUp || null;
function followUpBanner(l, ui) {
  const f = openFollowUp(l, ui);
  if (!f) return "";
  return `<p class="on-it"><b>Muse is on it:</b> ${esc(f.reason)}${f.note ? ` — ${esc(f.note)}` : ""} <span class="note">· asked ${esc(whenFull(f.requestedAt))}</span></p>`;
}

const feesLabel = (l) => /utilities|service calls|furnished|employment|background|proof/i.test(l.fees || "")
  ? "Extra costs and conditions" : "Deposit and one-time fees";
export function openQuestion(l, ui) {
  const p = progressOf(l, ui), steps = p.steps || {};
  if (l.flags) return l.flags.split(/(?<=[.!])\s+/)[0].replace(/\.$/, "") + ".";
  if (!steps.address) return "Address or cross streets not confirmed yet.";
  if (!steps.term) return "Preferred February 14-16 through May 8 term not confirmed yet.";
  if (!steps.cost) return "All-in monthly cost not confirmed in writing yet.";
  return "No open flag on this one.";
}
function statRows(pairs, target) {
  return pairs.map(([label, s]) => `<div class="stat-row">
    <div class="row"><h3>${esc(label)}</h3><span class="hero-num num">${perMonth(s.med)}</span></div>
    <p class="note num">median rent · ${listingsWord(s.n)} · range ${perMonth(s.lo)} to ${perMonth(s.hi)}${target ? ` · ${s.med <= target ? money(target - s.med) + "/month under target" : money(s.med - target) + "/month over target"}` : ""}</p>
    <div class="bar"><span data-w="${Math.min(100, s.med / 16)}"></span>${target ? `<i data-l="${target / 16}"></i>` : ""}</div>
  </div>`).join("");
}
function chips(l, ui, showStage = true) {
  const s = statusOf(l, ui);
  return `<div class="chips">
    ${l.areaGrade ? `<span class="badge ${l.priority === 1 ? "up" : l.priority === 2 ? "warn" : "brand"}">${esc(l.areaGrade)}</span>` : ""}
    <span class="badge">${esc(l.type)}</span>
    <span class="badge ${l.bath === "Private" ? "up" : l.bath === "Shared" ? "warn" : ""}">${esc(l.bath)} bathroom</span>
    ${showStage ? `<span class="badge ${badgeClass(s)}">${esc(s)}</span>` : ""}</div>`;
}
function listingCard(l, ui, showStage = true) {
  const p = progressOf(l, ui), done = STEPS.filter(([k]) => p.steps?.[k]).length;
  return `<article class="card listing-card">
    <div class="row"><h3>${tx(l.title)}</h3><span class="price num">${l.price ? perMonth(l.price) : ""}</span></div>
    <p class="note mt6">${[l.source, l.area].filter(Boolean).map(esc).join(" · ")}</p>
    <p class="score-line">${star(l)} <span class="drive num">${esc(driveLabel(l))}</span> <span class="note">to the VA clinic</span></p>
    ${chips(l, ui, showStage)}
    ${ninetyCardLine(l)}
    ${followUpBanner(l, ui)}
    <p class="open-q"><b>Open question:</b> ${tx(openQuestion(l, ui))}</p>
    ${done ? `<p class="note mt6">${done} of ${STEPS.length} steps done</p>` : ""}
    <div class="row-actions">
      <button class="btn btn-primary" type="button" data-open-listing="${esc(l.id)}">Open sheet</button>
      ${ui.canWrite && !openFollowUp(l, ui) ? `<button class="btn" type="button" data-work-listing="${esc(l.id)}">Work on this</button>` : ""}
      ${l.url ? `<a class="btn" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">Open listing</a>` : ""}
    </div></article>`;
}

/* Home is a dashboard, not a copy of the other tabs. Anything with a real
   home elsewhere shows here as one title row, and the whole row is the tap
   target: app.js switches to that tab, opens a collapsed stage when the
   target sits in one, and scrolls to the exact section. */
export const stageId = (stage) => "stage-" + stage.toLowerCase().replace(/[^a-z]+/g, "-");
const jumpRow = (title, meta, tab, target = "", tabLabel = "") => `
  <button class="jump-row" type="button" data-goto="${esc(tab)}"${target ? ` data-goto-target="${esc(target)}"` : ""}>
    <span class="jump-text"><b>${esc(title)}</b>${meta ? `<span class="note">${esc(meta)}</span>` : ""}</span>
    <span class="jump-btn">${esc(tabLabel || TITLES[tab][0])} &rsaquo;</span>
  </button>`;

function nextActions(data, ui, active) {
  const rank = { "Lease review": 0, "Video call": 1, "Replied": 2, "Messaged": 3, "Shortlisted": 4 };
  const verb = {
    "Lease review": "Finish the lease check, then decide on the deposit",
    "Video call": "Do the live video walkthrough",
    "Replied": "Answer the reply and set up a video call",
    "Messaged": "Waiting on the host. Chase it if two days pass",
    "Shortlisted": "Review the draft in its sheet, then message the host",
  };
  return active.filter((l) => rank[statusOf(l, ui)] != null)
    .sort((a, b) => rank[statusOf(a, ui)] - rank[statusOf(b, ui)] || byPriority(a, b))
    .slice(0, 5).map((l) => ({ l, text: verb[statusOf(l, ui)] }));
}

export function renderAll(data, ui = {}) {
  const t = data.trip || {}, all = data.listings || [];
  const main = all.filter((l) => l.group === "main"), comp = all.filter((l) => l.group === "comparison"),
    backup = all.filter((l) => l.group === "backup");
  const active = main.concat(backup);
  const s = stat(main);
  const days = Math.ceil((new Date(t.moveInStart + "T12:00:00") - new Date()) / 864e5);
  const inStage = (stage, pool = all) => pool.filter((l) => statusOf(l, ui) === stage);
  const atLeast = (stage) => active.filter((l) => STAGES.indexOf(statusOf(l, ui)) >= STAGES.indexOf(stage)
    && statusOf(l, ui) !== "Ruled out").length;
  const shortlisted = inStage("Shortlisted", active).length, messaged = atLeast("Messaged"),
    videos = atLeast("Video call"), leases = atLeast("Lease review"), booked = inStage("Booked", active).length;
  // One short line of fact per phase. The long guidance that used to ride
  // along here lives with the tab it belongs to (safety and key dates in
  // Pipeline, criteria and the score rubric in Listings).
  const phases = [
    ["Search", true, `${listingsWord(main.length)} in the main sample · ${backup.length} New Smyrna backups`],
    ["Shortlist", shortlisted + messaged > 0, `${listingsWord(shortlisted + messaged)} shortlisted or further`],
    ["Message hosts", messaged > 0, messaged ? `${listingsWord(messaged)} messaged or further` : `Nothing sent yet · ${(data.drafts || []).length} drafts waiting for Duy's ok`],
    ["Video calls", videos > 0, videos ? `${listingsWord(videos)} at video call or further` : "None yet"],
    ["Lease", leases > 0, booked ? "Booked" : leases ? `${listingsWord(leases)} in lease review` : "None under review yet"],
    ["Move-in", false, "Feb 14-16 · out May 8-9, or a few days later as buffer"],
  ];
  const currentPhase = phases.findIndex(([, done]) => !done);
  const actions = nextActions(data, ui, active);
  const onIt = all.filter((l) => openFollowUp(l, ui));
  const under = main.filter((l) => l.price != null && l.price <= t.target).length; // null <= target is true in JS, and an unpriced lead is not under budget

  const upcoming = (data.timeline || []).filter((m) => m.state !== "done");
  const actionStage = actions.length ? statusOf(actions[0].l, ui) : "New";
  const home = `
    <article class="card trip-hero"><p class="note">Move in ${esc(t.moveInWindow)} · ${esc(t.stayEnd)}</p>
      <p class="countdown num">${days > 0 ? days + " days to move-in" : "Move-in window is here"}</p>
      <p class="note">${esc(t.clinic)}</p></article>

    <div class="section-head"><h2>Project phases</h2></div>
    <article class="card home-card">${phases.map(([label, done, meta], i) => `<div class="phase phase-compact ${done ? "is-done" : i === currentPhase ? "is-current" : ""}">
      <span class="phase-dot" aria-hidden="true"></span>
      <div><div class="row"><h3>${esc(label)}</h3><span class="badge ${done ? "up" : i === currentPhase ? "warn" : "brand"}">${done ? "Done" : i === currentPhase ? "Now" : "Later"}</span></div>
      <p class="note">${esc(meta)}</p></div></div>`).join("")}</article>

    ${onIt.length ? `<div class="section-head"><h2>Muse is on it</h2><span class="note">checked every hour</span></div>
    <article class="card home-card">${onIt.map((l) => { const f = openFollowUp(l, ui); return `<button class="home-row" type="button" data-open-listing="${esc(l.id)}">
      <span class="home-row-text"><b>${esc(f.reason)}</b>
      <span class="note">${tx(l.title)} · asked ${esc(whenFull(f.requestedAt))}</span></span>
      <span class="jump-btn">Sheet &rsaquo;</span>
    </button>`; }).join("")}</article>` : ""}

    <div class="section-head"><h2>Next actions</h2>${actions.length ? `<span class="note">top ${Math.min(3, actions.length)}</span>` : ""}</div>
    ${actions.length ? `<article class="card home-card">${actions.slice(0, 3).map(({ l, text }) => `<button class="home-row" type="button" data-open-listing="${esc(l.id)}">
      <span class="home-row-text"><b>${tx(l.title)}</b>
      <span class="note">${esc(text)} · ${perMonth(l.price)}</span></span>
      <span class="jump-btn jump-btn-primary">Sheet &rsaquo;</span>
    </button>`).join("")}
      ${jumpRow(`All ${actionStage.toLowerCase()} listings`, "Every stage, nearest first", "pipeline", stageId(actionStage))}
    </article>` : `<article class="card home-card"><p class="note">Nothing is shortlisted yet, so there's no honest next action.</p>
      ${jumpRow("New listings", "Shortlist one to get started", "pipeline", stageId("New"))}</article>`}

    <div class="section-head"><h2>Key dates</h2><span class="note">next ${Math.min(3, upcoming.length)} of ${upcoming.length}</span></div>
    <article class="card home-card">${upcoming.slice(0, 3).map((m) => `<div class="date-row">
      <span class="when">${esc(m.date)}</span><b>${esc(m.label)}</b></div>`).join("")}
      ${jumpRow("Key dates and events", "Speedweeks, Bike Week, spring break, rechecks", "pipeline", "keyDatesSection")}
    </article>

    <div class="section-head"><h2>In the other tabs</h2></div>
    <article class="card home-card jump-card">
      ${jumpRow("Pricing", `Median ${perMonth(s.med)} · ${listingsWord(s.n)} · ${under} at or under ${perMonth(t.target)}`, "pricing")}
      ${jumpRow("Checked, so you don't have to wonder", "The Napier, Drift, Atlantica, flooding and area calls", "pipeline", "checkedSection")}
      ${jumpRow("Before any deposit", `${(data.safety || []).length} checks before money moves`, "pipeline", "depositSection")}
      ${jumpRow("Criteria, groups and the ★ score", "What Tram needs, where to look, how the score works", "listings", "criteriaSection")}
    </article>`;

  const pipeline = `
    <p class="note">Nearest to the VA clinic first inside each stage. Nearest isn't safest here, because the closest rooms sit on the corridor Duy made conditional, so the ★ score and the Listings sorts still matter. ${ui.canWrite ? "Work on this asks Muse to follow up." : "You can view everything; changes are Duy's."}</p>
    ${STAGES.map((stage) => {
      const pool = stage === "Ruled out" ? all : active;
      const xs = inStage(stage, pool).sort(byDrive);
      const body = xs.length ? `<div class="stack">${xs.map((l) => listingCard(l, ui, false)).join("")}</div>`
        : `<div class="empty">Nothing here yet.</div>`;
      const head = `<span>${esc(stage)}</span><span class="badge ${badgeClass(stage)}">${listingsWord(xs.length)}</span>`;
      return ["New", "Ruled out"].includes(stage)
        ? `<details class="stage jump-target" id="${stageId(stage)}"><summary>${head}</summary>${body}</details>`
        : `<section class="stage jump-target" id="${stageId(stage)}"><div class="section-head"><h2>${esc(stage)}</h2><span class="badge ${badgeClass(stage)}">${listingsWord(xs.length)}</span></div>${body}</section>`;
    }).join("")}
    <div class="section-head"><h2>Comparison only</h2></div>
    <p class="note">Airbnb and extended-stay hotels, priced per month for the same window. They don't enter the pipeline or the median.</p>
    <div class="stack mt6">${[...comp].sort(byDrive).map((l) => listingCard(l, ui)).join("")}</div>

    <div class="section-head jump-target" id="depositSection"><h2>Before any deposit</h2></div>
    <article class="card"><ul class="check-list">${(data.safety || []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul></article>

    <div class="section-head jump-target" id="keyDatesSection"><h2>Key dates and events</h2></div>
    <article class="card">${(data.timeline || []).map((m) => `<div class="milestone ${m.state === "done" ? "is-done" : ""}">
      <p class="when">${esc(m.date)}</p><h3>${esc(m.label)}</h3><p class="note mt6">${esc(m.note)}</p></div>`).join("")}</article>

    <div class="section-head jump-target" id="checkedSection"><h2>Checked, so you don't have to wonder</h2></div>
    <article class="card">${(data.checkedNotes || []).map((x) => `<p class="mt6">${tx(x)}</p>`).join("")}</article>`;

  const f = ui.filters || {};
  const q = String(f.q || "").trim().toLowerCase();
  let shown = all.filter((l) => (!q || [l.title, l.area, l.source, l.areaGrade, l.notes, l.flags].filter(Boolean).join(" ").toLowerCase().includes(q))
    && (!f.source || l.source === f.source) && (!f.status || statusOf(l, ui) === f.status)
    && (!f.bath || l.bath === f.bath) && (!f.area || l.areaGrade === f.area));
  shown = [...shown].sort((a, b) => f.sort === "low" ? (a.price ?? 99999) - (b.price ?? 99999)
    : f.sort === "high" ? (b.price ?? -1) - (a.price ?? -1)
    : f.sort === "score" ? byScore(a, b) : f.sort === "priority" ? byPriority(a, b) : byDrive(a, b));
  const opts = (vals, cur) => `<option value="">All</option>` + vals.map((v) => `<option${v === cur ? " selected" : ""}>${esc(v)}</option>`).join("");
  const listings = `
    <article class="card">
      <label>Search<input type="search" data-search value="${esc(f.q || "")}" placeholder="Trails, Ormond, Craigslist..."></label>
      <div class="two mt6">
      <label>Stage<select data-filter="status">${opts(STAGES, f.status)}</select></label>
      <label>Area priority<select data-filter="area">${opts([...new Set(all.map((l) => l.areaGrade).filter(Boolean))], f.area)}</select></label>
      <label>Source<select data-filter="source">${opts([...new Set(all.map((l) => l.source))], f.source)}</select></label>
      <label>Bathroom<select data-filter="bath">${opts(["Private", "Shared", "Unknown"], f.bath)}</select></label></div>
      <label class="mt6">Sort<select data-filter="sort">
        <option value="drive"${!f.sort || f.sort === "drive" ? " selected" : ""}>Nearest to the VA clinic first</option>
        <option value="score"${f.sort === "score" ? " selected" : ""}>Best ★ worth-living score first</option>
        <option value="priority"${f.sort === "priority" ? " selected" : ""}>Duy's area priority, then rent</option>
        <option value="low"${f.sort === "low" ? " selected" : ""}>Rent in $/month, low first</option>
        <option value="high"${f.sort === "high" ? " selected" : ""}>Rent in $/month, high first</option></select></label>
      <p class="note mt6">${listingsWord(shown.length)} shown, backups and ruled-out included.</p></article>
    <div class="stack mt6">${shown.map((l) => listingCard(l, ui)).join("") || `<div class="empty">No listing matches that search.</div>`}</div>

    <div class="section-head jump-target" id="criteriaSection"><h2>Criteria and groups</h2></div>
    <article class="card"><p>${esc(t.criteria)}</p>
      <p class="note mt6">Target ${perMonth(t.target)}, with good options kept to about ${perMonth(1600)} so a tight filter doesn't hide the right place.</p>
      ${(data.groups || []).map((g) => `<p class="mt6"><a href="${esc(g.url)}" target="_blank" rel="noopener noreferrer">${esc(g.name)}</a> <span class="note">${esc(g.note)}</span></p>`).join("")}</article>

    <div class="section-head jump-target" id="scoreRubricSection"><h2>How the ★ score works</h2></div>
    <article class="card"><p>The ★ score is one rubric for every listing: area safety 3.0, drive 1.5, price 1.3, term 1.3, bathroom 1.2, laundry/wifi/parking 0.9, reviews 0.8, minus named red flags like flood risk. Ruled-out places cap at 4.0/10. Open any sheet to see its points, and "~ provisional" means a key fact still isn't verified.</p></article>`;

  const buckets = []; for (let lo = 700; lo < 1600; lo += 100) buckets.push([lo, main.filter((l) => l.price >= lo && l.price < lo + 100).length]);
  const maxB = Math.max(1, ...buckets.map((b) => b[1]));
  const pricing = `
    <article class="card trip-hero"><p class="note">Headline median rent · ${listingsWord(s.n)} · searched ${esc(t.searched)}</p>
      <p class="countdown num">${perMonth(s.med)}</p>
      <p class="note num">Range ${perMonth(s.lo)} to ${perMonth(s.hi)} · target ${perMonth(t.target)} · ${under} of ${s.n} listings at or under it</p>
      <p class="mt6">The market fits the budget. What doesn't fit yet is the term: most posts say available now, and none confirms holding a room to mid-February through Daytona 500.</p></article>
    <div class="section-head jump-target" id="medianAreaSection"><h2>Median by area priority</h2></div>
    <article class="card">${statRows(groupBy(main, "areaGrade"), t.target)}<p class="note mt6">Priority 1 (32124 and mainland Ormond) is not a premium: quiet suburbs still land around target. New Smyrna backups and ruled-out areas are excluded.</p></article>
    <div class="section-head"><h2>By type</h2></div><article class="card">${statRows(groupBy(main, "type"), t.target)}</article>
    <div class="section-head"><h2>Distribution</h2></div>
    <article class="card">${buckets.map(([lo, n]) => `<div class="dist-row"><span class="note num dist-band">$${lo}-${lo + 99}/month</span><div class="bar"><span data-w="${n / maxB * 100}"></span></div><b class="num dist-n">${n} listing${n === 1 ? "" : "s"}</b></div>`).join("")}
      <p class="note mt6">Each bar is one $100/month rent band. Most of the market sits between $800/month and $1,200/month.</p></article>
    <div class="section-head"><h2>By source</h2></div>
    <article class="card">${statRows(groupBy(main, "source"), t.target)}<p class="note mt6">Facebook and Craigslist run cheapest. Furnished Finder costs more and brings calendars, reviews and stated terms.</p></article>
    <div class="section-head"><h2>By bathroom</h2></div><article class="card">${statRows(groupBy(main, "bath"), t.target)}</article>
    <div class="section-head"><h2>Comparison, kept separate</h2></div>
    <article class="card">${statRows(groupBy(comp, "source"), 0)}<p class="note mt6">These are monthly equivalents for the same window. Airbnb discounts already average Speedweeks in; hotels don't, and the February month runs about 1.5 times April. Neither enters the headline median.</p></article>
    <p class="note mt6">Method: asking rent in $/month from Dec 17-18, 2026, utilities included where the post says so. Deposits and one-time fees live in each listing sheet and never enter a median. Scams, weekly bait, student leases running to July, and duplicates are excluded. Small samples swing, so the listing count rides next to every median.</p>`;
  return { home, pipeline, pricing, listings };
}

export function renderListingSheet(data, ui, id) {
  const l = (data.listings || []).find((x) => x.id === id);
  if (!l) return "";
  const p = progressOf(l, ui), stage = statusOf(l, ui), steps = p.steps || {};
  const draft = (data.drafts || []).find((d) => d.listingId === id);
  const draftText = p.draft ?? draft?.text ?? "";
  const next = STAGES[Math.min(STAGES.indexOf("Booked"), STAGES.indexOf(stage) + 1)];
  const canAdvance = ui.canWrite && stage !== "Booked" && stage !== "Ruled out";
  const when = (iso) => iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "";
  return `
    <div class="row"><span class="price num hero-price">${l.price ? perMonth(l.price) : ""}</span><span class="badge ${badgeClass(stage)}">${esc(stage)}</span></div>
    <p class="note mt6">${[l.source, l.area].filter(Boolean).map(esc).join(" · ")}</p>
    <p class="score-line">${star(l)} <span class="drive num">${esc(driveLabel(l))}</span> <span class="note">to the VA clinic</span></p>
    ${chips(l, ui, false)}
    <div class="row-actions">
      ${l.url ? `<a class="btn" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">Open listing</a>` : ""}
      ${draftText ? `<button class="btn btn-primary" type="button" data-copy-sheet>Copy message</button>` : ""}
      ${canAdvance ? `<button class="btn" type="button" data-advance>Move to ${esc(next)}</button>` : ""}
    </div>
    ${ui.canWrite ? `<div id="copyConfirm" class="card next-step mt6" hidden>
      <p><b>Copied. That doesn't mean it was sent.</b></p>
      <p class="note mt6">Paste it where the listing lives first. Only mark it messaged once you've actually sent it.</p>
      <div class="row-actions"><button class="btn btn-primary" type="button" data-mark-messaged>I sent it, mark Messaged</button>
      <button class="btn" type="button" data-copy-dismiss>Not yet</button></div>
    </div>` : ""}

    <div class="section-head" id="followUpHead"><h2>Ask Muse to follow up</h2></div>
    ${(() => { const f = openFollowUp(l, ui), log = (p.followUpLog || []).slice(-3).reverse();
      const done = log.length ? `<div class="stack mt6">${log.map((e) => `<article class="card log-entry">
        <p class="note">Muse finished ${esc(whenFull(e.doneAt))} · ${esc(e.reason)}</p><p class="mt6">${esc(e.result)}</p></article>`).join("")}</div>` : "";
      if (f) return `<article class="card next-step"><p><b>Muse is on it: ${esc(f.reason)}.</b>${f.note ? ` ${esc(f.note)}` : ""}</p>
        <p class="note mt6">Asked ${esc(whenFull(f.requestedAt))}. Muse checks these requests on a schedule, every hour, day and night, weekends included, and reports in chat. The app can't wake Muse the second you tap.</p>
        <p class="note mt6">Muse researches and drafts. No host gets messaged and nothing gets booked until Duy says "ok" to the exact draft.</p>
        ${ui.canWrite ? `<div class="row-actions"><button class="btn" type="button" data-followup-cancel>Cancel this request</button></div>` : ""}</article>${done}`;
      if (!ui.canWrite) return `<p class="note">Duy can ask Muse to follow up on this one from his own sign-in.</p>${done}`;
      return `<article class="card">
        <label>What should Muse do?<select id="followUpReason">${FOLLOW_UP_REASONS.map((r) => `<option>${esc(r)}</option>`).join("")}</select></label>
        <label class="mt6">Short note, if it helps<input id="followUpNote" type="text" maxlength="240" placeholder="For example: is the upstairs room still open for February?"></label>
        <div class="row-actions"><button class="btn btn-primary" type="button" data-followup-ask>Work on this</button></div>
        <p class="note mt6">Muse checks these requests on a schedule, every hour, day and night, weekends included, and reports in chat. The app can't wake Muse the second you tap, so expect up to an hour.</p>
        <p class="note mt6">Muse researches and drafts. No host gets messaged and nothing gets booked until Duy says "ok" to the exact draft.</p>
      </article>${done}`; })()}
    <div class="section-head"><h2>Why this score</h2><span class="note">${star(l)}</span></div>
    <article class="card">${(() => { const sc = scoreOf(l); return `
      ${sc.provisional ? `<p class="warn"><b>Provisional.</b> Still unverified: ${esc(sc.missing.join(", "))}. The score will move when the host answers.</p>` : ""}
      ${sc.parts.map((x) => `<div class="score-row"><div class="row"><h3>${esc(x.label)}</h3>
        <span class="num score-pts ${x.pts < 0 ? "down" : ""}">${x.pts < 0 ? "" : "+"}${x.pts.toFixed(2).replace(/0$/,"")}${x.max ? ` <span class="note">of ${x.max.toFixed(1)}</span>` : ""}</span></div>
        <p class="note mt6">${tx(x.why)}</p></div>`).join("")}
      <p class="note mt6">Same rubric for every listing, computed from the listing's own facts. Area weighs most, and ruled-out places cap at 4.0/10 however cheap they are.</p>`; })()}</article>
    <div class="section-head"><h2>Facts</h2></div>
    <div class="kv">
      <p><b>Drive:</b> ${esc(driveLabel(l))} to the VA clinic. ${esc(l.driveBasis || "")}</p>
      ${l.amenities ? `<p>${tx(l.amenities)}</p>` : ""}
      ${l.term ? `<p><b>Term:</b> ${tx(l.term)}</p>` : ""}
      ${(() => { const e = ninetyDayEstimate(l); return e ? `<p class="term-estimate num"><b>If the ${esc(e.label)} minimum holds:</b> about ${e.lowNights}-${e.highNights} nights beyond the 81-84 she'd need leaving May 8-9, est. ${money(e.low)}-${money(e.high)} total (${perMonth(e.rent)} &divide; 30 nights = $${e.perNight.toFixed(2)}/night). Duy's fine with that as a fallback: the extra nights are move-out buffer, so she can pack and leave without rushing, and 3-5 days of buffer is normal anyway. Estimate only, based on the rent shown here before any utilities or fees that aren't included. A host counting 3 calendar months from mid-February lands about a night shorter, and we still ask for the preferred dates first.</p>` : ""; })()}
      ${l.fees ? `<p><b>${feesLabel(l)}:</b> ${tx(l.fees)}</p>` : ""}
      ${l.areaNote ? `<p><b>Area:</b> ${tx(l.areaNote)}</p>` : ""}
      ${l.notes ? `<p>${tx(l.notes)}</p>` : ""}
      ${l.flags ? `<p class="warn"><b>Watch:</b> ${tx(l.flags)}</p>` : ""}
    </div>
    <div class="section-head"><h2>Steps</h2><span class="note">${STEPS.filter(([k]) => steps[k]).length} of ${STEPS.length} done</span></div>
    <div class="steps">${STEPS.map(([k, label]) => `<label class="step ${steps[k] ? "is-done" : ""}">
      <input type="checkbox" data-step="${k}"${steps[k] ? " checked" : ""}${ui.canWrite ? "" : " disabled"}>
      <span>${esc(label)}${steps[k] ? ` <span class="note">· ${when(steps[k])}</span>` : ""}</span></label>`).join("")}</div>
    ${ui.canWrite ? `<label class="mt6">Stage<select data-sheet-stage>${STAGES.map((x) => `<option${x === stage ? " selected" : ""}>${x}</option>`).join("")}</select></label>` : ""}
    <div class="section-head"><h2>Message draft</h2></div>
    ${draftText
      ? ui.canWrite
        ? `<textarea id="sheetDraft" class="draft-edit" aria-label="Message draft">${esc(draftText)}</textarea>
           <p class="note mt6">Edit it here if you want. Copying uses what's in this box, and nothing sends itself.</p>
           <div class="row-actions"><button class="btn btn-primary" type="button" data-copy-sheet>Copy message</button>
           <button class="btn" type="button" data-save-draft>Save my edits</button>
           ${p.draft ? `<button class="btn" type="button" data-reset-draft>Restore original</button>` : ""}</div>`
        : `<pre class="draft">${esc(draftText)}</pre>`
      : `<p class="note">No draft for this listing yet. The top group has one each; ask Muse for this one if it moves up.</p>`}
    <div class="section-head"><h2>Reply log</h2></div>
    ${(p.log || []).length ? `<div class="stack">${p.log.map((e) => `<article class="card log-entry">
      <p class="note">${esc(when(e.at))}${e.kind ? " · " + esc(e.kind) : ""}</p><p class="mt6">${esc(e.text)}</p></article>`).join("")}</div>`
      : `<p class="note">No replies logged yet.</p>`}
    ${ui.canWrite ? `<label class="mt6">Add what the host said<textarea id="sheetReply" placeholder="Paste or sum up the reply..."></textarea></label>
      <div class="row-actions"><button class="btn" type="button" data-add-reply>Add reply and mark Replied</button></div>` : ""}
    <div class="section-head"><h2>Notes</h2></div>
    ${ui.canWrite ? `<textarea id="sheetNotes" placeholder="Anything to remember about this place...">${esc(p.notes ?? p.note ?? "")}</textarea>
      <div class="row-actions"><button class="btn" type="button" data-save-notes>Save notes</button></div>`
      : `<p>${esc(p.notes ?? p.note ?? "No notes yet.")}</p>`}
    ${p.updatedAt ? `<p class="note mt6">Last updated ${esc(when(p.updatedAt))}.</p>` : ""}`;
}
