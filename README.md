# Krikbuzz Live — Real-Time AI Cricket Match Centre

Full-stack real-time cricket match centre built for the **India AI Open — Full Stack Developer (Build)** track.

## Features
- **Live Ball-by-Ball Stream (`WS /ws?matchId=demo&since=<seq>`):** Sub-second WebSocket delivery with zero-race-condition reconnect replay (`REPLAYING` buffer -> deduplicated flush -> `LIVE` broadcast) + HTTP catch-up (`GET /api/matches/:id/balls?since=`).
- **Cricket State Machine & Endless Demo Loop:** Accurately separates legal deliveries from wides/no-balls, calculates live batting/bowling scorecards, and auto-loops the `demo` match.
- **Over Run-Bucket Predictions & Leaderboard:** Users lock predictions (`0-5`, `6-10`, `11+`) before an over starts; scored automatically at over completion (`10 pts` exact, `3 pts` adjacent).
- **AI-Moderated & Rate-Limited Fan Chat:** Sliding-window rate limiter (`5 msgs / 10s -> HTTP 429`) + Groq toxicity filter (`HTTP 422` block).
- **Grounded "Ask the Match" + Voice Input:** Deterministic SQL scorecard aggregation passed with `temperature: 0` so the LLM never invents stats, plus Web Speech API voice input.
- **PWA Offline Support & Wicket Alerts:** Service worker + `localStorage` offline scorecard cache and browser push notifications on wickets.

## Architecture & Scaling to 100,000 Fans
1. **Reconnection Replay:** Clients store `lastSeq` and reconnect with `?since=<seq>`. The server marks the socket `isReplaying = true`, streams missed rows from PostgreSQL in `seq` order, buffers incoming live events in `replayBuffer`, flushes deduplicated events, and switches to live streaming.
2. **Zero-Hallucination AI:** All stats are computed deterministically in SQL/JS before invoking Groq (`llama-3.1-8b-instant`, `temperature: 0`). Commentary is generated asynchronously so LLM latency never delays the 3-second ball ticker.
3. **100k Concurrent Fan Scale-Out:** Replace in-memory `matchRooms` with **Redis Pub/Sub** across stateless WebSocket nodes behind a load balancer, and store the latest 300 balls in a **Redis Sorted Set (`ZADD` by `seq`)** for sub-millisecond reconnect replays without hitting PostgreSQL.

## Local Setup & Contract Tests
```bash
# Backend
cd backend && npm install && npm run dev

# Frontend
cd frontend && npm install && npm run dev

# Run 50-client WS load & API contract suite
cd backend && node tests/contract.test.js
```
