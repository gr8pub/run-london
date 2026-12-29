#!/usr/bin/env python3
"""Build Forefoot club pages ("link in bio" style), a club directory, sitemap.xml, robots.txt and llms.txt.

Run from the site folder:  python3 tools/build_clubs.py
Reads config.js (site, name, domain), events.json and clubs.json (optional extra links and bios per club).
Pages are plain HTML with no scripts, so search engines and AI crawlers can read them as they are.
A GitHub Action reruns this every night so the "next dates" stay current.
"""
import datetime as dt, html, json, os, re, shutil, urllib.parse
from zoneinfo import ZoneInfo

LON = ZoneInfo('Europe/London')
# city -> (time zone, country code, currency). Cities not named here are in the UK.
CITY = {'Amsterdam': ('Europe/Amsterdam', 'NL', 'EUR'), 'Madrid': ('Europe/Madrid', 'ES', 'EUR'), 'Santa Susanna': ('Europe/Madrid', 'ES', 'EUR'), 'Lisbon': ('Europe/Lisbon', 'PT', 'EUR'),
        'Rome': ('Europe/Rome', 'IT', 'EUR'), 'Milan': ('Europe/Rome', 'IT', 'EUR'), 'Vienna': ('Europe/Vienna', 'AT', 'EUR'), 'Stockholm': ('Europe/Stockholm', 'SE', 'SEK'), 'Copenhagen': ('Europe/Copenhagen', 'DK', 'DKK'),
        'Dublin': ('Europe/Dublin', 'IE', 'EUR'), 'New York': ('America/New_York', 'US', 'USD'), 'Dubai': ('Asia/Dubai', 'AE', 'AED'), 'Sydney': ('Australia/Sydney', 'AU', 'AUD'),
        'Melbourne': ('Australia/Melbourne', 'AU', 'AUD'), 'Cape Town': ('Africa/Johannesburg', 'ZA', 'ZAR'),
        'Paris': ('Europe/Paris', 'FR', 'EUR'), 'Berlin': ('Europe/Berlin', 'DE', 'EUR'), 'Hamburg': ('Europe/Berlin', 'DE', 'EUR'), 'Barcelona': ('Europe/Madrid', 'ES', 'EUR'),
        'Helsinki': ('Europe/Helsinki', 'FI', 'EUR'), 'Poznan': ('Europe/Warsaw', 'PL', 'PLN'), 'Yerevan': ('Asia/Yerevan', 'AM', 'AMD'), 'Hong Kong': ('Asia/Hong_Kong', 'HK', 'HKD'),
        'Singapore': ('Asia/Singapore', 'SG', 'SGD'), 'Tokyo': ('Asia/Tokyo', 'JP', 'JPY'), 'Toronto': ('America/Toronto', 'CA', 'CAD'), 'Boston': ('America/New_York', 'US', 'USD'),
        'Miami': ('America/New_York', 'US', 'USD'), 'Chicago': ('America/Chicago', 'US', 'USD'), 'Austin': ('America/Chicago', 'US', 'USD'), 'Los Angeles': ('America/Los_Angeles', 'US', 'USD')}
def city_info(ev): return CITY.get(ev.get('city') or 'London', ('Europe/London', 'GB', 'GBP'))
def tz_of(ev): return ev.get('tz') or city_info(ev)[0]
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
cfg = open(os.path.join(ROOT, 'config.js'), encoding='utf-8').read()
SITE = re.search(r"site:\s*'([a-z]+)'", cfg).group(1)
NAME = re.search(r"name:\s*'([^']+)'", cfg).group(1)
DOMAIN = open(os.path.join(ROOT, 'CNAME')).read().strip()
BASE = f'https://{DOMAIN}'
STYLES = dict(re.findall(r"'?([a-z0-9-]+)'?:\s*'([^']+)'", re.search(r"styles:\s*\{(.*?)\}", cfg, re.S).group(1)))
events = json.load(open(os.path.join(ROOT, 'events.json'), encoding='utf-8'))
extra = {}
if os.path.exists(os.path.join(ROOT, 'clubs.json')):
    extra = json.load(open(os.path.join(ROOT, 'clubs.json'), encoding='utf-8'))

# Clubs' own edits (bio and links saved from "Your account"), read from the public club_profiles table.
# They win over clubs.json. If the database can't be reached, the build carries on without them.
def load_profiles():
    import urllib.request
    try:
        url = re.search(r"supabaseUrl:\s*'([^']+)'", cfg).group(1)
        key = re.search(r"supabaseKey:\s*'([^']+)'", cfg).group(1)
        req = urllib.request.Request(f"{url}/rest/v1/club_profiles?select=slug,bio,links,logo_at&site=eq.{SITE}",
                                     headers={'apikey': key, 'Authorization': f'Bearer {key}'})
        with urllib.request.urlopen(req, timeout=15) as r:
            rows = json.load(r)
        for row in rows: row['_logo_base'] = f"{url}/storage/v1/object/public/club-logos/{SITE}/"
        return {row['slug']: row for row in rows}
    except Exception as ex:
        print('club profiles not loaded:', type(ex).__name__)
        return {}
