import assert from 'node:assert/strict';
import WebSocket from 'ws';

const BASE = process.env.API_URL || 'http://localhost:5000';
const WS_BASE = process.env.WS_URL || 'ws://localhost:5000/ws';

async function req(path, opts = {}) {
  const { headers = {}, ...rest } = opts;
  const res = await fetch(`${BASE}${path}`, {
    ...rest,
    headers: { 'Content-Type': 'application/json', ...headers }
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}
async function runTests() {
  console.log('🧪 Starting Krikbuzz Live Contract & 50-Client WS Load Tests...\n');

  const health = await req('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.body.status, 'ok');
  console.log('✅ 1. GET /api/health -> 200 OK');

  const email = `fan_${Date.now()}@test.com`;
  const signup = await req('/api/auth/signup', {
    method: 'POST',
    body: JSON.stringify({ name: 'TestFan', email, password: 'Password123!' })
  });
  assert.equal(signup.status, 201);
  assert.ok(signup.body.token);
  const token = signup.body.token;
  console.log('✅ 2. POST /api/auth/signup -> JWT issued');

  const simBlocked = await req('/api/matches/demo/simulate', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ action: 'step' })
  });
  assert.equal(simBlocked.status, 403);
  console.log('✅ 3. POST /api/matches/demo/simulate (fan) -> 403 Forbidden');

  const unknownAsk = await req('/api/matches/demo/ask', {
    method: 'POST',
    body: JSON.stringify({ question: 'What is the stadium pitch temperature in Celsius?' })
  });
  assert.equal(unknownAsk.status, 200);
  assert.ok(unknownAsk.body.answer.toLowerCase().includes('not have enough match data'));
  console.log('✅ 4. POST /api/matches/demo/ask -> Refuses hallucination cleanly');

  const toxic = await req('/api/matches/demo/chat', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ text: 'You are a total idiot and stupid' })
  });
  assert.equal(toxic.status, 422);
  console.log('✅ 5. POST /api/matches/demo/chat (toxic) -> 422 Blocked');

  for (let i = 1; i <= 4; i++) {
    const okMsg = await req('/api/matches/demo/chat', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ text: `Go India! Cheer #${i}` })
    });
    assert.equal(okMsg.status, 201);
  }
  const rateLimited = await req('/api/matches/demo/chat', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ text: 'Spam #6' })
  });
  assert.equal(rateLimited.status, 429);
  console.log('✅ 6. POST /api/matches/demo/chat (>5 msgs/10s) -> 429 Rate Limited');

  const ballsRes = await req('/api/matches/demo/balls?since=0');
  const latestSeq = ballsRes.body.balls.at(-1)?.seq || 0;
  const replayFrom = Math.max(0, latestSeq - 3);

  const clients = await Promise.all(
    Array.from({ length: 50 }, (_, idx) => {
      return new Promise((resolve, reject) => {
        const start = Date.now();
        const received = [];
        const ws = new WebSocket(`${WS_BASE}?matchId=demo&since=${replayFrom}`);
        ws.on('message', (raw) => {
          const msg = JSON.parse(raw.toString());
          if (msg.type === 'ball') {
            received.push(msg.seq);
            if (msg.seq >= latestSeq) {
              const latency = Date.now() - start;
              ws.close();
              resolve({ idx, received, latency });
            }
          }
        });
        ws.on('error', reject);
        setTimeout(() => {
          ws.close();
          resolve({ idx, received, latency: Date.now() - start });
        }, 4000);
      });
    })
  );

  const maxLatency = Math.max(...clients.map((c) => c.latency));
  assert.equal(clients.length, 50);
  assert.ok(maxLatency < 1500, `Max latency too high: ${maxLatency}ms`);
  console.log(`✅ 7. 50 Concurrent WS Clients replayed & synced (max latency: ${maxLatency}ms)`);
  console.log('\n🎉 ALL CONTRACT & LOAD TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});