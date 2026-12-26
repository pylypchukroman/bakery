# Production-first bakery system (your bakery → SaaS later)

This is a **product plan**, not the start of the code. Terms come from [GLOSSARY.md](../GLOSSARY.md); decisions worth remembering are in [docs/adr/](adr/).

Founding decisions:

- We are not building another ordering platform.
- The first user is **your bakery** (you are the baker and know the process from the inside).
- The architecture is **SaaS-ready from day one** (`organizationId` on every table).
- The biggest pain is **production**: how much to bake, when, and what to prepare ahead.
- The core is the **Production Plan**. Order storage, Recipes, stock and the Forecast either feed the plan or are derived from it.

---

## What changed from the previous plan

The previous plan kept only spec + demand + planner in the MVP and postponed recipes, stock and forecasting.

Now in scope:

- **A database of all Orders**, imported from Order Sheets (Excel spreadsheets) for both history and live demand. Ordermentum CSV import comes later, once a real export is available.
- **Recipes** on two levels: Prep → Product.
- **Stock**: Stock Counts, Purchase Orders, and a Purchase List per Supplier.
- **Forecast** of Product demand from past periods.

The principle is unchanged: orders are only input. The product is the **shift plan on the baker's bench**, and purchasing and forecasting are built on top of it.

Cafés keep ordering the way they do now (Ordermentum, phone, WhatsApp). Standing Orders stay in Ordermentum; see [ADR-0001](adr/0001-standing-orders-stay-in-ordermentum.md).

---

## Why not a clone (market in brief)

Ordermentum, Upstock and Fresho already handle: catalogue, customer pricing, standing orders, cutoff, **SKU totals after cutoff**, invoices, sometimes POD.

Cybake, Streamline and BakeIQ already do bakery ERP, but they are heavy, expensive, or not fitted to your particular shift rhythm.

**What a "production report" lacks but a bakery has:**

- Work day ≠ Delivery Date (croissants are laminated on a different day from when they ship).
- Stages: mix → bulk → shape → retard → bake → finish.
- Make-ahead, levain and lamination lead times.
- Batch size and deck/oven capacity: not "47 ordered, bake 47".
- Production Buffer for waste, retail and staff.
- A plan **for the night and the morning separately**, not one list per day.
- Butter for croissants is needed on lamination day, not delivery day, and purchasing must know that.

---

## Problem

Every day the baker manually translates "what ships tomorrow" into "what to mix tonight / shape overnight / bake at 4 am", then works out in their head whether there is enough flour and butter and what to order from suppliers. Mistakes here mean waste, underbaking, extra hours, spoiled product, or a shift stopped for a missing ingredient.

MVP roles (within one bakery):

- `org_admin`: products, recipes, production rules, suppliers, users.
- `production`: order import, shift plan, adjustments, Stock Counts, Purchase Orders, printing sheets.
- `baker` (optionally the same login): shift sheets only.

**Not in the MVP:** wholesale customer login, sales, driver.

---

## Core process

```mermaid
flowchart TD
  sheet[Order Sheet .xlsx] --> orders[Orders]
  manual[Phone / WhatsApp] --> orders
  orders --> forecast[Forecast]
  orders --> demand[Demand]
  forecast --> demand
  demand --> plan[Production Plan]
  spec[Product stages + Production Buffer] --> plan
  plan --> sheets[Mix / Shape / Bake sheets]
  plan --> usage[Stock Item usage by date]
  recipes[Recipes: Prep → Product] --> usage
  usage --> stock[Stock on Hand]
  counts[Stock Counts] --> stock
  received[Purchase Orders received] --> stock
  stock --> purchase[Purchase List]
  usage --> purchase
```

