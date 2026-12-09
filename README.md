# Personal Finance App

A private iPhone app for tracking accounts and net worth. Iteration 0 provides the Expo navigation shell and a local Supabase stack for development. The mobile app runs independently of the stack.

## Run the iPhone app

Install the Node.js version in `.nvmrc`. If you use nvm, run `nvm install` from the repository root.

```sh
cd mobile
npm ci
npm start
```

Install Expo Go on your iPhone, connect it to the same network as your computer, and scan the QR code shown in the terminal. For the iOS Simulator, install Xcode and an iOS simulator runtime, then press `i` in the Expo terminal.

The app opens on Home. Tap Transactions, Budget, Accounts, and Settings, then Home to check the navigation shell.

## Run Supabase locally

Install and start a Docker-compatible container runtime. From the repository root, use the pinned Supabase CLI through npx.

```sh
npx --yes supabase@3.5.0 start
npx --yes supabase@3.5.0 status
npx --yes supabase@3.5.0 stop
```

The first start downloads the service images. Open the local Studio URL printed by `status` while the stack is running. Local development requires no hosted Supabase project, Plaid account, or credentials.

## Run the mobile checks

Run these from `mobile/` after `npm ci`. GitHub Actions runs the same checks on pushes to `main` and on pull requests.

```sh
npm run lint
npm run typecheck
npm test
```

See [the architecture roadmap](docs/architecture.md#44-initial-implementation-roadmap) for the project scope.
