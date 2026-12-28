# Finly — post-Iteration-13 implementation handoff

Repository: https://github.com/pjjosh/Personal-Finance-App  
Baseline: main, inspected 2026-12-27; verify current HEAD before implementation.  
Purpose: transition the working private, single-user finance app to a polished, real-data-only everyday product. Suggested increments 13.1–13.4, followed by the previously proposed Iteration 14 PWA. The brand direction is a proposal, not an approved final logo.

## Non-negotiable constraints

- Read AGENTS.md and docs/architecture.md. Supabase remains canonical, SQLite disposable and owner/provider scoped, Plaid exclusively server-side. Preserve RLS, exact minor-unit arithmetic, pending/posting reconciliation, transfers, refunds, user overrides, recurring and budget calculations.
- Do not reset, delete, reseed, or migrate hosted financial data as part of visual work. Do not create new Production Plaid Items. Keep existing Chase connection, credentials, auth, device lock and local cache safety. Sandbox and local synthetic data only for automated tests; use existing real account only for user-authorized manual verification.
- Keep existing iOS bundle ID com.pranav-j4.personal-finance, auth scheme personalfinance, Supabase project ID, install script's Xcode project/scheme assumptions, and redirect allowlists intact unless separately approved. A display-name rebrand is not an app identity migration.
- Never commit secrets, screenshots of real balances, connection tokens, credentials, private export files, or private user data. The repository was reported public at review time; consider making it private outside this task.
- Separate functionality cleanup from styling. Make small reviewable commits, leave app runnable after each, and run lint, typecheck, tests and iPhone smoke check. No PWA expansion yet.

## 13.1 — Real-data-only product

### Source audit
- mobile/app/_layout.tsx installs FixtureSessionProvider even for authenticated production users, and registers separate demo and connected account/transaction detail routes.
- mobile/src/features/finance/HomeScreen.tsx shows authoritative BalanceHistory, MonthlyMetrics, BudgetProgress, Upcoming, then fictional accounts, recent activity and upcoming items.
- AccountsScreen.tsx shows real grouped accounts then repeats fictional groups.
- TransactionsScreen.tsx is a comprehensive fixture-backed feed; real data is hidden behind ConnectedActivityScreen.tsx.
- SettingsScreen.tsx gets email from useFixtures() and explains sample data.
- finance/ui.tsx imports fixture account/category labels; TransactionRow and demo formatting rely on fixtures.
- mobile/src/features/fixtures/{data.ts,model.ts,session.tsx} contain deterministic fake records and transient edits. Keep them test-only, or explicitly opt-in isolated preview/dev builds that cannot use production data.
- supabase/config.toml already disables DB seed. Do not delete provider records or production categories on the assumption they are fictional.

### Build
1. Move pure general-purpose formatting and domain types out of fixture modules, preserving exact amount logic and unknown-balance behavior. Authenticated email comes from the actual auth session (provide auth context or equivalent, not a fixture).
2. Remove sample sections from Home, Accounts, Settings; replace Home's activity preview with up to 4–5 real ledger rows, link to canonical Transactions and real detail route. If no rows, present a real empty state.
3. Promote ConnectedActivityScreen to the Transactions tab (extract reusable activity feed/content, not nested SafeArea/ScrollViews). Canonical real activity row and route must support existing related transfers, rule creation, recurring, and edit actions. Redirect/update old internal links and retire demo detail routes from production. Keep route compatibility where useful.
4. Port useful fixture search/filter capabilities to actual ledger: merchant, account, category, posted/pending, date range, review, transfers and budget-spending scope. Keep real provider scope and RLS in getActivity, stable descending date + id ordering, correct date validation and pagination. For larger histories, filter server-side before pagination. Search must not scan only the current page or construct unescaped raw query strings. Derive account and category options from connected records. Preserve read-only/connection guards.
5. Update useConnectedData cache key and recentPage offline restoration together: existing activity key is ['activity', page, review] and offline reconstructs pages from a single recent snapshot. Include normalized filter primitives in keys; use matching predicates on offline snapshot (90 days/5,000 max), indicate offline results are limited, reset page on filter/mode change, and keep ledger invalidation after edits. Never mix Sandbox and Production.
6. Preserve all category, recurring, account, holdings, budget and privacy functionality. Rename institution-specific production-mode copy to neutral labels; institution names shown only when sourced from actual accounts.
7. Keep fixture unit tests and move demo-only UI expectations to appropriate isolated tests. Add integration/UI tests for Home, Accounts, Transactions, Settings with real mocked repository data, no records, pending/refund/transfer, partial balances, cached/failed/offline states, Sandbox scope and existing edit flows.

### Done when
- No fake balances, entries or institutions visible in a normal production session; no fixture provider required for production rendering.
- Main transaction tab shows real ledger; all filters, counts, pagination and details reconcile with canonical data.
- No live data modified by the refactor. Connected mode and Sandbox remain separated. Offline data is read-only and clearly limited.

## 13.2 — Finly identity and design foundations

### Proposed direction: quiet confidence
Private money management should feel focused, calm, honest and human, not gamified or overloaded. Use a distinctive rounded lowercase f monogram formed by two ledger-like strokes; flat mint on a deep evergreen square. The home screen's key financial information is the focal point, not decorative gradients or generic stock imagery.

