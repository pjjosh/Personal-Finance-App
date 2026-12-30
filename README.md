# Finly

**Activity** shows the connected ledger. Search merchants, filter by account, category, date, status or transfers, and open an entry to review or edit it. **Budget spending** includes eligible expenses and refunds in your reporting currency. Use **Posted** or **Pending** to separate them. Offline results are read-only and limited to the last saved 90 days and at most 5,000 entries.

**Home** shows up to five recent transactions, monthly metrics, budget progress and upcoming confirmed schedules. **Home → Insights** shows monthly trends, category comparisons and recurring payment changes. **Home** and **Accounts** show connected net worth. Tap an account to see balance history and open its transactions. Retirement and brokerage accounts show holdings and investment activity separately.

**The hosted project synchronizes Chase, Fidelity, Schwab and Venmo in Production.** New account linking stays disabled. If Chase requests renewed access, follow [Renew Chase access](docs/chase.md#renew-chase-access) on your Mac. The iPhone and Mac can both be offline while Supabase processes updates.

Use the existing hosted account on the iPhone for manual testing. Edits there persist in Production. Run automated tests and migration checks locally. Use Plaid Sandbox for provider experiments except for [Iteration 14 Venmo](docs/venmo.md), which uses local mocks and one separately approved real Production connection. The [hosted Sandbox setup](docs/chase.md#hosted-sandbox-setup) is for a new project only.

## Iteration 14 Venmo and Zelle

The [one-time connection and first import](docs/venmo.md) are complete. Keep new linking disabled. Use **Accounts** for the observed wallet balance and **Activity → Needs review** to inspect payments. Wallet activity starts unclassified for budgeting. Confirm a transfer only when both entries describe the same movement. For login repair use `node scripts/link.mjs reauth --hosted` and select Venmo.

The [shared reimbursement workflow](docs/venmo.md#shared-venmo-and-zelle-rollout) is deployed and historical tagging is complete. Chase supplies Zelle through its existing bank feed. No additional connection is needed. In **Activity → Needs review**, open a posted incoming Venmo or Zelle payment and choose **Assign payment** to split it across expenses or categories. Review possible transfers first. Choose the payment purpose before categorizing outgoing spending. Unassigned amounts stay in review.

## Iteration 14.9 transaction review and refunds

**The 14.9 backend is live. Update the iPhone before saving refund links.** Production runs `20261230000300_review_refunds.sql` and `ledger-actions` v13. The deployment left existing transactions, allocations, rules and budget totals unchanged. See [iPhone acceptance](#iphone-acceptance) for installation and checks.

### Review a payment

1. In **Activity → Needs review**, open a payment and read **What needs review**. Check possible transfers first. Confirm only if both entries moved your money between accounts you own. Reject an unrelated match. If the purpose is unclear, leave the transaction in review.
2. For rent paid through Zelle or dinner paid through Venmo, choose **Purchase or shared expense**, select **Housing** or **Dining**, then **Save expense**. This counts the payment as spending. The merchant and note are optional. Use **Edit transaction → Advanced editing** for unusual corrections.
3. For a repayment, select **Assign payment**. Add the original expense and check the amount. The purchase supplies its category. Choose **Add unlinked reimbursement** only when there is no original expense to link. That choice requires a category. Confirm the allocation yourself. A partial payment stays in review until the rest is assigned.
4. For a merchant credit, select **Link refund**. Check the suggested purchases or search the full history. Link all or part of the credit. The linked amount uses the purchase category, and any remainder keeps the credit’s category. A refund reduces spending once in the month it posts. Open the purchase to see refunds, reimbursements and remaining personal cost. If earlier recoveries already cover the purchase, check those links before changing anything.
5. To correct a refund, open **Edit refund links**, change the amounts or remove a portion, and confirm. Removing all portions offers **Unlink refund**. **Undo draft changes** discards unsaved edits. **Undo last refund change** loads the last saved links after an edit or unlink. Check and confirm them again. To undo the first link, unlink it.

### Remember this payment

Open a transaction and choose **Remember this payment**. Check the merchant or the text identifying the recipient, the account and the proposed category and treatment. A recipient match uses the words in the payment description, so remove changing reference numbers and check for similar names. If no usable evidence is available, classify just this payment. **Advanced options** includes text matching, account, direction, channel, exact amount and priority.

**Preview changes** shows examples and results. **Save for future payments** leaves history alone. Enable **Include earlier transactions** only for an intentional historical change. Inspect all proposed totals and the example rows before confirming. Manual choices, confirmed links and transfer safeguards remain in force.

### iPhone acceptance

After the backend is current, connect and unlock the paired iPhone and run `nvm use` followed by `node scripts/install-iphone.mjs`. Update before saving refund links. Older apps cannot interpret the new allocation type. Refresh Activity and inspect the review reasons, transfer prompts, refund suggestions and rule preview without saving test data. Use only intended real edits. Check that a resolved payment leaves the queue and the same period agrees across Home, Budget, Insights and recurring activity after refresh and the next sync. Check dark mode, VoiceOver, large text and offline read-only behavior.

## Iteration 14.8 categories and automation

Iteration 14.8 added Subscriptions & Software. The current release includes these category and automation features.

### Manage your categories

* Open **Settings → Manage Categories**. Select **New category** or tap an existing name to rename or archive it. Tap an archived name to restore it. **Income** and **Uncategorized** are protected. Names are unique across active and archived categories, ignoring case and repeated spaces. The limit is 60 characters.
* In **Activity → Edit transaction**, select **New category** to create and select a category without losing the draft. Creating the category saves it immediately. **Save changes** separately to apply it to this transaction. For a payment in review, choose the appropriate cashflow type as well.
* Renaming updates the displayed name across past months. Archiving keeps the original targets, transactions, offsets and historical filters. It hides the category from new assignments and skips it when copying a budget. Rules targeting it pause for new imports. Restoring resumes them without reclassifying payments imported during the pause.
* Use active categories in **Budget**, **Activity** filters, payment rules and **Assign payment → Add unlinked reimbursement**. A linked reimbursement follows its original expense. Creating a category never confirms an allocation.

### Automate future payments

Open a posted transaction and tap **Remember this payment**. Check the original text and direction. For example, match the exact merchant OpenAI and choose **Subscriptions & Software** and **Expense**, or match Spotify and choose **Entertainment** and **Expense**. For [Zelle rent](#iteration-147-payment-rules), use the distinctive recipient text. Narrow by channel, account or exact amount and currency as appropriate. The migration creates no rules.

Leave **Include earlier transactions** off for future imports. For an intentional historical change, enable it and tap **Preview changes**. The preview shows the count, up to ten recent examples and spending and income before and after for **all changed payments**, grouped by currency. A category change can move spending between budgets while overall spending stays the same. Review the scope before confirming. Back out to leave history unchanged.

Use **Activity → Manage payment rules → Edit rule** to change matching, adjust priority (lower numbers win), disable or delete a rule. Preview and confirm these changes separately. Manual decisions, transfers and confirmed allocations retain their protections.

### Rollout and acceptance

1. From a backend current through 14.7, verify the Release project and disabled linking. Run `npx --yes supabase@3.5.0 db push --remote --dry-run --skip-vault`. Expect only `20261230000200_custom_categories.sql`. Check for category name conflicts before deployment. Resolve any conflict with the owner.
2. With explicit approval, apply the migration via `db push --remote --skip-vault` and deploy only `functions deploy ledger-actions --use-api`. Verify JWT checks, owner-only reads, service-only writes, one new default per owner, unchanged previous IDs and financial records, and disabled linking. No worker update, relink, reset, seed or history pass is required.
3. After deployment, connect and unlock the paired iPhone. Run `nvm use` and `node scripts/install-iphone.mjs` from the repository root for an [in-place update](#install-the-independent-iphone-release). No new native modules or signing changes are required.
4. Check Settings, transaction choices, filters, Budget and allocation choices in light and dark modes, with large text and VoiceOver. Check offline read-only behavior and reconnect. Preview a genuine rule and return without saving. Create only categories and rules you actually want. After an intentional save, compare the same month across Activity, Home, Budget, Insights and recurring payments, then check the next eligible import.

## Iteration 14.7 payment rules

**Complete.** The original rollout used `ledger-actions` v11. Builds older than 14.7 cannot save rules.

1. Open the original outgoing rent transaction and choose **Remember this payment**. For a Zelle payment, check **Zelle**, **Outgoing** and the correct account.
2. Under **Description contains**, keep a distinctive recipient name or phrase that repeats each month. Remove changing reference numbers. Optionally enable **Match exact amount** if rent is fixed. An amount or payment provider alone cannot identify rent.
3. Choose **Housing** and **Expense**. Leave **Include earlier transactions** off for future imports only. Turn it on to restore eligible historical rent. Choose **Preview changes**, check the count and examples, then **Confirm and save rule** only if the scope is correct.
4. Check the corresponding month's Housing total and recurring activity. Use **Activity → Manage payment rules** to edit, disable or delete a rule. Existing manual decisions and confirmed reimbursements take priority.

For a project still on 14.6, keep Production linking disabled. Check the linked project against the Release configuration and run `npx --yes supabase@3.5.0 db push --remote --dry-run --skip-vault`. Expect only `20261230000100_payment_rules.sql`. With explicit approval, apply the reviewed migration with `db push --remote --skip-vault`, then deploy only `functions deploy ledger-actions --use-api` with JWT verification enabled. Verify the function, migration status, unchanged ledger and disabled linking before updating the app in place. No relink, seed, reset or worker deployment is needed.

## Iteration 13.4 iPhone update

Follow the [iPhone acceptance checklist](docs/Finly-13.4-iPhone-checklist.md) to install in place and verify details, privacy and device authentication. In Activity, **Show transactions** applies the draft filters. Back cancels them. Open a transaction and choose **Edit transaction** to change its details.

## Iteration 13.3 iPhone update

If Finly 13.2 is installed, connect and unlock the paired phone. From the repository root run `nvm use` and `node scripts/install-iphone.mjs` to replace the bundled app in place. There are no new native dependencies or backend steps. For an older installation, complete the branding setup below first.

On **Home**, select a chart range and touch the chart to inspect a recorded balance. **Net cash flow** subtracts posted spending from income. **Budget** includes pending spending in the committed amount. An **Amount owed** in Accounts is shown as a positive magnitude and already reduces net worth. Tap the status on Home or open **Settings → Connections & sync** for institution diagnostics.

## Iteration 13.2 iPhone update

For an existing Iteration 13 installation, update in place. The name, icon, splash screen and appearance support require a native rebuild. Keep the app installed and retain the existing signing team and [Release configuration](#install-the-independent-iphone-release). Connect and unlock the paired iPhone. From the repository root run

```sh
nvm use
(cd mobile && npm ci)
if [ -d mobile/ios/PersonalFinance ]; then node scripts/sync-ios-brand.mjs; fi
node scripts/install-iphone.mjs
```

The one-time sync generates assets in a temporary directory and copies only the branding resources and three Info.plist values into an existing project. Skip the sync for a fresh checkout without an iOS project. The installer generates it. Avoid a clean prebuild. Expo's project name stays `Personal Finance` so the Xcode workspace and scheme remain `PersonalFinance`. The explicit iOS display name override to **Finly** is intentional.

Check the Home Screen icon, launch Finly, then try **Settings → Appearance → Theme**. System follows the iPhone. Light and Dark should persist after reopening. Check the five tabs, an existing transaction in **Activity**, and Face ID if enabled. There is no database migration, account relinking or hosted deployment for this update. To match the optional hosted email branding, set the sender name to Finly and use the local [magic link template](supabase/templates/magic_link.html) with the subject “Sign in to Finly”. Keep the current redirect URLs and authentication settings.

## Iteration 13 setup

### Hosted upgrade from Iteration 12

1. From the repository root on your Mac, select Node 24 and preview the migration on the linked project.

   ```sh
   nvm use
   npx --yes supabase@3.5.0 db push --remote --dry-run --skip-vault
   ```

2. Check the target is your existing hosted project and that only `20261227000900_insights.sql` is pending. If earlier migrations appear, review [Iteration 12 setup](#iteration-12-setup) before proceeding. Apply the migration and confirm the prompt.

   ```sh
   npx --yes supabase@3.5.0 db push --remote --skip-vault
   ```

   This adds one read-only function. Existing summaries are available immediately. No Edge Function deployment, secret changes, backfill or Plaid reauthorization is needed. Keep new Production linking disabled.
3. Connect and unlock the paired iPhone. Keep the app installed and reuse your existing [Release configuration](#install-the-independent-iphone-release). Run the installer from the repository root.

   ```sh
   node scripts/install-iphone.mjs
   ```

4. Open **Home → Insights** online. Compare a completed month's posted spending, income, savings and rate against **Budget** for the same month. Open a category and check its posted total. Open a schedule if a payment change appears. Reopen a previously viewed range offline to check its saved timestamp.

### Reading Insights

- Choose 3M, 6M (default) or 12M. Tap a chart to inspect a month. The last slot is the profile's current calendar month at report time. A dot marks zero. A gap means no eligible posted activity or an unavailable rate. History can be incomplete near the beginning of an import or during a sync issue.
- Averages use completed calendar months with values in the selected range. The rate average gives each available monthly rate equal weight. Changes compare adjacent completed months. Percentage changes require a positive baseline. Savings rate changes use percentage points.
- Category changes always compare the two most recently completed months, ordered by absolute change. Open either month to inspect its transactions. Pending amounts on the detail screen are separate.
- Recurring expenses show up to 20 recent changes in confirmed payments. The latest eligible payment must fall in the selected range. The preceding payment can predate it. Schedule exclusions and budget exclusions both suppress payments here. Amounts reflect posted charges and can vary with usage.
- Each range is saved separately when viewed. Offline detail depends on which reports and recent transactions are saved. A refresh reads Supabase without triggering a bank import.

## Iteration 12 setup

Settings now includes **Face ID**, **Export data**, **Clear local cache** and **Delete financial data**. Read the [security review](docs/security.md) and [recovery guide](docs/recovery.md) before rollout.

### Hosted upgrade from Iteration 11

1. Confirm the intended hosted project, the last usable backup and access to the original Item encryption key. Keep the current owner and worker environment. Leave `PLAID_PRODUCTION_LINKING_ENABLED=false`. There are no new secrets or Plaid products.
2. From the repository root with Node 24, preview the migration.

   ```sh
   npx --yes supabase@3.5.0 db push --remote --dry-run
   ```

   Expect only `20261227000800_data_controls.sql`. If more migrations appear, review the [Iteration 11 upgrade](#iteration-11-setup) and earlier prerequisites first. The migration adds service-only actions, a cleanup job and guards around existing edit and linking operations.
3. After reviewing the preview and approving the hosted change, apply the migration and deploy the authenticated function with JWT verification enabled.

   ```sh
   npx --yes supabase@3.5.0 db push --remote
   npx --yes supabase@3.5.0 functions deploy data-actions
   ```

4. Connect and unlock the paired iPhone. Use the existing signing team and [Release configuration](#install-the-independent-iphone-release). Install in place to include the new native modules.

   ```sh
   npm ci --prefix mobile
   node scripts/install-iphone.mjs
   ```

5. Check **Settings → Connections & sync** and the existing Chase data. Enable Face ID, verify the app switcher hides the financial view, cancel and retry unlock, then force-quit and open offline. Confirm the device passcode fallback. Use a trusted private destination for any exports. Never test permanent deletion on the hosted account.

### Data controls

- The optional lock applies to this device. Unlock with Face ID, Touch ID or the device passcode. Supabase still authorizes every request.
- CSV covers visible connected transactions across all dates, including pending activity. Positive amounts are incoming. Negative amounts are outgoing. Amounts are in minor units. Import the amount column as text for exact large values. Spreadsheet-sensitive text gets a leading apostrophe.
- JSON version 1 contains environment, export timestamp, count and a records array. Each record contains a dataset name and application fields. Money and exact quantities are strings. The archive includes hidden accounts, removed and superseded entries and owner decisions. Keep these states distinct when analyzing history. The file excludes private provider and authentication data. It cannot restore a connection.
- Cache clearing works offline, covers both modes for this owner on this device and preserves sign-in. Opening connected views online rebuilds copies.
- **Permanent deletion revokes access to every connected Item in the displayed environment and erases its financial data.** Review requires an email sign-in within ten minutes. Review alone makes no financial changes. Confirm only after checking the scope and saving any desired export. Sign-in, profile, shared categories and the other environment remain. See [interrupted deletion](docs/recovery.md#interrupted-deletion) for recovery and retention limits.

### Local validation

Use a disposable local stack and [run the checks](#run-the-checks). Use Sandbox only for an end-to-end disconnection exercise. Sign in again, review the Sandbox institutions and confirm only if all of them are disposable. Verify an empty connected view after signing back in. Never create a Production Item for testing.

## Iteration 11 setup

### Hosted upgrade from Iteration 10

1. Verify the linked project and preview migrations with Node 24 from the repository root.

   ```sh
   npx --yes supabase@3.5.0 db push --remote --dry-run
   ```

   Expect `20261227000600_scheduled_reconciliation.sql` and `20261227000700_sync_diagnostics.sql`. If the three recurring migrations are also pending, complete the [Iteration 10 rollout](#iteration-10-setup) including the authenticated `recurring-actions` function. Review the combined preview before applying anything. A push applies all pending migrations.

2. After approval for the hosted update, apply the reviewed migrations.

   ```sh
   npx --yes supabase@3.5.0 db push --remote
   ```

   The migration schedules reconciliation automatically. Keep `PLAID_PRODUCTION_LINKING_ENABLED=false`. Iteration 11 requires no new secrets, Plaid products, Link sessions, worker deployments or cursor resets.

3. Rebuild the bundled iPhone Release with the new SQLite and NetInfo native modules. Connect and unlock the paired phone and follow the [installation guide](#install-the-independent-iphone-release).

   ```sh
   npm ci --prefix mobile
   node scripts/install-iphone.mjs
   ```

4. Open Home while online. Check **Settings → Connections & sync**, **Accounts** and **Activity**. Check **Offline copies** for saved timestamps. If a view is still loading, use **Refresh status** after the first reads finish. In airplane mode, quit and reopen with the same restorable session. Check saved timestamps, transaction details and read-only controls. Turn airplane mode off and confirm the screens refresh. Use the existing Chase connection without making test edits.

### Offline behavior

- The iPhone saves encrypted copies of connected data, separated by project, owner and environment. Signing out clears that owner's copies and device key. Sign-in and edits require connectivity. The app has no offline write queue.
- Home, current budget and categories, accounts, holdings, the upcoming summary and sync status refresh in the background. The connected ledger saves up to the latest 5,000 visible transactions within 90 profile-local days, including pending entries. Older history requires a connection. Additional charts, month reports, schedules and activity pages are saved as viewed, within retention limits. Category totals come from Supabase and can cover more history than the saved list.
- **Saved on this device** shows the last successful fetch for a view. The institution sync, balance observation and device fetch can have different dates. A cached forecast describes the window at the time it was saved.
- **Refresh status** reads the latest server diagnostics. It never initiates a bank refresh. A login warning pauses imports until [renewal on the Mac](docs/chase.md#renew-chase-access). A consent warning allows imports to continue while renewal is pending.

### Local validation

Use a disposable local Supabase database and the [local checks](#run-the-checks). The migration installs the hourly `reconcile-items` job at minute 17. The job queues eligible streams after 24 hours without success. It uses the configured worker environment and preserves pending requests, backoff and leases. The existing minute workers perform synchronization. Run automated checks with synthetic data. Provider experiments belong in Sandbox.

## Iteration 10 setup

### Hosted upgrade from Iteration 9

1. From the repository root with Node 24, verify the linked Supabase project and preview the changes.

   ```sh
   npx --yes supabase@3.5.0 db push --remote --dry-run
   ```

   Expect only `20261227000300_recurring_streams.sql`, `20261227000400_recurring_detection.sql` and `20261227000500_recurring_actions.sql`. Review any additional pending migrations separately.

2. After approval for the hosted update, apply the migrations and deploy the authenticated function.

   ```sh
   npx --yes supabase@3.5.0 db push --remote
   npx --yes supabase@3.5.0 functions deploy recurring-actions
   ```

   The detection migration backfills classified history automatically. Keep `PLAID_PRODUCTION_LINKING_ENABLED=false`. No new secrets, Plaid product, reauthorization, cursor reset, worker deployment or scheduled job is required.

3. Connect and unlock the paired iPhone. Run `node scripts/install-iphone.mjs` to update the [independent Release](#install-the-independent-iphone-release) in place. There are no new native dependencies.

4. Open **Home → Upcoming → View recurring → Needs review**. Check the account, dates, amounts and matched transactions. Confirm only schedules you actually want to see. Production edits persist. The first forecast can be empty until you confirm a schedule with a payment or deposit due within 30 days.

### Using recurring activity

- Review suggestions for subscriptions, bills, rent, paychecks and outgoing transfers. The detector uses original merchant or description, account, currency, direction, timing and amounts. Short histories, changing descriptions and irregular amounts can leave a schedule undetected. Open an eligible posted entry under **Activity → Set up recurring activity** to create one manually.
- **Confirmed** lists your schedules. Open one to change its display name or frequency, dismiss it or exclude an individual match. Save schedule changes before confirming. **Dismissed → Restore for review** brings back a rejected schedule. Open a history row to inspect the connected transaction.
- Home shows up to five estimates. **Upcoming** lists the next 30 calendar days in the profile timezone. Amounts use the median of up to three recent posted matches. Pending activity matching the account, currency, original name, exact amount and expected date within three days marks the existing estimate pending. Missed schedules stop projecting after a three-day grace period until another match arrives.
- Estimates never create payments or change spending, savings, budgets or net worth. Excluding an occurrence from a schedule leaves budget inclusion unchanged. Card payments and transfers appear only as outgoing transfers.

### Local validation

On an existing disposable local Iteration 9 stack, apply `npx --yes supabase@3.5.0 migration up --local` and restart the local Edge Functions server. Use [the local checks](#run-the-checks) with synthetic data and Sandbox for provider experiments. No Production account is required for automated tests.

## Iteration 9 setup

History starts when the migrations run. The first snapshot uses the latest known balances. Older transactions cannot reliably reconstruct past balances. A line appears once two dates have balances. The server records quiet days even with the phone closed. An unchanged value may have an older observation date.

### Hosted upgrade from Iteration 8

1. Use Node 24 in the repository root. Verify the linked Supabase project and preview the migrations.

   ```sh
   npx --yes supabase@3.5.0 db push --remote --dry-run
   ```

   Expect only `20261227000100_balance_snapshots.sql` and `20261227000200_net_worth_history.sql`. Review any other pending changes separately.

2. After approval for the hosted update, apply both migrations before deploying the worker. The previous worker can continue running during the upgrade.

   ```sh
   npx --yes supabase@3.5.0 db push --remote
   npx --yes supabase@3.5.0 functions deploy sync-transactions
   ```

   Keep `PLAID_PRODUCTION_LINKING_ENABLED=false`. The existing credentials, Item and cursor stay in place. No additional Plaid product, reauthorization or manual Cron configuration is required.

3. Connect and unlock the paired iPhone. The new chart uses a native dependency. Install the updated dependencies and rebuild the [independent Release](#install-the-independent-iphone-release) in place.

   ```sh
   npm ci --prefix mobile
   node scripts/install-iphone.mjs
   ```

4. Compare **Home → Net worth** with **Accounts → Assets** plus the signed liabilities. Check the observation dates and coverage before comparing with the bank. Open a checking or credit account and verify the first snapshot. After another calendar day in the profile timezone, try the range buttons and tap the chart to inspect a date.

### Local validation

On an existing local Iteration 8 stack, run `npx --yes supabase@3.5.0 migration up --local` and restart the local Edge Functions server if necessary. Use only Sandbox for provider testing. The [local test suite](#run-the-checks) uses synthetic multi-day histories, account visibility changes, missing balances and pagination retries. Run resets only against disposable test data.

## Iteration 8 setup

The hosted project has both investment migrations and the four updated Edge Functions. The existing Chase Item continues syncing. **New Production linking stays disabled by default.** The owner must authorize each actual connection separately. Never create live Items for tests.

### Connect Fidelity or Charles Schwab

1. Use Node 24 in the repository root. Choose **one** command for the intended institution. For Fidelity retirement accounts use `node scripts/link.mjs connect --hosted --fidelity`. For Charles Schwab brokerage use `node scripts/link.mjs connect --hosted --schwab`.
2. Enter your hosted owner email. Open the newest Supabase sign-in email on this Mac within five minutes. The terminal waits up to ten minutes for the server switch. Keep it open. If the target is unavailable or reserved, check the connection state before retrying.
3. Only during an explicitly approved connection window, the operator sets `PLAID_PRODUCTION_LINKING_ENABLED` on the hosted project to the intended institution ID and a UTC Unix expiry in seconds, separated by a colon. Use `ins_12` for Fidelity or `ins_11` for Charles Schwab. Both session creation and exchange require a matching window with at most 15 minutes remaining. The old `true` value only covers the first Chase connection. Press Enter after the operator confirms readiness. Check the institution and type `CONNECT FIDELITY` or `CONNECT SCHWAB` when prompted. Select the matching institution in the browser. Do not choose similarly named banks or the separate Schwab Retirement Plan Center. Complete authentication directly with the institution and choose all intended investment accounts for that login together.
4. Keep Terminal open. The operator restores the switch to `false` as soon as the encrypted Item is saved, or immediately if the attempt stops or becomes uncertain. The utility cannot change the switch. Do not start another session while an exchange is unresolved. Do not share browser URLs, passwords or login codes.
5. On the updated iPhone open **Accounts**. Allow several minutes for the first holdings and activity imports. Confirm the expected accounts before adding another institution. Use `node scripts/link.mjs reauth --hosted` for repairs, select the existing connection and confirm its displayed name. Repairs need no new linking window.

### Local investment test

1. Use Node 24, your [local Supabase owner](#run-supabase-locally) and the [Sandbox environment settings](#connect-a-plaid-sandbox-institution). Preserve the existing encryption key. Apply the migration to the running local stack and restart it to load the new worker configuration. Default stop preserves the local database.

   ```sh
   npx --yes supabase@3.5.0 migration up --local
   npx --yes supabase@3.5.0 stop
   npx --yes supabase@3.5.0 start
   node scripts/link.mjs connect --investments
   ```

2. Sign in with the local owner email and Mailpit code. Use **only Sandbox credentials** in the browser. Select a previously unlinked institution supporting Investments. Try a simulated Fidelity retirement account or Charles Schwab brokerage account where available. A [custom Sandbox user](https://plaid.com/docs/investments/#testing-investments) with a 401(k) and brokerage account also works. The existing duplicate-institution protection still applies. Reauthentication preserves the original product.
3. Run the [local iPhone build](#run-the-iphone-app-locally) against the same stack. After discovery, allow a few minutes for the two imports. Open **Accounts** and tap the retirement or investment account. Check market values, fractional units, optional cost basis and older activity. **Reload account** reads Supabase. Holdings and activity show separate sync times.
4. For automatic updates, configure the [Sandbox webhook](#receive-sandbox-webhooks). Initial import and a single delayed history check also work without a tunnel. A local administrator can retry a specific Item with `select private.queue_sandbox_sync('ITEM_UUID'::uuid);` using the internal UUID below. Renew expired access with `node scripts/link.mjs reauth` and select the existing connection.

```sql
select q.item_id, q.stream, q.last_success, q.requested, q.last_error, q.failures
from private.investment_queue q join private.plaid_items i on i.id=q.item_id
where i.environment='sandbox';

select stream, status, pages, added, modified, removed, error_code, finished_at
from private.sync_runs where stream in ('holdings','activity')
order by started_at desc limit 10;
```

If account mapping fails, check discovery and renew the original Item. A failed import retains the previous data. A complete holdings response can remove sold positions. Investment activity has its own history and is excluded from monthly budgets.

### Hosted deployment boundary

For a **separate hosted Sandbox** project current through Iteration 7, review and apply `20261226000400_investments.sql` and `20261226000500_investment_connections.sql` through the normal Supabase migration process. Deploy `sync-investments`, `sync-transactions` (also handles Hosted Link discovery), `plaid-webhook` and `create-link-token` with the checked-in settings. The investment worker derives its destination from the existing transaction worker configuration. Use `node scripts/link.mjs connect --investments --hosted` only with that Sandbox project.

The Production database allows one claim and one Item per owner for each approved institution. The server checks Fidelity and Charles Schwab against the intended institution before exchange and during discovery. Institution registration does not guarantee coverage of each particular account. See [Plaid Investments coverage](https://plaid.com/docs/investments/#investments-institution-coverage).

## Iteration 7 setup

### Existing Chase installation

Apply the backend update before installing the iPhone build. The migration automatically calculates historical totals from the classified ledger. Keep the existing secrets, transaction cursor, worker and `PLAID_PRODUCTION_LINKING_ENABLED=false`. No manual backfill, new Plaid product or Chase authorization is needed for a project current through Iteration 6.

1. Once the hosted update is authorized, use Node 24 at the repository root. Check that the linked project is the intended hosted project. Preview the migration.

   ```sh
   npx --yes supabase@3.5.0 db push --remote --dry-run
   ```

   Expect only `20261226000300_budgeting.sql`. Review any other pending changes before proceeding.

2. Apply the migration, then deploy both authenticated functions to the same project.

   ```sh
   npx --yes supabase@3.5.0 db push --remote
   npx --yes supabase@3.5.0 functions deploy budget-actions
   npx --yes supabase@3.5.0 functions deploy ledger-actions
   ```

3. Connect and unlock the existing iPhone. With the existing Release configuration and signing team, run `node scripts/install-iphone.mjs` for an [in-place install](#install-the-independent-iphone-release).
4. Compare **Home → This month** with **Budget** for the same month. Open an unbudgeted category and compare its posted and pending totals with the contributing rows. Use **Create budget** to enter your intended targets. All saved edits on this phone affect the hosted data.

### Local Sandbox

With the local stack running, apply `npx --yes supabase@3.5.0 migration up --local`. Restart the stack with the default `stop` and `start` commands in [local Sandbox upgrade](#optional-local-sandbox-upgrade) to load the new function configuration. Older imports that predate classification also need the [Iteration 6 backfill](#iteration-6-setup). Use a disposable local database for the full test suite. Some linking tests assume an empty initial database.

### Monthly budgeting

- The current month follows the profile timezone. The ledger date assigns each transaction to a calendar month. Totals use the profile currency and active, visible connected accounts in the selected environment.
- Use **Create budget** or **Edit budget** to allocate targets to Fixed, Flexible or Goals. **Copy previous month** is available when the previous month has a plan and the selected month is empty of targets. There is no automatic rollover. Deleting a budget preserves all transactions.
- Posted income less net posted spending gives savings. The savings rate is unavailable when income is zero or negative. Unallocated budget is posted income less all targets. Pending expenses count toward commitments and remaining amounts. Positive expenses reduce spending in their recorded category.
- **Unbudgeted** includes spending without a target. Tap a category to open contributing transactions. Use **Exclude from budget and savings** on a connected transaction to omit it from totals. To restore it, open **Activity** and turn the switch off.
- Saving requires a connection. If a save fails, retry with the draft intact or cancel to reload the current version. Budget targets never change during transaction synchronization.

## Iteration 6 setup

The existing Production project already has the Iteration 6 migrations, Edge Function and initial historical backfill. For the current build, follow [Iteration 7 setup](#iteration-7-setup).

The connected screens require both new migrations and the authenticated `ledger-actions` Edge Function. Existing installations need no new secrets, Plaid products, bank authorization or cursor reset. The original worker calls the updated database function automatically.

### Optional local Sandbox upgrade

The simulator uses local Supabase Auth. Choose an existing user in [local Studio](http://127.0.0.1:54323/project/default/auth/users) and open [Mailpit](http://127.0.0.1:54324) in simulator Safari for the sign-in link. The installed iPhone Release uses your hosted account and normal email inbox.

1. With Docker running and Node set to the version in `.nvmrc`, use the following commands from the repository root. The default stop preserves the local database. A restart loads the new function configuration.

   ```sh
   npx --yes supabase@3.5.0 stop
   npx --yes supabase@3.5.0 start
   npx --yes supabase@3.5.0 migration up --local
   ```

2. For existing imports, run [backfill_ledger.sql](supabase/snippets/backfill_ledger.sql) in local Studio's SQL editor. It processes the worker's configured environment in batches of 250 within one transaction. It is safe to repeat. The final count for `missing_category` should be zero. Unclassified entries can still need manual review. A new import is classified during sync.
3. Run the app against local Supabase. Open **Activity**, save a note and a category, refresh and reopen the entry. Choose **Automatic** to clear an override. Create a rule from an entry, change its priority and disable it. Check **Needs review** for a suggested transfer and confirm or reject it. Verify that edits survive a subsequent Sandbox sync.

### Existing hosted installation

After local migration checks and authorization to update the hosted project, verify the linked project reference. Preview the migrations with `npx --yes supabase@3.5.0 db push --remote --dry-run`. The CLI defaults to the local database. For a project current through Iteration 5.1, expect `20261226000100_financial_intelligence.sql`, `20261226000200_ledger_actions.sql` and `20261226000300_budgeting.sql`. Review any other pending changes separately.

```sh
npx --yes supabase@3.5.0 db push --remote
npx --yes supabase@3.5.0 functions deploy ledger-actions
npx --yes supabase@3.5.0 functions deploy budget-actions
```

Run [backfill_ledger.sql](supabase/snippets/backfill_ledger.sql) in the intended hosted SQL editor and check the counts. Leave the worker environment, encryption key and disabled Production linking switch unchanged. Use the [existing in-place installation](#install-the-independent-iphone-release) to bundle the new mobile code. Do not reset the hosted database or reconnect Chase.

### How the connected ledger works

- Category rules match original merchant, description or account. Matching ignores case and repeated whitespace. Lower priority numbers win, then creation time and ID. Legacy rules include history. New payment rules default to future imports with an optional historical preview. A manual category wins until cleared.
- Category and cashflow are independent. A positive expense represents a refund. Unclear transactions can be reviewed and assigned a type manually.
- Only posted entries can be paired. Equal and opposite amounts in the same currency, on distinct owned accounts, within three calendar days can be suggested. Automatic links also require unique matches and corroborating evidence. A clear card payment can stand alone. Unlinking leaves both sides marked as transfers until edited.
- Saving requires a connection. If a sync or another edit changed the entry, refresh before trying again. A replacement posting inherits pending edits once. A split posting with multiple candidates leaves edits on the original record for safety.

## Run Supabase locally

Install the Node.js version in `.nvmrc` and start a Docker-compatible container runtime. From the repository root, run:

```sh
npx --yes supabase@3.5.0 start
npx --yes supabase@3.5.0 status
```

If you already have an Iteration 0 stack running, stop and restart it to load the Auth settings, then run `npx --yes supabase@3.5.0 migration up` to apply any pending local migrations.

Open local Studio and go to **Authentication → Users**. Add a user with an email address you can recognize and mark the address confirmed. If Studio requires a password to create the user, use a randomly generated one. The app signs in using links. Public registration is disabled. Supabase creates the owner's profile and default categories automatically.

Local sign-in uses Mailpit and requires no hosted Supabase project or Plaid credentials.

## Run the iPhone app locally

Copy `mobile/.env.example` to `mobile/.env.local`. Set `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` to the local publishable key shown by `supabase status`. Use the publishable key in the app. Server credentials belong on the server.

Run an iOS app build so the `personalfinance://auth-callback` scheme is registered. Install Xcode and an iOS simulator runtime first.

```sh
cd mobile
npm ci
npx expo run:ios
```

For a physical iPhone, connect it to the same network as the Mac, set `EXPO_PUBLIC_SUPABASE_URL` to the Mac’s LAN IP on port `54321`, and run `npx expo run:ios --device`. Xcode may ask you to select a signing team. Expo Go cannot register this app's callback scheme.

On the sign-in screen, enter the owner's email and request a link. Open the message in Mailpit (local port `54324`) and open the link in the simulator or on the iPhone that requested it. If iOS asks to open Finly, tap **Open**. For a physical iPhone, open Mailpit using the Mac's LAN IP and replace the loopback host in the verification link with the Mac's LAN IP if needed. Keep the link's path and query intact.

After sign-in, check **Home**, **Activity** and **Accounts**. A fresh local account has no financial records. Start the local functions for connected reads. After a Sandbox import, open a transaction, edit its note and confirm the saved value survives a relaunch. Use **Settings → Sign out** to return to sign-in.

## Connect a Plaid Sandbox institution

1. Apply pending local migrations with `npx --yes supabase@3.5.0 migration up --local`.
2. If `supabase/functions/.env` is missing, copy it from `supabase/functions/.env.example`. Fill in `PLAID_CLIENT_ID` and `PLAID_SECRET` from the Plaid Dashboard's Sandbox credentials. If `PLAID_ITEM_ENCRYPTION_KEY` is empty, generate a key with `openssl rand -base64 32` and set it there. Retain the key for as long as the linked Items are in use. Keep this file in the server workspace.
3. Keep `PLAID_ENV=sandbox` and `PLAID_PRODUCTION_LINKING_ENABLED=false`. Restart the local stack once with `npx --yes supabase@3.5.0 stop` then `npx --yes supabase@3.5.0 start` to load the email template and server secrets. Default stop preserves the local database. Keep the Mac configuration in `mobile/.env.local` pointed at `http://127.0.0.1:54321`. Use an environment override for a physical phone on the LAN.
4. In a Mac terminal at the repository root, use Node 24 and run `node scripts/link.mjs connect`. Enter the owner's email and the code from Mailpit on port 54324. For an existing institution run `node scripts/link.mjs reauth` instead. The browser opens automatically. Use **only Plaid test credentials**. Choose First Platypus Bank or Chase for simulated OAuth, use `user_good` and `pass_good`, and follow the Sandbox hints for any code. Finish without saving a phone number.
5. Wait for completion. Reopen **Accounts** and **Activity**. Try `node scripts/link.mjs status` after a terminal interruption. Test cancellation and reauthentication and verify that the Item count remains unchanged. With a webhook configured, verify a signed completion in Studio. Test closing the terminal and finishing in the browser without a webhook in local Sandbox. See [recovery queries](docs/chase.md#recovery-and-verification).

## Install the independent iPhone Release

Use the existing hosted Supabase project for the standalone Release. A loopback or LAN URL would leave the app dependent on your Mac. Only follow [hosted Sandbox setup](docs/chase.md#hosted-sandbox-setup) when provisioning a separate project.

1. Install Xcode with iOS support and CocoaPods. On the Mac select the Node version in `.nvmrc`. In Xcode → Settings → Accounts add your free Apple Account and select your Personal Team. Create an Apple Development certificate under Manage Certificates if needed. Use the 10-character Team ID from Xcode's account/signing details. You can also select the Personal Team for the app target in Xcode and look up the resolved DEVELOPMENT_TEAM build setting.
2. Connect the unlocked phone by USB, trust the Mac, enable Developer Mode in Settings → Privacy & Security and follow the restart prompt. Wait for pairing to finish in Xcode's Devices and Simulators or Device Hub. Copy the physical phone's Identifier (UDID). Keep the same team and bundle ID `com.pranav-j4.personal-finance` for every install.
3. From the repository root run `cp -n mobile/.env.release.example mobile/.env.release.local`. Fill in the hosted project URL, its **publishable** key, `IOS_TEAM_ID` and `IOS_DEVICE_UDID`. Never put privileged credentials in mobile files. Then run the following.

```sh
(cd mobile && npm ci)
node scripts/install-iphone.mjs
```

4. Allow Xcode to register the device and manage profiles. If signing fails, open `mobile/ios/PersonalFinance.xcworkspace`, select the app target → Signing & Capabilities → Automatically manage signing and the same Personal Team. Remove a stale Associated Domains capability if present from an older generated project. Fix signing before retrying. If iOS asks, trust the developer under Settings → General → VPN & Device Management.
5. Launch the app directly from the Home Screen. Open the sign-in email link on that iPhone. Shut down Metro and the Mac, switch to cellular, force-quit, reopen and check Accounts. The Release embeds its JavaScript and needs no Expo Go or development server. Network access to hosted Supabase remains necessary for sign-in and fresh data. There is no PWA in this release.

### Hosted sign-in

Use the owner's existing email address on both devices. A dedicated Gmail account sends the links through [Supabase custom SMTP](docs/chase.md#hosted-sign-in-and-email-delivery). The hosted project allows **60 emails per hour** across devices with **60 seconds between requests** for the same user.

Open each link on the device that requested it. On the Mac, keep Terminal open and click the newest link within five minutes. Both `connect` and `reauth` check status after sign-in. A separate `status --hosted` requests another email. If delivery fails, check the [email settings and Auth logs](docs/chase.md#hosted-sign-in-and-email-delivery) before retrying.

## Weekly renewal and wireless installation

[Apple Personal Team provisioning](https://developer.apple.com/help/account/basics/about-your-developer-account/) expires after seven days. Set a reminder around day six. Unlock the paired iPhone and rerun this command from the repository root.

```sh
node scripts/install-iphone.mjs
```

The installer rebuilds Release with automatic development signing, checks the embedded bundle, prints the profile expiry and installs in place. Xcode can reuse a valid profile. Verify the printed expiry actually advances. If it does not, check the account and automatic signing in Xcode and repeat when renewal is available or after expiry. Keep the existing app installed. Team, bundle ID, device or project changes may require signing in again. Reinstalling over the same app normally retains its container and keychain access. Never uninstall as a renewal step.

For wireless installation, pair over USB first. Enable **Connect via network** if Xcode offers it. On the same Wi-Fi network unplug the cable and confirm the phone is still a connected run destination in Xcode and listed by `xcrun devicectl list devices`. Use the same command. If discovery fails, reconnect by USB. The Mac is needed for installation and browser authorization. Hosted sync continues when the phone profile expires.

## Synchronize Sandbox transactions

The local stack runs the transaction worker once a minute when work is pending. Account discovery queues the initial import. The migration also queues previously discovered Items. After upgrading, restart the stack to load the new routes and apply pending migrations with `npx --yes supabase@3.5.0 migration up --local`. Keep the existing encryption key. No relink or database reset is needed.

The first import works without a webhook URL. If Plaid has no history ready yet, the first successful run can have zero rows and no cursor. Configure webhooks for subsequent updates or manually queue another run when testing locally.

### Receive Sandbox webhooks

1. Set up a public HTTPS callback that forwards only `POST /functions/v1/plaid-webhook` to `http://127.0.0.1:54321/functions/v1/plaid-webhook`. Preserve the exact request bytes and the `Plaid-Verification` header. Keep the other Supabase routes private and disable request recording on the tunnel.
2. In `supabase/functions/.env`, set `PLAID_WEBHOOK_URL=https://your-host.example/functions/v1/plaid-webhook` using your actual host. Do not put credentials or query parameters in the URL.
3. Reload the functions with `npx --yes supabase@3.5.0 stop` followed by `npx --yes supabase@3.5.0 start` from the project root.
4. In local Studio's SQL editor, run `select private.queue_sandbox_sync();` to register the URL for existing Items and fetch updates. Repeat after changing the URL. Newly linked Items use the configured URL automatically.
5. Keep the stack and HTTPS callback running. After a Sandbox transaction update, check for a new `last_webhook_at` and a successful run with reason `webhook`. Signed Sandbox transaction notifications queue imports. Link completion and Item health events update connection state separately.

### Check and retry a sync

Use the local Studio SQL editor as an administrator. These queries omit credentials, transaction details and cursor values.

```sql
select transactions_initialized, transactions_cursor is not null as has_cursor,
       registered_webhook is not null as callback_registered,
       last_transactions_sync_at, last_webhook_at, sync_requested, last_error_code
from private.plaid_items;

select reason, status, started_at, finished_at, pages, added, modified, removed, error_code
from private.sync_runs order by started_at desc limit 10;

select count(*) as transactions, count(*) filter (where removed_at is not null) as removed
from public.transactions where provider = 'plaid_sandbox';
```

Run `select private.queue_sandbox_sync();` to request another import. With no new data, the next run should report zero changes. A failed batch leaves the cursor and ledger intact. Retries back off from one minute to 64 minutes. For `token_unavailable`, check the original encryption key. For `lease_expired`, check that the local functions are running. For `write_failed`, verify the Item's account mappings. For `invalid_data`, check the provider adapter against sanitized fixtures. Never paste tokens or raw Plaid responses into logs.

The worker uses a single-use dispatch ticket from Postgres. The scheduled job targets the local Docker gateway at `http://kong:8000/functions/v1/sync-transactions`. The worker reads its environment and destination from private.transaction_worker. See the [hosted setup](docs/chase.md#hosted-sandbox-setup). No daily account polling is enabled.

## Run the checks

From `mobile/` after `npm ci`:

```sh
npm run lint
npm run typecheck
npm test
```

From the repository root against a disposable local Supabase database:

```sh
npx --yes supabase@3.5.0 db reset --no-seed
npx --yes supabase@3.5.0 db lint --level warning --fail-on warning
npx --yes supabase@3.5.0 test db
```

A local reset removes local rows, including the test owner. Create the owner again afterward. CI runs the mobile and database checks on pushes to `main` and on pull requests.

Run the Edge Function checks from the repository root with Deno 2. The tests use simulated Plaid and Supabase responses and a generated webhook signing key.

```sh
node --test scripts/tools.test.mjs
deno check supabase/functions/*/index.ts
deno test --allow-env supabase/functions/_shared/*.test.ts
```

When finished with local Supabase, run `npx --yes supabase@3.5.0 stop`.

## Hosted Supabase

For a new hosted project, follow the [setup guide](docs/chase.md#hosted-sandbox-setup) and configure [email delivery and sign-in redirects](docs/chase.md#hosted-sign-in-and-email-delivery). The app uses the project URL and publishable key.

See [the architecture roadmap](docs/architecture.md#44-initial-implementation-roadmap) for project scope.
