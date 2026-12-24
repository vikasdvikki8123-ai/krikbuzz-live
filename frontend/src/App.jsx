import React, { useState, useEffect, useRef } from 'react';

const h = React.createElement;
const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';
const WS_URL = import.meta.env.VITE_WS_URL || 'ws://localhost:5000/ws';

export default function App() {
  const [matchId] = useState('demo');
  const [user, setUser] = useState(() => JSON.parse(localStorage.getItem('kb_user') || 'null'));
  const [token, setToken] = useState(() => localStorage.getItem('kb_token') || '');
  const [authMode, setAuthMode] = useState('login');
  const [authForm, setAuthForm] = useState({ name: '', email: '', password: '' });
  const [authError, setAuthError] = useState('');

  const [scorecard, setScorecard] = useState(() =>
    JSON.parse(localStorage.getItem('kb_cached_scorecard') || 'null')
  );
  const [balls, setBalls] = useState([]);
  const [wsStatus, setWsStatus] = useState('connecting');
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const [notifEnabled, setNotifEnabled] = useState(
    typeof Notification !== 'undefined' && Notification.permission === 'granted'
  );

  const [selectedBucket, setSelectedBucket] = useState('6-10');
  const [predStatus, setPredStatus] = useState('');
  const [leaderboard, setLeaderboard] = useState([]);

  const [messages, setMessages] = useState([]);
  const [chatInput, setChatInput] = useState('');
  const [chatError, setChatError] = useState('');

  const [question, setQuestion] = useState('');
  const [aiAnswer, setAiAnswer] = useState('');
  const [askingAI, setAskingAI] = useState(false);
  const [listening, setListening] = useState(false);

  const lastSeqRef = useRef(0);
  const notifRef = useRef(notifEnabled);
  notifRef.current = notifEnabled;

  useEffect(() => {
    const on = () => setIsOffline(false);
    const off = () => setIsOffline(true);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  const refreshScorecard = async () => {
    try {
      const res = await fetch(`${API_URL}/api/matches/${matchId}/scorecard`);
      if (!res.ok) return;
      const data = await res.json();
      setScorecard(data);
      localStorage.setItem('kb_cached_scorecard', JSON.stringify(data));
    } catch {}
  };

  const refreshLeaderboard = async () => {
    try {
      const res = await fetch(`${API_URL}/api/matches/${matchId}/leaderboard`);
      if (res.ok) {
        const data = await res.json();
        setLeaderboard(data.leaderboard || []);
      }
    } catch {}
  };

  const loadChat = async () => {
    try {
      const res = await fetch(`${API_URL}/api/matches/${matchId}/chat`);
      if (res.ok) {
        const data = await res.json();
        setMessages(data.messages || []);
      }
    } catch {}
  };

  useEffect(() => {
    refreshScorecard();
    refreshLeaderboard();
    loadChat();
  }, [matchId]);

  useEffect(() => {
    let ws;
    let timer;
    let stop = false;

    const connect = () => {
      if (stop) return;
      setWsStatus('connecting');
      ws = new WebSocket(`${WS_URL}?matchId=${matchId}&since=${lastSeqRef.current}`);
      ws.onopen = () => setWsStatus('live');
      ws.onmessage = (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (data.type === 'ball') {
            if (data.seq > lastSeqRef.current) lastSeqRef.current = data.seq;
            setBalls((prev) => (prev.some((b) => b.seq === data.seq) ? prev : [data, ...prev].slice(0, 60)));
            refreshScorecard();
            if (data.is_wicket && notifRef.current && typeof Notification !== 'undefined') {
              new Notification(`WICKET! ${data.batter} OUT`, {
                body: `${data.commentary} | Score: ${data.total_runs}/${data.total_wickets}`
              });
            }
          } else if (data.type === 'commentary_update') {
            setBalls((prev) => prev.map((b) => (b.seq === data.seq ? { ...b, commentary: data.commentary } : b)));
          } else if (data.type === 'chat') {
            setMessages((prev) => (prev.some((m) => m.id === data.id) ? prev : [...prev, data].slice(-50)));
          } else if (data.type === 'leaderboard_update') {
            refreshLeaderboard();
          }
        } catch {}
      };
      ws.onclose = () => {
        setWsStatus('reconnecting');
        if (!stop) timer = setTimeout(connect, 2000);
      };
    };

    connect();
    return () => {
      stop = true;
      clearTimeout(timer);
      if (ws) ws.close();
    };
  }, [matchId]);

  const enableAlerts = async () => {
    if (typeof Notification === 'undefined') return;
    const perm = await Notification.requestPermission();
    setNotifEnabled(perm === 'granted');
  };

  const handleAuth = async (e) => {
    e.preventDefault();
    setAuthError('');
    try {
      const ep = authMode === 'signup' ? '/api/auth/signup' : '/api/auth/login';
      const res = await fetch(`${API_URL}${ep}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(authForm)
      });
      const data = await res.json();
      if (!res.ok) return setAuthError(data.error || 'Auth failed');
      setToken(data.token);
      setUser(data.user);
      localStorage.setItem('kb_token', data.token);
      localStorage.setItem('kb_user', JSON.stringify(data.user));
    } catch {
      setAuthError('Server unreachable');
    }
  };

  const logout = () => {
    setToken('');
    setUser(null);
    localStorage.removeItem('kb_token');
    localStorage.removeItem('kb_user');
  };

  const submitPrediction = async () => {
    if (!token) return setPredStatus('Please log in first');
    const targetOver = (scorecard?.currentOver ?? 0) + 1;
    const innings = scorecard?.innings ?? 1;
    try {
      const res = await fetch(`${API_URL}/api/matches/${matchId}/predictions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ innings, over: targetOver, bucket: selectedBucket })
      });
      const data = await res.json();
      if (!res.ok) return setPredStatus(data.error || 'Prediction rejected');
      setPredStatus(`Locked "${selectedBucket}" runs for Over ${targetOver + 1}!`);
      refreshLeaderboard();
    } catch {
      setPredStatus('Network error');
    }
  };

  const sendChat = async (e) => {
    e.preventDefault();
    if (!chatInput.trim()) return;
    if (!token) return setChatError('Log in above to chat');
    setChatError('');
    try {
      const res = await fetch(`${API_URL}/api/matches/${matchId}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ text: chatInput })
      });
      const data = await res.json();
      if (!res.ok) return setChatError(data.error || 'Message blocked');
      setChatInput('');
    } catch {
      setChatError('Failed to send');
    }
  };

  const askAI = async (overrideQ) => {
    const q = (overrideQ ?? question).trim();
    if (!q) return;
    setAskingAI(true);
    setAiAnswer('');
    try {
      const res = await fetch(`${API_URL}/api/matches/${matchId}/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: q })
      });
      const data = await res.json();
      setAiAnswer(data.answer || 'No response');
    } catch {
      setAiAnswer('Offline: AI unavailable');
    } finally {
      setAskingAI(false);
    }
  };

  const startVoice = () => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return setAiAnswer('Voice input not supported in this browser.');
    const rec = new SR();
    rec.lang = 'en-IN';
    rec.onstart = () => setListening(true);
    rec.onend = () => setListening(false);
    rec.onresult = (ev) => {
      const spoken = ev.results[0][0].transcript;
      setQuestion(spoken);
      askAI(spoken);
    };
    rec.start();
  };

  const nextOver = (scorecard?.currentOver ?? 0) + 1;

  return h('div', { className: 'min-h-screen bg-slate-950 text-slate-100 pb-12' },
    h('header', { className: 'sticky top-0 z-20 bg-slate-900 border-b border-slate-800 px-4 py-3' },
      h('div', { className: 'max-w-5xl mx-auto flex items-center justify-between gap-2' },
        h('div', { className: 'flex items-center gap-2' },
          h('span', { className: 'bg-emerald-500 text-slate-950 font-black px-2 py-0.5 rounded text-sm' }, 'KB'),
          h('h1', { className: 'font-bold text-lg' }, 'Krikbuzz Live'),
          h('span', {
            className: `text-xs px-2 py-0.5 rounded-full font-semibold ${
              isOffline ? 'bg-amber-500/20 text-amber-300' : wsStatus === 'live' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'
            }`
          }, isOffline ? 'OFFLINE CACHE' : wsStatus === 'live' ? 'LIVE' : 'RECONNECTING')
        ),
        h('div', { className: 'flex items-center gap-2' },
          h('button', {
            onClick: enableAlerts,
            className: `px-2.5 py-1.5 rounded-lg border text-xs font-medium ${
              notifEnabled ? 'bg-emerald-500/20 border-emerald-500 text-emerald-300' : 'bg-slate-800 border-slate-700 text-slate-200'
            }`
          }, notifEnabled ? 'Wicket Alerts ON' : 'Enable Wicket Alerts'),
          user && h('button', {
            onClick: logout,
            className: 'bg-slate-800 hover:bg-rose-900/40 px-2.5 py-1.5 rounded-lg text-xs text-slate-200'
          }, `${user.name} (Logout)`)
        )
      )
    ),
    h('main', { className: 'max-w-5xl mx-auto px-4 pt-4 space-y-4' },
      h('section', { className: 'bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-lg' },
h('div', { className: 'flex flex-wrap justify-between items-center gap-2' },
h('div', null,
h('p', { className: 'text-xs uppercase tracking-wider text-emerald-400 font-bold' }, `India vs Australia • Innings ${scorecard?.innings || 1}`),
h('div', { className: 'flex items-baseline gap-3 mt-1' },
h('span', { className: 'text-4xl sm:text-5xl font-black' }, scorecard ? `${scorecard.totalRuns}/${scorecard.totalWickets}` : '0/0'),
h('span', { className: 'text-lg text-slate-400 font-semibold' }, `(${scorecard?.overs || '0.0'} ov)`)
)
),
h('div', { className: 'text-right' },
h('p', { className: 'text-xs text-slate-400' }, 'Run Rate'),
h('p', { className: 'text-2xl font-bold text-emerald-400' }, `${scorecard?.runRate || '0.00'} • Proj: ${Math.round(parseFloat(scorecard?.runRate || 0) * 20)}`)
)
)
),
!user && h('section', { className: 'bg-slate-900 border border-slate-800 rounded-2xl p-4' },
h('div', { className: 'flex justify-between items-center mb-3' },
h('h2', { className: 'text-sm font-bold' }, 'Sign in to Predict Overs & Chat Live'),
h('button', {
type: 'button',
onClick: () => setAuthMode(authMode === 'login' ? 'signup' : 'login'),
className: 'text-xs text-emerald-400 hover:underline'
}, authMode === 'login' ? 'Create Account' : 'Have Account? Log In')
),
h('form', { onSubmit: handleAuth, className: 'grid grid-cols-1 sm:grid-cols-4 gap-2' },
authMode === 'signup' && h('input', {
type: 'text', placeholder: 'Name', required: true, value: authForm.name,
onChange: (e) => setAuthForm({ ...authForm, name: e.target.value }),
className: 'bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm'
}),
h('input', {
type: 'email', placeholder: 'Email', required: true, value: authForm.email,
onChange: (e) => setAuthForm({ ...authForm, email: e.target.value }),
className: 'bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm'
}),
h('input', {
type: 'password', placeholder: 'Password', required: true, value: authForm.password,
onChange: (e) => setAuthForm({ ...authForm, password: e.target.value }),
className: 'bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-sm'
}),
h('button', {
type: 'submit',
className: 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold rounded-lg px-4 py-2 text-sm'
}, authMode === 'login' ? 'Log In' : 'Sign Up')
),
authError && h('p', { className: 'text-rose-400 text-xs mt-2' }, authError)
),
h('div', { className: 'grid grid-cols-1 sm:grid-cols-12 gap-4' },
h('div', { className: 'sm:col-span-7 space-y-2' },
h('h2', { className: 'text-xs font-bold uppercase tracking-wider text-slate-400' }, 'Live Ball-by-Ball Commentary'),
h('div', { className: 'space-y-2 max-h-[540px] overflow-y-auto pr-1' },
balls.length === 0
? h('p', { className: 'text-sm text-slate-500 bg-slate-900 p-4 rounded-xl' }, 'Waiting for next ball...')
: balls.map((b) =>
h('div', { key: b.seq, className: 'bg-slate-900 border border-slate-800 rounded-xl p-3 flex items-start gap-3' },
h('div', {
className: `w-10 h-10 rounded-xl flex items-center justify-center font-black text-sm shrink-0 ${ b.is_wicket ? 'bg-rose-500 text-white' : b.runs === 6 ? 'bg-purple-500 text-white' : b.runs === 4 ? 'bg-emerald-500 text-slate-950' : 'bg-slate-800 text-slate-200' }`
}, b.is_wicket ? 'W' : b.extra_type === 'wide' ? 'WD' : b.extra_type === 'noball' ? 'NB' : String(b.runs)),
h('div', { className: 'flex-1 min-w-0' },
h('div', { className: 'flex justify-between text-xs text-slate-400' },
h('span', { className: 'font-mono font-bold text-slate-200' }, `Ov ${b.over_num}.${b.ball_in_over} • #${b.seq}`),
h('span', null, `${b.bowler} to ${b.batter}`)
),
h('p', { className: 'text-sm text-slate-100 mt-1' }, b.commentary)
)
)
)
)
),
h('div', { className: 'sm:col-span-5 space-y-4' },
h('section', { className: 'bg-slate-900 border border-slate-800 rounded-2xl p-4' },
h('div', { className: 'flex justify-between items-center mb-2' },
h('h2', { className: 'text-sm font-bold text-amber-400' }, `Predict Over ${nextOver + 1} Runs`),
h('span', { className: 'text-[11px] text-slate-400' }, '10 pts exact • 3 pts near')
),
h('div', { className: 'grid grid-cols-3 gap-2 my-3' },
['0-5', '6-10', '11+'].map((bucket) =>
h('button', {
key: bucket,
onClick: () => setSelectedBucket(bucket),
className: `py-2 rounded-xl font-bold text-sm border ${ selectedBucket === bucket ? 'bg-amber-400 text-slate-950 border-amber-400' : 'bg-slate-950 border-slate-800 text-slate-300' }`
}, bucket)
)
),
h('button', {
onClick: submitPrediction,
className: 'w-full bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold py-2 rounded-xl text-sm'
}, 'Lock Prediction'),
predStatus && h('p', { className: 'text-xs text-emerald-300 mt-2' }, predStatus),
h('div', { className: 'mt-4 pt-3 border-t border-slate-800' },
h('p', { className: 'text-xs font-bold text-slate-400 mb-2' }, 'Leaderboard'),
leaderboard.length === 0
? h('p', { className: 'text-xs text-slate-500' }, 'No scores yet.')
: leaderboard.slice(0, 5).map((e, i) =>
h('div', { key: e.userId, className: 'flex justify-between text-xs py-1 px-2 bg-slate-950 rounded mb-1' },
h('span', null, `#${i + 1} ${e.name}`),
h('span', { className: 'font-bold text-amber-400' }, `${e.points} pts`)
)
)
)
),
h('section', { className: 'bg-slate-900 border border-slate-800 rounded-2xl p-4' },
h('h2', { className: 'text-sm font-bold text-purple-400 mb-2' }, 'Ask the Match (Grounded AI + Voice)'),
h('div', { className: 'flex gap-2' },
h('input', {
type: 'text', placeholder: 'Ask about runs, batters, bowlers...', value: question,
onChange: (e) => setQuestion(e.target.value),
onKeyDown: (e) => e.key === 'Enter' && askAI(),
className: 'flex-1 bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-sm'
}),
h('button', {
type: 'button', onClick: startVoice,
className: `px-3 py-2 rounded-xl border text-xs font-bold ${ listening ? 'bg-rose-500 text-white border-rose-500 animate-pulse' : 'bg-slate-800 border-slate-700 text-slate-200' }`
}, listening ? 'Listening...' : 'Mic'),
h('button', {
type: 'button', onClick: () => askAI(), disabled: askingAI,
className: 'bg-purple-500 hover:bg-purple-400 text-white font-bold px-3 py-2 rounded-xl text-sm'
}, askingAI ? '...' : 'Ask')
),
aiAnswer && h('div', { className: 'mt-3 p-3 rounded-xl bg-slate-950 border border-purple-500/30 text-xs text-slate-200' }, aiAnswer)
),
h('section', { className: 'bg-slate-900 border border-slate-800 rounded-2xl p-4' },
h('h2', { className: 'text-sm font-bold text-sky-400 mb-2' }, 'Live Fan Chat (AI Moderated)'),
h('div', { className: 'h-40 overflow-y-auto space-y-1 bg-slate-950 rounded-xl p-2.5 mb-2 text-xs' },
messages.length === 0
? h('p', { className: 'text-slate-500' }, 'No messages yet.')
: messages.map((m) =>
h('div', { key: m.id },
h('span', { className: 'font-bold text-emerald-400' }, `${m.user_name}: `),
h('span', { className: 'text-slate-200' }, m.text)
)
)
),
h('form', { onSubmit: sendChat, className: 'flex gap-2' },
h('input', {
type: 'text', placeholder: 'Say something...', value: chatInput,
onChange: (e) => setChatInput(e.target.value),
className: 'flex-1 bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-sm'
}),
h('button', {
type: 'submit',
className: 'bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold px-3 py-2 rounded-xl text-sm'
}, 'Send')
),
chatError && h('p', { className: 'text-rose-400 text-xs mt-1.5' }, chatError)
)
)
)
)
);
}
