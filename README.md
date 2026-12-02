# Pocket Operator — Node.js Backend & Bounded LLM Agent

Backend API and bounded tool-calling LLM agent for the **Lynky Tech Full Stack Mobile Application Developer Assessment**, designed to power the **Pocket Operator** Flutter Android mobile application.

> **Fictional Sandbox Disclaimer:** All restaurants, menu items, prices (INR), pickup orders, and demo coordinates (`data/catalog.json`) are completely fictional. No real restaurants, payments, deliveries, or external ordering services are integrated.

---

## Architecture Overview

The backend separates Express app creation (`src/app.js`) from server startup (`src/server.js`) so automated integration tests can exercise the full HTTP pipeline cleanly without port collisions.

```text
PocketoperatorBackend/
├── data/
│   └── catalog.json                  # Exact supplied assessment seed catalogue
├── scripts/
│   ├── seed.js                       # Idempotent catalogue seeding (npm run seed)
│   ├── reset.js                      # Safe catalogue reset (npm run reset) + guarded --full reset
│   └── export-trace.js               # Export run trace JSON (npm run trace:export -- <RUN_ID>)
├── src/
│   ├── app.js                        # Express app setup (Helmet, CORS, JSON limit, routes, error handler)
│   ├── server.js                     # Env validation, MongoDB connect, index creation, HTTP listen
│   ├── config/
│   │   ├── env.js                    # Zod-validated environment configuration & Gemini credential check
│   │   └── database.js               # Mongoose connection, replica-set check, transaction runner
│   ├── models/
│   │   ├── restaurant.model.js       # Restaurants (catalogId, name, lat/lng)
│   │   ├── menu-item.model.js        # Menu items (catalogId, price, vegetarian, available, version)
│   │   ├── session.model.js          # Multi-turn session state & clarification memory
│   │   ├── proposal.model.js         # Pending/confirmed/cancelled/stale/superseded proposals
│   │   ├── order.model.js            # Confirmed sandbox orders (unique proposalId & sessionId+idempotencyKey)
│   │   ├── run.model.js              # AgentRun traces, state transitions, tokens, device actions
│   │   └── tool-log.model.js         # Ordered validated tool calls and sanitized outcomes
│   ├── routes/                       # Express routers (health, agent, proposals, orders, runs, dev)
│   ├── controllers/                  # Thin HTTP handlers delegating to services/orchestrator
│   ├── services/
│   │   ├── catalog.service.js        # Seed, reset, query (cheapest + itemId tie-break), dev updates
│   │   ├── proposal.service.js       # Authoritative validation, transactional proposal create/cancel
│   │   ├── order.service.js          # Transactional confirmation, freshness version lock, idempotency
│   │   └── trace.service.js          # Run trace persistence and device-action outcome recording
│   ├── agent/
│   │   ├── orchestrator.js           # Bounded agent loop (steps, timeouts, recovery, persistence)
│   │   ├── state-machine.js          # Deterministic state machine & allowed transitions
│   │   ├── tool-registry.js          # Allowlist enforcement, Zod validation, ToolLog persistence
│   │   ├── tool-schemas.js           # Zod tool argument schemas + Gemini FunctionDeclarations
│   │   ├── system-prompt.js          # Sandbox boundaries & prompt-injection defense instructions
│   │   ├── providers/
│   │   │   ├── mock.provider.js      # Deterministic NLU provider calling the real tools & DB
│   │   │   └── gemini.provider.js    # Official @google/genai native function-calling provider
│   │   └── tools/
│   │       ├── search-menu.js        # Live MongoDB catalogue search
│   │       ├── prepare-order.js      # Authoritative pending proposal creation
│   │       ├── confirm-order.js      # Privileged confirm operation (never exposed to LLM)
│   │       ├── get-last-order.js     # Session-scoped latest confirmed order lookup
│   │       └── open-directions.js    # Strictly typed Maps action from verified confirmed order
│   ├── middleware/                   # Zod validation, X-Session-Id scoping, request logger, error handler
│   ├── validators/                   # Request body Zod schemas
│   └── utils/                        # AppError, UUID IDs, secret redaction, logger
├── tests/
│   ├── helpers/mongo-test-env.js     # Ephemeral local MongoDB replica-set manager for tests
│   ├── unit/agent-core.test.js       # Unit tests for config, state machine, schemas, security
│   ├── integration/pocket-operator.test.js # 24 mandatory end-to-end integration tests
│   └── smoke/gemini.smoke.test.js    # Live Gemini function-calling smoke test (requires credentials)
├── API_CONTRACT.md                   # Complete REST payloads, response envelopes & status codes
├── .env.example
├── .gitignore
└── package.json
```

