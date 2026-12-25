// Weekly usage report and daily alerts for Forefoot, emailed to the owner.
// Called by the database scheduler. Safe to call by anyone: it sends at most one weekly report every 6 days
// and at most one alert a day, and alerts only when a limit or a waiting item needs attention.
import { createClient } from 'npm:@supabase/supabase-js@2';

const TO = ['clubs@forefoot.org'];
const FROM = 'Forefoot reports <no-reply@contact.forefoot.org>';
// Free plan limits, read 25 Dec 2026 from supabase.com/pricing and resend.com/pricing. Re-check if plans change.
const LIMITS = { dbBytes: 500 * 1024 * 1024, mau: 50000, emailsDay: 100, emailsMonth: 3000 };
const WARN = 0.7, URGENT = 0.9;

function serviceKey(): string | undefined {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  try { const k = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}'); return k.default || Object.values(k)[0] as string; } catch { return undefined; }
}
const pct = (a: number, b: number) => Math.round((a / b) * 1000) / 10;
const mb = (b: number) => (b / 1024 / 1024).toFixed(1) + ' MB';

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return new Response('method', { status: 405 });
  let mode = 'daily';
  try { const b = await req.json(); if (b && b.mode === 'weekly') mode = 'weekly'; } catch { /* default daily */ }
  const key = Deno.env.get('RESEND_API_KEY'); const sk = serviceKey();
  if (!key || !sk) return new Response('missing key', { status: 503 });
  const db = createClient(Deno.env.get('SUPABASE_URL')!, sk, { auth: { persistSession: false, autoRefreshToken: false } });

  const kind = mode === 'weekly' ? 'weekly' : 'alert';
  const since = new Date(Date.now() - (mode === 'weekly' ? 6 : 0.83) * 86400000).toISOString();
  const { data: recent } = await db.from('usage_reports').select('id').eq('kind', kind).gt('sent_at', since).limit(1);
  if (recent && recent.length) return new Response('already sent', { status: 200 });

  const { data: s, error } = await db.rpc('usage_stats');
  if (error || !s) return new Response('stats: ' + (error && error.message), { status: 500 });

  const emailsDay = (s.signin_emails_24h_min || 0) + (s.record_emails_24h || 0);
  const checks = [
    { name: 'Database size', used: s.db_bytes, limit: LIMITS.dbBytes, show: `${mb(s.db_bytes)} of ${mb(LIMITS.dbBytes)}` },
    { name: 'Active accounts (30 days, near the monthly active limit)', used: s.active_30d, limit: LIMITS.mau, show: `${s.active_30d} of ${LIMITS.mau}` },
    { name: 'Emails in the last 24 hours (lower estimate)', used: emailsDay, limit: LIMITS.emailsDay, show: `${emailsDay} of ${LIMITS.emailsDay} a day` },
    { name: 'Record emails in the last 30 days (sign-in emails not counted)', used: s.record_emails_30d, limit: LIMITS.emailsMonth, show: `${s.record_emails_30d} of ${LIMITS.emailsMonth} a month` }
  ];
  const flags: string[] = [];
  for (const c of checks) {
    const r = c.used / c.limit;
    if (r >= URGENT) flags.push(`URGENT: ${c.name} at ${pct(c.used, c.limit)}% (${c.show})`);
    else if (r >= WARN) flags.push(`Warning: ${c.name} at ${pct(c.used, c.limit)}% (${c.show})`);
  }
  const od = s.overdue_7d || {};
  const overdue = (od.claims || 0) + (od.requests || 0) + (od.posts || 0);
  if (overdue) flags.push(`Waiting more than 7 days: ${od.claims || 0} claims, ${od.requests || 0} requests, ${od.posts || 0} posts. The team rules promise a reply within 7 days.`);
  if (s.cron_failures_7d) flags.push(`${s.cron_failures_7d} scheduled job runs failed this week. Check Integrations, Cron in Supabase.`);

  if (mode === 'daily' && !flags.length) return new Response('nothing to report', { status: 200 });

  const p = s.pending || {}, w = s.week || {};
  const team = Object.entries(s.team || {}).map(([k, v]) => `  ${k}: ${v}`).join('\n') || '  none';
  const lines = [
    mode === 'weekly' ? 'Forefoot weekly report' : 'Forefoot alert',
    `As of ${new Date(s.at).toUTCString()}`, '',
    flags.length ? 'Needs attention:\n' + flags.map(f => '  ' + f).join('\n') : 'Needs attention: nothing.', '',
    'Limits (free plans):', ...checks.map(c => `  ${c.name}: ${c.show} (${pct(c.used, c.limit)}%)`), '',
    'Accounts:', `  Total: ${s.users_total}`, `  New this week: ${s.users_new_7d}`, `  Signed in within 30 days: ${s.active_30d}`, '',
    'This week:', `  Claims ${w.claims || 0}, requests ${w.requests || 0}, posts ${w.posts || 0}, votes ${w.votes || 0}, team role changes ${w.role_events || 0}`, '',
    'Waiting now:', `  Claims ${p.claims || 0}, requests ${p.requests || 0}, posts ${p.posts || 0}, volunteers ${p.volunteers || 0}`, '',
    'Listings:', `  In the database: ${s.listings_db}, owned by an organiser: ${s.listings_owned}`, '',
    'Team:', team, '',
    'Not counted here (check the Supabase and Resend dashboards): data transfer (5 GB a month free), function calls (500,000 a month free), and exact email totals.',
    'Free Supabase projects pause after a week without enough database activity. The daily check and nightly backup should keep it awake, but watch for a warning email from Supabase.',
    '', 'Team page: https://dance.forefoot.org/admin.html'
  ];
  const subject = mode === 'weekly' ? `Forefoot weekly report${flags.length ? ' (' + flags.length + ' to check)' : ''}` : `Forefoot alert: ${flags.length} to check`;
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM, to: TO, subject, text: lines.join('\n') })
  });
  if (!r.ok) { console.log('resend', r.status, (await r.text()).slice(0, 300)); return new Response('send failed', { status: 502 }); }
  await db.from('usage_reports').insert({ kind, body: { flags, stats: s } });
  return new Response('sent', { status: 200 });
});
