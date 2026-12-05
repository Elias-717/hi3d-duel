// Live commentary: free, using the browser's own speech engine (no API, no key, works offline on most laptops).
// Two voices: a deep ring ANNOUNCER for ceremony (rounds, FIGHT, K.O.) and an excited CASTER for play-by-play.
// The caster's emotion follows the match: "hype" (0..1) raises pitch, speed and volume; big moments spike it.
// Tip: Microsoft Edge exposes free "Natural" neural voices, which sound far more human than Chrome's.

const synth = 'speechSynthesis' in window ? window.speechSynthesis : null;
let enabled = false;
let voices = { announcer: null, caster: null };
let hype = 0.3;
let lastSpoke = 0;
let speaking = null; // { kind, priority }
let subtitleEl = null;
let subtitleTimer = null;

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const recent = [];
function fresh(lines) { // avoid repeating the same line twice in a row
  const options = lines.filter((l) => !recent.includes(l));
  const line = pick(options.length ? options : lines);
  recent.push(line); if (recent.length > 8) recent.shift();
  return line;
}

function chooseVoices() {
  if (!synth) return;
  const all = synth.getVoices().filter((v) => v.lang.startsWith('en'));
  if (!all.length) return;
  const natural = all.filter((v) => /natural|neural|online/i.test(v.name));
  const pool = natural.length ? natural : all;
  const male = (v) => /guy|davis|tony|jason|eric|christopher|andrew|brian|ryan|david|mark|george|daniel|male/i.test(v.name);
  const female = (v) => /aria|jenny|sonia|libby|emma|ava|zira|hazel|susan|female/i.test(v.name);
  voices.announcer = pool.find((v) => male(v) && /GB|US/.test(v.lang)) || pool.find(male) || pool[0];
  voices.caster = pool.find((v) => v !== voices.announcer && (female(v) || male(v))) || pool.find((v) => v !== voices.announcer) || pool[0];
}
if (synth) { chooseVoices(); synth.onvoiceschanged = chooseVoices; }

export function enableCommentary() { enabled = Boolean(synth); chooseVoices(); }

// shared/config.json -> "commentary": "off" | "announcer" | "full"
//   announcer = only ceremony calls (round, fight, K.O., winner), no caster, no subtitles
let mode = 'announcer';
export function setCommentaryMode(m) { if (['off', 'announcer', 'full'].includes(m)) mode = m; }

function subtitle(text, kind) {
  subtitleEl ||= document.getElementById('commentary');
  if (!subtitleEl) return;
  subtitleEl.innerHTML = `<span class="who">${kind === 'announcer' ? 'ANNOUNCER' : 'CASTER'}</span><span class="line"></span>`;
  subtitleEl.querySelector('.line').textContent = text;
  subtitleEl.className = `show ${kind} ${hype > 0.75 ? 'hot' : ''}`;
  clearTimeout(subtitleTimer);
  subtitleTimer = setTimeout(() => { subtitleEl.className = ''; }, Math.max(1800, text.length * 75));
}

// priority: 3 = ceremony (always interrupts), 2 = big moment (interrupts caster chatter), 1 = colour
function say(text, { kind = 'caster', priority = 1, spike = 0 } = {}) {
  if (mode === 'off' || (mode === 'announcer' && kind !== 'announcer')) return;
  hype = Math.min(1, hype + spike);
  const now = performance.now();
  if (speaking && synth?.speaking) {
    if (priority <= speaking.priority && priority < 3) return; // don't talk over something as important
  }
  if (priority === 1 && now - lastSpoke < 2600) return;     // let the fight breathe between colour lines
  if (mode === 'full') subtitle(text, kind);
  lastSpoke = now;
  if (!enabled) return;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  const v = voices[kind]; if (v) u.voice = v;
  if (kind === 'announcer') { u.rate = 0.9; u.pitch = 0.55; u.volume = 1; }
  else { u.rate = 1.0 + hype * 0.32; u.pitch = 0.95 + hype * 0.45; u.volume = 0.75 + hype * 0.25; }
  speaking = { kind, priority };
  u.onend = () => { speaking = null; };
  synth.speak(u);
}

