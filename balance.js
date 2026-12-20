// ============================================================================
// balance.js - EVERY balance number and AI personality parameter lives here.
// Distances are logical arena units (arena is 1280 x 720). Times are seconds.
// Tuned with the headless balance simulator (tools/balance.mjs, ?balance=1).
// ============================================================================

export const ARENA = { W: 1280, H: 720, HALF: 640, FLAG_CENTER_MARGIN: 40 };

// Battle pace: simulated seconds per real second at 1x speed. 0.5 = the whole battle plays at half speed
// (closer to neal.fun's Battle Draw). Stance cooldown and the battle timer stay in REAL seconds.
export const PACE = 0.5;

// Movement styles (section 6.3 personalities). hangBack: how far behind the army's front line a unit
// likes to stay when it has nothing to shoot (negative = runs ahead). runGun: keeps advancing while firing
// down to this fraction of its range (Attack stance only). dash: ninja burst-and-pause speed modulation.
export const MOVE_STYLE = {
  gunner:    { hangBack: 0,   runGun: 0.8, runGunSpeed: 0.45, runGunAccuracy: -0.03 },
  sniper:    { hangBack: 110, treeCover: 240 },
  roman:     { hangBack: 0 },
  ninja:     { hangBack: -60, dash: 0.45 },
  flame:     { hangBack: 18 },
  grenadier: { hangBack: 70 },
  archer:    { hangBack: 40 },
};

export const SIM = {
  DT: 1 / 30,              // fixed simulation timestep
  THINK: 0.25,             // per-unit AI re-evaluation interval (staggered)
  COORD: 0.5,              // team objective coordinator interval
  MIN_COMMIT: 1.5,         // objective hysteresis (minimum commit time)
  SIGHT: 520,              // target acquisition radius
  SEP_GAP: 1.5,            // extra separation gap between bodies
  CORPSE_CAP: 260,         // max corpses kept for rendering
  REAR_BONUS: 0.25,        // melee damage bonus from the target's rear arc
  REAR_ARC: Math.PI * 0.6, // full width of the "rear" arc (radians)
  SIDEARM_DPS_FRAC: 0.25,  // close-quarters sidearm DPS as a fraction of normal DPS
  SIDEARM_RANGE: 25,
  STAGGER_HEAVY: 0.2,     // stagger time on heavy hits
  KILL_CREDIT_WINDOW: 3,   // kills credited to last attacker within this window
  REACTION_MIN: 0.2, REACTION_MAX: 1.0, REACTION_DIST_SCALE: 900,
};

export const TYPES = ['gunner', 'sniper', 'roman', 'ninja', 'flame', 'grenadier', 'archer'];

