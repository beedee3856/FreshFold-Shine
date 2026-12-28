# Setup, integrations and deployment

## Deployment

The app needs a **long-running Node server** (VPS, Render, Railway, Fly.io, a container host). It holds open
connections for live updates and runs a timer for reminders and recurring orders, so serverless hosting such as
Vercel Functions is not a good fit without changes.

### Docker Compose

```bash
cp .env.example .env       # set APP_URL, ADMIN_EMAIL, ADMIN_PASSWORD, POSTGRES_PASSWORD
docker compose up -d --build
```

Put an HTTPS reverse proxy (Caddy, Nginx, the host's load balancer) in front of port 3000. The proxy must send
`X-Forwarded-Proto` and `X-Forwarded-For`, and must not buffer `/api/events`.

### Without Docker

```bash
npm ci
npm run build
npm run db:migrate
npm run db:seed      # safe to run again; creates the first administrator
npm start
```

With a managed database (for example Supabase or Neon), use a direct or session-mode connection string.
Transaction-mode poolers do not support `LISTEN`, so live updates would stop.

## Integrations

Secrets go in environment variables only. **Admin → System Settings → Payments** shows which are configured.
Anything not configured is reported as unavailable; nothing pretends to work.

### M-Pesa (Daraja)
1. Create an account and an app at <https://developer.safaricom.co.ke>.
2. Sandbox: copy the consumer key and secret, and the test shortcode and passkey from the Lipa na M-Pesa simulator page.
3. Production: apply to "Go Live" with your own Paybill or Till; Safaricom issues the production credentials.
4. Set the `MPESA_*` variables. `APP_URL` (or `MPESA_CALLBACK_BASE_URL`) must be public HTTPS.
5. The STK callback is `/api/payments/mpesa/callback/<MPESA_CALLBACK_SECRET>`.
6. For direct Paybill/Till payments, register these C2B URLs with Daraja:
   `/api/payments/mpesa/c2b/<secret>/validation` and `/api/payments/mpesa/c2b/<secret>/confirmation`.
   Some Safaricom products reject URLs containing the word "mpesa"; if registration is refused, add a
   reverse-proxy alias that forwards a neutral path to these.

A payment is marked successful only after the server confirms it with Safaricom's status query.

### Cards (Paystack)
Get the secret key from the Paystack dashboard, set `PAYSTACK_SECRET_KEY`, and set the webhook to
`<APP_URL>/api/payments/paystack/webhook`.

### Email, SMS, WhatsApp
- Email: any SMTP provider, as `SMTP_URL` and `MAIL_FROM`.
- SMS: create an app at <https://africastalking.com>; a sender ID needs separate approval.
- WhatsApp: create a Meta developer app with the WhatsApp Cloud API, a permanent token, a phone number ID and an
  approved message template (`WHATSAPP_TEMPLATE`).

In-app notifications always work without any of these.

### Maps and location
Maps use OpenStreetMap; the driver's "Navigate" button opens Google Maps. The public OpenStreetMap tiles and the
public OSRM routing server have fair-use limits, so use a paid tile provider or your own OSRM for real volume.
Browsers only share GPS over HTTPS, and only while the driver keeps the job screen open. A web app cannot track
in the background.

## Backup and recovery

Everything, including uploaded images, is in PostgreSQL.

```bash
pg_dump "$DATABASE_URL" -Fc -f backup-$(date +%F).dump              # schedule daily, copy off the server
pg_restore --clean --if-exists -d "$DATABASE_URL" backup-YYYY-MM-DD.dump
```

Test a restore into a spare database regularly. Keep a secure copy of your environment variables too.

## Before going live
- Remove `SEED_DEMO` and `EXPOSE_DEV_CODES`; start from an empty database so no demo accounts exist.
- Change the administrator password, then replace sample prices, hours, contacts and website text.
- Make one real, small M-Pesa payment and one refund record.
- Have the privacy notice and terms reviewed; Kenya's Data Protection Act applies to customer data.

## Known dependency advisories (as of December 2026)
`npm audit` reports advisories in Next.js's bundled PostCSS and Prisma's config loader (both build-time), in
ExcelJS's archive reader (the app only writes spreadsheets) and in Zod 3 (request bodies are size-limited).
Clearing them needs major upgrades (Next 16, Prisma 7, Zod 4). Plan those upgrades, rerun `npm test`, and check
`npm audit` again before launch.