# Member posts (live only) and their vote totals, for the "From the community" box on each club page.
# Club pages run no scripts, so posts are listed as links: nothing from Instagram, TikTok or YouTube loads there.
def load_posts():
    import urllib.request
    try:
        url = re.search(r"supabaseUrl:\s*'([^']+)'", cfg).group(1)
        key = re.search(r"supabaseKey:\s*'([^']+)'", cfg).group(1)
        h = {'apikey': key, 'Authorization': f'Bearer {key}', 'Content-Type': 'application/json'}
        since = (dt.date.today() - dt.timedelta(days=180)).isoformat()
        req = urllib.request.Request(f"{url}/rest/v1/posts?select=id,event_id,url,caption,featured,created_at&status=eq.live&created_at=gte.{since}&order=created_at.desc&limit=500", headers=h)
        with urllib.request.urlopen(req, timeout=15) as r: rows = json.load(r)
        if rows:
            body = json.dumps({'p_type': 'post', 'p_ids': [str(x['id']) for x in rows]}).encode()
            req = urllib.request.Request(f"{url}/rest/v1/rpc/vote_totals", data=body, headers=h, method='POST')
            with urllib.request.urlopen(req, timeout=15) as r: tot = {str(t['target_id']): t for t in json.load(r)}
            for x in rows: t = tot.get(str(x['id']), {}); x['likes'] = int(t.get('likes') or 0); x['nos'] = int(t.get('nos') or 0)
        return rows
    except Exception as ex:
        print('posts not loaded:', type(ex).__name__)
        return []
POSTS = load_posts()

# "Details checked" dates confirmed in the calendar by organisers or the team (newer than events.json wins).
def load_checked():
    import urllib.request
    try:
        url = re.search(r"supabaseUrl:\s*'([^']+)'", cfg).group(1)
        key = re.search(r"supabaseKey:\s*'([^']+)'", cfg).group(1)
        req = urllib.request.Request(f"{url}/rest/v1/events?select=id,checked:data->>checked,checked_by:data->>checked_by&site=eq.{SITE}&status=eq.live",
                                     headers={'apikey': key, 'Authorization': f'Bearer {key}'})
        with urllib.request.urlopen(req, timeout=15) as r:
            return {x['id']: x for x in json.load(r) if x.get('checked')}
    except Exception as ex:
        print('checked dates not loaded:', type(ex).__name__)
        return {}
load_checked.cache = load_checked()
for _ev in events:
    _c = load_checked.cache.get(_ev.get('id'))
    if _c and re.fullmatch(r'\d{4}-\d{2}-\d{2}', _c['checked']) and _c['checked'] > (_ev.get('checked') or ''):
        _ev['checked'], _ev['checked_by'] = _c['checked'], _c.get('checked_by')
def fresh_text(ev):
    c = ev.get('checked') or ''
    if re.fullmatch(r'\d{4}-\d{2}-\d{2}', c):
        try: d = dt.date.fromisoformat(c)
        except ValueError: d = None
        if d and 0 <= (dt.date.today() - d).days <= 90:
            if ev.get('checked_by') == 'source': return f'Taken from the organiser\'s own page, read on {d.day} {d.strftime("%B %Y")}.'
            who = 'the organiser' if ev.get('checked_by') == 'organiser' else 'the Forefoot team'
            return f'Details checked by {who} on {d.day} {d.strftime("%B %Y")}.'
    return 'Not confirmed in the last 90 days: check with the organiser before you go.'

# Poster QR codes: one SVG per club page, pointing at the page itself.
try:
    import segno
except ImportError:
    segno = None
def post_kind(u):
    if re.match(r'^https://(www\.)?(youtube\.com/(watch\?v=|shorts/)|youtu\.be/)[\w-]{6,20}', u): return 'YouTube'
    if re.match(r'^https://(www\.)?instagram\.com/(p|reel)/[\w-]{5,40}', u): return 'Instagram'
    if re.match(r'^https://(www\.)?tiktok\.com/@[\w.-]+/video/\d{8,25}', u): return 'TikTok'
    return None


# Calendar feeds (v0.31): one for the whole site and one per club, so people can subscribe in Google, Apple or Outlook calendars.
# Weekly sessions become a weekly repeat in London time; one-off races become all-day entries. Text is escaped and lines folded (RFC 5545).
BYDAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
def vtimezone(tz):
    def rules(std, summer, a, b, start, end):
        return ['BEGIN:VTIMEZONE', f'TZID:{tz}', 'BEGIN:DAYLIGHT', f'TZOFFSETFROM:{std}', f'TZOFFSETTO:{summer}', f'TZNAME:{b}', f'DTSTART:{start[0]}', f'RRULE:FREQ=YEARLY;{start[1]}', 'END:DAYLIGHT',
                'BEGIN:STANDARD', f'TZOFFSETFROM:{summer}', f'TZOFFSETTO:{std}', f'TZNAME:{a}', f'DTSTART:{end[0]}', f'RRULE:FREQ=YEARLY;{end[1]}', 'END:STANDARD', 'END:VTIMEZONE']
    def eu(up, down): return (f'19700329T{up}0000', 'BYMONTH=3;BYDAY=-1SU'), (f'19701025T{down}0000', 'BYMONTH=10;BYDAY=-1SU')
    us = (('19700308T020000', 'BYMONTH=3;BYDAY=2SU'), ('19701101T020000', 'BYMONTH=11;BYDAY=1SU'))
    if tz == 'Europe/London': return rules('+0000', '+0100', 'GMT', 'BST', *eu('01', '02'))
    if tz in ('Europe/Paris', 'Europe/Berlin', 'Europe/Madrid', 'Europe/Warsaw'): return rules('+0100', '+0200', 'CET', 'CEST', *eu('02', '03'))
    if tz == 'Europe/Helsinki': return rules('+0200', '+0300', 'EET', 'EEST', *eu('03', '04'))
    if tz in ('America/New_York', 'America/Toronto'): return rules('-0500', '-0400', 'EST', 'EDT', *us)
    if tz == 'America/Chicago': return rules('-0600', '-0500', 'CST', 'CDT', *us)
    if tz == 'America/Los_Angeles': return rules('-0800', '-0700', 'PST', 'PDT', *us)
    fixed = {'Asia/Hong_Kong': ('+0800', 'HKT'), 'Asia/Singapore': ('+0800', 'SGT'), 'Asia/Tokyo': ('+0900', 'JST'), 'Asia/Yerevan': ('+0400', 'AMT')}
    if tz not in fixed: return []
    off, n = fixed[tz]
    return ['BEGIN:VTIMEZONE', f'TZID:{tz}', 'BEGIN:STANDARD', f'TZOFFSETFROM:{off}', f'TZOFFSETTO:{off}', f'TZNAME:{n}', 'DTSTART:19700101T000000', 'END:STANDARD', 'END:VTIMEZONE']
