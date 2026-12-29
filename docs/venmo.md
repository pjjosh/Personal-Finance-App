# Iteration 14 · Venmo Personal

## Rollout record

On December 28, 2026, the owner approved two migrations and two Edge Functions. The linked Production project matched the Mac Release configuration. The dry run listed only `20261228000100_venmo_connections.sql` and `20261228000200_wallet_review.sql`. Both were applied without seed data or Vault changes. `sync-transactions` v16 and `create-link-token` v15 were active afterward, with their existing JWT settings. The linking switch matched `false` before and after deployment. Three discovered Items, three encrypted credentials, one Transactions cursor and no open authorizations were observed on both checks. These counts are separate from Plaid's lifetime allowance.

**Venmo is connected. Do not repeat setup.** The owner separately approved one real connection after confirming capacity. Hosted Link completed once, the server saved the encrypted Item, and the operator restored and verified `PLAID_PRODUCTION_LINKING_ENABLED=false`. The initial sync succeeded with linking disabled. Four Items are discovered, both Transactions cursors are present, the Fidelity and Schwab investment streams are healthy and there are no open sessions. The owner confirmed the account and Needs review entries on the iPhone. For login repair use update mode below. Keep new linking off. Use only local synthetic tests and mocked responses for automation. Skip Venmo Sandbox integration tests and never reset or seed a database for this rollout.

