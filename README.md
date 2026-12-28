# Run London (forefoot.org), version 0.26 (25 Dec 2026)

A free calendar and map of London runs: parkruns, club runs, social runs and races, built from organisers' own public posters, posts and websites.

No account is needed to browse. No ads, no advertising trackers, no tracking cookies. Saved events, "I went" logs and streaks stay in the visitor's browser. Booking always happens on the organiser's own page.

## What runs where (read this before judging security)
Older versions (up to 0.3) were a pure static site with no server. Since 0.15 that is no longer true:
- **In the browser (this repo, served by GitHub Pages):** the calendar, map, search, paste reader and saved events. Plain HTML, CSS and JavaScript, no build step, a strict Content-Security-Policy and a guard that refuses to run inside another site's frame.
- **On the server (Supabase, Frankfurt):** sign-in by email link, organiser claims and fixes, member posts and votes, team roles, club pages' bios, links and logos, and an audit log. Every rule about who may read or change what is enforced in the database (row-level security and checked functions in `supabase/migrations/`), never by hiding buttons. The key in `config.js` is Supabase's publishable key, public by design.
- **Email:** sign-in links and record copies are sent through Resend from contact.forefoot.org.
- **Nightly build (GitHub Actions):** `tools/build_clubs.py` writes the club pages, sitemap, robots.txt and llms.txt. Club pages run no scripts at all.
- **Third parties a visitor's browser may contact:** OpenStreetMap (map tiles), postcodes.io (postcode lookup), and Instagram, TikTok or YouTube only after the visitor taps to open a post. The full list is on the About page.

## This repo and its twin
This site has a twin, `dance-london`, with the same design and interface. The two are kept separate now and are built to merge later.

- `core/` is the shared part: `engine.js` (list, filters, map, calendar files, saving, paste reader), `style.css` and `vendor/` (Leaflet map library). It must stay identical in both repos; a GitHub check (`.github/workflows/core-check.yml`) fails if the two copies differ. Every change to `core/` is made in both, and the first line of each core file carries the core version.
- Everything that differs lives outside `core/`: `index.html` (wording), `config.js` (name, categories, paste-reader keywords, extra fields, colours) and `events.json` (listings).

## Merging the two later
1. Create one repository with a `core/` folder (copy it from either repo; they are identical).
2. Put each site's `index.html`, `config.js` and `events.json` in its own folder, `dance/` and `run/`.
3. In each site's `index.html`, change `core/` to `../core/`.
4. Add a start page linking `dance/` and `run/`.
Saved events don't clash: each site stores them under its own name.

## Event records (events.json)
id, title, organiser, styles (keys from config.js), `rule.weekly` (0 Sunday to 6 Saturday, optional `rule.from`) or `date` (optional `until`), start, end, detail, venue, address, postcode, city, price, discounts (text, until), link, checks (things to confirm), source. Run records may add distance and pace.
Anything not on the organiser's own material goes in `checks`, never guessed.

## Regular, changing and joint events
- `kind`: what sort of listing it is (run site: club, parkrun, race; dance site: series, oneoff, festival, course).
- `rule.weekly` can be one day (0 Sunday to 6 Saturday) or a list, such as `[2, 4]` for a club meeting Tuesdays and Thursdays. Optional `rule.from` and `rule.until`.
- `changes`: one entry per date that differs from the usual, for example `{"date": "2027-01-07", "venue": "...", "address": "...", "postcode": "...", "collab": ["Other crew"], "note": "..."}` or `{"date": "2027-01-12", "cancelled": true, "note": "..."}`. Run clubs mostly keep one meeting point; dance nights can move week to week; both use the same field.
- `collab`: names of partner organisers, on the event or on one date.
- `strava` (run site): the club's public Strava page, shown as a "Club on Strava" button. Only strava.com links are shown.
- `demo-events.json` holds clearly labelled made-up listings. Open the site with `#demo` at the end of the address to see every feature in use.

## Touring series, hosts and the visit log
- A date in `changes` can also set `city`, so one series can tour London, Manchester and beyond; the city filter follows each date.
- `host`: where a session is hosted when that differs from the organiser (for example a running shop that hosts a brand's crew).
- `lat` and `lng`: exact map position for places outside the UK, or where there is no postcode. UK postcodes are looked up automatically.
- "Last 7 days" lists recent dates with an "I went" button and a quick rating (Good, OK, Not for me). This log stays on the visitor's device; shared ratings need sign-in so they cannot be faked.

## Organiser posts and videos
`media`: a list of links to the organiser's own public posts, for example `["https://www.instagram.com/p/...", "https://youtu.be/...", {"url": "https://www.tiktok.com/@name/video/...", "caption": "Last week"}]`. Instagram, TikTok and YouTube posts show as a "Show the post" button and load only when tapped (YouTube in privacy-enhanced mode); other https links show as plain links. Anything that isn't an https link is ignored.

## Owners and colours
An event gets an owner once its organiser has claimed it and been checked: add `"owner": {"name": "...", "verified": true, "colour": "c3"}` to its record. Claimed events show "Run by ... · Verified organiser" and a coloured edge. Colours come from a fixed, readable palette (c1 to c8 in core/style.css); anything else falls back to c1, so no one can break a card's look. Unclaimed events say so and offer "Is this yours? Claim, fix or remove" once a contact email is set in config.js.

## Languages and other cities
All interface text lives in core/i18n.js. To add a language, copy the "en" block, translate the values, and set `lang`, `locale` (date format) and `tz` (time zone) in config.js. A city outside London sets `homeCity` and its own events.json.

## Hosting on GitHub Pages at run.forefoot.org
1. Verify forefoot.org in your GitHub account settings (Pages, verified domains) first, to stop anyone else claiming your subdomains.
2. Create the repository, upload everything in this folder (including the CNAME file, which says run.forefoot.org), then Settings, Pages, deploy from the main branch, and check the custom domain shows run.forefoot.org.
3. Only then, at your DNS provider, add a CNAME record: name `run`, value `<your-github-username>.github.io` (no repository name).
4. Once GitHub has checked the domain, tick Enforce HTTPS. Both steps can take up to a day.
Planned later: club.forefoot.org as the joint start page once the two sites merge.

## Credits
Map data © OpenStreetMap contributors. Postcode locations from postcodes.io (Ordnance Survey and ONS data). Leaflet 1.9.4 © Volodymyr Agafonkin and contributors (BSD 2-Clause, licence in core/vendor/).
