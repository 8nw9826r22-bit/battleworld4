// Struct-of-arrays unit storage. Pure data.
import { UNITS, TYPES } from './balance.js';

export const OBJ = { ADVANCE: 0, DEFEND: 1, RAID: 2, ESCORT: 3, CARRY: 4, FLEE: 5, REGROUP: 6, HOLD: 7, ANCHOR: 8 };
export const OBJ_NAMES = ['advance', 'defend', 'raid', 'escort', 'carry', 'flee', 'regroup', 'hold', 'anchor'];
export const ST = { ATTACK: 0, DEFENCE: 1, REGROUP: 2, HOLD: 3 };
export const STANCE_NAMES = ['attack', 'defence', 'regroup', 'hold'];
export const STANCE_FROM_NAME = { attack: 0, defence: 1, regroup: 2, hold: 3 };
export const TYPE_ID = Object.fromEntries(TYPES.map((t, i) => [t, i]));
export const UDEF = TYPES.map(t => UNITS[t]);

const F32 = ['x', 'y', 'px', 'py', 'vx', 'vy', 'fx', 'fy', 'hp', 'maxHp', 'atkT', 'burnT', 'staggerT', 'kbx', 'kby',
  'lastHitT', 'thinkT', 'fleeT', 'lprHigh', 'lpr', 'kiteFrac', 'vaultCd', 'disengT', 'reactT', 'healAcc', 'lastDmgT',
  'goalX', 'goalY', 'stuckT', 'progD', 'progT', 'sepScale', 'atkAnim', 'hitFlash', 'waitT', 'slotX', 'slotY',
  'assignT', 'relocT', 'sideBias', 'vaultT', 'spawnT', 'escortDX', 'escortDY', 'healed', 'aimX', 'aimY', 'flameT', 'anchorX', 'anchorY'];
const I32 = ['target', 'burnSrc', 'lastHit', 'squad', 'escortOf', 'stroke', 'kills', 'id'];
const U8 = ['type', 'team', 'alive', 'obj', 'assign', 'burst', 'moveMode', 'field', 'firing', 'inWater', 'inLava',
  'stance', 'pendingStance', 'carrying', 'kiting', 'los', 'direct', 'desperate', 'healOK', 'side', 'loose', 'everFled', 'everEscort', 'sidearm', 'retreating'];

export class Units {
  constructor(cap) {
    this.cap = cap;
    for (const k of F32) this[k] = new Float32Array(cap);
    for (const k of I32) this[k] = new Int32Array(cap);
    for (const k of U8) this[k] = new Uint8Array(cap);
    this.count = 0; // high-water mark (indices < count may be dead)
    this.nextId = 1;
  }
  spawn(typeId, team, x, y, stroke = -1) {
    if (this.count >= this.cap) return -1;
    const i = this.count++;
    const d = UDEF[typeId];
    for (const k of F32) this[k][i] = 0;
    for (const k of U8) this[k][i] = 0;
    this.type[i] = typeId; this.team[i] = team; this.alive[i] = 1;
    this.x[i] = this.px[i] = x; this.y[i] = this.py[i] = y;
    this.anchorX[i] = x; this.anchorY[i] = y;
    this.fx[i] = team === 0 ? 1 : -1; this.fy[i] = 0;
    this.hp[i] = this.maxHp[i] = d.hp;
    this.target[i] = -1; this.burnSrc[i] = -1; this.lastHit[i] = -1; this.squad[i] = -1; this.escortOf[i] = -1;
    this.stroke[i] = stroke; this.kills[i] = 0; this.id[i] = this.nextId++;
    this.burst[i] = d.burst || 0;
    this.sepScale[i] = 1;
    this.lastHitT[i] = -99; this.lastDmgT[i] = -99;
    this.goalX[i] = x; this.goalY[i] = y;
    this.thinkT[i] = (i % 8) * 0.03125; // staggered
    this.kiteFrac[i] = 0;
    return i;
  }
}
