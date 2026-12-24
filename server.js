// Live quiz server. No packages needed: run with `node server.js` (Node 18+).
// Games live in memory, so restarting the server ends any game in progress.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const READY_MS = Number(process.env.READY_MS || 4000); // "get ready" pause before answers open
const MAX_GAMES = 200;
const MAX_PLAYERS = 300;
const MB = 1024 * 1024;
const CLIP_MAX = 8 * MB; // one sound file
const GAME_AUDIO_MAX = 60 * MB; // all sounds in one game
const PICTURE_MAX = 2 * MB; // pictures are shrunk in the browser before upload
const GAME_PICTURES_MAX = 40 * MB;
const ALL_AUDIO_MAX = 200 * MB; // sounds and pictures of all games together, to stay inside a small server's memory
const AUDIO_TYPES = { 'audio/mpeg': 'audio/mpeg', 'audio/mp3': 'audio/mpeg', 'audio/mp4': 'audio/mp4', 'audio/x-m4a': 'audio/mp4', 'audio/m4a': 'audio/mp4', 'audio/aac': 'audio/aac', 'audio/wav': 'audio/wav', 'audio/x-wav': 'audio/wav', 'audio/ogg': 'audio/ogg', 'audio/webm': 'audio/webm', 'audio/flac': 'audio/flac' };
const IDLE_MS = 3 * 60 * 60 * 1000;

const games = new Map();
const PAGES = { '/': 'index.html', '/host': 'host.html', '/party.js': 'party.js' };

class Fail extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// ---------- quiz input ----------
function cleanQuiz(raw) {
  const text = (v, max) => String(v ?? '').trim().slice(0, max);
  if (!raw || !Array.isArray(raw.questions) || !raw.questions.length) throw new Fail(400, 'Add at least one question.');
  if (raw.questions.length > 100) throw new Fail(400, 'A quiz can have up to 100 questions.');
  const questions = raw.questions.map((q, i) => {
    const all = Array.isArray(q?.options) ? q.options.slice(0, 4).map(o => text(o, 120)) : [];
    const answer = all[q?.correct];
    if (!text(q?.text, 300) && !q?.picture) throw new Fail(400, `Question ${i + 1} needs text or a picture.`);
    if (all.filter(Boolean).length < 2) throw new Fail(400, `Question ${i + 1} needs at least two options.`);
    if (!answer) throw new Fail(400, `Question ${i + 1} needs a correct answer marked.`);
    const correct = all.slice(0, q.correct).filter(Boolean).length;
    const seconds = Math.min(120, Math.max(5, Math.round(Number(q.seconds)) || 20));
    return { text: text(q.text, 300), options: all.filter(Boolean), correct, seconds };
  });
  return { title: text(raw.title, 80) || 'Quiz', questions };
}

// ---------- what each screen is allowed to see ----------
const ranked = g => [...g.players.values()].sort((a, b) => b.score - a.score || a.time - b.time || a.joined - b.joined);

function view(g, player) {
  const q = g.quiz.questions[g.qi];
  const s = { phase: g.phase, title: g.quiz.title, pin: g.pin, qi: g.qi, total: g.quiz.questions.length };
  if (['ready', 'question', 'reveal'].includes(g.phase)) {
    s.text = q.text;
    s.picture = g.pictures.has(g.qi);
    s.seconds = q.seconds;
    s.left = Math.max(0, g.deadline - Date.now());
  }
  if (['question', 'reveal'].includes(g.phase)) s.options = q.options;
  if (g.phase === 'reveal') {
    s.correct = q.correct; // never sent while answers are open
    s.winner = g.winner;
  }
  const list = ranked(g);
  s.count = list.length;
  if (player) {
    Object.assign(s, { name: player.name, score: player.score, rank: list.indexOf(player) + 1, choice: player.choice });
    if (g.phase === 'reveal') s.gained = player.gained;
  } else {
    s.audio = ['listen', 'ready', 'question', 'reveal'].includes(g.phase) && g.audio.has(g.qi); // sounds are for the host only
    s.answered = list.filter(p => p.choice !== null).length;
    if (g.phase === 'lobby') s.players = list.map(p => ({ id: p.id, name: p.name }));
    if (g.phase === 'reveal') s.counts = q.options.map((_, i) => list.filter(p => p.choice === i).length);
  }
  if (['board', 'final'].includes(g.phase)) {
    s.top = list.slice(0, g.phase === 'final' ? 10 : 5).map((p, i) => ({ n: p.joined, name: p.name, score: p.score, gained: p.gained, up: g.qi ? p.was - i - 1 : 0 }));
    if (player) Object.assign(s, { n: player.joined, up: g.qi ? player.was - s.rank : 0 });
    else s.awards = awards(g, list);
  }
  return s;
}

