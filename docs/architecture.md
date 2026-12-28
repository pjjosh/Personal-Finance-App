# Personal Finance App — Architecture

## 1. Overview

This project is a private, single-user personal finance application designed primarily for iPhone.

The app automatically aggregates financial data from the owner's institutions and provides:

* account balances
* transaction history
* monthly budgeting
* spending categorization
* income and savings tracking
* investment holdings
* retirement accounts
* recurring expenses and income
* net-worth history
* financial insights

Initial institutions:

* Chase

  * checking
  * credit card
* Fidelity

  * retirement accounts
* Charles Schwab

  * brokerage accounts

The user should not need to manually upload CSV files during normal use.

---

# 2. Product Principles

## 2.1 Automatic by default

Financial data should synchronize automatically using Plaid webhooks and scheduled reconciliation jobs.

Opening the app should show recent financial information without requiring manual imports.

CSV/JSON import may exist later as a recovery or migration feature, but is not the normal ingestion path.

## 2.2 Supabase is the source of truth

Supabase Postgres is the canonical application datastore.

The iPhone may maintain a local SQLite cache, but the cache is:

* disposable
* reconstructable
* not authoritative

A new phone should be able to restore the complete application state by authenticating and synchronizing from Supabase.

## 2.3 Plaid is an ingestion provider

Plaid is responsible for communicating with banks and brokerages.

Plaid is **not** the application's domain model.

All Plaid responses must be normalized into application-owned models before entering the rest of the system.

This allows Plaid to eventually be replaced or supplemented by another provider without rewriting the UI or financial calculations.

## 2.4 Financial correctness is more important than cleverness

The application must correctly distinguish:

* purchases
* income
* refunds
* internal transfers
* credit-card payments
* investment transfers
* security purchases and sales

Incorrectly counting transfers as spending is considered a serious correctness bug.

---

# 3. High-Level Architecture

```text
                 Financial Institutions

           Chase     Fidelity     Schwab
              \         |          /
               \        |         /
                    PLAID
                      |
             APIs + Webhooks
                      |
                      v
          Supabase Edge Functions
                      |
             normalization layer
                      |
                      v
              Supabase Postgres
              CANONICAL DATABASE
                      |
                authenticated API
                      |
                      v
             Expo / React Native
                 iPhone App
                      |
                      v
                 SQLite cache
```

The system has four major layers:

1. External financial institutions
2. Plaid
3. Supabase backend
4. Native mobile client

---

# 4. Technology Stack

## Mobile

* Expo
* React Native
* TypeScript
* Expo Router
* TanStack Query
* expo-sqlite
* expo-secure-store
* Zod

## Backend

* Supabase Postgres
* Supabase Auth
* Supabase Edge Functions
* Supabase Cron
* Row Level Security

## Financial data

* Plaid Hosted Link
* Plaid Transactions
* Plaid Investments
* Plaid webhooks

---

# 5. Repository Structure

Target structure:

```text
finance-app/
│
├── mobile/
│   ├── app/
│   │   ├── (auth)/
│   │   ├── (tabs)/
│   │   ├── account/
│   │   ├── transaction/
│   │   └── connect/
│   │
│   ├── src/
│   │   ├── components/
│   │   ├── features/
│   │   ├── hooks/
│   │   ├── lib/
│   │   ├── repositories/
│   │   ├── services/
│   │   ├── theme/
│   │   └── types/
│   │
│   └── package.json
│
├── scripts/
│   ├── link.mjs
│   └── install-iphone.mjs
│
├── supabase/
│   ├── migrations/
│   ├── functions/
│   │   ├── _shared/
│   │   ├── create-link-token/
│   │   ├── exchange-public-token/  (retired, returns 410)
│   │   ├── plaid-webhook/
│   │   ├── sync-transactions/
│   │   ├── sync-investments/
│   │   └── reconcile-items/
│   │
│   ├── tests/
│   └── config.toml
│
├── docs/
│   └── architecture.md
│
├── AGENTS.md
└── README.md
```

---

# 6. Data Ownership

## Supabase owns

The canonical versions of:

* institutions
* accounts
* transactions
* categories
* category rules
* budgets
* balance history
* securities
* holdings
* investment transactions
* recurring streams
* monthly summaries
* net-worth history

## Mobile owns

Only temporary or device-specific state such as:

* local cache
* navigation state
* UI preferences
* Face ID lock state
* cached server responses

The mobile cache may be deleted at any time without losing canonical financial data.

## Plaid owns

External provider state such as:

* institution connectivity
* Plaid Item state
* provider transaction identifiers
* provider security identifiers

