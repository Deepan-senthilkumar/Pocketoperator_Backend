# Pocket Operator — Backend REST API Contract

All endpoints are served under `/api` with JSON request and response bodies.

## Base URLs (Local Development & Android)

- **Host machine**: `http://127.0.0.1:3000`
- **Android Emulator**: `http://10.0.2.2:3000` (special alias to host loopback)
- **Physical Android device (USB)**: `http://127.0.0.1:3000` after running `adb reverse tcp:3000 tcp:3000`
- **Physical Android device (LAN)**: `http://<HOST_LAN_IP>:3000`

## Prototype Session Scoping (Not Production Authentication)

This assessment backend uses a caller-supplied `sessionId` (or `X-Session-Id` HTTP header) to scope sessions, proposals, orders, and run traces.

- Requests with a JSON body containing `sessionId` (`POST /api/agent/chat`, `POST /api/proposals/:id/confirm`) validate ownership against `sessionId` (and verify consistency if `X-Session-Id` is also supplied).
- Session-scoped `GET` and body-optional `POST` endpoints (`GET /api/proposals/:id`, `POST /api/proposals/:id/cancel`, `GET /api/orders`, `GET /api/orders/last`, `GET /api/runs/:id`, `POST /api/runs/:id/device-actions`) accept `X-Session-Id` (required for `GET` requests).
- **Important**: `sessionId` / `X-Session-Id` is a prototype ownership identifier only and **not production authentication**. A production deployment would replace this with verified user tokens (e.g., JWT / OAuth2) and server-derived user identity.

## Standard Response Envelopes

### Success

```json
{
  "success": true,
  "data": {}
}
```

### Error

```json
{
  "success": false,
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable error message",
    "retryable": false,
    "details": {}
  }
}
```

### Common HTTP Status Codes

| Status | Meaning | Typical Error Codes |
| --- | --- | --- |
| `200` | Request succeeded | — |
| `400` | Invalid JSON, body validation error, or missing `X-Session-Id` | `VALIDATION_ERROR`, `INVALID_JSON`, `SESSION_ID_REQUIRED` |
| `403` | Session does not own the referenced proposal, order, or run | `SESSION_MISMATCH` |
| `404` | Route or resource not found (or dev routes disabled) | `ROUTE_NOT_FOUND`, `PROPOSAL_NOT_FOUND`, `RUN_NOT_FOUND`, `ITEM_NOT_FOUND`, `CONFIRMED_ORDER_NOT_FOUND`, `DEV_ROUTES_DISABLED` |
| `409` | Proposal changed/stale, cancelled, already confirmed, or idempotency key conflict | `STALE_PROPOSAL`, `PROPOSAL_NOT_PENDING`, `PROPOSAL_ALREADY_CONFIRMED`, `IDEMPOTENCY_CONFLICT` |
| `413` | Request body exceeds `JSON_BODY_LIMIT` (`100kb`) | `PAYLOAD_TOO_LARGE` |
| `422` | Agent hit max steps or rejected invalid model tool calls | `AGENT_MAX_STEPS`, `INVALID_TOOL_CALL` |
| `500` | Configuration or unexpected internal error | `LLM_CONFIG_ERROR`, `CONFIG_ERROR`, `INTERNAL_ERROR` |
| `502` | Upstream Gemini API failure (no silent mock fallback) | `LLM_PROVIDER_ERROR` |
| `503` | Database disconnected or MongoDB transactions unsupported | `DATABASE_TRANSACTION_UNSUPPORTED` |
| `504` | Model request or overall agent execution timeout | `LLM_TIMEOUT`, `AGENT_TIMEOUT` |

---

## Endpoints

### 1. `GET /api/health`

Returns database readiness, transaction/replica-set capability, active LLM provider metadata (with `isMock` clearly labelled), and whether dev routes are enabled.

**Response `200 OK` (or `503 Service Unavailable` if DB disconnected)**

```json
{
  "success": true,
  "data": {
    "status": "ok",
    "sandbox": true,
    "database": {
      "connected": true,
      "state": "connected",
      "transactionsSupported": true
    },
    "llm": {
      "provider": "mock",
      "model": "mock-deterministic-v1",
      "isMock": true
    },
    "devRoutesEnabled": true,
    "uptimeSeconds": 14
  }
}
```

