# Iteration 12 security review

December 27, 2026. Scope covers the checked-in code, generated iOS JavaScript bundle, package lock and a newly migrated local Supabase instance. Hosted configuration, backup retention, the owner's physical iPhone and live Plaid permissions were outside this review.

## Access boundaries

| Boundary | Evidence and controls |
| --- | --- |
| Financial reads | The local schema has 17 financial tables with required owner IDs, RLS and read policies. All five public financial views use caller permissions. The security tests check anonymous privileges, client writes, private schema access and privileged RPC grants. |
| Elevated reads | The two client-callable definer functions, `investment_status` and `get_sync_diagnostics`, constrain their reads by `auth.uid()`, provider and visibility. The remaining client-callable public functions use caller permissions. |
| Owner actions | JWT verification is on for the owner endpoints. The shared Auth helper checks the bearer with Supabase, rejects anonymous users and resolves the UUID. Production checks the configured owner. The server supplies the environment. Service credentials stay in Edge Functions. |
| Provider operations | Webhook verification checks signature, age, digest and environment. Workers claim one-use database tickets. Encrypted Item tokens are bound to the owner and Item. The linking switch stays off. Existing connections continue syncing independently of device lock. |
| Data controls | Public RPCs for exports and deletion have service-only execution. Both use a fixed search path and the validated owner and mode. Private tables are outside the Data API. The handler returns allowlisted deletion fields and sanitized errors with no-store headers. |
| Mobile and scripts | Session and cache keys remain in device-only SecureStore. No privileged key is required by the app. The Mac installer checks public configuration and permission metadata. No financial records, auth headers or provider secrets are intentionally logged by the new code. |

## Findings and remediation

- **High impact, addressed.** A restored phone session previously displayed financial screens immediately. The optional device lock gates the complete signed-in tree, including deep links and cached screens. A background transition invalidates outstanding prompts. An unreadable preference fails closed. iOS app-switcher blur is requested even with the lock off. Device passcode holders can unlock.
- **High impact, addressed.** Deleting database rows while imports can still run could orphan active provider access or repopulate data. The deletion protocol checks a fresh session, refuses active leases, freezes dispatch and edits, checkpoints provider removals and purges only after acknowledgment. Interruption requires [recovery](recovery.md#interrupted-deletion).
- **Moderate impact, addressed.** Cache cleanup used to silence failures. The explicit clear action awaits key and row removal and reports failure. Session boundaries discard late reads. File exports use an explicit column list, bounded pages, spreadsheet-safe text, a temporary directory and a second cleanup pass on launch.
- **Residual data exposure.** Anyone receiving an export can read it. A closed share sheet cannot establish whether another app saved a copy. Interrupted exports can leave a temporary file until cleanup. Private server snapshots expire for reading after 15 minutes. Cron runs every five minutes to remove them and abandoned previews. Monitor the job. Backups can retain earlier data. Other devices may hold offline copies.

## Dependency review

The mobile production dependency audit reported 2 high and 22 moderate package findings, including transitive parent packages. The underlying advisories concern `domutils`, `css-what`, `glob` and `minimatch`. The first two arrive through SVG CSS parsing. Balance charts use locally constructed primitives. The latter two appear in Expo and test tools. None of these four modules appeared in the inspected iOS Hermes source map.

These advisories remain open in the installed dependency tree. Avoid untrusted build inputs and external SVG markup. Current dependency ranges exclude the patched major versions. Recheck with `npm audit --omit=dev` from `mobile` on updates. Upgrade through compatible parent releases, rerun the mobile suite and inspect the iOS bundle before shipping changes. Avoid forced downgrades of Expo or the chart library.

## Release checklist

1. Confirm the hosted project, disabled public signup and anonymous sign-in, exact redirect allowlist, owner ID, disabled Production linking and matching worker environment.
2. Verify backup availability, isolate the original encryption key from database backups and review access to Edge secrets. Never print or paste secrets into logs.
3. Verify scheduled jobs including `expire-finance-exports` and run the [non-destructive iPhone checks](../README.md#iteration-12-setup). Check device passcode fallback and app switcher behavior on hardware.
4. Use local synthetic data for regression tests and Sandbox for provider experiments. Test pending, missing and ambiguous removal outcomes before any intentional permanent deletion.
