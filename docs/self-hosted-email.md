# Moving to your own mail server

The app is ready to send through any SMTP server. Nothing changes until you set
`EMAIL_PROVIDER=smtp`. Setting it back to `resend` reverses the move.

## 1. The server

- DigitalOcean, where the app runs, blocks outgoing ports 25, 465 and 587
  (https://docs.digitalocean.com/support/why-is-smtp-blocked).
- Run the mail server at a host that opens **port 25** (usually on request).
  Ask early: approval can take time or be refused.
- The app connects to it on another port, for example **2525**, with a username,
  password and a valid TLS certificate (STARTTLS). Self-signed certificates are refused.
- Any SMTP server works. It must sign mail with DKIM and accept only signed-in senders.

## 2. DNS, before sending anything

| Record | Purpose |
| --- | --- |
| A `mail.afroaigroup.com` | the mail server (DNS only, not proxied) |
| Reverse DNS (PTR) | set at the mail host, matching `mail.afroaigroup.com` |
| SPF TXT | add the new server's IP; keep the existing sender until you have moved |
| DKIM TXT | the key your mail server generates |
| DMARC TXT | keep `p=none` while testing; review reports before tightening |

A new IP has no reputation. Start with verification and password mail, keep
marketing campaigns on the old sender at first, and watch spam folders.

## 3. App server settings (`/srv/afro-ai/shared/.env`)

```
EMAIL_PROVIDER=smtp
SMTP_HOST=mail.afroaigroup.com
SMTP_PORT=2525
SMTP_USER=...
SMTP_PASS=...
SMTP_SENDER_DOMAINS=afroaigroup.com
MAIL_EVENTS_SECRET=...   # at least 32 random characters
```

Set `SMTP_SECURE=true` only if your port uses TLS from the first byte.

Keep `RESEND_API_KEY` while customers use their own sending domains. Mail from a
domain not listed in `SMTP_SENDER_DOMAINS` still goes through Resend. Move a
customer domain only after your server signs for it and its DNS is updated.
Without the key, those domains cannot send and new ones cannot be added.

## 4. Sign-in service

Add `MAIL_TRANSPORT = "app"` under `[vars]` in `cloudflare/wrangler.toml` and publish
the Worker. Set it in that file: publishing can remove variables added only in the dashboard.
Password reset and customer project emails then go through the app server, so
they are unavailable if the app server is down. Keep `RESEND_API_KEY` on the
Worker while customer sending domains use Resend.

## 5. Delivery and bounce reports

SMTP only says your server took the message. Have the mail server report results,
usually with a small script or webhook adapter, because formats differ by product:

```
POST https://afroaigroup.com/api/mail/events
Authorization: Bearer <MAIL_EVENTS_SECRET>
{"event":"bounced","permanent":true,"email":"person@example.com","messageId":"<smtp-...@afroaigroup.com>"}
```

`event` is `delivered`, `bounced`, `complained` or `delayed`. A permanent bounce
or complaint stops future mail to that address. **Set this up before moving**:
repeatedly mailing dead addresses damages a new server quickly.

## 6. Check the move

1. Send verification and password reset mail to Gmail, Yahoo and Outlook addresses.
2. Check inbox and spam, and that the headers show SPF, DKIM and DMARC passing.
3. Send to a non-existent address and confirm the bounce report arrives.
4. If anything fails, set `EMAIL_PROVIDER=resend`, remove `MAIL_TRANSPORT` from the
   Worker, and restart. Leave Resend's account and DNS in place until you are confident.
