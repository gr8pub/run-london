/* Admin page (v0.14). Only accounts listed in public.admins see anything: the database refuses everyone else. */
{
const SITE = window.SITE || {};
const $ = id => document.getElementById(id);
const el = (t, c, x) => { const n = document.createElement(t); if (c) n.className = c; if (x != null) n.textContent = x; return n; };
const SB = window.supabase.createClient(SITE.supabaseUrl, SITE.supabaseKey, {auth: {flowType: 'implicit', persistSession: true, detectSessionInUrl: true}});
const when = s => s ? new Date(s).toLocaleString('en-GB', {dateStyle: 'medium', timeStyle: 'short'}) : '';
const title = r => (r.events && r.events.data && r.events.data.title) || r.event_id || 'New listing';
function card(lines) { const c = el('div', 'acard'); lines.forEach(l => c.append(l)); return c; }
function kv(k, v) { const p = el('p'); p.append(el('b', '', k + ': '), document.createTextNode(v == null || v === '' ? '-' : String(v))); return p; }
function link(u) { const p = el('p'); p.append(el('b', '', 'Link: ')); if (u && /^https:\/\//.test(u)) { const a = el('a', '', u); a.href = u; a.target = '_blank'; a.rel = 'noopener noreferrer'; p.append(a); } else p.append('-'); return p; }
function btn(text, fn, cls) { const b = el('button', cls || '', text); b.type = 'button'; b.addEventListener('click', async () => { b.disabled = true; try { await fn(); } finally { b.disabled = false; } }); return b; }
async function act(p, okMsg) { const {error} = await p; $('msg').textContent = error ? 'Failed: ' + error.message : okMsg; if (!error) load(); }
async function load() {
  const box = $('panes'); box.replaceChildren(el('p', '', 'Loading...'));
  const [claims, reqs, links, owned, log] = await Promise.all([
    SB.from('claims').select('*, events(data,site)').eq('status', 'pending').order('created_at'),
    SB.from('requests').select('*, events(data,site)').eq('status', 'pending').order('created_at'),
    SB.from('events').select('id,site,data,pending_link,pending_link_at').not('pending_link', 'is', null),
    SB.from('events').select('id,site,data,owner_name,owner_colour,verified_at').not('owner_id', 'is', null),
    SB.from('audit_log').select('at,action,event_id,detail').order('at', {ascending: false}).limit(40)]);
  box.replaceChildren();
  const sec = (h, n) => { const s = el('section', 'apane'); s.append(el('h2', '', `${h} (${n})`)); box.append(s); return s; };
  const s1 = sec('Claims waiting', (claims.data || []).length);
  (claims.data || []).forEach(c => {
    const colour = el('select'); ['c1','c2','c3','c4','c5','c6','c7','c8'].forEach((v, i) => colour.append(new Option('Colour ' + (i + 1), v)));
    const note = el('input'); note.placeholder = 'Note (optional, kept in the log)'; note.maxLength = 300;
    s1.append(card([el('h3', '', `${title(c)} [${c.events ? c.events.site : ''}]`), kv('Code', c.code), kv('Full name', c.full_name), kv('Organiser', c.organiser_name),
      kv('Role', c.role), kv('Link to event', c.relation), link(c.proof_url), kv('How to confirm', c.verify_method), kv('Social', c.social_url), kv('Phone', c.contact_phone),
      kv('Message', c.message), kv('Sent', when(c.created_at)), kv('Notice seen', c.consent_version),
      el('p', 'small', 'Check: open the proof link and the listing\'s own source. For a code, look for ' + c.code + ' on the official account. Never rely on the email address they wrote from.'),
      colour, note, btn('Approve and hand over', () => act(SB.rpc('approve_claim', {p_claim: c.id, p_colour: colour.value, p_note: note.value || null}), 'Claim approved.'), 'ok'),
      btn('Reject', () => act(SB.rpc('reject_claim', {p_claim: c.id, p_note: note.value || null}), 'Claim rejected.'), 'no')]));
  });
  const s2 = sec('Requests waiting (fixes, removals, new events)', (reqs.data || []).length);
  (reqs.data || []).forEach(r => {
    const note = el('input'); note.placeholder = 'Note (optional)'; note.maxLength = 300;
    const msg = el('pre', 'amsg', r.message);
    s2.append(card([el('h3', '', `${r.kind.toUpperCase()}: ${title(r)}`), kv('Full name', r.full_name), kv('Connection', r.relationship), msg, link(r.evidence_url),
      kv('Sent', when(r.created_at)), el('p', 'small', 'Make the change in events.json (or ask Claude), then mark it done.'), note,
      btn('Mark done', () => act(SB.rpc('decide_request', {p_request: r.id, p_status: 'done', p_note: note.value || null}), 'Marked done.'), 'ok'),
      btn('Reject', () => act(SB.rpc('decide_request', {p_request: r.id, p_status: 'rejected', p_note: note.value || null}), 'Rejected.'), 'no')]));
  });
  const posts = await SB.from('posts').select('id,event_id,url,caption,created_at,events(data,site)').eq('status', 'pending').order('created_at');
  const sp = sec('Member posts waiting', (posts.data || []).length);
  (posts.data || []).forEach(p => sp.append(card([el('h3', '', `${title(p)} [${p.events ? p.events.site : ''}]`), link(p.url), kv('Caption', p.caption), kv('Sent', when(p.created_at)),
    el('p', 'small', 'Open the link. Hide anything showing children, anyone who looks like they did not agree, ads, or anything unrelated to the session.'),
    btn('Approve', () => act(SB.rpc('moderate_post', {p_post: p.id, p_status: 'live', p_featured: false}), 'Post approved.'), 'ok'),
    btn('Approve and feature', () => act(SB.rpc('moderate_post', {p_post: p.id, p_status: 'live', p_featured: true}), 'Post approved and featured.'), 'ok'),
    btn('Hide', () => act(SB.rpc('moderate_post', {p_post: p.id, p_status: 'hidden', p_featured: false}), 'Post hidden.'), 'no')])));
  const livePosts = await SB.from('posts').select('id,event_id,url,caption,featured,events(data,site)').eq('status', 'live').limit(500);
  const lp = livePosts.data || [];
  const tp = lp.length ? (await SB.rpc('vote_totals', {p_type: 'post', p_ids: lp.map(x => String(x.id))})).data || [] : [];
  const tmap = {}; tp.forEach(t => tmap[t.target_id] = t);
  const score = id => { const t = tmap[String(id)] || {likes: 0, mehs: 0, nos: 0}; return {t, s: t.likes - t.nos}; };
  const top = lp.slice().sort((a, b) => score(b.id).s - score(a.id).s).slice(0, 20);
  const st = sec('Top voted member posts (for features and prizes)', top.length);
  top.forEach(p => { const {t} = score(p.id); st.append(card([el('h3', '', `${title(p)} [${p.events ? p.events.site : ''}]${p.featured ? ' · featured' : ''}`), link(p.url),
    kv('Votes', `Like ${t.likes} · Meh ${t.mehs} · No ${t.nos}`),
    btn(p.featured ? 'Unfeature' : 'Feature', () => act(SB.rpc('moderate_post', {p_post: p.id, p_status: 'live', p_featured: !p.featured}), 'Updated.'), 'ok'),
    btn('Hide', () => act(SB.rpc('moderate_post', {p_post: p.id, p_status: 'hidden', p_featured: false}), 'Post hidden.'), 'no')])); });
  const evs = await SB.from('events').select('id,site,data').eq('status', 'live');
  const te = (await SB.rpc('vote_totals', {p_type: 'event', p_ids: (evs.data || []).map(e => e.id)})).data || [];
  const sv = sec('Listings by votes', te.length);
  te.map(t => ({t, e: (evs.data || []).find(e => e.id === t.target_id)})).sort((a, b) => (b.t.likes - b.t.nos) - (a.t.likes - a.t.nos))
    .forEach(({t, e}) => sv.append(card([el('h3', '', `${e ? e.data.title : t.target_id} [${e ? e.site : ''}]`), kv('Votes', `Like ${t.likes} · Meh ${t.mehs} · No ${t.nos}`)])));
  const s3 = sec('Booking links waiting for a check', (links.data || []).length);
  (links.data || []).forEach(e => s3.append(card([el('h3', '', e.data.title || e.id), kv('Current link', e.data.link), link(e.pending_link), kv('Asked', when(e.pending_link_at)),
    btn('Apply new link', () => act(SB.rpc('decide_link', {p_event: e.id, p_apply: true}), 'Link applied.'), 'ok'),
    btn('Discard', () => act(SB.rpc('decide_link', {p_event: e.id, p_apply: false}), 'Link discarded.'), 'no')])));
  const s4 = sec('Owned listings', (owned.data || []).length);
  (owned.data || []).forEach(e => s4.append(card([el('h3', '', `${e.data.title || e.id} [${e.site}]`), kv('Owner', e.owner_name), kv('Verified', when(e.verified_at)),
    btn('Remove ownership', () => { if (window.prompt('Type REMOVE to take ownership away from ' + e.owner_name) === 'REMOVE') return act(SB.rpc('release_listing', {p_event: e.id}), 'Ownership removed.'); }, 'no')])));
  const s5 = sec('Change log (latest 40)', (log.data || []).length);
  const ul = el('ul', 'alog'); (log.data || []).forEach(l => ul.append(el('li', '', `${when(l.at)} · ${l.action} · ${l.event_id || ''}`))); s5.append(ul);
  const s6 = sec('Housekeeping', 1);
  s6.append(el('p', '', 'Deletes rejected claims and closed requests decided more than 12 months ago, as the privacy notice promises.'),
    btn('Run 12-month clean-up', () => act(SB.rpc('purge_closed', {p_months: 12}), 'Clean-up done.'), 'no'));
}
async function boot() {
  const {data} = await SB.auth.getSession();
  if (!data.session) { $('panes').replaceChildren(el('p', '', 'Sign in on the main page first, with the admin email.')); return; }
  const a = await SB.rpc('is_admin');
  $('who').textContent = 'Signed in as ' + data.session.user.email;
  if (a.data !== true) { $('panes').replaceChildren(el('p', '', 'This account is not an admin.')); return; }
  load();
}
$('signout').addEventListener('click', async () => { await SB.auth.signOut(); location.href = './'; });
boot();
}
