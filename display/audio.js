// Synthesized SFX (no audio files needed, no licensing issues) + two music tracks + announcer voice.
// Music: assets/music/menu.m4a (lobby, results) and assets/music/fight.m4a (rounds), crossfaded.
let ctx = null;
let master = null;

export function unlockAudio() {
  if (ctx) { ctx.resume(); return; }
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  master = ctx.createGain();
  master.gain.value = 0.7;
  const comp = ctx.createDynamicsCompressor();
  master.connect(comp).connect(ctx.destination);
}

export function audioReady() { return Boolean(ctx); }

const MUSIC_VOL = { menu: 0.32, fight: 0.26 };
const tracks = {};
let want = null;
let duck = 1;
function track(name) {
  if (!tracks[name]) {
    const a = new Audio(`/assets/music/${name}.m4a`);
    a.loop = true; a.volume = 0; a.preload = 'auto';
    tracks[name] = a;
  }
  return tracks[name];
}
// Crossfade to 'menu' or 'fight'. Needs a user gesture first (browser autoplay rules): call after unlockAudio().
export function setMusic(name) {
  if (!ctx || want === name) return;
  want = name;
  const a = track(name);
  if (name === 'fight' || a.paused) { try { a.currentTime = 0; } catch { /* not loaded yet */ } }
  a.play().catch(() => {});
}
// Lower the music under the announcer / commentary voice
export function duckMusic(on) { duck = on ? 0.45 : 1; }
setInterval(() => {
  for (const [name, a] of Object.entries(tracks)) {
    const target = name === want ? MUSIC_VOL[name] * duck : 0;
    a.volume = Math.max(0, Math.min(1, a.volume + Math.sign(target - a.volume) * Math.min(0.03, Math.abs(target - a.volume))));
    if (name !== want && a.volume === 0 && !a.paused) a.pause();
  }
}, 50);

