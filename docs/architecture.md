# Finly (Personal Finance App) — Architecture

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

Connected in Iteration 14:

* Venmo — Personal
  * observed USD wallet balances and transaction history
  * incoming and outgoing activity subject to owner review
  * shared receipt review and reimbursement accounting with Chase Zelle in Iteration 14

The user should not need to manually upload CSV files during normal use. A connected Venmo wallet extends the existing canonical ledger; it is not a separate accounting system.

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

Plaid is responsible for communicating with connected banks, brokerages and supported payment platforms.

Plaid is **not** the application's domain model.

All Plaid responses must be normalized into application-owned models before entering the rest of the system.

This allows Plaid to eventually be replaced or supplemented by another provider without rewriting the UI or financial calculations.

## 2.4 Financial correctness is more important than cleverness

The application must correctly distinguish:

* purchases
* income
* refunds
* reimbursements and shared expenses
* unresolved peer-to-peer payments
* internal transfers
* credit-card payments
* investment transfers
* security purchases and sales

Incorrectly counting transfers as spending, treating reimbursements as earned income, or counting both a wallet-funded payment and its funding debit as expenses is considered a serious correctness bug. A genuine financial movement can be present in the ledger without having a confirmed budget classification. Unresolved activity must be visible; financial correctness takes precedence over automation.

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

Venmo enters through the same Plaid layer. No separate data store, provider or synchronization system is introduced by default.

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
* reimbursement suggestions, confirmed allocations and owner decisions (Iteration 14)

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
Venmo — Personal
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
Venmo personal wallet (depository, checking)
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

Only ordinary expenses participate in normal spending calculations. Positive expense refunds reduce spending rather than increase earned income.

## Peer-to-peer payment classification (Iteration 14 — Venmo and Zelle)

Venmo and Zelle are payment channels. The transaction's provider remains the existing environment-scoped Plaid feed. Zelle requires no institution, connection, Item, product or additional credentials. A bank payment and a wallet movement can describe different events. Never synthesize a Zelle wallet or merge rows by participant or amount.

On December 29, 2026, a read-only aggregate inspection of 332 current Production Chase transactions found nine Zelle descriptions. Four started with “Zelle payment from” and had positive canonical amounts. Five started with “Zelle payment to” and had negative amounts. All were posted. No merchant or detailed category field contained Zelle. Six were provider transfers. Three outgoing rows had previously been classified as expenses. No participant text, reference numbers or financial amounts were collected for this analysis.

Use normalized, case-insensitive, anchored description prefixes with a nonempty suffix on the existing Chase feed. Require the corresponding amount sign. A conflicting sign or zero goes to review and cannot enter automatic suggestions. Ignore owner text, incidental mentions, merchant-only matches, generic transfers and unverified bank formats. New bank formats require their own evidence. The existing verified Venmo institution supplies the wallet channel independently. Keep channel metadata separate from economic purpose, even after an owner decision.

Both channels use the same posted-receipt eligibility, transfer precedence, deterministic confidence scoring, manual history search and allocation accounting. Start uncertain receipts and outgoing payments as reviewable adjustments. A confirmed outgoing shared expense is an ordinary negative expense eligible to receive several repayments from either channel. A receipt can offset several expenses or only a portion of one. Resolve the residue separately. Owner-confirmed income and internal transfers use their existing ledger treatments. Neither direction nor a provider category establishes purpose. Never let a tentative suggestion change totals.

The ledger must distinguish these economic meanings:

