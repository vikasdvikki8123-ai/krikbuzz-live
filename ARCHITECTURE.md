# Krikbuzz Live — System Architecture & Engineering Trade-Offs

## 1. High-Level System Diagram
```mermaid
flowchart LR
  Client[React + Tailwind PWA] <-->|WS + seq Replay| WS[Node.js WebSocket Server]
  Client <-->|REST + JWT| API[Express API]
  Sim[Live Delivery Simulator] -->|Persist & Broadcast| WS
  Sim --> DB[(Neon PostgreSQL)]
  API --> DB
  API <-->|Grounded Q&A & Moderation| Groq[Groq LLM llama-3.3-70b]
```

## 2. Core Data Model (PostgreSQL)
* **`users`:** `id`, `name`, `email` (unique), `password_hash`, `created_at`
* **`deliveries`:** `seq` (monotonic BIGSERIAL), `match_id`, `innings`, `over_number`, `ball_number`, `batter`, `bowler`, `runs_batter`, `runs_extra`, `extra_type`, `is_wicket`, `total_runs`, `total_wickets`, `commentary`
* **`predictions`:** `id`, `user_id`, `match_id`, `innings`, `over_number`, `bucket` (`0-5`, `6-10`, `11+`), `points_awarded`, `settled`
* **`chat_messages`:** `id`, `match_id`, `user_id`, `user_name`, `text`, `created_at`

## 3. Key Technical Trade-Offs
* **Monotonic Sequence (`seq`) Replay vs. Stateless Broadcast:** Rather than pure fire-and-forget WebSockets (which drop balls on mobile network switches), every delivery is persisted with an incrementing `seq` ID. Reconnecting clients pass `?since=<lastSeq>` so the server buffers incoming deliveries while fetching missed rows from Postgres and deduplicates on the client.
* **Grounded LLM + Deterministic SQL Fallback:** `POST /ask` injects verified live scorecard aggregates into Groq (`temperature: 0`) so the model never hallucinates match state, falling back cleanly to deterministic SQL responses if rate-limited or offline.
* **Single-Node Simulator vs. Multi-Node Scale:** Built as a single-process Express + `ws` monolith for rapid deployment on Render; scales horizontally to 100k+ concurrent fans by isolating the simulator as a leader worker publishing to **Redis Pub/Sub** across stateless WebSocket pods with **PgBouncer + Postgres read replicas**.
*
