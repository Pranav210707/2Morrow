# Blanket & Winter Drive Tracker (2Morrow)

**AWS Winter Hacks** serverless web application for coordinating neighborhood winter blanket and jacket pickups alongside warming shelter needs, featuring optimistic concurrency protection against double-claiming and double-delivery.

---

## Tech Stack

### Frontend (`/frontend`)
- **React 19** + **Vite**
- **Tailwind CSS v4** (`@tailwindcss/vite`)
- **Lucide React** (`lucide-react`)

### Backend (`/backend`)
- **Node.js 22** (ES Modules) on **AWS Lambda**
- **Amazon API Gateway (HTTP API v2)** (`routeKey` routing + CORS)
- **Amazon DynamoDB** via `@aws-sdk/client-dynamodb` and `@aws-sdk/lib-dynamodb` (built into the AWS Lambda Node.js 22 runtime)
- **Node built-in test runner** (`node:test`) with zero external npm dependencies

---

## Repository Structure

```text
2Morrow/
├── README.md
├── backend/
│   ├── index.mjs                   # AWS Lambda HTTP API v2 handler + DynamoDB logic
│   └── index.test.mjs              # 10 unit tests using an in-memory DynamoDB simulator
└── frontend/
    ├── .env.example                # Example VITE_API_URL configuration
    ├── index.html                  # HTML entry point
    ├── package.json                # Frontend dependencies and Vite scripts
    ├── vite.config.js              # Vite + React + Tailwind CSS v4 config
    └── src/
        ├── App.jsx                 # Dashboard, stat cards, sync controls, 409 conflict alerts
        ├── main.jsx                # React 19 root mount
        ├── index.css               # Tailwind CSS v4 import
        ├── api/
        │   ├── client.js           # HTTP API client, VITE_API_URL handling, mode toggle, ApiError
        │   ├── errors.js           # Structured ApiError (status + parsed JSON body)
        │   └── mockClient.js       # localStorage-backed mock DB with seed data & validation
        └── components/
            ├── Modal.jsx           # Accessible modal wrapper (Escape & backdrop close)
            ├── LogDonationModal.jsx # "+ Log Donation" pickup form modal
            └── AddShelterModal.jsx # "+ Add Shelter" need form modal
```

---

## Prerequisites

- **Node.js** (v22+ recommended for running backend tests with `node:module` hooks; v18+/v20+/v24+ for frontend)
- **npm**
- *(Optional, for live cloud backend)* An **AWS account** with **DynamoDB**, **AWS Lambda (Node.js 22.x)**, and **API Gateway HTTP API v2**

---

## Running Locally

### 1. Run the Frontend Server

From the repository root:

```bash
cd frontend
npm install
npm run dev
```

Vite starts the dev server at `http://localhost:5173/`. When `VITE_API_URL` is unset, the app automatically runs in **Mock Mode (Local)** backed by `localStorage` (`bwdt_mock_db_v1`).

| Frontend Script | Description |
| --- | --- |
| `npm run dev` | Starts the Vite development server with hot module replacement |
| `npm run build` | Builds the production bundle into `frontend/dist/` |
| `npm run preview` | Serves the production build locally for verification |

### 2. Run the Backend Unit Tests

The backend has zero npm dependencies and uses Node's built-in test runner with an ESM loader hook (`node:module`) that mocks `@aws-sdk/client-dynamodb` and `@aws-sdk/lib-dynamodb` against an in-memory DynamoDB simulator:

```bash
node --test backend/index.test.mjs
```

---

## Backend Architecture & AWS Deployment

`backend/index.mjs` exports `handler` (via `createHandler(docClient)`), designed for **API Gateway HTTP API v2** Lambda proxy integration.

### DynamoDB Tables

| Environment Variable | Default Table Name | Partition Key | Stored Attributes |
| --- | --- | --- | --- |
| `PICKUPS_TABLE` | `WinterPickups` | `pickupId` (String) | `location`, `blankets`, `jackets`, `notes`, `status` (`OPEN` \| `CLAIMED` \| `DELIVERED`), `claimedBy`, `claimedAt`, `deliveredTo`, `deliveredAt`, `createdAt` |
| `SHELTERS_TABLE` | `ShelterNeeds` | `shelterId` (String) | `shelterName`, `address`, `neededBlankets`, `neededJackets`, `urgency` (`HIGH` \| `MEDIUM` \| `LOW`), `createdAt`, `updatedAt` |

### API Routes (`routeKey`)

CORS headers (`Access-Control-Allow-Origin: *`, `GET,POST,PATCH,OPTIONS`, `Content-Type,Authorization`) are attached to every response, including `OPTIONS` preflight (`204`) and `500` errors.

