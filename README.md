# Lost & Found Detective

A full-stack Lost & Found application with a React + Vite + Tailwind CSS client and a Node.js + Express + SQLite (`better-sqlite3`) server.

## Project Structure

- `/client`: React + Vite + Tailwind CSS frontend
- `/server`: Node.js + Express backend with `better-sqlite3` (`db/`, `routes/`, `services/`)
- `/server/uploads`: Static directory for uploaded images

## Setup

1. Install dependencies in both `server` and `client`:
   ```bash
   cd server && npm install
   cd ../client && npm install
   ```

2. Configure environment variables:
   Copy `server/.env.example` to `server/.env` and set your values:
   ```env
   GEMINI_API_KEY=your_gemini_api_key_here
   PORT=5000
   ```

## Running the App

Start the backend server (port 5000):
```bash
npm run dev:server
```

In a separate terminal, start the Vite dev server (port 5173):
```bash
npm run dev:client
```

- Health check: `GET http://localhost:5000/api/health` -> `{"ok":true}`
- Client: `http://localhost:5173`

## Demo Seed & Reset

With the backend server running on port `5000`, you can seed a scripted demo scenario:

```bash
npm run seed:demo
```

To remove only demo data (`is_demo = 1`) without affecting your real reports:

```bash
npm run reset:demo
```

> **Note:** `seed:demo` only submits the initial demo input reports through `POST /api/reports`. All attribute extraction, matching, ownership verification, and handover recovery plans are produced live by the real Gemini-backed agents.

## Deployment (Render + Vercel)

1. **Backend on Render:**
   - Create a new Web Service from this repo (or use `render.yaml` with Root Directory `server`).
   - Build Command: `npm install` | Start Command: `npm start` | Health Check: `/api/health`.
   - Set environment variables: `GEMINI_API_KEY`, `GEMINI_MODEL=gemini-3.5-flash-lite`, and `CLIENT_ORIGIN=https://your-app.vercel.app`.
2. **Frontend on Vercel:**
   - Import this repo in Vercel with Root Directory `client` (Framework Preset: `Vite`).
   - Update `client/vercel.json` with your actual Render backend URL so `/api/*` and `/uploads/*` proxy to Render.
