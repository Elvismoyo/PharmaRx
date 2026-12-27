# PharmaRx

PharmaRx lets patients, technicians and pharmacists follow a refill from request to pickup using fictional records.

[Live site](https://pharmarx-e1519.web.app/) · [Portfolio](https://elvismoyo.com/)

## Why I built it

At the pharmacy counter, “Is it ready?” can be tricky to answer. A pharmacist may have approved a refill while the team is still waiting on stock. I built PharmaRx so the patient can tell when it’s worth making the trip.

## How it works

The demo runs in one tab. **Connect live** opens a shared queue and keeps local edits separate. The account build uses Firebase sign-in.

```mermaid
flowchart TD
    UI[React portal] -->|Local demo| Tab[Browser memory]
    UI -->|Shared demo| API[Express API]
    UI -->|Sign in| Auth[Firebase Auth]
    UI -->|Writes with Firebase ID token| API
    API -->|Revision checks| Demo[(Firestore demo document)]
    API -->|Transactions| Records[(Firestore account collections)]
    Records -->|Scoped listeners| UI
```

## Key features & technical choices

- Technicians stage requests. Only pharmacists can approve or place a hold. Patients can see the reason.
- Marking a refill ready deducts stock once, even after a hold and another approval. Pickup uses one refill.
- Stale demo edits return `409`. Account writes recheck the role and pharmacy inside a Firestore transaction. [Tests for roles, stock and competing updates](server/tests/emulator.mjs)

## Tech stack

- **Frontend** · React, JavaScript, Vite, CSS
- **Backend** · Node.js, Express
- **Database and sign-in** · Cloud Firestore, Firebase Auth
- **Delivery and tests** · Firebase Hosting, Cloud Functions, GitHub Actions, ESLint, Node test runner, Firestore emulator

## API endpoints & data model snapshot

<details>
<summary>Routes, permissions and stored fields</summary>

Accounts use Firebase bearer tokens. Demo sessions use `X-PharmaRx-Session`. Staff includes technicians and pharmacists at the assigned pharmacy.

| Method and path | Access | Purpose |
| --- | --- | --- |
| `GET /api/health` | Public | Check demo availability |
| `POST /api/showcase/session` | Public when enabled | Choose a fictional role |
| `GET /api/showcase/state?since=REVISION` | Demo session | Read changes or receive `204` |
| `POST /api/showcase/reset` | Demo session | Restore shared fixtures |
| `GET /api/patients/me` | Patient token | Read profile, prescriptions and requests |
| `POST /api/refills` | Patient token | Submit `rxId` |
| `PATCH /api/refills/:requestId/status` | Staff token | Change stage using `expectedStatus` |
| `PATCH /api/inventory/:itemId` | Staff token | Adjust stock using `expectedUnits` |

The last three routes also run under `/api/showcase` for the corresponding demo role. Demo writes use `revision` and a UUID `requestId`.

A reset restores the [shared demo document](server/showcase/store.js) and leaves the account collections untouched.

- `users` · `role`, `pharmacyId`
- `prescriptions` · `patientUid`, `inventoryId`, `openRequestId`, `refillsRemaining`
- `refillRequests` · `rxId`, `status`, `holdReason`, `stockApplied`
- `inventory` · `strength`, `unitsOnHand`, `reorderThreshold`

</details>

## Running it locally

Use npm and Node.js 22.x (22.13+) or 24.x. The sandbox also needs Bash, Java 21, curl, sha256sum and port 8180 free.

```sh
git clone "https://github.com/Elvismoyo/PharmaRx.git" PharmaRx
cd PharmaRx
npm ci
npm ci --prefix server
npm run sandbox
```

The first run downloads and checks the emulator. Open the Vite URL and select **Connect live**. For a browser-only demo, use `VITE_APP_MODE=demo npm run dev` instead. Both work without credentials.

Optional settings in [.env.example](.env.example) include `VITE_APP_MODE`, `VITE_API_BASE_URL`, `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_STORAGE_BUCKET` and `VITE_FIREBASE_MESSAGING_SENDER_ID`. See [account and hosting setup](docs/SETUP.md).

Stop the sandbox before running these checks.

```sh
npm run test:server
npm run test:emulator
VITE_APP_MODE=showcase TZ=America/New_York npm run check
```

[CI](.github/workflows/ci.yml) runs ESLint, tests and builds for both clients and the optional worker. Emulator tests check Firestore rules and transactions with simulated users.

After `git add`, run `npm run check:commit` in Bash. This scans staged files with Gitleaks. Install Gitleaks first outside Linux x64.

## Known tradeoffs & what’s next

Each visible tab checks one shared Firestore document every four seconds. I’d split requests into separate documents and test competing edits in two browsers.

## Demo / access notes

Use **synthetic data only**. The local sandbox works independently of the hosted demo. Anyone connected can switch roles and reset the shared demo.

Request **RX-10428** as the patient. Stage it as **Pharmacy tech** and approve it as **Pharmacist**. On a fresh queue, **Mark ready for pickup** drops stock from 180 to 150. **Confirm pickup** takes the refill count from three to two.