---

## Prerequisites

- **Node.js** `>= 20.11.0` (verified with `v22.22.0` and `npm 11.7.0`)
- **MongoDB** running as a **Replica Set** (`rs0`) or **MongoDB Atlas** cluster (required for multi-document ACID transactions used in proposal creation and order confirmation)
- **Google Gemini API Key & Model Name** (required when `LLM_PROVIDER=gemini`)

---

## Setup & Installation

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment Variables

Copy `.env.example` to `.env`:

```bash
cp .env.example .env
```

On Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

Environment variables:

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | HTTP server listen port |
| `NODE_ENV` | `development` | `development`, `test`, or `production` |
| `MONGODB_URI` | `mongodb://127.0.0.1:27017/pocket_operator?replicaSet=rs0` | Replica-set MongoDB or Atlas URI |
| `LLM_PROVIDER` | `mock` | `mock` (deterministic dev/test) or `gemini` (real Gemini API) |
| `GEMINI_API_KEY` | *(empty)* | Required when `LLM_PROVIDER=gemini` |
| `GEMINI_MODEL` | *(empty)* | Required when `LLM_PROVIDER=gemini` (no model name is hardcoded) |
| `LLM_TIMEOUT_MS` | `20000` | Per-model-call timeout in milliseconds |
| `AGENT_TIMEOUT_MS` | `60000` | Overall agent run timeout in milliseconds |
| `MAX_AGENT_STEPS` | `6` | Maximum model/tool steps per user turn |
| `ENABLE_DEV_ROUTES` | `true` | Enables `/api/dev/*`; automatically disabled when `NODE_ENV=production` |

---

## MongoDB Setup (Replica Set Required for Transactions)

Multi-document transactions require a replica set. Standalone MongoDB servers reject transactions (`DATABASE_TRANSACTION_UNSUPPORTED`).

### Option A: Local MongoDB Replica Set (Windows — Dedicated User-Space Port `27018`)

If MongoDB Server is installed locally (e.g. `C:\Program Files\MongoDB\Server\8.2\bin\mongod.exe`) and the default port `27017` runs standalone, start an isolated local replica set without modifying system service files:

```powershell
New-Item -ItemType Directory -Force -Path ".\.mongo-rs\data" | Out-Null
& "C:\Program Files\MongoDB\Server\8.2\bin\mongod.exe" --port 27018 --dbpath ".\.mongo-rs\data" --replSet rs0 --bind_ip 127.0.0.1
```

In a second terminal, initialize `rs0` once using Node (works even if `mongosh` is not installed):

```powershell
node -e "import('mongoose').then(async ({default: m}) => { const c = new m.mongo.MongoClient('mongodb://127.0.0.1:27018/admin', {directConnection:true}); await c.connect(); console.log(await c.db('admin').command({replSetInitiate:{_id:'rs0',members:[{_id:0,host:'127.0.0.1:27018'}]}})); await c.close(); })"
```

Then set in `.env`:

```env
MONGODB_URI=mongodb://127.0.0.1:27018/pocket_operator?replicaSet=rs0
```

### Option B: Local MongoDB Replica Set (macOS / Linux on `27017`)

```bash
mkdir -p ~/.mongo-rs0
mongod --port 27017 --dbpath ~/.mongo-rs0 --replSet rs0 --bind_ip 127.0.0.1
```

Initialize `rs0`:

```bash
mongosh --eval 'rs.initiate({ _id: "rs0", members: [{ _id: 0, host: "127.0.0.1:27017" }] })'
```

### Option C: MongoDB Atlas

