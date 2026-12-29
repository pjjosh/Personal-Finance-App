# Finly 13.4 iPhone acceptance

## Install in place

Use the paired, unlocked iPhone with the existing Finly installation, signing team and hosted Release configuration. Keep the app installed. From the repository root run

```sh
nvm use
node scripts/install-iphone.mjs
```

There are no new keys, migrations, permissions, callbacks or Plaid setup steps for 13.4. Use the [existing release instructions](../README.md#install-the-independent-iphone-release) if this is the first installation.

## Protect the live account

Use your existing owner account. The hosted Chase connection and any saved changes are real. Cancel drafts during this walkthrough. Do not link an institution, disconnect, authorize a deletion or save a test budget. Use local synthetic tests for writes and failure injection. Keep screenshots and exports private.

## Acceptance

- [ ] Launch from the Finly icon. Confirm the splash, display name, five tabs and current owner. Check the existing balance and a known posted transaction. No example data should appear, even briefly.
- [ ] Choose Light, Dark and System in Settings. Relaunch after each change. Check navigation, status bar, charts, keyboard, forms and filter sheet against the [design references](finly-design/reference/).
- [ ] In Activity, open filters and choose an account, a category, valid dates and a status. Cancel once and confirm the current page is unchanged. Apply with **Show transactions**, check the review count, then clear filters. Try a reversed date range and a search with no matches.
- [ ] Open a pending and a posted transaction if available. Verify the amount sign, date, account, source, category, notes and treatment. Inspect rule and recurring options without saving. Change a note and cancel. Confirm transfers and card payments still stay out of spending.
- [ ] Open each available account type. Compare credit owed and net worth, check the balance timestamp, scrub recorded history and inspect gaps. Verify recent activity and **View account transactions** are scoped to that account. For investments, check holdings and investment activity separately.
- [ ] Compare the same month across Home, Budget and Insights. Check pending versus posted amounts, a category’s contributing entries, the editor’s total and a validation error. Cancel. Inspect chart months and follow the category and recurring links when available.
- [ ] Check recurring estimates against confirmed schedules. In **Settings → Connections & sync**, compare last success with device check time. Refresh status and inspect offline copy timestamps. Only follow the existing Mac renewal process if the institution legitimately requests it.
- [ ] Load a view, enable Airplane Mode and revisit it. Verify saved timestamps or an explicit missing-data message, disabled writes and no invented balances. Restore networking and retry. Verify an unsaved transaction draft survives a connection change for the same version.
- [ ] Review the export warning and both formats. If testing sharing, cancel the iOS share sheet without sending files. Open local cache removal and cancel. Read the deletion scope without confirming. Test permanent actions only with disposable data.
- [ ] With device lock enabled, background Finly and inspect the app switcher. Reopen, cancel authentication, retry, and test the system passcode fallback if offered. Confirm no balances or tabs appear before successful authentication. Check a cold launch too.
- [ ] With email access and a network connection, sign out. Check that reopening a protected link cannot show financial data. Request a sign-in link on this phone, open it here, and verify owner data returns. Check invalid or expired link recovery and resend.
- [ ] Repeat key flows with VoiceOver, Larger Text and Reduce Motion. Check heading order, selected controls, amount signs, accessible chart adjustments, return focus after closing filters, back navigation, scrolling past the keyboard and safe areas around the camera and home indicator.