| Route Key | Behavior & Validation | Responses |
| --- | --- | --- |
| `GET /pickups` | Paginated `ScanCommand` over `PICKUPS_TABLE`, sorted newest-first by `createdAt` | `200 { pickups }` |
| `POST /pickups` | Validates `location` (required, ≤ 120 chars), `blankets` & `jackets` (non-negative ints, `blankets + jackets >= 1`), `notes` (optional, ≤ 500 chars) | `201 { pickup }`, `400` |
| `PATCH /pickups/{id}/claim` | Validates `volunteerName` (required, ≤ 120 chars). Conditional `UpdateCommand` (`#s = :open`) transitions `OPEN` → `CLAIMED` | `200 { pickup }`, `400`, `404`, `409 { error, message, currentStatus, claimedBy }` |
| `PATCH /pickups/{id}/deliver` | Validates `shelterId` and `volunteerName` (required, ≤ 120 chars). Enforces `CLAIMED` status, `claimedBy === volunteerName`, and unfulfilled shelter (`neededBlankets > 0 \|\| neededJackets > 0`), then executes an atomic `TransactWriteCommand` (retrying up to 5 times on concurrent shelter edits) clamping shelter needs at `0` | `200 { pickup, shelter }`, `400`, `404`, `409` |
| `GET /shelters` | Paginated `ScanCommand` over `SHELTERS_TABLE`, sorted `HIGH` → `MEDIUM` → `LOW` then `createdAt` | `200 { shelters }` |
| `POST /shelters` | Validates `shelterName` & `address` (required, ≤ 120 chars), `neededBlankets` & `neededJackets` (non-negative ints), `urgency` (`HIGH` \| `MEDIUM` \| `LOW`) | `201 { shelter }`, `400` |

### Connecting Frontend to the Deployed AWS API

1. Deploy `backend/index.mjs` to AWS Lambda (`Node.js 22.x`) behind an API Gateway HTTP API v2 with the routes above and DynamoDB permissions for `WinterPickups` and `ShelterNeeds`.
2. Copy `frontend/.env.example` to `frontend/.env` and set your API Gateway invoke URL (trailing slashes are stripped automatically by `src/api/client.js`):
   ```bash
   cp frontend/.env.example frontend/.env
   ```
   ```env
   VITE_API_URL=https://<api-id>.execute-api.<region>.amazonaws.com
   ```
3. Restart `npm run dev` (or rebuild with `npm run build`). When `VITE_API_URL` is configured, a **Live AWS API / Mock DB** toggle appears in the top bar.

---

## Key Frontend Features

- **Top Bar & Live Summary Cards**:
  - **Total Blankets Available**: Counts blankets from `OPEN` pickups only (plus open jacket counts).
  - **Open Pickups**: Count of `OPEN` pickups alongside `claimed` and `delivered` totals.
  - **High-Urgency Shelters**: Count of `HIGH` urgency shelters that still have remaining needs (`> 0`).
  - **Volunteer Name (`sessionStorage`)**: Stored per browser tab so side-by-side tabs represent separate volunteers.
  - **Auto-sync (5s) Toggle**: Defaults to `OFF`; polls every 5 seconds when toggled `ON`.
  - **Refresh & Reset Demo**: Manual refresh button, plus a `Reset Demo` button in Mock Mode to restore initial seed data.
- **Two-Column Dashboard**:
  - **Left — Drop-Off Pickups**: Filter tabs (`All`, `Open`, `Claimed`, `Delivered`), `+ Log Donation` modal, `Claim Pickup` action on `OPEN` pickups, and destination shelter selector + `Mark Delivered` on `CLAIMED` pickups.
  - **Right — Shelter Needs**: `+ Add Shelter` modal, sorted `HIGH` → `MEDIUM` → `LOW`, showing a green **Fulfilled** state when a shelter reaches `0` remaining needs.
- **Validation & `409 Conflict` Handling**:
  - Enforces `120`-character limits on short fields, `500`-character limits on notes, non-negative whole-number counts, and status preconditions (`OPEN` on claim, `CLAIMED` on deliver).
  - On `409 Conflict`, displays a conflict banner (`"You already claimed this pickup."` if `claimedBy` matches the current tab's Volunteer Name, or `"Too late! Already claimed by another volunteer."` with `claimedBy`) and automatically refreshes the dashboard.

---

## Testing the Two-Tab 409 Conflict Demo (Mock Mode)

1. Start `npm run dev` with `VITE_API_URL` unset (or switch the header toggle to **Mock DB**).
2. Open `http://localhost:5173/` in **two side-by-side browser tabs** (keep **Auto-sync (5s)** `OFF` in both).
3. Enter a different **Volunteer Name** in each tab (e.g., `Maya` in Tab 1, `Alex` in Tab 2 — `sessionStorage` isolates them per tab while `localStorage` shares the mock database).
4. In Tab 1, click **Claim Pickup** on an `OPEN` pickup.
5. Without refreshing Tab 2, click **Claim Pickup** on that same pickup in Tab 2.
6. Tab 2 receives a `409 Conflict` from `mockClient`, displays the conflict banner naming `Maya`, and automatically refreshes the pickup list.
