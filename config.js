window.SITE = {
  lang: 'en',            // interface language, a key in core/i18n.js
  locale: 'en-GB',       // date format
  tz: 'Europe/London', units: 'mi',   // time zone for calendar entries
  homeCity: 'London',    // city not repeated on each card
  operator: '',   // who runs the site, shown on the About page
  contact: 'clubs@forefoot.org',    // email for claims, fixes and removals; the button appears once this is set
  key: 'dxr-run',
  site: 'run',   // which listings this site reads from the shared database
  supabaseUrl: 'https://pwlwndvcpsbqjlchvrrx.supabase.co',
  supabaseKey: 'sb_publishable_B1MlFVfEMZO0ZmSvtBLDNw_vgCNDvlm',   // public by design; access is limited by row-level security
  siteUrl: 'https://run.forefoot.org/',  // used in calendar entries to link back
  name: 'Forefoot Run',
  verb: 'Run',   // heading becomes 'Run <city>' or 'Run near you'
  pin: '#1f6f78',
  styleWord: 'Run types',
  distances: true,
  styles: {parkrun: 'parkrun', club: 'Club run', social: 'Social run', race: 'Race or event', world: 'Major race worldwide', track: 'Track session', trail: 'Trail'},
  keywords: {parkrun: 'parkrun', 'run club': 'club', 'social run': 'social', race: 'race', track: 'track', trail: 'trail', intervals: 'track'},
  defaultHours: 1,
  placeLabel: 'Meets at',
  kinds: {club: 'Run club', crew: 'Run crew (shop or brand)', series: 'Event series', parkrun: 'parkrun', race: 'Race or event'},
  extra: [['distance', 'Distance'], ['pace', 'Pace groups']]
};
