import http from 'http';
import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
import { WebSocketServer } from 'ws';
import { pool, initDB } from './db.js';
import { generateNextBall, computeScorecard } from './cricketEngine.js';
import { moderateChatMessage, answerMatchQuestion } from './aiService.js';

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

const JWT_SECRET = process.env.JWT_SECRET || 'krikbuzz_super_secret_2026';
const PORT = process.env.PORT || 5000;

function authRequired(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Missing token' });

  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

function adminRequired(req, res, next) {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ error: 'Admin role required' });
  }
  next();
}

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.post('/api/auth/signup', async (req, res) => {
  try {
    const { name, email, password, role } = req.body || {};
    if (!email || !password) return res.status(400).json({ error: 'Email and password required' });

    const assignedRole = role === 'admin' ? 'admin' : 'fan';
    const hash = await bcrypt.hash(password, 10);
    const displayName = name || email.split('@')[0];

    const { rows } = await pool.query(
      'INSERT INTO users (name, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id, name, email, role',
      [displayName, email.toLowerCase().trim(), hash, assignedRole]
    );

    const user = rows[0];
    const token = jwt.sign({ id: user.id, email: user.email, name: user.name, role: user.role }, JWT_SECRET, { expiresIn: '7d' });
    res.status(201).json({ token, user });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'Email already registered' });
    res.status(500).json({ error: 'Signup failed' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) return res.status(400).json({ error: 'Email and password required' });

    const { rows } = await pool.query('SELECT * FROM users WHERE email = $1', [email.toLowerCase().trim()]);
    if (rows.length === 0) return res.status(401).json({ error: 'Invalid credentials' });

    const user = rows[0];
    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) return res.status(401).json({ error: 'Invalid credentials' });

    const token = jwt.sign({ id: user.id, email: user.email, name: user.name, role: user.role }, JWT_SECRET, { expiresIn: '7d' });
    res.json({
      token,
      user: { id: user.id, name: user.name, email: user.email, role: user.role }
    });
  } catch {
    res.status(500).json({ error: 'Login failed' });
  }
});

app.get('/api/matches', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM matches ORDER BY id ASC');
  res.json({ matches: rows });
});

app.get('/api/matches/:id/scorecard', async (req, res) => {
  try {
    const scorecard = await computeScorecard(req.params.id);
    res.json(scorecard);
  } catch {
    res.status(500).json({ error: 'Failed to load scorecard' });
  }
});

app.get('/api/matches/:id/balls', async (req, res) => {
  const since = parseInt(req.query.since || '0', 10);
  const { rows } = await pool.query(
    'SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC',
    [req.params.id, Number.isNaN(since) ? 0 : since]
  );
  res.json({ balls: rows });
});

app.post('/api/matches/:id/predictions', authRequired, async (req, res) => {
  try {
    const { innings = 1, over, bucket } = req.body || {};
    if (typeof over !== 'number' || !['0-5', '6-10', '11+'].includes(bucket)) {
      return res.status(400).json({ error: 'Valid numeric over and bucket (0-5, 6-10, 11+) required' });
    }

    const { rows: lastBall } = await pool.query(
      'SELECT innings, legal_ball_count FROM balls WHERE match_id = $1 ORDER BY seq DESC LIMIT 1',
      [req.params.id]
    );

    if (lastBall.length > 0) {
      const currInnings = lastBall[0].innings;
      const currentOver = Math.floor(lastBall[0].legal_ball_count / 6);
      if (innings < currInnings || (innings === currInnings && over <= currentOver)) {
        return res.status(409).json({ error: 'Prediction window closed: over has already started or ended' });
      }
    }

    const { rows } = await pool.query(
      'INSERT INTO predictions (user_id, match_id, innings, over_num, bucket) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [req.user.id, req.params.id, innings, over, bucket]
    );
    res.status(201).json({ prediction: rows[0] });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'You already predicted for this over' });
    res.status(500).json({ error: 'Failed to submit prediction' });
  }
});