// Extra shout-outs under the leaderboard, only when somebody really earned them.
function awards(g, list) {
  const out = [];
  const climber = g.qi ? list.map((p, i) => ({ name: p.name, by: p.was - i - 1 })).sort((a, b) => b.by - a.by)[0] : null;
  if (climber?.by >= 2) out.push({ type: 'climb', name: climber.name, by: climber.by });
  const hot = [...list].sort((a, b) => b.streak - a.streak)[0];
  if (hot?.streak >= 2) out.push({ type: 'streak', name: hot.name, by: hot.streak });
  return out;
}

const send = (res, data) => res.write(`data: ${JSON.stringify(data)}\n\n`);
const tellHost = g => { const v = view(g); g.streams.forEach(r => send(r, v)); };
const tellPlayer = (g, p) => { if (p.streams.size) { const v = view(g, p); p.streams.forEach(r => send(r, v)); } };
const tellAll = g => { tellHost(g); g.players.forEach(p => tellPlayer(g, p)); };

// ---------- game flow ----------
function setPhase(g, phase, ms, then) {
  clearTimeout(g.timer);
  g.phase = phase;
  g.deadline = ms ? Date.now() + ms : 0;
  if (ms) g.timer = setTimeout(then, ms);
  tellAll(g);
}

function startQuestion(g) {
  g.qi++;
  ranked(g).forEach((p, i) => { p.was = i + 1; });
  g.players.forEach(p => { p.choice = null; p.gained = 0; });
  if (g.audio.has(g.qi)) setPhase(g, 'listen'); // waits for the host to play the sound
  else setPhase(g, 'ready', READY_MS, () => openAnswers(g));
}

function openAnswers(g) {
  setPhase(g, 'question', g.quiz.questions[g.qi].seconds * 1000, () => reveal(g));
}

function reveal(g) {
  const q = g.quiz.questions[g.qi];
  g.players.forEach(p => {
    p.gained = p.choice === q.correct ? Math.round(1000 - 500 * Math.min(1, p.took / (q.seconds * 1000))) : 0;
    p.streak = p.gained ? p.streak + 1 : 0;
    p.score += p.gained;
    if (p.gained) p.time += p.took; // breaks ties on points
  });
  const best = [...g.players.values()].filter(p => p.choice === q.correct).sort((a, b) => a.took - b.took)[0];
  g.winner = best ? { name: best.name, gained: best.gained, seconds: Math.max(0.1, Math.round(best.took / 100) / 10) } : null; // fastest correct answer
  setPhase(g, 'reveal');
}

function next(g) {
  const last = g.qi >= g.quiz.questions.length - 1;
  if (g.phase === 'lobby') {
    if (!g.players.size) throw new Fail(400, 'Wait for at least one player to join.');
    startQuestion(g);
  } else if (g.phase === 'listen') openAnswers(g);
  else if (g.phase === 'question') reveal(g);
  else if (g.phase === 'reveal') setPhase(g, last ? 'final' : 'board');
  else if (g.phase === 'board') startQuestion(g);
}

function endGame(g) {
  clearTimeout(g.timer);
  games.delete(g.pin);
  g.streams.forEach(r => r.end());
  g.players.forEach(p => p.streams.forEach(r => r.end()));
}

// ---------- API ----------
function findGame(pin) {
  const g = games.get(String(pin ?? '').replace(/\D/g, ''));
  if (!g) throw new Fail(404, 'No game found with that PIN.');
  g.touched = Date.now();
  return g;
}
const findPlayer = (g, key) => [...g.players.values()].find(p => p.key === key);

