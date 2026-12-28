# Finly — product design and implementation specification
Version 1.0 • December 2026 • Post-Iteration 13 design work

## 1. Product direction

Finly is a personal, private finance workspace for one owner. It should feel calm, precise, trustworthy, and fast: the focus is the owner's actual financial picture, not gamification, marketing, or generic placeholder dashboards. Keep all of the capabilities already implemented in Iterations 0–13; this is a design and data-presentation refinement, not a backend rewrite.

**Source of truth:** the existing hosted Supabase database and current authenticated queries. Plaid access tokens and sync operations remain server-side. Existing local data is a disposable, scoped cache. No sample figures, institution balances, emails, recurring transactions, or fake history may appear in an authenticated production session. Test/demo data belongs in tests, development-only fixtures, or this standalone design prototype.

## 2. Brand and assets

- Display name: **Finly**. The monogram is the rounded geometric F with a detached middle bar; preserve its proportions and clear space.
- Deep forest + mint app icon: `assets/finly-icon.png` (1024 × 1024, opaque). Master: `assets/finly-icon.svg`. Use the unrounded, full-bleed master when configuring iOS; let the OS apply its mask.
- Transparent splash mark: `assets/finly-splash-mark.png`. Use forest background, centered mint mark. Keep loading short; do not add a forced animation delay.
- `finly-mark.svg` is the forest/green mark, `finly-mark-mint.svg` is the mint version, and the two wordmarks contain vector-outlined letters. Use the standalone F for compact headers, and wordmark for authentication/brand entry points.
- Preserve the existing app slug, URL scheme (`personalfinance`), native bundle identifier (`com.pranav-j4.personal-finance`), native scheme, associated auth callback URLs, hosted Supabase project and installation scripts. Change the visible display name, not identity. Check the installed Expo version and config/native project before changing assets; avoid destructive prebuilds or overwriting signing settings. If a native reinstallation is required for the icon/name, document it.

## 3. Design system

Use `theme-tokens.json` as the color and spacing reference. Build shared semantic tokens rather than putting hex values in screen components. Use system appearance by default with Light / Dark / System persisted per device. Update status bar, tab bar, modal backgrounds, keyboard appearance, charts and native controls coherently. All screens should work with dark mode; do not invert colors mechanically.

Typography: use native iOS system font (SF Pro) with an appropriate system fallback on web/Android; vector wordmark is independent. The mockups use Inter as a rendering approximation. Screen titles 28–30 pt bold, hero balances 36–40 pt bold/tabular, section titles 19–21 pt semibold, primary rows 15–17 pt medium, descriptions 13–14 pt, secondary labels 12–14 pt. Scale text using Dynamic Type; allow wrapping or reflow, never shrink balances to unreadable sizes. Amounts use locale-aware formatting and tabular numerals where supported.

Layout: 20 pt page insets, 8/12/16/20/24 pt spacing rhythm, 20 pt hero radius, 14–16 pt cards, 12 pt controls, thin semantic borders. Use grouped rows instead of nested cards. Prefer flat surfaces and readable contrast over heavy shadow. Use one coherent outline icon family; retain textual labels.
Design boards use a 390 × 844 logical-point reference; these are not fixed-height production layouts. Use safe areas, responsive widths, scrollable content and actual native navigation. Touch targets >= 44 × 44 pt, even when icons appear smaller; accessibility labels, selected states, error text, reduce-motion support, VoiceOver reading order and focus restoration. Ensure amount signs, review states, over-budget and connection failures are distinguishable without color.

## 4. Primary navigation and screens

Five tabs: Home (screen title Overview), Activity (rename visible Transactions label only; preserve route/deep links), Budget, Accounts, Settings. Keep existing routes stable. A detail route can use a back affordance and consistent tab visibility; auth and lock screens must hide financial content and the tab bar.

### Home / Overview
- Top: compact mark, Overview, selected month, sync indicator. Indicator reflects actual last successful sync, in-progress, offline, or needs attention; never a constant green check.
- Hero: net worth, period delta and net-worth chart (1M / 3M / 6M / 1Y are proposed visible labels; use available existing query ranges; unsupported periods show insufficient history).
- Chart: use real ordered timestamped snapshots; see section 6. A selected point exposes date and exact balance, and range labels/delta update together.
- This month: actual income, spending and net cash flow (label “Saved” only if semantics are explicitly net cash flow, not a claim about deposits). Budget summary: actual remaining amount and spent/allocated progress. Recent activity: real transactions, linked to details; View all opens Activity. Insights opens a real monthly summary.
- If no accounts: show useful connection CTA and unavailable totals; if some connections fail, show partial/stale scope. No fake history. If offline show last updated time and cached data only if safe.