| Activity | Treatment |
|---|---|
| Pay a friend for goods or services (for example, the owner's share of dinner) | Expense in the appropriate category |
| Receive repayment for an expense the owner originally fronted | Reimbursement: a confirmed expense offset |
| Move funds between the owner's Chase account and Venmo wallet | Internal transfer; neither income nor expense |
| Pay with Venmo using a connected bank or card as funding | External payment counted once; any matched funding entry is a transfer |
| Receive a genuine gift, salary or other income | Income only when supported by evidence or an explicit owner decision |
| Receive repayment of loan principal, or another non-spending adjustment | Adjustment, with explicit owner treatment as appropriate |
| Incoming or outgoing peer-to-peer payment with uncertain purpose | Unresolved; display in Needs review |

Use `transactions.payment_channel` alongside the existing cashflow classifications and separate allocations. An unresolved incoming payment may use the existing adjustment flow with a dedicated review reason. The original imported amount, date, provider identity and raw signals remain unchanged. A payment can have multiple allocation portions; no single transaction-level category or flow may double-count them. Explicit decisions take precedence over provider signals. See Section 12 for allocation and review rules.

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

## Venmo wallet funding and withdrawals (Iteration 14 — owner review)

Extend existing transfer detection without relaxing its ownership, environment, currency, posted-entry or evidence requirements. A bank debit to fund Venmo and the wallet-side credit may be a transfer. A wallet withdrawal and the corresponding bank credit may also be a transfer. The actual external purchase or payment remains an expense where appropriate.

A bank statement may already contain Venmo activity before the wallet is connected. Do not blanket-exclude all transactions mentioning Venmo. Confirm that both legs (or provider evidence identifying the same funding movement) support the decision. If only one leg is available, amounts or fees differ, or multiple candidates exist, retain the original record and raise a review issue; represent verified fees separately only where the provider supplies them or an owner explicitly allocates them. Do not manufacture a missing mirror transaction or assume the payment wallet balance is zero.

Wallet funding/withdrawal matching and shared-expense reimbursement matching are separate mechanisms. A transfer's equal and opposite amounts must not be mistaken for a reimbursement; a confirmed funding leg cannot also be classified as reimbursement income or an offset.

## Reimbursement model (Iteration 14 — deployed)

A Venmo or Zelle reimbursement reduces the owner’s personal cost of an external expense. Owner-confirmed allocations leave the original charge and receipt intact.

Example:

```text
Chase restaurant charge    -$160.00
Venmo receipt from friend  +$40.00
Zelle receipt from friend  +$40.00
Venmo receipt from friend  +$40.00
Confirmed reimbursements   $120.00
Net personal expense        $40.00
```

Each receipt and charge remains a real, separate ledger transaction. The confirmed allocation relationship gives them accounting meaning. Support one receipt covering multiple expenses, multiple receipts covering one expense, partial reimbursements, and multiple category allocations. For example, a single $60 receipt can offset $40 of Dining and $20 of Groceries.

### Canonical data model and APIs

The four migrations starting with `20261229` were applied to Production on December 29, 2026. They use the existing provider keys `plaid` and `plaid_sandbox`. The channel values are `venmo`, `zelle`, and `zelle_conflict`. A disappearing Zelle signal stays in conflict until review. A reversal signal blocks assignment.

* `reimbursement_allocations` stores the receipt, optional expense or explicit category, currency, positive bigint amount, timestamps, status and reason. The kinds are `linked_expense`, `category_only`, `income` and `adjustment`. A linked portion inherits the current expense category. Composite foreign keys bind both transactions to the same user and environment and categories to their owner.
* `reimbursement_rejections` records dismissed receipt/charge pairs with timestamps. A dismissal suppresses further suggestions for that pair. A deliberate manual assignment is still possible.
* The two tables allow owner-only reads under RLS. The authenticated `ledger-actions` Edge Function binds the caller and configured environment. It dispatches `allocate` and `reject_reimbursement` to service-only `edit_reimbursements`. The existing finance deletion barrier and profile lock serialize decisions. The request supplies the receipt version and each linked charge version. Updating either end advances its version. A stale request returns a conflict and leaves all portions intact.
* `allocate` takes the currency and up to 50 lines with exact minor-unit strings. Replace the complete split atomically after validation. A charge can appear once per split. Superseded lines become `revoked`. An empty split clears an existing decision. Invalidated lines remain `needs_review` with a reason until the owner replaces or clears them. Whole-transaction classification and transfer decisions still use the existing ledger editor.
* `connected_ledger` returns one real movement, active or suspended portions, unresolved amount, confirmed offsets and lifetime recovery. `budget_entries` projects confirmed contributions with a stable portion ID and the actual transaction ID. Category counts use distinct transaction IDs. Only posted expense offsets affect net spending. Income portions enter posted income. The underlying adjustment and its unassigned remainder make no contribution. Recurring detection continues to examine original movements and skips these adjustments.
* JSON archive version 2 includes allocations, rejected pairs and payment review alongside ledger rows. CSV retains one row per visible transaction and adds payment channel, offset, recovered and unresolved minor units. The same reimbursement appears from both perspectives, so never sum offsets and recoveries together. Scoped deletion cascades through the transaction keys. The existing encrypted recent-activity cache stores the detail snapshot. Budget drill-downs project only confirmed offsets while ordinary Activity stays unsplit. A successful write invalidates ledger, reports and related caches. Suggestions are never written to disk.

### Allocation and manual assignment rules

* Only positive, posted, eligible receipts and negative, posted external expenses in the same owner, environment and currency may participate in linked reimbursement allocations. No floating-point arithmetic. Pending activity can be previewed but cannot affect confirmed offsets.
* The same receipt can fund multiple allocations; the sum of its active confirmed allocations cannot exceed its eligible amount. The sum allocated to an original expense cannot exceed its remaining reimbursable cost, accounting for confirmed refunds, reversals and other eligible offsets where established. Do not guess the relationship of an ambiguous refund.
* A confirmed transfer, investment transaction or other ineligible movement cannot also contribute a reimbursement offset. A receipt's remaining portion must have an explicit treatment or stay unresolved; do not count the gross receipt as income in addition to an allocated reimbursement.
* The owner may search all available canonical history (not just the automatically searched window), manually select one or more expenses, enter the exact allocated amounts, accept/reject a suggestion, edit, unlink and undo. A manually selected expense need not have appeared among the suggestions.
* If no original expense exists in Finly (cash payment, old history, etc.), the owner may explicitly confirm a category-only reimbursement. Show that it is unlinked, explain that it reduces that category's spending, and allow it to be later linked, edited or revoked without counting it twice. Never fabricate a matching expense. Require separate resolution of any remaining receipt amount.
* If the payment is not a reimbursement, let the owner classify it as genuine income, a supported adjustment, or an internal transfer through the existing transfer workflow. Allow "Review later"; do not force a false match.
* No confident match, no available metadata, multiple plausible matches, or an unmatched residual leaves the affected amount in Needs review, not presumed earned income or a confirmed expense offset. It remains visible as actual financial activity and Account balances continue to reflect real institution data.
* Excluded/hidden/inactive, removed, superseded or otherwise ineligible transactions must not supply active budget offsets that decrease included spending incorrectly. A linked expense's budget eligibility and category are respected. If a decision becomes invalid, mark it for review and suspend the affected offset instead of silently discarding the owner's decision. Category-only offsets follow their own explicitly selected category and receipt eligibility.
* Serialize the full edit/validate/allocate/recalculate operation under the existing owner/profile lock, with authorized server-side ownership/provider and expected-version checks, exact currency/minor-unit validation, and idempotency. Conflicting stale edits must fail safely; direct client writes to canonical allocation state are not permitted.

### Candidate generation and ranking

The caller-RLS RPC `get_reimbursement_options` uses the same `reimbursable_receipts` and `reimbursable_expenses` eligibility views as the mutation. Resolve competing transfers first. Both channels use one algorithm. Ranking runs for the requested receipt against current data when the owner opens the editor. This avoids stale candidate records, a historical scoring job and extra provider calls. Only owner decisions persist. There is no external AI service.

With a null search, consider at most the 250 most recent eligible charges from the receipt date back 30 days inclusive (configurable from 1 to 90). Drop rejected and already assigned pairs. Other confirmed receipts consume charge capacity. Score version 1 uses the remaining receipt amount and available charge capacity.

| Evidence | Points |
| --- | ---: |
| Exact remaining capacity | 50 |
| Otherwise, half, third or quarter of original charge within capacity | 20 |
| Otherwise, potential partial allocation | 10 |
| Posting proximity | 30 minus days apart, minimum 0 |
| Common nongeneric word of at least four characters including a letter in the first 256 characters of available labels | 15 |
| Matching owner or rule category other than Uncategorized | 5 |

Show up to five results scoring at least 30, ordered by descending score, transaction date and stable ID. Return reasons and flag tied scores. Scores rank evidence and have no probabilistic interpretation. Missing names and notes contribute nothing. Never invent a participant, treat a fraction as proof, or save an offset automatically.

Any non-null search uses literal case-insensitive merchant or fallback label text and the full eligible history. Blank text lists all available charges. Pages contain 25 results and one lookahead row. The owner may assign any positive amount within both caps. The editor offers the lesser of remaining receipt and available expense capacity as an editable starting value.

### Synchronization and lifecycle

Imports, replays, pending-to-posted supersession, transfer changes, category edits, refunds, reversals, currency/amount changes, account visibility changes, provider removal and permanent deletion must preserve or revalidate decisions. When valid, carry relationships to the canonical posted identity; avoid duplicate allocations. If the underlying eligibility, amount or refund relationship is no longer safe, preserve a reviewable record, deactivate the invalid offset, expose the reason and recalculate affected summaries atomically. Do not silently reassign an owner-confirmed reimbursement to a different charge.

Movement, currency or account changes, reversals, lost eligibility, later competing transfer proposals, removals and hidden accounts suspend affected portions. A correction to an expense category refreshes linked receipt months. Moving a receipt refreshes its previous and new months. The current feed has no reliable refund-to-charge key. Separate merchant refunds reduce reported spending independently. From 14.9 onward, an owner-confirmed merchant link shares the recovery cap and personal cost calculation with peer reimbursements.

The canonical budget/insights model uses confirmed allocations and posting dates (Sections 26–28). The historical ledger and real account balances never change just because a reimbursement was matched or unmatched. Both allocation and review data must be owner/environment scoped, exported and purged through the existing privacy lifecycle.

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
* any reimbursement review decision or eligible canonical allocation relationship (Iteration 14); migrate only when identity and eligibility remain valid, otherwise flag for review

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

## Category lifecycle (14.8.1)

`public.categories` remains the owner-wide catalog, shared across environments. Transactions, budget lines, rules and unlinked offsets continue to reference stable IDs. Provider mappings use immutable keys. Custom keys use a generated UUID independent of the display label. Auth provisioning and the migration add `subscriptions_software` (Subscriptions & Software) for future and existing owners respectively. Repeated provisioning preserves renames. No default rule or financial history update runs at installation.

* Settings and the transaction editor use the same authenticated `ledger-actions` endpoint. Reads use caller RLS. The service-only `manage_category` function checks the profile lock, deletion barriers and expected version. It supports creation, rename, archive and restore. There is no hard-delete action. Income and Uncategorized are protected by key. The server normalizes Unicode and spaces, rejects blank, control-character and overlong names, and enforces case-insensitive uniqueness per owner across active and archived names.
* The current name follows the ID through Activity, budgets, recurring transaction details, Insights and reimbursements. A rename leaves all amounts and links intact. Reports and filters include archived rows. Existing targets and unchanged offsets can be retained. New manual assignments, unlinked offsets, rules and budget targets require active categories. Copying a plan omits archived lines and refuses an empty copy. A linked offset always follows the original expense.
* Archiving records a timestamp and pauses both assignments of a targeted rule and any provider mapping for later imports. Earlier imports keep their classification on replay. Restoration records the closed interval in `paused_imports` and resumes future matching. Eligibility uses the original database creation time. A routine replay cannot retroactively fill a closed gap. A subsequent explicit preview and confirmation can include it. No archive or restore rewrites a transaction, rule, allocation or target.
* Online mutations invalidate the encrypted owner cache and in-memory queries. Category creation inside a draft reloads choices and invalidates the catalog, rule and budget views while preserving the unsaved transaction. Other category and rule changes use ledger invalidation, including recurring, recent activity and Insights. Offline snapshots are read-only. The JSON export includes category lifecycle metadata.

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

### Persistent payment classification (14.7)

The same owner-scoped `category_rules` table supports a category, a cashflow type or both. For each field independently, manual choices win, then active rules ordered by ascending priority, creation time and ID, then existing automatic treatment. The ledger stores `category_rule_id` and `cashflow_rule_id` separately. Existing category-only rules retain their original behavior until edited. Matching uses normalized literal text, with no user-supplied regular expressions.

* Use an original merchant or description for a payment rule. Counterparty text is available only when present in those fields. The editor allows refining a prefilled label to remove varying dates or reference numbers. Never infer a participant from an amount, category, owner note or display override.
* Combine the text with any channel, Venmo, Zelle or other activity. Optional account and exact absolute minor-unit amount plus currency narrow the match. Provider-only, boilerplate-only and numeric-only conditions are invalid. The existing account-only option can assign just a category.
* Assigning a flow requires direction. Only debits qualify for Expense and only credits for Income. Adjustment and Transfer are explicit treatments. A Transfer rule never creates a pair. A category-only receipt stays reviewable and eligible for reimbursement. A rule never creates a reimbursement or classifies the unused portion of a split.
* Only visible active non-investment accounts and posted, nonzero, included transactions qualify for new payment rules. Reconcile pending identity and run transfer detection first. Skip competing or linked transfers, card payments, bank-side wallet funding signals, conflicts, reversals, refunds, investments and active or suspended allocation decisions. Later bank evidence can still suspend an unsafe recovery. A note edit or sync replay retains the treatment of a reimbursed rule expense.
* A new rule defaults to future imports using the transaction’s original database creation time against `applies_from`. A replay of an older row does not move that boundary. A later edit can retain the start or include earlier transactions. An unrestricted historical rule keeps its historical scope. Disabling or deleting a rule restores the next eligible treatment subject to owner protections.
* The authenticated `ledger-actions` function binds owner and environment and calls service-only `manage_payment_rule`. It checks the deletion barrier, profile lock, rule version, category and account ownership. Historical creation, edits, disabling and deletion require a preview. The server temporarily stages the draft in a rolled-back subtransaction, projects changes over the union of old and new matches and returns counts plus up to ten recent before/after examples. A digest binds the draft, scope and projected transaction versions. Confirmation recomputes that projection before applying it. A conflict requires a new preview.
* Preview examples stay in editor memory. Writes recompute affected recurring accounts and the existing monthly and category summaries in the same transaction. Home, Budget and Insights use those canonical results. Ledger invalidation clears related caches. The JSON export includes rule conditions, effective start, assignments and both rule IDs. Existing owner/provider deletion removes the rules and transactions.

For example, an outgoing Zelle description containing a distinctive landlord label can assign **Housing** and **Expense**, optionally limited to a particular checking account and an exact USD amount. An unrelated recipient paying or receiving the same amount stays outside that rule. The owner can preview earlier rent before confirming. Changing the category alone leaves an unresolved payment outside spending.

### Classification automation (14.8.2)

Reuse the 14.7 editor, rule table, ordered matching, eligibility checks, sync pipeline and confirmation digest. The preview now groups the full projected change set by currency and sums net expense and income contributions before and after in exact minor-unit strings. It includes all affected posted movements even when the examples are capped at ten. Each total covers just the changed subset. Category-only moves can leave overall spending unchanged. Recheck versions and projection before commit. The mobile editor keeps previews in memory only.

An exact outgoing merchant rule can set OpenAI to Subscriptions & Software or Spotify to Entertainment and assign Expense. Those are examples for the owner to configure. Channel or amount alone cannot classify an expense. Reimbursement suggestions always require an explicit owner decision.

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

The hosted project synchronizes Chase and Venmo Transactions and Fidelity and Schwab Investments in Production. Local provider experiments use Sandbox except for Venmo, which uses mocks. The server chooses the environment and checks the owner, worker URL and webhook URL. The Mac requires an explicit confirmation phrase for Production.

The original Chase activation required Sandbox validation and two separate owner approvals. The approved Venmo exception follows below.

1. **Prepare Production.** Switch the hosted Edge Functions and transaction worker to Production together. Keep `PLAID_PRODUCTION_LINKING_ENABLED=false` and preserve the encryption key and Sandbox records.
2. **Authorize Chase.** After owner sign-in, briefly enable new linking for the first connection. The database reserves one Chase claim and Item per owner. Fidelity and Schwab each have a separate slot after Chase discovery. The server checks Chase (`ins_56`) before exchange and again during account discovery. Once the server saves the encrypted Item, turn new linking off and verify the initial import.

The switch controls creation of new Production Items, including the initial Link session and token exchange. With the switch off, account discovery can resume from a saved Item, signed webhooks can queue synchronization, and the owner can renew access through update mode. See the [Chase operating guide](chase.md).

One open session per user and environment serializes authorization. The server matches the verified webhook by link-token digest and validates the finished session with Plaid. A scheduled worker also polls once a minute while awaiting completion. Multiple results, uncertain exchanges and conflicting state fail closed. Before exchange, the database checks for an existing institution and reserves the claim. Account discovery independently checks the institution. Once the encrypted Item is committed, retries perform discovery only.

Update mode binds the session to an existing owner and environment scoped Item. It uses the original encrypted credential without requesting new products or exchanging tokens. Successful reauthentication refreshes provider-owned account data, preserves user edits and requeues the original transaction cursor.

## Venmo — Personal (Iteration 14 — connected)

The approved one-time connection is complete. Keep new Production linking disabled. The owner confirmed the wallet and review entries on the iPhone. Use update mode for the existing Item. The following rules describe the completed rollout and any future review.

* Use the [Venmo setup and evidence guide](venmo.md). On December 28, 2026, the owner-authenticated Production lookup verified Venmo - Personal (`ins_132083`) with Transactions in the institution product list. Require the owner-authenticated Production `/institutions/get_by_id` check of that exact ID, name and product before reservation, plus Dashboard confirmation of this project's access. A catalog entry cannot establish wallet access, update cadence, balances, history depth, descriptions or participant coverage. See the first authorized import observations in the guide.
* Skip Plaid Sandbox provider testing for Venmo. Run automated checks and migration validation locally with synthetic data, mocked provider responses and rolled-back database tests. Use the real Production account for the one approved integration validation. Do not reset databases, seed sample data or create disposable Items.
* Check the Plaid Dashboard plan and remaining cumulative Production Item allowance. Avoid repeated live link attempts; reauthentication uses the existing Item. Do not create a Production Item for testing or during 14.1. If coverage is inadequate, stop and document the gap; a separate owner-approved email receipt integration or historical CSV backfill may be evaluated later, never silently substituted.
* Reuse the Mac utility, owner authentication, Hosted Link, encrypted Item storage, single-use tickets, verified webhooks, existing transaction worker, cursor, retry/backoff and scheduled reconciliation. No payment initiation or new Plaid product is in scope.
* Extend the server-side institution/product allowlist, reservation and duplicate protections with an explicitly approved Venmo Transactions slot. Use an institution-specific time-limited activation window; no blanket enabling of Production linking, no trust in a client-supplied institution ID. Verify the intended institution before token exchange and again during account discovery, and validate product/environment/owner at every step.
* Keep all existing Chase, Fidelity and Schwab authorization, tokens, Items and cursors unchanged. Use actual connected account names and only expose wallet balances if available. Never infer an unavailable balance from transaction history.
* Obtain explicit approval for the reviewed hosted deployment with linking disabled. Separately obtain approval for one real Venmo connection during 14.2 once coverage, project access, cost and remaining allowance are checked. The Venmo-only authorization lasts at most 15 minutes and is consumed at reservation. Exchange requires the same live window. Immediately restore and verify `PLAID_PRODUCTION_LINKING_ENABLED=false` after encrypted checkpoint, failure, interruption or uncertainty. Recover the existing attempt. Never open another window as a retry.
* Keep the first import conservative. Verify a nonempty depository account set or stop for review. New wallet rows enter Needs review as adjustments, including receipts labeled income or refund. After connection, reviewed bank funding candidates require a Venmo reference on the Chase side, opposite exact amounts, the same owner, Production provider and currency, different accounts and posted dates within three days. Only manual confirmation groups the legs. Supported bank expenses continue to count until resolved. There is no historical rewrite or automatic reimbursement. See the guide for limitations and the follow-on design.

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

Iteration 14 reuses this same path for a verified Venmo Transactions Item. Wallet activity enters the canonical ledger with stable provider identifiers. Funding transfer matching, reimbursement eligibility/revalidation, canonical budget updates and cursor advancement must remain retry-safe; preserve the existing transaction and profile-lock boundaries. Derived suggestion work may be separately queued only if the design documents its bounded, idempotent lifecycle and never allows an unconfirmed suggestion to affect a financial total.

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

# 21. Scheduled Reconciliation

Supabase Cron runs the existing reconciliation check hourly (minute 17). Eligible streams are queued only after 24 hours without a successful import; minute workers consume queued work. Webhooks remain primary. The hourly check does not itself force a fresh bank request every hour. Venmo uses this same mechanism.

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

For Iteration 14, a connected Venmo wallet contributes its actual signed current balance once, if present in the canonical account data and included in the reporting currency/visibility scope. Unknown values reduce coverage, not become zero. Reimbursement allocations change budget attribution, not net worth or stored balances.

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

## Reimbursement-aware spending (Iteration 14 — deployed backend)

Home, Budget, category drill-downs and Insights use the same `budget_entries` contributions and monthly summaries. Each confirmed portion contributes once.

```text
net posted spend = eligible posted expense charges
                 - eligible posted expense refunds
                 - active confirmed reimbursement offsets

committed = net posted spend + eligible pending expenses
remaining = allocation target - committed
```

Confirmed reimbursement allocations use the receipt posting/transaction date (the same calendar-date convention as the existing budget ledger), expressed under the existing month and profile-currency rules. The allocation inherits the linked original expense's category, or the explicit category for an unlinked allocation. Do not treat a confirmed reimbursement as income as well as an expense offset; do not also include its gross receipt as a positive expense entry when using derived allocation contributions. Preserve the existing treatment of excluded/hidden/inactive accounts and transactions; an offset against an excluded/ineligible expense must not reduce otherwise included spending.

Example: a $160 December 30 dinner and $120 January 2 reimbursement leave December's posted net expense at $160 and record a $120 January Dining offset. The original transaction detail may report $40 as the lifetime net personal expense. January category spending can be negative; do not clamp or silently move it into December. Expense-month attribution can be a separate future report, not a replacement for posted-month reporting. A legitimate confirmed reimbursement with no original transaction can use an explicit category-only offset on its receipt date.

Unresolved amounts (including partial receipt residues) remain excluded from classified income and spending while pending review. Show a separate unresolved total/count and reason; distinguish incomplete classified cash flow from actual account movements/balances. Respect a user's explicit non-reimbursement classification for any resolved residue. An incoming $60 transaction with $40 allocated to Dining and $20 unresolved contributes $40 of Dining offset, $20 unresolved and $0 automatic income. A split receipt can produce multiple category contributions, but the combined accounting amount may never exceed its received amount.

Pending expenses continue to affect commitments only; pending receipts cannot create confirmed offsets. Surface actual posted/pending/offset/remaining figures and overages with a clear explanation in the UI.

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

Iteration 14 keeps `saved` / net cash flow derived from classified posted income minus **net** posted expense (including confirmed reimbursement offsets). A reimbursement is not earned income. Unresolved receipts/payments are reported separately with an incomplete-classification indicator; do not label classified results as a complete account-cash-flow measure. The existing positive-income rule for savings rate remains; a month with no positive income has no rate.

Changes to allocation amount, category, status, receipt date, expense eligibility or classification and all reversals/removals must refresh every affected owner/provider/currency month (old and new), including the receipt month when the original expense category changes. Apply the existing atomic summary refresh/lock pattern and invalidate dependent Home, Budget, Activity, Insights and cached details. Preserve correct history and use exact amounts as text across the client boundary.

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

Iteration 14 adds sufficient derived breakdowns to explain gross spending, refunds, confirmed reimbursement offsets, unresolved activity and net spending using the same canonical contribution set as category detail. Trace each contribution to its genuine receipt and optional original expense, and make category drill-down totals reconcile exactly. Do not inflate transaction counts with synthetic imported transactions; define counts and allocated portions explicitly. Visibility and category changes refresh all affected months.

---

# 29. Mobile Architecture

Primary tabs:

```text
Home
Activity (existing Transactions route)
Budget
Accounts
Settings
```

Iteration 13.2–13.4 introduced the Finly theme and reusable native components. Iteration 14 extends the existing navigation and design kit (`docs/finly-design/`); do not add a Venmo-specific tab, a parallel feed or a new theme.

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

Iteration 14: show reimbursement-adjusted posted spending and classified net cash flow, with a compact unresolved-activity notice linking to Needs review when necessary. Institution sync can legitimately say "Synced" while transactions still need review. Never use sync success or a received payment as evidence that classification is complete; show the review state separately.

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

## Reimbursement review and detail (Iteration 14 — installed)

Reuse the Activity tab, existing Needs review queue, transaction detail and Finly light/dark components. Do not change underlying routes unnecessarily.

* Show reimbursement/transfer/review status with text, signs and accessible labels. Unmatched or partially allocated P2P payments remain discoverable with the unresolved amount.
* Incoming transaction detail: show receipt amount, confirmed allocations and remaining amount. Offer ranked suggestions with evidence, manual search of all available posted eligible expenses, multi-expense selection and exact amount editing.
* Available owner actions: confirm/reject a suggestion; choose another expense; allocate multiple amounts; assign a category-only reimbursement; classify as income/adjustment or review as internal transfer; review later; edit/unlink/undo a match. A manual match does not require a suggestion. A category-only choice clearly says no original expense was linked.
* Outgoing expense detail: original amount, linked confirmed reimbursements by receipt/date/category, total recovered, net personal expense and review/conflict state. Open source receipt from the detail; manage allocations from either side where authorized.
* All review/filter counts, paging and budget drill-downs must come from the real canonical queries; handle no matches, empty, stale, loading, error and offline read-only states. Keep changes disabled when required data is unavailable or the edit version is stale.
* Use existing design assets, native controls and accessibility patterns (Dynamic Type, focus, text-based status, minimum touch targets, safe areas). New interactions should be visually validated on both appearances during 14.4; lightweight additional mockups are optional, not a blocker to 14.1–14.3.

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

Iteration 14: explain confirmed reimbursement offsets separately from gross expense charges, merchant refunds and pending expenses. A negative net spending amount following a reimbursement in a later month is valid and should not be hidden. Drill-down shows the real receipt, allocated amount and original expense link (or category-only status); category totals and Home/Insights use the same budget-entry semantics.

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

Iteration 14: show a verified Venmo wallet under Cash, using actual account type/balance returned by Plaid. Never list fictional account data or label missing wallet balance as zero. The existing connection status and per-account diagnostics apply.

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

In Iteration 14, reimbursement offsets, unresolved P2P receipts, internal funding transfers already represented by an external expense, and suspended allocations cannot become ordinary recurring income or expense candidates merely because the amounts repeat. Preserve existing confirmed schedule decisions and distinguish actual charges from offsets.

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

Iteration 14: reimbursement candidates, allocations and manual decisions must have explicit ownership/RLS and environment/provider isolation. Writes run through authenticated, version-checked, service-only mutations and the existing owner lock; validate both ends of all links, including category ownership, currency and monetary caps. Read-only views/RPCs must uphold caller RLS and exclude another owner's or Sandbox/Production data. Preserve existing deletion barriers, lock behavior and token/encryption boundaries.

---

# 36. Mobile Authentication

Supabase Auth uses PKCE email links for the iPhone and hosted Mac utility. A dedicated Gmail account delivers the links through [custom SMTP](chase.md#hosted-sign-in-and-email-delivery). The owner signs in with the existing Supabase Auth address. The hosted project allows 60 emails per hour across devices and applies a 60-second cooldown per user. Public signup and anonymous access stay disabled.

The Mac listens on `127.0.0.1:54287` for up to five minutes, exchanges the single-use code with its in-memory verifier and closes the listener. For the first Production connection, the signed-in utility can wait another ten minutes for linking to be enabled. It rechecks server status before asking for confirmation. The Mac keeps its session in memory and signs out with local scope so the iPhone stays signed in. The local Mac utility uses a numeric code from Mailpit.

The iPhone uses device-bound keychain material to protect the session in AsyncStorage. Server authorization and RLS remain mandatory.

The native iPhone Release embeds its JavaScript bundle. Local Xcode Personal Team signing requires periodic in-place renewal. Plaid authorization needs no iPhone Associated Domains entitlement or native Link library. Keep platform APIs in the existing authentication/storage modules and installation tools. Keep financial logic, repositories and backend contracts independent of signing and browser behavior. Expo Web and PWA support remain deferred until Iteration 15; the native identity and current callback scheme remain unchanged in Iteration 14.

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

Iteration 14: cache only the bounded, versioned owner/provider-scoped reimbursement detail, review and aggregate data necessary for previously viewed screens. All allocations remain canonical in Postgres. Invalidate cached receipt and expense details, review counts, budgets, recurring views if affected and Insights after successful mutations or provider changes. Sign-out/cache clearing and database deletion continue to remove sensitive data for the appropriate scope.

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
* reimbursement confirmation, edits, reclassification and undo (Iteration 14)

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

For Iteration 14, add scoped indexes for receipt/expense lookup, candidate status and ranking, allocation relationships, affected dates and categories as needed. Use existing indexed transaction date/currency/owner/provider queries and bounded top-N candidate generation; no repeated all-history scans or unbounded pairwise comparisons on mobile. A manual history search is paginated on the server.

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
* raw Venmo payment descriptions, participant names or email receipts in operational logs

Iteration 14 may expose sanitized candidate counts, scoring version and reason codes, unresolved counts and allocation conflict metrics for diagnosis. Logs do not contain actual financial descriptions or allow guessing bank credentials. Owner-facing authenticated details use the canonical ledger fields needed for review.

---

# 43. Data Export

The app should eventually support:

```text
CSV transaction export
JSON full-data export
```

Export comes from canonical Supabase data.

CSV is an export/recovery feature, not the normal ingestion workflow.

Iteration 14: extend the existing export contracts and versioned JSON archive to include reimbursement allocation records, confirmed and rejected owner decisions, unresolved status and all necessary relationships/amounts. Document how CSV exposes the original transactions and derived reimbursement amounts without ambiguous duplicate economic records; preserve existing precision and spreadsheet-safety protections. Match the existing export privacy boundary. Update permanent deletion and recovery procedures to purge owner/environment-scoped allocation/candidate/decision records and derived summaries alongside the financial data while preserving unrelated data and existing provider revocation barriers. Validate these changes locally with synthetic data and mocked providers only.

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

## Iteration 13.2

**Implemented.** Finly identity and design foundations. See `docs/finly-design/Finly-Design-Spec.md` and the [iPhone update instructions](../README.md#iteration-132-iphone-update).

* Approved F branding, iOS display name, icon and splash assets.
* Shared semantic theme tokens, Light / Dark / System appearance with per-device preference, native text and accessible reusable components.
* Existing app slug, URL scheme, bundle identifier, signing workspace/scheme, hosted authentication and backend preserved.

---

## Iteration 13.3

**Implemented.** Finly core screens. See the [iPhone update instructions](../README.md#iteration-133-iphone-update).

* Home, Activity, Budget, Accounts and Settings use the Finly design system and connected canonical ledger.
* Grouped real transactions, chart controls, budget commitments, account freshness and diagnostic-based sync indicators preserve real financial math and existing routes.
* No new sample financial data or backend architecture changes.

---

## Iteration 13.4

**Implemented.** Finly detail screens and final native design polish. See the existing README rollout and iPhone acceptance guidance.

* Transaction/account detail, Insights, filters, budget editor, recurring payments, synchronization diagnostics, sign-in and local lock/privacy flows use consistent shared design.
* Preserve all financial calculations, owner-scoped authentication, local lock and protected routes; validate native readability, accessibility, offline/error states and both appearances.
* Rendered iPhone acceptance remains an explicit manual check; code completion is not a claim that a particular user's installation has been verified.

---

## Iteration 14 — Venmo, Zelle and reimbursement reconciliation (in progress)

**Goal:** reliably determine the owner's personal spending when purchases involve shared expenses, P2P payments, reimbursements and wallet funding, without manual recurring CSV imports or unnecessary infrastructure.

**Scope:** the existing native Finly app, same Supabase project, Plaid Transactions integration if verified, existing ledger and canonical budget summaries. Introduce no separate backend, no new navigation tabs, no PWA and no production sample data. No payments can be initiated from Finly. Detailed behavior and guardrails are in Sections 11–12, 16, 19, 26–28, 31–35 and 43.

Iterate in order. The approved Venmo strategy skips Plaid Sandbox. Local tests use synthetic fixtures and mocked responses, including provider failures. The sole live integration validation is the owner's separately approved Production connection in 14.2. Keep linking disabled through deployment and read-only discovery. Stop before linking if coverage, allowance or authorization is unresolved. No database resets, sample seeding, disposable Items, repeated linking or live destructive tests. See [setup, evidence and implementation plan](venmo.md).

### 14.1 — Architecture and Plaid Venmo discovery

**Verified.** The Production catalog reported `ins_132083` and Transactions. The owner verified 3 of 10 free Production Items used before the connection. The [rollout record](venmo.md) distinguishes deployment approval, authenticated discovery and approval for the real Item.

* Read `AGENTS.md`, architecture, current ledger, transfer-matching, budgeting, insights, Plaid linking/worker logic, privacy and Finly design spec. Map actual current schema, hooks, RPCs and owner/profile lock boundaries.
* Use approved read-only Plaid institution discovery / Dashboard checks to verify Venmo - Personal, institution ID, available Transactions product/account coverage for the existing project, update capability, and remaining cumulative Item allowance. If access is not available to the coding agent, ask the owner for a non-secret confirmation or sanitized discovery result; never request or print access tokens. Document which fields can be verified before linking and which require actual owner-approved data. Do not assume a personal wallet or receipt descriptions are available just because a credit account is supported.
* Write a concise implementation design for 14.2–14.6: proposed schema/migrations, invariants, owner mutation and read contracts, refresh/invalidation, state transitions, matching algorithm and tests. Plan UX from Section 31 using existing Finly components. Identify any unresolved product, cost or schema tradeoffs.
* **Acceptance:** updated architecture and roadmap, verified evidence or explicit coverage blocker, reviewed implementation plan and no Item creation or secret exposure during discovery. The hosted read-only check requires the separately approved deployment. If direct wallet coverage is insufficient, return for an owner decision on alternative ingestion, not an automatic fallback.

### 14.2 — Secure linking, automatic sync and wallet transfers

**Deployed and linked once.** On December 28, 2026 the first sync returned a USD checking wallet with current and available balances and 40 posted transactions. All remain in Needs review at import. No automatic income, expense, reimbursement or wallet transfer was recorded. The webhook is registered. Subsequent update cadence and live funding pairs remain unverified. See [first import and limitations](venmo.md).

* Extend current Mac Hosted Link CLI, server institution/product allowlist, reservation/state validation, exchange and discovery checks with the verified Venmo Transactions institution and explicitly time-limited activation gate.
* Reuse encrypted Item credentials, original workers, verified webhooks, cursor/checkpoint, coalescing queue, reconciliation and reauthentication. Support retry/repair without creating duplicate Items. Normalize provider accounts/transaction signs through the existing canonical model; render only actual accounts/balances and status.
* Extend funding/withdrawal transfer evidence and review paths. Test bank-funded payments, withdrawals, wallet-balance payments, missing counterpart, ambiguous equal amounts and fees. Do not blanket-exclude historical Chase Venmo entries; protect earlier manual edits.
* **Acceptance:** local synthetic tests with mocked linking, discovery, sync, retry, pending-to-posted and duplicate/unauthorized institutions pass. Record the actual account and transaction field coverage, missing fields, observed update behavior and limitations after the approved first import. Verify that confirmed wallet transfers contribute nothing to income or spending, the external payment counts once and existing institution paths and queues remain intact. Leave new Production linking disabled.

### 14.2 extension — Zelle through existing bank feeds

Detect the observed Chase patterns in the existing ledger refresh after pending reconciliation. Use the same owner lock, manual precedence and transfer review workflow. Test both directions, ambiguous labels, competing candidates, manual overrides, environment boundaries and replay with synthetic rows. Review historical changes in bounded batches before authorizing a hosted backfill. No Production writes are part of discovery.

### 14.3 — Reimbursement model, APIs and accounting

**Backend deployed through 14.5.** The four migrations and `ledger-actions` v10 are live with JWT verification enabled. The mobile workflow passed local tests. Section 12 specifies the implemented model. The [rollout checklist](venmo.md#shared-venmo-and-zelle-rollout) covers historical review and remaining 14.6 acceptance. The owner updated the iPhone app. The separately approved historical pass is complete. See 14.6 for verification status.

* Add reviewed migrations for scoped candidate/confirmed allocation/decision state (Section 12). Define RLS, foreign keys, exact minor-unit caps and version/concurrency semantics; service-only atomic create/update/confirm/reject/revoke/reclassify actions.
* Implement linked and category-only allocations, receipt residues, one-to-many and many-to-one handling. Resolve manual choices through authorized server paths; do not make the matcher a prerequisite. Preserve provider-sourced amounts, IDs, dates and raw signals. Revalidate decisions and offsets when underlying records change.
* Update canonical budget contribution view/queries, category drill-downs, summaries, Insights, unresolved activity and effects on recurring detection. Ensure allocation changes refresh old/new months and dependent summaries atomically. Maintain posting-month timing and lifetime net personal expense detail. Add export/deletion support and cache invalidation contracts.
* **Acceptance:** database and Edge tests prove ownership/currency/eligibility/cap constraints, multiple allocations, partially resolved receipt, unlinked category-only allocation, cross-month offset, exact money, reversal/refund/removal, concurrent stale edit, repeat/replay, suppressed offset and export/deletion behavior. One canonical set of contributions powers all financial reports.

### 14.4 — Manual reconciliation and review UX

* Extend Activity Needs review and transaction details using Finly components. Incoming receipt page exposes unmatched/remaining amount, manual paginated original-expense search, split allocations and category-only assignment. Allow classify as other supported activity, review later, edit, reject, unlink or undo. Outgoing expense page shows real linked receipts, recovered amount and net personal cost; links work in both directions.
* Add actual reimbursement offsets and unresolved notices in Home, Budget category drill-down, Accounts/Activity and Insights where appropriate. Keep account balances from actual observed provider balances, not calculated wallet estimates.
* Validate both themes, signed amounts and clear labels, empty/no-match, loading, stale, failed write, concurrent edits, offline read-only and large text. No fake controls, unsupported detail fields or new parallel navigation.
* **Acceptance:** owner can fully reconcile without any automated candidate, find an expense outside the lookback window, split a payment, keep unmatched residue in Needs review, create and later link a category-only offset, undo changes and see refreshed consistent budgets without having altered original provider records.

### 14.5 — Deterministic candidate generation and ranking

* Implement bounded candidate generation after canonical transfer reconciliation and the manual workflow. Use real available fields and configurable lookback, evidence, scoring and stable tie-breaking (Section 12). Compute suggestions on demand per receipt, preserve rejections and present reasons; suggestions never create financial offsets by themselves.
* Use realistic synthetic fixtures for group dinners, unequal shares, similar merchant charges, missing descriptions, delayed payments, duplicate webhook delivery and multiple plausible candidates. Validate high-confidence ordering, ambiguity, no matches and repeated replays. No external AI provider or automatic confirmation in this iteration.
* **Acceptance:** suggestions are explainable, deterministic, amendable, bounded and read-only with respect to accounting until owner confirmation; manual search/review works without suggestions; ambiguity/rejections never force reclassification.

### 14.6 — Historical reconciliation, security, rollout and acceptance

**Historical processing completed December 29, 2026.** A rollback preview and guarded, profile-locked pass tagged 40 Venmo movements and nine Chase Zelle payments. All 49 went to review. Three previous Zelle expenses left classified spending in three months. No incoming payment became income and no match was confirmed. Monthly and category comparisons against canonical contributions found no discrepancies. The owner verified assignment, full-history search and Review later on the updated iPhone for both channels. Home, Budget and Insights agreed. A hosted recheck confirmed no allocation was saved. The [acceptance record](venmo.md#iteration-146-acceptance) tracks remaining evidence, including the next automatic sync, a genuine confirmed reimbursement and hosted CI.

* Verify all existing and new lint, typecheck, navigation, Edge, database and security/regression tests; add tests for full flow from provider ingestion through reconciliation, summaries, offline refresh, sign-out, export and scoped deletion. Run automated tests locally with synthetic data and mocked provider responses. Use the already connected account for authorized iPhone checks. Review migrations, indexes, detector boundedness and recovery procedures.
* Plan a bounded, idempotent payment-channel backfill of existing eligible history; preserve owner edits, unresolved items and original dates. No historical bulk auto-matches or blanket retroactive reclassification of Chase Venmo activity.
* Document exact one-time manual setup (current plan/cap, deployment/migration preview, verified institution ID, owner approvals, narrow gate, Mac Link, checkpoint, disabling linking, sync/status check, first import). Review the separate deployment and Item approvals from 14.2. Do not repeat linking at acceptance. Obtain approval for any further hosted deployment. Verify no credentials or financial data exposed by logs or screenshots. If availability/fields differ on the first authorized import, report and pause unsupported functionality instead of guessing.
* **Acceptance:** reviewed CI and actual authorized iPhone smoke test; Venmo appears only when connected and supported, actual financial data syncs without a running Mac, wallet funding isn't double-counted, unmatched items can be reviewed later, reimbursement totals agree across screens and no original record or existing institution has been damaged. Report remaining limitations and deviations from spec.

### 14.7 — Persistent payment classification rules

**Complete.** Section 14 defines the matching, precedence and preview contract. Transaction details and Activity share the Payment rules editor. Synthetic tests cover three monthly rent payments, reports, recurring evidence, different recipients and currencies, manual overrides, proof of preview, stale changes, transfer precedence, confirmed splits and provider replay.

The approved rollout applied only `20261230000100_payment_rules.sql` and deployed `ledger-actions` v11. Post-deployment checks verified JWT enforcement, service-only rule writes, row-level security, disabled Production linking and no pending migrations. Before and after checks matched for connections, credentials, sync cursors, accounts, transactions, existing rules, budgets, monthly summaries, recurring activity and reimbursement allocations. Deployment created no payment rules and reclassified no transactions.

Follow the [14.7 owner walkthrough](../README.md#iteration-147-payment-rules) after updating the iPhone. Older builds cannot save rules. Applying a rule to earlier payments requires a separate preview and owner confirmation.

### 14.8 — Custom categories and classification automation

**Production backend deployed. The iPhone update and owner walkthrough are pending.** The approved rollout applied only `20261230000200_custom_categories.sql` and deployed `ledger-actions` v12. The database is current. Post-deployment checks verified JWT enforcement, caller RLS, restricted category writes, disabled Production linking and one active Subscriptions & Software default for the existing owner.

Before and after checks matched for all prior category IDs, keys and names, transactions, rules, budgets, monthly summaries, allocations, recurring data, accounts, connections, credentials and sync cursors. Deployment applied no historical changes. Follow the [rollout and acceptance walkthrough](../README.md#rollout-and-acceptance) from the iPhone update onward. Historical changes require a separate owner decision.

Synthetic coverage includes owner isolation, provisioning, name collisions, stale writes, protected categories, archived periods on sync replay, budget associations, allocations, merchant rules, recurring Zelle rent, exact multi-currency previews, cache invalidation and draft recovery.

### 14.9 — Transaction review, merchant refunds and payment rule UX

**The 14.9 backend is deployed. The iPhone update and owner acceptance are pending.** See the [owner walkthrough](../README.md#iteration-149-transaction-review-and-refunds). Production received only `20261230000300_review_refunds.sql` and `ledger-actions` v13. JWT verification and RLS remain enabled. The ledger, budget and receipt views use caller permissions. Only the service role can call the privileged mutations through the app backend.

Read-only comparisons before and after deployment matched for connections, encrypted credentials, cursors, accounts, transactions, allocations, categories, rules, budget lines and contributions, monthly summaries and recurring activity. The review count was unchanged and every flagged entry had a reason. The deployment created no refund links, applied no historical rules and kept new Plaid linking disabled.

#### Reproduced behavior and resolution

* In a synthetic 14.8 ledger, saving a category with automatic treatment on outgoing Venmo and Chase Zelle payments retained the category but left both as reviewable adjustments. The budget correctly omitted those entries. The old editor mixed the category and payment-purpose decisions without explaining that one was still missing. A reload did not change that result.
* A Venmo wallet credit with a matching opposite Chase VENMO entry produced a transfer candidate. The assignment guard suppressed reimbursement choices until transfer review. Zelle used Chase description and sign evidence without a separate wallet funding leg. Missing Venmo text also left the description-based rule editor without a usable term. These are verified paths. No owner-specific provider bug or stale cache was established.
* A pre-upgrade synthetic standalone refund with a null category returned a null review flag because the old SQL compared a missing category key with Uncategorized. The updated view asks for the missing category while preserving the posting-month credit. A single caller-RLS `connected_ledger` projection returns reason codes for transfer matches, changed links, funding, direction conflicts, reversals, unknown purpose, partial assignments and missing expense categories. The review flag is derived from the same reasons. Feed and detail use common wording. A deliberate purchase choice sends only the category ID to the authenticated, versioned `purchase` action. The service validates the owner, provider, posting state, account, category and transfer eligibility before saving Expense through the existing ledger path. A plain category edit preserves the payment purpose. Pending and ambiguous entries retain explicit checks.
* Successful saves use ledger invalidation for details, the queue and counts, categories, monthly views, Insights and recurring data. Offline snapshots preserve reason codes and reconstruct budget portions separately from real movements. Full edits remain online only.

#### Merchant refunds and category inheritance

A merchant refund is a posted positive expense identified as a refund or explicitly classified by the owner, outside the peer channels. The expense must be eligible, posted on or before the credit and in the same owner, provider and currency. The same authenticated allocation mutation handles `merchant_refund` and peer portions, with disjoint allowed kinds. It verifies both versions, visibility, exclusions, reversal and transfer evidence, positive exact amounts, unique charges per split, receipt capacity and the combined charge cap under the profile lock. Caller-RLS suggestions require shared merchant wording for refunds, use deterministic ordering and report ties. Search remains paginated across eligible history. A fully recovered charge can be inspected but cannot accept another amount.

Confirmed linked portions reference an expense ID. Category and label are joined from that expense at read time. Only unlinked category reimbursements store a separate category. A change to the expense refreshes linked months. Lifetime personal cost subtracts confirmed linked refunds and repayments from the original cost. The gross provider movement remains intact. `budget_entries` emits one contribution per linked merchant portion and just the remaining unlinked credit in its original category. The merchant total includes both, while reimbursement totals exclude merchant portions. Counts use distinct movement IDs. Budget and Insights continue to use posting-month summaries. Refunds never create recurring charges.

An unsafe correction suspends affected links, marks them for review and restores an otherwise eligible standalone merchant credit. Replacing a receipt’s links retains revoked rows. One previous set of confirmed refund links is available for undo. The owner must reconfirm it subject to current versions and caps. Deletion still cascades with the ledger. Existing allocation exports include the new kind.

#### Rules and acceptance

Remember this payment uses original merchant or description evidence, direction, account, channel and the confirmed category and purpose when available. Recipient wording is a literal description match. The editor requires text present in the original evidence. Advanced options expose match mode, amount and priority. Future-only previews simulate earlier matches, including bounded unchanged examples, then save a future-only rule. Applying history requires the ordinary server-verified 14.7 preview and confirmation. Rules never confirm links.

Synthetic verification covered guided purchases, ambiguous wallet funding, repayment splits, closed review decisions, competing refunds, full and partial credits, undo, corrections, cross-month inheritance, owner isolation, cache projections and replay. A separate iOS Simulator bundle ran the actual review and rule components against mocked repositories under a test-only identifier. All nine XCUITest scenarios passed in each appearance. An upgrade rehearsal preserved five existing synthetic allocations, the standalone credit and monthly totals. Database replay and exact reconciliation were tested separately in rollback transactions. Device and real provider acceptance remain separate.

---

## Iteration 15 — PWA companion (planned; deferred until Iteration 14 is complete)

Preserve one Expo/React Native repository and one authenticated Supabase backend. Evaluate Expo web compatibility, platform-specific auth/storage/device-lock adapters, responsive layouts, HTTPS deployment, installable manifest/Home Screen experience and web security. The web version should initially avoid caching sensitive finance data in a service worker by default. Browser authentication/session handling and any offline strategy must be explicitly designed; do not assume native SecureStore, SQLite or Face ID protections transfer to the web. Preserve the native installed app and its signing identity.

Proposed increments: 15.1 web compatibility audit/proof of concept; 15.2 authentication and browser security/storage; 15.3 responsive design; 15.4 installable PWA and asset/update handling; 15.5 hosting, CI and cross-platform acceptance. Finalize actual technical decisions after Iteration 14; no PWA work or hosting/auth changes are part of Iteration 14.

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

## Reimbursements (Iteration 14)

Reimbursements are expense offsets, not earned income or internal transfers. Do not edit raw provider transactions to simulate net spending or invent missing counterpart transactions. Only validated owner-confirmed allocation portions contribute to expenses. Unmatched activity remains visible and reviewable; never silently infer a match from amount alone. Preserve linked and category-only manual choices, constraints and audit/review history on replays. Budget and Insights must derive from a single canonical contribution set and distinguish actual balances from classified financial activity.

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
* Expo Web/PWA target and browser-specific storage/security (planned for Iteration 15; defer implementation until Iteration 14 is complete)
* iPad-specific layout
* complex envelope-budget rollover
* AI provider
* advanced investment analytics
* realtime Supabase subscriptions versus foreground query refresh
* advanced merchant fuzzy matching beyond the bounded deterministic reimbursement suggestions in Iteration 14
* automatic confirmation of reimbursement suggestions
* alternative Venmo ingestion if direct Plaid wallet coverage is insufficient (requires explicit owner decision)
* separate expense-month attribution reporting for cross-month reimbursements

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
13. After Iteration 14, verified Venmo account movements are ingested with the same security and synchronization guarantees; a funding movement is not double-counted as an expense.
14. After Iteration 14, confirmed reimbursements reduce personal spending once, across any number of legitimate receipt/expense relationships, and manual assignment/review works even when no candidate is found.
15. After Iteration 14, unresolved P2P amounts, removed or changed transactions and partial coverage are disclosed correctly; changing or revoking allocations updates budget, detail, review and Insights without altering original provider history.

That is the core technical contract for this project.