// Starting values from the design doc, then tuned (see README "Balance changes").
export const UNITS = {
  gunner: {
    name: 'Gunner', role: 'Reliable all-rounder with sustained ranged DPS',
    hp: 100, speed: 60, range: 190, minRange: 0, cost: 10, radius: 5,
    kind: 'bullet', dmg: 12, burst: 3, shotInterval: 1 / 3, reload: 0.9,
    accuracy: 0.92, accFalloff: 0.3, needsLOS: true,
    flee: 2.5, kiteDist: 70,
    strengths: ['Mid-range open fights', 'Kites flamethrowers & ninjas', 'Mixed armies'],
    weaknesses: ['Roman shield walls', 'Snipers at long range', 'Grenade splash on tight lines'],
    personality: 'The disciplined shooter: loose staggered firing lines, focus-fire, steps behind cover while reloading.',
  },
  sniper: {
    name: 'Sniper', role: 'Long-range glass cannon',
    hp: 45, speed: 34, range: 440, minRange: 90, cost: 14, radius: 5,
    kind: 'sniper', dmg: 70, interval: 2.6, pierce: 1, ignoreShield: true,
    accuracy: 0.92, accFalloff: 0.12, closePenalty: 0.45, closeRange: 200, needsLOS: true, heavy: true, sidearm: true,
    flee: 1.5, kiteDist: 150,
    strengths: ['Open ground at long range', 'High-HP targets', 'Overwatch over chokepoints'],
    weaknesses: ['Ninjas and anything that reaches it', 'Heavy cover', 'Low HP'],
    personality: 'The lone wolf: spreads out from other snipers, crouches behind the frontline, relocates after shots.',
  },
  roman: {
    name: 'Roman Legionary', role: 'Tanky frontliner with a front-arc shield',
    hp: 170, speed: 52, range: 22, minRange: 0, cost: 12, radius: 5.5,
    kind: 'melee', dmg: 16, interval: 0.9,
    shield: 0.4, shieldArrow: 0.65, shieldArc: Math.PI * 0.75, // damage blocked from the front arc: bullets 40%, arrows 65%
    flee: 3.5, formationSpeed: 0.95, extraReaction: 0.4,
    strengths: ['Close contact', 'Holding chokepoints', 'Blocks bullets & arrows from the front'],
    weaknesses: ['Flamethrowers & grenades', 'Snipers (pierce armour)', 'Ninjas from behind'],
    personality: 'The disciplined formation: marches in squads with a centurion and standard, shields to the threat.',
  },
  ninja: {
    name: 'Ninja', role: 'Fast flanker and flag raider',
    hp: 80, speed: 135, range: 20, minRange: 0, cost: 11, radius: 4.5,
    kind: 'melee', dmg: 22, interval: 0.6, dodge: 0.3, vaultCd: 6, vaultWall: 48, vaultReach: 60, // vaults walls up to vaultWall px thick
    flee: 2.2, disengageTime: 0.7, disengageHp: 0.35, arcStrength: 0.35,
    strengths: ['Closing on snipers, archers, grenadiers', 'Flanking & rear attacks', 'Flag raids'],
    weaknesses: ['Romans & flamethrowers up close', 'Low HP'],
    personality: 'The opportunistic flanker: darting curved arcs, timed pincers, hit-and-run.',
  },
  flame: {
    name: 'Flamethrower', role: 'Short-range cone that melts clusters',
    hp: 95, speed: 52, range: 85, minRange: 0, cost: 13, radius: 5,
    kind: 'flame', dps: 20, coneHalf: 0.42, burnDps: 6, burnTime: 3,
    deathBlast: 25, deathRadius: 40,
    flee: 3.0, allyConeTolerance: 0.10, waitMax: 2.5, allyDamage: 0.2, deathBlastAllies: 0.3,
    strengths: ['Romans & ninjas up close', 'Clusters', 'Ignites forests'],
    weaknesses: ['Out-ranged by snipers, archers, gunners', 'Fuel tank explodes on death'],
    personality: 'The careful torch: checks its cone for friends, takes its own lane, burns everything when swarmed.',
  },
  grenadier: {
    name: 'Grenadier', role: 'Area denial over walls and trees',
    hp: 80, speed: 50, range: 180, minRange: 60, cost: 13, radius: 5,
    kind: 'grenade', dmg: 27, aoe: 36, interval: 3.0, flight: 0.85, knockback: 70,
    sidearm: true, flee: 1.8, kiteDist: 90, clusterMin: 3,
    strengths: ['Chokepoints & clusters', 'Anything behind walls', 'Tight Roman blocks'],
    weaknesses: ['Ninjas', 'Snipers', 'Spread-out targets'],
    personality: 'The artillery: stays behind the lines, waits for 3+ enemies in a blast, spreads volleys.',
  },
  archer: {
    name: 'Archer', role: 'Long-range arcing skirmisher',
    hp: 75, speed: 60, range: 260, minRange: 0, cost: 10, radius: 4.5,
    kind: 'arrow', dmg: 23, interval: 1.0, flight: 0.7,
    accuracy: 0.93, accFalloff: 0.3, treeBlocks: true,
    flee: 1.8, kiteDist: 110, kiteBudget: 0.4,
    strengths: ['Open skirmishing', 'Arcing over walls', 'Grenadiers & snipers'],
    weaknesses: ['Romans (shield)', 'Ninjas', 'Forests (canopy blocks arrows)'],
    personality: 'The skirmisher: shallow arcs, focus fire, shoot-and-scoot within a kite budget.',
  },
};

// Unit-specific target priorities (bonus subtracted from distance when scoring targets)
export const PRIORITY = {
  gunner:    { carrier: 120, focusAlly: 40 },
  sniper:    { carrier: 400, flame: 160, grenadier: 160, hpWeight: 0.9 },
  roman:     { carrier: 140 },
  ninja:     { carrier: 200, ranged: 140, rear: 30 },
  flame:     { carrier: 120 },
  grenadier: { carrier: 150, cluster: 40 },
  archer:    { carrier: 160, focusAlly: 30, grenadier: 60, sniper: 60 },
};

// Combat modifiers
export const COMBAT = {
  attackStanceDamageTaken: 1.10,
  defenceStanceDamageTaken: 0.92,
  defenceStationaryAccuracy: 0.05,
  shieldWallBonus: 0.10,
  gunnerFocusCap: 2,         // max allies already shooting a target for focus preference
  kiteFireRate: 0.6,         // fire-rate multiplier while kiting/retreating
  fleeFireRate: 0.5,
  friendlyFireExplosive: true,
};

// Terrain
export const TERRAIN = {
  CELL: 8, // terrain grid resolution (160 x 90)
  waterSpeed: 0.5, waterAttackSlow: 0.85, treeSpeed: 0.9, // trees are walkable but slow units by 10%
  lavaDps: 18, lavaSpeed: 0.8, lavaBurnAfter: 3,
  mineArm: 1.0, mineTrigger: 14, mineDmg: 60, mineRadius: 50, mineKnock: 90, mineChain: 55,
  treeBurnTime: 6, treeBurnDps: 6, treeSpreadChance: 0.12, treeBurnRadius: 12,
  // pathing costs per nav cell
  costWater: 3.0, costTree: 1.15, costLava: 14, costDensity: 0.55,
};