1. Create a free M0 cluster in MongoDB Atlas (Atlas clusters are replica sets by default).
2. Create a database user and allow your development IP address in Network Access.
3. Copy the Node.js connection string into `.env` (never commit real credentials):

```env
MONGODB_URI=mongodb+srv://<username>:<password>@<cluster-host>/pocket_operator?retryWrites=true&w=majority
```

---

## LLM Provider Setup

### Mock Mode (Development & Automated Tests)

Set `LLM_PROVIDER=mock` in `.env`.

- Executes the exact same orchestrator loop, Zod validation, real tools, and MongoDB queries/transactions as Gemini mode.
- Clearly labelled in every chat response (`meta.isMock: true`, `meta.provider: "mock"`), `/api/health`, and persisted `AgentRun` records.
- **Note:** Mock mode does not satisfy the final AI assessment requirement by itself; switch to Gemini mode before final demo and submission.

### Real Gemini Mode (Official `@google/genai` SDK)

1. Obtain an API key from Google AI Studio and choose an available Gemini function-calling model (for example `gemini-2.5-flash` or whichever current model your API key supports).
2. Update `.env`:

```env
LLM_PROVIDER=gemini
GEMINI_API_KEY=your_real_api_key_here
GEMINI_MODEL=your_chosen_gemini_model
```

3. Restart the backend (`npm run dev`).
   - Startup validates that both `GEMINI_API_KEY` and `GEMINI_MODEL` are non-empty.
   - If Gemini fails, times out, or lacks credentials, the backend **never** silently falls back to `MockLlmProvider`; it fails explicitly with `LLM_CONFIG_ERROR`, `LLM_TIMEOUT`, or `LLM_PROVIDER_ERROR`.

---

## Database Seeding & Reset

### Seed the Catalogue

```bash
npm run seed
```

- Reads `data/catalog.json` directly (preserving original IDs `r1`–`r2` and `m1`–`m6`, coordinates, prices, availability, and dietary flags).
- Safe to repeat (`$setOnInsert` upsert).

### Reset the Catalogue (Safe)

```bash
npm run reset
```

- Restores restaurants and menu items from `data/catalog.json` and increments item `version` on existing records.
- **Does not delete** confirmed orders, proposals, sessions, or run traces.

### Full Destructive Development Reset (Explicit Opt-In Only)

```bash
npm run reset -- --full --confirm-destructive
```

- **Warning (Destructive):** Deletes all `orders`, `proposals`, `sessions`, `agentruns`, and `toollogs`, then re-seeds fresh `version: 1` catalogue records. Requires both `--full` and `--confirm-destructive`.

---

## Running the Backend

Development mode (with Node `--watch`):

```bash
npm run dev
```

Production mode:

```bash
npm start
```

---

## Connecting the Flutter Android Application

1. Check `/api/health` from your host machine:
   ```bash
   curl http://127.0.0.1:3000/api/health
   ```
2. Configure `BACKEND_BASE_URL` in the Flutter app:
   - **Android Emulator:** `http://10.0.2.2:3000`
   - **Physical Android Device (USB):** run `adb reverse tcp:3000 tcp:3000` and use `http://127.0.0.1:3000`
   - **Physical Android Device (Same Wi-Fi / LAN):** find your PC's IPv4 address (`ipconfig` / `ifconfig`), allow TCP port `3000` in Windows Firewall for private networks, and use `http://<YOUR_LAN_IP>:3000`
3. Note on Android cleartext HTTP: local HTTP (`http://10.0.2.2:3000` or LAN IP) requires `android:usesCleartextTraffic="true"` or a `network_security_config.xml` in the Android debug/assessment manifest.

---

## API Usage Examples

See [API_CONTRACT.md](./API_CONTRACT.md) for full request/response schemas and status codes.

