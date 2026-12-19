// Pure rendering. Every statistic recomputes from the listings on each
// render, so a recheck that updates Firestore updates Pricing by itself.
// Scams, weekly bait, Airbnb and hotels never enter the headline sample.
export const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const TITLES = {
  home: ["Overview", "Daytona Beach housing"],
  listings: ["Listings", "Every real candidate, with status"],
  pricing: ["Pricing", "Medians from the current sample"],
  messages: ["Messages", "Drafts ready to copy"],
  progress: ["Progress", "Done, next, and deposit safety"],
};
export const STATUSES = ["New", "Shortlisted", "Messaged", "Replied", "Video call", "Ruled out", "Booked"];
const money = (n) => n == null ? "—" : "$" + Math.round(n).toLocaleString("en-US");
export function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const stat = (xs) => xs.length ? { n: xs.length, med: median(xs.map((x) => x.price)),
  lo: Math.min(...xs.map((x) => x.price)), hi: Math.max(...xs.map((x) => x.price)) } : null;
const groupBy = (xs, k) => [...new Set(xs.map((x) => x[k]))].filter(Boolean)
  .map((v) => [v, stat(xs.filter((x) => x[k] === v))]).filter(([, s]) => s).sort((a, b) => a[1].med - b[1].med);
const statusOf = (l, ui) => ui.statuses?.[l.id]?.status || l.defaultStatus || "New";
const badgeClass = (s) => ["Booked","Replied"].includes(s) ? "up" : s === "Ruled out" ? "down"
  : ["Messaged","Video call"].includes(s) ? "warn" : "brand";