1. **Orders** arrive from an Order Sheet or are entered by staff; each has an Order Source.
2. **Demand** per Product and Delivery Date: before the Order Cutoff, the larger of (Orders, Forecast); after it, Orders only.
3. The **Production Plan** spreads Demand + Production Buffer across work dates and shifts according to each product's stages.
4. **Recipes** turn the plan into Stock Item usage by date.
5. **Stock on Hand** = last Stock Count − planned usage + Purchase Orders received. Until the Production Plan exists, usage is Demand × Recipe on each Delivery Date ([ADR-0004](adr/0004-stock-usage-from-orders-until-production-plan.md), [ADR-0005](adr/0005-stock-usage-from-demand-until-production-plan.md)).
6. The **Purchase List** shows what to order from each Supplier, and by when.
7. Manual overrides of the plan and the Forecast never change the Orders.

---

## Model

### Orders and Demand

- An **Order** is one Customer, one Delivery Date, with lines per Product.
- **Order Source**: `ordermentum`, `phone`, `whatsapp`, `email`, `other`. All rows of one Order share a source.
- **Order Sheet** import is a manual `.xlsx` upload: a one-off load of the full history, then daily after the cutoff.
- Format: one row per Product on an Order; columns `Delivery Date`, `Customer`, `Product`, `Quantity`, `Source`, optional `Order Ref` and `Notes`. Spec and examples: [data/examples/](../data/examples/).
- Re-importing replaces the lines of each Order (Customer + Delivery Date) the sheet contains, instead of duplicating them.
- A product name from a sheet is matched to a Product once (`ProductAlias`), and a customer name to an existing or new Customer once (`CustomerAlias`). Unmatched names block the import; nothing is skipped silently.
- Every invalid row is reported with its row number and reason; an import with errors saves nothing.
- Ordermentum CSV import is a later, second importer into the same Orders.
- **Order Cutoff**: one per bakery, relative to the Delivery Date (e.g. 14:00 the day before).
- **Horizon** for Demand and the Purchase List: 7 days, adjustable in settings.

### Forecast

See [ADR-0002](adr/0002-forecast-products-per-customer.md).

- Median of the same weekday over the last 6 weeks, per Customer × Product, then summed per Product.
- **Exceptional Days** (holidays, closures, a broken oven) are left out of the history.
- **Forecast Override**: a manual quantity for a Product on a date, with a reason.
- No ML until the simple rule's error has been measured on real data.

### Production

For each product (croissant example):

- Delivery on Tuesday.
- Shape/retard: Monday evening or Tuesday night.
- Mix/laminate: Sunday or Monday, depending on **your** rules.
- Bake: early Tuesday.

Product spec fields:

- `stages[]`: `{ name, offsetHoursFromDelivery, shiftHint, sortOrder }`
- `batchSize` (nullable; if absent, show pieces)
- `piecesPerTray` (nullable)
- `bufferPercent`: the Production Buffer
- `active`

### Recipes

- A **Prep** (croissant dough, levain, sourdough base, pastry cream, caramel sauce) has its own Recipe per batch and may contain other Preps.
- A **Product** uses a weight of a Prep plus extras (chocolate, seeds) and Packaging.
- Each Recipe line is consumed at a particular stage. Defaults:
  - a Prep's Ingredients on that Prep's mix day;
  - a Product's extras on its shape/bake day;
  - Packaging on the Delivery Date.
- The stage can be changed for any line.
- Usage is calculated from what the plan says to **make** (including the Production Buffer), not from raw Demand.

Hydration as a separate tool, and costing: not now.

### Stock and purchasing

- A **Stock Item** is an Ingredient or Packaging, with a base unit (kg, l, each), fixed once it exists.
- Each Stock Item has one preferred **Supplier**, a pack size, and a **Safety Stock** (default 0).
- Each Supplier has a lead time / order deadline and delivery days.
- A **Stock Count** is a physical count that resets Stock on Hand.
- **Stock on Hand today** is calculated, never stored: latest Stock Count − usage from Delivery Dates after its date up to today. For now usage comes from Demand × Recipe, not the Production Plan: delivered Orders up to today, and each later day's Demand in the projection; see [ADR-0004](adr/0004-stock-usage-from-orders-until-production-plan.md) and [ADR-0005](adr/0005-stock-usage-from-demand-until-production-plan.md).
- A **Purchase Order** records "ordered from Supplier"; the orders themselves are still placed by phone/email. Receiving it adds the quantity to Stock on Hand.
- **Purchase List** per Supplier: need until the next delivery − Stock on Hand − already ordered + Safety Stock, rounded up to whole packs, with an "order by" date.

