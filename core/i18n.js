/* CORE v0.9 (24 Dec 2026). Interface text for every language. Identical in both repos.
   To add a language: copy the "en" block, translate the values (keep the {placeholders}),
   then set lang and locale in config.js. Missing keys fall back to English. */
window.I18N = {
  en: {
    timeNotGiven: 'Time not given', until: 'until {x}', to: 'to', venueNotGiven: 'Venue not given',
    weekly: 'Weekly', oneDate: 'One date', untilDate: 'Until {x}',
    check: 'Check with the organiser: {x}.', holiday: 'holiday period, weekly sessions may be off',
    organiserPage: "Organiser's page", save: 'Save', saved: 'Saved',
    addCal: 'Add to calendar', thisDate: 'This date:', everyWeek: 'Every week:', icsLabel: 'Apple and others (.ics)',
    runBy: 'Run by {x}', verified: 'Verified organiser', unclaimed: "Unclaimed listing, from the organiser's public material.",
    claim: 'Is this yours? Claim, fix or remove', fixRemove: 'Report a change or ask for removal',
    found: '{n} dates found', foundOne: '1 date found', nothing: 'Nothing in this range. Try a longer period or fewer styles.',
    loadFail: 'Events could not be loaded. Please reload.',
    mapFail: 'The map could not load. The list still works.',
    geoFail: 'Venue locations could not be looked up here (no connection to the postcode service). The list still works.',
    mapCount: '{n} venues on the map.', mapCountOne: '1 venue on the map.',
    mapMissing: ' {n} events have no postcode yet and are in the list only.', mapMissingOne: ' 1 event has no postcode yet and is in the list only.',
    noneFound: 'none found', draft: 'Draft only. Posters as images are not read yet: type or paste their text.',
    copy: 'Copy draft', copied: 'Copied', copyFail: 'Copy failed: select the text instead',
    weeklyOn: 'Weekly on {x}', changed: 'Change this date:', movedTo: 'moved to {x}.', changedShort: 'changed this date', cancelled: 'Cancelled this date', withX: 'With {x}', onStrava: 'Club on Strava', demoBanner: 'Sample data to show how the features look. These listings are made up.',
    calOrganiser: 'Organiser and booking: {x}', calListing: 'This listing: {x}', calAll: 'All listings: {x}',
    gone: 'That listing is no longer on the calendar. Here is everything else.', noDates: 'That listing has no dates in the next 12 months.',
    hostedBy: 'Hosted at {x}', iWent: 'I went', howWas: 'How was it?', rGood: 'Good', rOk: 'OK', rNo: 'Not for me', undo: 'Undo',
    streak: 'Your log on this device: sessions {n}, weeks in a row {w}.',
    showPost: 'Show the {x} post', embedNote: 'Loads from {x} only when you tap; {x} then sees your visit.', seePost: 'See the post',
    endNotGiven: 'End time not given; check with the organiser.', checkTravel: 'Check with the organiser before you travel.'
  }
};
