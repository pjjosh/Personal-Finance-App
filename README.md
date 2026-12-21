# Personal Finance App

A private iPhone app for tracking accounts and net worth. After owner sign-in, the five tabs show fictional Chase, Fidelity, and Charles Schwab activity. Transaction edits update the sample screens for the current session. The Accounts tab can also discover accounts at a Plaid Sandbox institution. Supabase imports the linked Sandbox transactions in the background. The Transactions tab still shows sample data.

## Run Supabase locally

Install the Node.js version in `.nvmrc` and start a Docker-compatible container runtime. From the repository root, run:

```sh
npx --yes supabase@3.5.0 start
npx --yes supabase@3.5.0 status
```

If you already have an Iteration 0 stack running, stop and restart it to load the Auth settings, then run `npx --yes supabase@3.5.0 migration up` to apply any pending local migrations.

Open local Studio and go to **Authentication → Users**. Add a user with an email address you can recognize and mark the address confirmed. If Studio requires a password to create the user, use a randomly generated one. The app signs in using links. Public registration is disabled. Supabase creates the owner's profile and default categories automatically.

Local sign-in and sample screens use Mailpit and require no hosted Supabase project or Plaid credentials.

## Run the iPhone app

Copy `mobile/.env.example` to `mobile/.env.local`. Set `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` to the local publishable key shown by `supabase status`. Use the publishable key in the app. Server credentials belong on the server.

Run an iOS app build so the `personalfinance://auth-callback` scheme is registered. Install Xcode and an iOS simulator runtime first.

```sh
cd mobile
npm ci
npx expo run:ios
```

For a physical iPhone, connect it to the same network as the Mac, set `EXPO_PUBLIC_SUPABASE_URL` to the Mac’s LAN IP on port `54321`, and run `npx expo run:ios --device`. Xcode may ask you to select a signing team. Expo Go cannot register this app's callback scheme.

On the sign-in screen, enter the owner's email and request a link. Open the message in Mailpit (local port `54324`) and open the link in the simulator or on the iPhone that requested it. If iOS asks to open Personal Finance, tap **Open**. For a physical iPhone, open Mailpit using the Mac's LAN IP and replace the loopback host in the verification link with the Mac's LAN IP if needed. Keep the link's path and query intact.

After sign-in, open a sample account from **Home** or a category from **Budget**. Try editing a sample transaction and check the updated feed and budget. Relaunch the app to check that the session persists and the sample transaction resets, then use **Settings → Sign out** to return to sign-in.

## Connect a Plaid Sandbox institution

1. Apply pending local migrations with `npx --yes supabase@3.5.0 migration up --local`.
2. If `supabase/functions/.env` is missing, copy it from `supabase/functions/.env.example`. Fill in `PLAID_CLIENT_ID` and `PLAID_SECRET` from the Plaid Dashboard's Sandbox credentials. If `PLAID_ITEM_ENCRYPTION_KEY` is empty, generate a key with `openssl rand -base64 32` and set it there. Retain the key for as long as the linked Items are in use. Keep this file in the server workspace.
3. From the repository root, run `npx --yes supabase@3.5.0 start` to start the local stack, including the Edge Functions. If the stack was already running when you edited `supabase/functions/.env`, run `npx --yes supabase@3.5.0 stop` first to reload the server secrets on startup. The default stop command preserves local data. Rebuild the iOS app with `npx expo run:ios` from `mobile/` so the native Plaid Link SDK is included.
4. Sign in and open **Accounts → Connect Sandbox institution → Open Plaid Link**. Choose **First Platypus Bank** and use Plaid's test username `user_good` and password `pass_good`. After Link closes, check **Sandbox connections** for the discovered accounts and balances. Relaunch the app and open **Accounts** again to verify that the discovered records reload from Supabase. This flow uses a non-OAuth Sandbox institution and initial account discovery.

## Synchronize Sandbox transactions

The local stack runs the transaction worker once a minute when work is pending. Account discovery queues the initial import. The migration also queues previously discovered Items. After upgrading, restart the stack to load the new routes and apply pending migrations with `npx --yes supabase@3.5.0 migration up --local`. Keep the existing encryption key. No relink or database reset is needed.

The first import works without a webhook URL. If Plaid has no history ready yet, the first successful run can have zero rows and no cursor. Configure webhooks for subsequent updates or manually queue another run when testing locally.

### Receive Sandbox webhooks

1. Set up a public HTTPS callback that forwards only `POST /functions/v1/plaid-webhook` to `http://127.0.0.1:54321/functions/v1/plaid-webhook`. Preserve the exact request bytes and the `Plaid-Verification` header. Keep the other Supabase routes private and disable request recording on the tunnel.
2. In `supabase/functions/.env`, set `PLAID_WEBHOOK_URL=https://your-host.example/functions/v1/plaid-webhook` using your actual host. Do not put credentials or query parameters in the URL.
3. Reload the functions with `npx --yes supabase@3.5.0 stop` followed by `npx --yes supabase@3.5.0 start` from the project root.
4. In local Studio's SQL editor, run `select private.queue_sandbox_sync();` to register the URL for existing Items and fetch updates. Repeat after changing the URL. Newly linked Items use the configured URL automatically.
5. Keep the stack and HTTPS callback running. After a Sandbox transaction update, check for a new `last_webhook_at` and a successful run with reason `webhook`. Only signed Sandbox `TRANSACTIONS / SYNC_UPDATES_AVAILABLE` events request work. Other events, including webhook registration acknowledgements, do not trigger an import.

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

The worker uses a single-use dispatch ticket from Postgres. The scheduled job targets the local Docker gateway at `http://kong:8000/functions/v1/sync-transactions`. A hosted development stack would need its own worker URL in the cron job. No daily account polling is enabled.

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
deno check supabase/functions/*/index.ts
deno test --allow-env supabase/functions/_shared/*.test.ts
```

When finished with local Supabase, run `npx --yes supabase@3.5.0 stop`.

## Hosted Supabase

For a hosted owner sign-in, apply the migrations to the intended Supabase project. In its Auth settings, disable public and anonymous signup, configure email delivery, and allow `personalfinance://auth-callback` as a redirect URL. Create and confirm the owner user in Authentication, then set the project's URL and publishable key in the app environment.

See [the architecture roadmap](docs/architecture.md#44-initial-implementation-roadmap) for project scope.
