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

### Local verification for 14.2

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

## Shared Venmo and Zelle rollout

**December 29, 2026 · Backend deployed.** The Chase evidence and shared accounting rules are in [Sections 11 and 12](architecture.md#11-transaction-classification). The owner approved the four migrations and `ledger-actions` separately from the original Venmo link. The linked project matched the iPhone release configuration. Only the approved function changed, advancing from v9 to active v10 with JWT verification enabled. The final migration preview was empty.

The Production linking gate remained disabled and no sessions were open. The before-and-after comparisons matched for four Items, their encrypted credentials, two Transactions cursors, accounts, existing ledger fields and monthly summaries. Both new tables enforce RLS. Direct client execution of the mutation is denied and authenticated search is enabled. No allocation or budget portion was created.

A read-only check counted 40 untagged wallet movements and nine untagged Chase Zelle payments. Three Zelle debits contributed to spending before this deployment. Historical processing and the iPhone update were outside the deployment approval.

### Local verification for 14.3 through 14.6

All 19 database suites passed with 568 assertions. The tests applied pending migrations and synthetic fixtures in rollback-only transactions on local Supabase. Modified PL/pgSQL functions and triggers passed static checking. The mobile checks passed lint, TypeScript and 96 tests, including both channels, stale drafts, confirmation, bidirectional navigation and offline projections. Deno checked all Edge entry points, formatted and linted the touched modules and passed 18 mocked tests. All 11 Mac utility tests passed. The historical paging test covers continuation and restart after 250 distinct amounts. Authenticated database tests verify Home, Budget, Insights and the recent-activity snapshot, including cross-owner and environment isolation. The offline test verifies that a suspended recovery disappears from saved spending and sign-out removes the saved split.

### Deployment checklist

1. **Completed.** The preview with `npx --yes supabase@3.5.0 db push --remote --dry-run --skip-vault` listed only `20261229000100_payment_channels.sql`, `20261229000200_reimbursements.sql`, `20261229000300_reimbursement_reports.sql` and `20261229000400_reimbursement_matching.sql`.
2. **Completed.** The approved deployment used `db push --remote --skip-vault` and `functions deploy ledger-actions --use-api` with CLI 3.5.0. No seeds, roles or Vault updates were included. Do not repeat deployment or reopen linking for historical processing.
3. **Completed separately.** The owner updated the app and approved the historical pass after a read-only check identified three affected expenses and 13 other same-amount entries. The preview ran the deployed routine and forced a rollback. The original ledger, monthly summaries, accounts, credentials and cursors matched the preflight checks before the guarded transaction ran again for commit.
4. **Completed. Do not repeat.** The operator called `private.backfill_payment_channels(owner_uuid, 'plaid', null)` under the profile lock. The routine selected 49 payments. A second call found zero remaining. A future approved pass can resume using `next_id` as the third parameter. The 250-ID limit bounds the initial selection. The existing ledger refresh can revisit other transactions of the same magnitude and recurring activity in affected accounts. Those records can receive newer version timestamps. Refresh the app before editing an older draft.
5. On unexpected totals, pause the pass and further edits. Roll back an uncommitted batch, retain existing decisions and investigate the differences before resuming. Use a reviewed corrective migration for committed defects. Avoid dropping tables, erasing history or reimporting Items. Keep linking disabled.

### Iteration 14.6 acceptance

On December 29, 2026, the final pass left all 40 Venmo and nine Chase Zelle movements as reviewable adjustments. There were 21 wallet credits and four Zelle credits without competing transfer proposals. Three previously classified Zelle debits left spending in three separate months. They will count again if the owner chooses Expense. The total review queue grew by three because the other entries already required review. No reimbursement, income or transfer was inferred.

* The transaction checked original fields, owner edits, unrelated classifications, transfer decisions, recurring records, posting months and expected spending deltas. It rejected unexpected differences. After commit, all 375 original ledger movements remained. Account data, four Item connections and credentials, and two Transactions cursors matched the baseline. Recalculating monthly and category totals from `budget_entries` found zero discrepancies. Both channels had zero confirmed portions.
* Linking stayed disabled. No open sessions, Item attention flags or wallet sync failures were observed. The webhook was registered. As of 2:26 p.m. Chicago time, the first post-import automatic sync had not been observed. If idle, the first eligible hourly reconciliation check is expected around 12:17 a.m. on December 30. Check the existing sync diagnostics after normal delivery. Do not relink or force a refresh.
* The owner verified the updated iPhone app. Incoming Venmo and Zelle payments both opened **Assign payment**. The suggestions area and full-history search loaded, and **Review later** returned to the receipt. Home, Budget and Insights showed consistent notices and totals for the same period. No display issues were reported. A read-only follow-up confirmed all 49 remained unassigned, with no new contributions.
* There was no real allocation or confirmed funding pair to compare across screens. Use the first genuine owner decision for this check. Local synthetic tests cover replay, transfer precedence, splits, reversals and cross-month offsets. Separate physical-device checks of both appearances, larger text and offline transitions remain unverified.
* The local checks followed the CI jobs with rollback-only migration testing in place of a database reset. The current working tree has no hosted CI run yet.

### Owner acceptance after rollout

* Open **Activity → Needs review**. Check each channel and direction. Resolve a possible wallet transfer first. Use **Edit transaction** to choose Expense for an actual shared purchase, Transfer for internal movement, or Income for genuine earnings. Restore Automatic to reconsider a peer payment.
* For an eligible receipt, choose **Assign payment**. Check evidence or use **Search full history** with blank or specific text. **Add expense** starts a draft. Edit the amount, add another charge, choose an unlinked category or classify part as income or an adjustment. **Confirm allocation** saves the split. **Review later** discards the draft. **Dismiss suggestion** records a rejection. Manual search remains available.
* **Edit allocation** allows removal or replacement of saved portions. Remove an unlinked portion before replacing it with a linked charge. Clearing every portion restores the receipt to review. Open the original expense to verify repayments and personal cost. Compare Home, Budget, category details and Insights for the receipt month. Check that account balances and original amounts are unchanged.
* Use only real intended decisions for hosted edits. Exercise edge cases with local synthetic fixtures. Check both appearances, larger text, sign-out, offline read-only details and refresh. Verify normal updates without the Mac. Record only sanitized results.
