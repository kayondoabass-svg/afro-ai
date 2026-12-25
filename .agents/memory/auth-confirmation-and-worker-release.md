---
name: Confirmation and sign-in release
description: Who knows a platform email is confirmed, why confirming needs a session, and why auth changes need two deploys.
---
- Platform email confirmation is authoritative in Postgres; the sign-in service's own verified flag can be false for confirmed customers, so it must ask the app and fail without changing anything if it can't.
- Confirming an email requires a signed-in session for that same account. **Why:** a link click alone would confirm an account a stranger created with someone else's address.
- The VPS deploy script does not deploy the Cloudflare sign-in service. Deploy the app first when the service depends on a new app endpoint.
- Deploy the sign-in service with wrangler using the Workers token secret, after comparing the live script and settings with the repository; a new version can take a minute to serve everywhere.