// ------------------------------------------------------------------------------------------------
// Match brain: tracks momentum and picks what is worth saying.
// ------------------------------------------------------------------------------------------------
let names = { P1: 'Player one', P2: 'Player two' };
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
  setNames(n) { names = { ...names, ...n }; },

  matchIntro({ stage, skins }) {
    hype = 0.45;
    say(`${names.P1} versus ${names.P2}!`, { kind: 'announcer', priority: 3 });
    setTimeout(() => say(fresh([
      `Welcome to Duelicious! Tonight, ${names.P1} takes on ${names.P2}${stage ? ` at the ${stage}` : ''}!`,
      `What a matchup! ${names.P1} as ${skins.P1}, against ${names.P2} as ${skins.P2}. This is going to be delicious!`,
      `The crowd is on their feet! ${names.P1} and ${names.P2}, swords up, phones ready!`,
    ]), { priority: 2 }), 1700);
  },

  round({ round, final, score }) {
    resetRound();
    say(final ? 'Final round!' : `Round ${round}!`, { kind: 'announcer', priority: 3 });
    if (final) setTimeout(() => say(fresh([
      'One round, winner takes all! I can barely breathe!',
      'This is it! Everything comes down to this!',
    ]), { priority: 2, spike: 0.3 }), 1300);
    else if (round > 1) {
      const lead = score.P1 > score.P2 ? 'P1' : score.P2 > score.P1 ? 'P2' : null;
      if (lead) setTimeout(() => say(fresh([
        `${names[lead]} is one round away from glory. Can ${names[other(lead)]} answer back?`,
        `${names[other(lead)]} needs this round. No pressure!`,
      ]), { priority: 2 }), 1300);
    }
  },

  fight() {
    say('Fight!', { kind: 'announcer', priority: 3 });
    hype = Math.max(hype, 0.4);
    clearInterval(idleTimer);
    idleTimer = setInterval(() => {
      hype = Math.max(0.2, hype - 0.04); // excitement cools if nothing happens
      if (performance.now() - lastAction > 7000) {
        lastAction = performance.now();
        say(fresh([
          'Both fighters circling... who blinks first?',
          'The tension in here is unreal!',
          'Somebody make a move!',
          'They are reading each other... a mind game!',
          'Patience... waiting for the opening...',
        ]));
      }
    }, 1000);
  },

  strikeStart({ slot, power }) {
    lastAction = performance.now();
    if (power) say(fresh([`${names[slot]} unleashes the power strike!`, 'Here it comes, full power!', `Power strike from ${names[slot]}!`]), { priority: 2, spike: 0.25 });
  },

  result(r) {
    lastAction = performance.now();
    const A = names[r.attacker]; const D = names[r.defender];
    if (r.type === 'hit') {
      streak = streak.slot === r.attacker ? { slot: r.attacker, n: streak.n + 1 } : { slot: r.attacker, n: 1 };
      blocks[r.defender] = 0;
      if (r.power) return say(fresh([`DEVASTATING! ${A} lands the power strike!`, `OH MY! What a blow from ${A}!`, `That one shook the whole arena!`]), { priority: 2, spike: 0.35 });
      if (!firstBlood) { firstBlood = true; return say(fresh([`First blood to ${A}!`, `${A} draws first blood!`, `And ${A} opens the scoring!`]), { priority: 2, spike: 0.15 }); }
      if (streak.n === 3) return say(fresh([`${A} is on fire! Three in a row!`, `${D} can't find an answer!`, `Combo! ${A} is cooking!`]), { priority: 2, spike: 0.25 });
      if (streak.n >= 5) return say(fresh([`${A} is unstoppable!`, `This is a masterclass from ${A}!`]), { priority: 2, spike: 0.2 });
      return say(fresh([`Clean hit!`, `${A} finds the gap!`, `Wrong guard, ${D}!`, `Right through the defence!`, `Nice read by ${A}!`, `Ooh, that stings!`]), { spike: 0.08 });
    }
    if (r.type === 'block') {
      blocks[r.defender] += 1; streak = { slot: null, n: 0 };
      if (blocks[r.defender] === 3) return say(fresh([`${D} is a wall! Nothing gets through!`, `Rock solid defence from ${D}!`]), { priority: 2, spike: 0.1 });
      return say(fresh(['Blocked!', `${D} saw it coming!`, 'Steel on steel!', 'Good guard!', `Denied!`]), { spike: 0.04 });
    }
    if (r.type === 'parry') {
      streak = { slot: null, n: 0 };
      return say(fresh([`PARRY! ${D} read that like a book!`, `What timing! ${A} is wide open!`, `Perfect parry from ${D}!`, `Turned it right around! ${A} is stunned!`]), { priority: 2, spike: 0.25 });
    }
  },

  state(s) {
    for (const slot of ['P1', 'P2']) {
      const p = s[slot]; if (!p) continue;
      const before = hp[slot]; hp[slot] = p.health;
      if (p.health <= 30 && p.health > 0 && !lowCalled[slot] && before > 30) {
        lowCalled[slot] = true;
        const behindBefore = hp[other(slot)] < 50;
        say(behindBefore
          ? fresh(['Both fighters on the edge! Anyone\'s game!', 'One hit could end it! For either of them!'])
          : fresh([`${names[slot]} is in serious trouble!`, `${names[slot]} is hanging by a thread!`, `Danger zone for ${names[slot]}!`]),
        { priority: 2, spike: 0.2 });
      }
      if (p.focus >= 100 && !focusFull[slot]) {
        focusFull[slot] = true;
        say(fresh([`${names[slot]}'s focus is full! Power strike is ready!`, `Watch out, ${names[other(slot)]}! ${names[slot]} is charged up!`]), { priority: 1, spike: 0.1 });
      }
      if (p.focus < 100) focusFull[slot] = false;
    }
    if (s.timeLeft === 10 && !tenCalled) {
      tenCalled = true;
      const lead = hp.P1 > hp.P2 ? 'P1' : hp.P2 > hp.P1 ? 'P2' : null;
      say(lead ? `Ten seconds! ${names[other(lead)]} needs something, now!` : 'Ten seconds left! Dead even!', { priority: 2, spike: 0.2 });
    }
  },

  roundEnd({ winner, reason }) {
    clearInterval(idleTimer);
    if (reason === 'ko') say('K.O.!', { kind: 'announcer', priority: 3 });
    else say('Time!', { kind: 'announcer', priority: 3 });
    if (!winner) return setTimeout(() => say('A draw! Neither one would give an inch!', { priority: 2 }), 1500);
    const perfect = hp[winner] >= 100;
    const close = hp[winner] <= 25;
    setTimeout(() => say(perfect
      ? fresh([`PERFECT! ${names[winner]} didn't take a single scratch!`, 'Flawless! Absolutely flawless!'])
      : close
        ? fresh([`By the skin of their teeth! ${names[winner]} survives!`, `What a comeback! ${names[winner]} takes it with almost nothing left!`])
        : reason === 'ko'
          ? fresh([`${names[winner]} sends ${names[other(winner)]} to the floor!`, `It's all over! ${names[winner]} takes the round!`, `Lights out! ${names[winner]}!`])
          : fresh([`${names[winner]} wins it on the clock!`, `Time runs out and ${names[winner]} takes the round!`]),
    { priority: 2, spike: 0.3 }), 1400);
  },

  matchEnd({ winner, stats }) {
    clearInterval(idleTimer);
    hype = 0.9;
    say(`${names[winner]} wins!`, { kind: 'announcer', priority: 3 });
    const s = stats?.[winner];
    setTimeout(() => say(fresh([
      `What a performance! ${names[winner]} is the Duelicious champion!`,
      `${names[winner]} takes the match!${s ? ` ${s.hits} clean hits and ${s.parries} parries.` : ''} Delicious!`,
      `Give it up for ${names[winner]}! And ${names[other(winner)]}, you fought with honour!`,
    ]), { priority: 2 }), 1600);
  },

  lobby() { clearInterval(idleTimer); hype = 0.3; },
  joined(slot) { say(fresh([`A challenger appears!`, `${names[slot] || 'A new fighter'} has entered the arena!`]), { priority: 1 }); },
  ready(slot) { say(fresh([`${names[slot]} is ready to rumble!`, `${names[slot]} locks in!`]), { priority: 1 }); },
};
