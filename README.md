# ZeroWaste

**ZeroWaste** is a real-time serverless food-rescue dispatch platform connecting event kitchens and caterers (**Hosts**) with local **Volunteers** and NGOs to claim, verify, and deliver surplus catering trays before food-safety windows expire.

Built on a zero-dependency Node.js 24 AWS SAM backend and a React 19 + Leaflet frontend, the entire stack is engineered to operate within AWS Free Tier limits in `ap-southeast-2`.

---

## Architecture Overview

```mermaid
flowchart TB
  subgraph Client["Client & Hosting"]
    Users["Event Hosts & Volunteers"] --> Amplify["AWS Amplify Hosting (React 19 + Leaflet SPA)"]
    Amplify <-->|"Map Tiles"| OSM["OpenStreetMap"]
  end

  subgraph Identity["Authentication & RBAC"]
    Amplify <-->|"Sign Up / Login (RS256 JWT)"| Cognito["Amazon Cognito User Pool (Hosts & Volunteers Groups)"]
    Cognito <-->|"PostConfirmation Trigger"| PostFn["PostConfirmation Lambda (Assign Role Group)"]
  end

  subgraph Backend["Serverless API & State (ap-southeast-2)"]
    Amplify -->|"HTTPS + Bearer JWT"| Api["API Gateway HTTP API (10 req/s Throttle)"]
    Api -.->|"Validate JWT"| Cognito
    Api --> ApiFn["API Lambdas (Batch CRUD, Partial Claim, 4-Digit PIN, Subscribe)"]
    ApiFn <-->|"Pre-Read-Free Conditional Writes & GSI Query"| DDB[("Amazon DynamoDB (FoodBatches + GSI + 7d TTL)")]
  end

  subgraph Async["Async Timers & Alerts"]
    ApiFn -->|"Start Executions"| SFN["AWS Step Functions (15m No-Show & 90m Expiry)"]
    SFN -->|"Wait Elapsed"| TimerFn["Timer Lambdas (Auto-Release & Auto-Expire)"]
    TimerFn -->|"Conditional Refund / Expire"| DDB
    ApiFn -->|"New Batch, Cancel & Subscribe"| SNS["Amazon SNS (Email + Google Maps Links)"]
    TimerFn -->|"No-Show Re-Alert"| SNS
    SNS -->|"Pickup & Re-Alert Emails"| Users
  end
```

---

## Key Features

