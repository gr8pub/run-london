/* CORE v0.33 (29 Dec 2026). Identical copy in dance-london and run-london: change both together. Each site sets window.SITE in its config.js. Plain script, no build step, no trackers. */
{
/* Refuse to run inside another site's frame (clickjacking). GitHub Pages cannot send a frame-ancestors header, so this guard does the job. */
if (window.top !== window.self) { try { window.top.location.replace(window.location.href); } catch (e) { /* sandboxed */ } document.documentElement.textContent = ''; throw new Error('Forefoot will not run inside another site'); }
const SITE = window.SITE || {};
const STYLES = SITE.styles || {};
const LANG = SITE.lang || 'en', LOCALE = SITE.locale || 'en-GB';
const tr = (k, v = {}) => { const d = (window.I18N || {}); const str = (d[LANG] && d[LANG][k]) || (d.en && d.en[k]) || k; return str.replace(/\{(\w+)\}/g, (_, x) => v[x] ?? ''); };
/* Owner colours come from a fixed, readable palette, never free text. */
const PALETTE = ['c1','c2','c3','c4','c5','c6','c7','c8'];
const DAYMS = 864e5;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
};

let EVENTS = [];
let saved = new Set(store.get(SITE.key + '-saved', []));
let picked = new Set();
let map = null, layer = null, geoFailed = false, DEMO = false;
/* Near search. A typed place goes to postcodes.io; "Use my location" stays in this browser and is never stored or sent. */
let near = null, nearLayer = null;
const MI = (SITE.units || 'km') === 'mi', UNIT_KM = MI ? 1.609344 : 1;
const UKPC = /^[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}$/i, UKOUT = /^[A-Z]{1,2}\d[A-Z\d]?$/i;
function kmBetween(a, b) {
  const r = Math.PI / 180, dLat = (b[0] - a[0]) * r, dLng = (b[1] - a[1]) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
async function resolvePlace(q) {
  q = q.trim(); if (!q) return null;
  const base = 'https://api.postcodes.io/';
  const url = UKPC.test(q) ? base + 'postcodes/' + encodeURIComponent(q) : UKOUT.test(q) ? base + 'outcodes/' + encodeURIComponent(q) : base + 'places?limit=1&q=' + encodeURIComponent(q);
  const r = await fetch(url); if (!r.ok) return null;
  const j = await r.json(); const x = Array.isArray(j.result) ? j.result[0] : j.result;
  if (!x || x.latitude == null) return null;
  return {ll: [x.latitude, x.longitude], label: x.postcode || x.name_1 || x.outcode || q};
}
async function placeOf(e) {
  if (e.lat && e.lng) return [Number(e.lat), Number(e.lng)];
  if (e.postcode && UKPC.test(e.postcode)) { const g = await geocode([e.postcode]); return g[e.postcode] || null; }
  return null;
}
async function applyNear(rows) {
  if (!near) return {rows, hidden: 0};
  const pcs = [...new Set(rows.map(r => r.ev).filter(e => !(e.lat && e.lng)).map(e => e.postcode).filter(p => p && UKPC.test(p)))];
  await geocode(pcs);
  const lim = Number($('radius').value) * UNIT_KM; let hidden = 0; const out = [];
  for (const r of rows) {
    const ll = await placeOf(r.ev);
    if (!ll) { hidden++; continue; }
    r.km = kmBetween(near.ll, ll);
    if (!lim || r.km <= lim) out.push(r);
  }
  if ($('sortBy').value === 'near') out.sort((a, b) => a.km - b.km || a.d - b.d);
  return {rows: out, hidden};
}
const distText = km => { const v = km / UNIT_KM; return tr(MI ? 'awayMi' : 'awayKm', {x: v < 10 ? v.toFixed(1) : Math.round(v)}); };

/* Dates: work in local calendar days, never toISOString. */
const ymd = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const parseDay = s => { const [y,m,d] = s.split('-').map(Number); return new Date(y, m-1, d); };
const today = () => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); };
const fmtDay = d => d.toLocaleDateString(LOCALE, {weekday:'long', day:'numeric', month:'long', year:'numeric'});

function occurrences(ev, from, to) {
  const out = [];
  if (ev.rule && ev.rule.weekly != null) {
    let d = new Date(from);
    const start = ev.rule.from ? parseDay(ev.rule.from) : null;
    while (d <= to) {
      const days = [].concat(ev.rule.weekly);
      const stop = ev.rule.until ? parseDay(ev.rule.until) : null;
      if (days.includes(d.getDay()) && (!start || d >= start) && (!stop || d <= stop)) out.push(new Date(d));
      d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
    }
  } else if (ev.date) {
    const d0 = parseDay(ev.date), d1 = ev.until ? parseDay(ev.until) : d0;
    if (d1 >= from && d0 <= to) out.push(d0 < from ? new Date(from) : d0);
  }
  return out;
}

/* Style families (v0.33): config.js may say that one style includes others (Cuban salsa includes rueda). An event's own tags stay precise. */
const inFamily = (styles, s) => (styles || []).some(x => x === s || ((SITE.families || {})[s] || []).includes(x));
const familyNames = styles => Object.keys(SITE.families || {}).filter(s => inFamily(styles, s)).map(s => STYLES[s] || s);
/* Free-text search across club, organiser, venue, area, owner and style names. Accents and case don't matter. */
const fold = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function matchesQ(ev, q) {
  if (!q) return true;
  const hay = fold([ev.title, ev.organiser, ev.venue, ev.address, ev.postcode, ev.city, ev.detail, ev.owner && ev.owner.name,
    (ev.styles || []).map(x => STYLES[x] || x).join(' '), familyNames(ev.styles).join(' ')].join(' '));
  return q.split(/\s+/).every(w => hay.includes(w));
}
function filtered(range, anyCity) {
  const w = range ? 1 : Number($('when').value), t0 = today();
  const from = range ? range.from : (w < 0 ? new Date(t0.getTime() + w * DAYMS) : t0);
  const to = range ? range.to : (w < 0 ? t0 : new Date(t0.getTime() + w * DAYMS));
  const city = anyCity ? '' : $('city').value, savedOnly = $('savedOnly').checked, q = fold($('q') ? $('q').value.trim() : '');
  const rows = [];
  for (const ev of EVENTS) {
    if (picked.size && ![...picked].some(s => inFamily(ev.styles, s))) continue;
    if (savedOnly && !saved.has(ev.id)) continue;
    if (!matchesQ(ev, q)) continue;
    for (const d of occurrences(ev, from, to)) {
      const ch = (ev.changes || []).find(c => c.date === ymd(d));
      const row = ch ? {ev: Object.assign({}, ev, ch, {id: ev.id, base: ev, change: ch}), d, cancelled: !!ch.cancelled} : {ev, d};
      if (city && row.ev.city !== city) continue;   /* a touring series can be in a different city each date */
      rows.push(row);
    }
  }
  rows.sort((a, b) => (w < 0 ? b.d - a.d : a.d - b.d) || (a.ev.start || '99').localeCompare(b.ev.start || '99'));
  return rows;
}

function discountLine(x) {
  const ends = x.until ? parseDay(x.until) : null;
  if (ends && ends < today()) return '';
  return `<p class="disc">${esc(x.text)}${ends ? ` (${tr('until', {x: ''})}${esc(ends.toLocaleDateString(LOCALE,{day:'numeric',month:'short'}))})` : ''}</p>`;
}

/* Venue is not host (v0.28): when one venue has sessions from different organisers, say so, so a venue's name is never taken as proof of who runs a session. */
const placeKey = x => { const pc = (x.postcode || '').replace(/\s+/g, '').toUpperCase(); return /^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/.test(pc) ? 'pc:' + pc : ((x.venue || '').trim().toLowerCase() ? 'v:' + x.venue.trim().toLowerCase() : ''); };
function sharedVenue(e) {   /* same full postcode (or, without one, same venue name) but a different organiser */
  const k = placeKey(e); if (!k) return false;
  const org = (e.organiser || '').trim().toLowerCase();
  return EVENTS.some(x => x.id !== e.id && placeKey(x) === k && (x.organiser || '').trim().toLowerCase() !== org);
}
function trustNotes(e) {
  const out = [];
  if (sharedVenue(e)) out.push(tr('tnVenue', {v: e.venue, o: e.organiser || tr('tnUnknownHost')}));
  if (!(e.owner && e.owner.verified) && (e.link || e.price)) out.push(tr('tnPay'));
  return out.length ? `<p class="trustnote">${out.map(esc).join(' ')}</p>` : '';
}
function ownerLine(e) {
  const o = e.owner;
  if (o && o.verified && o.name) {
    return `<p class="own"><span class="dot"></span>${esc(tr('runBy', {x: o.name}))} · <strong>${esc(tr('verified'))}</strong></p>`;
  }
  return `<p class="own unc">${esc(tr('unclaimed'))}</p>`;
}

/* "I went" and a quick rating, kept on this device only (a personal log, like a training diary). */
let went = store.get(SITE.key + '-went', {});
const wentKey = (id, d) => id + '|' + ymd(d);
function wentBlock(e, r) {
  if (r.cancelled || r.d > today()) return '';
  const k = wentKey(e.id, r.d), v = went[k];
  if (!v) return `<button type="button" data-went="${esc(k)}">${esc(tr('iWent'))}</button>`;
  const opt = (val, label) => `<button type="button" data-rate="${esc(k)}" data-val="${val}" aria-pressed="${v === val}" class="${v === val ? 'saved' : ''}">${esc(tr(label))}</button>`;
  return `<span class="rate"><span class="small">${esc(tr('howWas'))}</span>${opt('good', 'rGood')}${opt('ok', 'rOk')}${opt('no', 'rNo')}<button type="button" data-unwent="${esc(k)}" class="link">${esc(tr('undo'))}</button></span>`;
}
function streakLine() {
  const keys = Object.keys(went);
  if (!keys.length) return '';
  const weekOf = s => { const d = parseDay(s.split('|')[1]); const m = new Date(d); m.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return ymd(m); };
  const weeks = new Set(keys.map(weekOf));
  let streak = 0; const cur = new Date(today()); cur.setDate(cur.getDate() - ((cur.getDay() + 6) % 7));
  if (!weeks.has(ymd(cur))) cur.setDate(cur.getDate() - 7);   /* this week not logged yet: count from last week */
  while (weeks.has(ymd(cur))) { streak++; cur.setDate(cur.getDate() - 7); }
  return tr('streak', {n: keys.length, w: streak});
}