function statRows(pairs, target) {
  return pairs.map(([label, s]) => `<div class="stat-row">
    <div class="row"><h3>${esc(label)}</h3><span class="hero-num num">${money(s.med)}</span></div>
    <p class="note num">median · n=${s.n} · ${money(s.lo)} to ${money(s.hi)}${target ? ` · ${s.med <= target ? money(target-s.med)+" under target" : money(s.med-target)+" over target"}` : ""}</p>
    <div class="bar"><span data-w="${Math.min(100, s.med/16)}"></span>${target ? `<i data-l="${target/16}"></i>` : ""}</div>
  </div>`).join("");
}
function listingCard(l, ui) {
  const s = statusOf(l, ui), note = ui.statuses?.[l.id]?.note || "";
  return `<article class="card">
    <div class="row"><h3>${esc(l.title)}</h3><span class="price num">${l.price ? money(l.price)+"/mo" : ""}</span></div>
    <p class="note mt6">${[l.source,l.area,l.distance].filter(Boolean).map(esc).join(" · ")}</p>
    <div class="chips"><span class="badge">${esc(l.type)}</span>
      <span class="badge ${l.bath==="Private"?"up":l.bath==="Shared"?"warn":""}">${esc(l.bath)} bath</span>
      ${l.price ? `<span class="badge ${l.price<=1100?"up":"warn"}">${l.price<=1100?"In budget":"Over $1,100"}</span>` : ""}
      ${l.areaGrade?`<span class="badge ${l.priority===1?"up":l.priority===2?"warn":"brand"}">${esc(l.areaGrade)}</span>`:""}
      <span class="badge ${badgeClass(s)}">${esc(s)}</span></div>
    <div class="kv mt6">
      ${l.amenities?`<p>${esc(l.amenities)}</p>`:""}
      ${l.term?`<p><b>Term:</b> ${esc(l.term)}</p>`:""}
      ${l.fees?`<p><b>Fees:</b> ${esc(l.fees)}</p>`:""}
      ${l.areaNote?`<p><b>Area:</b> ${esc(l.areaNote)}</p>`:""}
      ${l.notes?`<p>${esc(l.notes)}</p>`:""}
      ${l.flags?`<p class="warn"><b>Watch:</b> ${esc(l.flags)}</p>`:""}
      ${note?`<p><b>Your note:</b> ${esc(note)}</p>`:""}
    </div>
    <div class="row-actions">
      ${l.url?`<a class="btn" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">Open listing</a>`:""}
      ${ui.canWrite && l.group!=="ruledout" ? `<label class="status-pick">Status<select data-status="${esc(l.id)}">${STATUSES.map((x)=>`<option${x===s?" selected":""}>${x}</option>`).join("")}</select></label>` : ""}
    </div></article>`;
}

export function renderAll(data, ui = {}) {
  const t = data.trip || {}, all = data.listings || [];
  const main = all.filter((l)=>l.group==="main"), comp = all.filter((l)=>l.group==="comparison"), backup = all.filter((l)=>l.group==="backup"), out = all.filter((l)=>l.group==="ruledout");
  const s = stat(main), rooms = stat(main.filter((l)=>l.type==="Room")), whole = stat(main.filter((l)=>l.type==="Whole unit"));
  const days = Math.ceil((new Date(t.moveInStart+"T12:00:00") - new Date())/864e5);
  const counts = STATUSES.map((x)=>[x, main.concat(comp).filter((l)=>statusOf(l,ui)===x).length]).filter(([,n])=>n);
  const f = ui.filters || {};
  let shown = main.concat(comp).filter((l)=>(!f.source||l.source===f.source)&&(!f.status||statusOf(l,ui)===f.status)&&(!f.bath||l.bath===f.bath)&&(!f.type||l.type===f.type)&&(!f.area||l.areaGrade===f.area));
  shown = [...shown].sort((a,b)=> f.sort==="high" ? b.price-a.price
    : f.sort==="low" ? a.price-b.price
    : f.sort==="shortlist" ? (statusOf(a,ui)==="Shortlisted"?0:1)-(statusOf(b,ui)==="Shortlisted"?0:1) || (a.priority||4)-(b.priority||4) || a.price-b.price
    : (a.priority||4)-(b.priority||4) || (statusOf(a,ui)==="Shortlisted"?0:1)-(statusOf(b,ui)==="Shortlisted"?0:1) || a.price-b.price);
  const opts = (vals,cur)=>`<option value="">All</option>`+vals.map((v)=>`<option${v===cur?" selected":""}>${esc(v)}</option>`).join("");
  const buckets=[]; for(let lo=700;lo<1600;lo+=100) buckets.push([lo, main.filter((l)=>l.price>=lo&&l.price<lo+100).length]);
  const maxB=Math.max(1,...buckets.map((b)=>b[1]));
  const under=main.filter((l)=>l.price<=t.target).length;

  const home=`
    <article class="card trip-hero"><p class="note">Move in ${esc(t.moveInWindow)} · ${esc(t.stayEnd)}</p>
      <p class="countdown num">${days>0?days+" days to move-in":"Move-in window is here"}</p>
      <p class="note">${esc(t.clinic)}</p></article>
    <div class="section-head"><h2>Where this stands</h2></div>
    <article class="card"><div class="chips">${counts.map(([x,n])=>`<span class="badge ${badgeClass(x)}">${esc(x)} ${n}</span>`).join("")}</div>
      <p class="mt6">Nothing messaged or booked yet. ${(data.drafts||[]).length} drafts are ready, and each asks address or cross streets first. Nothing goes out without Duy's ok.</p>
      <p class="note mt6">Recheck scheduled the morning of Jan 4, 2027, before the Charlotte trip.</p></article>
    <div class="section-head"><h2>Price at a glance</h2></div>
    <article class="card"><p class="note">Median of ${s.n} real candidates · target ${money(t.target)}</p>
      <p class="countdown num">${money(s.med)}/mo</p>
      <p class="note num">Rooms ${money(rooms.med)} (n=${rooms.n}) · whole units ${money(whole.med)} (n=${whole.n}) · ${under} of ${s.n} at or under target</p></article>
    <article class="card next-step"><h3>Speedweeks warning</h3><p class="mt6">${esc(t.warning)}</p></article>
    <div class="section-head"><h2>Jump to</h2></div>
    <div class="shortcut-grid">
      <button class="shortcut" data-goto="listings"><b>Listings</b><span>${main.length} real, ${backup.length} New Smyrna backup, ${out.length} ruled out</span></button>
      <button class="shortcut" data-goto="pricing"><b>Pricing</b><span>Medians by type, source, corridor</span></button>
      <button class="shortcut" data-goto="messages"><b>Messages</b><span>${(data.drafts||[]).length} drafts, tap to copy</span></button>
      <button class="shortcut" data-goto="progress"><b>Progress</b><span>Timeline and deposit rules</span></button>
    </div>`;

  const listings=`
    <article class="card"><div class="two">
      <label>Source<select data-filter="source">${opts([...new Set(main.concat(comp).map((l)=>l.source))],f.source)}</select></label>
      <label>Status<select data-filter="status">${opts(STATUSES,f.status)}</select></label>
      <label>Bathroom<select data-filter="bath">${opts(["Private","Shared","Unknown"],f.bath)}</select></label>
      <label>Type<select data-filter="type">${opts(["Room","Whole unit"],f.type)}</select></label>
      <label>Area priority<select data-filter="area">${opts([...new Set(main.concat(comp).map((l)=>l.areaGrade).filter(Boolean))],f.area)}</select></label></div>
      <label class="mt6">Sort<select data-filter="sort">
        <option value="priority"${!f.sort||f.sort==="priority"?" selected":""}>Duy's area priority, then price</option>
        <option value="low"${f.sort==="low"?" selected":""}>Price, low first</option>
        <option value="high"${f.sort==="high"?" selected":""}>Price, high first</option>
        <option value="shortlist"${f.sort==="shortlist"?" selected":""}>Shortlisted first</option></select></label>
      <p class="note mt6">${shown.length} shown. ${ui.canWrite?"Changing a status saves it right away.":"You can view everything here; status changes are Duy's."}</p></article>
    <div class="stack mt6">${shown.map((l)=>listingCard(l,ui)).join("")||`<div class="empty">No listing matches those filters.</div>`}</div>
    <div class="section-head"><h2>New Smyrna Beach backup</h2></div>
    <p class="note">Three mainland rooms near I-95, 25-32 minutes to the VA at commute time. New Smyrna in February to April is a snowbird market (Furnished Finder median about $3,000), so these stay out of the Daytona median.</p>
    <div class="stack mt6">${backup.map((l)=>listingCard(l,ui)).join("")}</div>
    <div class="section-head"><h2>Ruled out, scams and bait</h2></div>
    <p class="note">Kept here so nobody re-finds them, and kept out of every median.</p>
    <div class="stack mt6">${out.map((l)=>listingCard(l,ui)).join("")}</div>`;

  const pricing=`
    <article class="card trip-hero"><p class="note">Headline median · ${s.n} real candidates · searched ${esc(t.searched)}</p>
      <p class="countdown num">${money(s.med)}/mo</p>
      <p class="note num">${money(s.lo)} to ${money(s.hi)} · target ${money(t.target)} · ${under} of ${s.n} at or under it</p>
      <p class="mt6">The market fits the budget. What doesn't fit yet is the term: most posts say available now, and none confirms holding a room to mid-February through Daytona 500.</p></article>
    <div class="section-head"><h2>By type</h2></div><article class="card">${statRows(groupBy(main,"type"),t.target)}</article>
    <div class="section-head"><h2>Distribution</h2></div>
    <article class="card">${buckets.map(([lo,n])=>`<div class="dist-row"><span class="note num">$${lo}</span><div class="bar"><span data-w="${n/maxB*100}"></span></div><b class="num">${n}</b></div>`).join("")}
      <p class="note mt6">Each bar is a $100 band. Most of the market sits between $800 and $1,200.</p></article>
    <div class="section-head"><h2>By source</h2></div>
    <article class="card">${statRows(groupBy(main,"source"),t.target)}<p class="note mt6">Facebook and Craigslist run cheapest. Furnished Finder costs more and brings calendars, reviews and stated terms.</p></article>
    <div class="section-head"><h2>By area priority</h2></div>
    <article class="card">${statRows(groupBy(main,"areaGrade"),t.target)}<p class="note mt6">Priority 1 (32124 and mainland Ormond) is not a premium: quiet suburbs still land around target. New Smyrna backup rooms and ruled-out areas are excluded.</p></article>
    <div class="section-head"><h2>By bathroom</h2></div><article class="card">${statRows(groupBy(main,"bath"),t.target)}</article>
    <div class="section-head"><h2>Comparison, kept separate</h2></div>
    <article class="card">${statRows(groupBy(comp,"source"),0)}<p class="note mt6">Airbnb monthly discounts already average Speedweeks in. Hotels don't: the February month runs about 1.5x April, so a hotel only makes sense phoned for a real monthly rate. Neither enters the headline median.</p></article>
    <p class="note mt6">Method: asking prices from Dec 17-18, 2026, utilities included where the post says so. Scams, weekly bait, student leases running to July, and duplicates are excluded. Small samples swing, so n rides next to every median.</p>`;

  const messages=`<p class="note">Each draft asks the exact question that listing leaves open. Copy it, then paste it where the listing lives.</p>
    <div class="stack mt6">${(data.drafts||[]).map((d,i)=>{const l=all.find((x)=>x.id===d.listingId);return `<article class="card">
      <div class="row"><h3>${esc(d.title)}</h3>${l?`<span class="badge ${badgeClass(statusOf(l,ui))}">${esc(statusOf(l,ui))}</span>`:""}</div>
      <pre class="draft">${esc(d.text)}</pre>
      <div class="row-actions"><button class="btn btn-primary" data-copy-draft="${i}">Copy message</button>
      ${d.url?`<a class="btn" href="${esc(d.url)}" target="_blank" rel="noopener noreferrer">Open listing</a>`:""}</div></article>`;}).join("")}</div>`;

  const progress=`
    <div class="section-head"><h2>Timeline</h2></div>
    <article class="card">${(data.timeline||[]).map((m)=>`<div class="milestone ${m.state==="done"?"is-done":""}">
      <p class="when">${esc(m.date)}${m.state==="next"?" · next":""}</p><h3>${esc(m.label)}</h3>
      <p class="note mt6">${esc(m.note)}</p></div>`).join("")}</article>
    <div class="section-head"><h2>Before any deposit</h2></div>
    <article class="card"><ul class="check-list">${(data.safety||[]).map((x)=>`<li>${esc(x)}</li>`).join("")}</ul></article>
    <div class="section-head"><h2>Groups worth joining</h2></div>
    <div class="stack">${(data.groups||[]).map((g)=>`<article class="card"><h3>${esc(g.name)}</h3><p class="note mt6">${esc(g.note)}</p>
      <div class="row-actions"><a class="btn" href="${esc(g.url)}" target="_blank" rel="noopener noreferrer">Open group</a></div></article>`).join("")}</div>
    <div class="section-head"><h2>Criteria</h2></div>
    <article class="card"><p>${esc(t.criteria)}</p><p class="note mt6">Target ${money(t.target)}/mo, with good options kept to about $1,600 so a tight filter doesn't hide the right place.</p></article>`;
  return { home, listings, pricing, messages, progress };
}
