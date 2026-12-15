# Panchita POS (demo)

A touch-screen point of sale and inventory system I designed, built and installed for a family bakery in the Biobío region of Chile, as my professional internship (Práctica Profesional II, Universidad del Bío-Bío, Computer Engineering). The real system runs the shop's daily sales.

**This repository is a demo.** It holds the cash register app and its API with invented data (products, staff, suppliers and a week of sales). The shop's real data, its production setup and its integrations with Chile's tax service (SII) and the receipt printer are not included. Full source available on request.

![Checkout](docs/screenshots/checkout.png)

## The problem it solves

- **Slow checkout while weighing bread:** products sold by weight, barcode scanning and quick-pick buttons on an 18.5" touch screen.
- **Cash that didn't add up at the end of a shift:** opening float, cash in and out with admin approval, and a guided shift close with expected vs. counted cash.
- **No view of stock:** inventory with low-stock and expiry alerts, purchase orders and goods receipt.

## Features

| Area | What it does |
|---|---|
| Sales | Barcode and touch catalog, products by weight, cash, card and bank transfer, void with admin approval |
| Cash register | Shift open and close, cash in and out, closing summary and history |
| Inventory | Products and variants, categories, recipes for in-house production, low-stock and expiry alerts |
| Purchasing | Purchase orders, goods receipt, supplier invoices matched to orders |
| Customer orders | Cake and special orders with down payment and balance |
| Reports | Sales by day, product and payment method |
| Users | Admin and cashier roles, JWT sessions, admin credentials for sensitive actions |

## Screenshots

| Shift close | Inventory alerts | Reports |
|---|---|---|
| ![Shift close](docs/screenshots/shift-close.png) | ![Inventory](docs/screenshots/inventory.png) | ![Reports](docs/screenshots/reports.png) |

## Stack

- **Frontend:** React, TypeScript, Vite, Tailwind CSS (touch-first UI)
- **Backend:** Node.js, Express, TypeORM, PostgreSQL, JWT
- **Infrastructure:** Docker Compose
- **Quality:** Jest tests on the frontend (30 tests) and on the API against a real Postgres (sales, products, suppliers), GitHub Actions CI with tests, build, Docker image builds and secret scanning (gitleaks)

## Architecture

```
Touch POS (React) ──► API (Express + TypeORM) ──► PostgreSQL
```

In the shop, a small Windows agent drives the thermal receipt printer and a separate read-only app shows reports to the owner remotely. Those parts are not in this demo.

## Run it

```bash
git clone <this repo>
cd <this repo>
docker compose up --build
```

Open http://localhost:5173 and sign in with:

| Role | RUT | Password |
|---|---|---|
| Admin | 11.111.111-1 | demo1234 |
| Cashier | 22.222.222-2 | demo1234 |

The database starts from `DB/demo/01-demo.sql`, which holds the schema and the invented data. The incremental migrations used in production are in `DB/`.

## What I learned

- Gathering requirements with a non-technical owner and turning them into small, testable releases.
- Designing for the real counter: big touch targets and barcode-first flows.
- Running software in production for a real business: database migrations, backups, and fixing issues the cashiers reported.

## Author

Jhosept Ruiz, Computer Engineering, Universidad del Bío-Bío.