/* Organiser posts and videos: shown as a button first; the outside service only loads when the visitor taps. */
function mediaInfo(url) {
  let m;
  if ((m = /^https:\/\/(?:www\.)?(?:youtube\.com\/(?:watch\?v=|shorts\/)|youtu\.be\/)([\w-]{6,20})/.exec(url))) return {kind: 'YouTube', src: `https://www.youtube-nocookie.com/embed/${m[1]}`};
  if ((m = /^https:\/\/(?:www\.)?instagram\.com\/(?:p|reel)\/([\w-]{5,40})/.exec(url))) return {kind: 'Instagram', src: `https://www.instagram.com/p/${m[1]}/embed`};
  if ((m = /^https:\/\/(?:www\.)?tiktok\.com\/@[\w.-]+\/video\/(\d{8,25})/.exec(url))) return {kind: 'TikTok', src: `https://www.tiktok.com/embed/v2/${m[1]}`};
  if (/^https:\/\//.test(url)) return {kind: 'link'};
  return null;
}
function mediaBlock(e) {
  const items = (e.media || []).map(x => typeof x === 'string' ? {url: x} : x).filter(x => x && mediaInfo(x.url));
  if (!items.length) return '';
  return `<div class="media">${items.map(x => {
    const i = mediaInfo(x.url);
    if (i.kind === 'link') return `<a class="mlink" href="${esc(x.url)}" rel="noopener noreferrer" target="_blank">${esc(x.caption || tr('seePost'))}</a>`;
    return `<div class="embed"><button type="button" data-embed="${esc(i.src)}" data-kind="${esc(i.kind)}">${esc(tr('showPost', {x: i.kind}))}</button>
      <span class="small">${esc(tr('embedNote', {x: i.kind}))}</span>${x.caption ? `<span class="small">${esc(x.caption)}</span>` : ''}</div>`;
  }).join('')}</div>`;
}

/* Claim and fix emails: ask for everything up front so one email is enough to check a claim. */
const NOTICE = 'privacy-2026-12-25d';
function ffCode() {
  const a = new Uint8Array(3); (window.crypto || {}).getRandomValues ? crypto.getRandomValues(a) : a.forEach((_, i) => a[i] = Math.random() * 256);
  return 'FF-' + [...a].map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}
function mailFor(e, owned) {
  const about = (SITE.siteUrl || '') + 'about.html#claims';
  const listing = (SITE.siteUrl || '') + '#ev-' + e.id;
  let subject, lines;
  if (!owned) {
    const code = ffCode();
    subject = `Claim: ${e.title} (${code})`;
    lines = [tr('mClaimIntro'), '', tr('mListing') + ' ' + listing, '',
      '1. ' + tr('mFullName'), '', '2. ' + tr('mOrgName'), '', '3. ' + tr('mRole'), '', '4. ' + tr('mRelation'), '',
      '5. ' + tr('mProof'), '', '6. ' + tr('mVerify'), '   a) ' + tr('mVerifyA', {x: code}), '   b) ' + tr('mVerifyB'), '   c) ' + tr('mVerifyC'), '',
      '7. ' + tr('mPhone'), '', '8. ' + tr('mChange'), '', tr('mConfirm', {x: about}), tr('mNotice', {x: NOTICE})];
  } else {
    subject = `Change: ${e.title}`;
    lines = [tr('mFixIntro'), '', tr('mListing') + ' ' + listing, '',
      '1. ' + tr('mFullName'), '', '2. ' + tr('mConnection'), '', '3. ' + tr('mWhat'), '', '4. ' + tr('mEvidence'), '',
      tr('mConfirm', {x: about}), tr('mNotice', {x: NOTICE})];
  }
  return `mailto:${SITE.contact}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(lines.join('\n'))}`;
}

/* Freshness (v0.27): when the details were last confirmed, and by whom. Nothing is shown as checked unless someone really checked it. */
const FRESH_DAYS = 90;
function freshLine(e) {
  const d = e.checked && /^\d{4}-\d{2}-\d{2}$/.test(e.checked) ? parseDay(e.checked) : null;
  const age = d ? (today().getTime() - d.getTime()) / DAYMS : NaN;
  if (d && !isNaN(age) && age >= 0 && age <= FRESH_DAYS) {   /* a future or impossible date never counts as checked */
    const when = d.toLocaleDateString(LOCALE, {day: 'numeric', month: 'short', year: 'numeric'});
    return `<p class="meta ckline ok">${esc(tr(e.checked_by === 'organiser' ? 'ckByOrg' : e.checked_by === 'source' ? 'ckSource' : 'ckByTeam', {x: when}))}</p>`;
  }
  return `<p class="meta ckline">${esc(tr('ckNot'))}</p>`;
}
async function confirmChecked(id, btn) {
  if (!me) { signInDialog(tr('aSignInToFix')); return; }
  btn.disabled = true;
  const {data, error} = await SB.rpc('mark_checked', {p_event: id});
  if (error) { btn.disabled = false; btn.textContent = tr('aSaveFail'); return; }
  const e = EVENTS.find(x => x.id === id); if (e) { e.checked = data; e.checked_by = owned.has(id) ? 'organiser' : 'team'; }
  render();
}
/* Invite a friend (v0.31): a ready-made message opened in WhatsApp (or any app on phones via the share sheet). Only the listing's public details; nothing about the sender. */
function inviteText(e, d) {
  const when = d ? d.toLocaleDateString(LOCALE, {weekday: 'long', day: 'numeric', month: 'long'}) : '';
  const where = [e.venue, e.postcode].filter(Boolean).join(', ');
  return [tr('invHi'), `${e.title}${e.organiser && !fold(e.title).includes(fold(e.organiser)) ? ' (' + e.organiser + ')' : ''}`, [when, e.start].filter(Boolean).join(', '), where,
    shareUrl(e.id), tr('invCheck')].filter(Boolean).join('\n');
}
function card(r) {
  const e = r.ev;
  const o = e.owner && e.owner.verified ? e.owner : null;
  const colour = o && PALETTE.includes(o.colour) ? o.colour : 'c1';
  const time = e.start ? `${esc(e.start)}${e.end ? ' ' + esc(tr('to')) + ' ' + esc(e.end) : ''}` : (e.end ? esc(tr('until', {x: e.end})) : esc(tr('timeNotGiven')));
  const where = [e.venue, e.address, e.postcode].filter(Boolean).map(esc).join(', ') || esc(tr('venueNotGiven'));
  const dayNames = d => new Date(2024, 0, 7 + d).toLocaleDateString(LOCALE, {weekday: 'short'});
  const rec = e.rule ? esc([].concat(e.rule.weekly).length > 1 ? tr('weeklyOn', {x: [].concat(e.rule.weekly).map(dayNames).join(', ')}) : tr('weekly')) : (e.until ? esc(tr('untilDate', {x: parseDay(e.until).toLocaleDateString(LOCALE, {day:'numeric', month:'short'})})) : esc(tr('oneDate')));
  const checks = [...(e.checks || [])]; const m = r.d.getMonth(), dd = r.d.getDate();
  const canConfirm = SB && dbIds.has(e.id) && (owned.has(e.id) || isStaff);
  if (e.rule && ((m === 11 && dd >= 24) || (m === 0 && dd <= 1))) checks.unshift(tr('holiday'));
  let mail = SITE.contact ? `<a href="${esc(mailFor(e, !!o))}">${esc(o ? tr('fixRemove') : tr('claim'))}</a>` : '';
  if (SB && dbIds.has(e.id)) {
    mail = owned.has(e.id) ? `<button type="button" class="linkbtn" data-edit="${esc(e.id)}">${esc(tr('aEditListing'))}</button>`
      : o ? `<button type="button" class="linkbtn" data-fix="${esc(e.id)}">${esc(tr('fixRemove'))}</button>`
      : `<button type="button" class="linkbtn" data-claimfor="${esc(e.id)}">${esc(tr('claim'))}</button>`;
  }
  const dist = r.km != null ? `<p class="meta dist">${esc(distText(r.km))}</p>` : '';
  const ch = e.change;
  const changeLine = r.cancelled ? `<p class="chg cancel">${esc(tr('cancelled'))}${ch.note ? ': ' + esc(ch.note) : ''}</p>`
    : ch ? `<p class="chg">${esc(tr('changed'))}${ch.venue ? ' ' + esc(tr('movedTo', {x: ch.venue})) : ''}${ch.note ? ' ' + esc(ch.note) : ''}</p>` : '';
  const collab = (e.collab && e.collab.length) ? `<p class="meta collab">${esc(tr('withX', {x: [].concat(e.collab).join(', ')}))}</p>` : '';
  const kind = e.kind && (SITE.kinds || {})[e.kind] ? `<span class="tag kind">${esc(SITE.kinds[e.kind])}</span>` : '';
  const anchor = r.first ? ` id="ev-${esc(e.id)}"` : '';
  return `<article${anchor} class="ev${o ? ' claimed own-' + colour : ''}${r.cancelled ? ' cancelled' : ''}">
    ${PICS[e.id] && r.first ? `<img class="evpic" src="${esc(picUrl(e.id))}" alt="${esc(tr('picAlt', {x: e.title}))}" loading="lazy">` : ''}
    <h3>${esc(e.title)}</h3>
    ${changeLine}
    ${dist}
    ${ownerLine(e)}${trustNotes(e)}
    <p class="meta">${e.organiser ? `<a class="orglink" href="clubs/${esc(clubSlug(e.organiser))}/">${esc(e.organiser)}</a>` : ''} · ${time} · ${rec}</p>
    ${collab}
    ${e.host ? `<p class="meta">${esc(tr('hostedBy', {x: e.host}))}</p>` : ''}
    <p class="meta">${SITE.placeLabel ? esc(SITE.placeLabel) + ': ' : ''}${where}${e.city && e.city !== (SITE.homeCity || '') ? ' · ' + esc(e.city) : ''}</p>
    ${e.price ? `<p class="meta">${esc(e.price)}</p>` : ''}
    ${(SITE.extra || []).filter(([k]) => e[k]).map(([k, label]) => `<p class="meta">${esc(label)}: ${esc(e[k])}</p>`).join('')}
    ${e.detail ? `<p class="meta">${esc(e.detail)}</p>` : ''}
    <div class="tags">${kind}${e.styles.map(s => `<span class="tag">${esc(STYLES[s] || s)}</span>`).join('')}</div>
    ${mediaBlock(e)}
    ${memberPosts(e)}
    ${SOCIAL && dbIds.has(e.id) ? voteRow('event', e.id) : ''}
    ${(e.discounts || []).map(discountLine).join('')}
    ${checks.length ? `<p class="chk">${esc(tr('check', {x: checks.join('; ')}))}</p>` : ''}
    ${freshLine(e)}${canConfirm ? `<button type="button" class="linkbtn small" data-confirm="${esc(e.id)}">${esc(tr('ckConfirm'))}</button>` : ''}
    <div class="acts">
      ${e.link ? `<a href="${esc(e.link)}" rel="noopener noreferrer" target="_blank">${esc(tr('organiserPage'))}</a>` : ''}
      ${e.strava && /^https:\/\/(www\.)?strava\.com\//.test(e.strava) ? `<a href="${esc(e.strava)}" rel="noopener noreferrer" target="_blank">${esc(tr('onStrava'))}</a>` : ''}
      ${r.cancelled ? '' : calMenu(e, r.d)}
      ${mail}
      ${SOCIAL && dbIds.has(e.id) ? `<button type="button" class="linkbtn" data-addpost="${esc(e.id)}">${esc(tr('pShare'))}</button>` : ''}
      ${wentBlock(e, r)}
      <a class="linkbtn small" href="https://wa.me/?text=${encodeURIComponent(inviteText(e, r.d))}" target="_blank" rel="noopener noreferrer">${esc(tr('invBtn'))}</a>
      ${SB && dbIds.has(e.id) ? `<button type="button" class="linkbtn small safety" data-safety="${esc(e.id)}">${esc(tr('sfBtn'))}</button>` : ''}
      <button type="button" class="linkbtn small" data-copylink="${esc(e.id)}">${esc(tr('copyLinkBtn'))}</button>
      ${navigator.share ? `<button type="button" class="linkbtn small" data-sheet="${esc(e.id)}">${esc(tr('shareEv'))}</button>` : ''}
      ${canConfirm || (SB && dbIds.has(e.id) && isAdmin) ? `<button type="button" class="linkbtn small" data-picture="${esc(e.id)}">${esc(tr('picBtn'))}</button>` : ''}
      <button type="button" data-save="${esc(e.id)}" class="${saved.has(e.id) ? 'saved' : ''}" aria-pressed="${saved.has(e.id)}">${esc(saved.has(e.id) ? tr('saved') : tr('save'))}</button>
    </div>
  </article>`;
}

function renderList(rows, later = []) {
  const seen = new Set(); [...rows, ...later].forEach(r => { r.first = !seen.has(r.ev.id); seen.add(r.ev.id); });
  const st = $('streak'); if (st) st.textContent = streakLine();
  $('count').textContent = rows.length ? (rows.length === 1 ? tr('foundOne') : tr('found', {n: rows.length})) : tr('nothing');
  let html = '', last = '';
  for (const r of rows) {
    const k = ymd(r.d);
    if (k !== last) { html += `<h2 class="day">${esc(fmtDay(r.d))}</h2>`; last = k; }
    html += card(r);
  }
  if (later.length) {   /* never a dead end: one-off dates beyond the period, or the next dates of anything if the period is empty */
    if (!rows.length) $('count').textContent = tr(later.away ? 'laterAway' : 'laterEmpty', {x: $('city').value});
    html += `<h2 class="day later">${esc(tr(later.away ? 'laterElsewhere' : rows.length ? 'laterMore' : 'laterNext'))}</h2>`;
    for (const r of later) html += `<h3 class="day">${esc(fmtDay(r.d))} ${r.d.getFullYear()}</h3>` + card(r) + (later.away ? `<p class="small">${esc(r.ev.city || '')}</p>` : '');
  }
  $('list').innerHTML = html;
}

/* Times are always the local time of the city the session is in. */
const CITY_INFO = {London: {ll: [51.509, -0.118]}, Manchester: {ll: [53.48, -2.244]}, Birmingham: {ll: [52.48, -1.9]}, Bristol: {ll: [51.455, -2.59]}, Brighton: {ll: [50.827, -0.152]}, Cardiff: {ll: [51.481, -3.179]}, Liverpool: {ll: [53.408, -2.991]}, Leeds: {ll: [53.8, -1.549]}, Newcastle: {ll: [54.978, -1.617]}, Edinburgh: {ll: [55.953, -3.19]},
  Paris: {tz: 'Europe/Paris', ll: [48.857, 2.352]}, Berlin: {tz: 'Europe/Berlin', ll: [52.52, 13.405]}, Hamburg: {tz: 'Europe/Berlin', ll: [53.55, 9.99]}, Barcelona: {tz: 'Europe/Madrid', ll: [41.39, 2.17]},
  Helsinki: {tz: 'Europe/Helsinki', ll: [60.17, 24.94]}, Poznan: {tz: 'Europe/Warsaw', ll: [52.41, 16.93]}, Yerevan: {tz: 'Asia/Yerevan', ll: [40.18, 44.51]},
  'Hong Kong': {tz: 'Asia/Hong_Kong', ll: [22.302, 114.177]}, Singapore: {tz: 'Asia/Singapore', ll: [1.303, 103.835]}, Tokyo: {tz: 'Asia/Tokyo', ll: [35.68, 139.76]},
  Toronto: {tz: 'America/Toronto', ll: [43.65, -79.38]}, Boston: {tz: 'America/New_York', ll: [42.36, -71.06]}, Miami: {tz: 'America/New_York', ll: [25.76, -80.19]},
  Chicago: {tz: 'America/Chicago', ll: [41.88, -87.63]}, Austin: {tz: 'America/Chicago', ll: [30.27, -97.74]}, 'Los Angeles': {tz: 'America/Los_Angeles', ll: [34.05, -118.24]}};
const tzOf = ev => ev.tz || (CITY_INFO[ev.city] || {}).tz || SITE.tz || 'Europe/London';
/* "+08:00" for a wall-clock time in a zone, so calendars that need an offset get the right one. */
function tzOffset(tz, d) {
  try {
    const p = new Intl.DateTimeFormat('en-US', {timeZone: tz, timeZoneName: 'longOffset'}).formatToParts(d).find(x => x.type === 'timeZoneName').value;
    return p.replace('GMT', '') || '+00:00';
  } catch (e) { return ''; }
}

/* Calendar links: Google, Outlook, and a file for Apple and every other calendar app. */
const pad = n => String(n).padStart(2, '0');
function times(ev, day) {
  const [y, m, d] = day.split('-').map(Number);
  if (!ev.start) return {allDay: true, s: new Date(y, m - 1, d), e: new Date(y, m - 1, d + 1)};
  const [sh, sm] = ev.start.split(':').map(Number);
  const s = new Date(y, m - 1, d, sh, sm);
  let e;
  if (ev.end) { const [eh, em] = ev.end.split(':').map(Number); e = new Date(y, m - 1, d, eh, em); if (e <= s) e = new Date(e.getTime() + DAYMS); }
  else e = new Date(s.getTime() + (SITE.defaultHours || 2) * 3600e3);
  return {allDay: false, s, e, guessedEnd: !ev.end};
}
const stamp = (d, allDay) => allDay ? `${d.getFullYear()}${pad(d.getMonth()+1)}${pad(d.getDate())}` : `${d.getFullYear()}${pad(d.getMonth()+1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
const isoLocal = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`;
/* Address of this site, and of one listing on it, so calendar entries lead back here. */
const siteUrl = () => SITE.siteUrl || (location.origin + location.pathname);
const listingUrl = ev => siteUrl() + '#ev-' + ev.id;
function calLines(ev, t) {
  return [ev.detail, ev.price, t && t.guessedEnd ? tr('endNotGiven') : '',
    ev.link ? tr('calOrganiser', {x: ev.link}) : '',
    tr('calListing', {x: listingUrl(ev)}),
    PICS[ev.id] ? tr('calPicture', {x: picUrl(ev.id)}) : '',
    tr('calAll', {x: siteUrl()}),
    tr('checkTravel')].filter(Boolean);
}
function calText(ev, t) { return calLines(ev, t).join('\n'); }
const where = ev => [ev.venue, ev.address, ev.postcode, ev.city].filter(Boolean).join(', ');
function googleUrl(ev, day, weekly) {
  const t = times(ev, day);
  const q = new URLSearchParams({action: 'TEMPLATE', text: ev.title, dates: `${stamp(t.s, t.allDay)}/${stamp(t.e, t.allDay)}`, details: calText(ev, t), location: where(ev), ctz: tzOf(ev)});
  if (weekly) q.set('recur', 'RRULE:FREQ=WEEKLY' + (ev.rule && ev.rule.until ? ';UNTIL=' + ev.rule.until.replace(/-/g, '') : ''));
  return 'https://calendar.google.com/calendar/render?' + q.toString();
}
function outlookUrl(ev, day) {
  const t = times(ev, day);
  const q = new URLSearchParams({path: '/calendar/action/compose', rru: 'addevent', subject: ev.title, startdt: t.allDay ? day : isoLocal(t.s) + tzOffset(tzOf(ev), t.s), enddt: t.allDay ? ymd(t.e) : isoLocal(t.e) + tzOffset(tzOf(ev), t.e), location: where(ev), body: calText(ev, t)});
  if (t.allDay) q.set('allday', 'true');
  return 'https://outlook.live.com/calendar/0/deeplink/compose?' + q.toString();
}
function calMenu(ev, d) {
  const day = ymd(d), id = esc(ev.id);
  const row = (label, weekly) => `<span class="calrow">${label ? `<span class="small">${label}</span>` : ''}
      <a href="${esc(googleUrl(ev, day, weekly))}" rel="noopener noreferrer" target="_blank">Google</a>
      ${weekly ? '' : `<a href="${esc(outlookUrl(ev, day))}" rel="noopener noreferrer" target="_blank">Outlook</a>`}
      <button type="button" data-ics="${id}" data-day="${day}" data-weekly="${weekly ? 1 : ''}">${esc(tr('icsLabel'))}</button></span>`;
  return `<details class="cal"><summary>${esc(tr('addCal'))}</summary>${ev.rule ? row(tr('thisDate'), false) + row(tr('everyWeek'), true) : row('', false)}</details>`;
}

/* Calendar file for one date of one event. */
function icsFor(ev, day, weekly) {
  const d = day.replace(/-/g, '');
  const t = s => s ? s.replace(':', '') + '00' : '';
  const lines = ['BEGIN:VCALENDAR','VERSION:2.0',`PRODID:-//${SITE.name || 'Dance x Run'}//v0.7//EN`,'BEGIN:VEVENT',
    `UID:${ev.id}-${d}@dance-x-run`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g,'').slice(0,15)}Z`];
  if (ev.start) {
    lines.push(`DTSTART;TZID=${tzOf(ev)}:${d}T${t(ev.start)}`);
    if (ev.end && ev.end !== ev.start) {
      /* Ends after midnight: the end falls on the next day. */
      const endDay = ev.end > ev.start ? d : new Date(Date.parse(day + 'T12:00:00Z') + DAYMS).toISOString().slice(0, 10).replace(/-/g, '');
      lines.push(`DTEND;TZID=${tzOf(ev)}:${endDay}T${t(ev.end)}`);
    }
  } else {
    lines.push(`DTSTART;VALUE=DATE:${d}`);
  }
  const clean = s => String(s || '').replace(/[\\,;]/g, m => '\\' + m).replace(/\n/g, '\\n');
  lines.push(`SUMMARY:${clean(ev.title)}`);
  lines.push(`LOCATION:${clean([ev.venue, ev.address, ev.postcode, ev.city].filter(Boolean).join(', '))}`);
  lines.push(`DESCRIPTION:${clean(calLines(ev, times(ev, day)).join('\n'))}`);
  if (weekly) {
    /* Stop the repeat on the listing's end date, and skip dates the organiser has cancelled. */
    const until = ev.rule && ev.rule.until ? ';UNTIL=' + ev.rule.until.replace(/-/g, '') + 'T235959Z' : '';
    lines.push('RRULE:FREQ=WEEKLY' + until);
    const tz = tzOf(ev);
    (ev.changes || []).filter(c => c.cancelled && c.date >= day).forEach(c => {
      lines.push(ev.start ? `EXDATE;TZID=${tz}:${c.date.replace(/-/g, '')}T${t(ev.start)}` : `EXDATE;VALUE=DATE:${c.date.replace(/-/g, '')}`);
    });
  }
  lines.push(`URL:${listingUrl(ev)}`);
  if (PICS[ev.id]) {
    /* Calendar apps differ: some show these, many only show the picture's link in the notes. */
    const u = picUrl(ev.id), h = esc(calLines(ev, times(ev, day)).join('\n')).replace(/\n/g, '<br>');
    lines.push(`ATTACH;FMTTYPE=image/jpeg:${u}`, `IMAGE;VALUE=URI;DISPLAY=BADGE;FMTTYPE=image/jpeg:${u}`,
      `X-ALT-DESC;FMTTYPE=text/html:<html><body><img src="${u}" width="320"><br>${h}</body></html>`);
  }
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.join('\r\n');
}

function download(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], {type: 'text/calendar'}));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* Map: postcode lookups are cached in this browser. Events without a postcode stay in the list only. */
async function geocode(pcs) {
  const cache = store.get('dxr-geo', {});
  const need = pcs.filter(p => !(p in cache));
  if (need.length) {
    try {
      const r = await fetch('https://api.postcodes.io/postcodes', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({postcodes: need})});
      const j = await r.json();
      for (const x of (j.result || [])) cache[x.query] = x.result ? [x.result.latitude, x.result.longitude] : null;
      store.set('dxr-geo', cache);
    } catch (e) { geoFailed = true; /* offline or blocked: list still works */ }
  }
  return cache;
}

async function renderMap(rows) {
  if (!window.L) { $('mapNote').textContent = tr('mapFail'); return; }
  if (!map) {
    map = L.map('map', {scrollWheelZoom: false}).setView([51.509, -0.118], 11);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom: 18, attribution: '&copy; OpenStreetMap contributors'}).addTo(map);
    layer = L.layerGroup().addTo(map);
  }
  layer.clearLayers();
  const byEvent = new Map(); rows.filter(r => !r.cancelled).forEach(r => { const k = r.ev.id + '|' + (r.ev.postcode || '') + '|' + (r.ev.lat || '') + '|' + (r.ev.city || ''); if (!byEvent.has(k)) byEvent.set(k, r); });
  const evs = [...byEvent.values()].map(r => r.ev);
  const pick = CITY_INFO[$('city').value];
  if (pick && !near) map.setView(pick.ll, 11);   /* sessions with no map point still show the right city */
  const pcs = [...new Set(evs.filter(e => !(e.lat && e.lng)).map(e => e.postcode).filter(p => p && UKPC.test(p)))];
  const geo = await geocode(pcs);
  let shown = 0;
  const pts = [];
  for (const e of evs) {
    const ll = (e.lat && e.lng) ? [Number(e.lat), Number(e.lng)] : (e.postcode && geo[e.postcode]);
    if (!ll) continue;
    shown++; pts.push(ll);
    L.circleMarker(ll, {radius: 9, weight: 2, color: '#1d1720', fillColor: SITE.pin || '#d9482b', fillOpacity: .9})
      .bindPopup(`<strong>${esc(e.title)}</strong><br>${esc(e.venue || '')} ${esc(e.postcode)}<br>${esc(e.start || '')}${e.change ? ' · ' + esc(tr('changedShort')) : ''}${e.link ? `<br><a href="${esc(e.link)}" rel="noopener noreferrer" target="_blank">Organiser's page</a>` : ''}`)
      .addTo(layer);
  }
  if (nearLayer) nearLayer.clearLayers(); else nearLayer = L.layerGroup().addTo(map);
  if (near) {
    const lim = Number($('radius').value) * UNIT_KM;
    L.circleMarker(near.ll, {radius: 7, weight: 3, color: '#fff', fillColor: '#1f6f78', fillOpacity: 1}).bindPopup(esc(tr('youSearched', {x: near.label}))).addTo(nearLayer);
    if (lim) { const c = L.circle(near.ll, {radius: lim * 1000, weight: 1.5, color: '#1f6f78', fillOpacity: .06}).addTo(nearLayer); map.fitBounds(c.getBounds(), {padding: [20, 20]}); }
    else if (pts.length) map.fitBounds([near.ll, ...pts], {padding: [30, 30], maxZoom: 13});
  } else if (pts.length > 1) map.fitBounds(pts, {padding: [30, 30], maxZoom: 13});
  const missing = evs.length - shown;
  if (geoFailed && !shown) { $('mapNote').textContent = tr('geoFail'); return; }
  $('mapNote').textContent = (shown === 1 ? tr('mapCountOne') : tr('mapCount', {n: shown})) + (missing ? (missing === 1 ? tr('mapMissingOne') : tr('mapMissing', {n: missing})) : '');
}

/* Heading follows the place: "<verb> <city>", "<verb> near <place>", or "<verb> near you". */
function setTitle() {
  const verb = SITE.verb || '', city = $('city') ? $('city').value : '';
  let t;
  if (city) t = tr('titleCity', {v: verb, c: city});
  else if (near && near.label !== tr('yourLocation')) t = tr('titleNear', {v: verb, c: near.label});
  else t = tr('titleAny', {v: verb});
  if ($('pageTitle')) $('pageTitle').textContent = t;
  document.title = t + ' · ' + (SITE.name || 'forefoot');
}
/* Same rule as tools/build_clubs.py, so each organiser links to its club page. */
const clubSlug = n => (String(n).toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'club');
/* Holidays shown in the calendar, and a festive look from 18 December to 6 January. */
const HOLIDAYS = {'12-24': 'hXmasEve', '12-25': 'hXmas', '12-26': 'hBoxing', '12-31': 'hNye', '01-01': 'hNewYear'};
function festive() {
  const n = new Date(), md = (n.getMonth() + 1) * 100 + n.getDate();
  if (!(md >= 1218 || md <= 106)) return;
  document.body.classList.add('festive');
  const note = document.querySelector('.top .note');
  if (note && !document.querySelector('.festnote')) { const p = document.createElement('p'); p.className = 'festnote'; p.textContent = tr('festNote'); note.after(p); }
  const top = document.querySelector('.top .wrap');
  if (top && !document.querySelector('.fest-scene')) { const d = document.createElement('div'); d.className = 'fest-scene'; d.innerHTML = FEST_SVG; top.append(d); }
}
const FEST_SVG = '<svg class="fest-svg" viewBox="0 0 360 230" role="img" aria-label="Fireworks over a cheering crowd raising glasses"><rect width="360" height="230" rx="20" fill="#1d1638"/><g fill="#fff" opacity=".8"><circle cx="30" cy="24" r="1.2"/><circle cx="140" cy="18" r="1"/><circle cx="210" cy="30" r="1.3"/><circle cx="320" cy="22" r="1"/><circle cx="300" cy="90" r="1.1"/><circle cx="20" cy="100" r="1"/><circle cx="120" cy="120" r="1"/><circle cx="345" cy="130" r="1.2"/><circle cx="60" cy="60" r="0.9"/><circle cx="230" cy="120" r="0.9"/></g><g class="fw b1" stroke="#ffd54a" fill="#ffd54a" stroke-width="2.2" stroke-linecap="round"><line x1="88.0" y1="62.0" x2="110.0" y2="62.0"/><circle cx="114.0" cy="62.0" r="1.6"/><line x1="86.9" y1="66.0" x2="106.0" y2="77.0"/><circle cx="109.4" cy="79.0" r="1.6"/><line x1="84.0" y1="68.9" x2="95.0" y2="88.0"/><circle cx="97.0" cy="91.4" r="1.6"/><line x1="80.0" y1="70.0" x2="80.0" y2="92.0"/><circle cx="80.0" cy="96.0" r="1.6"/><line x1="76.0" y1="68.9" x2="65.0" y2="88.0"/><circle cx="63.0" cy="91.4" r="1.6"/><line x1="73.1" y1="66.0" x2="54.0" y2="77.0"/><circle cx="50.6" cy="79.0" r="1.6"/><line x1="72.0" y1="62.0" x2="50.0" y2="62.0"/><circle cx="46.0" cy="62.0" r="1.6"/><line x1="73.1" y1="58.0" x2="54.0" y2="47.0"/><circle cx="50.6" cy="45.0" r="1.6"/><line x1="76.0" y1="55.1" x2="65.0" y2="36.0"/><circle cx="63.0" cy="32.6" r="1.6"/><line x1="80.0" y1="54.0" x2="80.0" y2="32.0"/><circle cx="80.0" cy="28.0" r="1.6"/><line x1="84.0" y1="55.1" x2="95.0" y2="36.0"/><circle cx="97.0" cy="32.6" r="1.6"/><line x1="86.9" y1="58.0" x2="106.0" y2="47.0"/><circle cx="109.4" cy="45.0" r="1.6"/></g><g class="fw b2" stroke="#ff8aa8" fill="#ff8aa8" stroke-width="2.2" stroke-linecap="round"><line x1="275.0" y1="54.0" x2="296.0" y2="54.0"/><circle cx="300.0" cy="54.0" r="1.6"/><line x1="274.1" y1="57.5" x2="292.2" y2="68.0"/><circle cx="295.7" cy="70.0" r="1.6"/><line x1="271.5" y1="60.1" x2="282.0" y2="78.2"/><circle cx="284.0" cy="81.7" r="1.6"/><line x1="268.0" y1="61.0" x2="268.0" y2="82.0"/><circle cx="268.0" cy="86.0" r="1.6"/><line x1="264.5" y1="60.1" x2="254.0" y2="78.2"/><circle cx="252.0" cy="81.7" r="1.6"/><line x1="261.9" y1="57.5" x2="243.8" y2="68.0"/><circle cx="240.3" cy="70.0" r="1.6"/><line x1="261.0" y1="54.0" x2="240.0" y2="54.0"/><circle cx="236.0" cy="54.0" r="1.6"/><line x1="261.9" y1="50.5" x2="243.8" y2="40.0"/><circle cx="240.3" cy="38.0" r="1.6"/><line x1="264.5" y1="47.9" x2="254.0" y2="29.8"/><circle cx="252.0" cy="26.3" r="1.6"/><line x1="268.0" y1="47.0" x2="268.0" y2="26.0"/><circle cx="268.0" cy="22.0" r="1.6"/><line x1="271.5" y1="47.9" x2="282.0" y2="29.8"/><circle cx="284.0" cy="26.3" r="1.6"/><line x1="274.1" y1="50.5" x2="292.2" y2="40.0"/><circle cx="295.7" cy="38.0" r="1.6"/></g><g class="fw b3" stroke="#7ee08a" fill="#7ee08a" stroke-width="2.2" stroke-linecap="round"><line x1="183.0" y1="40.0" x2="196.0" y2="40.0"/><circle cx="200.0" cy="40.0" r="1.6"/><line x1="182.0" y1="42.9" x2="192.6" y2="50.6"/><circle cx="195.8" cy="52.9" r="1.6"/><line x1="179.5" y1="44.8" x2="183.6" y2="57.1"/><circle cx="184.8" cy="60.9" r="1.6"/><line x1="176.5" y1="44.8" x2="172.4" y2="57.1"/><circle cx="171.2" cy="60.9" r="1.6"/><line x1="174.0" y1="42.9" x2="163.4" y2="50.6"/><circle cx="160.2" cy="52.9" r="1.6"/><line x1="173.0" y1="40.0" x2="160.0" y2="40.0"/><circle cx="156.0" cy="40.0" r="1.6"/><line x1="174.0" y1="37.1" x2="163.4" y2="29.4"/><circle cx="160.2" cy="27.1" r="1.6"/><line x1="176.5" y1="35.2" x2="172.4" y2="22.9"/><circle cx="171.2" cy="19.1" r="1.6"/><line x1="179.5" y1="35.2" x2="183.6" y2="22.9"/><circle cx="184.8" cy="19.1" r="1.6"/><line x1="182.0" y1="37.1" x2="192.6" y2="29.4"/><circle cx="195.8" cy="27.1" r="1.6"/></g><g class="fw b4" stroke="#8ac7ff" fill="#8ac7ff" stroke-width="2.2" stroke-linecap="round"><line x1="334.0" y1="120.0" x2="344.0" y2="120.0"/><circle cx="348.0" cy="120.0" r="1.6"/><line x1="332.8" y1="122.8" x2="339.9" y2="129.9"/><circle cx="342.7" cy="132.7" r="1.6"/><line x1="330.0" y1="124.0" x2="330.0" y2="134.0"/><circle cx="330.0" cy="138.0" r="1.6"/><line x1="327.2" y1="122.8" x2="320.1" y2="129.9"/><circle cx="317.3" cy="132.7" r="1.6"/><line x1="326.0" y1="120.0" x2="316.0" y2="120.0"/><circle cx="312.0" cy="120.0" r="1.6"/><line x1="327.2" y1="117.2" x2="320.1" y2="110.1"/><circle cx="317.3" cy="107.3" r="1.6"/><line x1="330.0" y1="116.0" x2="330.0" y2="106.0"/><circle cx="330.0" cy="102.0" r="1.6"/><line x1="332.8" y1="117.2" x2="339.9" y2="110.1"/><circle cx="342.7" cy="107.3" r="1.6"/></g><rect class="cf" x="70" y="110" width="4" height="7" rx="1" fill="#ff8aa8" transform="rotate(20 70 110)"/><rect class="cf" x="110" y="90" width="4" height="7" rx="1" fill="#7ee08a" transform="rotate(-30 110 90)"/><rect class="cf" x="255" y="105" width="4" height="7" rx="1" fill="#ffd54a" transform="rotate(40 255 105)"/><rect class="cf" x="300" y="80" width="4" height="7" rx="1" fill="#8ac7ff" transform="rotate(-15 300 80)"/><rect class="cf" x="150" y="70" width="4" height="7" rx="1" fill="#ffd54a" transform="rotate(60 150 70)"/><rect class="cf" x="215" y="75" width="4" height="7" rx="1" fill="#ff8aa8" transform="rotate(-50 215 75)"/><g class="crowd" fill="#3b2f6e" stroke="#3b2f6e"><circle cx="8" cy="178" r="9"/><rect x="-6" y="186" width="28" height="40" rx="12"/><circle cx="34" cy="182" r="9"/><rect x="20" y="190" width="28" height="40" rx="12"/><path d="M24 194 L16 166" stroke-width="6" stroke-linecap="round" fill="none"/><circle cx="60" cy="184" r="9"/><rect x="46" y="192" width="28" height="40" rx="12"/><path d="M70 196 L79 170" stroke-width="6" stroke-linecap="round" fill="none"/><circle cx="86" cy="186" r="9"/><rect x="72" y="194" width="28" height="40" rx="12"/><circle cx="112" cy="186" r="9"/><rect x="98" y="194" width="28" height="40" rx="12"/><path d="M102 198 L94 170" stroke-width="6" stroke-linecap="round" fill="none"/><circle cx="138" cy="180" r="9"/><rect x="124" y="188" width="28" height="40" rx="12"/><circle cx="164" cy="186" r="9"/><rect x="150" y="194" width="28" height="40" rx="12"/><path d="M174 198 L183 172" stroke-width="6" stroke-linecap="round" fill="none"/><circle cx="190" cy="178" r="9"/><rect x="176" y="186" width="28" height="40" rx="12"/><path d="M180 190 L172 162" stroke-width="6" stroke-linecap="round" fill="none"/><circle cx="216" cy="180" r="9"/><rect x="202" y="188" width="28" height="40" rx="12"/><circle cx="242" cy="186" r="9"/><rect x="228" y="194" width="28" height="40" rx="12"/><circle cx="268" cy="180" r="9"/><rect x="254" y="188" width="28" height="40" rx="12"/><path d="M258 192 L250 164" stroke-width="6" stroke-linecap="round" fill="none"/><path d="M278 192 L287 166" stroke-width="6" stroke-linecap="round" fill="none"/><circle cx="294" cy="182" r="9"/><rect x="280" y="190" width="28" height="40" rx="12"/><circle cx="320" cy="186" r="9"/><rect x="306" y="194" width="28" height="40" rx="12"/><circle cx="346" cy="186" r="9"/><rect x="332" y="194" width="28" height="40" rx="12"/><path d="M336 198 L328 170" stroke-width="6" stroke-linecap="round" fill="none"/></g><g transform="translate(172 138) rotate(-14)"><path d="M-9 -26 L9 -26 L6 -4 Q0 2 -6 -4 Z" fill="#ffe9a8" stroke="#f6c64f" stroke-width="1.5"/><path d="M-7 -20 L7 -20 L5 -6 Q0 -2 -5 -6 Z" fill="#f6c64f"/><line x1="0" y1="0" x2="0" y2="16" stroke="#ffe9a8" stroke-width="2.5"/><line x1="-7" y1="17" x2="7" y2="17" stroke="#ffe9a8" stroke-width="2.5" stroke-linecap="round"/></g><g transform="translate(188 138) rotate(14)"><path d="M-9 -26 L9 -26 L6 -4 Q0 2 -6 -4 Z" fill="#ffe9a8" stroke="#f6c64f" stroke-width="1.5"/><path d="M-7 -20 L7 -20 L5 -6 Q0 -2 -5 -6 Z" fill="#f6c64f"/><line x1="0" y1="0" x2="0" y2="16" stroke="#ffe9a8" stroke-width="2.5"/><line x1="-7" y1="17" x2="7" y2="17" stroke="#ffe9a8" stroke-width="2.5" stroke-linecap="round"/></g><g class="clink" stroke="#fff6cf" stroke-width="2" stroke-linecap="round"><line x1="180" y1="98" x2="180" y2="88"/><line x1="170" y1="102" x2="163" y2="95"/><line x1="190" y1="102" x2="197" y2="95"/></g></svg>';
/* Calendar view: month, week or day. It follows the same filters as the list; the "When" menu is for the list only. */
let VIEW = 'list', READY = false, DEEP = false;   /* DEEP: opened at one listing (#ev-...); that temporary view and its filters are not saved as the visitor's choice */
const CAL = {mode: 'month', anchor: today()};
const mondayOf = d => { const m = new Date(d.getFullYear(), d.getMonth(), d.getDate()); m.setDate(m.getDate() - ((m.getDay() + 6) % 7)); return m; };
function calRange() {
  const a = CAL.anchor;
  if (CAL.mode === 'day') return {from: new Date(a), to: new Date(a)};
  if (CAL.mode === 'week') { const f = mondayOf(a); return {from: f, to: new Date(f.getFullYear(), f.getMonth(), f.getDate() + 6)}; }
  const first = new Date(a.getFullYear(), a.getMonth(), 1), last = new Date(a.getFullYear(), a.getMonth() + 1, 0);
  const f = mondayOf(first), t = new Date(last); t.setDate(t.getDate() + (6 - ((t.getDay() + 6) % 7)));
  return {from: f, to: t};
}
function calLabel() {
  const a = CAL.anchor;
  if (CAL.mode === 'day') return fmtDay(a);
  if (CAL.mode === 'week') { const {from, to} = calRange(); return `${from.toLocaleDateString(LOCALE, {day: 'numeric', month: 'short'})} to ${to.toLocaleDateString(LOCALE, {day: 'numeric', month: 'short', year: 'numeric'})}`; }
  return a.toLocaleDateString(LOCALE, {month: 'long', year: 'numeric'});
}
function calMove(step) {
  const a = CAL.anchor; CAL.moved = true; CAL.auto = false;
  CAL.anchor = step === 0 ? today() : CAL.mode === 'day' ? new Date(a.getFullYear(), a.getMonth(), a.getDate() + step)
    : CAL.mode === 'week' ? new Date(a.getFullYear(), a.getMonth(), a.getDate() + 7 * step) : new Date(a.getFullYear(), a.getMonth() + step, 1);
  render();
}
function calChip(r) {
  const e = r.ev;
  return `<button type="button" class="calchip${r.cancelled ? ' off' : ''}" data-calday="${ymd(r.d)}" data-calev="${esc(e.id)}" title="${esc(e.title)}${e.venue ? ', ' + esc(e.venue) : ''}"><b>${esc(e.start || '')}</b> ${esc(e.title)}</button>`;
}
function renderCal(rows) {
  const byDay = {}; rows.forEach(r => (byDay[ymd(r.d)] = byDay[ymd(r.d)] || []).push(r));
  const modeBtn = (m, label) => `<button type="button" data-calmode="${m}" aria-pressed="${CAL.mode === m}">${esc(label)}</button>`;
  let html = `<div class="calbar"><div class="calmodes" role="group" aria-label="${esc(tr('calView'))}">${modeBtn('day', tr('calDay'))}${modeBtn('week', tr('calWeek'))}${modeBtn('month', tr('calMonth'))}</div>
    <div class="calnav"><button type="button" data-calstep="-1" aria-label="${esc(tr('calPrev'))}">&#8249;</button><button type="button" data-calstep="0">${esc(tr('calToday'))}</button><button type="button" data-calstep="1" aria-label="${esc(tr('calNext'))}">&#8250;</button></div>
    <h2 class="callabel">${esc(calLabel())}</h2></div>`;
  const t0 = ymd(today());
  if (CAL.mode === 'day') {
    const list = byDay[ymd(CAL.anchor)] || [];
    html += list.length ? list.map(card).join('') : `<p class="count">${esc(tr('calNone'))}</p>`;
  } else {
    const {from, to} = calRange(), days = [];
    for (let d = new Date(from); d <= to; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) days.push(d);
    const heads = days.slice(0, 7).map(d => `<div class="calhead">${esc(d.toLocaleDateString(LOCALE, {weekday: 'short'}))}</div>`).join('');
    const cap = CAL.mode === 'month' ? 3 : 12;
    html += `<div class="calgrid ${CAL.mode}">${heads}` + days.map(d => {
      const k = ymd(d), list = byDay[k] || [], out = CAL.mode === 'month' && d.getMonth() !== CAL.anchor.getMonth();
      const more = list.length > cap ? `<button type="button" class="calmore" data-calday="${k}">${esc(tr('calMore', {n: list.length - cap}))}</button>` : '';
      const small = CAL.mode === 'month' && matchMedia('(max-width:620px)').matches;
      const inner = small ? (list.length ? `<button type="button" class="calcount" data-calday="${k}" aria-label="${esc(tr('calCount', {n: list.length}))}">${list.length}</button>` : '') : list.slice(0, cap).map(calChip).join('') + more;
      const hol = HOLIDAYS[k.slice(5)];
      return `<div class="calcell${out ? ' out' : ''}${k === t0 ? ' now' : ''}${hol ? ' hol' : ''}"${hol ? ` title="${esc(tr(hol))}"` : ''}><button type="button" class="calnum" data-calday="${k}" aria-label="${esc(fmtDay(d))}">${CAL.mode === 'week' ? esc(d.toLocaleDateString(LOCALE, {weekday: 'short', day: 'numeric'})) : d.getDate()}</button>${hol && !(CAL.mode === 'month' && matchMedia('(max-width:620px)').matches) ? `<span class="holname">${esc(tr(hol))}</span>` : ''}${inner}</div>`;
    }).join('') + '</div>';
    if (!rows.length) html += `<p class="count">${esc(tr('calNone'))}</p>`;
  }
  $('cal').innerHTML = html;
}
function setView(v) {
  DEEP = false; ONLY = '';
  const mapOnly = v === 'map';
  if (!mapOnly) VIEW = v === 'cal' ? 'cal' : 'list';
  const mapShown = mapOnly && matchMedia('(max-width:860px)').matches;
  $('viewList').setAttribute('aria-pressed', !mapShown && VIEW === 'list'); $('viewCal').setAttribute('aria-pressed', !mapShown && VIEW === 'cal');
  if ($('viewMap')) $('viewMap').setAttribute('aria-pressed', mapShown);
  if (matchMedia('(max-width:860px)').matches) setTab(mapOnly ? 'map' : 'list'); else render();
}
document.addEventListener('change', e => { if (e.target.closest && e.target.closest('#when,#city,#savedOnly,#q')) { DEEP = false; if (CAL.auto) { CAL.anchor = today(); CAL.auto = false; } } }, true);
document.addEventListener('click', e => { if (e.target.closest && e.target.closest('[data-style]')) DEEP = false; }, true);
document.addEventListener('click', e => {
  const t = e.target.closest('[data-calmode],[data-calstep],[data-calday]');
  if (!t || !$('cal') || !$('cal').contains(t)) return;
  if (t.dataset.calmode) { CAL.mode = t.dataset.calmode; render(); return; }
  if (t.dataset.calstep != null) { calMove(Number(t.dataset.calstep)); return; }
  if (t.dataset.calday) {
    CAL.mode = 'day'; CAL.anchor = parseDay(t.dataset.calday); const id = t.dataset.calev;
    render().then(() => { const c = id && document.getElementById('ev-' + id); if (c) { c.classList.add('hl'); c.scrollIntoView({block: 'start'}); } else $('cal').scrollIntoView({block: 'start'}); });
  }
});

/* Pick of the week: the team's choice, or the most liked listing or post this week. Hidden until the database answers. */
let PICK = null;
async function loadPick() {
  if (!SB) return;
  try { const r = await withTimeout(SB.rpc('current_pick', {p_site: SITE.site}), 8000); PICK = r.error ? null : r.data; } catch (e) { PICK = null; }
}
function renderPick() {
  const box = $('pick'); if (!box) return;
  if (!PICK || !PICK.target_id) { box.hidden = true; box.innerHTML = ''; return; }
  let evId = PICK.kind === 'event' ? PICK.target_id : PICK.event_id;
  if (!evId && PICK.kind === 'post') { for (const [k, list] of Object.entries(POSTS)) if (list.some(x => String(x.id) === String(PICK.target_id))) evId = k; }
  const ev = EVENTS.find(x => x.id === evId);
  if (!ev) { box.hidden = true; return; }
  const what = PICK.kind === 'post' ? tr('pickPostOn', {x: ev.title}) : ev.title;
  const why = PICK.source === 'team' ? tr('pickTeam') : tr('pickVotes', {n: PICK.likes || 0});
  box.innerHTML = `<p class="pickh">${esc(tr('pickH'))}</p><p class="pickt"><a href="#ev-${esc(ev.id)}">${esc(what)}</a></p><p class="small">${esc(why)}${PICK.note ? ' · ' + esc(PICK.note) : ''}</p>`;
  box.hidden = false;
}

/* Featured wall (v0.25): the most liked and featured member posts from the last 60 days, across the calendar.
   Same tap-to-load rule as everywhere else: nothing from Instagram, TikTok or YouTube loads until the visitor taps. */
function wallScore(x) { const t = TOTALS.post[String(x.id)] || {}; return (x.featured ? 1000 : 0) + (t.likes || 0) - (t.nos || 0); }
function renderWall() {
  const box = $('wall'); if (!box) return;
  const since = Date.now() - 60 * 864e5, all = [];
  for (const [evId, list] of Object.entries(POSTS)) {
    const ev = EVENTS.find(x => x.id === evId); if (!ev) continue;
    list.forEach(x => { const i = mediaInfo(x.url); if (i && i.kind !== 'link' && Date.parse(x.created_at) >= since) all.push({x, ev, i}); });
  }
  all.sort((a, b) => wallScore(b.x) - wallScore(a.x) || Date.parse(b.x.created_at) - Date.parse(a.x.created_at));
  if (!all.length) { box.hidden = true; box.innerHTML = ''; return; }
  box.innerHTML = `<h2 class="wallh">${esc(tr('wallH'))}</h2><p class="small">${esc(tr('wallHint'))}</p><div class="wallgrid">${all.slice(0, 6).map(({x, ev, i}) => `
    <div class="embed mpost wallpost${x.featured ? ' featured' : ''}">${x.featured ? `<span class="tag">${esc(tr('pFeatured'))}</span>` : ''}
      <a class="small" href="#ev-${esc(ev.id)}"><b>${esc(ev.title)}</b>${ev.organiser ? ' · ' + esc(ev.organiser) : ''}</a>
      <div class="embtap"><button type="button" data-embed="${esc(i.src)}" data-kind="${esc(i.kind)}">${esc(tr('showPost', {x: i.kind}))}</button>
      <span class="small">${esc(tr('embedNote', {x: i.kind}))}</span></div>
      ${x.caption ? `<span class="small">${esc(x.caption)}</span>` : ''}${voteRow('post', x.id)}
      <button type="button" class="linkbtn small" data-reportpost="${esc(ev.id + '|' + x.id)}">${esc(tr('pReport'))}</button></div>`).join('')}</div>`;
  box.hidden = false;
}

/* Event pictures (organiser uploads) and the address to share for one event. */
let PICS = {}, STATIC_IDS = new Set(), ONLY = '';
const picUrl = id => PICS[id] ? `${SITE.supabaseUrl}/storage/v1/object/public/event-pictures/${SITE.site}/${id}?v=${Date.parse(PICS[id]) || 0}` : '';
/* One tap copies (2 Jan 2027). Tries the clipboard, then the older copy command for in-app browsers;
   if both are blocked, shows the link already selected, so nobody has to drag over text. */
async function copyLink(url, b) {
  const label = b.dataset.label || (b.dataset.label = b.textContent);
  let ok = false;
  try { await navigator.clipboard.writeText(url); ok = true; } catch (err) {
    const t = document.createElement('textarea'); t.value = url; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.append(t); t.focus(); t.select(); t.setSelectionRange(0, url.length);
    try { ok = document.execCommand('copy'); } catch (x) { /* shown below instead */ }
    t.remove();
  }
  b.parentElement.querySelectorAll('.copyfall').forEach(n => n.remove());
  if (ok) { b.textContent = tr('linkCopied'); setTimeout(() => { b.textContent = label; }, 2500); return; }
  const f = document.createElement('input'); f.type = 'text'; f.readOnly = true; f.value = url; f.className = 'copyfall'; f.setAttribute('aria-label', tr('copyHold'));
  f.style.width = '100%'; f.addEventListener('focus', () => f.select());
  b.textContent = tr('copyHold'); b.after(f); f.focus(); f.select();
}
/* Share also copies first, so the link is on the clipboard even if the share sheet fails or is closed. */
async function shareAndCopy(title, url, b) {
  const copied = copyLink(url, b);
  try { await navigator.share({title, url}); } catch (err) { /* already copied, or shown selected */ }
  await copied;
}
const shareUrl = id => STATIC_IDS.has(id) ? siteUrl() + 'e/' + id + '/' : siteUrl() + '#ev-' + id;
async function loadPics() {
  if (!SB) return;
  try { const r = await withTimeout(SB.from('event_promo').select('event_id,image_at').eq('site', SITE.site), 8000); if (!r.error) PICS = Object.fromEntries(r.data.filter(x => x.image_at).map(x => [x.event_id, x.image_at])); } catch (e) { /* pictures are extras */ }
}
let renderSeq = 0, ALL_CITIES = false, CHOSEN = '';
/* The address always carries the view on screen, so a copied or forwarded link opens the same city or area. */
let LINKED = false, SAVED_PICKED = [], SAVED_ALL = false, CITY_PAGES = new Set();
const citySlug = c => fold(c).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
function viewParams(base) {
  const p = new URLSearchParams(base), city = $('city').value;
  ['city', 'near', 'within', 'style'].forEach(k => p.delete(k));
  if (city) p.set('city', city); else if (ALL_CITIES) p.set('city', 'all');
  if (near && near.share) { p.set('near', near.share); if ($('radius')) p.set('within', $('radius').value); }
  if (picked.size) p.set('style', [...picked].join(','));
  return p;
}
function shareViewUrl() {
  const p = viewParams(''), city = $('city').value, home = SITE.siteUrl || location.origin + location.pathname;
  if (CITY_PAGES.has(city) && !p.has('near') && !p.has('style')) return `${home}in/${citySlug(city)}/`;
  const q = p.toString(); return q ? `${home}?${q}` : home;
}
function syncView() {
  const q = viewParams(location.search).toString(), want = location.pathname + (q ? '?' + q : '') + location.hash;
  if (want !== location.pathname + location.search + location.hash) history.replaceState(null, '', want);
  const b = document.getElementById('shareView');
  if (b) b.textContent = tr('shareView', {x: $('city').value || tr('thisPage')});
}
function addShareView() {
  const row = document.querySelector('.nearRow'); if (!row) return;
  const b = document.createElement('button'); b.type = 'button'; b.id = 'shareView';
  b.addEventListener('click', async () => {
    const url = shareViewUrl();
    b.dataset.label = b.textContent;
    if (!navigator.share) { await copyLink(url, b); return; }
    await shareAndCopy(document.title, url, b);
  });
  row.append(b);
}

async function render() {
  const seq = ++renderSeq;
  const cal = VIEW === 'cal';
  let rows = filtered(cal ? calRange() : null), hidden = 0;
  if (near) { const n = await applyNear(rows); if (seq !== renderSeq) return; rows = n.rows; hidden = n.hidden; }
  /* Late in a month there may be nothing left to show: open on next month until the visitor moves the calendar themselves. */
  if (cal && !near && CAL.mode === 'month' && !CAL.moved && !CAL.auto && ymd(CAL.anchor).slice(0, 7) === ymd(today()).slice(0, 7) && !rows.some(r => r.d >= today())) {
    for (let i = 1; i <= 12; i++) {   /* first later month with something on */
      CAL.anchor = new Date(today().getFullYear(), today().getMonth() + i, 1); CAL.auto = true; rows = filtered(calRange());
      if (rows.some(r => r.d.getMonth() === CAL.anchor.getMonth())) break;
    }
  }
  const only = DEEP && ONLY;
  let later = [];
  const days = Number($('when').value);
  if (!cal && !only && days > 0 && days < 365) {
    const t0 = today(), from = new Date(t0.getFullYear(), t0.getMonth(), t0.getDate() + days + 1);
    const year = {from, to: new Date(t0.getFullYear() + 1, t0.getMonth(), t0.getDate())};
    let next = filtered(year), away = false;
    if (!near && !rows.length && !next.length && $('city').value) { next = filtered({from: t0, to: year.to}, true); away = next.length > 0; }
    if (near) { const n = await applyNear(next); if (seq !== renderSeq) return; next = n.rows; }
    const shown = new Set(rows.map(r => r.ev.id));
    later = next.filter(r => !shown.has(r.ev.id) && !r.cancelled && (!rows.length || !r.ev.rule)).sort((a, b) => a.d - b.d);
    later = later.filter((r, i) => later.findIndex(x => x.ev.id === r.ev.id) === i).slice(0, 8);
    later.away = away;
  }
  if (only) rows = rows.filter(r => r.ev.id === ONLY).slice(0, 6);
  setTitle();
  $('cal').hidden = !cal; $('list').hidden = cal; $('count').hidden = cal; $('when').disabled = cal;
  if (cal) renderCal(rows); else renderList(rows, later);
  if (only && !cal && rows.length) $('list').insertAdjacentHTML('afterbegin', `<p><button type="button" class="linkbtn" data-showall="1">${esc(tr('showAll'))}</button></p>`);
  renderPick(); renderWall();
  $('nearNote').textContent = near ? tr('nearNote', {x: near.label}) + (hidden ? ' ' + (hidden === 1 ? tr('nearHiddenOne') : tr('nearHidden', {n: hidden})) : '') : '';
  if (!$('mapPane').classList.contains('hide') || matchMedia('(min-width:861px)').matches) renderMap(rows).then(() => map && map.invalidateSize());
  if (READY && !DEEP) store.set(SITE.key + '-ui', {when: $('when').value, pickCity: CHOSEN, allCities: SAVED_ALL, picked: LINKED ? SAVED_PICKED : [...picked], view: VIEW, vv: 2, calMode: CAL.mode});   /* never save before start() has read the saved choices */
  if (READY && !DEEP && !DEMO) syncView();
}

/* Paste reader: simple rules, a draft only. */
const MONTHS = 'jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec';
function readMessage(t) {
  const out = {};
  const grab = (re, f = m => m[0]) => [...new Set([...t.matchAll(re)].map(f))];
  out.Dates = grab(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTHS})[a-z]*\\b(?:\\s+\\d{4})?`, 'gi'));
  out.Weekly = grab(/\b(?:every\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?\b/gi);
  out.Times = grab(/\b\d{1,2}(?::\d{2})?\s?(?:am|pm)\b|\b\d{1,2}:\d{2}\b/gi);
  out.Postcodes = grab(/\b[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}\b/gi, m => m[0].toUpperCase());
  out.Prices = grab(/£\s?\d+(?:\.\d{2})?/g);
  out.Codes = grab(/\b(?:code|promo(?:code)?)\s*[:\-]?\s*([A-Z0-9]{4,})\b/gi, m => m[1].toUpperCase());
  out.Links = grab(/\b(?:https?:\/\/|www\.)[^\s<>"']+/gi);
  const low = t.toLowerCase();
  out[SITE.styleWord || 'Styles'] = Object.entries(SITE.keywords || {}).filter(([k]) => low.includes(k)).map(([, v]) => v);
  if (SITE.distances) out.Distances = grab(/\b\d+(?:\.\d+)?\s?(?:k|km|miles?|mi)\b|\bhalf marathon\b|\bmarathon\b/gi);
  return out;
}
function renderPaste() {
  const t = $('pasteIn').value.trim();
  if (!t) { $('pasteOut').innerHTML = ''; $('copyDraft').hidden = true; return; }
  const r = readMessage(t);
  const rows = Object.entries(r).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v.length ? v.map(esc).join(', ') : `<span class="small">${esc(tr('noneFound'))}</span>`}</dd>`).join('');
  $('pasteOut').innerHTML = `<dl>${rows}</dl><p class="small">${esc(tr('draft'))}</p>`;
  $('copyDraft').hidden = false;
  $('copyDraft').onclick = async () => {
    const text = Object.entries(r).map(([k, v]) => `${k}: ${v.join(', ') || '-'}`).join('\n');
    try { await navigator.clipboard.writeText(text); $('copyDraft').textContent = tr('copied'); } catch (e) { $('copyDraft').textContent = tr('copyFail'); }
    setTimeout(() => { $('copyDraft').textContent = tr('copy'); }, 2000);
  };
}

function setTab(which) {
  const list = which === 'list';
  $('listPane').classList.toggle('hide', !list);
  $('mapPane').classList.toggle('hide', list);
  $('tabList').classList.toggle('on', list); $('tabList').setAttribute('aria-pressed', list);
  $('tabMap').classList.toggle('on', !list); $('tabMap').setAttribute('aria-pressed', !list);
  render();
}


/* Opening the site at #ev-<id> (from a calendar entry) shows that listing. */
function focusHash() {
  const m = /^#ev-([\w-]+)$/.exec(location.hash);
  if (!m) return;
  const ev = EVENTS.find(x => x.id === m[1]);
  if (!ev) { $('count').textContent = tr('gone'); return; }
  picked.clear(); document.querySelectorAll('[data-style]').forEach(b => b.setAttribute('aria-pressed', 'false'));
  $('city').value = ''; $('savedOnly').checked = false; $('when').value = '365';
  DEEP = true; ONLY = ev.id;
  $('listPane').classList.remove('hide'); if (VIEW !== 'list') { VIEW = 'list'; $('viewList').setAttribute('aria-pressed', 'true'); $('viewCal').setAttribute('aria-pressed', 'false'); }
  render();
  const el = document.getElementById('ev-' + m[1]);
  if (el) { el.classList.add('hl'); el.scrollIntoView({block: 'start'}); el.setAttribute('tabindex', '-1'); el.focus({preventScroll: true}); }
  else $('count').textContent = tr('noDates');
}

async function start() {
  try {
    DEMO = location.hash === '#demo';
    const r = await fetch(DEMO ? 'demo-events.json' : 'events.json', {cache: 'no-cache'});
    EVENTS = await r.json();
    STATIC_IDS = new Set(EVENTS.map(e => e.id));
  } catch (e) {
    $('count').textContent = tr('loadFail');
    return;
  }
  if (DEMO) { const b = document.createElement('p'); b.className = 'demo'; b.textContent = tr('demoBanner'); $('listPane').prepend(b); }
  addEventListener('hashchange', () => { if ((location.hash === '#demo') !== DEMO) location.reload(); else focusHash(); });
  const ui = store.get(SITE.key + '-ui', {});
  const used = Object.keys(STYLES).filter(k => EVENTS.some(e => inFamily(e.styles, k)));
  $('styleChips').innerHTML = used.map(s => `<button type="button" data-style="${esc(s)}" aria-pressed="false">${esc(STYLES[s])}</button>`).join('');
  const cities = [...new Set(EVENTS.flatMap(e => [e.city, ...(e.changes || []).map(c => c.city)]).filter(Boolean))].sort();
  $('city').innerHTML = '<option value="">Everywhere</option>' + cities.map(c => `<option>${esc(c)}</option>`).join('');
  if (ui.when) $('when').value = ui.when;
  CHOSEN = ui.pickCity || '';   /* only a city picked in the menu is remembered, not one opened from a link */
  if (CHOSEN && cities.includes(CHOSEN)) $('city').value = CHOSEN;
  const params = new URLSearchParams(location.search), qCity = params.get('city'), qNear = params.get('near');
  if (qCity && qCity.toLowerCase() === 'all') $('city').value = '';
  else if (qCity) {
    const hit = cities.find(c => c.toLowerCase() === qCity.trim().toLowerCase());
    if (hit) $('city').value = hit;
    else if ($('near')) { $('near').value = qCity.slice(0, 60); setTimeout(goNear, 0); }
  }
  /* Open on one city, London unless the device's time zone says otherwise (nothing is sent anywhere). "Everywhere" is kept only when the visitor picked it. */
  ALL_CITIES = qCity && qCity.toLowerCase() === 'all' ? true : !!ui.allCities;
  SAVED_ALL = !!ui.allCities;
  $('city').addEventListener('change', () => { CHOSEN = $('city').value; ALL_CITIES = SAVED_ALL = !CHOSEN; }, true);
  if (!CHOSEN && !ALL_CITIES && !qCity && !qNear && !location.hash) {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const home = {'Europe/London': 'London', 'Europe/Paris': 'Paris', 'Asia/Hong_Kong': 'Hong Kong', 'Asia/Singapore': 'Singapore'}[zone] || SITE.homeCity;
    if (home && cities.includes(home)) $('city').value = home;
  }
  /* A shared link shows the sharer's styles for this visit; the visitor's own saved styles are kept until they tap one. */
  SAVED_PICKED = ui.picked || []; LINKED = !!(qCity || qNear || params.get('style'));
  (LINKED ? (params.get('style') || '').split(',') : SAVED_PICKED).filter(s => used.includes(s)).forEach(s => picked.add(s));
  CITY_PAGES = new Set(EVENTS.filter(e => STATIC_IDS.has(e.id)).map(e => e.city).filter(Boolean));
  if (qNear && $('near')) {
    $('near').value = qNear.slice(0, 60);
    const w = params.get('within'); if (w && $('radius') && [...$('radius').options].some(o => o.value === w)) $('radius').value = w;
    setTimeout(goNear, 0);
  }
  if (!DEMO) addShareView();
  document.querySelectorAll('[data-style]').forEach(b => b.setAttribute('aria-pressed', picked.has(b.dataset.style)));
  if (matchMedia('(max-width:860px)').matches) $('mapPane').classList.add('hide');
  VIEW = ((ui.view === 'list' && ui.vv === 2) || /^#ev-/.test(location.hash)) ? 'list' : 'cal';   /* month calendar is the default; only a List choice made by tapping List (vv 2, from v0.28) is kept, so visitors stuck in List by an old deep link start on the calendar again */
  festive(); READY = true;
  if (['day', 'week', 'month'].includes(ui.calMode)) CAL.mode = ui.calMode;
  $('viewList').setAttribute('aria-pressed', VIEW === 'list'); $('viewCal').setAttribute('aria-pressed', VIEW === 'cal');
  render();
  focusHash();
  /* Database extras (owners, owner edits) arrive after the first paint, so a slow or sleeping database never blanks the page. */
  if (!DEMO) mergeDb().then(async () => {
    await loadPics();
    if (!dbIds.size) { await new Promise(r => setTimeout(r, 2500)); await mergeDb(12000); }  /* the free database can take a few seconds to wake */
    if (dbIds.size) {
      await loadPics(); render(); await loadSocial(); await loadPick(); render();
      if (DEEP || /^#ev-/.test(location.hash)) focusHash();   /* cards grow as extras arrive, so land on the event again */
    }
  });
}

/* Count "add to calendar" taps: one per event per browser per day, nothing about the person. */
document.addEventListener('click', e => {
  const t = e.target.closest && e.target.closest('.calrow a, .calrow button[data-ics]');
  if (!t || !SB || DEMO) return;
  const art = t.closest('article'), btn = t.parentElement.querySelector('[data-ics]');
  const id = btn && btn.dataset.ics; if (!id || !art || !dbIds.has(id)) return;
  const kind = t.dataset.ics ? 'file' : /google\./.test(t.href) ? 'google' : 'outlook';
  const key = SITE.key + '-tap', day = ymd(today()), seen = store.get(key, {});
  if (seen[id] === day) return;
  seen[id] = day; store.set(key, seen);
  SB.rpc('cal_tap', {p_event: id, p_kind: kind}).then(() => {}, () => {});
});
document.addEventListener('click', async e => {
  const b = e.target.closest && e.target.closest('[data-copylink],[data-sheet],[data-picture],[data-showall]');
  if (!b) return;
  if (b.dataset.showall) { DEEP = false; ONLY = ''; history.replaceState(null, '', location.pathname); $('when').value = '30'; render(); return; }
  if (b.dataset.picture) { pictureDialog(b.dataset.picture); return; }
  const ev = EVENTS.find(x => x.id === (b.dataset.copylink || b.dataset.sheet)); if (!ev) return;
  const url = shareUrl(ev.id);
  if (b.dataset.copylink) { await copyLink(url, b); return; }
  await shareAndCopy(ev.title, url, b);
});
document.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.style) {
    const s = b.dataset.style;
    picked.has(s) ? picked.delete(s) : picked.add(s);
    LINKED = false;
    b.setAttribute('aria-pressed', picked.has(s));
    render();
  } else if (b.dataset.save) {
    const id = b.dataset.save;
    saved.has(id) ? saved.delete(id) : saved.add(id);
    store.set(SITE.key + '-saved', [...saved]);
    render();
  } else if (b.dataset.embed) {
    const f = document.createElement('iframe');
    f.src = b.dataset.embed; f.title = b.dataset.kind; f.loading = 'lazy';
    f.setAttribute('allow', 'encrypted-media; picture-in-picture; fullscreen');
    f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    f.className = 'emb ' + b.dataset.kind.toLowerCase();
    b.parentElement.replaceWith(f);
  } else if (b.dataset.went) {
    went[b.dataset.went] = 'went'; store.set(SITE.key + '-went', went); render();
  } else if (b.dataset.rate) {
    went[b.dataset.rate] = b.dataset.val; store.set(SITE.key + '-went', went); render();
  } else if (b.dataset.unwent) {
    delete went[b.dataset.unwent]; store.set(SITE.key + '-went', went); render();
  } else if (b.dataset.ics) {
    const ev = EVENTS.find(x => x.id === b.dataset.ics);
    if (ev) download(`${ev.id}-${b.dataset.day}${b.dataset.weekly ? '-weekly' : ''}.ics`, icsFor(ev, b.dataset.day, !!b.dataset.weekly));
  } else if (b.id === 'tabList') setTab('list');
  else if (b.id === 'tabMap') setTab('map');
});
['when', 'city', 'savedOnly'].forEach(id => $(id).addEventListener('change', render));
['radius', 'sortBy'].forEach(id => $(id) && $(id).addEventListener('change', render));
async function goNear() {
  const q = $('near').value; if (!q.trim()) { clearNear(); return; }
  $('nearNote').textContent = tr('nearLooking');
  try { const p = await resolvePlace(q); if (!p) { $('nearNote').textContent = tr('nearNotFound'); return; } near = p;
    /* Only what was typed goes into the link, and a full postcode is cut to its district (E14), so a shared link never carries a home address. */
    const full = q.replace(/\s+/g, '').toUpperCase().match(/^([A-Z]{1,2}\d[A-Z\d]?)\d[A-Z]{2}$/); near.share = full ? full[1] : q.trim(); $('nearClear').hidden = false; $('sortBy').value = 'near'; render(); }
  catch (e) { $('nearNote').textContent = tr('nearOffline'); }
}
function clearNear() { near = null; $('near').value = ''; $('nearClear').hidden = true; $('sortBy').value = 'date'; render(); }
if ($('near')) {
  $('near').addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); goNear(); } });
  $('viewList').addEventListener('click', () => setView('list'));
  $('viewCal').addEventListener('click', () => setView('cal'));
  if ($('viewMap')) $('viewMap').addEventListener('click', () => setView('map'));
  let qTimer = null;
  $('q').addEventListener('input', () => { clearTimeout(qTimer); qTimer = setTimeout(render, 200); });
  $('nearGo').addEventListener('click', goNear);
  $('nearClear').addEventListener('click', clearNear);
  $('nearMe').addEventListener('click', () => {
    if (!navigator.geolocation) { $('nearNote').textContent = tr('nearNoGps'); return; }
    $('nearNote').textContent = tr('nearLooking');
    navigator.geolocation.getCurrentPosition(pos => { near = {ll: [pos.coords.latitude, pos.coords.longitude], label: tr('yourLocation')}; $('near').value = ''; $('nearClear').hidden = false; $('sortBy').value = 'near'; render(); },
      () => { $('nearNote').textContent = tr('nearDenied'); }, {enableHighAccuracy: false, timeout: 10000, maximumAge: 300000});
  });
}
$('pasteIn').addEventListener('input', renderPaste);

/* Guides for visitors and organisers, saved preferences, and "save as app". v0.13 */
function newEventMail() {
  const code = ffCode(), about = (SITE.siteUrl || '') + 'about.html#claims';
  const lines = [tr('mNewIntro'), '',
    '1. ' + tr('mEvName'), '', '2. ' + tr('mOrgName'), '', '3. ' + tr('mEvStyles'), '', '4. ' + tr('mEvWhen'), '',
    '5. ' + tr('mEvWhere'), '', '6. ' + tr('mEvPrice'), '', '7. ' + tr('mEvLink'), '',
    '8. ' + tr('mFullName'), '', '9. ' + tr('mRole'), '', '10. ' + tr('mRelation'), '', '11. ' + tr('mProof'), '',
    '12. ' + tr('mVerify'), '   a) ' + tr('mVerifyA', {x: code}), '   b) ' + tr('mVerifyB'), '   c) ' + tr('mVerifyC'), '',
    '13. ' + tr('mPhone'), '', tr('mConfirm', {x: about}), tr('mNotice', {x: NOTICE})];
  return `mailto:${SITE.contact}?subject=${encodeURIComponent(tr('mNewSubject', {x: code}))}&body=${encodeURIComponent(lines.join('\n'))}`;
}
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
let installEvt = null;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; if ($('installBtn')) $('installBtn').hidden = false; });
function installBlock() {
  const box = el('div', 'gstep');
  box.append(el('h3', '', tr('gInstallH')));
  if (standalone) { box.append(el('p', '', tr('gInstalled'))); return box; }
  if (installEvt) {
    const b = el('button', 'gbtn', tr('gInstallBtn')); b.type = 'button';
    b.addEventListener('click', async () => { installEvt.prompt(); try { await installEvt.userChoice; } catch (e) {} installEvt = null; $('installBtn').hidden = true; });
    box.append(b);
  }
  box.append(el('p', '', isIOS ? tr('gInstallIOS') : tr('gInstallOther')));
  box.append(el('p', 'small', tr('gBookmark')));
  return box;
}
function openGuide(role) {
  const d = $('guide'), body = $('guideBody'); body.replaceChildren();
  const prefs = store.get(SITE.key + '-prefs', {}); prefs.role = role; store.set(SITE.key + '-prefs', prefs);
  if (role === 'user') {
    body.append(el('h2', '', tr('gUserH', {n: SITE.name || ''})));
    const s1 = el('div', 'gstep'); s1.append(el('h3', '', tr('gStylesH', {w: (SITE.styleWord || '').toLowerCase()})));
    const chips = el('div', 'chips');
    document.querySelectorAll('#styleChips [data-style]').forEach(src => {
      const b = el('button', '', src.textContent); b.type = 'button'; b.dataset.gstyle = src.dataset.style;
      b.setAttribute('aria-pressed', picked.has(src.dataset.style));
      b.addEventListener('click', () => { src.click(); b.setAttribute('aria-pressed', picked.has(src.dataset.style)); });
      chips.append(b);
    });
    s1.append(chips, el('p', 'small', tr('gStylesNote'))); body.append(s1);
    const s2 = el('div', 'gstep'); s2.append(el('h3', '', tr('gWhereH')));
    const row = el('div', 'grow');
    const inp = el('input'); inp.type = 'search'; inp.placeholder = tr('nearPh'); inp.maxLength = 60; inp.value = $('near') ? $('near').value : '';
    const go = el('button', 'gbtn', tr('nearGoBtn')); go.type = 'button';
    go.addEventListener('click', () => { if (!$('near')) return; $('near').value = inp.value; d.close(); goNear(); });
    const me = el('button', '', tr('nearMeBtn')); me.type = 'button';
    me.addEventListener('click', () => { d.close(); $('nearMe').click(); });
    row.append(inp, go, me); s2.append(row); body.append(s2);
    body.append(installBlock());
    const s4 = el('div', 'gstep'); s4.append(el('h3', '', tr('gHabitH')), el('p', '', tr('gHabit'))); body.append(s4);
    if (SB) body.append(volunteerStep());
  } else {
    body.append(el('h2', '', tr('gOrgH')));
    const s1 = el('div', 'gstep'); s1.append(el('h3', '', tr('gOrg1H')), el('p', '', tr('gOrg1')));
    const show = el('button', 'gbtn', tr('gShowList')); show.type = 'button';
    show.addEventListener('click', () => { d.close(); $('listPane').scrollIntoView({behavior: 'smooth'}); });
    s1.append(show); body.append(s1);
    const s2 = el('div', 'gstep'); s2.append(el('h3', '', tr('gOrg2H')), el('p', '', tr('gOrg2')));
    if (SITE.contact) { const a = el('a', 'gbtn', tr('gAddEvent')); a.href = newEventMail(); s2.append(a); }
    body.append(s2);
    const s3 = el('div', 'gstep'); s3.append(el('h3', '', tr('gOrg3H')));
    const ul = el('ul'); ['gOrg3a', 'gOrg3b', 'gOrg3c', 'gOrg3d'].forEach(k => ul.append(el('li', '', tr(k)))); s3.append(ul); body.append(s3);
    const s4 = el('div', 'gstep'); s4.append(el('h3', '', tr('gOrg4H')), el('p', '', tr('gOrg4')));
    const copy = el('button', '', tr('gCopyLink')); copy.type = 'button';
    copy.addEventListener('click', async () => { try { await navigator.clipboard.writeText(SITE.siteUrl || location.href); copy.textContent = tr('gCopied'); } catch (e) { copy.textContent = SITE.siteUrl || location.href; } });
    s4.append(copy); body.append(s4);
    if (SB) body.append(volunteerStep());
    body.append(el('p', 'small', tr('gOrgPrivacy')));
  }
  if (d.showModal) d.showModal(); else d.setAttribute('open', '');
}
if ($('guide')) {
  $('roleUser').addEventListener('click', () => openGuide('user'));
  $('roleOrg').addEventListener('click', () => openGuide('org'));
  $('guideClose').addEventListener('click', () => $('guide').close());
  $('guide').addEventListener('click', e => { if (e.target === $('guide')) $('guide').close(); });
  $('installBtn').addEventListener('click', () => { const d = $('guide'), b = $('guideBody'); b.replaceChildren(installBlock()); d.showModal ? d.showModal() : d.setAttribute('open', ''); });
  if (isIOS && !standalone) $('installBtn').hidden = false;
  if (!store.get(SITE.key + '-prefs', null)) $('rolebar').classList.add('fresh');
}
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost') && !/claude|claudeusercontent/.test(location.hostname)) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

/* Accounts (v0.14): sign in with an emailed link, claim, fix, add an event, edit your listing.
   Listings always load from events.json first; the database adds owners and owner edits, and the page still works if it is down. */
const SB = (window.supabase && SITE.supabaseUrl && SITE.supabaseKey)
  ? window.supabase.createClient(SITE.supabaseUrl, SITE.supabaseKey, {auth: {flowType: 'implicit', persistSession: true, detectSessionInUrl: true}})
  : null;
let me = null, isAdmin = false, isStaff = false, invites = [], dbIds = new Set(), owned = new Set(), ownerOf = new Set(), dbRows = {};
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
async function mergeDb(wait = 6000) {
  if (!SB) return;
  try {
    const {data, error} = await withTimeout(SB.from('events').select('id,data,owner_name,owner_colour,verified_at').eq('site', SITE.site).eq('status', 'live'), wait);
    if (error || !Array.isArray(data)) return;
    const byId = new Map(EVENTS.map((e, i) => [e.id, i]));
    for (const row of data) {
      if (!row || !row.data || typeof row.data !== 'object') continue;
      dbIds.add(row.id); dbRows[row.id] = row;
      const base = row.owner_name ? row.data : (byId.has(row.id) ? EVENTS[byId.get(row.id)] : row.data);
      const ev = Object.assign({}, base, {id: row.id});
      if (typeof row.data.checked === 'string' && (!ev.checked || row.data.checked > ev.checked)) { ev.checked = row.data.checked; ev.checked_by = row.data.checked_by; }
      if (row.owner_name) ev.owner = {name: row.owner_name, verified: !!row.verified_at, colour: row.owner_colour};
      if (byId.has(row.id)) EVENTS[byId.get(row.id)] = ev; else EVENTS.push(ev);
    }
  } catch (e) { /* database asleep or offline: keep events.json */ }
}
async function refreshMe() {
  if (!SB) return;
  try {
    const {data} = await SB.auth.getSession(); me = data && data.session ? data.session.user : null;
    isAdmin = false; isStaff = false; invites = []; owned = new Set(); ownerOf = new Set();
    if (me) {
      const a = await SB.rpc('is_admin'); isAdmin = a.data === true;
      const st = await SB.rpc('my_staff'); const rows = Array.isArray(st.data) ? st.data : [];
      isStaff = rows.some(r => r.status === 'active'); invites = rows.filter(r => r.status === 'invited');
      const o = await SB.from('events').select('id').eq('owner_id', me.id); (o.data || []).forEach(r => { owned.add(r.id); ownerOf.add(r.id); });
      const m = await SB.from('event_members').select('event_id').eq('user_id', me.id); (m.data || []).forEach(r => owned.add(r.event_id));
    }
  } catch (e) { me = null; }
  const b = $('accountBtn'); if (b) b.textContent = me ? tr('aAccount') : tr('aSignIn');
  const t = $('teamBtn');
  if (t) {
    let n = 0;
    if (me && (isStaff || owned.size)) { try { const r = await SB.rpc('team_inbox'); const x = r.data || {}; n = (x.claims || 0) + (x.requests || 0) + (x.posts || 0); } catch (e) { /* counts are a nicety */ } }
    t.hidden = !(me && (isStaff || owned.size));
    t.textContent = n ? tr('tTeamN', {n}) : tr('tTeam');
  }
}
/* Club page editor: owners and co-hosts write their club's bio and links; the nightly build publishes them. */
const CLUB_LINKS = [['website', 'Website'], ['instagram', 'Instagram'], ['strava', 'Strava'], ['meetup', 'Meetup'], ['eventbrite', 'Eventbrite'],
  ['facebook', 'Facebook'], ['tiktok', 'TikTok'], ['youtube', 'YouTube'], ['whatsapp', 'WhatsApp group'], ['tickets', 'Tickets']];
/* Club logos: shrunk in the browser to at most 400 px and re-encoded (which also drops photo metadata such as GPS), then stored at club-logos/<site>/<slug>. */
const LOGO_MAX = 400, LOGO_BYTES = 200 * 1024;
function canvasBlob(c, type, q) { return new Promise(res => c.toBlob(b => res(b), type, q)); }
async function shrinkImage(file) {
  let img;
  try { img = await createImageBitmap(file, {imageOrientation: 'from-image'}); }
  catch (e) { img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = URL.createObjectURL(file); }); }
  const w = img.width, h = img.height, k = Math.min(1, LOGO_MAX / Math.max(w, h));
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  let b = await canvasBlob(c, 'image/webp', 0.85);
  if (!b || b.type !== 'image/webp') b = await canvasBlob(c, 'image/png');
  if (b && b.size > LOGO_BYTES) {
    const j = document.createElement('canvas'); j.width = c.width; j.height = c.height;
    const g = j.getContext('2d'); g.fillStyle = '#ffffff'; g.fillRect(0, 0, j.width, j.height); g.drawImage(c, 0, 0);
    b = await canvasBlob(j, 'image/jpeg', 0.8);
  }
  return b;
}
function logoSection(slug, cur) {
  const path = `${SITE.site}/${slug}`;
  const box = el('div', 'logobox');
  const pic = el('img', 'logoprev'); pic.alt = ''; pic.width = 96; pic.height = 96;
  const setPic = src => { pic.hidden = !src; if (src) pic.src = src; };
  setPic(cur.logo_at ? `${SITE.supabaseUrl}/storage/v1/object/public/club-logos/${path}?v=${Date.parse(cur.logo_at) || 0}` : '');
  const file = el('input'); file.type = 'file'; file.accept = 'image/png,image/jpeg,image/webp';
  const rights = el('input'); rights.type = 'checkbox'; rights.id = 'logoRights';
  const rl = el('label', 'small'); rl.htmlFor = 'logoRights'; rl.append(rights, ' ' + tr('lgRights'));
  const up = el('button', 'gbtn', tr('lgUpload')); up.type = 'button';
  const rm = el('button', 'linkish', tr('lgRemove')); rm.type = 'button'; rm.hidden = !cur.logo_at;
  const msg = el('p', 'small'); msg.setAttribute('role', 'status');
  up.addEventListener('click', async () => {
    const f = file.files && file.files[0];
    if (!f) { msg.textContent = tr('lgPick'); return; }
    if (!/^image\/(png|jpeg|webp)$/.test(f.type)) { msg.textContent = tr('lgType'); return; }
    if (f.size > 15 * 1024 * 1024) { msg.textContent = tr('lgHuge'); return; }
    if (!rights.checked) { msg.textContent = tr('lgTick'); return; }
    up.disabled = true; msg.textContent = tr('lgWorking');
    try {
      const blob = await shrinkImage(f);
      if (!blob || blob.size > LOGO_BYTES) throw new Error('too big');
      const r = await SB.storage.from('club-logos').upload(path, blob, {upsert: true, contentType: blob.type, cacheControl: '300'});
      if (r.error) throw r.error;
      const s = await SB.rpc('set_club_logo', {p_site: SITE.site, p_slug: slug, p_has: true});
      if (s.error) throw s.error;
      setPic(URL.createObjectURL(blob)); rm.hidden = false; file.value = ''; msg.textContent = tr('lgSaved');
    } catch (e) { msg.textContent = /row-level|Only this club|403|Unauthorized/i.test(String(e && (e.message || e))) ? tr('cpNotYours') : tr('lgFail'); }
    up.disabled = false;
  });
  rm.addEventListener('click', async () => {
    rm.disabled = true;
    const r = await SB.storage.from('club-logos').remove([path]);
    const s = r.error ? r : await SB.rpc('set_club_logo', {p_site: SITE.site, p_slug: slug, p_has: false});
    rm.disabled = false;
    if (s.error) { msg.textContent = tr('lgFail'); return; }
    setPic(''); rm.hidden = true; msg.textContent = tr('lgRemoved');
  });
  box.append(el('h3', '', tr('lgH')), pic, field(tr('lgFile'), file, tr('lgHint')), rl, up, rm, msg);
  return box;
}
/* A picture for one event: the organiser's poster or photo. Saved as JPEG so link previews and calendar apps can read it. */
async function pictureDialog(id) {
  const ev = EVENTS.find(x => x.id === id); if (!ev) return;
  const path = `${SITE.site}/${id}`, box = el('div', 'logobox');
  const pic = el('img', 'evpic'); pic.alt = ''; pic.hidden = !PICS[id]; if (PICS[id]) pic.src = picUrl(id);
  const file = el('input'); file.type = 'file'; file.accept = 'image/png,image/jpeg,image/webp';
  const rights = el('input'); rights.type = 'checkbox'; rights.id = 'picRights';
  const rl = el('label', 'small'); rl.htmlFor = 'picRights'; rl.append(rights, ' ' + tr('picRights'));
  const up = el('button', 'gbtn', tr('picUpload')); up.type = 'button';
  const rm = el('button', 'linkish', tr('picRemove')); rm.type = 'button'; rm.hidden = !PICS[id];
  const msg = el('p', 'small'); msg.setAttribute('role', 'status');
  const stats = el('p', 'small');
  SB.rpc('cal_stats', {p_event: id}).then(r => {
    if (r.error) return;
    const n = (r.data || []).reduce((a, x) => a + Number(x.n), 0);
    stats.textContent = tr('picStats', {n});
  }, () => {});
  up.addEventListener('click', async () => {
    const f = file.files && file.files[0];
    if (!f || !/^image\/(png|jpeg|webp)$/.test(f.type) || f.size > 15 * 1024 * 1024) { msg.textContent = tr('lgPick'); return; }
    if (!rights.checked) { msg.textContent = tr('lgTick'); return; }
    up.disabled = true; msg.textContent = tr('lgWorking');
    try {
      const img = await createImageBitmap(f, {imageOrientation: 'from-image'});
      const k = Math.min(1, 1200 / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
      let blob = await canvasBlob(c, 'image/jpeg', 0.82);
      if (blob && blob.size > 400 * 1024) blob = await canvasBlob(c, 'image/jpeg', 0.6);
      if (!blob || blob.size > 400 * 1024) throw new Error('too big');
      const r = await SB.storage.from('event-pictures').upload(path, blob, {upsert: true, contentType: 'image/jpeg', cacheControl: '300'});
      if (r.error) throw r.error;
      const s = await SB.rpc('set_event_picture', {p_event: id, p_has: true});
      if (s.error) throw s.error;
      PICS[id] = new Date().toISOString(); pic.src = URL.createObjectURL(blob); pic.hidden = false; rm.hidden = false; file.value = '';
      msg.textContent = tr('picSaved'); render();
    } catch (e) { msg.textContent = tr('lgFail'); }
    up.disabled = false;
  });
  rm.addEventListener('click', async () => {
    const r = await SB.storage.from('event-pictures').remove([path]);
    const s = r.error ? r : await SB.rpc('set_event_picture', {p_event: id, p_has: false});
    if (s.error) { msg.textContent = tr('lgFail'); return; }
    delete PICS[id]; pic.hidden = true; rm.hidden = true; msg.textContent = tr('picRemoved'); render();
  });
  box.append(el('h2', '', tr('picH', {x: ev.title})), el('p', 'small', tr('picIntro')), pic, field(tr('lgFile'), file, tr('picHint')), rl, up, rm, msg, stats);
  showDialog([box]);
}
async function clubProfileDialog(name) {
  const slug = clubSlug(name);
  let cur = {bio: '', links: {}};
  try { const r = await SB.from('club_profiles').select('bio,links,logo_at').eq('site', SITE.site).eq('slug', slug).maybeSingle(); if (r.data) cur = r.data; } catch (e) { /* start blank */ }
  const f = el('form', 'fform');
  const bio = areaEl('bio', false, 600); bio.value = cur.bio || ''; bio.placeholder = tr('cpBioHint');
  f.append(field(tr('cpBio'), bio, tr('cpBioMax')));
  const inputs = {};
  CLUB_LINKS.forEach(([k, label]) => { const i = inputEl('link_' + k, 'url', false, 300); i.placeholder = 'https://'; i.value = (cur.links || {})[k] || ''; inputs[k] = i; f.append(field(label, i)); });
  const go = el('button', 'gbtn', tr('cpSave')); go.type = 'submit';
  const view = el('a', '', tr('cpView')); view.href = `clubs/${slug}/`; view.target = '_blank';
  f.append(go, el('p', 'small', tr('cpWhen')), view);
  f.addEventListener('submit', async ev => {
    ev.preventDefault();
    const links = {};
    for (const [k, i] of Object.entries(inputs)) {
      const v = i.value.trim(); if (!v) continue;
      if (!/^https:\/\/[^\s<>"]{4,300}$/.test(v)) return formMsg(f, tr('cpBadLink', {x: k}));
      links[k] = v;
    }
    go.disabled = true;
    const {error} = await SB.rpc('save_club_profile', {p_site: SITE.site, p_slug: slug, p_bio: bio.value.trim().slice(0, 600), p_links: links});
    go.disabled = false;
    if (error) return formMsg(f, /Only this club/.test(error.message) ? tr('cpNotYours') : tr('aSaveFail'));
    formMsg(f, tr('cpSaved'), true);
  });
  showDialog([el('h2', '', tr('cpTitle', {x: name})), logoSection(slug, cur), f]);
}
function teamClick() { if (isStaff) location.href = 'admin.html'; else accountDialog(); }
function volunteerDialog() {
  if (!me) { signInDialog(tr('vSignIn')); return; }
  const f = el('form', 'fform');
  const full = inputEl('full_name', 'text', true, 120); full.autocomplete = 'name';
  const role = selectEl('wants_role', [['moderator', tr('vMod')], ['editor', tr('vEd')]], true);
  const hours = selectEl('hours', [['1-2 hours a month', tr('vH1')], ['3-5 hours a month', tr('vH2')], ['more than 5 hours a month', tr('vH3')]], true);
  const msg = areaEl('message', true, 1000);
  const terms = el('p', 'small'); const ta = el('a', '', tr('vTerms')); ta.href = 'roles.html'; ta.target = '_blank'; terms.append(ta);
  const go = el('button', 'gbtn', tr('vSend')); go.type = 'submit';
  f.append(field(tr('mFullName'), full), field(tr('vRole'), role), field(tr('vHours'), hours), field(tr('vWhy'), msg, tr('vWhyHint')), terms, confirmBox(), go);
  f.addEventListener('submit', async ev => {
    ev.preventDefault();
    if (!fullNameOk(full.value)) return formMsg(f, tr('aNeedFullName'));
    if (msg.value.trim().length < 10) return formMsg(f, tr('aNeedMore'));
    go.disabled = true;
    const message = [`Volunteer: ${role.value}`, `Time: ${hours.value}`, `Site: ${SITE.site}`, '', msg.value.trim()].join('\n').slice(0, 1000);
    const {error} = await SB.from('requests').insert({event_id: null, full_name: full.value.trim(), relationship: 'other', kind: 'volunteer', wants_role: role.value, message, consent_version: NOTICE, site: SITE.site});
    go.disabled = false;
    if (error) return formMsg(f, /Too many/.test(error.message) ? tr('aTooMany') : tr('aSaveFail'));
    f.replaceChildren(el('p', 'fmsg ok', tr('vSent')));
  });
  showDialog([el('h2', '', tr('vH')), el('p', '', tr('vIntro')), f]);
}
function volunteerStep() {
  const s = el('div', 'gstep'); const b = el('button', '', tr('vBtn')); b.type = 'button';
  b.addEventListener('click', () => { $('guide').close(); volunteerDialog(); });
  s.append(el('h3', '', tr('vStepH')), el('p', 'small', tr('vStep')), b); return s;
}
function field(label, input, hint) {
  const w = el('label', 'ff'); w.append(el('span', '', label), input); if (hint) w.append(el('small', '', hint)); return w;
}
function inputEl(name, type, req, max, ph) { const i = el('input'); i.name = name; i.type = type || 'text'; if (req) i.required = true; if (max) i.maxLength = max; if (ph) i.placeholder = ph; return i; }
function selectEl(name, opts, req) { const s = el('select'); s.name = name; if (req) s.required = true; s.append(new Option(tr('aChoose'), '')); opts.forEach(([v, t]) => s.append(new Option(t, v))); return s; }
function areaEl(name, req, max) { const t = el('textarea'); t.name = name; if (req) t.required = true; t.maxLength = max || 1000; t.rows = 4; return t; }
function confirmBox() {
  const c = el('label', 'ff check'); const i = el('input'); i.type = 'checkbox'; i.name = 'confirm'; i.required = true;
  const a = el('a', '', tr('aNoticeLink')); a.href = 'about.html#your-data'; a.target = '_blank';
  c.append(i, el('span', '', tr('aConfirm') + ' '), a); return c;
}
function showDialog(nodes) { const d = $('guide'), b = $('guideBody'); b.replaceChildren(...nodes); d.showModal ? d.showModal() : d.setAttribute('open', ''); }
function formMsg(form, text, ok) { let m = form.querySelector('.fmsg'); if (!m) { m = el('p', 'fmsg'); form.append(m); } m.textContent = text; m.className = 'fmsg ' + (ok ? 'ok' : 'err'); }
const httpsOk = v => !v || /^https:\/\/[^\s]{3,490}$/.test(v);
const fullNameOk = v => /\S+\s+\S+/.test(v.trim()) && v.trim().length >= 3 && v.trim().length <= 120;
function signInDialog(why) {
  const f = el('form', 'fform'); f.noValidate = false;
  const email = inputEl('email', 'email', true, 200, 'you@example.com'); email.autocomplete = 'email';
  const go = el('button', 'gbtn', tr('aSendLink')); go.type = 'submit';
  f.append(field(tr('aEmail'), email), go);
  f.addEventListener('submit', async ev => {
    ev.preventDefault(); go.disabled = true; formMsg(f, tr('aSending'), true);
    const {error} = await SB.auth.signInWithOtp({email: email.value.trim(), options: {emailRedirectTo: SITE.siteUrl || location.origin + location.pathname, shouldCreateUser: true}});
    go.disabled = false;
    formMsg(f, error ? tr('aSendFail') : tr('aCheckEmail', {x: email.value.trim()}), !error);
  });
  const who = SITE.site === 'run' ? tr('wRunners') : tr('wDancers');
  const get = el('div', 'gstep'); const ulU = el('ul'); ['sUser1', 'sUser2', 'sUser3'].forEach(k => ulU.append(el('li', '', tr(k))));
  const ulO = el('ul'); ['sGet1', 'sGet2', 'sGet3'].forEach(k => ulO.append(el('li', '', tr(k))));
  get.append(el('h3', '', tr('sGetH')), el('h4', '', tr('sForUsers', {x: who})), ulU, el('h4', '', tr('sForOrgs')), ulO, el('p', 'small', tr('sGet4')));
  const keep = el('div', 'gstep'); keep.append(el('h3', '', tr('sKeepH')), el('p', 'small', tr('sKeep')), el('h3', '', tr('sNotH')), el('p', 'small', tr('sNot')));
  const chk = el('p', 'small'); const ca = el('a', '', tr('sCheck')); ca.href = 'about.html#check-us'; chk.append(ca);
  const nodes = [el('h2', '', tr('aSignInH')), el('p', '', why || tr('aSignInWhy')), f, get, keep, chk];
  if (SITE.contact) { const p = el('p', 'small'); const a = el('a', '', tr('aEmailInstead')); a.href = newEventMail(); p.append(a); nodes.push(p); }
  showDialog(nodes);
}
function accountDialog() {
  if (!me) { signInDialog(); return; }
  const nodes = [el('h2', '', tr('aAccount')), el('p', '', tr('aSignedInAs', {x: me.email || ''}))];
  const yours = EVENTS.filter(e => owned.has(e.id));
  const s1 = el('div', 'gstep'); s1.append(el('h3', '', tr('aYourListings')));
  if (yours.length) yours.forEach(e => { const b = el('button', '', tr('aEditX', {x: e.title})); b.type = 'button'; b.addEventListener('click', () => editDialog(e.id)); s1.append(b); });
  else s1.append(el('p', 'small', tr('aNoListings')));
  nodes.push(s1);
  const modBox = el('div'); nodes.push(modBox); ownerPostsBlock(modBox);
  const clubNames = [...new Set(yours.map(e => e.organiser).filter(Boolean))];
  if (clubNames.length) {
    const sc = el('div', 'gstep'); sc.append(el('h3', '', tr('cpH')), el('p', 'small', tr('cpIntro')));
    clubNames.forEach(n => { const b = el('button', 'gbtn', tr('cpEdit', {x: n})); b.type = 'button'; b.addEventListener('click', () => clubProfileDialog(n)); sc.append(b); });
    nodes.push(sc);
  }
  const s2 = el('div', 'gstep'); const add = el('button', 'gbtn', tr('gAddEvent')); add.type = 'button'; add.addEventListener('click', addEventDialog); s2.append(add); nodes.push(s2);
  if (invites.length) { const ib = el('button', 'gbtn', tr('rPending')); ib.type = 'button'; ib.addEventListener('click', roleInviteDialog); const si = el('div', 'gstep'); si.append(ib); nodes.push(si); }
  if (isAdmin || isStaff) { const a = el('a', 'gbtn', tr('aAdminPage')); a.href = 'admin.html'; const s3 = el('div', 'gstep'); s3.append(a); nodes.push(s3); }
  else nodes.push(volunteerStep());
  const out = el('button', '', tr('aSignOut')); out.type = 'button';
  out.addEventListener('click', async () => { await SB.auth.signOut(); await refreshMe(); $('guide').close(); render(); });
  nodes.push(out);
  showDialog(nodes);
}
const ROLES = () => [['organiser', tr('rOrganiser')], ['co-organiser', tr('rCo')], ['teacher', tr('rTeacher')], ['venue', tr('rVenue')], ['promoter', tr('rPromoter')], ['brand', tr('rBrand')], ['other', tr('rOther')]];
function claimDialog(id) {
  if (!me) { signInDialog(tr('aSignInToClaim')); return; }
  const e = EVENTS.find(x => x.id === id); if (!e) return;
  const f = el('form', 'fform');
  const full = inputEl('full_name', 'text', true, 120); full.autocomplete = 'name';
  const org = inputEl('organiser_name', 'text', true, 120); org.value = e.organiser || '';
  const role = selectEl('role', ROLES(), true);
  const rel = selectEl('relation', [['founded_and_run', tr('relFounded')], ['run_not_founded', tr('relRun')], ['co_run', tr('relCo')], ['work_for_owner', tr('relWork')], ['other', tr('rOther')]], true);
  const proof = inputEl('proof_url', 'url', true, 500, 'https://');
  const ver = selectEl('verify_method', [['code_on_social', tr('vSocial')], ['code_on_website', tr('vWebsite')], ['email_from_domain', tr('vDomain')], ['listed_on_official_page', tr('vListed')], ['other', tr('rOther')]], true);
  const social = inputEl('social_url', 'url', false, 500, 'https://'); const phone = inputEl('contact_phone', 'tel', false, 20);
  const msg = areaEl('message', false, 1000);
  const go = el('button', 'gbtn', tr('aSendClaim')); go.type = 'submit';
  f.append(field(tr('mFullName'), full), field(tr('mOrgName'), org), field(tr('aRole'), role), field(tr('aRelation'), rel),
    field(tr('aProof'), proof, tr('aProofHint')), field(tr('aVerify'), ver), field(tr('aSocial'), social), field(tr('aPhone'), phone),
    field(tr('aMessage'), msg), confirmBox(), go);
  f.addEventListener('submit', async ev => {
    ev.preventDefault();
    if (!fullNameOk(full.value)) return formMsg(f, tr('aNeedFullName'));
    if (!httpsOk(proof.value) || !proof.value || !httpsOk(social.value)) return formMsg(f, tr('aNeedHttps'));
    if (phone.value && !/^[+0-9 ()-]{7,20}$/.test(phone.value)) return formMsg(f, tr('aBadPhone'));
    go.disabled = true;
    const row = {event_id: id, full_name: full.value.trim(), organiser_name: org.value.trim(), role: role.value, relation: rel.value,
      proof_url: proof.value.trim(), verify_method: ver.value, social_url: social.value.trim() || null, contact_phone: phone.value.trim() || null,
      message: msg.value.trim() || null, consent_version: NOTICE};
    const {data, error} = await SB.from('claims').insert(row).select('code').single();
    go.disabled = false;
    if (error) return formMsg(f, /duplicate|unique/i.test(error.message) ? tr('aClaimDup') : tr('aSaveFail'));
    f.replaceChildren(el('p', 'fmsg ok', tr('aClaimSent', {x: data.code})), el('p', '', tr('aClaimNext', {x: data.code})));
  });
  showDialog([el('h2', '', tr('aClaimH', {x: e.title})), el('p', 'small', tr('mClaimIntro')), f]);
}
function requestDialog(id, kindPreset, msgPreset) {
  if (!me) { signInDialog(tr('aSignInToFix')); return; }
  const e = id ? EVENTS.find(x => x.id === id) : null;
  const f = el('form', 'fform');
  const full = inputEl('full_name', 'text', true, 120); full.autocomplete = 'name';
  const rel = selectEl('relationship', [['organiser', tr('rOrganiser')], ['attendee', tr('relAttendee')], ['venue', tr('rVenue')], ['teacher', tr('rTeacher')], ['other', tr('rOther')]], true);
  const kind = selectEl('kind', [['fix', tr('kFix')], ['cancelled', tr('kCancelled')], ['remove', tr('kRemove')], ['safety', tr('kSafety')], ['other', tr('rOther')]], true);
  if (kindPreset) kind.value = kindPreset;
  const safetyNote = el('p', 'fmsg safetynote', tr('sfIntro')); safetyNote.hidden = kind.value !== 'safety';
  kind.addEventListener('change', () => { safetyNote.hidden = kind.value !== 'safety'; });
  const msg = areaEl('message', true, 1000); const evid = inputEl('evidence_url', 'url', false, 500, 'https://');
  if (msgPreset) msg.value = msgPreset;
  const go = el('button', 'gbtn', tr('aSendRequest')); go.type = 'submit';
  f.append(safetyNote, field(tr('mFullName'), full), field(tr('aConnection'), rel), field(tr('aKind'), kind), field(tr('aWhat'), msg, tr('aWhatHint')), field(tr('aEvidence'), evid), confirmBox(), go);
  f.addEventListener('submit', async ev => {
    ev.preventDefault();
    if (!fullNameOk(full.value)) return formMsg(f, tr('aNeedFullName'));
    if (msg.value.trim().length < 10) return formMsg(f, tr('aNeedMore'));
    if (!httpsOk(evid.value)) return formMsg(f, tr('aNeedHttps'));
    go.disabled = true;
    const {error} = await SB.from('requests').insert({event_id: id || null, full_name: full.value.trim(), relationship: rel.value, kind: kind.value,
      message: msg.value.trim(), evidence_url: evid.value.trim() || null, consent_version: NOTICE, site: SITE.site});
    go.disabled = false;
    if (error) return formMsg(f, /Too many/.test(error.message) ? tr('aTooMany') : tr('aSaveFail'));
    f.replaceChildren(el('p', 'fmsg ok', tr('aRequestSent')));
  });
  showDialog([el('h2', '', kindPreset === 'safety' ? tr('sfH', {x: e ? e.title : ''}) : (e ? tr('aFixH', {x: e.title}) : tr('aFixH', {x: ''}))), f]);
}
function addEventDialog() {
  if (!me) { signInDialog(tr('aSignInToAdd')); return; }
  const f = el('form', 'fform');
  const full = inputEl('full_name', 'text', true, 120); full.autocomplete = 'name';
  const name = inputEl('ev_name', 'text', true, 120), org = inputEl('ev_org', 'text', true, 120), styles = inputEl('ev_styles', 'text', false, 120);
  const when = inputEl('ev_when', 'text', true, 160), where = inputEl('ev_where', 'text', true, 200), price = inputEl('ev_price', 'text', false, 120);
  const link = inputEl('ev_link', 'url', false, 500, 'https://');
  const role = selectEl('role', ROLES(), true);
  const go = el('button', 'gbtn', tr('aSendEvent')); go.type = 'submit';
  f.append(field(tr('mFullName'), full), field(tr('aRole'), role), field(tr('mEvName'), name), field(tr('mOrgName'), org), field(tr('mEvStyles'), styles),
    field(tr('mEvWhen'), when), field(tr('mEvWhere'), where), field(tr('mEvPrice'), price), field(tr('mEvLink'), link), confirmBox(), go);
  f.addEventListener('submit', async ev => {
    ev.preventDefault();
    if (!fullNameOk(full.value)) return formMsg(f, tr('aNeedFullName'));
    if (!httpsOk(link.value)) return formMsg(f, tr('aNeedHttps'));
    const message = [`Event: ${name.value}`, `Organiser: ${org.value}`, `Role: ${role.value}`, `Styles: ${styles.value}`, `When: ${when.value}`, `Where: ${where.value}`, `Price: ${price.value}`, `Site: ${SITE.site}`].join('\n').slice(0, 1000);
    go.disabled = true;
    const {error} = await SB.from('requests').insert({event_id: null, full_name: full.value.trim(), relationship: 'organiser', kind: 'new', message, evidence_url: link.value.trim() || null, consent_version: NOTICE, site: SITE.site});
    go.disabled = false;
    if (error) return formMsg(f, /Too many/.test(error.message) ? tr('aTooMany') : tr('aSaveFail'));
    f.replaceChildren(el('p', 'fmsg ok', tr('aEventSent')));
  });
  showDialog([el('h2', '', tr('gAddEvent')), el('p', 'small', tr('mNewIntro')), f]);
}
function editDialog(id) {
  const row = dbRows[id]; const e = EVENTS.find(x => x.id === id); if (!row || !e) return;
  const f = el('form', 'fform'); const d = Object.assign({}, row.data);
  const mk = (k, label, max, type) => { const i = inputEl(k, type || 'text', false, max); i.value = d[k] || ''; f.append(field(label, i)); return i; };
  const title = mk('title', tr('mEvName'), 120), detail = areaEl('detail', false, 600); detail.value = d.detail || ''; 
  f.append(field(tr('aDetail'), detail));
  const start = mk('start', tr('aStart'), 5, 'time'), end = mk('end', tr('aEnd'), 5, 'time');
  const venue = mk('venue', tr('aVenue'), 120), address = mk('address', tr('aAddress'), 160), postcode = mk('postcode', tr('aPostcode'), 10), price = mk('price', tr('aPrice'), 120);
  const link = mk('link', tr('mEvLink'), 500, 'url'); f.append(el('small', '', tr('aLinkReview')));
  const colour = selectEl('colour', PALETTE.map((c, i) => [c, tr('aColourN', {n: i + 1})]), false); colour.value = row.owner_colour || 'c1'; f.append(field(tr('aColour'), colour));
  const cdate = inputEl('cancel_date', 'date'), cnote = inputEl('cancel_note', 'text', false, 120);
  f.append(el('h3', '', tr('aCancelH')), field(tr('aCancelDate'), cdate), field(tr('aCancelNote'), cnote));
  const go = el('button', 'gbtn', tr('aSaveChanges')); go.type = 'submit'; f.append(go);
  f.addEventListener('submit', async ev => {
    ev.preventDefault();
    if (!httpsOk(link.value)) return formMsg(f, tr('aNeedHttps'));
    const nd = Object.assign({}, d, {title: title.value.trim() || d.title, detail: detail.value.trim(), start: start.value, end: end.value, venue: venue.value.trim(),
      address: address.value.trim(), postcode: postcode.value.trim().toUpperCase(), price: price.value.trim(), link: link.value.trim()});
    if (cdate.value) nd.changes = [...(d.changes || []).filter(c => c.date !== cdate.value), {date: cdate.value, cancelled: true, note: cnote.value.trim()}];
    go.disabled = true;
    const {error} = await SB.from('events').update({data: nd, owner_colour: colour.value}).eq('id', id);
    go.disabled = false;
    if (error) return formMsg(f, tr('aSaveFail'));
    try { await SB.rpc('mark_checked', {p_event: id}); } catch (x) { /* the edit itself is saved */ }
    formMsg(f, nd.link !== (d.link || '') ? tr('aSavedLinkPending') : tr('aSaved'), true);
    dbIds = new Set(); await mergeDb(); render();
  });
  const nodes = [el('h2', '', tr('aEditX', {x: e.title})), f];
  if (ownerOf.has(id) || isAdmin) {
    const co = el('div', 'gstep'); co.append(el('h3', '', tr('cH')), el('p', 'small', tr('cIntro')));
    const list = el('ul'); co.append(list);
    const load = async () => { const r = await SB.rpc('list_cohosts', {p_event: id}); list.replaceChildren(); (r.data || []).forEach(c => {
      const li = el('li', '', c.email + ' '); const rm = el('button', 'linkbtn', tr('cRemove')); rm.type = 'button';
      rm.addEventListener('click', async () => { await SB.rpc('remove_cohost', {p_event: id, p_email: c.email}); load(); }); li.append(rm); list.append(li); });
      if (!(r.data || []).length) list.append(el('li', 'small', tr('cNone'))); };
    const cf = el('form', 'fform'); const ce = inputEl('email', 'email', true, 200, 'name@example.com'); const cb = el('button', '', tr('cAdd')); cb.type = 'submit';
    cf.append(field(tr('cEmail'), ce), cb);
    cf.addEventListener('submit', async ev => { ev.preventDefault(); const r = await SB.rpc('add_cohost', {p_event: id, p_email: ce.value.trim()});
      formMsg(cf, r.error ? (/No account/.test(r.error.message) ? tr('cNoAccount') : tr('aSaveFail')) : tr('cAdded'), !r.error); if (!r.error) { ce.value = ''; load(); } });
    co.append(cf); nodes.push(co); load();
  }
  showDialog(nodes);
}
/* Member posts and votes (v0.15). Posts are links to public YouTube, Instagram or TikTok posts; each waits for the
   listing's organiser or an admin before it shows. Votes are Like (1), Meh (0) or No (-1), one per person per item;
   only totals are public. The same vote routine works for any item type, for later prizes and resource decisions. */
let POSTS = {}, TOTALS = {post: {}, event: {}}, MYVOTES = {}, SOCIAL = false;
async function loadSocial(retry = true) {
  if (!SB || !dbIds.size) return;
  try {
    const ids = [...dbIds];
    const p = await withTimeout(SB.from('posts').select('id,event_id,url,caption,featured,created_at').eq('status', 'live').in('event_id', ids).order('created_at', {ascending: false}).limit(300), retry ? 6000 : 12000);
    SOCIAL = !p.error; if (!SOCIAL) { if (retry) { await new Promise(r => setTimeout(r, 2500)); return loadSocial(false); } return; }
    POSTS = {}; (p.data || []).forEach(x => (POSTS[x.event_id] = POSTS[x.event_id] || []).push(x));
    const postIds = (p.data || []).map(x => String(x.id));
    const [tp, te] = await Promise.all([postIds.length ? SB.rpc('vote_totals', {p_type: 'post', p_ids: postIds}) : {data: []}, SB.rpc('vote_totals', {p_type: 'event', p_ids: ids})]);
    TOTALS = {post: {}, event: {}};
    (tp.data || []).forEach(t => TOTALS.post[t.target_id] = t); (te.data || []).forEach(t => TOTALS.event[t.target_id] = t);
    MYVOTES = {};
    if (me) { const v = await SB.from('votes').select('target_type,target_id,value'); (v.data || []).forEach(x => MYVOTES[x.target_type + ':' + x.target_id] = x.value); }
  } catch (e) { /* slow database (often waking up): try once more, then carry on without votes */ if (retry) { await new Promise(r => setTimeout(r, 2500)); return loadSocial(false); } }
}
function voteRow(type, id) {
  const t = TOTALS[type][String(id)] || {likes: 0, mehs: 0, nos: 0}, mine = MYVOTES[type + ':' + id];
  const b = (v, label, n) => `<button type="button" class="vote${mine === v ? ' on' : ''}" aria-pressed="${mine === v}" data-vote="${esc(type + '|' + id + '|' + v)}">${esc(label)} <span>${n}</span></button>`;
  return `<div class="votes" role="group" aria-label="${esc(tr('vAria'))}">${b(1, tr('vLike'), t.likes)}${b(0, tr('vMeh'), t.mehs)}${b(-1, tr('vNo'), t.nos)}</div>`;
}
function memberPosts(e) {
  const list = (POSTS[e.id] || []).slice().sort((a, b) => (b.featured - a.featured) || (((TOTALS.post[b.id] || {}).likes || 0) - ((TOTALS.post[a.id] || {}).likes || 0)));
  if (!list.length) return '';
  return `<div class="mposts"><p class="small"><b>${esc(tr('pFromMembers'))}</b></p>${list.slice(0, 6).map(x => {
    const i = mediaInfo(x.url); if (!i || i.kind === 'link') return '';
    return `<div class="embed mpost${x.featured ? ' featured' : ''}">${x.featured ? `<span class="tag">${esc(tr('pFeatured'))}</span>` : ''}
      <div class="embtap"><button type="button" data-embed="${esc(i.src)}" data-kind="${esc(i.kind)}">${esc(tr('showPost', {x: i.kind}))}</button></div>
      ${x.caption ? `<span class="small">${esc(x.caption)}</span>` : ''}${voteRow('post', x.id)}
      <button type="button" class="linkbtn small" data-reportpost="${esc(e.id + '|' + x.id)}">${esc(tr('pReport'))}</button></div>`;
  }).join('')}</div>`;
}
async function castVote(type, id, value) {
  if (!me) { signInDialog(tr('aSignInToVote')); return; }
  const key = type + ':' + id, prev = MYVOTES[key];
  const t = TOTALS[type][String(id)] = TOTALS[type][String(id)] || {likes: 0, mehs: 0, nos: 0};
  const field = v => v === 1 ? 'likes' : v === 0 ? 'mehs' : 'nos';
  if (prev !== undefined) t[field(prev)] = Math.max(0, t[field(prev)] - 1);
  let res;
  if (prev === value) { delete MYVOTES[key]; res = await SB.from('votes').delete().eq('target_type', type).eq('target_id', String(id)).eq('user_id', me.id); }
  else { MYVOTES[key] = value; t[field(value)]++; res = await SB.from('votes').upsert({target_type: type, target_id: String(id), user_id: me.id, value, updated_at: new Date().toISOString()}); }
  if (res && res.error) { await loadSocial(); }
  render();
}
function addPostDialog(eventId) {
  if (!me) { signInDialog(tr('aSignInToPost')); return; }
  const e = EVENTS.find(x => x.id === eventId); if (!e) return;
  const f = el('form', 'fform');
  const url = inputEl('url', 'url', true, 300, 'https://www.instagram.com/p/...'); const cap = inputEl('caption', 'text', false, 200);
  const rights = el('label', 'ff check'); const ri = el('input'); ri.type = 'checkbox'; ri.required = true; rights.append(ri, el('span', '', tr('pRights')));
  const go = el('button', 'gbtn', tr('pSend')); go.type = 'submit';
  f.append(field(tr('pUrl'), url, tr('pUrlHint')), field(tr('pCaption'), cap), rights, confirmBox(), go);
  f.addEventListener('submit', async ev => {
    ev.preventDefault();
    const i = mediaInfo(url.value.trim()); if (!i || i.kind === 'link') return formMsg(f, tr('pBadUrl'));
    go.disabled = true;
    const {error} = await SB.from('posts').insert({event_id: eventId, url: url.value.trim(), caption: cap.value.trim() || null, consent_version: NOTICE});
    go.disabled = false;
    if (error) return formMsg(f, /Too many|limit/i.test(error.message) ? tr('pTooMany') : tr('aSaveFail'));
    f.replaceChildren(el('p', 'fmsg ok', tr('pSent')));
  });
  showDialog([el('h2', '', tr('pShareH', {x: e.title})), el('p', 'small', tr('pIntro')), f]);
}
async function ownerPostsBlock(container) {
  if (!owned.size) return;
  const {data} = await SB.from('posts').select('id,event_id,url,caption,created_at').eq('status', 'pending').in('event_id', [...owned]).order('created_at');
  const box = el('div', 'gstep'); box.append(el('h3', '', tr('pWaitingH', {n: (data || []).length})));
  (data || []).forEach(p => {
    const row = el('div', 'acard');
    const a = el('a', '', p.url); a.href = p.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
    row.append(el('p', 'small', (EVENTS.find(x => x.id === p.event_id) || {}).title || p.event_id), a);
    if (p.caption) row.append(el('p', 'small', p.caption));
    [['live', false, tr('pApprove')], ['live', true, tr('pApproveFeature')], ['hidden', false, tr('pHide')]].forEach(([st, ft, label]) => {
      const b = el('button', '', label); b.type = 'button';
      b.addEventListener('click', async () => { b.disabled = true; const r = await SB.rpc('moderate_post', {p_post: p.id, p_status: st, p_featured: ft}); if (!r.error) { row.remove(); await loadSocial(); render(); } else b.disabled = false; });
      row.append(b);
    });
    box.append(row);
  });
  container.append(box);
}
/* Team role invitations (v0.17): a role only becomes active once the person reads and accepts the responsibilities. */
const ROLE_TERMS = 'roles-2026-12-25';
function roleInviteDialog() {
  const inv = invites[0]; if (!inv) return;
  const scope = inv.scope === 'all' ? tr('rAllSites') : inv.scope;
  const f = el('form', 'fform');
  const a = el('a', '', tr('rReadTerms')); a.href = 'roles.html'; a.target = '_blank';
  const p1 = el('p'); p1.append(a);
  const c1 = el('label', 'ff check'); const i1 = el('input'); i1.type = 'checkbox'; i1.required = true; c1.append(i1, el('span', '', tr('rAgree', {r: inv.role, v: ROLE_TERMS})));
  const c2 = el('label', 'ff check'); const i2 = el('input'); i2.type = 'checkbox'; i2.required = true; c2.append(i2, el('span', '', tr('rAdult')));
  const yes = el('button', 'gbtn', tr('rAccept')); yes.type = 'submit';
  const no = el('button', '', tr('rDecline')); no.type = 'button';
  f.append(p1, el('p', 'small', tr('rSummary_' + inv.role)), el('p', 'small', tr('rShared')), c1, c2, yes, no);
  f.addEventListener('submit', async ev => {
    ev.preventDefault(); yes.disabled = true;
    const r = await SB.rpc('accept_role', {p_scope: inv.scope, p_terms_version: ROLE_TERMS});
    yes.disabled = false;
    if (r.error) return formMsg(f, tr('aSaveFail'));
    f.replaceChildren(el('p', 'fmsg ok', tr('rAccepted', {r: inv.role, s: scope}))); await refreshMe(); render();
  });
  no.addEventListener('click', async () => { if (!window.confirm(tr('rDeclineConfirm'))) return; const r = await SB.rpc('decline_role', {p_scope: inv.scope});
    if (!r.error) { f.replaceChildren(el('p', 'fmsg ok', tr('rDeclined'))); await refreshMe(); } else formMsg(f, tr('aSaveFail')); });
  showDialog([el('h2', '', tr('rInviteH', {r: inv.role, s: scope})), f]);
}
document.addEventListener('click', ev => {
  const b = ev.target.closest('button'); if (!b || !SB) return;
  if (b.dataset.vote) { const [t, id, v] = b.dataset.vote.split('|'); castVote(t, id, Number(v)); }
  else if (b.dataset.addpost) addPostDialog(b.dataset.addpost);
  else if (b.dataset.reportpost) { const [eid, pid] = b.dataset.reportpost.split('|'); requestDialog(eid, 'other', tr('pReportMsg', {x: pid})); }
});
document.addEventListener('click', ev => {
  const b = ev.target.closest('button'); if (!b || !SB) return;
  if (b.dataset.claimfor) claimDialog(b.dataset.claimfor);
  else if (b.dataset.fix) requestDialog(b.dataset.fix);
  else if (b.dataset.safety) requestDialog(b.dataset.safety, 'safety');
  else if (b.dataset.confirm) confirmChecked(b.dataset.confirm, b);
  else if (b.dataset.edit) editDialog(b.dataset.edit);
});
if (SB && $('accountBtn')) {
  $('accountBtn').hidden = false;
  $('accountBtn').addEventListener('click', accountDialog);
  if ($('teamBtn')) $('teamBtn').addEventListener('click', teamClick);
  SB.auth.onAuthStateChange(() => { refreshMe().then(loadSocial).then(() => { render(); if (invites.length && !$('guide').open) roleInviteDialog(); }); });
  refreshMe().then(() => { if (EVENTS.length) render(); if (invites.length) roleInviteDialog(); else if (new URLSearchParams(location.search).get('volunteer')) volunteerDialog(); else if (new URLSearchParams(location.search).get('guide') === 'org') openGuide('org'); });
}
if (SB && $('guide')) {
  /* Organiser guide "Add my event" uses the form once signed in. */
  $('guide').addEventListener('click', ev => { const a = ev.target.closest('a.gbtn'); if (a && me && a.href.startsWith('mailto:') && /New%20listing/.test(a.href)) { ev.preventDefault(); addEventDialog(); } });
}

start();
}
