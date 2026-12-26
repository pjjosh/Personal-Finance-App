# Personal Finance App — Agent Instructions

## Project overview

This repository contains a private, single-user personal finance app.

The app:
- Runs primarily as an iPhone app built with Expo + React Native.
- Uses Supabase Postgres as the canonical source of truth.
- Uses Supabase Edge Functions for privileged backend operations.
- Uses Plaid to connect financial institutions and ingest financial data.
- Uses local SQLite only as a disposable cache for fast/offline reads.

The detailed product and technical specification lives in:

- `docs/architecture.md`

Read that document before making architectural or financial-model changes.

---

## Core architecture

These decisions are intentional and should not be changed without explicit instruction.

### Source of truth

Supabase Postgres is the canonical database.

SQLite on the device is:
- a cache
- disposable
- rebuildable from Supabase

Do not design features that depend on SQLite being authoritative.

### Backend

Use Supabase Edge Functions for:
- Plaid API calls
- Plaid token exchange
- webhook handling
- privileged database operations
- scheduled synchronization jobs

Do not introduce another backend platform unless explicitly requested.

### Plaid

Plaid is an external data provider, not the application's domain model.

Plaid-specific schemas and response objects should terminate inside provider adapter code.

Domain/UI code should use app-owned types.

Never call privileged Plaid APIs directly from the mobile client.

Never expose:
- Plaid access tokens
- PLAID_SECRET
- Supabase secret/service-role keys
- database credentials

to the mobile app.

Use the existing hosted Production account and connected Chase Item for
manual app testing on the iPhone. Treat edits there as real financial data.
Keep automated tests and migration validation local with synthetic data.
Use Plaid Sandbox for provider integration experiments and new linking flows.

Keep new Production linking disabled. Do not create Production Plaid Items for testing.

---

## Financial invariants

These rules must be preserved throughout the system.

### Money

Do not use JavaScript floating-point values for currency calculations.

Prefer integer minor units:
- `$12.34` → `1234`

Use exact numeric values where fractional investment quantities require them.

### Transfers

Internal transfers are not spending or income.

Examples:
- checking → savings
- checking → brokerage
- checking → owned credit card payment
- transfers between owned accounts

Credit-card payments must not inflate spending totals.

### Investments

Buying securities is not ordinary spending.

Moving cash into a brokerage account is a transfer.

Investment activity should remain distinct from ordinary monthly budgeting.

### Provider updates

Provider synchronization must never overwrite user-owned data such as:
- category overrides
- merchant overrides
- notes
- manual transfer decisions
- hidden-account preferences

### Pending transactions

Pending and posted versions of the same transaction must not both count toward final spending.

Pending-to-posted reconciliation must preserve relevant user edits.

### Refunds

Refunds should reduce net spending for the appropriate category when a reliable relationship exists.

Do not fabricate links between transactions when confidence is low.

---

## Database rules

All schema changes must be implemented using Supabase migrations.

Do not manually alter the production schema outside migrations.

Every client-accessible financial table must:
- include `user_id`
- have Row Level Security enabled
- have explicit RLS policies

Server-only integration tables should live in a private/non-exposed schema.

Provider records should retain stable provider IDs where available.

Synchronization writes must be idempotent.

Duplicate webhook delivery or job retries must not create duplicate financial records.

---

## Security rules

Financial data is sensitive.

Never log:
- Plaid access tokens
- authorization headers
- full bank account numbers
- Supabase secret keys
- raw credentials

Avoid logging full Plaid payloads unless explicitly required for local debugging.

Production logs should contain only sanitized operational information.

Use least-privilege access.

Client authorization must rely on Supabase Auth + RLS.

Face ID or device lock is a local privacy feature and does not replace backend authorization.

---

## Mobile architecture

Use Expo + React Native + TypeScript.

Use Expo Router for navigation.

The main tabs are:

1. Home
2. Transactions
3. Budget
4. Accounts
5. Settings

Keep feature logic organized by domain.

Preferred structure:

```text
mobile/
  app/
  src/
    components/
    features/
    hooks/
    lib/
    repositories/
    services/
    theme/
    types/