### Activity / Transactions
- Search, existing account/date/category/type filters, filter reset, review count; keep selected state and pagination. Render date-grouped actual rows: merchant, category/account, signed amount, status as required. Pending vs posted and transfer/exclusion treatment retain existing logic.
- All activity / Needs review is one feed, not a separate fixture source. Tap opens transaction detail by ID. Preserve edits, category assignment, rules, notes, recurring controls if already supported; unsupported actions must not be misleading.
- Recurring entry opens current real recurring screen. Empty states: no activity, no matches, no outstanding review. Loading, stale and error states are explicit. No duplicated projected and posted payments.

### Budget
- Month navigator, actual allocation/spend/remaining with clear over-budget state. Progress bar clamps visual fill at 100% while text preserves true numbers; overages have text labels. Show category limit, spend and remainder, sort deliberately.
- Tap category for detail and relevant transactions. Edit budget opens current editor; validate positive/zero allowed values, currency and month; preserve existing budget/rollover policies.
- No budget configured: CTA to create one; no implicit example categories or amounts. Month navigation updates real queries, and current period vs historic period is clear.

### Accounts
- Actual total and scope, group checking/savings/cash, retirement/brokerage, credit/liabilities (include only categories present). Institutions shown only if actually connected or valid manually managed accounts exist. Liability amount owed is readable as a positive presentation value; subtract liabilities once in net worth per canonical aggregation.
- Show balance type (available/current/market value) and last update; unavailable is not zero. Tap account -> detail by ID. Reconnect or manage via existing connections surface. Account status card distinguishes stale, syncing, offline, or partial errors.
- Investments use real available investment data; do not fabricate holdings, market returns or performance if unsupported.

### Settings
- Sections Account & sync, Appearance, Privacy & data; preserve existing settings functionality, including connection management, recurring payments, theme, device lock, export, offline cache, deletion, sign out.
- Display real authenticated identity only where needed; no sample user name or email. Sign out clears session and owner-scoped local caches. On delete data, confirm scope, consequences and current authorization; do not silently disconnect or delete records. Use existing service/RLS protections. Mask or confirm sensitive details.

## 5. Detail and edge flows

| Screen | Behavior |
|---|---|
| Transaction detail | Actual merchant, signed amount, posting status/date, account, category, notes, transfer/exclusion and recurring treatment, existing edit controls. Recalculate affected budget views after successful edits. Do not change raw Plaid identity or import metadata. |
| Account detail | Balance + as-of time, historical balance when available, recent transactions for this account only, connection status. Investments and credit adapt based on actual account type; no fabricated unrealized gain or holdings. |
| Filter / review | Category/account/date/type filters, Clear, Apply; review count sourced from query; no-result state. |
| Budget category/edit | Period, used/allocated/remaining, real linked transactions, edit/validation/save/rollback. |
| Insights | Real monthly cash flow and expense breakdown, explicit empty/incomplete states; distinguish income/spend/transfer, no investment gain prediction. |
| Sync & recurring | Institution and per-connection state, last success, approved refresh/reconnect workflow, real recurring detections. Retry with existing rate-limit/error behavior; do not auto-expand Plaid usage. |
| Sign-in | Existing Supabase magic-link flow; email input, submit/loading, generic sent confirmation, expired/invalid callback handling and resend. No account information before authorized session. Keep auth redirects/scheme unchanged. |
| Lock | Existing platform biometric APIs and device passcode fallback as supported by installed native configuration. UI must not simulate authentication, access biometrics directly or reveal balances under failed/canceled auth. Secure app-switcher/background handling, locked startup, opt-out control and accessibility. |
| Export/cache/delete | Existing accessible forms/actions, clear distinctions between cache clearing/export and destructive remote deletion; no secret token output. Confirm permanent actions. |

## 6. Chart behavior and financial accuracy

Use the existing snapshot/query logic and chart library where possible. The prototype includes range switching and point selection as a design reference; production values must be computed from real data.