- **Multi-Item Atomic Partial Claiming:** Hosts post batches with up to 15 dishes (e.g., `12× Shahi Paneer, 4× Dal Makhani`). Multiple volunteers can split a single batch concurrently—every claim, check-in, and delivery runs as a single pre-read-free DynamoDB conditional `UpdateCommand` so trays can never be double-claimed or go negative.
- **Host-Only 4-Digit Pickup PIN:** Each batch generates a random 4-digit PIN visible exclusively to authenticated `Hosts` (`GET /batches?includeHostFields=true`), stripped from all public and volunteer responses, and enforced atomically in DynamoDB at check-in.
- **Automated No-Show & Food-Safety Timers:** AWS Step Functions (`STANDARD`) automatically release unchecked-in claims after 15 minutes (refunding only that volunteer's trays and sending an SNS re-alert) and expire unclaimed trays when the host's safety window closes while protecting pickups already checked in.
- **Role-Based JWT Authorization:** Amazon Cognito User Pool assigns new users to `Hosts` or `Volunteers` via a `PostConfirmation` Lambda trigger. API Gateway validates RS256 JWTs on every protected route, and volunteer endpoints derive `volunteerId` strictly from the verified token claims.
- **Map-First Dispatch & Navigation:** Leaflet + OpenStreetMap venue pin pickers, nearest-distance feed sorting, and official Google Maps turn-by-turn direction links embedded in Amazon SNS email alerts.
- **Strictly Isolated Demo Toolkit:** Live concurrency arena, AWS proof drawer, and multi-persona JWT switcher live strictly inside `frontend/src/demo/` and lazy-load only when `VITE_ENABLE_DEMO_TOOLS=true`. Setting it to `false` compiles zero demo chunks into the production bundle.

---

## Tech Stack & AWS Free-Tier Guardrails

| Layer | Technology / Service | Configuration |
| :--- | :--- | :--- |
| **Frontend** | React 19, Vite 8, Leaflet 1.9 | Modular CSS, zero Cognito/Amplify SDK packages (native `fetch` JSON client) |
| **Hosting** | AWS Amplify Hosting | Static SPA build (`amplify.yml`), custom SPA rewrite excluding media/static assets |
| **Auth** | Amazon Cognito User Pool | Email verification (`MfaConfiguration: "OFF"`), `Hosts` & `Volunteers` groups |
| **API** | API Gateway HTTP API (v2) | Built-in Cognito JWT Authorizer, `10 req/s` steady / `20` burst throttling |
| **Compute** | AWS Lambda (`nodejs24.x`, `arm64`) | 11 ES Module (`.mjs`) handlers using only Lambda-bundled AWS SDK v3 |
| **Database** | Amazon DynamoDB | `FoodBatches` (`PROVISIONED` 5/5) + `BatchesByCreatedAt` GSI (5/5) + 7-day `ttl` |
| **Workflows** | AWS Step Functions | `Type: STANDARD` (`noShowRelease.asl.json` & `expiry.asl.json`) |
| **Alerts** | Amazon SNS | Email subscriptions only (no SMS) with Google Maps directions links |

---

## API Reference

All routes except `GET /health` require `Authorization: Bearer <CognitoIdToken>`.

| Method & Path | Role | Description |
| :--- | :--- | :--- |
| `GET /health` | Public | Service, region, and table health check |
| `POST /batches` | `Hosts` | Create multi-item batch with GPS coordinates (`lat`, `lng`), generate 4-digit PIN, arm expiry timer, and send SNS alert |
| `GET /batches` | Authenticated | Query `BatchesByCreatedAt` GSI newest-first (`?limit=1..100`, `?includeHostFields=true` restricted to `Hosts`) |
| `POST /batches/{batchId}/claim` | `Volunteers` | Atomically claim `{ items: [{ itemId, qty }] }` and arm 15-minute no-show timer |
| `POST /batches/{batchId}/checkin` | `Volunteers` | Atomically verify `{ claimId, pickupCode }` and transition `CLAIMED -> CHECKED_IN` |
| `POST /batches/{batchId}/deliver` | `Volunteers` | Atomically transition `CHECKED_IN -> DELIVERED` (allowed post-expiry once checked in) |
| `POST /batches/{batchId}/cancel` | `Volunteers` | Conditionally cancel a claim, refund only its trays, and publish an SNS re-alert |
| `POST /alerts/subscribe` | Authenticated | Subscribe an email address (defaults to logged-in JWT email) to the SNS alert topic |

---

## Repository Structure

```text
zerowaste/
├── amplify.yml                     # Monorepo AWS Amplify Hosting build specification
├── .env.example                    # Root environment template for deployment & live E2E scripts
├── backend/
│   ├── template.yaml               # AWS SAM template (API, Cognito, DynamoDB, SNS, Step Functions)
│   ├── samconfig.toml              # SAM deployment config (ap-southeast-2)
│   ├── statemachines/              # ASL definitions (expiry.asl.json, noShowRelease.asl.json)
│   ├── src/
│   │   ├── lib/                    # Shared modules: domain.mjs, auth.mjs, aws.mjs
│   │   └── handlers/               # 11 Lambda handlers (API, Cognito trigger, Step Functions tasks)
│   └── scripts/                    # Demo user seeder + unit, handler, concurrency & Step Functions tests
└── frontend/
    ├── .env.example                # Frontend Vite environment template
    ├── public/                     # Static hero assets & scrub-optimized spatial-dispatch.mp4
    ├── scripts/                    # Unit, API, auth, SSR render & architecture integrity tests
    └── src/
        ├── App.jsx, api.js, auth.js
        ├── styles/app.css
        ├── utils/                  # Pure helpers (core.js) & 60fps scroll/motion hooks (motion.js)
        ├── components/             # Landing page, AuthModal, TopBar, Maps, VolunteerDispatch, HostPortal
        └── demo/                   # Strictly isolated, lazy-loaded demo tools
```

---

## Getting Started

### Prerequisites

- **Node.js** 22+ (Lambda runtime targets Node.js 24)
- **AWS CLI** configured with credentials for `ap-southeast-2`
- **AWS SAM CLI**

### 1. Deploy the Backend

```bash
cd backend
sam build
sam deploy --no-confirm-changeset
```

Note the stack outputs (`ApiEndpoint`, `UserPoolId`, `UserPoolClientId`) printed by `sam deploy`.

### 2. Configure Environment Files

Copy the templates and populate them with your deployed stack outputs:

```bash
cp .env.example .env
cp frontend/.env.example frontend/.env.local
```

In `frontend/.env.local`, set `VITE_API_BASE_URL`, `VITE_COGNITO_REGION`, `VITE_COGNITO_USER_POOL_ID`, and `VITE_COGNITO_CLIENT_ID`. Set `VITE_ENABLE_DEMO_TOOLS=false` for a pure production build without demo tooling.

### 3. (Optional) Seed Demo Cognito Accounts

If you enable `VITE_ENABLE_DEMO_TOOLS=true`, seed the 5 demo accounts (`demo-host`, `vol-priya`, `vol-rohan`, `vol-aarav`, `vol-meera`) using `DEMO_USER_PASSWORD` from `.env`:

```bash
node backend/scripts/seed-demo-users.mjs
```

### 4. Run the Frontend Locally

```bash
cd frontend
npm install
npm run dev
```

Open the local Vite URL (`http://localhost:5173`) to view the landing page (`/`) and dispatch workspace (`/app`).

### 5. Production Build & Amplify Hosting

```bash
cd frontend
npm run lint
npm run build
```

Root `amplify.yml` is pre-configured for monorepo AWS Amplify Hosting (`appRoot: frontend`, `baseDirectory: dist`). When hosting on Amplify, configure a `200` SPA rewrite to `/index.html` that excludes static asset extensions (including `.mp4` and `.webm`) so `/app` resolves directly while `/media/spatial-dispatch.mp4` streams as `video/mp4`.

---

## Testing & Verification

### Offline Suites (Fast, Zero AWS Calls)

```bash
# Backend unit & mocked handler tests (28 tests)
node --test backend/scripts/test-unit.mjs backend/scripts/test-handlers.mjs

# Frontend unit, API, auth, SSR render & architecture integrity tests (36 tests)
cd frontend
npm test
npm run lint
```

### Live End-to-End Suites (Requires Deployed Stack & `.env`)

```bash
# Live JWT RBAC, PIN privacy & concurrent multi-volunteer race tests (26 tests)
node backend/scripts/test-concurrency.mjs

# Live Step Functions no-show auto-release & food-safety expiry E2E tests (~100s, 11 tests)
node backend/scripts/test-stepfunctions.mjs
```
