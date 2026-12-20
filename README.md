# RT-LMS — Realtime Log Management System

RT-LMS is a full-stack operations dashboard for collecting, streaming, searching and analyzing application logs in real time. It combines a React operations interface, an Express/WebSocket backend, and MongoDB persistence.

## What it includes

- Live service-health dashboard with application/server counts, error-rate analytics, active alerts and a streaming log feed
- Application and server inventory with linked infrastructure, edit/create/delete workflows and destructive-action confirmation
- Manual incident-log generation with severity, application, server and source-IP metadata
- Filtering and expandable structured log details backed by MongoDB
- A constrained read-only browser MongoDB console for `log_entries`, `applications`, `servers` and `alerts`
- Operations runbooks for error-hotspot aggregation, cascade status sync, service-health reports and retention cleanup

## Signal-bay interface

The active dashboard uses a light operations-workspace visual system instead of a generic SaaS template: IBM Plex Sans/Mono typography, severity-colored instrument surfaces, and a live waveform strip that turns the current log stream itself into the dashboard index. The redesign preserves the existing dashboard, resource CRUD, log generation/filtering, MongoDB console, operations runbooks and WebSocket update flows.

## Active architecture

```text
frontend/  React 19 + Vite + Tailwind operations dashboard
backend/   Express REST API + WebSocket broadcaster + MongoDB data access
MongoDB    rtlms database, normally exposed locally on port 28000
```

The backend serves `frontend/dist` automatically when a production build exists.

## Static browser-local demo

The live demo is at [rtlms-dashboard.appwrite.network](https://rtlms-dashboard.appwrite.network/).

When the frontend is served from a static-only host (`.vercel.app` or `.appwrite.network` — neither has the backend), it explicitly switches into a browser-local demo bus instead of showing an empty offline dashboard. The static demo seeds a realistic incident dataset in localStorage, keeps application/server CRUD, log generation, filtering, console queries, alert acknowledgement and operations runbooks usable, and simulates new telemetry locally. Its runbooks execute equivalent browser-local logic rather than canned success text: hotspot and health reports aggregate the selected time window, cascade sync creates/tags real local evidence, and retention cleanup follows the same selective TTL contract as the backend. Write validation and deletion responses also mirror the backend boundaries. This boundary is labeled in the interface; it does not pretend that MongoDB or the WebSocket backend is available. Set `VITE_RTLMS_STATIC_DEMO=1` to exercise the same mode in a local production build.

> Use the `frontend/` and `backend/` directories. The root Create React App files and `temp/` tree are legacy artifacts from earlier iterations, not the active application.

## Run locally

```bash
# MongoDB on the expected local port
docker run -d --name rtlms-mongo -p 28000:27017 mongo:7

# Backend API + WebSocket server
cd backend
npm install
# optional after seeding demo resources: create realistic app ↔ server links
MONGO_URI=mongodb://localhost:28000 node link-demo-topology.js
PORT=5303 MONGO_URI=mongodb://localhost:28000 npm start

# Frontend production build, served by the backend
cd ../frontend
npm install
npm run build
```

Open `http://localhost:5303/` after building. For frontend development, run `npm run dev` inside `frontend/` and use the Vite proxy.

## Verification

```bash
cd frontend
npm run build
npm test   # demo-bus exactness suite — aggregation counts, truncation honesty, runbook contracts
```

The demo-bus exactness suite (`demo-api-exactness.test.mjs`) pins the browser-local demo's arithmetic and truncation disclosure. Browser verification should additionally cover the dashboard, resource CRUD, log generation/filtering, MongoDB console and operations runbooks.

## Safety

RT-LMS has no authentication layer and the operations endpoints can mutate or delete data. Run it only locally or on a trusted internal network. The browser console is intentionally read-only and limited to approved collections and simple `find`, `findOne` and `count` forms.

See `docs/PROJECT_CONTEXT.md` for the detailed API, schema and implementation notes.
