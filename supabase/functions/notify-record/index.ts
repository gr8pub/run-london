// Emails a plain-text record of each new claim, request or team-role event.
// Called by database triggers with only {table, id}. It reads the row itself with the service key,
// sends once, and stamps notified_at only after the records-inbox copy is accepted.
import { createClient } from 'npm:@supabase/supabase-js@2';

const RECORDS: Record<string, string[]> = {
  dance: ['gdpr_dance@forefoot.org'], run: ['gdpr_run@forefoot.org'],
  all: ['gdpr_dance@forefoot.org', 'gdpr_run@forefoot.org'], gr8pub: ['gdpr_dance@forefoot.org', 'gdpr_run@forefoot.org']
};
const FROM = 'Forefoot records <no-reply@contact.forefoot.org>';
const ROLE_TERMS_URL = 'https://dance.forefoot.org/roles.html';
const ROLE_SUMMARY: Record<string, string> = {
  owner: 'Everything, including giving any role, and legal responsibility for the sites.',
  admin: 'Check claims against the listing\'s own source, handle ownership and disputes, read the change log, run the 12-month clean-up, and appoint moderators and editors.',
  moderator: 'Check member posts, reports and requests within 7 days; hide anything showing children, shared without consent, illegal or harmful; pass anything illegal to the owner at once.',
  editor: 'Keep listing details accurate from the organiser\'s own sources, and check booking links before applying them.'
};

function serviceKey(): string | undefined {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  try { const k = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}'); return k.default || Object.values(k)[0] as string; } catch { return undefined; }
}

async function send(key: string, to: string[], subject: string, text: string) {
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM, to, subject: subject.slice(0, 180), text, reply_to: 'clubs@forefoot.org' })
  });
  if (!r.ok) console.log('resend error', r.status, (await r.text()).slice(0, 300));
  return r.ok;
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return new Response('method', { status: 405 });
  let body: { table?: string; id?: number };
  try { body = await req.json(); } catch { return new Response('bad json', { status: 400 }); }
  const table = body.table;
  if (!['claims', 'requests', 'role_events'].includes(table || '') || !Number.isInteger(body.id)) return new Response('bad input', { status: 400 });
  const key = Deno.env.get('RESEND_API_KEY');
  if (!key) return new Response('no key', { status: 503 });
  const sk = serviceKey();
  if (!sk) return new Response('no service key', { status: 503 });
  const db = createClient(Deno.env.get('SUPABASE_URL')!, sk, { auth: { persistSession: false, autoRefreshToken: false } });

  if (table === 'role_events') {
    const { data: ev, error } = await db.from('role_events').select('*').eq('id', body.id).is('notified_at', null).maybeSingle();
    if (error) { console.log('db error', error.message); return new Response('db: ' + error.message, { status: 500 }); }
    if (!ev) return new Response('nothing to send', { status: 200 });
    const when = new Date(ev.created_at).toUTCString();
    const site = ev.scope === 'all' ? 'all Forefoot sites' : ev.scope;
    const lines: string[] = [];
    let subject = '';
    if (ev.kind === 'invited') {
      subject = `You've been invited to the Forefoot team as ${ev.role} (${site})`;
      lines.push(`Hello,`, '', `You've been invited to help run Forefoot as ${ev.role} for ${site}.`, '',
        `What the role involves: ${ROLE_SUMMARY[ev.role] || ''}`, '',
        `To accept, sign in on https://dance.forefoot.org/ or https://run.forefoot.org/ with this email address. You'll be shown the role responsibilities to read and accept. The role only becomes active once you accept. You can also decline.`, '',
        `Full role responsibilities: ${ROLE_TERMS_URL}`, '', `If you weren't expecting this, you can ignore this email or reply to say so.`);
    } else if (ev.kind === 'accepted') {
      subject = `Your Forefoot role record: ${ev.role} (${site}) accepted`;
      lines.push(`This is your record that you accepted a Forefoot team role.`, '',
        `Role: ${ev.role}`, `Covers: ${site}`, `Accepted: ${when}`, `Account: ${ev.email}`, `Responsibilities version: ${ev.terms_version}`, '',
        `What you agreed to: ${ROLE_SUMMARY[ev.role] || ''} Plus the shared rules for every role: act fairly and declare any conflict of interest; keep personal data confidential and use it only for the role; never share your sign-in; report any problem or data breach to the owner within 24 hours; follow the privacy notice and takedown rules; accept that your actions are logged; and step down or be removed at any time.`, '',
        `Full text of the version you accepted: ${ROLE_TERMS_URL}`, '', `Keep this email. To step down, reply to this email or use Your account on the site.`);
    } else {
      subject = `Forefoot role ${ev.kind}: ${ev.role} (${site})`;
      lines.push(`Record of a Forefoot team role change.`, '', `Change: ${ev.kind}`, `Role: ${ev.role}`, `Covers: ${site}`, `Account: ${ev.email}`, `When: ${when}`);
    }
    lines.push('', 'Forefoot, clubs@forefoot.org');
    const ok1 = await send(key, [ev.email], subject, lines.join('\n'));
    const ok2 = await send(key, RECORDS[ev.scope] || RECORDS.all, `[record] ${subject}${ok1 ? '' : ' (PERSON COPY FAILED, resend by hand)'}`, ['Copy for the records inbox.', ok1 ? '' : 'The copy to the person was NOT accepted by the mail service. Send it to them by hand.', '', ...lines].join('\n'));
    if (!ok2) return new Response('record copy failed', { status: 502 });
    await db.from('role_events').update({ notified_at: new Date().toISOString() }).eq('id', ev.id);
    return new Response(ok1 ? 'sent' : 'record sent, person copy failed', { status: 200 });
  }

  const { data: row, error } = await db.from(table!).select('*').eq('id', body.id).is('notified_at', null).maybeSingle();
  if (error) { console.log('db error', error.message); return new Response('db: ' + error.message, { status: 500 }); }
  if (!row) return new Response('nothing to send', { status: 200 });
  let ev: { site?: string; data?: { title?: string } } | null = null;
  if (row.event_id) { const r = await db.from('events').select('site,data').eq('id', row.event_id).maybeSingle(); ev = r.data; }
  const { data: user } = await db.auth.admin.getUserById(row.user_id);
  const site = (ev && ev.site) || row.site || 'all';
  const title = (ev && ev.data && ev.data.title) || row.event_id || 'New listing';
  const skip = new Set(['notified_at']);
  const lines = [
    `Record copy for ${table === 'claims' ? 'a claim' : 'a request'} on the ${site} site.`,
    `Listing: ${title}`,
    `Signed-in email: ${(user && user.user && user.user.email) || 'unknown'}`,
    '',
    ...Object.entries(row).filter(([k]) => !skip.has(k)).map(([k, v]) => `${k}: ${v === null || v === '' ? '-' : typeof v === 'object' ? JSON.stringify(v) : String(v)}`),
    '',
    'Kept as a backup record under the Forefoot privacy notice. Delete this email when the database record is deleted (12 months after a decision).'
  ];
  const ok = await send(key, RECORDS[site] || RECORDS.all, `[Forefoot ${site}] ${table === 'claims' ? 'Claim ' + row.code : 'Request ' + row.kind}: ${title}`, lines.join('\n'));
  if (!ok) return new Response('send failed', { status: 502 });
  await db.from(table!).update({ notified_at: new Date().toISOString() }).eq('id', row.id);
  return new Response('sent', { status: 200 });
});
