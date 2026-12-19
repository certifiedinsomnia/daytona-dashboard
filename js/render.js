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
  ["term", "Feb 14-16 to mid-May term confirmed"],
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
const stat = (xs) => xs.length ? { n: xs.length, med: median(xs.map((x) => x.price)),
  lo: Math.min(...xs.map((x) => x.price)), hi: Math.max(...xs.map((x) => x.price)) } : null;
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
  return text.replace(/\$\d{1,3}(?:,\d{3})*(?:-\$?\d{1,3}(?:,\d{3})*)?(?:\/\$\d{1,3}(?:,\d{3})*)?/g,
    (m, offset) => {
      const after = text.slice(offset + m.length, offset + m.length + 30);
      if (/^\/(month|week)/.test(after)) return m;
      // Deposits, stay totals, weekly and biweekly prices already carry
      // their unit in the words right after the amount.
      if (/^[^.,;)]{0,24}\b(deposit|stay|biweekly|cleaning|application|reservation|service calls)\b/i.test(after)) return m;
      if (/^ in Dec\b/.test(after)) return m; // "Normal weekly ~$551 in Dec"
      return m + "/month";
    });
};
const tx = (v) => esc(withUnits(v));
const feesLabel = (l) => /utilities|service calls|furnished|employment|background|proof/i.test(l.fees || "")
  ? "Extra costs and conditions" : "Deposit and one-time fees";