```bash
# 1. Health check
curl http://127.0.0.1:3000/api/health

# 2. Ask the agent for the cheapest vegetarian lunch within 200 INR
curl -X POST http://127.0.0.1:3000/api/agent/chat \
  -H "Content-Type: application/json" \
  -d '{"sessionId":"demo-1","requestId":"req-1","message":"Find me the cheapest vegetarian lunch for no more than 200 rupees. Prepare an order and then show me how to get there."}'

# 3. Confirm the returned pending proposal (replace PROPOSAL_ID)
curl -X POST http://127.0.0.1:3000/api/proposals/PROPOSAL_ID/confirm \
  -H "Content-Type: application/json" \
  -d '{"sessionId":"demo-1","idempotencyKey":"confirm-demo-1"}'

# 4. Simulate m4 becoming unavailable for stale-proposal testing
curl -X PATCH http://127.0.0.1:3000/api/dev/items/m4 \
  -H "Content-Type: application/json" \
  -d '{"available":false}'

# 5. Fetch order history and run trace scoped by X-Session-Id
curl http://127.0.0.1:3000/api/orders -H "X-Session-Id: demo-1"
curl http://127.0.0.1:3000/api/runs/RUN_ID -H "X-Session-Id: demo-1"

# 6. Restore original catalogue without deleting confirmed orders
curl -X POST http://127.0.0.1:3000/api/dev/reset
```

---

## Automated Tests & Trace Export

Run unit tests:

```bash
npm run test:unit
```

Run integration tests (automatically starts an isolated local replica set when `TEST_MONGODB_URI` is unset and `mongod` is available):

```bash
npm test
```

Run both unit and integration suites:

```bash
npm run test:all
```

Run real Gemini smoke test (skips cleanly unless `GEMINI_API_KEY` and `GEMINI_MODEL` are provided):

```bash
GEMINI_API_KEY=your_key GEMINI_MODEL=your_model npm run test:gemini
```

Export a representative run trace as JSON:

```bash
npm run trace:export -- RUN_ID
# Or export the latest run to a file:
npm run trace:export -- --latest --out exports/latest-trace.json
```

---

## Engineering Note

### 1. Architecture Decisions
- Separated Express app construction (`src/app.js`) from process startup (`src/server.js`) so Supertest integration tests run deterministically against the real middleware, routing, and MongoDB transactions without opening extra TCP servers.
- Kept business rules (cheapest item selection, ascending `itemId` tie-breaking, inclusive budget, quantity = 1, approval boundary, freshness validation, idempotency) strictly in deterministic backend services rather than relying on prompt instructions.

### 2. Why MongoDB Was Selected
- Document storage fits multi-structured records cleanly (`AgentRun` with state transitions and device-action outcomes, `ToolLog` with typed arguments/outcomes, `Proposal`/`Order` immutable snapshots).
- Replica-set ACID transactions (`withTransaction` with `snapshot` read concern) combined with unique database indexes (`orders.proposalId`, `orders.sessionId + idempotencyKey`) enforce confirmation atomicity and duplicate protection at the database layer.

### 3. Why Gemini Was Selected
- Official `@google/genai` SDK supports native `FunctionDeclaration` schemas, deterministic `temperature: 0` tool calling, and structured `FunctionResponse` observation loops without heavy wrapper frameworks like LangChain.

### 4. Tool-Calling Design
- Only four read/prepare/device-intent tools (`search_menu`, `prepare_order`, `get_last_order`, `open_directions`) are exposed to the LLM.
- Every model tool call is validated against an allowlist and strict Zod schemas (`.strict()` rejects unexpected keys like arbitrary URLs or coordinates).
- Catalogue names and descriptions are treated as untrusted data (`sanitizeCatalogText` + explicit system prompt instruction).

### 5. Approval Enforcement
- `confirm_order` is marked `exposedToLlm: false`, excluded from Gemini `functionDeclarations`, and rejected with `PRIVILEGED_TOOL_FORBIDDEN` if a model attempts to call it.
- Only `POST /api/proposals/:id/confirm` can transition a `pending` proposal to `confirmed` and insert an `Order` record.

### 6. Idempotency
- `orders` enforces unique indexes on both `proposalId` and `(sessionId, idempotencyKey)`.
- Repeating a confirmation with the same `(sessionId, idempotencyKey, proposalId)` returns the already-saved order (`idempotentReplay: true`) — handling double-taps, concurrent requests, and lost HTTP responses safely.
- Reusing an `idempotencyKey` across a different proposal fails with `409 IDEMPOTENCY_CONFLICT`.

