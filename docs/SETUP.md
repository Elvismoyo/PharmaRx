# PharmaRx setup for maintainers

For a local walkthrough, start with the [README](../README.md#running-it-locally). Use fictional records in every mode.

## Choose a build

Copy `.env.example` to `.env.local` if you need local overrides. Vite exposes every `VITE_*` value to the browser. Keep service credentials outside the repository and browser build.

| `VITE_APP_MODE` | What opens | Data |
| --- | --- | --- |
| `demo` | Role picker in the header | In memory until reload |
| `showcase` (default) | Local demo with **Connect live** | Express uses `pharmarxShowcases/firebase-v1` for the shared queue |
| `firebase` | Email and password sign-in | Account collections with scoped reads and Express writes |

The [manual Pages workflow](../.github/workflows/pages.yml) runs on `main` with Node 24. It publishes only the browser demo.

## Shared demo

`npm run sandbox` starts Vite, Express middleware and a disposable Firestore emulator on port 8180. It exposes the showcase and health routes. The first run needs access to Google’s emulator download. The script checks the pinned file before startup.

To use a dedicated cloud test project, configure Application Default Credentials outside the checkout. Enable Firestore and set `GCLOUD_PROJECT` to the test project ID in the server terminal. Start `PHARMARX_SHOWCASE=true npm start --prefix server` there. In a second terminal run `VITE_APP_MODE=showcase npm run dev`. Leave `VITE_API_BASE_URL` empty for the Vite proxy to `127.0.0.1:4000`. For separate origins, set `CLIENT_URL` on Express and `VITE_API_BASE_URL` to the API origin without `/api`.

All visitors can choose any test role and reset the shared records. Polls consume Firestore reads even on a `204`. The server checks the revision and document update time, then retains up to 24 recent command receipts. Use the same UUID v4 only for an exact retry. A reset requires `confirm` set to `RESET_TEST_RECORDS`.

## Signed-in test accounts

1. Use an isolated Firebase project with Firestore and email/password Authentication. Keep `PHARMARX_SHOWCASE` off. Set `VITE_APP_MODE` to `firebase` and supply the web app’s API key, auth domain, project ID and app ID in `.env.local`. The storage bucket and messaging sender ID are optional.
2. Create test users in Firebase Auth. Give each `users/{uid}` document a fictional `name`, a `role` of `patient`, `tech` or `pharmacist`, and a matching `pharmacyId`.
3. Create an `inventory` document with `pharmacyId`, `medicationName`, `strength`, `form`, `unitsOnHand` and `reorderThreshold`. Use its ID as `inventoryId` on a matching `prescriptions` record. Include the same pharmacy and medication fields, `patientUid`, a positive integer `quantity`, positive `refillsRemaining` and status `Active`. See the [test fixtures](../server/tests/emulator.mjs).
4. For local development, use the server credentials and project ID described above. Run `PHARMARX_SHOWCASE=false npm start --prefix server` and `npm run dev` in separate terminals. This configuration writes to your cloud test project.

## Hosting

For a Firebase release, sign in with the Firebase CLI, verify the project ID and review [firestore.rules](../firestore.rules). The command below replaces the selected project’s rules and hosting release. Substitute your isolated test project ID for the placeholder.

```sh
npm run build
firebase deploy --project YOUR_TEST_PROJECT --only functions:api,firestore:rules,hosting
```

Hosting sends `/api/**` to the `api` function in `us-central1`. Leave `VITE_API_BASE_URL` empty for this arrangement.

**Portfolio project only.** `npm run deploy` targets `pharmarx-e1519`, enables the showcase and deploys only `functions:api`. It leaves Hosting and Firestore rules in place. `npm run deploy -- --check` stages the function locally. `npm run verify:live` checks the hosted health route and all three role sessions. The API defaults to enabling the showcase only for this project. To disable it, set `PHARMARX_SHOWCASE=false` in the function environment and redeploy through the regular Firebase CLI.

**Private Worker.** Run `npm ci --prefix worker` and `VITE_APP_MODE=showcase npm run build:private`. The module at `dist/server/index.js` serves the static app and showcase routes. Keep the host private. Set `PHARMARX_FIRESTORE_CREDENTIAL` in the host’s secret store to the dedicated test service account JSON. This host uses `pharmarxShowcases/portal-v1`.

## Reproduce the account build in CI

[Check PharmaRx](../.github/workflows/ci.yml) runs on pull requests, pushes to `main` and manual dispatch. It uses Ubuntu, Node 22 and Temurin 21. After the [local checks](../README.md#running-it-locally), repeat its final compilation in a temporary directory with the same dummy settings.

```sh
RUNNER_TEMP="$(mktemp -d)"
VITE_APP_MODE=firebase \
VITE_FIREBASE_API_KEY=demo \
VITE_FIREBASE_AUTH_DOMAIN=example.test \
VITE_FIREBASE_PROJECT_ID=demo-test \
VITE_FIREBASE_APP_ID=demo \
npm run build -- --outDir "$RUNNER_TEMP/firebase-check"
npm ci --prefix worker
node worker/build.mjs
```

The emulator suite stubs ID token verification. An expected permission error in the logs comes from testing that Firestore rejects direct writes.