def ics_text(t):
    t = re.sub(r'[\x00-\x08\x0b-\x1f\x7f]', ' ', str(t or ''))
    return t.replace('\\', '\\\\').replace(';', '\\;').replace(',', '\\,').replace('\r', '').replace('\n', '\\n')
def ics_fold(line):
    b = line.encode('utf-8'); out = []
    while len(b) > 74:
        cut = 74
        while cut > 0 and (b[cut] & 0xC0) == 0x80: cut -= 1
        out.append(b[:cut].decode('utf-8')); b = b' ' + b[cut:]
    out.append(b.decode('utf-8')); return '\r\n'.join(out)
def hm(t):
    return re.fullmatch(r'([01]\d|2[0-3]):([0-5]\d)', t or '')
def ics_event(ev, stamp):
    L = ['BEGIN:VEVENT', f"UID:{ev['id']}@{SITE}.forefoot.org", f'DTSTAMP:{stamp}']
    where = ', '.join(x for x in [ev.get('venue'), ev.get('address'), ev.get('postcode'), ev.get('city')] if x)
    days = weekdays(ev)
    if days:
        first = next_dates(ev, today, n=1, horizon=400)
        if not first: return []
        d0 = first[0]; st = hm(ev.get('start'))
        if st:
            L.append(f"DTSTART;TZID={tz_of(ev)}:{d0:%Y%m%d}T{st.group(1)}{st.group(2)}00")
            en = hm(ev.get('end'))
            if en: L.append(f"DTEND;TZID={tz_of(ev)}:{d0:%Y%m%d}T{en.group(1)}{en.group(2)}00" if en.group(0) > st.group(0) else f"DURATION:PT{((int(en.group(1)) + 24) * 60 + int(en.group(2)) - int(st.group(1)) * 60 - int(st.group(2)))}M")
            else: L.append('DURATION:PT1H')
        else:
            L.append(f'DTSTART;VALUE=DATE:{d0:%Y%m%d}')
        rule = 'RRULE:FREQ=WEEKLY;BYDAY=' + ','.join(BYDAY[d] for d in days)
        r = ev.get('rule') or {}
        if r.get('until'): rule += ';UNTIL=' + r['until'].replace('-', '') + 'T235959Z'
        L.append(rule)
        for c in ev.get('cancelled') or []:
            if re.fullmatch(r'\d{4}-\d{2}-\d{2}', c):
                L.append(f"EXDATE;TZID={tz_of(ev)}:{c.replace('-', '')}T{st.group(1)}{st.group(2)}00" if st else f"EXDATE;VALUE=DATE:{c.replace('-', '')}")
    elif ev.get('date'):
        try: d0 = dt.date.fromisoformat(ev['date'])
        except ValueError: return []
        try: d_last = dt.date.fromisoformat(ev['until']) if ev.get('until') else d0
        except ValueError: d_last = d0
        if d_last < d0: d_last = d0
        if d_last < today - dt.timedelta(days=1): return []
        d1 = d_last + dt.timedelta(days=1)
        L += [f'DTSTART;VALUE=DATE:{d0:%Y%m%d}', f'DTEND;VALUE=DATE:{d1:%Y%m%d}']
    else:
        return []
    desc = [ev.get('detail') or '', 'Organiser: ' + (ev.get('organiser') or 'not confirmed'),
            'Check with the organiser before you go: details change. Book only through the organiser\'s own page.']
    if ev.get('checks'): desc.append('To check: ' + '; '.join(ev['checks']))
    desc.append(f"Listed on {NAME}: {BASE}/#ev-{ev['id']}")
    L += [ics_fold('SUMMARY:' + ics_text(ev.get('title'))), ics_fold('DESCRIPTION:' + ics_text('\n'.join(x for x in desc if x)))]
    if where: L.append(ics_fold('LOCATION:' + ics_text(where)))
    if re.fullmatch(r'https://[^\s<>"]{4,300}', ev.get('link') or ''): L.append(ics_fold('URL:' + ev['link']))
    L.append('END:VEVENT'); return L