app.get('/api/matches/:id/leaderboard', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT u.id AS "userId", u.name, COALESCE(SUM(p.points_awarded), 0)::int AS points, COUNT(p.id)::int AS predictions
     FROM users u
     LEFT JOIN predictions p ON p.user_id = u.id AND p.match_id = $1
     GROUP BY u.id, u.name
     ORDER BY points DESC, predictions DESC, u.id ASC
     LIMIT 50`,
    [req.params.id]
  );
  res.json({ leaderboard: rows });
});

const chatBuckets = new Map();

app.get('/api/matches/:id/chat', async (req, res) => {
  const { rows } = await pool.query(
    'SELECT * FROM chat_messages WHERE match_id = $1 ORDER BY id DESC LIMIT 50',
    [req.params.id]
  );
  res.json({ messages: rows.reverse() });
});

app.post('/api/matches/:id/chat', authRequired, async (req, res) => {
  try {
    const text = (req.body?.text || '').trim();
    if (!text) return res.status(400).json({ error: 'Message text required' });

    const now = Date.now();
    const timestamps = (chatBuckets.get(req.user.id) || []).filter((t) => now - t < 10000);
    if (timestamps.length >= 5) {
      return res.status(429).json({ error: 'Rate limit exceeded: max 5 messages per 10 seconds' });
    }
    timestamps.push(now);
    chatBuckets.set(req.user.id, timestamps);

    const mod = await moderateChatMessage(text);
    if (!mod || !mod.allowed) {
      return res.status(422).json({ error: mod?.reason || 'Message blocked by moderation' });
    }

    const { rows } = await pool.query(
      'INSERT INTO chat_messages (match_id, user_id, user_name, text) VALUES ($1, $2, $3, $4) RETURNING *',
      [req.params.id, req.user.id, req.user.name, text]
    );

    const msg = rows[0];
    broadcastToMatch(req.params.id, { type: 'chat', ...msg });
    res.status(201).json({ message: msg });
  } catch (err) {
    console.error('CHAT ROUTE ERROR:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/matches/:id/ask', async (req, res) => {
  try {
    const question = (req.body?.question || '').trim();
    if (!question) return res.status(400).json({ error: 'Question is required' });

    const scorecard = await computeScorecard(req.params.id);
    const answer = await answerMatchQuestion(question, scorecard);
    res.json({ answer });
  } catch {
    res.status(500).json({ error: 'Failed to answer match question' });
  }
});

const activeSimulators = new Map();

function startMatchLoop(matchId, intervalMs = 3000) {
  if (activeSimulators.has(matchId)) return;
  const timer = setInterval(async () => {
    try {
      await generateNextBall(matchId, broadcastToMatch);
    } catch (err) {
      console.error('Tick error:', err.message);
    }
  }, intervalMs);
  activeSimulators.set(matchId, timer);
  console.log(`🏏 Live simulator running for match: ${matchId}`);
}

app.post('/api/matches/:id/simulate', authRequired, adminRequired, async (req, res) => {
  const action = req.body?.action || 'start';
  const matchId = req.params.id;

  if (action === 'stop') {
    const timer = activeSimulators.get(matchId);
    if (timer) clearInterval(timer);
    activeSimulators.delete(matchId);
    return res.json({ status: 'stopped', matchId });
  }

  if (action === 'step') {
    const ball = await generateNextBall(matchId, broadcastToMatch);
    return res.json({ status: 'stepped', ball });
  }

  startMatchLoop(matchId, req.body?.intervalMs || 3000);
  res.json({ status: 'running', matchId });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });
const matchRooms = new Map();

function broadcastToMatch(matchId, payload) {
  const room = matchRooms.get(matchId);
  if (!room) return;
  const raw = JSON.stringify(payload);

  for (const client of room) {
    if (client.readyState !== 1) continue;
    if (client.isReplaying) {
      client.replayBuffer.push(payload);
    } else {
      client.send(raw);
    }
  }
}

wss.on('connection', async (ws, req) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const matchId = url.searchParams.get('matchId') || 'demo';
  const since = parseInt(url.searchParams.get('since') || '0', 10);

  ws.isReplaying = true;
  ws.replayBuffer = new Array();

  if (!matchRooms.has(matchId)) matchRooms.set(matchId, new Set());
  matchRooms.get(matchId).add(ws);

  try {
    const { rows: missed } = await pool.query(
      'SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC',
      [matchId, Number.isNaN(since) ? 0 : since]
    );

    let lastSentSeq = Number.isNaN(since) ? 0 : since;
    for (const ball of missed) {
      if (ws.readyState === 1) {
        ws.send(JSON.stringify({ type: 'ball', ...ball }));
        lastSentSeq = ball.seq;
      }
    }for (const event of ws.replayBuffer) {
      if (ws.readyState !== 1) break;
      if (event.type === 'ball' && event.seq <= lastSentSeq) continue;
      ws.send(JSON.stringify(event));
      if (event.type === 'ball') lastSentSeq = event.seq;
    }
  } catch (err) {
    console.error('WS replay error:', err.message);
  } finally {
    ws.isReplaying = false;
    ws.replayBuffer = new Array();
  }

  ws.on('close', () => {
    const room = matchRooms.get(matchId);
    if (room) room.delete(ws);
  });
});

initDB()
  .then(() => {
    server.listen(PORT, () => {
      console.log(`🚀 Krikbuzz Live backend listening on http://localhost:${PORT}`);
      startMatchLoop('demo', 3000);
    });
  })
  .catch((err) => {
    console.error('Failed to initialize DB:', err);
    process.exit(1);
  });