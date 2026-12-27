# Recovery guide

Keep new Production linking disabled. Check the owner, project and environment before taking action. Never reset the hosted database, create a replacement Item or clear a cursor to diagnose a failure.

## Lost or replacement iPhone

1. Secure the lost device through the owner's device management tools and protect the email inbox used for sign-in. Revoke the affected Supabase sessions. A device with an offline copy may retain it. Server revocation alone cannot erase that device.
2. Follow [iPhone installation](../README.md#install-the-independent-iphone-release) for the replacement device. Sign in with the original email. Re-enable the device lock.
3. Verify the connected institutions, recent entries, an older entry with an edit, budget and balance history. Let the phone rebuild its cache. No Plaid authorization is needed solely because the phone changed.

## Device, signing and sign-in issues

- **Face ID failure.** Retry in the foreground, use the system passcode option, or restore device passcode and biometric enrollment in Settings. A canceled prompt leaves financial screens locked. Signing out clears local copies but preserves the device lock setting.
- **Expired signing.** Use the [in-place renewal procedure](../README.md#weekly-renewal-and-wireless-installation). Keep the app installed and reuse the bundle identifier and team.
- **Expired session.** Request a fresh sign-in email on the iPhone and open the latest link there. Check [delivery and exact redirects](chase.md#hosted-sign-in-and-email-delivery) if the callback fails. A missing device session key requires a new sign-in.
- **Stale or damaged cache.** Choose Settings → Clear local cache, reconnect and open Home and Sync status. Compare saved times with institution sync times. If cleanup fails, retry while the device is unlocked, then sign out and back in. Do not delete server data to fix a cache.

## Institution and worker issues

Check Settings → Sync status first. A successful device refresh only reloads Supabase. For login or consent warnings use [Chase update mode](chase.md#renew-chase-access). For missed notifications inspect the [sanitized connection and worker checks](chase.md#recovery-and-verification). Verify the original webhook, matching environment and scheduled jobs.

```sql
select jobname, active, schedule from cron.job
where jobname in ('transaction-worker','investment-worker','hosted-link-worker',
  'daily-balance-snapshots','reconcile-items','expire-finance-exports');
```

Hourly reconciliation queues eligible idle streams after 24 hours without success. Check backoff and leases before any manual retry. Verify a later successful run, unchanged Item count and preserved transaction edits. Treat login repair and permanent revocation as different operations.

## Interrupted export

Verify sufficient space and connectivity and retry one export at a time. A new export replaces the earlier snapshot for that owner and environment. Reopening the app retries temporary file cleanup. Confirm the intended file exists in the chosen destination. JSON record count should equal the header count. Delete unneeded copies separately.

## Interrupted deletion

If the app reports an active sync, wait for it to finish. Resolve an open or uncertain Hosted Link using the Chase guide. If the confirmation expires, sign out, sign in by email and review again. Confirm **only** if permanent deletion remains intended. A new preview invalidates the old one. A started deletion keeps imports and edits paused. Some institutions may already be disconnected.

A database administrator can inspect progress with this read-only query. Substitute the intended owner UUID and environment in Studio.

```sql
select environment, started_at, cardinality(items) as connections,
       cardinality(revoked) as acknowledged, removing is not null as needs_review
from private.finance_deletions
where user_id = 'OWNER_AUTH_UUID'::uuid and environment = 'production';
```

- A blank start time indicates a preview. If the start time is present and no removal is outstanding, review again on the phone to resume.
- If a removal is outstanding, wait for the request to finish. Compare the affected Item privately with Plaid's records. Never use a timeout or failed decryption as evidence of revocation. Keep the job frozen while the result is ambiguous. Do not expose the encrypted credential, Link token or dispatch tickets.
- After independent verification and explicit owner approval, an administrator may reconcile the **specific** outstanding removal. For confirmed revocation, invoke the service-only `finance_delete` acknowledgment in a controlled database session using that row's owner, environment, session, request and removing UUIDs. For a confirmed still-active Item with no in-flight request, first correct the failure, then clear only that row's `removing` marker and rotate its request UUID under a row lock. Require the original request and Item IDs in the update condition. Review again from the app. Never acknowledge a still-active Item or delete a job to bypass this check.
- After a lost final response, check that the scoped accounts, ledger, budgets, recurring schedules, investments, snapshots, Item records and deletion job are gone. Clear device copies and sign out. Confirm the other environment and profile remain. If any check fails, stop and investigate before further actions.

Permanent deletion cannot recall shared exports, clear other offline devices, immediately erase backups or reverse a provider revocation. Do not restore old credentials or deleted financial data during a subsequent recovery.

## Database, key and deployment recovery

1. Before a hosted change, verify actual backup coverage, restore points and retention in the project's dashboard. Keep the original `PLAID_ITEM_ENCRYPTION_KEY` in protected storage separate from backups. Restoring Postgres alone cannot recover a missing key. If decryption fails, suspend affected workers, verify deployment secrets privately and restore the original key. Never substitute a new random key for an existing encrypted Item.
2. For a failed deployment, stop the affected operation. Retain the prior compatible mobile build and redeploy the last compatible Edge code if needed. Keep deletion barriers in place. Use a reviewed forward migration for schema corrections. Inspect the applied migration list before retrying.
3. For database loss, record the incident time and stop writes and dispatch. Obtain owner approval for the restore point and expected data loss. Restore to an isolated environment with outbound provider traffic, webhooks and Cron disabled before it can run. Keep real backups out of local automated tests. Compare owner IDs, schema versions, financial counts, exact amounts, notes, overrides, account visibility, classifications and derived summaries. Check deletion history against post-backup actions before allowing any connectivity.
4. Reconcile outstanding deletions, stale worker tickets, abandoned exports and Item state before re-enabling workers. Recheck RLS, Auth settings, original keys, environment and disabled linking. Verify successful sync, stable balances and absence of duplicates. Rebuild device copies.

### Local rehearsal

The Iteration 12 exercise used an isolated Supabase stack with a synthetic account and a signed expense of −1234 minor units. A data-only Postgres dump of the synthetic transaction table was restored with its parent records intact. The note, amount and recomputed monthly expense of 1234 matched. The ledger has self-references, so use a complete consistent backup for real recovery. This exercise did not test the hosted project's backups or Plaid recovery.