Proposed color tokens (light):
- background: #F6F5F0 (warm ivory)
- surface: #FFFFFF
- ink: #142E27 (evergreen black)
- muted: #53645C
- primary: #176B55 (pine)
- highlight: #C8F2C4 (pale mint; dark text only)
- border: #DFE4DC
- negative: #A33E32 (text + icon on a light surface)
- warning: #815514 (text + soft warm background)
- hero: #142E27; onHero: #FFFFFF; heroHighlight: #C8F2C4

Use a semantic dark scheme, not simply color inversion: background #101D19, surface #1A2924, primary text #F3F7F1, secondary #A8BAAF, accent #C8F2C4, subtle borders #34473D. Validate contrast in implementation: body text >=4.5:1, large text >=3:1; never signal financial status only by color.

Typography: system iOS/SF-style sans initially; tabular numbers; 34–38 hero amount, 28–32 screen title, 20 section, 16–17 body/row, 12–14 supporting labels; Dynamic Type and long amounts must remain readable. Use spacing increments 4, 8, 12, 16, 20, 24, 32; 20 horizontal inset, 16–20 card radius, 44pt minimum interactive hit area. One strong net worth focal point, no excessive identical cards. Use quiet borders rather than heavy shadows. Use one consistent line-icon family and semantic category icons.

### Build
- Move palette and styles from finance/ui.tsx into semantic theme provider and centralized tokens. Use React Native useColorScheme, theme-aware status bar/navigation; keep mode preference local. Reuse accessible Screen, Card, Row, Action, Metric, Progress, ChoiceList, CacheNotice. Add Icon, Amount, SectionHeader, EmptyState, ErrorState, LoadingSkeleton, FilterSheet, SyncBadge as needed; avoid duplicate abstractions.
- Update mobile/app.json display name to Finly and Face ID permission string; add brand-safe icon/splash assets following Expo project requirements. Update visible branded auth screens, privacy lock, magic-link subject/template after testing redirect; update help/docs display names. Keep technical identifiers unchanged. Avoid clean prebuild that deletes manual signing settings; inspect native generated configuration and scripts/install-iphone.mjs before attempting rebuild.
- Add concise five-tab icons (Home, Activity or Transactions, Budget, Accounts, Settings); keep existing route names, use accessible names. Settings or More label decision can wait for user review.
- Do not import screenshots from accounts or show actual balances in mockups. Final icon needs approved vector master or clean production-size opaque PNG, consistent dark background and no pre-rounded corners. Test icon on actual Home Screen at small scale.

## 13.3 — Core screen redesign

Home: compact Finly header and sync/freshness indicator; large net-worth hero with honest partial/unknown/stale state, chart/ranges, real month income/spending/saved summary, one budget remaining/progress module, upcoming and recent real transactions; insights entry. Avoid duplicated net-worth chart cards. Only calculate trends from actual available history.

Transactions: date-grouped real merchant rows, account + category, precise signed amounts and pending/review/excluded/transfer cues. Search, filter sheet, All/Needs review segment, clear filter action; virtualized list or appropriate paging; transaction detail as a single coherent flow (category, note, merchant, recurring, transfer linking, exclusion). Don't hide legitimate rows, fabricate categories, or count internal transfer as spending.

Budget: intuitive month navigation; remaining/spent/allocated hierarchy, overall progress, categories grouped by existing budget sections, actual/limit amounts, warning on overspend, accessible progress; edit/create/copy/delete remain operational. Handle no budget distinctly from zero allocation and incomplete income history.

Accounts: balance summary and groups Cash/Credit/Retirement/Investments/Other; actual institution and account names, last balance time, health when attention needed, account detail with holdings/activity where applicable. Distinguish credit owed from positive assets; unknown balances not $0. Keep Mac-based connection-management workflow reachable and accurate. Don't imply unlinked accounts exist.

Settings: clean list of Account, Connections & sync, Appearance, Privacy & data, About. Native switch for Face ID (current permissions and error behavior), theme choice, sign out, export, local cache clear and guarded delete-data. Keep export and deletion accessible but not promoted as daily actions.

## 13.4 — Detail screens, visual/data QA, release readiness
- Apply same system to insights, recurring, budget category, transaction/account detail, sync diagnostics, connection/auth/Face ID, export and deletion.
- Use chart lines/bars with proper domain labels, selected state, accessible numeric descriptions and missing-data gaps. Preserve historical coverage limitations. Use graphic decoration only if it communicates useful information.
- Check iPhone size(s), large Dynamic Type, VoiceOver, dark/light, no connection, empty, errors, offline snapshot, stale data, partial net worth, missing history, review and pending, negative amounts, very long currency values. Check auth resume, lock, cancellation, edit invalidation, export and notification/link safety.
- Current repo checks: npm ci then npm run lint, npm run typecheck, npm test in mobile; follow repository CI for scripts and Supabase checks as appropriate. Confirm iOS build using existing installation workflow and verify app display name/icon. Report gaps honestly; never run production data deletion/reset to test.
- Once approved, plan Iteration 14 PWA separately, reusing semantic tokens, domain models/repositories and Supabase contracts rather than duplicating financial logic. Web storage/auth/privacy need separate review.

## Acceptance for post-13 release
A real-data-only app with clear financial hierarchy, coherent Finly identity, accessible and responsive screens, accurate empty/offline states, all existing functional and privacy safeguards, and no backend redesign or real-account data loss. User approves visual direction before full screen rollout. No claim that illustrative mockups show actual account data.
