/* CORE v0.13 (25 Dec 2026). Identical copy in dance-london and run-london: change both together. Each site sets window.SITE in its config.js. Plain script, no build step, no trackers. */
{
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

function filtered() {
  const w = Number($('when').value), t0 = today();
  const from = w < 0 ? new Date(t0.getTime() + w * DAYMS) : t0;
  const to = w < 0 ? t0 : new Date(t0.getTime() + w * DAYMS);
  const city = $('city').value, savedOnly = $('savedOnly').checked;
  const rows = [];
  for (const ev of EVENTS) {
    if (picked.size && !ev.styles.some(s => picked.has(s))) continue;
    if (savedOnly && !saved.has(ev.id)) continue;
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
const NOTICE = 'privacy-2026-12-24';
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

function card(r) {
  const e = r.ev;
  const o = e.owner && e.owner.verified ? e.owner : null;
  const colour = o && PALETTE.includes(o.colour) ? o.colour : 'c1';
  const time = e.start ? `${esc(e.start)}${e.end ? ' ' + esc(tr('to')) + ' ' + esc(e.end) : ''}` : (e.end ? esc(tr('until', {x: e.end})) : esc(tr('timeNotGiven')));
  const where = [e.venue, e.address, e.postcode].filter(Boolean).map(esc).join(', ') || esc(tr('venueNotGiven'));
  const dayNames = d => new Date(2024, 0, 7 + d).toLocaleDateString(LOCALE, {weekday: 'short'});
  const rec = e.rule ? esc([].concat(e.rule.weekly).length > 1 ? tr('weeklyOn', {x: [].concat(e.rule.weekly).map(dayNames).join(', ')}) : tr('weekly')) : (e.until ? esc(tr('untilDate', {x: parseDay(e.until).toLocaleDateString(LOCALE, {day:'numeric', month:'short'})})) : esc(tr('oneDate')));
  const checks = [...(e.checks || [])]; const m = r.d.getMonth(), dd = r.d.getDate();
  if (e.rule && ((m === 11 && dd >= 24) || (m === 0 && dd <= 1))) checks.unshift(tr('holiday'));
  const mail = SITE.contact ? `<a href="${esc(mailFor(e, !!o))}">${esc(o ? tr('fixRemove') : tr('claim'))}</a>` : '';
  const dist = r.km != null ? `<p class="meta dist">${esc(distText(r.km))}</p>` : '';
  const ch = e.change;
  const changeLine = r.cancelled ? `<p class="chg cancel">${esc(tr('cancelled'))}${ch.note ? ': ' + esc(ch.note) : ''}</p>`
    : ch ? `<p class="chg">${esc(tr('changed'))}${ch.venue ? ' ' + esc(tr('movedTo', {x: ch.venue})) : ''}${ch.note ? ' ' + esc(ch.note) : ''}</p>` : '';
  const collab = (e.collab && e.collab.length) ? `<p class="meta collab">${esc(tr('withX', {x: [].concat(e.collab).join(', ')}))}</p>` : '';
  const kind = e.kind && (SITE.kinds || {})[e.kind] ? `<span class="tag kind">${esc(SITE.kinds[e.kind])}</span>` : '';
  const anchor = r.first ? ` id="ev-${esc(e.id)}"` : '';
  return `<article${anchor} class="ev${o ? ' claimed own-' + colour : ''}${r.cancelled ? ' cancelled' : ''}">
    <h3>${esc(e.title)}</h3>
    ${changeLine}
    ${dist}
    ${ownerLine(e)}
    <p class="meta">${esc(e.organiser)} · ${time} · ${rec}</p>
    ${collab}
    ${e.host ? `<p class="meta">${esc(tr('hostedBy', {x: e.host}))}</p>` : ''}
    <p class="meta">${SITE.placeLabel ? esc(SITE.placeLabel) + ': ' : ''}${where}${e.city && e.city !== (SITE.homeCity || '') ? ' · ' + esc(e.city) : ''}</p>
    ${e.price ? `<p class="meta">${esc(e.price)}</p>` : ''}
    ${(SITE.extra || []).filter(([k]) => e[k]).map(([k, label]) => `<p class="meta">${esc(label)}: ${esc(e[k])}</p>`).join('')}
    ${e.detail ? `<p class="meta">${esc(e.detail)}</p>` : ''}
    <div class="tags">${kind}${e.styles.map(s => `<span class="tag">${esc(STYLES[s] || s)}</span>`).join('')}</div>
    ${mediaBlock(e)}
    ${(e.discounts || []).map(discountLine).join('')}
    ${checks.length ? `<p class="chk">${esc(tr('check', {x: checks.join('; ')}))}</p>` : ''}
    <div class="acts">
      ${e.link ? `<a href="${esc(e.link)}" rel="noopener noreferrer" target="_blank">${esc(tr('organiserPage'))}</a>` : ''}
      ${e.strava && /^https:\/\/(www\.)?strava\.com\//.test(e.strava) ? `<a href="${esc(e.strava)}" rel="noopener noreferrer" target="_blank">${esc(tr('onStrava'))}</a>` : ''}
      ${r.cancelled ? '' : calMenu(e, r.d)}
      ${mail}
      ${wentBlock(e, r)}
      <button type="button" data-save="${esc(e.id)}" class="${saved.has(e.id) ? 'saved' : ''}" aria-pressed="${saved.has(e.id)}">${esc(saved.has(e.id) ? tr('saved') : tr('save'))}</button>
    </div>
  </article>`;
}

function renderList(rows) {
  const seen = new Set(); rows.forEach(r => { r.first = !seen.has(r.ev.id); seen.add(r.ev.id); });
  const st = $('streak'); if (st) st.textContent = streakLine();
  $('count').textContent = rows.length ? (rows.length === 1 ? tr('foundOne') : tr('found', {n: rows.length})) : tr('nothing');
  let html = '', last = '';
  for (const r of rows) {
    const k = ymd(r.d);
    if (k !== last) { html += `<h2 class="day">${esc(fmtDay(r.d))}</h2>`; last = k; }
    html += card(r);
  }
  $('list').innerHTML = html;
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
    tr('calAll', {x: siteUrl()}),
    tr('checkTravel')].filter(Boolean);
}
function calText(ev, t) { return calLines(ev, t).join('\n'); }
const where = ev => [ev.venue, ev.address, ev.postcode, ev.city].filter(Boolean).join(', ');
function googleUrl(ev, day, weekly) {
  const t = times(ev, day);
  const q = new URLSearchParams({action: 'TEMPLATE', text: ev.title, dates: `${stamp(t.s, t.allDay)}/${stamp(t.e, t.allDay)}`, details: calText(ev, t), location: where(ev), ctz: SITE.tz || 'Europe/London'});
  if (weekly) q.set('recur', 'RRULE:FREQ=WEEKLY' + (ev.rule && ev.rule.until ? ';UNTIL=' + ev.rule.until.replace(/-/g, '') : ''));
  return 'https://calendar.google.com/calendar/render?' + q.toString();
}
function outlookUrl(ev, day) {
  const t = times(ev, day);
  const q = new URLSearchParams({path: '/calendar/action/compose', rru: 'addevent', subject: ev.title, startdt: t.allDay ? day : isoLocal(t.s), enddt: t.allDay ? ymd(t.e) : isoLocal(t.e), location: where(ev), body: calText(ev, t)});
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
    lines.push(`DTSTART;TZID=${SITE.tz || 'Europe/London'}:${d}T${t(ev.start)}`);
    if (ev.end && ev.end !== ev.start) {
      /* Ends after midnight: the end falls on the next day. */
      const endDay = ev.end > ev.start ? d : new Date(Date.parse(day + 'T12:00:00Z') + DAYMS).toISOString().slice(0, 10).replace(/-/g, '');
      lines.push(`DTEND;TZID=${SITE.tz || 'Europe/London'}:${endDay}T${t(ev.end)}`);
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
    const tz = SITE.tz || 'Europe/London';
    (ev.changes || []).filter(c => c.cancelled && c.date >= day).forEach(c => {
      lines.push(ev.start ? `EXDATE;TZID=${tz}:${c.date.replace(/-/g, '')}T${t(ev.start)}` : `EXDATE;VALUE=DATE:${c.date.replace(/-/g, '')}`);
    });
  }
  lines.push(`URL:${listingUrl(ev)}`);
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
let renderSeq = 0;
async function render() {
  const seq = ++renderSeq;
  let rows = filtered(), hidden = 0;
  if (near) { const n = await applyNear(rows); if (seq !== renderSeq) return; rows = n.rows; hidden = n.hidden; }
  setTitle();
  renderList(rows);
  $('nearNote').textContent = near ? tr('nearNote', {x: near.label}) + (hidden ? ' ' + (hidden === 1 ? tr('nearHiddenOne') : tr('nearHidden', {n: hidden})) : '') : '';
  if (!$('mapPane').classList.contains('hide') || matchMedia('(min-width:861px)').matches) renderMap(rows).then(() => map && map.invalidateSize());
  store.set(SITE.key + '-ui', {when: $('when').value, city: $('city').value, picked: [...picked]});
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
  if (!$('listPane').classList.contains('hide') || true) { $('listPane').classList.remove('hide'); }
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
  } catch (e) {
    $('count').textContent = tr('loadFail');
    return;
  }
  if (DEMO) { const b = document.createElement('p'); b.className = 'demo'; b.textContent = tr('demoBanner'); $('listPane').prepend(b); }
  addEventListener('hashchange', () => { if ((location.hash === '#demo') !== DEMO) location.reload(); else focusHash(); });
  const ui = store.get(SITE.key + '-ui', {});
  const used = [...new Set(EVENTS.flatMap(e => e.styles))].filter(s => STYLES[s]);
  $('styleChips').innerHTML = used.map(s => `<button type="button" data-style="${esc(s)}" aria-pressed="false">${esc(STYLES[s])}</button>`).join('');
  const cities = [...new Set(EVENTS.flatMap(e => [e.city, ...(e.changes || []).map(c => c.city)]).filter(Boolean))].sort();
  $('city').innerHTML = '<option value="">Everywhere</option>' + cities.map(c => `<option>${esc(c)}</option>`).join('');
  if (ui.when) $('when').value = ui.when;
  if (ui.city && cities.includes(ui.city)) $('city').value = ui.city;
  const qCity = new URLSearchParams(location.search).get('city');
  if (qCity) {
    const hit = cities.find(c => c.toLowerCase() === qCity.trim().toLowerCase());
    if (hit) $('city').value = hit;
    else if ($('near')) { $('near').value = qCity.slice(0, 60); setTimeout(goNear, 0); }
  }
  (ui.picked || []).filter(s => used.includes(s)).forEach(s => picked.add(s));
  document.querySelectorAll('[data-style]').forEach(b => b.setAttribute('aria-pressed', picked.has(b.dataset.style)));
  if (matchMedia('(max-width:860px)').matches) $('mapPane').classList.add('hide');
  render();
  focusHash();
}

document.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.style) {
    const s = b.dataset.style;
    picked.has(s) ? picked.delete(s) : picked.add(s);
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
  try { const p = await resolvePlace(q); if (!p) { $('nearNote').textContent = tr('nearNotFound'); return; } near = p; $('nearClear').hidden = false; $('sortBy').value = 'near'; render(); }
  catch (e) { $('nearNote').textContent = tr('nearOffline'); }
}
function clearNear() { near = null; $('near').value = ''; $('nearClear').hidden = true; $('sortBy').value = 'date'; render(); }
if ($('near')) {
  $('near').addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); goNear(); } });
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

start();
}
