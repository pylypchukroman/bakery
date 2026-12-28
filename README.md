# Bakery

A production-first planning system for a wholesale bakery.

Not a B2B ordering portal: a tool that turns delivery demand into a shift plan (what to mix, when, and what to prepare ahead) and into the ingredients that must be on the shelf in time.

## Documentation

- [Product and architecture plan](docs/plan.md)
- [Glossary](GLOSSARY.md)
- [Architecture decision records](docs/adr/)
- [Example Order Sheets](data/examples/)

## Development

Needs Node 26, npm and Docker.

```sh
npm install
npm run db:up                  # Postgres 17 in Docker (container bakery-postgres, port 54329)
cp .env.example .env.local     # then set BETTER_AUTH_SECRET
npm run db:migrate
npm run db:seed                # two Organizations, each with one org_admin
npm run dev
```

To try every screen with realistic examples, run `npm run db:demo` after the seed. It fills Wattle Street Bakery with Suppliers, Stock Items, Preps, Recipes, Shifts, stages, a Stock Count, Purchase Orders and Orders up to 3 days ahead, all dated relative to today, with a few deliberate problems (a short Stock Item, uncounted ones, an overdue Purchase Order, Products without stages). It only adds what's missing and never changes or deletes existing data, so running it again changes nothing.

Sign in as `admin@wattle-street.test` (the bakery) or `admin@second-bakery.test` (an empty second Organization), with the `SEED_PASSWORD` from `.env.local`.

An org admin manages staff and the timezone at `/settings`. There is no email service yet: inviting someone shows a link (`/invite/<token>`, valid 7 days) for the admin to send them; opening it lets them set a password (or confirm their existing one) and signs them in to that Organization. Someone who belongs to several Organizations works, after signing in, in the one they joined most recently.

After changing `src/server/db/schema.ts`, run `npm run db:generate` to write a migration into `drizzle/`.

## Tests

```sh
npm run db:up   # once
npm test
```

Tests run against real Postgres. Each run migrates a throwaway template database, each test file gets its own copy of it, and every table is emptied before each test. Nothing touches the dev database, and several runs (for example from different worktrees) can share the container at once. Set `TEST_DATABASE_ADMIN_URL` to use a different server.

## Code layout

- `src/server/`: domain modules (plain TypeScript). Every operation takes a `RequestContext` (organization, user, role) built on the server from the session; none accepts an organization id from the client.
- `src/app/`: Next.js pages and route handlers, thin callers of the domain modules.
- `tests/support/`: the test database harness.
- `src/components/ui/`: shadcn/ui components (copied in, themed from the tokens); `src/components/`: the app's own shared pieces.

## Styling

Tailwind CSS v4 and shadcn/ui, always dark on screen ([ADR-0003](docs/adr/0003-styling-foundation.md)). Every colour, type size, spacing step and radius is a token in `src/app/globals.css`; Tailwind's default palette is switched off, so use the token utilities (`bg-card`, `text-muted-foreground`, `text-brand`, …) and never a literal colour. Status colours (`destructive`, `warning`, `success`) always go with an icon or a word: use `StatusText` / `StatusPanel` from `src/components/status.tsx`. Quantities get `tabular-nums`.

Two densities share the tokens: compact (the default) and large-touch for production pages. Put `data-density="touch"` on a page, a section or a single `Button` and its controls grow to 44 px with 18 px text (`h-control`, `text-control`, `text-quantity` follow it). Printing hides the header (`data-print="hide"`) and prints black on white.

## Status

Phase 1 in progress: sign-in, Organizations, staff and roles.