---

### 2. `POST /api/agent/chat`

Runs one bounded agent turn for a user text or transcribed voice prompt.

**Request Body**

```json
{
  "sessionId": "unique-session-id",
  "message": "Find vegetarian food within 200 rupees",
  "requestId": "unique-request-id"
}
```

- `sessionId` (`string`, required, 1–128 chars)
- `message` (`string`, required, 1–1000 chars)
- `requestId` (`string`, optional, 1–128 chars; generated if omitted)

**Response `200 OK` (`type: "proposal"`)**

```json
{
  "success": true,
  "data": {
    "sessionId": "unique-session-id",
    "runId": "run_...",
    "requestId": "unique-request-id",
    "type": "proposal",
    "message": "I prepared a fictional sandbox pickup proposal for Veg Lunch Box from Lunch Box (fictional) (quantity 1, total 160 INR). Please tap Confirm or Cancel to proceed.",
    "meta": {
      "provider": "mock",
      "model": "mock-deterministic-v1",
      "isMock": true,
      "stepCount": 3,
      "decisionSummary": "Prepared pending proposal prop_... for Veg Lunch Box (160 INR).",
      "tokenUsage": null
    },
    "proposal": {
      "id": "prop_...",
      "sessionId": "unique-session-id",
      "runId": "run_...",
      "itemId": "m4",
      "itemName": "Veg Lunch Box",
      "restaurantId": "r2",
      "restaurantName": "Lunch Box (fictional)",
      "vegetarian": true,
      "dietaryPreference": "vegetarian",
      "maximumBudget": 200,
      "quantity": 1,
      "unitPrice": 160,
      "total": 160,
      "currency": "INR",
      "status": "pending",
      "sandbox": true,
      "catalogVersion": 1,
      "directionsRequested": false,
      "latitude": 11.02,
      "longitude": 76.96,
      "staleReason": null,
      "replacementProposalId": null,
      "createdAt": "2026-11-30T17:00:00.000Z",
      "updatedAt": "2026-11-30T17:00:00.000Z"
    }
  }
}
```

**Supported `data.type` values**

| `type` | Meaning | Extra Fields |
| --- | --- | --- |
| `clarification` | Missing dietary preference and/or positive budget | — |
| `proposal` | Pending sandbox pickup proposal created (0 orders saved) | `proposal` |
| `no_match` | Live catalogue search found 0 matching available items | — |
| `directions` | Permitted Maps handoff for an existing confirmed order | `deviceAction` |
| `unsupported` | Request outside sandbox (e.g. Swiggy, UPI, delivery, qty > 1) | — |
| `message` | Informational reply (e.g. last order summary or no saved order yet) | — |

**`deviceAction` object (when `type === "directions"`)**

```json
{
  "type": "open_directions",
  "orderId": "ord_...",
  "restaurantName": "Lunch Box (fictional)",
  "latitude": 11.02,
  "longitude": 76.96
}
```

---

### 3. `GET /api/proposals/:id`

Fetch a proposal belonging to the session.

- **Headers**: `X-Session-Id: <sessionId>` (required)
- **Response `200 OK`**: `{ "success": true, "data": { "proposal": { ... } } }`

---

### 4. `POST /api/proposals/:id/confirm`

Explicit user confirmation endpoint. Validates session ownership, idempotency, and catalogue freshness inside a MongoDB transaction. Creates at most one confirmed sandbox order.

**Request Body**

```json
{
  "sessionId": "unique-session-id",
  "idempotencyKey": "stable-unique-confirmation-key"
}
```

**Response `200 OK`**

```json
{
  "success": true,
  "data": {
    "idempotentReplay": false,
    "order": {
      "id": "ord_...",
      "proposalId": "prop_...",
      "sessionId": "unique-session-id",
      "runId": "run_...",
      "itemId": "m4",
      "itemName": "Veg Lunch Box",
      "restaurantId": "r2",
      "restaurantName": "Lunch Box (fictional)",
      "vegetarian": true,
      "quantity": 1,
      "unitPrice": 160,
      "total": 160,
      "currency": "INR",
      "sandbox": true,
      "status": "sandbox_order_saved",
      "idempotencyKey": "stable-unique-confirmation-key",
      "latitude": 11.02,
      "longitude": 76.96,
      "directionsRequested": true,
      "confirmedAt": "2026-11-30T17:01:00.000Z",
      "createdAt": "2026-11-30T17:01:00.000Z"
    },
    "deviceAction": {
      "type": "open_directions",
      "orderId": "ord_...",
      "restaurantName": "Lunch Box (fictional)",
      "latitude": 11.02,
      "longitude": 76.96
    },
    "autoLaunchDirections": true
  }
}
```

