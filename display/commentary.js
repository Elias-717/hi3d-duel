// Live commentary from pre-generated voice clips (assets/voice/, made by scripts/gen-voice.py with Microsoft's
// free neural voices). Two voices: a deep ring ANNOUNCER for ceremony (rounds, FIGHT, K.O., winner) and an
// excited CASTER for play-by-play. Each line was generated with its own delivery (hype / big / tense / calm).
// shared/config.json -> "commentary": "off" | "announcer" | "full".

import { routeVoice, duckMusic } from './audio.js';

const V = Date.now(); // bust the browser cache so regenerated clips are picked up
let enabled = false;   // needs one user gesture (browser autoplay rules)
let mode = 'full';
let manifest = null;
const audioCache = new Map();
let current = null;    // { audio, priority }
let lastSpoke = 0;

fetch('/assets/voice/manifest.json').then((r) => (r.ok ? r.json() : null)).then((m) => {
  manifest = m;
  if (!m) return;
  for (const e of Object.values(m)) for (const c of e.clips) clip(c); // preload everything (~1 MB)
}).catch(() => {});

function clip(file) {
  if (!audioCache.has(file)) { const a = new Audio(`/assets/voice/${file}?v=${V}`); a.preload = 'auto'; audioCache.set(file, a); }
  return audioCache.get(file);
}

export function enableCommentary() { enabled = true; }
export function setCommentaryMode(m) { if (['off', 'announcer', 'full'].includes(m)) mode = m; }

const recent = [];
function pickClip(event) {
  const clips = manifest?.[event]?.clips; if (!clips?.length) return null;
  const options = clips.filter((c) => !recent.includes(c));
  const c = (options.length ? options : clips)[Math.floor(Math.random() * (options.length || clips.length))];
  recent.push(c); if (recent.length > 10) recent.shift();
  return c;
}

// priority: 3 = ceremony (always interrupts), 2 = big moment (interrupts colour), 1 = colour (only when quiet)
function say(event, priority = 1) {
  if (!enabled || !manifest || mode === 'off') return;
  const kind = manifest[event]?.kind;
  if (!kind || (mode === 'announcer' && kind !== 'announcer')) return;
  const now = performance.now();
  const busy = current && !current.audio.paused && !current.audio.ended && now - current.start < 4000; // cap: never let one clip block forever
  if (busy && priority <= current.priority && priority < 3) return; // don't talk over something as important
  if (priority === 1 && now - lastSpoke < 2600) return;              // let the fight breathe between colour lines
  const file = pickClip(event); if (!file) return;
  if (busy) { current.audio.pause(); }
  const a = clip(file);
  routeVoice(a, kind); // announcer gets the arena reverb + echo
  a.currentTime = 0;
  a.volume = kind === 'announcer' ? 1 : 0.95;
  current = { audio: a, priority, start: now };
  lastSpoke = now;
  duckMusic(true);
  a.onended = () => { if (current?.audio === a) { current = null; duckMusic(false); } };
  a.play().catch(() => duckMusic(false));
}
const later = (ms, event, priority) => setTimeout(() => say(event, priority), ms);

// ------------------------------------------------------------------------------------------------
// Match brain: tracks momentum and picks what is worth saying.
// ------------------------------------------------------------------------------------------------
let hp = { P1: 100, P2: 100 };
let focusFull = { P1: false, P2: false };
let streak = { slot: null, n: 0 };
let blocks = { P1: 0, P2: 0 };
let firstBlood = false;
let lowCalled = { P1: false, P2: false };
let lastAction = 0;
let tenCalled = false;
let idleTimer = null;
const other = (s) => (s === 'P1' ? 'P2' : 'P1');

function resetRound() {
  hp = { P1: 100, P2: 100 }; streak = { slot: null, n: 0 }; blocks = { P1: 0, P2: 0 };
  firstBlood = false; lowCalled = { P1: false, P2: false }; tenCalled = false; lastAction = performance.now();
  focusFull = { P1: false, P2: false };
}

export const commentary = {
  setNames() {}, // clips are name-free; names live on the HUD

  matchIntro() { say('welcome', 3); later(2300, 'intro', 2); },

  round({ round, final, score }) {
    resetRound();
    say(final ? 'finalRound' : round <= 3 ? `round${round}` : 'finalRound', 3);
    if (final) later(1300, 'allIn', 2);
    else if (round > 1 && score.P1 !== score.P2) later(1300, 'matchPoint', 2);
  },

  fight() {
    say('fight', 3);
    clearInterval(idleTimer);
    idleTimer = setInterval(() => {
      if (performance.now() - lastAction > 7000) { lastAction = performance.now(); say('idle', 1); }
    }, 1000);
  },

  strikeStart({ power }) { lastAction = performance.now(); if (power) say('powerStart', 2); },

  result(r) {
    lastAction = performance.now();
    if (r.type === 'hit') {
      streak = streak.slot === r.attacker ? { slot: r.attacker, n: streak.n + 1 } : { slot: r.attacker, n: 1 };
      blocks[r.defender] = 0;
      if (r.power) return say('powerHit', 2);
      if (!firstBlood) { firstBlood = true; return say('firstBlood', 2); }
      if (streak.n === 3) return say('combo3', 2);
      if (streak.n >= 5) return say('combo5', 2);
      return say('hit', 1);
    }
    if (r.type === 'block') {
      blocks[r.defender] += 1; streak = { slot: null, n: 0 };
      return say(blocks[r.defender] === 3 ? 'wall' : 'block', blocks[r.defender] === 3 ? 2 : 1);
    }
    if (r.type === 'parry') { streak = { slot: null, n: 0 }; return say('parry', 2); }
  },

  state(s) {
    for (const slot of ['P1', 'P2']) {
      const p = s[slot]; if (!p) continue;
      const before = hp[slot]; hp[slot] = p.health;
      if (p.health <= 30 && p.health > 0 && !lowCalled[slot] && before > 30) {
        lowCalled[slot] = true;
        say(hp[other(slot)] <= 40 ? 'bothLow' : 'danger', 2);
      }
      if (p.focus >= 100 && !focusFull[slot]) { focusFull[slot] = true; say('focusFull', 1); }
      if (p.focus < 100) focusFull[slot] = false;
    }
    if (s.timeLeft === 10 && !tenCalled) { tenCalled = true; say('tenSeconds', 2); }
  },

  roundEnd({ winner, reason }) {
    clearInterval(idleTimer);
    say(reason === 'ko' ? 'ko' : 'time', 3);
    if (!winner) return later(1400, 'drawCall', 2);
    const follow = hp[winner] >= 100 ? 'perfect' : hp[winner] <= 25 ? 'closeWin' : reason === 'ko' ? 'koCall' : 'timeWin';
    later(1400, follow, follow === 'perfect' ? 3 : 2);
  },

  matchEnd({ winner }) {
    clearInterval(idleTimer);
    say(winner === 'P1' ? 'p1wins' : winner === 'P2' ? 'p2wins' : 'draw', 3);
    later(1800, 'champion', 2);
  },

  lobby() { clearInterval(idleTimer); },
  joined() {},
  ready() { say('ready', 1); },
};