- Hero balance = current aggregate, with unavailable/partial status. Delta = latest valid point minus first valid point in selected range; display period, sign and optionally percent only when mathematically meaningful (no division by zero or misleading percent with negative base).
- Handle same day, single point, null snapshot, missing days, zero balance, negative balance, sparse data, partial connection coverage and timezone boundaries. Never interpolate across missing data as if it were observed, fabricate a zero baseline, or treat a change in net worth as investment return.
- Touch/tap/drag chart selection snaps to nearest real point; show timestamp/amount, visible focus and accessible value list or equivalent. Releasing may retain selection until tap outside or range changes. Chart layout adapts to text size; range changes clear incompatible selection. Use subtle grid lines and one clear series; positive/negative labels are distinct without relying on color alone.
- Budget, income, spending, and insights share canonical calculations; exclude transfers or other excluded flows as already defined, avoid double-counting credit payments. Verify date boundaries, pending/posted dedup, and monetary precision. Store/compute using existing precision and formatting convention; mockup dollar figures are fictional.

## 7. Delivery by increment

**13.1 — existing data cleanup (finish first).** Audit fixture provider/session and all production paths; route authenticated views to connected queries; distinguish empty/offline/stale/error; test with zero accounts, partial data and real connected test session. Do not remove dev fixtures required by tests; prohibit fixture imports in production screen paths. Preserve secrets, database schema, sync and auth behavior unless needed to fix an identified bug.

**13.2 — identity and UI foundations.** Add assets, display name, tokens/theme provider and reusable components (screen shell, text/amount, button, list row, status badge, amount card, progress, empty/error/loading, filter control). Retain underlying navigation routes and app identity. Implement theme persistence and OS mode, all screens migrate off hard-coded palette incrementally. Verify icon and native build on physical iPhone. Document any native rebuild step.

**13.3 — main screens.** Home, Activity, Budget, Accounts, Settings based on the light/dark boards. Use existing selectors/query hooks/write handlers, no new fixture data. Implement responsive chart, grouped lists, budget and account presentation, real state labels. Retain all existing feature entry points. Regression test nav, balance/transfer/monthly math, pagination, empty and failure states.

**13.4 — details, access and polish.** Apply design to transaction/account details, auth/lock, insights, filters, budget editor, sync/recurring and privacy flows. Test accessibility, theme rendering, keyboard and safe areas, sign in/out and expired sessions, lock failure, no data, last sync errors, offline and destructive confirmations. No unauthenticated data leaks. QA on actual iPhone and narrow/wide widths, compare with reference screenshots, validate existing CI.

**14 — optional PWA.** Defer until native design and data reliability are solid. Keep web-compatible shared tokens/components and route logic now; don't introduce new hosted deployment, storage, authentication callbacks or PWA signing/lock assumptions as part of 13.x.

## 8. Acceptance checklist

- Existing tests, lint, typecheck and project-specific build checks pass. No regression in features already delivered.
- No authenticated production screen contains fictional data or falls back to a sample fixture.
- No backend schema/token exposure, signing identity, redirect URI, hosted project, cache ownership or data retention change is made without separately explaining why and getting approval.
- All five tabs and relevant details function on both appearances; verify actual hooks and persistence; no inert mock buttons or simulated real login.
- Financial totals agree across screens, including transfers, liabilities, nulls and missing history. Actual last-sync statuses, errors, offline and partial data visible.
- Safe areas, large text, contrast, VoiceOver, 44 pt minimum targets, focus and keyboard tested. Privacy verified with lock/sign-out and backgrounding.
- User reviews screenshots for both appearances and checks installed icon, name, sign-in and reconnect workflows on iPhone.
- The visual kit is a specification, not a production app. Where existing features differ (e.g. range availability or authentication method), preserve actual behavior and report the deviation; never replace with an illustrative flow.

## 9. References

- `reference/finly-core-light.png`, `finly-core-dark.png`: the five main screens.
- `reference/finly-details-access.png`, `finly-details-access-dark.png`: transaction/account details and authentication.
- `reference/finly-additional-flows.png`: filters, category, budget edit, insights.
- Individual vector screen references in `reference/light` and `reference/dark` are resolution-independent.
- `Finly-Interactive-Prototype.html` is a standalone, fictional-data state-navigation prototype. It has chart range/point selection and light/dark/system previews, but not actual finance CRUD, bank sync, authentication or data persistence. Use specs, not prototype code, for app implementation.
