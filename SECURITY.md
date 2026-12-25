# Security

Please report a problem privately to clubs@forefoot.org rather than opening a public issue.

## What there is to protect (version 0.26, 25 Dec 2026)
This is not a purely static site any more. The browser code here talks to a Supabase database that holds sign-in accounts (email addresses), organiser claims and their evidence, listing changes, member posts and votes, team roles, club page bios, links and logos, and an audit log. See "What runs where" in README.md.

## How access is controlled
- Every permission is enforced in the database: row-level security on each table and security-definer functions that check the caller's role. Hiding a button in the page is never relied on.
- The key in config.js is Supabase's publishable key, which is public by design. The service-role key is never in this repo, in the browser or in any GitHub workflow.
- Team roles (moderator, site lead, admin) are scoped to one site or both, need to be accepted, and cannot be raised by the person holding them.
- Uploads (club logos) are PNG, JPEG or WebP only, 200 KB at most, and only a club's owner, co-hosts or a site admin can add or replace them.
- Pages use a Content-Security-Policy in a meta tag. GitHub Pages cannot send custom HTTP headers, so frame protection is done in script, and headers such as Permissions-Policy are not set. Moving to a host that can send them is planned before any paid feature launches.

## What we test
Before each database change we run rolled-back permission tests (for example: a stranger cannot edit another club's page or upload its logo; a moderator on one site cannot act on the other; signed-out visitors cannot vote or save). Results are kept with each release note.

## Known limits
- No independent penetration test has been done yet. One is planned before payments launch.
- The two sites share core/ by copy; the core-check workflow catches drift but does not prevent it.
