# Laundry and car wash management platform

One Next.js app and one PostgreSQL database serving five interfaces:

| Interface | Address |
|---|---|
| Public website | `/` |
| Customer portal | `/account` |
| Administration | `/admin` |
| Employee portal | `/staff` |
| Driver portal | `/driver` |

The business name, logo, colours, prices, services, hours and message templates are edited in the admin screens.

## Quick start (development, Linux x64, Node 20+)

```bash
npm install
./scripts/dev-db.sh                 # local PostgreSQL on 127.0.0.1:5433
cp .env.example .env                # then set the three lines below
#   DATABASE_URL="postgresql://postgres@127.0.0.1:5433/laundry"
#   APP_URL="http://localhost:3000"
#   SEED_DEMO="true"
npm run db:migrate
npm run db:seed
npm run dev
```

With `SEED_DEMO="true"` these accounts exist, all with password `Demo1234!`:
`admin@`, `manager@`, `laundry@`, `wash@`, `cashier@`, `driver@`, `customer@` `example.com`.

## Documentation

- [Setup, integrations and deployment](docs/SETUP.md)
- [Administrator guide](docs/ADMIN.md)
- [Testing](docs/TESTING.md)

## Code layout

```
prisma/            schema, migration, seed
src/server/        authentication, permissions, business rules (services/), HTTP API (api/)
src/components/    user interface for each portal
src/app/           pages and the two API entry points (REST and live events)
tests/e2e.ts       end-to-end acceptance test
```

Money is stored as integer cents. Every API route checks permissions on the server.
Live updates use PostgreSQL `LISTEN/NOTIFY` over Server-Sent Events, so no separate realtime service is needed.