const api = {
  create(body) {
    const quiz = cleanQuiz(body.quiz);
    if (games.size >= MAX_GAMES) throw new Fail(503, 'Too many games are running. Try again later.');
    let pin;
    do pin = String(crypto.randomInt(100000, 1000000)); while (games.has(pin));
    const g = { pin, hostKey: crypto.randomUUID(), quiz, phase: 'lobby', qi: -1, deadline: 0, timer: null, players: new Map(), streams: new Set(), touched: Date.now(), joins: 0, winner: null, audio: new Map(), pictures: new Map() };
    games.set(pin, g);
    return { pin, key: g.hostKey };
  },
  join(body) {
    const g = findGame(body.pin);
    const name = String(body.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 20);
    if (!name) throw new Fail(400, 'Enter a nickname.');
    if (g.phase === 'final') throw new Fail(409, 'That game has finished.');
    if (g.players.size >= MAX_PLAYERS) throw new Fail(409, 'That game is full.');
    if ([...g.players.values()].some(p => p.name.toLowerCase() === name.toLowerCase())) throw new Fail(409, 'That nickname is taken. Try another.');
    const p = { id: crypto.randomUUID(), key: crypto.randomUUID(), name, score: 0, was: g.players.size + 1, streak: 0, time: 0, gained: 0, choice: null, took: 0, joined: g.joins++, streams: new Set() };
    g.players.set(p.id, p);
    tellHost(g);
    return { pin: g.pin, key: p.key };
  },
  answer(body) {
    const g = findGame(body.pin);
    const p = findPlayer(g, body.key);
    if (!p) throw new Fail(404, 'You are no longer in this game.');
    const q = g.quiz.questions[g.qi];
    if (g.phase !== 'question' || body.qi !== g.qi) throw new Fail(409, 'Time is up for that question.');
    if (p.choice !== null) throw new Fail(409, 'You already answered.');
    if (!Number.isInteger(body.choice) || !q.options[body.choice]) throw new Fail(400, 'Pick one of the options.');
    p.choice = body.choice;
    p.took = q.seconds * 1000 - (g.deadline - Date.now());
    const waiting = [...g.players.values()].some(x => x.streams.size && x.choice === null);
    if (waiting) { tellHost(g); tellPlayer(g, p); } else reveal(g); // everyone connected has answered
    return { ok: true };
  },
  control(body) {
    const g = findGame(body.pin);
    if (body.key !== g.hostKey) throw new Fail(403, 'Only the host can do that.');
    if (body.action === 'end') endGame(g);
    else if (body.action === 'kick') {
      const p = g.players.get(body.id);
      if (p) { g.players.delete(p.id); p.streams.forEach(r => r.end()); tellHost(g); }
    } else if (body.action === 'next' && body.phase === g.phase && body.qi === g.qi) next(g); // ignores double clicks
    return { ok: true };
  },
};

const sizeOf = map => [...map.values()].reduce((n, a) => n + a.data.length, 0);
const storedInAllGames = () => [...games.values()].reduce((n, g) => n + sizeOf(g.audio) + sizeOf(g.pictures), 0);

async function uploadAudio(req, url) {
  const g = findGame(url.searchParams.get('pin'));
  if (url.searchParams.get('key') !== g.hostKey) throw new Fail(403, 'Only the host can do that.');
  const q = Number(url.searchParams.get('q'));
  if (g.phase !== 'lobby' || !Number.isInteger(q) || !g.quiz.questions[q]) throw new Fail(400, 'That sound does not match a question.');
  const type = AUDIO_TYPES[String(req.headers['content-type']).split(';')[0].trim().toLowerCase()];
  if (!type) throw new Fail(415, 'That sound file type is not supported.');
  const data = await readRaw(req, CLIP_MAX, 'Each sound file can be up to 8 MB.');
  if (!data.length) throw new Fail(400, 'That sound file is empty.');
  if (sizeOf(g.audio) + data.length > GAME_AUDIO_MAX) throw new Fail(413, 'All the sounds in a quiz can add up to 60 MB.');
  if (storedInAllGames() + data.length > ALL_AUDIO_MAX) throw new Fail(503, 'The server is out of room for sounds. Try again later.');
  g.audio.set(q, { type, data });
  return { ok: true };
}

async function uploadPicture(req, url) {
  const g = findGame(url.searchParams.get('pin'));
  if (url.searchParams.get('key') !== g.hostKey) throw new Fail(403, 'Only the host can do that.');
  const q = Number(url.searchParams.get('q'));
  if (g.phase !== 'lobby' || !Number.isInteger(q) || !g.quiz.questions[q]) throw new Fail(400, 'That picture does not match a question.');
  const data = await readRaw(req, PICTURE_MAX, 'That picture is too large.');
  if (data[0] !== 0xff || data[1] !== 0xd8) throw new Fail(415, 'That picture type is not supported.'); // the editor always sends JPEG
  if (sizeOf(g.pictures) + data.length > GAME_PICTURES_MAX) throw new Fail(413, 'All the pictures in a quiz can add up to 40 MB.');
  if (storedInAllGames() + data.length > ALL_AUDIO_MAX) throw new Fail(503, 'The server is out of room for pictures. Try again later.');
  g.pictures.set(q, { data });
  return { ok: true };
}

