import Groq from 'groq-sdk';
import dotenv from 'dotenv';

dotenv.config();

const groq = process.env.GROQ_API_KEY
  ? new Groq({ apiKey: process.env.GROQ_API_KEY })
  : null;

const MODEL = 'llama-3.1-8b-instant';

export function buildFallbackCommentary(ball) {
  if (ball.is_wicket) return `OUT! ${ball.batter} departs (${ball.wicket_type}) off ${ball.bowler}!`;
  if (ball.extra_type === 'wide') return `Wide ball down the leg side by ${ball.bowler}.`;
  if (ball.extra_type === 'noball') return `No ball! Free hit coming up after ${ball.bowler} oversteps.`;
  if (ball.runs === 6) return `MASSIVE SIX! ${ball.batter} launches ${ball.bowler} into the stands!`;
  if (ball.runs === 4) return `CRACKING FOUR! ${ball.batter} pierces the gap off ${ball.bowler}.`;
  if (ball.runs === 0) return `Dot ball. Tight line from ${ball.bowler} to ${ball.batter}.`;
  return `${ball.runs} run(s) taken by ${ball.batter} off ${ball.bowler}.`;
}

export async function generateAICommentary(ball, matchState) {
  const fallback = buildFallbackCommentary(ball);
  if (!groq) return fallback;

  try {
    const res = await groq.chat.completions.create({
      model: MODEL,
      temperature: 0.4,
      max_tokens: 45,
      messages: [
        {
          role: 'system',
          content: 'You are an energetic live T20 cricket commentator. Write ONE punchy, accurate 1-sentence commentary line strictly matching the exact ball event provided. Never invent runs or players.'
        },
        {
          role: 'user',
          content: JSON.stringify({
            batter: ball.batter,
            bowler: ball.bowler,
            runs: ball.runs,
            extra_type: ball.extra_type,
            is_wicket: ball.is_wicket,
            wicket_type: ball.wicket_type,
            score: `${matchState.total_runs}/${matchState.total_wickets}`,
            over: `${ball.over_num}.${ball.ball_in_over}`
          })
        }
      ]
    });
    return res.choices[0]?.message?.content?.trim() || fallback;
  } catch {
    return fallback;
  }
}

export async function moderateChatMessage(text) {
  try {
    const banned = /(fuck|shit|bitch|asshole|slur|kill yourself|idiot|stupid)/i;
    if (banned.test(text)) {
      return { allowed: false, reason: 'Profanity or abusive language detected.' };
    }
    if (!groq) return { allowed: true };

    const res = await groq.chat.completions.create({
      model: MODEL,
      temperature: 0,
      max_tokens: 15,
      messages: [
        {
          role: 'system',
          content: 'Classify if this live sports chat message contains hate speech, slurs, harassment, or severe profanity. Reply ONLY with SAFE or TOXIC.'
        },
        { role: 'user', content: text }
      ]
    });
    const verdict = res.choices[0]?.message?.content?.trim().toUpperCase() || 'SAFE';
    if (verdict.includes('TOXIC')) {
      return { allowed: false, reason: 'Message flagged by AI moderation.' };
    }
    return { allowed: true };
  } catch {
    return { allowed: true };
  }
}

export async function answerMatchQuestion(question, scorecard) {
  const qLower = question.toLowerCase();
  const isUnknownTopic = /(temperature|weather|toss|umpire|stadium|captain|crowd|pitch)/i.test(qLower);

  if (!groq) {
    if (isUnknownTopic) return 'I do not have enough match data to answer that.';
    return `Current score is ${scorecard.totalRuns}/${scorecard.totalWickets} in ${scorecard.overs} overs.`;
  }

  try {
    const res = await groq.chat.completions.create({
      model: MODEL,
      temperature: 0,
      max_tokens: 120,
      messages: [
        {
          role: 'system',
          content:
            'You are a strict cricket match assistant. Answer ONLY using facts present in the provided JSON match scorecard. ' +
            'If the requested fact, player, toss result, weather, temperature, or statistic is NOT present in the JSON, reply ONLY with: ' +
            '"I do not have enough match data to answer that." Never guess or fabricate numbers.'
        },
        {
          role: 'user',
          content: `MATCH SCORECARD JSON:\n${JSON.stringify(scorecard)}\n\nQUESTION: ${question}`
        }
      ]
    });

    return res.choices[0]?.message?.content?.trim() || 'I do not have enough match data to answer that.';
  } catch {
    if (isUnknownTopic) return 'I do not have enough match data to answer that.';
    return `Current score is ${scorecard.totalRuns}/${scorecard.totalWickets} in ${scorecard.overs} overs (Run Rate: ${scorecard.runRate}).`;
  }
}