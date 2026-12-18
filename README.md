# Blanket & Winter Drive Tracker (2Morrow)

**AWS Winter Hacks** community relief dashboard for coordinating neighborhood winter blanket and jacket pickups alongside warming shelter needs.

---

## Frontend Tech Stack

- **React 19** + **Vite**
- **Tailwind CSS v4** (`@tailwindcss/vite`)
- **Lucide React** (`lucide-react`)

---

## Prerequisites

- **Node.js** (v18+ or v20+ / v24+ recommended) and **npm**

---

## How to Run the Frontend Server

From the repository root:

```bash
cd frontend
npm install
npm run dev
```

Vite will start the local development server (by default at `http://localhost:5173/`).

### Available Frontend Scripts

Run these inside `frontend/`:

| Command | Description |
| --- | --- |
| `npm run dev` | Starts the Vite development server with hot module replacement |
| `npm run build` | Builds the production bundle into `frontend/dist/` |
| `npm run preview` | Serves the production build locally for verification |

---

## Environment Configuration (Mock Mode vs. Live AWS API)

By default, when `VITE_API_URL` is **unset**, the frontend automatically runs in **Mock Mode (Local)** using `localStorage`.

To connect the frontend to a deployed AWS API Gateway backend:

1. Copy `frontend/.env.example` to `frontend/.env`:
   ```bash
   cp frontend/.env.example frontend/.env
   ```
2. Set `VITE_API_URL` (trailing slashes are stripped automatically by `src/api/client.js`):
   ```env
   VITE_API_URL=https://<api-id>.execute-api.<region>.amazonaws.com
   ```
3. Restart `npm run dev` so Vite picks up the environment variable.
4. When `VITE_API_URL` is configured, a **Live AWS API / Mock DB** toggle appears in the header so you can switch between live requests and the local mock database at any time.

### Expected Backend REST Endpoints

`frontend/src/api/client.js` communicates with:

- `GET /pickups` — list all drop-off pickups
- `POST /pickups` — create a pickup (`{ location, blankets, jackets, notes }`)
- `PATCH /pickups/{id}/claim` — claim an `OPEN` pickup (`{ volunteerName }`)
- `PATCH /pickups/{id}/deliver` — mark a `CLAIMED` pickup delivered (`{ shelterId }`)
- `GET /shelters` — list all shelters
- `POST /shelters` — add a shelter need (`{ shelterName, address, neededBlankets, neededJackets, urgency }`)

---

## Frontend Structure

```text
frontend/
├── .env.example                    # Example VITE_API_URL config
├── index.html                      # HTML entry point
├── package.json                    # Dependencies and Vite scripts
├── vite.config.js                  # Vite + React + Tailwind CSS v4 config
└── src/
    ├── App.jsx                     # Main dashboard, stats, sync controls, 409 conflict handling
    ├── main.jsx                    # React 19 root mount
    ├── index.css                   # Tailwind CSS import
    ├── api/
    │   ├── client.js               # HTTP API client, VITE_API_URL handling, mode switcher, ApiError
    │   ├── errors.js               # Structured ApiError (status + parsed JSON body)
    │   └── mockClient.js           # localStorage-backed mock DB with seed data & validation
    └── components/
        ├── Modal.jsx               # Accessible modal wrapper (Escape & backdrop close)
        ├── LogDonationModal.jsx    # "+ Log Donation" pickup form modal
        └── AddShelterModal.jsx     # "+ Add Shelter" need form modal
```

---

## Key Frontend Features

- **Top Bar & Live Summary Cards**:
  - **Total Blankets Available**: Counts blankets from `OPEN` pickups only (plus open jacket counts).
  - **Open Pickups**: Count of `OPEN` pickups alongside `claimed` and `delivered` totals.
  - **High-Urgency Shelters**: Count of `HIGH` urgency shelters that still have remaining needs (`> 0`).
  - **Volunteer Name (`sessionStorage`)**: Stored per browser tab so two tabs can act as separate volunteers.
  - **Auto-sync (5s) Toggle**: Defaults to `OFF`; polls every 5 seconds when turned `ON`.
  - **Refresh & Reset Demo**: Manual refresh button, plus a `Reset Demo` button in Mock Mode to restore initial seed records.
- **Two-Column Dashboard**:
  - **Left — Drop-Off Pickups**: Filter tabs (`All`, `Open`, `Claimed`, `Delivered`), `+ Log Donation` modal, `Claim Pickup` action on `OPEN` pickups, and destination shelter selector + `Mark Delivered` on `CLAIMED` pickups.
  - **Right — Shelter Needs**: `+ Add Shelter` modal, sorted `HIGH` → `MEDIUM` → `LOW`, with a green **Fulfilled** state when a shelter reaches `0` remaining needs.
- **Validation & `409 Conflict` Handling**:
  - Enforces `120`-character limits on short text inputs, `500`-character limits on notes, non-negative whole-number item counts, and status preconditions (`OPEN` on claim, `CLAIMED` on deliver).
  - On a `409 Conflict` response, displays a conflict alert banner (`"You already claimed this pickup."` if `claimedBy` matches the current tab's Volunteer Name, or `"Too late! Already claimed by another volunteer."` showing `claimedBy`) and automatically refreshes the dashboard.

---

## Testing the Two-Tab 409 Conflict Demo (Mock Mode)

1. Start `npm run dev` with `VITE_API_URL` unset (or switch the header toggle to **Mock DB**).
2. Open the app in **two side-by-side browser tabs** (leave **Auto-sync (5s)** `OFF` in both).
3. Enter a different **Volunteer Name** in each tab (e.g., `Maya` in Tab 1, `Alex` in Tab 2 — `sessionStorage` isolates them per tab while `localStorage` shares the mock database).
4. In Tab 1, click **Claim Pickup** on an `OPEN` pickup.
5. Without refreshing Tab 2, click **Claim Pickup** on that same pickup in Tab 2.
6. Tab 2 will receive a `409 Conflict` from `mockClient`, display the conflict banner naming `Maya`, and automatically refresh the pickup list.
