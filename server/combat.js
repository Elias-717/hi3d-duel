// Combat rules: the laptop/server decides every hit (see README "Fairness").
// All numbers come from shared/config.json.

export function createPlayer(cfg) {
  return {
    health: cfg.combat.maxHealth,
    stamina: cfg.combat.maxStamina,
    focus: 0,
    guard: 'mid',
    guardHistory: [{ zone: 'mid', t: 0 }],
    lastParryT: 0,
    lastParryZone: null,
    stunnedUntil: 0,
    recoveringUntil: 0,
    guardBrokenUntil: 0,
    attacking: false,
    roundsWon: 0,
  };
}

export function setGuard(p, zone, t) {
  p.guard = zone;
  p.guardHistory.push({ zone, t });
  if (p.guardHistory.length > 50) p.guardHistory.shift();
}

export function guardAt(p, t) {
  let zone = 'mid';
  for (const g of p.guardHistory) if (g.t <= t) zone = g.zone;
  return zone;
}

export function registerParry(cfg, p, zone, t) {
  if (p.stamina < cfg.combat.parryCost) return false;
  p.stamina -= cfg.combat.parryCost; // a parry attempt is a commitment, not free spam
  p.lastParryT = t;
  p.lastParryZone = zone;
  return true;
}

// Returns { ok, reason } immediately; the outcome arrives later via onResult.
export function startStrike(cfg, att, def, strike, now, onResult) {
  if (att.attacking) return { ok: false, reason: 'busy' };
  if (now < att.stunnedUntil) return { ok: false, reason: 'stunned' };
  if (now < att.recoveringUntil) return { ok: false, reason: 'recovering' };
  const power = strike.power === true && att.focus >= 100;
  if (!power && att.stamina < cfg.combat.strikeCost) return { ok: false, reason: 'no_stamina' };

  if (power) att.focus = 0; else att.stamina -= cfg.combat.strikeCost;
  att.attacking = true;
  const impactT = now + cfg.combat.impactDelayMs;

  setTimeout(() => {
    att.attacking = false;
    const zone = strike.zone;
    const guard = guardAt(def, impactT);
    const parried = !power && def.lastParryZone === zone && impactT - def.lastParryT >= 0 && impactT - def.lastParryT <= cfg.combat.parryWindowMs;
    const guardBroken = impactT < def.guardBrokenUntil;

    let outcome;
    if (parried) {
      att.stunnedUntil = impactT + cfg.combat.parryStunMs;
      def.focus = Math.min(100, def.focus + cfg.combat.focusPerParry);
      outcome = { type: 'parry' };
    } else if (!power && guard === zone && !guardBroken && def.stamina > 0) {
      def.stamina = Math.max(0, def.stamina - cfg.combat.blockCost);
      def.lastBlockT = impactT;
      if (def.stamina === 0) def.guardBrokenUntil = impactT + cfg.combat.guardBreakMs;
      att.recoveringUntil = impactT + cfg.combat.recoveryMs;
      outcome = { type: 'block' };
    } else {
      let dmg = strike.clean ? cfg.combat.cleanDamage : cfg.combat.weakDamage;
      if (power) dmg *= cfg.combat.powerStrikeMultiplier;
      def.health = Math.max(0, def.health - dmg);
      outcome = { type: 'hit', damage: dmg };
    }
    onResult({ ...outcome, zone, power });
  }, cfg.combat.impactDelayMs + cfg.combat.inputBufferMs);

  return { ok: true, impactT, power };
}

export function feint(cfg, p) {
  p.stamina = Math.max(0, p.stamina - cfg.combat.feintCost);
}

export function regen(cfg, p, dtSec) {
  if (p.attacking) return;
  // A defender who blocked in the last second regenerates slower than an idle player
  const recentlyBlocking = Date.now() - (p.lastBlockT || 0) < 1000;
  const rate = recentlyBlocking ? cfg.regen.guardingPerSec : cfg.regen.idlePerSec;
  p.stamina = Math.min(cfg.combat.maxStamina, p.stamina + rate * dtSec);
}

export function publicState(p) {
  const { health, stamina, focus, guard, roundsWon } = p;
  return { health, stamina: Math.round(stamina), focus, guard, roundsWon };
}