---

## Build order

1. **Orders**: database, Order Sheet import, manual entry.
2. **Recipes + Production Plan**: Products, Preps, stages; mix/shape/bake sheets from real Orders.
3. **Stock and purchasing**: Stock Counts, Purchase Orders, Purchase List.
4. **Forecast**: prediction, and Demand that includes the Forecast before the cutoff.

Import comes first because every later step needs real Orders, and by step 4 the history is already loaded and checked.

**Changed in practice:** stock and purchasing (step 3) are being built before the Production Plan, with usage estimated as Demand × Recipe, and the core of the Forecast rule (median per Customer, Order Cutoff) arrives with them rather than in step 4. Exceptional Days, Forecast Overrides and the forecast-error view stay in step 4. See [ADR-0005](adr/0005-stock-usage-from-demand-until-production-plan.md).

**Not in this plan:** café portal, price lists, payments, Xero, routes, driver, AI chat, order NLP, Standing Orders in the app, Ordermentum CSV import (later), automatic sync with the Ordermentum API, sending Purchase Orders to suppliers.

**Later:** packing by customer, shorts/subs → delivery / POD → onboarding a second bakery (SaaS).

**AI later, not first:** not a chatbot. Quantities in the plan and in purchasing are always calculated by code, never by an LLM.

---

## Data (SaaS-ready, one live bakery)

Every table has `organizationId`.

- `Organization`, `User`, `Membership`, `OrganizationSettings` (cutoff, horizon)
- `Customer`, `CustomerAlias` (name from a sheet → Customer)
- `Order` (customer, deliveryDate, source, externalNumber), `OrderLine`
- `ImportBatch` (file, when, who, result)
- `Product`, `ProductCategory`, `ProductAlias` (name from a sheet → Product)
- `ProductStage`
- `Prep` (type: dough, pastry, cream, sauce, filling, glaze or other; yield in kg, l or each)
- `RecipeLine` (owner: Product or Prep; component: Stock Item or Prep; quantity; consumption stage)
- `ProductionPlan` (per `workDate`), `ProductionPlanLine` (product/prep, stage, qty, batchCount, trayCount, overrideQty)
- `StockItem` (kind: ingredient | packaging, unit, packSize, safetyStock, preferredSupplierId)
- `Supplier` (leadTime, delivery days)
- `StockCount`, `StockCountLine`
- `PurchaseOrder`, `PurchaseOrderLine` (ordered / received)
- `ForecastOverride`, `ExceptionalDay`
- `AuditLog`

Tenancy: a filter on every query from day 1. RLS before any second real tenant's data.

---

## Stack

One developer, SaaS later:

- Next.js App Router, TypeScript
- PostgreSQL + Drizzle
- Auth.js or Better Auth
- Inngest: recalculate the plan and Purchase List after an import / every evening
- Vercel + Neon
- Tailwind CSS v4 + shadcn/ui, always dark on screen, light print styles for bench sheets ([ADR-0003](adr/0003-styling-foundation.md))

No NestJS, no client app, no maps, no OpenAI.

The portfolio complexity here is **the domain engine and tenancy**, not the number of services.

---

## API modules

- `auth`, `organizations`, `users`
- `orders` (import, manual entry, aliases)
- `customers`
- `products` (stages, recipes), `preps`
- `production` (generate, get-by-date, override, print)
- `stock` (items, counts, on-hand)
- `purchasing` (suppliers, purchase list, purchase orders)
- `forecast` (get, overrides, exceptional days)
- `audit`

UI: one application:

- `/production`, `/production/[date]`: shift plan
- `/orders`, `/orders/import`
- `/products`, `/products/[id]`, `/preps`
- `/stock`, `/stock/count`
- `/purchasing`, `/suppliers`
- `/forecast`
- `/customers`, `/settings`