export const NAV = { CELL: 16 }; // nav grid 80 x 45

export const FLAG = {
  pickupRadius: 14, carrierSlow: 0.8, dropReturn: 8, returnRadius: 14,
};

// Stance parameters (objective-priority hierarchy, section 6.2 + section 8)
export const STANCE = {
  cooldown: 10,
  attack: { p1Radius: 120, p1Quota: 0.20, p1QuotaFlag: 0.50, p2: true, p2Quota: 0.40, p3Radius: 140, leash: 400, fleeMult: 1.3, speed: 1.15, dmgTaken: 1.10 },
  defence: { p1Radius: 220, p1Quota: 0.60, p1QuotaFlag: 0.60, p2: false, p2Quota: 0, p3Radius: 120, leash: 120, fleeMult: 1.2, speed: 0.85, dmgTaken: 0.92, zone: 160 },
  regroup: { p1Quota: 1.0, speed: 1.4, zone: 120, healRate: 0.05, healPauseAfterHit: 1.5, healEnemyBlock: 100, healCap: 0.45, backToBackWindow: 30, backToBackMult: 0.5, holdAfterArrive: 6, maxDuration: 9, arriveFrac: 0.6 },
  hold: { p1Radius: 140, p1Quota: 0.25, p1QuotaFlag: 0.50, p2: false, p2Quota: 0, p3Radius: 90, leash: 70, fleeMult: 1.5, speed: 1.0, dmgTaken: 0.95 },
  off: { p1Quota: 0.25 },
  stalemate: 20,
  counterRaidQuota: 0.25,
};

// Fleeing (section 6.4)
export const FLEE = {
  radius: 180, sustain: 0.6, release: 0.7, maxEpisode: 6, lastUnits: 3,
};

// Escorts (section 6.5)
export const ESCORT = { max: 8, frac: 0.2, radius: 300 };

// Formations (section 6.6)
export const FORMATION = {
  squadMin: 8, squadMax: 12, spacing: 12, dissolveFrac: 0.3, contactDist: 34, squadContact: 70, lineDist: 150,
};

// Personality parameters (section 6.3). Costs are built in (spacing, delays, reduced uptime).
export const PERSONALITY = {
  gunner: { spacing: 17 },
  sniper: { spacing: 60, relocateDist: 150 },
  roman: {},
  ninja: { pincerSpread: 0.9 },
  flame: { spacing: 40, desperateLPR: 1.8, desperateCount: 3, desperateRadius: 40 },
  grenadier: { spacing: 50, aimSpread: 26 },
  archer: { spacing: 14 },
};

export const SUDDEN_DEATH = { speed: 1.5, carrierSlow: 1.0 };

export const REINFORCE = { cooldown: 20, count: 5 };

// Default match rules (fresh every battle; never stored)
export const DEFAULT_RULES = {
  buildTimer: 90, battleTimer: 180, onTimeout: 'points',
  limitMode: 'perType', // 'perType' | 'points'
  limits: { gunner: 60, sniper: 20, roman: 60, ninja: 40, flame: 25, grenadier: 25, archer: 50 },
  pointsBudget: 1500, handicap: 1.0, handicapPlayer: 1,
  terrainLimits: { wall: 900, water: 900, lava: 500, mine: 12, tree: 500 }, terrainOn: true, randomTest: false,
  stances: true, cooldown: 10, regroupHeal: 1.0, stanceVisible: true, stalemate: true,
  personalities: true, fleeing: true, escorts: true,
  hidden: true, friendlyFire: true, dmgNumbers: false, healthBars: true, minesVisible: false,
  flagDrop: 8, carrierSlow: 0.8, wallsDestructible: false, reinforcements: false, speed: 1,
  firstBuilder: 'coin',
};

export const PRESETS = {
  Classic: { gunner: 60, sniper: 20, roman: 60, ninja: 40, flame: 25, grenadier: 25, archer: 50 },
  Skirmish: { gunner: 15, sniper: 5, roman: 15, ninja: 10, flame: 6, grenadier: 6, archer: 12 },
  'Mass Battle': { gunner: 250, sniper: 60, roman: 250, ninja: 150, flame: 80, grenadier: 80, archer: 200 },
  'Snipers vs Ninjas': { gunner: 0, sniper: 40, roman: 0, ninja: 60, flame: 0, grenadier: 0, archer: 0 },
  'Roman Legion Only': { gunner: 0, sniper: 0, roman: 300, ninja: 0, flame: 0, grenadier: 0, archer: 0 },
  'Chaos (unlimited)': { gunner: -1, sniper: -1, roman: -1, ninja: -1, flame: -1, grenadier: -1, archer: -1 },
};
export const HARD_CAP = 1000;