export function openQuestion(l, ui) {
  const p = progressOf(l, ui), steps = p.steps || {};
  if (l.flags) return l.flags.split(/(?<=[.!])\s+/)[0].replace(/\.$/, "") + ".";
  if (!steps.address) return "Address or cross streets not confirmed yet.";
  if (!steps.term) return "February 14-16 to mid-May term not confirmed yet.";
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
    <p class="note mt6">${[l.source, l.area, l.distance].filter(Boolean).map(esc).join(" · ")}</p>
    ${chips(l, ui, showStage)}
    <p class="open-q"><b>Open question:</b> ${tx(openQuestion(l, ui))}</p>
    ${done ? `<p class="note mt6">${done} of ${STEPS.length} steps done</p>` : ""}
    <div class="row-actions">
      <button class="btn btn-primary" type="button" data-open-listing="${esc(l.id)}">Work this listing</button>
      ${l.url ? `<a class="btn" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">Open listing</a>` : ""}
    </div></article>`;
}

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
  const s = stat(main), rooms = stat(main.filter((l) => l.type === "Room")), whole = stat(main.filter((l) => l.type === "Whole unit"));
  const days = Math.ceil((new Date(t.moveInStart + "T12:00:00") - new Date()) / 864e5);
  const inStage = (stage, pool = all) => pool.filter((l) => statusOf(l, ui) === stage);
  const atLeast = (stage) => active.filter((l) => STAGES.indexOf(statusOf(l, ui)) >= STAGES.indexOf(stage)
    && statusOf(l, ui) !== "Ruled out").length;
  const shortlisted = inStage("Shortlisted", active).length, messaged = atLeast("Messaged"),
    videos = atLeast("Video call"), leases = atLeast("Lease review"), booked = inStage("Booked", active).length;
  const phases = [
    ["Search", true, `${listingsWord(main.length)} in the main sample, ${backup.length} New Smyrna backups. Area check and deep ZIP search done Dec 18.`],
    ["Shortlist", shortlisted + messaged > 0, `${listingsWord(shortlisted + messaged)} shortlisted or further, in Duy's area order: 32124/32174, conditional 32117, Port Orange, New Smyrna backup.`],
    ["Message hosts", messaged > 0, messaged ? `${listingsWord(messaged)} messaged or further.` : `Nothing sent yet. ${(data.drafts || []).length} drafts sit inside their listing sheets, waiting for Duy's ok.`],
    ["Video calls", videos > 0, videos ? `${listingsWord(videos)} at video call or further.` : "No video call yet. No deposit before a live walkthrough."],
    ["Lease", leases > 0, booked ? "Booked. The lease step is done." : leases ? `${listingsWord(leases)} in lease review.` : "No lease under review yet. Full term in one lease, exact address and dates."],
    ["Move-in Feb 14-16", false, "Inside Speedweeks, so Feb 14 or 15 will be calmer than race weekend. I-95 exit 265, stay off International Speedway Blvd."],
  ];
  const currentPhase = phases.findIndex(([, done]) => !done);
  const actions = nextActions(data, ui, active);
  const under = main.filter((l) => l.price <= t.target).length;

  const home = `
    <article class="card trip-hero"><p class="note">Move in ${esc(t.moveInWindow)} · ${esc(t.stayEnd)}</p>
      <p class="countdown num">${days > 0 ? days + " days to move-in" : "Move-in window is here"}</p>
      <p class="note">${esc(t.clinic)}</p></article>
    <div class="section-head"><h2>Project phases</h2></div>
    <article class="card">${phases.map(([label, done, note], i) => `<div class="phase ${done ? "is-done" : i === currentPhase ? "is-current" : ""}">
      <span class="phase-dot" aria-hidden="true"></span>
      <div><div class="row"><h3>${esc(label)}</h3><span class="badge ${done ? "up" : i === currentPhase ? "warn" : "brand"}">${done ? "Done" : i === currentPhase ? "Now" : "Later"}</span></div>
      <p class="note mt6">${esc(note)}</p></div></div>`).join("")}</article>
    <div class="section-head"><h2>Next actions</h2></div>
    ${actions.length ? `<div class="stack">${actions.map(({ l, text }) => `<article class="card">
      <p><b>${esc(text)}.</b></p>
      <p class="note mt6">${tx(l.title)} · ${perMonth(l.price)} · ${esc(l.areaGrade || l.area)} · ${esc(statusOf(l, ui))}</p>
      <p class="open-q">${tx(openQuestion(l, ui))}</p>
      <div class="row-actions"><button class="btn btn-primary" type="button" data-open-listing="${esc(l.id)}">Open its sheet</button></div>
    </article>`).join("")}</div>` : `<div class="empty">Nothing is shortlisted yet, so there's no honest next action. Shortlist a listing in the Pipeline first.</div>`}
    <div class="section-head"><h2>Key dates</h2></div>
    <article class="card">${(data.timeline || []).filter((m) => m.state !== "done").map((m) => `<div class="milestone">
      <p class="when">${esc(m.date)}</p><h3>${esc(m.label)}</h3><p class="note mt6">${esc(m.note)}</p></div>`).join("")}</article>
    <div class="section-head"><h2>Price at a glance</h2></div>
    <article class="card"><p class="note">Median rent of ${listingsWord(s.n)} · target ${perMonth(t.target)}</p>
      <p class="countdown num">${perMonth(s.med)}</p>
      <p class="note num">Rooms ${perMonth(rooms.med)} (${listingsWord(rooms.n)}) · whole units ${perMonth(whole.med)} (${listingsWord(whole.n)}) · ${under} of ${s.n} listings at or under target</p>
      <div class="row-actions"><button class="btn" type="button" data-goto="pricing">Median by area</button>
      <button class="btn" type="button" data-goto="pipeline">Open pipeline</button></div></article>
    <div class="section-head"><h2>Before any deposit</h2></div>
    <article class="card"><ul class="check-list">${(data.safety || []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul></article>
    <div class="section-head"><h2>Criteria and groups</h2></div>
    <article class="card"><p>${esc(t.criteria)}</p>
      <p class="note mt6">Target ${perMonth(t.target)}, with good options kept to about ${perMonth(1600)} so a tight filter doesn't hide the right place.</p>
      ${(data.groups || []).map((g) => `<p class="mt6"><a href="${esc(g.url)}" target="_blank" rel="noopener noreferrer">${esc(g.name)}</a> <span class="note">${esc(g.note)}</span></p>`).join("")}</article>`;

  const pipeline = `
    <p class="note">Tap a listing to work it in one place: facts, steps, draft, notes and replies. ${ui.canWrite ? "" : "You can view everything; changes are Duy's."}</p>
    ${STAGES.map((stage) => {
      const pool = stage === "Ruled out" ? all : active;
      const xs = inStage(stage, pool).sort(byPriority);
      const body = xs.length ? `<div class="stack">${xs.map((l) => listingCard(l, ui, false)).join("")}</div>`
        : `<div class="empty">Nothing here yet.</div>`;
      const head = `<span>${esc(stage)}</span><span class="badge ${badgeClass(stage)}">${listingsWord(xs.length)}</span>`;
      return ["New", "Ruled out"].includes(stage)
        ? `<details class="stage"><summary>${head}</summary>${body}</details>`
        : `<section class="stage"><div class="section-head"><h2>${esc(stage)}</h2><span class="badge ${badgeClass(stage)}">${listingsWord(xs.length)}</span></div>${body}</section>`;
    }).join("")}
    <div class="section-head"><h2>Comparison only</h2></div>
    <p class="note">Airbnb and extended-stay hotels, priced per month for the same window. They don't enter the pipeline or the median.</p>
    <div class="stack mt6">${comp.map((l) => listingCard(l, ui)).join("")}</div>`;

  const f = ui.filters || {};
  const q = String(f.q || "").trim().toLowerCase();
  let shown = all.filter((l) => (!q || [l.title, l.area, l.source, l.areaGrade, l.notes, l.flags].filter(Boolean).join(" ").toLowerCase().includes(q))
    && (!f.source || l.source === f.source) && (!f.status || statusOf(l, ui) === f.status)
    && (!f.bath || l.bath === f.bath) && (!f.area || l.areaGrade === f.area));
  shown = [...shown].sort((a, b) => f.sort === "low" ? a.price - b.price : f.sort === "high" ? b.price - a.price : byPriority(a, b));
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
        <option value="priority"${!f.sort || f.sort === "priority" ? " selected" : ""}>Duy's area priority, then rent</option>
        <option value="low"${f.sort === "low" ? " selected" : ""}>Rent in $/month, low first</option>
        <option value="high"${f.sort === "high" ? " selected" : ""}>Rent in $/month, high first</option></select></label>
      <p class="note mt6">${listingsWord(shown.length)} shown, backups and ruled-out included.</p></article>
    <div class="stack mt6">${shown.map((l) => listingCard(l, ui)).join("") || `<div class="empty">No listing matches that search.</div>`}</div>`;

  const buckets = []; for (let lo = 700; lo < 1600; lo += 100) buckets.push([lo, main.filter((l) => l.price >= lo && l.price < lo + 100).length]);
  const maxB = Math.max(1, ...buckets.map((b) => b[1]));
  const pricing = `
    <article class="card trip-hero"><p class="note">Headline median rent · ${listingsWord(s.n)} · searched ${esc(t.searched)}</p>
      <p class="countdown num">${perMonth(s.med)}</p>
      <p class="note num">Range ${perMonth(s.lo)} to ${perMonth(s.hi)} · target ${perMonth(t.target)} · ${under} of ${s.n} listings at or under it</p>
      <p class="mt6">The market fits the budget. What doesn't fit yet is the term: most posts say available now, and none confirms holding a room to mid-February through Daytona 500.</p></article>
    <div class="section-head"><h2>Median by area priority</h2></div>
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
    <p class="note mt6">${[l.source, l.area, l.distance].filter(Boolean).map(esc).join(" · ")}</p>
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
    <div class="section-head"><h2>Facts</h2></div>
    <div class="kv">
      ${l.amenities ? `<p>${tx(l.amenities)}</p>` : ""}
      ${l.term ? `<p><b>Term:</b> ${tx(l.term)}</p>` : ""}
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