| Question | Evidence |
| --- | --- |
| Which institution? | [Fintable's public coverage listing](https://fintable.io/coverage/banks/United%20States/4301527_venmo-personal) reports Venmo - Personal, `ins_132083`, Transactions and observations of depository accounts. This is third-party evidence. |
| What does the project see? | On December 28, 2026, the owner-authenticated Production [Plaid institution lookup](https://plaid.com/docs/api/institutions/) returned the exact name Venmo - Personal, US institution ID `ins_132083` and `transactions` in the product list. No Link session was created. |
| Can this project link another Item? | Before linking the owner confirmed free plan usage of 3/10 on the Dashboard, leaving seven slots. One Item was added, so expected usage is 4/10 with six remaining. This is arithmetic from the pre-link count. Recheck the Dashboard before any future authorization. [Plaid billing](https://plaid.com/docs/account/billing/) limits Trial to ten lifetime Production Items. Removal does not free capacity. Check pricing for any paid subscription. |
| What does the owner's wallet expose? | One USD depository account, subtype `checking`. Current and available balances were both supplied. No provider balance timestamp was supplied. The bank observation time remains distinct from the server's import time. |
| Which payment fields and types are usable? | The first import included both directions. Structured participant and memo coverage was sparse. Use the observations below for design and never infer that a payment was a reimbursement. |

### First authorized import · December 28, 2026 (Chicago)

* One successful initial `/transactions/sync` page added 40 posted rows, 21 incoming and 19 outgoing. The earliest and latest transaction dates were 83 days apart. Every row had a provider transaction ID, signed USD amount in minor units, transaction date, authorization and posting timestamps, and primary and detailed provider categories. There were no pending rows, pending references, modifications or removals in this batch. This does not establish a history limit or complete coverage.
* All 40 had a transaction name, with 35 distinct labels. Only one row had a merchant name and one had a named counterparty. No original description, structured payer, payee or payment reason was populated in the response used by the worker. The app stores the transaction name as the ledger description. The label may be useful to the owner, but its semantics and any embedded personal names or notes are unverified. No raw examples are recorded here.
* Plaid categorized 39 as transfers and one as income. All 40 remained reviewable adjustments with zero wallet budget entries, confirmed transfers or reimbursements. No funding pair met the suggestion conditions. No rule excluded existing Chase transactions. Spending remains incomplete until external expenses are classified. A provider category cannot distinguish wallet funding, withdrawal, P2P settlement, purchase, fee, refund or reversal reliably in this sample.
* Hosted Link completion was observed. Transaction webhooks were registered and a cursor was committed. At the first check there was no subsequent transaction webhook. Automatic delivery cadence, later corrections and a scheduled reconciliation on this Item remain unobserved. Do not relink, force a paid refresh or generate activity solely to test those paths.

### Local verification

Mobile lint and TypeScript checks passed along with 91 mobile tests and 11 Mac utility tests. Deno checked the Edge entry points, linted the touched modules and passed 18 mocked tests. The 16 local pgTAP suites passed 461 assertions, including 40 for Venmo. Tests ran in rolled-back transactions on an empty local Supabase database with pending migrations applied inside each transaction. The modified PL/pgSQL routines passed local static checks. The inspection queries below were also checked locally. These results do not establish personal wallet coverage or iPhone acceptance.

## Manual setup record · already completed

1. On the Mac, use `nvm use` from the repository root. Check the project and plan in the [Plaid Dashboard](https://dashboard.plaid.com/). Confirm the Production app has Transactions access at Venmo - Personal. Check the cumulative Items created on the Dashboard homepage. Record only the plan and remaining count. Stop on uncertainty, no capacity, incomplete access or unexpected charges. Never paste credentials, sign-in links or account data into a terminal or chat.
2. For a deployment review, compare `mobile/.env.release.local`'s project with the linked CLI project and check the backup, worker, existing encryption key and disabled gate. Preview with `npx --yes supabase@3.5.0 db push --remote --dry-run --skip-vault`. Only after separate deployment approval, apply with `npx --yes supabase@3.5.0 db push --remote --skip-vault` and deploy with `npx --yes supabase@3.5.0 functions deploy sync-transactions create-link-token --use-api`. This deployment is already complete. Leave all other workers, webhook settings, credentials, data and cursors in place.
3. The read-only check is complete. To repeat with the switch off, use `node scripts/link.mjs verify --hosted --venmo` for read-only discovery. Open the newest Finly email on the requesting Mac within five minutes. This uses owner PKCE, checks the Production institution catalog and signs out only this Mac session. A successful result verifies advertised coverage. It cannot confirm account-specific consent, wallet data, billing or quota. Allow at least 60 seconds between sign-in requests.
4. **Obtain separate explicit approval for one real Venmo connection.** Verify no unsettled prior session or existing Venmo Item. No disposable Item, automatic retry or replacement is permitted. Have the operator ready to turn linking off in the Supabase Edge Function secrets panel, including if the Mac disconnects.
5. After approval, start the following from the repository root in a terminal with the Supabase CLI signed into the verified project. The wrapper attempts to turn linking off on exit or interruption, including if the URL cannot open. The Mac utility itself uses only the owner session. If the CLI is unavailable, the operator must use the panel immediately.

```sh
(
  close_venmo_window() {
    npx --yes supabase@3.5.0 secrets set PLAID_PRODUCTION_LINKING_ENABLED=false --yes ||
      echo 'Disable linking immediately in the Supabase secrets panel.'
  }
  trap close_venmo_window EXIT
  trap 'exit 1' INT TERM HUP
  node scripts/link.mjs connect --hosted --venmo
)
```

6. Sign in, enter the verified remaining count (or `UNLIMITED` only if explicitly confirmed), and wait at the disabled prompt. Only then set the existing hosted `PLAID_PRODUCTION_LINKING_ENABLED` secret to the output of `node -p '"ins_132083:" + (Math.floor(Date.now()/1000) + 900)'`. Never set it to `true`. Press Enter after activation, check Production and type `CONNECT VENMO`. Select only **Venmo - Personal** in the browser and authorize the personal wallet. Stop on the wrong institution, card-only access or unsupported product. Do not share the URL.
7. **Immediately restore and verify `false`** on encrypted checkpoint (`discovering` or `ready`), cancellation, failure, timeout, interruption or uncertain result. Close any incomplete browser session. The trap is best effort and cannot run after power loss. Check the secret in the panel or verify the digest as below. A window allows at most one reservation, including an abandoned session. The same unexpired authorization is checked again at exchange. A later window cannot authorize the original session.
8. Use `node scripts/link.mjs status --hosted` after interruption. Inspect the Dashboard and sanitized server state before further action. An uncertain exchange stays reserved for review. Discovery retries from the encrypted checkpoint with the switch off. For a discovered Item needing login repair, use `node scripts/link.mjs reauth --hosted`, select Venmo and type `REAUTH VENMO`. This preserves its token and cursor. Never rerun connect to repair it.

```sh
npx --yes supabase@3.5.0 secrets list -o json | node --input-type=module -e '
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
const gate = JSON.parse(readFileSync(0, "utf8")).find(r => r.name === "PLAID_PRODUCTION_LINKING_ENABLED");
const disabled = gate?.value === createHash("sha256").update("false").digest("hex");
console.log(disabled ? "Disabled" : "Unconfirmed. Check the panel immediately.");
if (!disabled) process.exitCode = 1;'
```

## Read-only verification and limitations

Use only read-only checks in the linked project's SQL editor. Verify the existing institutions still have healthy streams in Settings. Do not copy identifiable rows, payment text, balances, secrets or screenshots into logs or this guide.

```sql
select state, outcome, created_at from private.hosted_links
where environment='production' and institution='ins_132083'
order by created_at desc limit 3;

select i.discovered_at, i.transactions_initialized, i.last_transactions_sync_at,
       i.registered_webhook is not null as registered, i.last_webhook_at,
       r.reason, r.status, r.pages, r.added, r.modified, r.removed, r.wallet_fields, r.error_code
from private.plaid_items i left join private.sync_runs r on r.item_id=i.id
where i.environment='production' and i.institution_target='ins_132083'
order by r.started_at desc limit 10;

select a.type, a.subtype, a.currency_code, a.current_balance_minor is not null as has_current,
       a.available_balance_minor is not null as has_available, a.balance_as_of is not null as dated,
       count(t.id) as entries, min(t.transaction_date) as oldest, max(t.transaction_date) as newest,
       count(*) filter(where t.pending) as pending, count(t.pending_transaction_provider_id) as pending_refs,
       count(t.authorized_at) as authorized, count(t.posted_at) as posted_time,
       count(t.provider_category_primary) as categorized, count(*) filter(where t.amount_minor>0) as incoming,
       count(*) filter(where t.amount_minor<0) as outgoing
from public.accounts a join public.institutions b on b.id=a.institution_id and b.user_id=a.user_id
left join public.transactions t on t.account_id=a.id and t.user_id=a.user_id and t.provider=a.provider
  and t.removed_at is null and t.superseded_by is null
where a.provider='plaid' and b.provider='plaid' and b.provider_institution_id='ins_132083'
group by a.id;
```

`wallet_fields` counts added and modified records in each successful batch. Revisions may cover the same transaction more than once. The ledger stores the returned transaction name as description, merchant, category fields and available dates. Optional original description, counterparty name, payer, payee and reason are inspected only for presence. A present field need not identify a person. The integration makes no extra request for raw descriptions, real-time balances or refreshes. Missing values stay unknown. Unsupported account sets stop in review. A successful empty initial sync may precede history delivery.

Update the evidence table if later history changes these observations. Compare with the owner's Venmo activity privately on the iPhone. Check Accounts, Needs review, the actual transaction detail, pending replacements, sign and currency, and absence of duplicate spending. Check another normal update with the Mac offline. Signed webhooks coalesce into the same queue. The hourly reconciliation check covers idle streams after 24 hours. Report any coverage gaps and stop unsupported work. Do not infer missing payments, create a mirror transaction or silently substitute another ingestion method.

## Implementation and next steps

* **14.2** generalizes the existing private reservation column to `institution_target` without rewriting credentials. The existing NULL slot remains Chase. Fidelity and Schwab keep their own Investments slots. Owner, worker, product, single-use ticket, bank selection and account association checks precede import. Only nonempty depository sets proceed for Venmo. All wallet movements start as adjustments in Needs review. After connection the existing profile-locked ledger refresh considers affected amounts only. Chase entries with a Venmo reference keep supported expenses. A posted, distinct-account, same-owner and currency pair with exact opposite amounts within three days can be suggested. The owner must confirm the transfer and classify any separate external expense. Rejections persist. Use Activity to review unmatched payments, ties or fee differences. No historical backfill runs. Classified totals can be incomplete until review.
* **14.3** will add owner/provider-scoped allocation, decision and candidate tables with RLS and composite keys. Extend the versioned ledger actions under the profile lock and deletion barrier. Validate exact minor-unit caps, posted eligibility and currency, support linked or category-only portions and suspend invalid offsets on correction. Refresh both affected months through the canonical budget calculation, including receipt-date offsets, Insights, exports, deletion and recurring exclusions.
* **14.4** will use caller-scoped detail and paginated expense search, existing Finly Activity and transaction detail controls, and manual split, edit, undo and review-later actions. Invalidate owner-scoped Home, Budget, Activity, Insights and affected cached details after writes. Keep offline access read-only.
* **14.5–14.6** will rank bounded candidates after transfer review using only verified fields, starting with a 30-day lookback and deterministic date, amount and ID ordering. Preserve rejected pairs and require confirmation. Test ambiguous receipts, stale edits, reversals, cross-month totals, privacy and replay locally before any approved historical work. Validate light and dark iPhone views with the existing Item.