**Response `409 Conflict` (`STALE_PROPOSAL`)**

Returned if the item's availability, price, dietary flag, budget validity, or catalogue version changed before confirmation. The original proposal is persisted as `status: "stale"`, and if a valid alternative exists, a fresh `pending` `replacementProposal` is persisted and returned for explicit user approval:

```json
{
  "success": false,
  "error": {
    "code": "STALE_PROPOSAL",
    "message": "\"Veg Lunch Box\" became unavailable before confirmation. Prepared replacement proposal \"Veg Rice Bowl\" for 180 INR; explicit approval is required.",
    "retryable": false,
    "details": {
      "staleReason": "\"Veg Lunch Box\" became unavailable before confirmation.",
      "originalProposal": { "id": "prop_old", "status": "stale", "replacementProposalId": "prop_new", "...": "..." },
      "replacementProposal": { "id": "prop_new", "itemId": "m1", "total": 180, "status": "pending", "...": "..." }
    }
  }
}
```

---

### 5. `POST /api/proposals/:id/cancel`

Cancels a pending proposal. Leaves zero confirmed orders.

- **Headers / Body**: `X-Session-Id` header and/or `{ "sessionId": "unique-session-id" }`
- **Response `200 OK`**: `{ "success": true, "data": { "proposal": { "id": "prop_...", "status": "cancelled", ... } } }`

---

### 6. `GET /api/orders`

Lists confirmed sandbox orders for the session (newest first).

- **Headers**: `X-Session-Id: <sessionId>` (required)
- **Response `200 OK`**: `{ "success": true, "data": { "sessionId": "...", "orders": [ ... ] } }`

---

### 7. `GET /api/orders/last`

Returns the most recent confirmed sandbox order for the session, or `null` if none exists.

- **Headers**: `X-Session-Id: <sessionId>` (required)
- **Response `200 OK`**: `{ "success": true, "data": { "sessionId": "...", "order": { ... } | null } }`

---

### 8. `GET /api/runs/:id`

Returns the persistent observability trace for an agent run, including provider/model/isMock metadata, state transitions, validated tool logs, sanitized tool outcomes, token usage, durations, errors, and device action outcomes.

- **Headers**: `X-Session-Id: <sessionId>` (required)
- **Response `200 OK`**: `{ "success": true, "data": { "trace": { ... } } }`

---

### 9. `POST /api/runs/:id/device-actions`

Records the Android client's reported outcome after attempting Maps handoff. Does not create or modify orders.

- **Headers / Body**: `X-Session-Id` header and/or `sessionId` in body
- **Request Body**

```json
{
  "sessionId": "unique-session-id",
  "actionType": "open_directions",
  "orderId": "ord_...",
  "outcome": "maps_opened",
  "details": "Launched Google Maps intent"
}
```

Allowed `outcome` values:
- `maps_opened`
- `browser_fallback_opened`
- `directions_failed`

- **Response `200 OK`**: `{ "success": true, "data": { "runId": "run_...", "sessionId": "...", "recordedAction": { ... } } }`

---

### 10. Development Evaluation Routes (Disabled when `NODE_ENV=production` or `ENABLE_DEV_ROUTES=false`)

#### `PATCH /api/dev/items/:id`

Updates item availability and/or price for evaluation and increments `version`.

```json
{
  "available": false
}
```
or
```json
{
  "price": 190
}
```

- **Response `200 OK`**: `{ "success": true, "data": { "item": { "itemId": "m4", "available": false, "version": 2, ... } } }`

#### `POST /api/dev/reset`

Restores restaurants and menu items to `data/catalog.json` seed values (incrementing item `version` on existing items) without deleting confirmed orders, proposals, sessions, or traces.

- **Response `200 OK`**: `{ "success": true, "data": { "restaurantsRestored": 2, "itemsRestored": 6, "ordersPreserved": true } }`