No `/shop`.

---

## Security

The same SaaS rules: IDOR tests across two orgs, RBAC on the API, Zod validation. Real Order Sheets contain customer names: uploaded files are not public, and real samples are not committed (`data/samples/` is git-ignored; `data/examples/` holds only fictional data). No AI creating a plan without rules.

Typical mistakes we avoid: "SUM(qty) as bake list" and "SUM(recipe × orders) as shopping list" without stages and dates.

---

## Roadmap

**Phase 0: your process on paper (required before code)**

- 8–15 real SKUs: name, delivery days, stages relative to delivery, batch / deck, buffer.
- Preps and Recipes for those SKUs.
- 10–20 main Stock Items: Supplier, pack size, lead time, delivery days.
- Your real orders moved into the Order Sheet format (start from `data/examples/orders-example.xlsx`).

DoD: a SKU → stages → recipes table you accept as the truth of the shift.

**Phase 1: Foundation**

Repo, database, auth, org. Seed: your bakery + an empty second one.

DoD: the second org cannot see the first org's data.

**Phase 2: Orders**

Customers, CustomerAlias, Products, ProductAlias, Order Sheet import, manual entry, full history.

DoD: the full order history is in the database; re-importing the same file duplicates nothing; every unmatched name is shown.

**Phase 3: Recipes + Planner**

Stages, Preps, Recipes, `generatePlan(orgId, from, to)`: deterministic and covered by tests.

DoD: a croissant delivered on Wednesday appears in mix/shape on the right work days, and the mix sheet shows kg of dough, not pieces.

**Phase 4: Bench**

Shift dashboard, printing, override, audit.

DoD: you run one real shift from a sheet produced by the system, not from Excel.

**Phase 5: Stock + Purchasing**

Stock Items, Suppliers, Stock Counts, Purchase Orders, Purchase List.

DoD: one week of purchasing is done from the Purchase List, and no shift stops for a missing ingredient.

**Phase 6: Forecast**

Forecast, Exceptional Days, Forecast Override, Demand before cutoff.

DoD: forecast error per Product is visible on past weeks; the 7-day plan never falls below actual Orders.

---

## First 10 tasks (after Phase 0)

1. The SKU table with stages and recipes (you fill it in; it is the engine's spec).
2. Scaffold Next.js + Drizzle + auth + `organizationId`.
3. Two-org isolation test.
4. Customers, CustomerAlias, Products, ProductAlias.
5. Order Sheet parser + ImportBatch, tested against `orders-example.xlsx` and `orders-example-errors.xlsx`.
6. Idempotent import and manual Order entry.
7. Stages, Preps, RecipeLines.
8. `generatePlan(orgId, from, to)`: tests on 2–3 SKUs.
9. The `/production/[date]` page (mix / shape / bake) + printing.
10. Override + audit.

---

## What to capture from your shift (Phase 0)

- Which 10 products make up 80% of volume?
- For each: when are mix, shape, retard and bake relative to dispatch time?
- Do you plan by calendar day or by shift (14:00–22:00 / 22:00–6:00)?
- Do you bake extra? How much, and for what?
- Which Preps are shared by several products?
- Which ingredients run out most often? Who supplies them, how often do they deliver, and how far ahead must you order?
- What breaks a week: holidays, a broken oven, a late hotel order?
- What is the sheet today: Excel, paper, memory? What is on it, and what is missing?

---

## Final frame

- **Product:** a bakery production and purchasing planning system, not a B2B shop.
- **First customer:** your bakery.
- **Problem:** translating delivery demand into work by stage and shift, and then into ingredients that must be on hand in time.
- **Order:** Orders → Recipes + Planner → Stock + Purchasing → Forecast.
- **Risk:** building "sum of orders" and calling it production. The second risk is never running the system on a live shift.
- **Stack:** Next.js, TS, Postgres, Drizzle, Auth.js, Inngest, Vercel + Neon.
- **AI:** not first; code calculates the quantities.
- **SaaS:** tenancy from day 1; selling to others only after your own shift already runs from this plan.
