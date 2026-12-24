/* CORE v0.9 (24 Dec 2026): fills the About page from config.js. Identical in both repos. */
{
  const S = window.SITE || {};
  const who = document.getElementById('who'), c = document.getElementById('contactLine');
  if (S.operator && who) who.textContent = `This site is run by ${S.operator} as a free community project.`;
  if (S.contact && c) {
    c.textContent = 'Email: ';
    const a = document.createElement('a');
    a.href = 'mailto:' + S.contact; a.textContent = S.contact;
    c.appendChild(a);
    if (who && !S.operator) who.textContent = 'This site is run as a free community project. Contact: ' + S.contact + '.';
  }
}