Plaid data is copied and normalized into our canonical data model.

---

# 7. Core Data Model

## User

```text
profiles
```

Contains application preferences such as:

* timezone
* currency
* display name

The initial application supports exactly one owner, but tables should still use `user_id`.

---

## Institution

```text
institutions
```

Represents:

```text
Chase
Fidelity
Charles Schwab
```

Example fields:

```text
id
user_id
provider
provider_institution_id
name
logo_url
primary_color
```

---

## Account

```text
accounts
```

Examples:

```text
Chase Checking
Chase Sapphire
Fidelity 401(k)
Schwab Brokerage
```

Important fields:

```text
id
user_id
institution_id

provider
provider_account_id

name
official_name
nickname

type
subtype

current_balance_minor
available_balance_minor

currency_code

is_hidden
is_active

balance_as_of
```

Provider account IDs must be retained for synchronization.

---

# 8. Money Representation

Currency calculations must not use JavaScript floating-point values.

USD values are stored as integer cents.

Example:

```text
$12.34
```

becomes:

```text
1234
```

Example:

```typescript
const amountMinor = 1234;
```

Fractional security quantities are stored using an exact decimal/numeric type rather than integer cents.

Example:

```text
12.48291 shares
```

may use Postgres `numeric`.

---

# 9. Transaction Model

Transactions are the core ledger.

```text
transactions
```

Important fields:

```text
id

user_id
account_id

provider
provider_transaction_id

pending_transaction_provider_id

transaction_date
authorized_at
posted_at

merchant_name_raw
merchant_name_clean
merchant_name_override

description_raw

amount_minor
currency_code

pending

provider_category_primary
provider_category_detailed

category_id
category_source

cashflow_type
cashflow_source

is_transfer
transfer_group_id

recurring_stream_id

note

excluded_from_budget

removed_at

created_at
updated_at
```

---

# 10. Canonical Transaction Sign Convention

The application uses:

```text
positive amount = money coming in
negative amount = money going out
```

Examples:

```text
Paycheck
+$4,000

Restaurant
-$42

Refund
+$42
```

Plaid-specific sign conventions must be converted at the ingestion boundary.

UI and financial calculations should not need to understand Plaid sign behavior.

---

# 11. Transaction Classification

Every transaction receives a `cashflow_type`.

Possible initial values:

```text
income
expense
transfer
investment
adjustment
```

Examples:

```text
Salary
→ income

Chipotle
→ expense

Checking → Savings
→ transfer

Checking → Brokerage
→ transfer

Credit-card payment
→ transfer

Security purchase
→ investment
```

Only ordinary expenses participate in normal spending calculations.

---

# 12. Transfer Handling

Transfers must not count as income or spending.

Examples:

```text
Checking → Savings

-$1,000 checking
+$1,000 savings
```

Net financial effect:

```text
$0 spending
$0 income
```

Both transactions may share:

```text
transfer_group_id
```

---

## Credit-card payments

Example:

```text
Chase Checking
-$1,200

Chase Sapphire
+$1,200
```

This is a transfer.

The purchases already recorded on the credit card represent the actual spending.

The payment must therefore be excluded from expense calculations.

---

## Transfer detection

Automatic detection may consider:

* opposite signed amounts
* same or nearly identical absolute value
* transactions within a small date window
* accounts both owned by the user
* merchant/description signals

Only high-confidence matches should be automatically linked.

Ambiguous matches should be suggested for confirmation.

Manual decisions override automatic detection.

---

# 13. Pending Transactions

Pending and posted transactions must not both contribute to spending.

Example lifecycle:

```text
Pending:
SQ *BLUE BOTTLE
-$6.42

later

Posted:
Blue Bottle Coffee
-$6.42
```

The posted record replaces or supersedes the pending transaction.

User modifications made while the transaction was pending should be transferred to the posted version when appropriate.

Examples:

* category
* merchant override
* note
* transfer decision

---

# 14. Categorization

Category precedence:

```text
1. user override
2. category rule
3. provider category mapping
4. Uncategorized
```

Provider updates must never overwrite an explicit user category.

---

## Category rules

Example:

```text
merchant contains "TRADER JOE"
→ Groceries
```

Example:

```text
merchant exactly "Blue Bottle Coffee"
→ Coffee
```

Rules are deterministic and ordered by priority.

Initial rule types:

```text
merchant_exact
merchant_contains
description_contains
account
```

Regex rules are intentionally excluded from the first version.

---

# 15. Plaid Architecture

Plaid handles external institution connectivity.

The mobile application must never contain:

