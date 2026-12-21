import { pool } from './db.js';
import { buildFallbackCommentary, generateAICommentary } from './aiService.js';

const IND_BATTERS = ['Rohit Sharma', 'Virat Kohli', 'Suryakumar Yadav', 'Rishabh Pant', 'Hardik Pandya', 'Ravindra Jadeja', 'Axar Patel', 'Arshdeep Singh', 'Jasprit Bumrah', 'Kuldeep Yadav', 'Mohammed Siraj'];
const AUS_BOWLERS = ['Mitchell Starc', 'Pat Cummins', 'Josh Hazlewood', 'Adam Zampa', 'Glenn Maxwell', 'Marcus Stoinis'];
const AUS_BATTERS = ['Travis Head', 'Mitchell Marsh', 'Glenn Maxwell', 'Marcus Stoinis', 'Tim David', 'Matthew Wade', 'Pat Cummins', 'Mitchell Starc', 'Adam Zampa', 'Josh Hazlewood', 'Nathan Ellis'];
const IND_BOWLERS = ['Jasprit Bumrah', 'Arshdeep Singh', 'Mohammed Siraj', 'Hardik Pandya', 'Kuldeep Yadav', 'Axar Patel'];

export function getBucket(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function calculatePredictionPoints(predictedBucket, actualRuns) {
  const actualBucket = getBucket(actualRuns);
  if (predictedBucket === actualBucket) return 10;
  const order = ['0-5', '6-10', '11+'];
  if (Math.abs(order.indexOf(predictedBucket) - order.indexOf(actualBucket)) === 1) return 3;
  return 0;
}

export async function computeScorecard(matchId) {
  const { rows: balls } = await pool.query(
    'SELECT * FROM balls WHERE match_id = $1 ORDER BY seq ASC',
    [matchId]
  );

  const batters = {};
  const bowlers = {};
  let totalRuns = 0;
  let totalWickets = 0;
  let legalBalls = 0;
  let currentInnings = 1;

  for (const b of balls) {
    if (b.innings !== currentInnings) {
      currentInnings = b.innings;
      totalRuns = 0;
      totalWickets = 0;
      legalBalls = 0;
      for (const k of Object.keys(batters)) delete batters[k];
      for (const k of Object.keys(bowlers)) delete bowlers[k];
    }

    totalRuns = b.total_runs;
    totalWickets = b.total_wickets;
    legalBalls = b.legal_ball_count;

    if (!batters[b.batter]) batters[b.batter] = { name: b.batter, runs: 0, balls: 0, fours: 0, sixes: 0, out: false };
    if (!bowlers[b.bowler]) bowlers[b.bowler] = { name: b.bowler, legalBalls: 0, runs: 0, wickets: 0 };

    if (b.extra_type !== 'wide') {
      batters[b.batter].balls += 1;
      batters[b.batter].runs += b.runs;
      if (b.runs === 4) batters[b.batter].fours += 1;
      if (b.runs === 6) batters[b.batter].sixes += 1;
    }
    if (b.is_wicket) batters[b.batter].out = true;

    bowlers[b.bowler].runs += b.runs + b.extras;
    if (!b.extra_type) bowlers[b.bowler].legalBalls += 1;
    if (b.is_wicket && b.wicket_type !== 'Run Out') bowlers[b.bowler].wickets += 1;
  }

  const overs = `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
  const runRate = legalBalls > 0 ? ((totalRuns / legalBalls) * 6).toFixed(2) : '0.00';

  const batterList = Object.values(batters).map((p) => ({
    ...p,
    strikeRate: p.balls > 0 ? ((p.runs / p.balls) * 100).toFixed(1) : '0.0'
  }));

  const bowlerList = Object.values(bowlers).map((bw) => ({
    ...bw,
    overs: `${Math.floor(bw.legalBalls / 6)}.${bw.legalBalls % 6}`,
    economy: bw.legalBalls > 0 ? ((bw.runs / bw.legalBalls) * 6).toFixed(2) : '0.00'
  }));

  return {
    matchId,
    innings: currentInnings,
    totalRuns,
    totalWickets,
    legalBalls,
    currentOver: Math.floor(legalBalls / 6),
    overs,
    runRate,
    batters: batterList,
    bowlers: bowlerList,
    recentBalls: balls.slice(-12)
  };
}

export async function generateNextBall(matchId, broadcastFn) {
  const { rows: lastRows } = await pool.query(
    'SELECT * FROM balls WHERE match_id = $1 ORDER BY seq DESC LIMIT 1',
    [matchId]
  );

  let seq = 1;
  let innings = 1;
  let legalBallCount = 0;
  let totalRuns = 0;
  let totalWickets = 0;

  if (lastRows.length > 0) {
    const last = lastRows[0];
    seq = last.seq + 1;
    innings = last.innings;
    legalBallCount = last.legal_ball_count;
    totalRuns = last.total_runs;
    totalWickets = last.total_wickets;

    if (legalBallCount >= 30 || totalWickets >= 10) {
      innings = innings === 1 ? 2 : 1;
      legalBallCount = 0;
      totalRuns = 0;
      totalWickets = 0;
    }
  }

  const battingLineup = innings === 1 ? IND_BATTERS : AUS_BATTERS;
  const bowlingLineup = innings === 1 ? AUS_BOWLERS : IND_BOWLERS;

  const overNum = Math.floor(legalBallCount / 6);
  const strikerIdx = Math.min(totalWickets, battingLineup.length - 1);
  const batter = battingLineup[strikerIdx];
  const bowler = bowlingLineup[overNum % bowlingLineup.length];

  const roll = Math.random();
  let runs = 0;
  let extras = 0;
  let extraType = null;
  let isWicket = false;
  let wicketType = null;

  if (roll < 0.06) {
    extraType = 'wide';
    extras = 1;
  } else if (roll < 0.09) {
    extraType = 'noball';
    extras = 1;
    runs = Math.random() < 0.5 ? 1 : 4;
  } else if (roll < 0.16) {
    isWicket = true;
    wicketType = ['Caught', 'Bowled', 'LBW'][Math.floor(Math.random() * 3)];
  } else if (roll < 0.42) {
    runs = 0;
  } else if (roll < 0.72) {
    runs = 1;
  } else if (roll < 0.82) {
    runs = 2;
  } else if (roll < 0.93) {
    runs = 4;
  } else {
    runs = 6;
  }

  const isLegal = !extraType;
  if (isLegal) legalBallCount += 1;
  if (isWicket) totalWickets += 1;
  totalRuns += runs + extras;

  const ballInOver = isLegal ? ((legalBallCount - 1) % 6) + 1 : (legalBallCount % 6) + 1;
  const displayOver = Math.floor((isLegal ? legalBallCount - 1 : legalBallCount) / 6);

  const draftBall = {
    match_id: matchId,
    seq,
    innings,
    over_num: displayOver,
    ball_in_over: ballInOver,
    legal_ball_count: legalBallCount,
    batter,
    bowler,
    runs,
    extras,
    extra_type: extraType,
    is_wicket: isWicket,
    wicket_type: wicketType,
    total_runs: totalRuns,
    total_wickets: totalWickets
  };

  const immediateCommentary = buildFallbackCommentary(draftBall);

  const { rows: inserted } = await pool.query(
    `INSERT INTO balls (
      match_id, seq, innings, over_num, ball_in_over, legal_ball_count,
      batter, bowler, runs, extras, extra_type, is_wicket, wicket_type,
      commentary, total_runs, total_wickets
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
    RETURNING *`,
    [
      matchId, seq, innings, displayOver, ballInOver, legalBallCount,
      batter, bowler, runs, extras, extraType, isWicket, wicketType,
      immediateCommentary, totalRuns, totalWickets
    ]
  );

  const savedBall = inserted[0];

  broadcastFn(matchId, { type: 'ball', ...savedBall });

  if (isLegal && legalBallCount % 6 === 0) {
    const completedOver = displayOver;
    const { rows: overBalls } = await pool.query(
      'SELECT COALESCE(SUM(runs + extras), 0)::int AS over_runs FROM balls WHERE match_id = $1 AND innings = $2 AND over_num = $3',
      [matchId, innings, completedOver]
    );
    const actualRuns = overBalls[0].over_runs;

    const { rows: preds } = await pool.query(
      'SELECT * FROM predictions WHERE match_id = $1 AND innings = $2 AND over_num = $3 AND scored = FALSE',
      [matchId, innings, completedOver]
    );

    for (const p of preds) {
      const pts = calculatePredictionPoints(p.bucket, actualRuns);
      await pool.query(
        'UPDATE predictions SET points_awarded = $1, scored = TRUE WHERE id = $2',
        [pts, p.id]
      );
    }

    if (preds.length > 0) {
      broadcastFn(matchId, { type: 'leaderboard_update', innings, over: completedOver, actualRuns });
    }
  }

  generateAICommentary(savedBall, { total_runs: totalRuns, total_wickets: totalWickets })
    .then(async (aiLine) => {
      if (aiLine && aiLine !== immediateCommentary) {
        await pool.query('UPDATE balls SET commentary = $1 WHERE id = $2', [aiLine, savedBall.id]);
        broadcastFn(matchId, { type: 'commentary_update', seq: savedBall.seq, commentary: aiLine });
      }
    })
    .catch(() => {});

  return savedBall;
}