function sendPicture(req, res, url) {
  const g = findGame(url.searchParams.get('pin'));
  const key = url.searchParams.get('key');
  if (key !== g.hostKey && !findPlayer(g, key)) throw new Fail(404, 'You are no longer in this game.');
  const showing = ['ready', 'question', 'reveal'].includes(g.phase) && Number(url.searchParams.get('q')) === g.qi; // no looking ahead
  const picture = showing && g.pictures.get(g.qi);
  if (!picture) throw new Fail(404, 'No picture for this question.');
  res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': picture.data.length, 'Cache-Control': 'private, max-age=600', 'X-Content-Type-Options': 'nosniff' });
  res.end(picture.data);
}

function sendAudio(req, res, url) {
  const g = findGame(url.searchParams.get('pin'));
  if (url.searchParams.get('key') !== g.hostKey) throw new Fail(403, 'Only the host can play sounds.');
  const clip = Number(url.searchParams.get('q')) === g.qi && g.audio.get(g.qi);
  if (!clip) throw new Fail(404, 'No sound for this question.');
  const size = clip.data.length;
  const head = { 'Content-Type': clip.type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=600', 'X-Content-Type-Options': 'nosniff' };
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || ''); // Safari requires range support
  if (m && (m[1] || m[2])) {
    const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
    res.writeHead(206, { ...head, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
    return res.end(clip.data.subarray(start, end + 1));
  }
  res.writeHead(200, { ...head, 'Content-Length': size });
  res.end(clip.data);
}

function stream(req, res, url) {
  const g = findGame(url.searchParams.get('pin'));
  const key = url.searchParams.get('key');
  const p = findPlayer(g, key);
  if (!p && key !== g.hostKey) throw new Fail(404, 'You are no longer in this game.');
  if (url.searchParams.has('check')) return reply(res, 200, { ok: true });
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
  const set = p ? p.streams : g.streams;
  set.add(res);
  send(res, view(g, p));
  const beat = setInterval(() => res.write(': hi\n\n'), 15000);
  res.on('close', () => { clearInterval(beat); set.delete(res); });
}

function reply(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function readRaw(req, max, message) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    if ((size += c.length) > max) throw new Fail(413, message);
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

async function readBody(req) {
  const raw = await readRaw(req, 300000, 'That quiz is too large.');
  try { return JSON.parse(raw.toString()) || {}; } catch { throw new Fail(400, 'Bad request.'); }
}

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (req.method === 'GET' && Object.hasOwn(PAGES, url.pathname)) {
      const html = await fs.promises.readFile(path.join(__dirname, PAGES[url.pathname]));
      res.writeHead(200, { 'Content-Type': `text/${url.pathname.endsWith('.js') ? 'javascript' : 'html'}; charset=utf-8`, 'Cache-Control': 'no-cache' });
      return res.end(html);
    }
    if (req.method === 'GET' && url.pathname === '/health') return reply(res, 200, { ok: true });
    if (req.method === 'GET' && url.pathname === '/api/stream') return stream(req, res, url);
    if (req.method === 'GET' && url.pathname === '/api/audio') return sendAudio(req, res, url);
    if (req.method === 'GET' && url.pathname === '/api/picture') return sendPicture(req, res, url);
    if (req.method === 'POST' && url.pathname === '/api/picture') return reply(res, 200, await uploadPicture(req, url));
    if (req.method === 'POST' && url.pathname === '/api/audio') return reply(res, 200, await uploadAudio(req, url));
    const name = url.pathname.replace('/api/', '');
    if (req.method === 'POST' && url.pathname.startsWith('/api/') && Object.hasOwn(api, name)) {
      return reply(res, 200, api[name](await readBody(req)));
    }
    reply(res, 404, { error: 'Not found.' });
  } catch (e) {
    if (!(e instanceof Fail)) console.error(e);
    if (!res.headersSent) reply(res, e.status || 500, { error: e instanceof Fail ? e.message : 'Something went wrong.' });
  }
}).listen(PORT, () => console.log(`Quiz running: http://localhost:${PORT}/host`));

setInterval(() => {
  games.forEach(g => { if (Date.now() - g.touched > IDLE_MS) endGame(g); });
}, 10 * 60 * 1000).unref();