```text
PLAID_SECRET
Plaid access tokens
Supabase secret/service keys
database credentials
```

---

# 16. Connecting an Institution

The Mac utility uses a Supabase owner session and opens a short-lived Plaid Hosted Link in the default browser. Plaid handles OAuth. The iPhone uses the status action and reads authorized financial data from Supabase. Neither client receives the Item access token.

```text
Mac utility → Supabase Auth → create-link-token → Plaid Hosted Link URL
Desktop browser → Plaid → institution OAuth → Plaid completion
Plaid → signed SESSION_FINISHED → plaid-webhook → private session
Cron → single-use worker ticket → /link/token/get → server exchange
Encrypted Item checkpoint → account discovery → transaction queue
```

The hosted project synchronizes an existing Chase Item in Production. Local development uses Sandbox. The server chooses the environment and checks the owner, worker URL and webhook URL. The Mac requires an explicit confirmation phrase for Production.

Initial activation requires Sandbox validation and two separate owner approvals.

1. **Prepare Production.** Switch the hosted Edge Functions and transaction worker to Production together. Keep `PLAID_PRODUCTION_LINKING_ENABLED=false` and preserve the encryption key and Sandbox records.
2. **Authorize Chase.** After owner sign-in, briefly enable new linking for the first connection. The database reserves one Chase claim and Item per owner. Fidelity and Schwab each have a separate slot after Chase discovery. The server checks Chase (`ins_56`) before exchange and again during account discovery. Once the server saves the encrypted Item, turn new linking off and verify the initial import.

The switch controls creation of new Production Items, including the initial Link session and token exchange. With the switch off, account discovery can resume from a saved Item, signed webhooks can queue synchronization, and the owner can renew access through update mode. See the [Chase operating guide](chase.md).

One open session per user and environment serializes authorization. The server matches the verified webhook by link-token digest and validates the finished session with Plaid. A scheduled worker also polls once a minute while awaiting completion. Multiple results, uncertain exchanges and conflicting state fail closed. Before exchange, the database checks for an existing institution and reserves the claim. Account discovery independently checks the institution. Once the encrypted Item is committed, retries perform discovery only.

Update mode binds the session to an existing owner and environment scoped Item. It uses the original encrypted credential without requesting new products or exchanging tokens. Successful reauthentication refreshes provider-owned account data, preserves user edits and requeues the original transaction cursor.

---

# 17. Plaid Item Storage

Sensitive Plaid information belongs in:

```text
private.plaid_items
```

Example fields:

```text
id
user_id

plaid_item_id
provider_institution_id

access_token_ciphertext

transactions_cursor

transactions_initialized

item_status

last_transactions_sync_at
last_investments_sync_at
last_balance_sync_at
last_webhook_at

last_error_code
```

In Iteration 5.1, `private.hosted_links` tracks reservations, expiring one-use tickets, worker leases, session outcomes and a temporary AES-GCM encrypted Link token bound to the user, environment and attempt. The worker clears it after use or expiry. Hosted URLs, public tokens, bank credentials and webhook payloads are never persisted by the application. The Item token remains encrypted under the existing user and Item binding.

The `private` schema must not be exposed through Supabase's client Data API.

---

# 18. Plaid Token Encryption

Plaid access tokens should not be stored as plaintext.

Conceptually:

```text
Plaid access token
        ↓
authenticated encryption
        ↓
ciphertext
        ↓
private.plaid_items
```

The encryption key lives in Supabase server secrets.

It does not live in Postgres beside the ciphertext.

It never reaches the phone.

---

# 19. Transaction Synchronization

Primary transaction synchronization uses:

```text
Plaid /transactions/sync
```

The backend stores the Plaid cursor.

Conceptual algorithm:

```text
cursor = stored_cursor

repeat:
    response = transactionsSync(cursor)

    process response.added
    process response.modified
    process response.removed

    cursor = response.next_cursor

until has_more == false

save cursor
```

The cursor must only be committed after transaction writes succeed.

---

# 20. Webhook Flow

Plaid webhooks are the primary signal that new data exists. The Edge Function verifies the signature, freshness, exact body digest and environment. LINK events record the first completion for the waiting session. Transaction events coalesce into one pending request per Item. An Item login error pauses imports, a consent warning flags the connection, and login repair resumes imports. Both workers run on hosted Supabase Cron and pg_net independently of either client. The local stack is for development only.

```text
Bank activity
    ↓
Plaid detects update
    ↓
Plaid webhook
    ↓
Supabase Edge Function
    ↓
validate webhook
    ↓
identify Item
    ↓
sync changed data
    ↓
Postgres
```

Webhook handlers must be:

* authenticated/verified
* idempotent
* retry-safe

Duplicate webhook delivery must not create duplicate financial records.

---

# 21. Daily Reconciliation

A scheduled Supabase Cron job runs approximately once per day.

Its purpose is reliability, not primary synchronization.

Conceptually:

```text
Cron
 ↓
find active Plaid Items
 ↓
check last successful sync
 ↓
check Item health
 ↓
request refresh if needed
 ↓
process resulting updates
```

This catches:

* missed webhooks
* temporarily unavailable institutions
* stale connections
* refresh failures

---

# 22. Investment Architecture

Investment accounts use Plaid Investments.

Primary entities:

```text
accounts
securities
holdings
investment_transactions
```

---

## Securities

Example:

```text
Vanguard Total Stock Market ETF
Ticker: VTI
```

Stored once per provider security ID.

---

## Holdings

Holdings represent current state.

Example:

```text
Schwab Brokerage

VTI
12.4 shares
$3,400

AAPL
8 shares
$2,200

Cash
$1,000
```

Holdings are updated in place.

We do not store every Plaid holdings response forever.

---

## Investment transactions

Examples:

```text
BUY
SELL
DIVIDEND
INTEREST
FEE
TRANSFER
```

Investment transactions are durable historical records.

Security purchases are not ordinary monthly expenses.

---

# 23. Balance History

Current balances live on accounts.

Historical balances live in:

```text
balance_snapshots
```

Example:

```text
account_id
snapshot_date
balance_minor
source_updated_at
```

One canonical snapshot per account per day is sufficient initially.

Re-running a synchronization on the same day may update that day's snapshot.

---

# 24. Net Worth

Current net worth:

```text
sum(latest signed account balances)
```

Example:

```text
Checking            +$12,000
401(k)              +$32,000
Brokerage           +$40,000
Credit Card          -$2,000
────────────────────────────
Net Worth            $82,000
```

Investment, retirement, checking, and savings accounts contribute positively.

Credit and loan liabilities contribute negatively.

---

# 25. Monthly Budgeting

Budgets exist per calendar month.

```text
budgets
budget_lines
```

Example:

```text
December 2026

Dining             $700
Groceries          $450
Shopping           $500
Transportation     $350
```

Initial budget sections:

```text
Fixed
Flexible
Goals
```

There is no envelope rollover in the initial version.

---

# 26. Budget Calculations

Ordinary spending includes transactions where:

```text
cashflow_type = expense
removed_at IS NULL
excluded_from_budget = false
```

Transfers and investments are excluded.

Pending expenses are tracked separately.

Example:

```text
Dining budget     $700

Posted            $420
Pending             $61

Committed         $481
Remaining         $219
```

---

# 27. Monthly Summary

Store precomputed monthly summaries.

```text
monthly_summaries
```

Example fields:

```text
user_id
month

income_minor
expense_minor
saved_minor
savings_rate_bps
```

Savings formula:

```text
saved = income - ordinary expenses
```

Savings rate:

```text
saved / income
```

Internal transfers are excluded.

---

# 28. Category Summaries

Store:

```text
monthly_category_summaries
```

Example:

```text
month
category_id

posted_spend_minor
pending_spend_minor
transaction_count
```

These power Home and Budget without scanning the full transaction table on every render.

---

# 29. Mobile Architecture

Primary tabs:

```text
Home
Transactions
Budget
Accounts
Settings
```

---

# 30. Home Screen

Home answers:

```text
What do I have?
Where is my money going?
Am I on track?
What happens next?
```

Primary modules:

```text
Net Worth

This Month
- income
- spending
- saved
- savings rate

Budget Progress

Account Summary

Recent Activity

Upcoming / Recurring
```

Home should render cached summary data immediately and refresh quietly.

---

# 31. Transactions Screen

The transaction feed supports:

* chronological history
* pagination
* merchant search
* category filtering
* account filtering
* date range
* pending filtering
* transfer filtering

Transaction detail allows:

* category changes
* merchant override
* notes
* mark/link transfer
* recurring confirmation

User edits must survive provider refreshes.

---

# 32. Budget Screen

The Budget screen displays:

```text
Income
Spending
Saved
Savings Rate
Unallocated Budget
```

Each budget category shows:

```text
target
posted spend
pending spend
remaining
progress
```

Tapping a category shows contributing transactions.

---

# 33. Accounts Screen

Accounts are grouped into:

```text
Cash
Credit
Retirement
Investments
Other
```

Account detail includes:

* latest balance
* balance history
* account-specific transactions
* sync health

Investment account detail additionally includes:

* holdings
* market value
* cost basis when available
* investment transactions

---

# 34. Recurring Transactions

Recurring streams include:

* subscriptions
* bills
* rent
* paychecks
* recurring transfers

Possible states:

```text
candidate
confirmed
dismissed
```

The user can:

* confirm
* dismiss
* rename
* edit frequency
* exclude a false detection

Recurring detection must never silently alter historical spending.

---

# 35. Supabase Security

Every client-visible financial table must:

```text
have user_id
have RLS enabled
have explicit policies
```

Standard ownership condition:

```sql
auth.uid() = user_id
```

The client uses the Supabase publishable key.

Security depends on correct RLS.

Server-side privileged functions may use server credentials but must carefully resolve ownership before accessing data.

---

# 36. Mobile Authentication

Supabase Auth uses PKCE email links for the iPhone and hosted Mac utility. A dedicated Gmail account delivers the links through [custom SMTP](chase.md#hosted-sign-in-and-email-delivery). The owner signs in with the existing Supabase Auth address. The hosted project allows 60 emails per hour across devices and applies a 60-second cooldown per user. Public signup and anonymous access stay disabled.

The Mac listens on `127.0.0.1:54287` for up to five minutes, exchanges the single-use code with its in-memory verifier and closes the listener. For the first Production connection, the signed-in utility can wait another ten minutes for linking to be enabled. It rechecks server status before asking for confirmation. The Mac keeps its session in memory and signs out with local scope so the iPhone stays signed in. The local Mac utility uses a numeric code from Mailpit.

The iPhone uses device-bound keychain material to protect the session in AsyncStorage. Server authorization and RLS remain mandatory.

The native iPhone Release embeds its JavaScript bundle. Local Xcode Personal Team signing requires periodic in-place renewal. Plaid authorization needs no iPhone Associated Domains entitlement or native Link library. Keep platform APIs in the existing authentication/storage modules and installation tools. Keep financial logic, repositories and backend contracts independent of signing and browser behavior. Expo Web and PWA support remain deferred.

---

# 37. Face ID

Face ID is a local privacy feature.

It prevents casual access to the app UI.

It does **not** replace:

* Supabase authentication
* JWT validation
* RLS

The server must never trust Face ID as authorization.

---

# 38. Mobile Cache

SQLite caches:

```text
current accounts
categories
current budget
monthly summaries
recent ~90 days transactions
current holdings
```

The cache is bounded.

Old transaction pages may be fetched from Supabase when requested.

---

## Cache behavior

On launch:

```text
SQLite
  ↓
render immediately

then

Supabase
  ↓
refresh
  ↓
update cache
  ↓
update UI
```

This provides fast startup and useful offline behavior.

---

# 39. Offline Behavior

Offline mode supports read access to cached data.

Initial versions may require network access for mutations such as:

* category edits
* notes
* budget updates
* account linking

A future version may queue safe offline mutations.

Do not introduce offline write conflict resolution until needed.

---

# 40. Error and Staleness States

Every connected institution has synchronization health.

Possible states:

```text
healthy
syncing
stale
needs_attention
error
```

Existing financial history remains visible even when an institution requires reauthentication.

Provider failures must not wipe locally stored/canonical historical data.

---

# 41. Performance

Avoid loading full transaction history for common views.

Use:

* pagination
* indexed queries
* monthly aggregate tables
* bounded mobile cache

Important indexes include:

```text
transactions(user_id, transaction_date)

transactions(account_id, transaction_date)

transactions(user_id, category_id, transaction_date)

transactions(user_id, provider, provider_transaction_id)

balance_snapshots(account_id, snapshot_date)

holdings(account_id, security_id)
```

---

# 42. Logging and Observability

Store operational sync metadata in:

```text
private.sync_runs
```

Examples:

```text
sync type
start time
end time
status
pages processed
records added
records modified
records removed
sanitized error code
```

Do not store full Plaid responses simply for debugging.

Never log:

* access tokens
* auth headers
* full bank account numbers
* secret keys

---

# 43. Data Export

The app should eventually support:

```text
CSV transaction export
JSON full-data export
```

Export comes from canonical Supabase data.

CSV is an export/recovery feature, not the normal ingestion workflow.

---

# 44. Initial Implementation Roadmap

## Iteration 0

Foundation.

Build:

* Expo project
* navigation shell
* Supabase local development
* CI
* lint/typecheck/tests
* README

No financial logic yet.

---

## Iteration 1

Canonical database and security.

Build:

* Supabase Auth
* core schema
* migrations
* RLS
* default categories

---

## Iteration 2

Complete UX using fixtures.

Build:

* Home
* Transactions
* Budget
* Accounts
* Settings

Use fake Chase/Fidelity/Schwab data.

---

## Iteration 3

Plaid Sandbox linking.

Build:

* Plaid Link
* link token function
* token exchange
* encrypted Plaid Item storage
* account discovery

---

## Iteration 4

Transactions synchronization.

Build:

* webhook validation
* `/transactions/sync`
* cursor lifecycle
* added/modified/removed processing
* idempotency

---

## Iteration 5

**Complete.** The owner authorized Chase in Production and verified connected accounts and activity on the iPhone. Hosted synchronization remains active with new linking disabled.

---

## Iteration 5.1

**Complete.** Plaid Hosted Link handles desktop OAuth while the iPhone retains the native Expo application.

* Sandbox validation covered linking, reauthentication on the original Item, signed webhooks, background sync and duplicate prevention. Regression tests covered session recovery and Production safeguards.
* The owner installed a bundled Release with Xcode Personal Team signing and verified operation without Metro or a running Mac. The installer supports in-place renewal.
* After separate approvals for Production configuration and Chase linking, the server encrypted the Item credential, registered the webhook and completed the initial import. New linking was disabled again.

See [iPhone installation and renewal](../README.md#install-the-independent-iphone-release) and [Chase reauthentication](chase.md#renew-chase-access). Iteration 6 rollout is documented in the [setup guide](../README.md#iteration-6-setup).

---

## Iteration 6

The hosted project has both financial intelligence migrations and the authenticated `ledger-actions` function. The initial Production backfill processed 333 transactions on December 26, 2026. See [setup and historical backfill](../README.md#iteration-6-setup).

* Postgres serializes owner edits and sync writes on the profile row. The service-only sync wrapper runs ordered provider writes, reconciles explicit pending references, classifies activity and matches transfers in the same database transaction as cursor advancement.
* The private provider adapter maps stored signals to category keys and cashflow evidence. Rules are scoped by owner and environment. Original merchant or description matches use normalized literal text. Priority, creation time and ID break ties in ascending order.
* Transfers and card payments use exact minor units, account types, evidence and a three-day window. A stable group uses the outgoing transaction ID. Rejections persist, and inconsistent manual pairs are flagged for review.
* The authenticated `ledger-actions` Edge Function checks identity, environment and edit versions before applying owner changes through restricted database functions. The iPhone reads the paginated `connected_ledger` view with caller RLS.

---

## Iteration 7

Monthly budgeting. See [setup and rollout](../README.md#iteration-7-setup).

* Supabase stores month-specific targets in `budgets` and `budget_lines`. The owner can create, replace, explicitly copy or delete targets via `budget-actions`. The server validates ownership, environment, currency and the expected plan version under the profile lock.
* Statement triggers rebuild affected calendar months, including old and new dates, after ledger changes. Account visibility changes also refresh affected months. The migration backfills existing classified activity. All derived data stays in the same transaction as the underlying write.
* The caller-RLS `get_budget_month` function supplies Home and Budget from `monthly_summaries`, `monthly_category_summaries` and targets. The current month uses the profile timezone. Reports use the profile currency. Currency totals never mix.
* `budget_entries` uses visible active accounts, resolved classifications, transaction dates and the owner exclusion flag. Posted income minus net posted expenses determines savings. Positive expenses reduce spending. Pending expenses affect commitments only. A nonpositive income has no savings rate.
* Category detail pages query the expense rows from that same view and open connected transaction detail. Exclusions edited via `ledger-actions` apply to income and expenses. Categories with spending but no target remain visible.

---

## Iteration 8

Investments. See [Investment setup and activation limits](../README.md#iteration-8-setup).

* The Mac requests an Investments session for retirement and brokerage accounts. The server saves the product through exchange and recovery. Existing Items default to Transactions. Update mode keeps the original Item and product. Production accepts only separately confirmed Fidelity (`ins_12`) and Charles Schwab (`ins_11`) investment sessions after Chase discovery. Each uses a separate reservation. The server checks an institution-specific expiry at both reservation and exchange. The operator restores the switch to false after the checkpoint or an interrupted attempt.
* Discovery and repair queue holdings and activity independently. Cron dispatches one run per Item to `sync-investments` using a single-use ticket. Verified holdings and investment transaction updates coalesce while a run is in progress. Login errors pause both queues. Operational errors and retry timestamps stay private.
* A complete import updates securities by owner, provider and stable ID. Current holdings combine contribution sources within the same account, security and currency. A partial cost basis stays unknown. Quantities and unit prices use exact decimals. Account balances come from the institution and are never added to the value of positions.
* Activity uses date ranges with offset pagination. Initial import, asynchronous history readiness, cancellations and manual retries request up to 24 months. A one-time check after five minutes covers delayed initial history. Regular updates overlap the last successful fetch by 30 days. Only a validated, complete range can retire missing transactions. Older history survives.
* The iPhone reads visible investment accounts, exact values as text, and paginated investment activity under owner RLS. A restricted status function exposes per-account freshness and health. Investment activity stays separate from `transactions`, `budget_entries` and monthly totals.

---

## Iteration 9

Net-worth history. See [setup and rollout](../README.md#iteration-9-setup).

* Discovery, reauthentication, transaction synchronization and complete holdings imports record signed current balances in Supabase. The transaction adapter collects balances across a successful pagination attempt. The service-only completion function validates each account against the Item and updates balances in the same transaction as the ledger and cursor. Omitted accounts retain their last known balances.
* `balance_snapshots` has one row per account and profile-local calendar day. Account writes update the day's snapshot. Supabase Cron fills missing days hourly from active accounts without calling Plaid or advancing their observation times. The migration seeds the current day only. Provider timestamps and backend observation times are separate and legacy observation times can be unknown.
* The caller-RLS `get_net_worth` RPC returns current totals and date-ordered history together. It filters by owner, provider and current account visibility. Aggregates use the profile currency. Individual account history uses the account currency. Exact minor units cross the mobile boundary as text. Missing balances and other currencies reduce coverage. Investments contribute the account balance once.
* Home shows net worth and Accounts shows the asset and liability breakdown. Each connected account has a balance chart. The iPhone uses react-native-svg for 1M, 3M, 6M, 1Y and All ranges. Long histories are sampled with both endpoints retained. Gaps and changes in contributing accounts break the line. The app flags known balance dates older than five days and indicates unknown dates separately.

---

## Iteration 10

Recurring transactions. See [setup and rollout](../README.md#iteration-10-setup).

* Supabase stores owner decisions in `recurring_streams` and associations and individual exclusions in `recurring_stream_transactions`. A transaction has at most one membership. The detector reads posted, classified activity after reconciliation and transfer matching. It refreshes affected accounts under the existing profile lock. The migration also backfills existing history.
* Suggestions group original normalized merchant or description by owner, provider, account, currency and flow. Weekly, biweekly, monthly and quarterly schedules require at least three observations, semimonthly schedules four and annual schedules two with closer amount agreement. Calendar projections preserve month ends. Only outgoing transfers qualify, including card payments. Refunds, conflicts, unresolved transfer candidates and investment activity stay out.
* The authenticated `recurring-actions` Edge Function validates owner, mode and edit versions. The owner can confirm, dismiss, restore, rename or change the frequency of a stream, exclude or restore an occurrence, and start a schedule from an eligible posted transaction. Explicit decisions survive reprocessing.
* Caller-RLS views provide visible streams, transaction options and paged evidence. `get_recurring_overview` returns candidate counts and a bounded 30-day forecast for confirmed schedules in the profile timezone. Matching pending activity marks an estimate pending. No schedule writes to the financial ledger, budget summaries or balances.
* Home displays the first five upcoming estimates. Protected screens under Home and Transactions provide review, editing and history.

---

## Iteration 11

Offline cache and reliability. See [setup and rollout](../README.md#iteration-11-setup).

* The signed-in session owns a TanStack Query client. The iPhone reads encrypted, versioned Expo SQLite snapshots while checking the current environment online. The last verified mode scopes offline reads only. Owner changes cancel outstanding work and remove the old device key and rows. The cache is disposable. Background refresh runs on launch, foreground and reconnect. Screen focus and manual refresh revalidate individual views.
* A caller-RLS `get_recent_activity` RPC returns one consistent 90-day window of visible, non-superseded ledger entries in profile-local dates. The app pages up to 5,000 saved entries, replacing the snapshot atomically. It keeps exact amounts and quantities as text. Budget reports, holdings, net worth and recurring estimates retain their server semantics. Successful online mutations invalidate dependent datasets. Offline screens support reads only.
* Supabase Cron calls `private.reconcile_items` hourly. Discovered Items with active accounts in the worker environment are eligible after 24 hours without a successful import. A reconciliation fills idle transaction, holdings and investment activity slots independently, preserving existing retries, history ranges, leases and login pauses. The original ticketed Edge Functions consume this work.
* The owner-scoped `get_sync_diagnostics` RPC exposes visible institutions, stream health, queue state, timestamps, recent counts and allowlisted issues. Settings and Accounts use these results. A successful phone refresh does not advance the institution sync or the account balance observation.

---

## Iteration 12

Production hardening. See [setup and rollout](../README.md#iteration-12-setup).

* The optional device lock gates authenticated routes before cached reads and relocks on background. iOS provides biometric authentication, passcode fallback and app switcher blur. Server authorization still uses Supabase Auth and RLS.
* The authenticated `data-actions` Edge Function binds requests to the signed-in owner and runtime environment. A single Postgres statement stages a consistent CSV or JSON dataset in the private schema. The app reads up to 200 rows per page, writes a temporary file and shares it through the OS. The server expires abandoned snapshots after 15 minutes.
* Clearing offline copies discards the device cache and key. Permanent deletion requires a recent Auth session, an Item-bound preview and explicit confirmation. The server pauses work and checkpoints each Plaid removal before one scoped database purge. Auth, profile, shared categories and the other environment survive. Uncertain removals stop for review.
* The [security review](security.md) and [recovery procedures](recovery.md) cover access boundaries, residual risks, recovery exercises and operational checks.

---

## Iteration 13

Insights. See [setup and rollout](../README.md#iteration-13-setup).

* The caller-RLS `get_insights` RPC reads one snapshot for the authenticated owner, selected provider and profile currency. The profile timezone determines the reporting date. The 3, 6 and 12 month ranges include the current month. Monthly totals and rates come from the same summaries as Budget. A zero-income, zero-spending summary requires a posted budget entry to distinguish a real zero from pending-only history.
* Category comparisons use net posted spending from the last two closed calendar months. Both months require observed activity. Each category links to either month's existing Budget detail. Changes to historical classifications and visibility flow through the existing summary triggers.
* For confirmed expense streams, the report compares the two latest eligible posted charges through the profile date. It omits excluded occurrences, budget exclusions and refunds. The latest payment must be in range. The baseline search extends 13 months before the range to accommodate annual schedules. The report returns up to 20 changed streams in reverse payment date order.
* The protected Insights screen opens from Home. The iPhone calculates differences and averages with BigInt, displays the open month separately and excludes it from monthly comparisons and averages. Each visited range uses the encrypted owner and environment scoped cache. Ledger and recurring changes invalidate those reports. No new financial state or external AI service is involved.

---

## Iteration 13.1

Home previews the first five connected ledger rows. Transactions, budget categories, recurring activity and linked transfers open the same authenticated detail screen. Fixtures live only in mobile tests.

The Transactions tab filters and counts rows before paging by descending date and ID. Budget spending uses expenses from `budget_entries` in the profile currency. The encrypted recent snapshot supplies the same filters offline within its saved window. Searches and individual result pages stay in memory. Provider changes reset the feed and invalidate views restored under the previous mode.

---

# 45. Architectural Guardrails

The following decisions should not be changed casually.

## Canonical datastore

```text
Supabase Postgres
```

Not SQLite.

## Local storage

```text
SQLite = cache
```

Not canonical history.

## Financial provider

```text
Plaid = ingestion provider
```

Not application domain model.

## Backend

```text
Supabase Edge Functions
```

Do not introduce another backend platform without a concrete need.

## Security

Plaid secrets and access tokens never reach the mobile client.

## Transfers

Transfers and credit-card payments do not count as spending.

## Investments

Security purchases do not count as ordinary expenses.

## Provider refreshes

Provider updates never overwrite explicit user edits.

## Schema

All database changes occur through migrations.

## Synchronization

All synchronization logic must be idempotent and safe to retry.

---

# 46. Deferred Decisions

The following are intentionally not decided yet:

* offline mutation queue
* optional Expo Web/PWA target and browser-specific storage
* iPad-specific layout
* complex envelope-budget rollover
* AI provider
* advanced investment analytics
* realtime Supabase subscriptions versus foreground query refresh
* advanced merchant fuzzy matching

Do not solve these until there is a demonstrated product need.

---

# 47. Definition of Architectural Success

The architecture is working correctly when:

1. A transaction can occur at Chase without the phone being open.
2. Plaid eventually detects it.
3. A webhook reaches Supabase.
4. The transaction is normalized and stored once.
5. Opening the iPhone app shows the new transaction.
6. The correct category and budget totals update.
7. Credit-card payments and transfers do not distort spending.
8. Investment balances contribute correctly to net worth.
9. Losing or replacing the phone does not lose financial history.
10. Plaid credentials are never exposed to the client.
11. Clearing SQLite does not lose application data.
12. Replaying synchronization jobs produces the same final state.

That is the core technical contract for this project.
