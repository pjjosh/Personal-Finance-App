# Hosted Link and the Chase activation gate

Iteration 5.1 keeps the iPhone native. The Mac opens a short-lived [Hosted Link](https://plaid.com/docs/link/hosted-link/) in the default desktop browser. Plaid handles OAuth. The Mac briefly listens on its loopback interface for Supabase sign-in. No public callback site, associated domain, paid signing account or Plaid SMS delivery is required.

## Current deployment

The hosted Edge Functions use `PLAID_ENV=production` and the scheduler uses `private.transaction_worker.environment=production`. The owner verified the initial Chase import on the iPhone. **Keep `PLAID_PRODUCTION_LINKING_ENABLED=false`.** Supabase continues to process signed webhooks and synchronize the existing Item even when both devices are offline. The scheduler processes one environment per project. The app filters connected accounts and transactions by provider, keeping earlier Sandbox records separate.

## Renew Chase access

Use this procedure for a login or consent warning on the existing connection. Leave new linking disabled.

1. From the repository root on the Mac, use the Node version in `.nvmrc` and run `node scripts/link.mjs reauth --hosted`.
2. Enter the owner's email, keep Terminal open and click the newest sign-in link on that Mac within five minutes.
3. Verify `Plaid production`, select the existing connection if prompted and type `REAUTH CHASE`. Renew access directly with Chase in the browser.
4. Wait for completion. Reopen **Accounts → View connected activity** on the iPhone. Update mode reuses the encrypted Item and sync cursor, refreshes account details and queues a sync.

If the Item was revoked or deleted, update mode cannot restore it. Stop and [check the connection state](#recovery-and-verification) before considering a replacement. Never use `connect` to retry an uncertain exchange.

## Hosted sign-in and email delivery

Keep public signup and anonymous sign-in disabled. Use the confirmed owner account for sign-in. In Supabase Auth, set the Site URL to `personalfinance://auth-callback` and allow that URL and `http://127.0.0.1:54287/auth/callback` as exact redirects. Keep the hosted Magic Link template. Open each email on the requesting device. The numeric code template is for the local Mac utility with Mailpit.

The dedicated Gmail account sends sign-in links. It does not need a Supabase user account. To configure or restore delivery, use these settings.

1. Enable two-step verification for the sender and generate a [Google App Password](https://support.google.com/accounts/answer/185833). Enter it only in the Supabase SMTP password field. Keep credentials out of source control, mobile configuration and logs.
2. In Supabase **Authentication → SMTP**, enable [custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp). Use the dedicated address as both sender and username, `Personal Finance` as sender name, and [`smtp.gmail.com` on port `587` with STARTTLS](https://support.google.com/mail/answer/7104828). Set the minimum interval to 60 seconds.
3. In **Authentication → Rate Limits**, verify the [project email limit](https://supabase.com/docs/guides/auth/rate-limits) is **60 per hour**. Mac and iPhone sign-ins share it. Verify delivery with the next intended sign-in.

If mail is missing, check spam and Supabase Auth logs for delivery errors or rate limits. Wait at least 60 seconds between requests. If the hourly quota is exhausted, wait for capacity to return. A separate `status --hosted` also requests an email.

## Before setting up a new project

Keep development in Sandbox. [Plaid Trial](https://plaid.com/docs/account/billing/) includes Transactions and caps Production at **10 Items over the life of the Trial**. Removal does not restore capacity. Hosted Link supports Transactions and [update mode](https://plaid.com/docs/link/update-mode/). Review the actual plan, remaining allowance, OAuth eligibility, app registration and Chase access in the Plaid Dashboard. A simulated Chase login only proves the generic Sandbox OAuth flow. See [Iteration 8](../README.md#iteration-8-setup) for Sandbox investment accounts. For live Fidelity and Schwab connections, follow the [owner connection procedure](../README.md#connect-fidelity-or-charles-schwab).

Use one dedicated Supabase project on the free tier. Local development needs no hosted resources. The [free tier](https://supabase.com/pricing) has usage limits and can pause inactive projects. Hosted synchronization runs independently of either device while that project and the Plaid connection are active. There is no uptime guarantee.

## Hosted Sandbox setup

**For a new project only.** Do not apply these Sandbox settings to the active Production project.

1. Create a confirmed owner in Supabase Auth and configure [hosted sign-in and email delivery](#hosted-sign-in-and-email-delivery).
2. Keep the private schema outside the Data API. In a project with preexisting data, check which environment owns the Items before making any changes. Do not switch a live project to Sandbox. From the repository root, authenticate the CLI, verify the project reference and review the dry run before pushing migrations. Never reset a hosted database.

```sh
npx --yes supabase@3.5.0 link --project-ref PROJECT_REF
npx --yes supabase@3.5.0 db push --remote --dry-run
npx --yes supabase@3.5.0 db push --remote
```

3. Set these values in the hosted Edge Function secrets panel. Keep an existing encryption key. For a new project generate a separate 32-byte random key with `openssl rand -base64 32` and save it in a password manager. Losing the key makes saved tokens unusable.

| Name | Initial value |
| --- | --- |
| PLAID_ENV | sandbox |
| PLAID_PRODUCTION_LINKING_ENABLED | false |
| PLAID_OWNER_ID | Confirmed hosted Auth UUID |
| PLAID_CLIENT_ID | Plaid client ID |
| PLAID_SECRET | Sandbox secret |
| PLAID_ITEM_ENCRYPTION_KEY | Project-specific base64 key |
| PLAID_WEBHOOK_URL | https://PROJECT_REF.supabase.co/functions/v1/plaid-webhook |

4. Deploy the linking and ingestion functions, including the replacement for the old exchange endpoint. Keep the checked-in verification settings. Only Plaid-signed requests and time-limited database dispatches can reach their respective handlers.

```sh
npx --yes supabase@3.5.0 functions deploy exchange-public-token
npx --yes supabase@3.5.0 functions deploy sync-transactions
npx --yes supabase@3.5.0 functions deploy sync-investments
npx --yes supabase@3.5.0 functions deploy plaid-webhook
npx --yes supabase@3.5.0 functions deploy create-link-token
```

5. In the hosted SQL editor, set the worker URL to the same project's address. This is a configuration row. All three jobs must be active. No service key belongs in Cron.

```sql
update private.transaction_worker
set worker_url='https://PROJECT_REF.supabase.co/functions/v1/sync-transactions'
where singleton and environment='sandbox';

select jobname,active,schedule from cron.job
where jobname in ('transaction-worker','hosted-link-worker','investment-worker');
```

6. Configure [the Release environment](../README.md#install-the-independent-iphone-release). For a new connection, run `node scripts/link.mjs connect --hosted` directly. It checks status after sign-in. A separate `status --hosted` command uses another email. Use only [Sandbox credentials](../README.md#connect-a-plaid-sandbox-institution). Run `node scripts/link.mjs reauth --hosted` and verify that the Item count stays unchanged. With the Mac offline, check Accounts on cellular. Confirm server-side sync in Studio. The two devices can have independent sessions.

## First Production activation

The current deployment has completed both stages. For a new deployment, finish Sandbox validation first. Each stage requires separate, explicit owner approval. Never create a real Item for testing.

### Stage 1 — Configure Production

1. Confirm there are no pending Sandbox sessions or syncs. Keep the original encryption key, owner UUID, client ID and hosted URLs. Leave local development in Sandbox.
2. In hosted Edge Function secrets, set `PLAID_ENV=production` and replace `PLAID_SECRET` with the Production secret. Keep `PLAID_PRODUCTION_LINKING_ENABLED=false`. Switch the same project's `private.transaction_worker.environment` to `production` during this change.
3. Verify the owner, callback URLs, worker environment, active jobs and disabled switch. Confirm there is no Production Item or pending claim before proceeding.

### Stage 2 — Link Chase once

1. After activation approval, run `node scripts/link.mjs connect --hosted` with new linking still disabled. Sign in on the Mac. For the first Production connection the utility waits up to ten minutes for you to press Enter.
2. Temporarily set `PLAID_PRODUCTION_LINKING_ENABLED=true` in hosted Edge Function secrets. Press Enter to recheck using the same session. Verify `Plaid production`, type `CONNECT CHASE` and select **Chase only**. Authorize all intended accounts under that login together.
3. Keep the switch on through token exchange. The server checks Chase (`ins_56`) before exchange and again during discovery. The database allows one live Chase claim and Item per owner.
4. **Set the switch back to `false` and verify it** as soon as the encrypted Item is saved. Discovery and synchronization can continue with linking disabled. If the attempt fails, expires or becomes uncertain, disable linking and inspect the session before taking further action. The CLI does not reset this switch automatically. The Hosted Link URL expiry is separate from the switch.
5. Verify the initial sync succeeded, the webhook is registered and the owner can see the expected connected accounts and activity on the iPhone.

## Recovery and verification

- Use `node scripts/link.mjs status --hosted` after a terminal interruption. Leave an existing browser open to complete authorization. The server checks once a minute even when the webhook is lost. URLs last 15 minutes. Recovery has an additional 10-minute grace period. A failed URL creation releases its reservation after about two minutes. Never share the URL or copy it into logs.
- For local Sandbox, omit `--hosted`. A duplicate bank is rejected before exchange. If the server already saved the Item it retries discovery. A lost exchange response locks the attempt for review. Compare sanitized server status with the Plaid Dashboard. Never clear a reservation, exchange again or remove a live Item based solely on a timeout.
- Check the following in Studio. Investigate a persistent `discovering` state by checking connectivity, access and the original encryption key. Inspect only sanitized errors. A scoped live sync retry after approval is `select private.queue_chase_sync('OWNER_AUTH_UUID'::uuid);`. Pausing Cron or disabling new links leaves existing access intact. Revoke permanent access through [Plaid Portal](https://my.plaid.com/) or Chase. Retain imported history.

```sql
select environment,state,target is not null as repair,outcome,created_at
from private.hosted_links order by created_at desc limit 5;
select environment,attention,discovered_at,transactions_initialized,
       registered_webhook is not null as webhook_registered,
       last_transactions_sync_at,last_webhook_at,last_error_code
from private.plaid_items;

select i.environment,r.reason,r.status,r.finished_at,r.error_code
from private.sync_runs r join private.plaid_items i on i.id=r.item_id
where i.environment='production' order by r.started_at desc limit 5;
```
