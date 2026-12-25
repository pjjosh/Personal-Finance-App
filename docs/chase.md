# Hosted Link and the Chase activation gate

Iteration 5.1 keeps the iPhone native. The Mac opens a short-lived [Hosted Link](https://plaid.com/docs/link/hosted-link/) in the default desktop browser. Plaid handles OAuth. There is no web server, associated domain, callback site, paid signing account or Plaid SMS delivery to provision.

## Before using real data

Keep development in Sandbox. [Plaid Trial](https://plaid.com/docs/account/billing/) includes Transactions and caps Production at **10 Items over the life of the Trial**. Removal does not restore capacity. Hosted Link supports Transactions and [update mode](https://plaid.com/docs/link/update-mode/). Review the actual plan, remaining allowance, OAuth eligibility, app registration and Chase access in the Plaid Dashboard. A simulated Chase login only proves the generic Sandbox OAuth flow. Fidelity and Schwab ingestion are outside this release.

Use one dedicated Supabase project on the free tier. Local development needs no hosted resources. The [free tier](https://supabase.com/pricing) has usage limits and can pause inactive projects. Hosted synchronization runs independently of either device while that project and the Plaid connection are active. There is no uptime guarantee.

## Hosted Sandbox setup

1. Keep public and anonymous signup disabled. Create a confirmed owner in Supabase Auth. Allow the redirect `personalfinance://auth-callback`. Use the contents of [magic_link.html](../supabase/templates/magic_link.html) for the Magic Link email template. The iPhone opens the link. The Mac uses the numeric code. Use each email once and only on the requesting device. [Default Supabase email delivery](https://supabase.com/docs/guides/auth/auth-smtp) is restricted to team addresses and currently limited to two emails an hour. Use the project owner's address.
2. Keep the private schema outside the Data API. In a project with preexisting data, check which environment owns the Items before making any changes. Do not switch a live project to Sandbox. From the repository root, authenticate the CLI, verify the project reference and review the dry run before pushing migrations. Never reset a hosted database.

```sh
npx --yes supabase@3.5.0 link --project-ref PROJECT_REF
npx --yes supabase@3.5.0 db push --dry-run
npx --yes supabase@3.5.0 db push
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

4. Deploy all four functions, including the replacement for the old exchange endpoint. Keep the checked-in verification settings. Only Plaid-signed requests and time-limited database dispatches can reach their respective handlers.

```sh
npx --yes supabase@3.5.0 functions deploy exchange-public-token
npx --yes supabase@3.5.0 functions deploy sync-transactions
npx --yes supabase@3.5.0 functions deploy plaid-webhook
npx --yes supabase@3.5.0 functions deploy create-link-token
```

5. In the hosted SQL editor, set the worker URL to the same project's address. This is a configuration row. Both jobs must be active. No service key belongs in Cron.

```sql
update private.transaction_worker
set worker_url='https://PROJECT_REF.supabase.co/functions/v1/sync-transactions'
where singleton and environment='sandbox';

select jobname,active,schedule from cron.job
where jobname in ('transaction-worker','hosted-link-worker');
```

6. Configure [the Release environment](../README.md#install-the-independent-iphone-release). Use `node scripts/link.mjs status --hosted`, then `node scripts/link.mjs connect --hosted` within your email quota. Follow the [Sandbox checks](../README.md#connect-a-plaid-sandbox-institution). Check Accounts on cellular with the Mac offline and confirm server-side sync in Studio. The two devices can have independent sessions.

## Production remains off

Stop after Sandbox. **Explicit owner approval is required before switching environments or creating a real Item.** Do not run a Production test to check eligibility.

For a future approved transition, ensure no pending Sandbox sessions remain. Retain the encryption key, owner UUID and hosted URLs. Set the hosted environment and private worker environment to `production` together using the correct Production secret. Keep `PLAID_PRODUCTION_LINKING_ENABLED=false` and verify the worker URL, owner and disabled status. The scheduler processes one environment per project. Previous Sandbox records remain separate.

Only with separate activation approval, enable new linking briefly and run `node scripts/link.mjs connect --hosted`. Confirm the real account prompt, select **Chase only**, and authorize all intended accounts under that login together. The server verifies Chase (`ins_56`) before exchange and again during discovery. The database allows one live claim and Item per owner. Wait for completion, disable new linking and check the initial import. If anything is uncertain, disable new linking and inspect status before any further action. Do not create a second Item to recover.

## Recovery and verification

- Use `node scripts/link.mjs status --hosted` after a terminal interruption. Leave an existing browser open to complete authorization. The server checks once a minute even when the webhook is lost. URLs last 15 minutes. Recovery has an additional 10-minute grace period. A failed URL creation releases its reservation after about two minutes. Never share the URL or copy it into logs.
- For an expired login or consent warning, use `node scripts/link.mjs reauth --hosted`. Select the existing connection if prompted. This works with new connections disabled, updates access in place, refreshes account details and queues sync using the existing cursor. It cannot repair a revoked or deleted Item.
- For local Sandbox, omit `--hosted`. A duplicate bank is rejected before exchange. If the server already saved the Item it retries discovery. A lost exchange response locks the attempt for review. Compare sanitized server status with the Plaid Dashboard. Never clear a reservation, exchange again or remove a live Item based solely on a timeout.
- Check the following in Studio. Investigate a persistent `discovering` state by checking connectivity, access and the original encryption key. Inspect only sanitized errors. A scoped live sync retry after approval is `select private.queue_chase_sync('OWNER_AUTH_UUID'::uuid);`. Pausing Cron or disabling new links leaves existing access intact. Revoke permanent access through [Plaid Portal](https://my.plaid.com/) or Chase. Retain imported history.

```sql
select environment,state,target is not null as repair,outcome,created_at
from private.hosted_links order by created_at desc limit 5;
select environment,attention,discovered_at,transactions_initialized,
       last_transactions_sync_at,last_webhook_at,last_error_code
from private.plaid_items;
```