### 7. Catalogue Freshness
- Every menu item tracks an integer `version` incremented on `PATCH /api/dev/items/:id` and `reset`.
- `confirmProposalOrder` performs a version-matched touch on `MenuItem` inside the confirmation transaction (causing WiredTiger write-conflict retries if modified concurrently) and re-checks existence, availability, price, dietary flag, and original budget.
- Changed items mark the original proposal `stale` (`HTTP 409 STALE_PROPOSAL`), never silently substitute totals, and prepare a fresh `pending` replacement proposal (when available) requiring explicit user approval.

### 8. Error Recovery
- Transient Gemini network/timeout errors return `retryable: true` (`504 LLM_TIMEOUT` / `502 LLM_PROVIDER_ERROR`) without falling back silently to mock mode.
- Bounded invalid-tool retries (`invalidToolAttempts <= 2`) allow a model to recover from a single malformed tool call inside `MAX_AGENT_STEPS`, while preventing infinite loops.

### 9. Actual Time Spent
- **Measured Integration & Verification Session:** ~8.7 hours on December 1, 2026 (`04:13 UTC` – `12:59 UTC`) covering Flutter UI refinements, Gemini prompt/context hardening, bug fixes, and manual test runs against the imported project scaffold *(prior scaffold authoring hours require developer confirmation)*.

### 10. AI Assistance and Reused Code
- Built on Express, Mongoose, Zod, Helmet, Supertest, and `@google/genai` official SDK patterns with AI coding assistance (Antigravity and developer-confirmed tools), inspected and verified directly against code, automated tests, and local MongoDB `8.2.3`.

### 11. Known Limitations
- **Prototype session identifier:** `sessionId` / `X-Session-Id` provides session scoping without cryptographic user authentication.
- **Standalone vs Replica Set MongoDB:** `runInTransaction` executes multi-document snapshot ACID transactions when connected to a replica set (`rs0`) or Atlas; standalone `mongod` executes un-transacted fallback writes while retaining unique indexes (`DATABASE_TRANSACTION_UNSUPPORTED` applies only when `assertTransactionSupport()` is enforced).
- **No production rate limiting or multi-instance SSE streaming:** Chat requests execute synchronously per turn within `AGENT_TIMEOUT_MS` (`60000 ms`).
- **Mock NLU scope:** `MockLlmProvider` is a deterministic dev/test stub; live natural language handling runs with `LLM_PROVIDER=gemini` (`gemini-3.5-flash-lite`).

### 12. First Two Production Improvements
1. **Real Authentication & Authorization:** Replace caller-supplied `sessionId` with signed JWTs (or OAuth2/Firebase Auth), deriving `userId` server-side on every proposal, order, and run trace query.
2. **Per-User Rate Limiting, Request Deduplication & Structured Alerting:** Add Redis-backed rate limiting on `/api/agent/chat`, request-ID deduplication for chat turns, and OpenTelemetry metrics/alerts on `LLM_PROVIDER_ERROR`, `STALE_PROPOSAL`, and transaction conflicts.

### 13. Measured Normal-Run Latency
- **Live Gemini provider (`gemini-3.5-flash-lite`, `n = 65` 3-step proposal runs in MongoDB `agentruns`):**
  - End-to-end backend `durationMs`: **Min `1,903 ms` · Median `2,951 ms` · Mean `3,369 ms` · Max `29,553 ms`**
  - Local database/tool execution (`toollogs`): `search_menu` median **`7 ms`** (`2–118 ms`), `prepare_order` median **`15 ms`** (`8–1,253 ms`).

### 14. Approximate LLM Cost (With Explicit Assumptions)
- **Measured token usage (`gemini-3.5-flash-lite`, `n = 65` 3-step proposal runs):**
  - Prompt input: **Median `4,428` tokens** (Mean `4,971`, Range `3,970–7,487`)
  - Completion output: **Median `71` tokens** (Mean `72`, Range `56–92`)
  - Total per representative proposal turn: **Median `4,509` tokens** (Mean `5,042`)
- **Pricing / tier note:** Development testing used a configured Gemini API key (free-tier quota / paid pricing depends on the deployment Google AI billing tier; production usage is **not** assumed permanently free). Exact per-run counts are persisted in `AgentRun.tokenUsage`.