function noiseBuffer(sec) {
  const b = ctx.createBuffer(1, ctx.sampleRate * sec, ctx.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}

function env(node, t, a, peak, dur) {
  node.gain.setValueAtTime(0.0001, t);
  node.gain.exponentialRampToValueAtTime(peak, t + a);
  node.gain.exponentialRampToValueAtTime(0.0001, t + dur);
}

function noise(t, dur, type, f0, f1, peak, q = 1) {
  const src = ctx.createBufferSource(); src.buffer = noiseBuffer(dur);
  const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = q;
  f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = ctx.createGain(); env(g, t, 0.01, peak, dur);
  src.connect(f).connect(g).connect(master); src.start(t); src.stop(t + dur);
}

function tone(t, dur, type, f0, f1, peak, a = 0.005) {
  const o = ctx.createOscillator(); o.type = type;
  o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = ctx.createGain(); env(g, t, a, peak, dur);
  o.connect(g).connect(master); o.start(t); o.stop(t + dur);
}

export const sfx = {
  whoosh(power) { if (!ctx) return; const t = ctx.currentTime; noise(t, power ? 0.45 : 0.28, 'bandpass', 500, 3200, power ? 0.9 : 0.6, 1.4); },
  clang() {
    if (!ctx) return; const t = ctx.currentTime;
    for (const f of [1870, 2513, 3311, 4790]) tone(t, 0.6, 'triangle', f, f * 0.98, 0.18);
    noise(t, 0.12, 'highpass', 3000, 6000, 0.5);
  },
  hit(power) {
    if (!ctx) return; const t = ctx.currentTime;
    tone(t, 0.28, 'sine', power ? 140 : 190, 45, 0.9);
    noise(t, 0.18, 'lowpass', 2400, 300, 0.8);
    if (power) tone(t, 0.6, 'sawtooth', 80, 30, 0.35);
  },
  parry() {
    if (!ctx) return; const t = ctx.currentTime;
    tone(t, 0.5, 'sine', 1320, 2640, 0.35); tone(t + 0.05, 0.6, 'triangle', 2637, 2600, 0.2);
    noise(t, 0.2, 'highpass', 4000, 9000, 0.35);
  },
  beep(high) { if (!ctx) return; const t = ctx.currentTime; tone(t, 0.18, 'square', high ? 1320 : 660, high ? 1320 : 660, 0.18); },
  gong() {
    if (!ctx) return; const t = ctx.currentTime;
    for (const f of [110, 220, 331, 467]) tone(t, 2.2, 'sine', f, f * 0.995, 0.25, 0.01);
    noise(t, 0.4, 'lowpass', 1200, 200, 0.4);
  },
  ko() {
    if (!ctx) return; const t = ctx.currentTime;
    tone(t, 1.4, 'sawtooth', 220, 30, 0.5); noise(t, 1.0, 'lowpass', 3000, 80, 0.9);
  },
  select() { if (!ctx) return; const t = ctx.currentTime; tone(t, 0.12, 'triangle', 880, 1760, 0.2); },
};

// Voice clips go through WebAudio. The announcer gets an arena sound: a big hall reverb plus a slapback echo,
// so "FIGHT!" booms like a stadium PA. The caster stays dry and close, like a commentary booth.
let hall = null;
function arenaBus() {
  if (hall) return hall;
  const len = Math.floor(ctx.sampleRate * 2.6);
  const ir = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.8);
  }
  const verb = ctx.createConvolver(); verb.buffer = ir;
  const verbGain = ctx.createGain(); verbGain.gain.value = 0.45;
  const delay = ctx.createDelay(1); delay.delayTime.value = 0.21;
  const fb = ctx.createGain(); fb.gain.value = 0.32;
  const tone = ctx.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = 2600;
  const echoGain = ctx.createGain(); echoGain.gain.value = 0.35;
  const input = ctx.createGain();
  input.connect(verb).connect(verbGain).connect(master);
  input.connect(delay); delay.connect(tone).connect(fb).connect(delay); tone.connect(echoGain).connect(master);
  hall = input;
  return hall;
}
// Fight-mic chain for the deep callout voice: PA horn band (300 Hz - 3.6 kHz), mid push, soft overdrive and a
// hard compressor, like a ringside announcer shouting into a hand mic. A little of it feeds the arena echo.
function micChain(src) {
  const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 300; hp.Q.value = 0.9;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3600; lp.Q.value = 0.9;
  const mid = ctx.createBiquadFilter(); mid.type = 'peaking'; mid.frequency.value = 1400; mid.gain.value = 7; mid.Q.value = 1.1;
  const drive = ctx.createWaveShaper();
  const k = 9; const curve = new Float32Array(1024);
  for (let i = 0; i < 1024; i++) { const x = (i / 1023) * 2 - 1; curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x)); }
  drive.curve = curve; drive.oversample = '2x';
  const pre = ctx.createGain(); pre.gain.value = 0.7;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -24; comp.ratio.value = 8; comp.attack.value = 0.002; comp.release.value = 0.12;
  const out = ctx.createGain(); out.gain.value = 1.1;
  src.connect(hp).connect(lp).connect(mid).connect(pre).connect(drive).connect(comp).connect(out);
  out.connect(master);
  const send = ctx.createGain(); send.gain.value = 0.35; out.connect(send).connect(arenaBus());
}

const routed = new WeakSet();
export function routeVoice(el, kind) {
  if (!ctx || routed.has(el)) return;
  routed.add(el);
  const src = ctx.createMediaElementSource(el);
  if (kind === 'callout') return micChain(src);
  const dry = ctx.createGain(); dry.gain.value = kind === 'announcer' ? 1.15 : 1;
  src.connect(dry).connect(master);
  if (kind === 'announcer') src.connect(arenaBus());
}

// Announcer via the browser's speech engine (free, offline-capable on most laptops).
export function announce(text) {
  if (!ctx || !('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(text);
  u.rate = 0.95; u.pitch = 0.6; u.volume = 1;
  const voices = speechSynthesis.getVoices();
  const v = voices.find((x) => /en-GB|en-US/.test(x.lang) && /male|daniel|david|george/i.test(x.name)) || voices.find((x) => x.lang.startsWith('en'));
  if (v) u.voice = v;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
}