def ics_calendar(evs, title):
    stamp = dt.datetime.now(dt.timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    L = ['BEGIN:VCALENDAR', 'VERSION:2.0', f'PRODID:-//Forefoot//{SITE} calendar//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
         ics_fold('X-WR-CALNAME:' + ics_text(title)), 'X-WR-TIMEZONE:' + (tz_of(evs[0]) if evs and len({tz_of(x) for x in evs}) == 1 else 'Europe/London'), 'REFRESH-INTERVAL;VALUE=DURATION:P1D', 'X-PUBLISHED-TTL:P1D']
    for z in sorted({tz_of(ev) for ev in evs} | {'Europe/London'}): L += vtimezone(z)
    for ev in evs: L += ics_event(ev, stamp)
    L.append('END:VCALENDAR'); return '\r\n'.join(L) + '\r\n'

for slug_, row in load_profiles().items():
    x = extra.setdefault(slug_, {})
    if row.get('bio'): x['bio'] = row['bio']; x['self_edited'] = True
    links = {k: v for k, v in (row.get('links') or {}).items() if isinstance(v, str) and v.startswith('https://')}
    if links: x['links'] = {**x.get('links', {}), **links}; x['self_edited'] = True
    if row.get('logo_at') and re.fullmatch(r'[a-z0-9-]{1,60}', slug_):
        v = re.sub(r'[^0-9]', '', row['logo_at'])[:14]
        x['logo'] = f"{row['_logo_base']}{slug_}?v={v}"; x['self_edited'] = True
DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
KIND = 'run club' if SITE == 'run' else 'dance organiser'
NOUN = 'runs' if SITE == 'run' else 'classes and socials'
CSP = ("default-src 'self'; script-src 'none'; style-src 'self'; img-src 'self' data: https://pwlwndvcpsbqjlchvrrx.supabase.co; "
       "base-uri 'none'; form-action 'none'; object-src 'none'")
e = lambda s: html.escape(str(s or ''), quote=True)

def slug(name):
    s = re.sub(r'[^a-z0-9]+', '-', name.lower().replace('&', ' and ')).strip('-')
    return s[:60] or 'club'

def weekdays(ev):
    r = ev.get('rule') or {}
    return [] if r.get('weekly') is None else ([r['weekly']] if isinstance(r['weekly'], int) else list(r['weekly']))

def next_dates(ev, today, n=6, horizon=70):
    out, r = [], ev.get('rule') or {}
    if r.get('weekly') is not None:
        start = dt.date.fromisoformat(r['from']) if r.get('from') else None
        stop = dt.date.fromisoformat(r['until']) if r.get('until') else None
        skip = set(ev.get('cancelled') or [])
        for i in range(horizon):
            d = today + dt.timedelta(days=i)
            if (d.weekday() + 1) % 7 in weekdays(ev) and (not start or d >= start) and (not stop or d <= stop) and d.isoformat() not in skip:
                out.append(d)
            if len(out) >= n: break
    elif ev.get('date'):
        d = dt.date.fromisoformat(ev['date'])
        if d >= today: out.append(d)
    return out

def when_text(ev):
    days = weekdays(ev)
    t = ev.get('start') or ''
    if ev.get('end'): t += f" to {ev['end']}"
    if days: return f"Every {', '.join(DAYS[d] for d in days)}{', ' + t if t else ''}"
    if ev.get('date'): return f"{dt.date.fromisoformat(ev['date']).strftime('%A %-d %B %Y')}{', ' + t if t else ''}"
    return t

def place(ev):
    return ', '.join(x for x in [ev.get('venue'), ev.get('address'), ev.get('postcode')] if x)

def iso(d, hm, tz=LON):
    if not hm or not re.match(r'^\d{1,2}:\d{2}$', hm): return d.isoformat()
    h, m = map(int, hm.split(':'))
    return dt.datetime(d.year, d.month, d.day, h % 24, m, tzinfo=tz).isoformat()

LINK_LABELS = [('website', 'Website'), ('instagram', 'Instagram'), ('strava', 'Strava'), ('meetup', 'Meetup'),
               ('eventbrite', 'Eventbrite'), ('facebook', 'Facebook'), ('tiktok', 'TikTok'), ('whatsapp', 'WhatsApp group'), ('youtube', 'YouTube'), ('tickets', 'Tickets')]
def guess_kind(url):
    u = url.lower()
    for k in ['instagram', 'strava', 'meetup', 'eventbrite', 'facebook', 'tiktok']:
        if k in u: return k
    if 'chat.whatsapp' in u: return 'whatsapp'
    if any(k in u for k in ['tickettailor', 'ma.to', 'fatsoma', 'dice.fm', 'skiddle']): return 'tickets'
    return 'website'

today = dt.datetime.now(LON).date()
clubs = {}
for ev in events:
    org = (ev.get('organiser') or '').strip()
    if not org: continue
    c = clubs.setdefault(slug(org), {'name': org, 'events': []})
    c['events'].append(ev)

SHARE_ALT = ('Forefoot Run: run near you. Clubs, parkruns, social runs and races on one free map.' if SITE == 'run'
             else 'Forefoot Dance: dance near you. Salsa, Cuban, bachata and more on one free map.')
def page(title, desc, canonical, body, jsonld=None, image=None):
    ldtxt = json.dumps(jsonld, ensure_ascii=False).replace('&', '\\u0026').replace('<', '\\u003c').replace('>', '\\u003e') if jsonld else ''
    ld = f'\n<script type="application/ld+json">{ldtxt}</script>' if jsonld else ''
    # Share preview: a club's own logo gets a small square card; every other page gets the wide site card.
    if image:
        share = f'<meta property="og:image" content="{e(image)}">\n<meta name="twitter:card" content="summary">'
    else:
        share = f'''<meta property="og:image" content="{BASE}/logos/share-card.png">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="{e(SHARE_ALT)}">
<meta name="twitter:card" content="summary_large_image">'''
    return f'''<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="{CSP}">
<meta name="referrer" content="strict-origin-when-cross-origin">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{e(title)}</title>
<meta name="description" content="{e(desc)}">
<link rel="canonical" href="{e(canonical)}">
<meta property="og:site_name" content="{e(NAME)}">
<meta property="og:title" content="{e(title)}">
<meta property="og:description" content="{e(desc)}">
<meta property="og:url" content="{e(canonical)}">
<meta property="og:type" content="website">
{share}
<link rel="icon" href="/logos/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/brand.css">
<link rel="stylesheet" href="/core/style.css">{ld}
</head>
<body class="{SITE} clubpage">
{body}
</body>
</html>
'''

def header(h1, sub='', logo=None):
    return f'''<header class="top"><div class="wrap">
  <a class="brandrow" href="/" aria-label="Forefoot {SITE} home"><img src="/logos/logo-white.svg" alt="forefoot {SITE}" class="logo" width="160" height="48"></a>
  {f'<img class="clublogo" src="{e(logo)}" alt="{e(h1)} logo" width="96" height="96">' if logo else ''}<h1>{e(h1)}</h1>{f'<p class="lede">{e(sub)}</p>' if sub else ''}
</div></header>'''

FOOT = f'''<footer class="foot wrap"><p><a href="/">{e(NAME)} calendar</a> · <a href="/clubs/">All clubs</a> · <a href="/about.html">About, privacy and terms</a></p>
<p class="small">Free and independent. Listings come from organisers' own public pages and posts; always check with the organiser before you go.</p></footer>'''

built = []
for s, c in sorted(clubs.items()):
    x = extra.get(s, {})
    name = x.get('name') or c['name']
    links = {}
    for ev in c['events']:
        if ev.get('link'): links.setdefault(guess_kind(ev['link']), ev['link'])
    links.update({k: v for k, v in (x.get('links') or {}).items() if v})
    styles = sorted({STYLES.get(st, st) for ev in c['events'] for st in ev.get('styles', [])})
    cities = sorted({ev.get('city') or 'London' for ev in c['events']})
    areas = sorted({(ev.get('address') or '').split(',')[-1].strip() for ev in c['events'] if ev.get('address')} - {''})
    sessions = sorted(c['events'], key=lambda ev: (min(weekdays(ev) or [9]) if weekdays(ev) else 9, ev.get('start') or ''))
    where_now = f"a {' and '.join(cities)} {KIND}" if len(cities) < 3 else f"an international {KIND} ({', '.join(cities)})"
    bio = x.get('bio') or (f"{name} is {where_now} with {len(sessions)} regular {'session' if len(sessions) == 1 else 'sessions'} on Forefoot"
                           + (f": {', '.join(styles)}" if styles and SITE == 'dance' else '') + (f", in {', '.join(areas)}" if areas else '') + '.')
    desc = f"{name}: {bio} Times, places, prices and links, free on Forefoot."[:300]
    links = {k: v for k, v in links.items() if isinstance(v, str) and re.fullmatch(r'https://[^\s<>"]{4,300}', v)}   # only https, no spaces or control characters
    btns = ''.join(f'<a class="linkbtn" href="{e(links[k])}" rel="noopener noreferrer" target="_blank">{e(lbl)}</a>' for k, lbl in LINK_LABELS if k in links)
    rows, upcoming, ld_events = [], [], []
    for ev in sessions:
        price = ev.get('price') or 'Price not listed: check with the organiser'
        notes = ''.join(f'<li>{e(n)}</li>' for n in ev.get('checks') or [])
        rows.append(f'''<li class="clubsession"><h3>{e(ev.get('title'))}</h3>
<p><b>{e(when_text(ev))}</b></p><p>{e(place(ev))}</p><p>{e(price)}</p>{f'<p>{e(ev.get("detail"))}</p>' if ev.get('detail') else ''}
{f'<ul class="small">{notes}</ul>' if notes else ''}<p class="small">{e(fresh_text(ev))}</p><p><a href="/#ev-{e(ev['id'])}">Open in the calendar, save it, or add it to your own calendar</a></p></li>''')
        for d in next_dates(ev, today):
            upcoming.append((d, ev))
            loc = {'@type': 'Place', 'name': ev.get('venue') or name,
                   'address': {'@type': 'PostalAddress', 'streetAddress': ev.get('address') or '', 'addressLocality': ev.get('city') or 'London',
                               'postalCode': ev.get('postcode') or '', 'addressCountry': city_info(ev)[1]}}
            item = {'@type': 'Event', 'name': ev.get('title'), 'startDate': iso(d, ev.get('start'), ZoneInfo(tz_of(ev))),
                    'eventAttendanceMode': 'https://schema.org/OfflineEventAttendanceMode', 'eventStatus': 'https://schema.org/EventScheduled',
                    'location': loc, 'organizer': {'@type': 'Organization', 'name': name, 'url': f'{BASE}/clubs/{s}/'},
                    'url': f'{BASE}/clubs/{s}/', 'description': (ev.get('detail') or '')[:300]}
            if ev.get('end'): item['endDate'] = iso(d, ev['end'], ZoneInfo(tz_of(ev)))
            if (ev.get('price') or '').lower().startswith('free'):
                item['isAccessibleForFree'] = True
                item['offers'] = {'@type': 'Offer', 'price': '0', 'priceCurrency': city_info(ev)[2], 'url': ev.get('link') or f'{BASE}/clubs/{s}/'}
            ld_events.append(item)
    upcoming.sort(key=lambda t: (t[0], t[1].get('start') or ''))
    up_html = ''.join(f'<li><b>{e(d.strftime("%a %-d %b"))}</b> {e(ev.get("start") or "")} · {e(ev.get("title"))}</li>' for d, ev in upcoming[:8]) or '<li>No dates in the next few weeks.</li>'
    jsonld = {'@context': 'https://schema.org', '@type': 'SportsOrganization' if SITE == 'run' else 'Organization', 'name': name,
              'url': f'{BASE}/clubs/{s}/', 'description': bio, 'sameAs': [links[k] for k, _ in LINK_LABELS if k in links], **({'logo': x['logo']} if x.get('logo') else {}),
              'areaServed': cities if len(cities) > 1 else cities[0], 'event': ld_events[:12]}
    ev_ids = {ev['id'] for ev in c['events']}
    cposts = [p for p in POSTS if p.get('event_id') in ev_ids and post_kind(p.get('url') or '')]
    cposts.sort(key=lambda p: (-(1000 if p.get('featured') else 0) - p.get('likes', 0) + p.get('nos', 0), p.get('created_at') or ''), reverse=False)
    def post_li(p):
        k = post_kind(p['url']); n = p.get('likes', 0)
        return (f'<li>{"<b>Featured</b> · " if p.get("featured") else ""}<b>{e(k)}</b>{" · " + e(p["caption"]) if p.get("caption") else ""}'
                f' <span class="small">· {n} {"like" if n == 1 else "likes"}</span><br>'
                f'<a href="/#ev-{e(p["event_id"])}">Watch and vote on Forefoot</a> · '
                f'<a href="{e(p["url"])}" rel="nofollow ugc noopener noreferrer">Open on {e(k)}</a></li>')
    posts_html = (f'<ul class="clubposts">{"".join(post_li(p) for p in cposts[:6])}</ul>' if cposts else
                  f'<p>No posts yet. Been to a session? Share your Instagram, TikTok or YouTube post from the <a href="/#ev-{e(sessions[0]["id"])}">session card</a> and others can vote on it.</p>')
    os.makedirs(os.path.join(ROOT, 'clubs', s), exist_ok=True)
    with open(os.path.join(ROOT, 'clubs', s, 'calendar.ics'), 'w', encoding='utf-8', newline='') as fh: fh.write(ics_calendar(c['events'], f'{name} ({NAME})'))
    qr_html = (f'<section><h2>Add to your calendar</h2><p><a class="linkbtn" href="calendar.ics" download="{e(s)}.ics">Download this club\'s sessions</a> '
               f'To get updates automatically, subscribe in Google, Apple or Outlook Calendar using this address: <code>{e(BASE)}/clubs/{e(s)}/calendar.ics</code></p></section>')
    if segno:
        os.makedirs(os.path.join(ROOT, 'clubs', s), exist_ok=True)
        segno.make(f'{BASE}/clubs/{s}/', error='m').save(os.path.join(ROOT, 'clubs', s, 'qr.svg'), scale=8, border=4, dark='#1d1720', title=f'{name} on Forefoot')
        qr_html += (f'<section><h2>Poster QR code</h2><div class="clubqr"><img src="qr.svg" alt="QR code linking to this page" width="140" height="140">'
                   f'<p>Put this on posters, flyers or your website: it opens this page. <a href="qr.svg" download="{e(s)}-forefoot-qr.svg">Download the QR code</a> (SVG, prints sharp at any size).</p></div></section>')
    body = header(name, bio, x.get('logo')) + f'''
<main class="wrap clubmain">
  {f'<nav class="linkbtns" aria-label="{e(name)} links">{btns}</nav>' if btns else ''}
  <section><h2>Next dates</h2><ul class="clubdates">{up_html}</ul>
    <p class="small">Dates are worked out from the regular schedule and updated every night. Holidays and changes aren't always posted: check with the organiser.</p></section>
  <section><h2>Regular {e(NOUN)}</h2><ul class="clubsessions">{''.join(rows)}</ul></section>
  <section><h2>From the community</h2>{posts_html}
    <p class="small">Posts are shared by members and checked by the club or the Forefoot team before they show. Nothing from Instagram, TikTok or YouTube loads on this page.</p></section>
  <p class="small">Book only through the organiser's own page or a well-known ticket site, and never pay a person by bank transfer. A venue hosting a session does not mean the venue runs it. <a href="/about.html#who-runs">How we check who runs a listing</a>.</p>
  {qr_html}
  <section class="claimbox"><h2>Is this your club?</h2>
    <p>Claim it for free to correct the details, write your own bio, add your links (Instagram, Strava, WhatsApp, tickets and more) and post photos or videos. Claiming checks that you really run it. Once claimed, edit this page any time from Your account.</p>
    <p><a class="linkbtn" href="/#ev-{e(sessions[0]['id'])}">Claim or fix this listing</a></p></section>
  <p class="small">{'Bio and links written by the club. ' if x.get('self_edited') else ''}Session details come from {e(name)}'s own public pages where we could find them; each session says where. Page updated {today.strftime('%-d %B %Y')}.</p>
  <p class="madewith"><a href="/?guide=org">Free club page by Forefoot · get yours</a></p>
</main>
{FOOT}'''
    os.makedirs(os.path.join(ROOT, 'clubs', s), exist_ok=True)
    open(os.path.join(ROOT, 'clubs', s, 'index.html'), 'w', encoding='utf-8').write(
        page(f"{name} · {NAME}", desc, f'{BASE}/clubs/{s}/', body, jsonld, x.get('logo')))
    built.append((s, name, len(sessions), styles, areas, cities))

# directory
by_city = {}
for row in sorted(built, key=lambda t: t[1].lower()):
    for city in row[5]: by_city.setdefault(city, []).append(row)
order = sorted(by_city, key=lambda x: (x != 'London', x))
nav = ' · '.join(f'<a href="#{slug(city)}">{e(city)}</a>' for city in order)
items = ''.join(f'<h2 id="{slug(city)}">{e(city)}</h2><p><a href="/?city={city.replace(" ", "%20")}">See the {e(city)} calendar</a></p><ul class="clubdir">' + ''.join(
    f'<li><a href="/clubs/{s}/"><b>{e(n)}</b></a> <span class="small">{k} regular {"session" if k == 1 else "sessions"}{" · " + e(", ".join(a)) if a else ""}</span></li>' for s, n, k, st, a, _ in by_city[city]) + '</ul>' for city in order)
CITY_LIST = ', '.join(order)
dir_body = header(f"{'Run clubs' if SITE == 'run' else 'Dance organisers'} by city", f"Every club and organiser on {NAME}, each with its own page of times, places and links.") + f'''
<main class="wrap clubmain"><p>{nav}</p>{items}
<section class="claimbox"><h2>Run a club or a night that's missing?</h2><p><a class="linkbtn" href="/">Add it from the calendar</a> ("I organise"). It's free.</p></section></main>
{FOOT}'''
os.makedirs(os.path.join(ROOT, 'clubs'), exist_ok=True)
open(os.path.join(ROOT, 'clubs', 'index.html'), 'w', encoding='utf-8').write(page(f"All clubs · {NAME}", f"{NOUN.capitalize()} in {CITY_LIST}: every club and organiser on {NAME}, with times, places and links.", f'{BASE}/clubs/', dir_body,
     {'@context': 'https://schema.org', '@type': 'ItemList', 'itemListElement': [{'@type': 'ListItem', 'position': i + 1, 'url': f'{BASE}/clubs/{s}/', 'name': n} for i, (s, n, *_ ) in enumerate(sorted(built, key=lambda t: t[1].lower()))]}))


# Whole-site feed and a "this week" page with a ready-to-copy message for WhatsApp groups (no scripts on this page).
with open(os.path.join(ROOT, 'calendar.ics'), 'w', encoding='utf-8', newline='') as fh: fh.write(ics_calendar(events, NAME))
week = []
for ev in events:
    for d in next_dates(ev, today, n=7, horizon=7):
        if today <= d <= today + dt.timedelta(days=6): week.append((d, ev.get('start') or '99:99', ev))
week.sort(key=lambda t: (t[0], t[1]))
DAYNAME = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
msg_lines = [f'{NAME}: this week ({today.day} {today:%B} to {(today + dt.timedelta(days=6)).day} {(today + dt.timedelta(days=6)):%B})', '']
html_days = []; cur = None
for wi, (d, _, ev) in enumerate(week):
    if d != cur:
        cur = d; label = f'{DAYNAME[d.weekday()]} {d.day} {d:%B}'
        msg_lines += ['', label]; html_days.append(f'<h2>{e(label)}</h2><ul class="clubdates">')
    t = ev.get('start') or ''
    one = lambda v: re.sub(r'\s+', ' ', str(v or '')).strip()[:120]
    msg_lines.append(f"- {one(t) + ' ' if t else ''}{one(ev.get('title'))}{' (' + one(ev['organiser']) + ')' if ev.get('organiser') else ''}")
    html_days.append(f"<li><b>{e(t)}</b> <a href=\"/#ev-{e(ev['id'])}\">{e(ev.get('title'))}</a>{' · ' + e(ev['organiser']) if ev.get('organiser') else ''}</li>")
    nxt = week[wi + 1][0] if wi + 1 < len(week) else None
    if nxt != d: html_days.append('</ul>')
msg_lines += ['', f'Details, maps and changes: {BASE}/', 'Always check with the organiser before you go.']
msg = '\n'.join(msg_lines)
week_body = header(f'This week on {NAME}', f'{len(week)} sessions in the next 7 days. Built each night from the calendar.') + f"""<main>
<section><h2>Share with your group</h2><p>Copy this message into WhatsApp, Signal or an email. It contains no tracking.</p>
<textarea class="weekmsg" readonly rows="12" aria-label="Message to copy">{e(msg)}</textarea></section>
{''.join(html_days) if week else '<p>Nothing listed for the next 7 days.</p>'}
<section><h2>Never miss a session</h2><p>Subscribe to the whole calendar: <code>{e(BASE)}/calendar.ics</code> (Google, Apple or Outlook Calendar: add by URL).</p></section>
</main>
{FOOT}"""
os.makedirs(os.path.join(ROOT, 'this-week'), exist_ok=True)
open(os.path.join(ROOT, 'this-week', 'index.html'), 'w', encoding='utf-8').write(page(f'This week · {NAME}', f'{NOUN.capitalize()} in the next 7 days, ready to share.', f'{BASE}/this-week/', week_body))

# One small page per event, so a shared link shows that event's own title, time, place and picture, then opens it in the calendar.
def load_pics():
    import urllib.request
    try:
        url = re.search(r"supabaseUrl:\s*'([^']+)'", cfg).group(1)
        key = re.search(r"supabaseKey:\s*'([^']+)'", cfg).group(1)
        req = urllib.request.Request(f"{url}/rest/v1/event_promo?select=event_id,image_at&site=eq.{SITE}&image_at=not.is.null", headers={'apikey': key, 'Authorization': f'Bearer {key}'})
        with urllib.request.urlopen(req, timeout=15) as r:
            return {x['event_id']: f"{url}/storage/v1/object/public/event-pictures/{SITE}/{x['event_id']}?v={re.sub(r'[^0-9]', '', x['image_at'])[:14]}" for x in json.load(r)}
    except Exception as ex:
        print('event pictures not loaded:', type(ex).__name__)
        return {}
PICS = load_pics()
# One small page per city, so a forwarded city link shows that city on its preview card, then opens the calendar on it.
shutil.rmtree(os.path.join(ROOT, 'in'), ignore_errors=True)
for city in sorted({ev.get('city') for ev in events if ev.get('city')}):
    cs = slug(city)
    if not cs: continue
    to = '/?city=' + urllib.parse.quote(city)
    title, desc = f'{NAME}: {city}', f'What is on in {city}: a free calendar and map. Check with the organiser before you go.'
    body = header(f'{NAME}: {city}', desc) + f'''
<main class="wrap clubmain"><p><a class="linkbtn" href="{e(to)}">Open the {e(city)} calendar</a></p></main>
<script src="/core/go.js" data-to="{e(to)}"></script>
{FOOT}'''
    os.makedirs(os.path.join(ROOT, 'in', cs), exist_ok=True)
    open(os.path.join(ROOT, 'in', cs, 'index.html'), 'w', encoding='utf-8').write(page(title, desc, f'{BASE}/in/{cs}/', body).replace("script-src 'none'", "script-src 'self'"))
shutil.rmtree(os.path.join(ROOT, 'e'), ignore_errors=True)
for ev in events:
    i = ev.get('id') or ''
    if not re.fullmatch(r'[A-Za-z0-9_-]{1,80}', i): continue
    org = (ev.get('organiser') or '').strip()
    pic = PICS.get(i)
    share_img = pic or extra.get(slug(org), {}).get('logo')
    when = when_text(ev)
    if weekdays(ev) and (ev.get('rule') or {}).get('from'):
        d = dt.date.fromisoformat(ev['rule']['from'])
        if d > today: when += f' from {d.day} {d:%B %Y}'
    desc = ' · '.join(x for x in [when, ev.get('venue'), ev.get('city') or 'London', ev.get('price')] if x)[:200]
    body = header(ev.get('title'), desc) + f'''
<main class="wrap clubmain">{f'<p><img class="evpic" src="{e(pic)}" alt="{e(ev.get("title"))}"></p>' if pic else ''}
<p><a class="linkbtn" href="/#ev-{e(i)}">Open in the calendar</a></p></main>
<script src="/core/go.js" data-to="/#ev-{e(i)}"></script>
{FOOT}'''
    out = page(f"{ev.get('title')} · {NAME}", desc, f'{BASE}/e/{i}/', body, None, share_img).replace("script-src 'none'", "script-src 'self'")
    if pic: out = out.replace('content="summary">', 'content="summary_large_image">')
    os.makedirs(os.path.join(ROOT, 'e', i), exist_ok=True)
    open(os.path.join(ROOT, 'e', i, 'index.html'), 'w', encoding='utf-8').write(out)

# sitemap, robots, llms.txt
urls = ['/', '/clubs/', '/this-week/', '/about.html', '/roles.html'] + [f'/clubs/{s}/' for s, *_ in built]
open(os.path.join(ROOT, 'sitemap.xml'), 'w').write('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + ''.join(f'  <url><loc>{BASE}{u}</loc><lastmod>{today.isoformat()}</lastmod></url>\n' for u in urls) + '</urlset>\n')
open(os.path.join(ROOT, 'robots.txt'), 'w').write(f'User-agent: *\nAllow: /\nDisallow: /admin.html\n\nSitemap: {BASE}/sitemap.xml\n')
open(os.path.join(ROOT, 'llms.txt'), 'w', encoding='utf-8').write(f"""# {NAME}

> Free, independent calendar and map of {NOUN} in {CITY_LIST}, gathered from organisers' own public pages. No account needed, no tracking.

Every listing says where its details came from and when they were checked. Always check with the organiser before you go.

## Clubs and organisers
""" + ''.join(f"- [{n}]({BASE}/clubs/{s}/): {k} regular {'session' if k == 1 else 'sessions'}{', ' + ', '.join(a) if a else ''}\n" for s, n, k, st, a, _ in sorted(built, key=lambda t: t[1].lower())) + f"""
## Data
- [All listings as JSON]({BASE}/events.json)
- [Calendar feed (iCalendar)]({BASE}/calendar.ics)
- [This week]({BASE}/this-week/)
- [About, privacy and terms]({BASE}/about.html)
""")
print(f'{SITE}: built {len(built)} club pages, directory, sitemap ({len(urls)} URLs), robots.txt, llms.txt')
