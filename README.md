# Personal Finance App

**Budget** and the monthly metrics on **Home** use connected transactions. Open **Accounts or Transactions → View connected activity** for synchronized transactions, reviews, category rules and durable edits. The main Transactions feed, sample accounts, net worth, recent and upcoming sample activity remain separate. Connected balances are snapshots taken at discovery. See [Iteration 7 setup](#iteration-7-setup) before installing this build.

**The hosted project synchronizes Chase in Production.** New account linking stays disabled. If Chase requests renewed access, follow [Renew Chase access](docs/chase.md#renew-chase-access) on your Mac. The iPhone and Mac can both be offline while Supabase processes updates.

Use the existing hosted account on the iPhone for manual testing. Edits there persist in Production. Run automated tests and migration checks locally. Use Plaid Sandbox for provider integration experiments. The [hosted Sandbox setup](docs/chase.md#hosted-sandbox-setup) is for a new project only.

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
- **Unbudgeted** includes spending without a target. Tap a category to open contributing transactions. Use **Exclude from budget and savings** on a connected transaction to omit it from totals. To restore it, open **View connected activity** and turn the switch off.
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
3. Run the app against local Supabase. Open **View connected activity**, save a note and a category, refresh and reopen the entry. Choose **Automatic** to clear an override. Create a rule from an entry, change its priority and disable it. Check **Needs review** for a suggested transfer and confirm or reject it. Verify that edits survive a subsequent Sandbox sync.

### Existing hosted installation

After local migration checks and authorization to update the hosted project, verify the linked project reference. Preview the migrations with `npx --yes supabase@3.5.0 db push --remote --dry-run`. The CLI defaults to the local database. For a project current through Iteration 5.1, expect `20261226000100_financial_intelligence.sql`, `20261226000200_ledger_actions.sql` and `20261226000300_budgeting.sql`. Review any other pending changes separately.

```sh
npx --yes supabase@3.5.0 db push --remote
npx --yes supabase@3.5.0 functions deploy ledger-actions
npx --yes supabase@3.5.0 functions deploy budget-actions
```

Run [backfill_ledger.sql](supabase/snippets/backfill_ledger.sql) in the intended hosted SQL editor and check the counts. Leave the worker environment, encryption key and disabled Production linking switch unchanged. Use the [existing in-place installation](#install-the-independent-iphone-release) to bundle the new mobile code. Do not reset the hosted database or reconnect Chase.

### How the connected ledger works

- Category rules match original merchant, description or account. Matching ignores case and repeated whitespace. Lower priority numbers win, then creation time and ID. Changes apply to history. A manual category wins until cleared.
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

Local sign-in and sample screens use Mailpit and require no hosted Supabase project or Plaid credentials.

## Run the iPhone app locally

Copy `mobile/.env.example` to `mobile/.env.local`. Set `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` to the local publishable key shown by `supabase status`. Use the publishable key in the app. Server credentials belong on the server.

Run an iOS app build so the `personalfinance://auth-callback` scheme is registered. Install Xcode and an iOS simulator runtime first.

```sh
cd mobile
npm ci
npx expo run:ios
```

For a physical iPhone, connect it to the same network as the Mac, set `EXPO_PUBLIC_SUPABASE_URL` to the Mac’s LAN IP on port `54321`, and run `npx expo run:ios --device`. Xcode may ask you to select a signing team. Expo Go cannot register this app's callback scheme.

On the sign-in screen, enter the owner's email and request a link. Open the message in Mailpit (local port `54324`) and open the link in the simulator or on the iPhone that requested it. If iOS asks to open Personal Finance, tap **Open**. For a physical iPhone, open Mailpit using the Mac's LAN IP and replace the loopback host in the verification link with the Mac's LAN IP if needed. Keep the link's path and query intact.

After sign-in, open a sample account from **Home**. Try editing a sample transaction and check that the sample feed updates while the connected budget stays unchanged. Relaunch the app to check that the session persists and the sample transaction resets, then use **Settings → Sign out** to return to sign-in.

## Connect a Plaid Sandbox institution

1. Apply pending local migrations with `npx --yes supabase@3.5.0 migration up --local`.
2. If `supabase/functions/.env` is missing, copy it from `supabase/functions/.env.example`. Fill in `PLAID_CLIENT_ID` and `PLAID_SECRET` from the Plaid Dashboard's Sandbox credentials. If `PLAID_ITEM_ENCRYPTION_KEY` is empty, generate a key with `openssl rand -base64 32` and set it there. Retain the key for as long as the linked Items are in use. Keep this file in the server workspace.
3. Keep `PLAID_ENV=sandbox` and `PLAID_PRODUCTION_LINKING_ENABLED=false`. Restart the local stack once with `npx --yes supabase@3.5.0 stop` then `npx --yes supabase@3.5.0 start` to load the email template and server secrets. Default stop preserves the local database. Keep the Mac configuration in `mobile/.env.local` pointed at `http://127.0.0.1:54321`. Use an environment override for a physical phone on the LAN.
4. In a Mac terminal at the repository root, use Node 24 and run `node scripts/link.mjs connect`. Enter the owner's email and the code from Mailpit on port 54324. For an existing institution run `node scripts/link.mjs reauth` instead. The browser opens automatically. Use **only Plaid test credentials**. Choose First Platypus Bank or Chase for simulated OAuth, use `user_good` and `pass_good`, and follow the Sandbox hints for any code. Finish without saving a phone number.
5. Wait for completion. Reopen **Accounts** and **View connected activity**. Try `node scripts/link.mjs status` after a terminal interruption. Test cancellation and reauthentication and verify that the Item count remains unchanged. With a webhook configured, verify a signed completion in Studio. Test closing the terminal and finishing in the browser without a webhook in local Sandbox. See [recovery queries](docs/chase.md#recovery-and-verification).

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
