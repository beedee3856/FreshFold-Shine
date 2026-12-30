# Testing

```bash
./scripts/dev-db.sh        # or point DATABASE_URL at a server where databases can be created
npm run typecheck
npm run build
npm test
```

`tests/e2e.ts` creates a throwaway database `laundry_e2e`, seeds it, starts the built app with a **fake** Safaricom
server and drives the HTTP API. It covers registration, ordering, slot capacity under concurrency, payments
(failed, forged and duplicate callbacks), driver flow and GPS rules, live events, permissions, reports and exports.

It does not contact real Safaricom, Paystack, SMS, email or WhatsApp services. Test those with sandbox
credentials after configuring them. Camera scanning and real GPS should be checked on actual phones.

To verify idle sign-out, sign in to any portal, leave it untouched for five minutes, and confirm that the
session is revoked and the browser returns to the sign-in page. Activity in another authenticated tab should
keep the session active.
