/* Team page (v0.18). Each person sees only what their active role covers: the database refuses everything else. */
{
/* Refuse to run inside another site's frame (clickjacking). GitHub Pages cannot send a frame-ancestors header, so this guard does the job. */
if (window.top !== window.self) { try { window.top.location.replace(window.location.href); } catch (e) { /* sandboxed */ } document.documentElement.textContent = ''; throw new Error('Forefoot will not run inside another site'); }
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
let LEVEL = 0, MYROLES = [];
const LV = {owner: 4, admin: 3, moderator: 2, editor: 1};
async function load() {
  const box = $('panes'); box.replaceChildren(el('p', '', 'Loading...'));
  const [claims, reqs, links, owned, log] = await Promise.all([
    SB.from('claims').select('*, events(data,site)').eq('status', 'pending').order('created_at'),
    SB.from('requests').select('*, events(data,site)').eq('status', 'pending').order('created_at'),
    SB.from('events').select('id,site,data,pending_link,pending_link_at').not('pending_link', 'is', null),
    SB.from('events').select('id,site,data,owner_name,owner_colour,verified_at').not('owner_id', 'is', null),
    SB.from('audit_log').select('at,action,event_id,detail').order('at', {ascending: false}).limit(40)]);
  box.replaceChildren();
  try {
    const ib = (await SB.rpc('team_inbox')).data || {};
    const sum = el('section', 'apane'); sum.append(el('h2', '', 'Waiting for the team'),
      el('p', '', `Claims ${ib.claims || 0}, requests ${ib.requests || 0}, member posts ${ib.posts || 0}, volunteers ${ib.volunteers || 0}. The team rules promise a reply within 7 days.`),
      el('p', 'small', 'You see only what your role covers. A weekly report and any usage alerts go to the owner by email.'));
    box.append(sum);
  } catch (e) { /* summary is optional */ }
  const sec = (h, n) => { const s = el('section', 'apane'); s.append(el('h2', '', `${h} (${n})`)); box.append(s); return s; };
  if (LEVEL >= 3) teamSection(box);
  const s1 = LEVEL >= 3 ? sec('Claims waiting', (claims.data || []).length) : el('div');
  const host = u => { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch (e) { return ''; } };
  const SOCIAL = /^(instagram\.com|facebook\.com|tiktok\.com|meetup\.com|eventbrite\.co\.uk|eventbrite\.com|strava\.com|linktr\.ee|x\.com|youtube\.com)$/;
  const handle = u => { try { const x = new URL(u); return SOCIAL.test(host(u)) ? host(u) + '/' + (x.pathname.split('/').filter(Boolean)[0] || '').toLowerCase() : host(u); } catch (e) { return ''; } };
  const claimFlags = c => {
    const d = (c.events && c.events.data) || {}, f = [];
    const known = [d.link, d.strava, ...((d.source || '').match(/https:\/\/[^\s,;)]+/g) || [])].filter(Boolean).map(handle);
    const proof = handle(c.proof_url || '');
    if (!known.length) f.push('The listing has no official link on record, so there is nothing independent to check this proof against. Find the organiser\'s real account yourself before approving.');
    else if (proof && !known.includes(proof)) f.push(`The proof link (${proof}) is not one of the listing's recorded channels (${[...new Set(known)].join(', ')}). Scammers often use a look-alike account. Ask for the code on a recorded channel.`);
    const rivals = (claims.data || []).filter(x => x.event_id === c.event_id && x.id !== c.id).length;
    if (rivals) f.push(`${rivals} other claim(s) are waiting for this same listing. Decide them together; never approve the first one by default.`);
    const lo = (d.organiser || '').toLowerCase(), co = (c.organiser_name || '').toLowerCase();
    if (lo && co && !lo.includes(co) && !co.includes(lo)) f.push(`They call the organiser "${c.organiser_name}", but the listing says "${d.organiser}". The same venue can host different organisers: check they run this session, not just the venue.`);
    if (c.verify_method === 'other') f.push('They chose "other" as the way to confirm. Ask for a code on a recorded channel or an email from the domain on record.');
    if (c.verify_method === 'email_from_domain' && !known.some(k => !SOCIAL.test(k.split('/')[0]))) f.push('They chose email from their domain, but the listing has no website domain on record to match.');
    return f;
  };
  (claims.data || []).forEach(c => {
    const flags = claimFlags(c);
    const colour = el('select'); ['c1','c2','c3','c4','c5','c6','c7','c8'].forEach((v, i) => colour.append(new Option('Colour ' + (i + 1), v)));
    const note = el('input'); note.placeholder = 'Note (optional, kept in the log)'; note.maxLength = 300;
    s1.append(card([el('h3', '', `${title(c)} [${c.events ? c.events.site : ''}]`), kv('Code', c.code), kv('Full name', c.full_name), kv('Organiser', c.organiser_name),
      kv('Role', c.role), kv('Link to event', c.relation), link(c.proof_url), kv('How to confirm', c.verify_method), kv('Social', c.social_url), kv('Phone', c.contact_phone),
      kv('Message', c.message), kv('Sent', when(c.created_at)), kv('Notice seen', c.consent_version),
      ...flags.map(t => el('p', 'claimflag', 'Warning: ' + t)),
      el('p', 'small', 'Standard: approve only when ' + c.code + ' appears on a channel the listing already names (its website, Instagram or event page as recorded before this claim), or an email arrives from the domain on record. A channel the claimant supplies is not proof. Being the venue is not proof of running the session. Never rely on the email address they wrote from. If unsure, reject with a note and ask them to try again.'),
      colour, note, btn('Approve and hand over', () => act(SB.rpc('approve_claim', {p_claim: c.id, p_colour: colour.value, p_note: note.value || null}), 'Claim approved.'), 'ok'),
      btn('Reject', () => act(SB.rpc('reject_claim', {p_claim: c.id, p_note: note.value || null}), 'Claim rejected.'), 'no')]));
  });
  const s2 = LEVEL >= 2 ? sec('Requests waiting (safety reports first, then fixes, removals, new events)', (reqs.data || []).length) : el('div');
  (reqs.data || []).sort((a, b) => (b.kind === 'safety') - (a.kind === 'safety')).forEach(r => {
    const note = el('input'); note.placeholder = 'Note (optional)'; note.maxLength = 300;
    const msg = el('pre', 'amsg', r.message);
    s2.append(card([el('h3', '', `${r.kind.toUpperCase()}: ${title(r)}`), kv('Full name', r.full_name), kv('Connection', r.relationship), msg, link(r.evidence_url),
      kv('Sent', when(r.created_at)),
      r.kind === 'volunteer'
        ? el('p', 'small', `Offers to help as ${r.wants_role} on the ${r.site || '?'} site. Inviting sends them the role responsibilities to accept; nothing is active until they do. Check you know them or their group first.`)
        : el('p', 'small', 'Make the change in events.json (or ask Claude), then mark it done.'),
      r.kind === 'volunteer' && LEVEL >= 3 ? btn(`Invite as ${r.wants_role}`, () => act(SB.rpc('invite_volunteer', {p_request: r.id}), 'Invitation sent. They will get an email.'), 'ok') : el('span'),
      note,
      btn('Mark done', () => act(SB.rpc('decide_request', {p_request: r.id, p_status: 'done', p_note: note.value || null}), 'Marked done.'), 'ok'),
      btn('Reject', () => act(SB.rpc('decide_request', {p_request: r.id, p_status: 'rejected', p_note: note.value || null}), 'Rejected.'), 'no')]));
  });
  const posts = await SB.from('posts').select('id,event_id,url,caption,created_at,events(data,site)').eq('status', 'pending').order('created_at');
  const sp = LEVEL >= 2 ? sec('Member posts waiting', (posts.data || []).length) : el('div');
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
  const st = LEVEL >= 2 ? sec('Top voted member posts (for features and prizes)', top.length) : el('div');
  top.forEach(p => { const {t} = score(p.id); st.append(card([el('h3', '', `${title(p)} [${p.events ? p.events.site : ''}]${p.featured ? ' · featured' : ''}`), link(p.url),
    kv('Votes', `Like ${t.likes} · Meh ${t.mehs} · No ${t.nos}`),
    btn(p.featured ? 'Unfeature' : 'Feature', () => act(SB.rpc('moderate_post', {p_post: p.id, p_status: 'live', p_featured: !p.featured}), 'Updated.'), 'ok'),
    p.events ? btn('Make pick of the week', () => pickIt(p.events.site, 'post', String(p.id)), 'ok') : el('span'),
    btn('Hide', () => act(SB.rpc('moderate_post', {p_post: p.id, p_status: 'hidden', p_featured: false}), 'Post hidden.'), 'no')])); });
  const evs = await SB.from('events').select('id,site,data').eq('status', 'live');
  const te = (await SB.rpc('vote_totals', {p_type: 'event', p_ids: (evs.data || []).map(e => e.id)})).data || [];
  const sv = LEVEL >= 2 ? sec('Listings by votes', te.length) : el('div');
  te.map(t => ({t, e: (evs.data || []).find(e => e.id === t.target_id)})).sort((a, b) => (b.t.likes - b.t.nos) - (a.t.likes - a.t.nos))
    .forEach(({t, e}) => sv.append(card([el('h3', '', `${e ? e.data.title : t.target_id} [${e ? e.site : ''}]`), kv('Votes', `Like ${t.likes} · Meh ${t.mehs} · No ${t.nos}`),
      e ? btn('Make pick of the week', () => pickIt(e.site, 'event', e.id), 'ok') : el('span')])));
  if (LEVEL >= 2) {
    const sk = sec('Pick of the week', 2);
    sk.append(el('p', 'small', 'Shown at the top of each calendar. If the team picks nothing, the listing or post with the most likes this week (at least 3) is shown. Choose from "Listings by votes" or "Top voted member posts", or pick any listing below.'));
    for (const site of ['dance', 'run']) {
      const cur = await SB.rpc('current_pick', {p_site: site});
      const c = cur.data;
      const name = !c ? 'none yet' : c.kind === 'event' ? ((evs.data || []).find(x => x.id === c.target_id) || {data: {title: c.target_id}}).data.title : 'member post ' + c.target_id;
      const sel = el('select'); (evs.data || []).filter(x => x.site === site).forEach(x => { const o = el('option', '', x.data.title || x.id); o.value = x.id; sel.append(o); });
      sk.append(card([el('h3', '', `${site}: ${name}`), kv('Chosen by', !c ? '-' : c.source === 'team' ? 'the team' : 'member votes'), c && c.note ? kv('Note', c.note) : el('span'),
        sel, btn('Pick this listing', () => pickIt(site, 'event', sel.value), 'ok'),
        c && c.source === 'team' ? btn('Clear the team pick', () => act(SB.rpc('clear_pick', {p_site: site}), 'Team pick cleared.'), 'no') : el('span')]));
    }
  }
  const s3 = sec('Booking links waiting for a check', (links.data || []).length);
  (links.data || []).forEach(e => s3.append(card([el('h3', '', e.data.title || e.id), kv('Current link', e.data.link), link(e.pending_link), kv('Asked', when(e.pending_link_at)),
    btn('Apply new link', () => act(SB.rpc('decide_link', {p_event: e.id, p_apply: true}), 'Link applied.'), 'ok'),
    btn('Discard', () => act(SB.rpc('decide_link', {p_event: e.id, p_apply: false}), 'Link discarded.'), 'no')])));
  const s4 = LEVEL >= 3 ? sec('Owned listings', (owned.data || []).length) : el('div');
  (owned.data || []).forEach(e => s4.append(card([el('h3', '', `${e.data.title || e.id} [${e.site}]`), kv('Owner', e.owner_name), kv('Verified', when(e.verified_at)),
    btn('Remove ownership', () => { if (window.prompt('Type REMOVE to take ownership away from ' + e.owner_name) === 'REMOVE') return act(SB.rpc('release_listing', {p_event: e.id}), 'Ownership removed.'); }, 'no')])));
  const s5 = LEVEL >= 3 ? sec('Change log (latest 40)', (log.data || []).length) : el('div');
  const ul = el('ul', 'alog'); (log.data || []).forEach(l => ul.append(el('li', '', `${when(l.at)} · ${l.action} · ${l.event_id || ''}`))); s5.append(ul);
  const s6 = LEVEL >= 3 ? sec('Housekeeping', 1) : el('div');
  s6.append(el('p', '', 'Deletes rejected claims and closed requests decided more than 12 months ago, as the privacy notice promises.'),
    btn('Run 12-month clean-up', () => act(SB.rpc('purge_closed', {p_months: 12}), 'Clean-up done.'), 'no'));
}
function pickIt(site, kind, id) {
  const note = window.prompt('Optional short note shown with the pick (up to 200 characters), or leave empty:', '');
  if (note === null) return;
  return act(SB.rpc('set_pick', {p_site: site, p_kind: kind, p_target: id, p_note: note.slice(0, 200)}), 'Pick of the week set. It shows on the calendar now.');
}
async function teamSection(box) {
  const s = el('section', 'apane'); s.append(el('h2', '', 'Team and roles'));
  s.append(el('p', 'small', 'Owner: everything, including giving any role. Admin: claims, ownership, the log, clean-up, and giving moderator or editor roles. Moderator: member posts, reports and requests. Editor: listing details and booking links. Each role can cover one site or all sites. People must sign in once before you can add them. A role stays inactive until the person accepts the role responsibilities (roles.html); both of you get an email record.'));
  const list = el('ul', 'alog'); s.append(list);
  const r = await SB.rpc('list_staff');
  (r.data || []).forEach(m => { const li = el('li', '', `${m.email} · ${m.role} · ${m.scope} · ${m.status === 'active' ? 'accepted ' + (m.terms_version || '') + ' ' + when(m.accepted_at) : 'invited, not yet accepted'} `);
    li.append(btn('Remove', () => { if (window.prompt('Type REMOVE to take the ' + m.role + ' role from ' + m.email) === 'REMOVE') return act(SB.rpc('revoke_role', {p_email: m.email, p_scope: m.scope}), 'Role removed.'); }, 'no')); list.append(li); });
  const email = el('input'); email.type = 'email'; email.placeholder = 'Their sign-in email'; email.maxLength = 200;
  const role = el('select'); ['editor', 'moderator', 'admin', 'owner'].forEach(x => role.append(new Option(x, x)));
  const scope = el('select'); [['all', 'All sites'], ['dance', 'Dance'], ['run', 'Run'], ['gr8pub', 'Be.Gr8.pub']].forEach(([v, t]) => scope.append(new Option(t, v)));
  s.append(card([el('h3', '', 'Give a role'), email, role, scope, btn('Invite to role', () => act(SB.rpc('grant_role', {p_email: email.value, p_role: role.value, p_scope: scope.value}), 'Invitation sent. The role becomes active when they accept it.'), 'ok')]));
  box.prepend(s);
}
async function boot() {
  const {data} = await SB.auth.getSession();
  if (!data.session) {
    $('signout').hidden = true;
    const box = el('section', 'apane');
    const email = el('input'); email.type = 'email'; email.autocomplete = 'email'; email.placeholder = 'you@example.com'; email.maxLength = 200;
    const go = el('button', 'gbtn', 'Email me a sign-in link'); go.type = 'button';
    const out = el('p', 'small'); out.setAttribute('aria-live', 'polite');
    go.addEventListener('click', async () => {
      const v = email.value.trim(); if (!/^\S+@\S+\.\S+$/.test(v)) { out.textContent = 'Please enter your email address.'; return; }
      go.disabled = true; out.textContent = 'Sending...';
      const {error} = await SB.auth.signInWithOtp({email: v, options: {emailRedirectTo: location.origin + location.pathname, shouldCreateUser: false}});
      go.disabled = false;
      out.textContent = error ? 'That did not work. Use the email your team role was given to, or sign in on the main page first.' : `Check ${v} for the link. If it opens the main page instead, press the Team button there.`;
    });
    const lab = el('label', 'ff'); lab.append(el('span', '', 'Your email'), email);
    box.append(el('h2', '', 'Team sign-in'), el('p', '', 'For moderators, editors, admins and the owner. We email you a link; no password.'), lab, go, out,
      el('p', 'small', 'No team role yet? Anyone can offer to help from the main page ("Offer to help").'));
    $('panes').replaceChildren(box); return;
  }
  const st = await SB.rpc('my_staff'); MYROLES = st.data || [];
  LEVEL = Math.max(0, ...MYROLES.filter(r => r.status === 'active').map(r => LV[r.role] || 0));
  $('who').textContent = 'Signed in as ' + data.session.user.email + (MYROLES.length ? ' (' + MYROLES.map(r => r.role + ', ' + r.scope).join('; ') + ')' : '');
  if (!LEVEL) { $('panes').replaceChildren(el('p', '', MYROLES.length ? 'Your role is waiting for you to accept it. Go back to the main page while signed in to read and accept it.' : 'This account has no team role.')); return; }
  load();
}
$('signout').addEventListener('click', async () => { await SB.auth.signOut(); location.href = './'; });
boot();
}
