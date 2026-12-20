// Procedural doodle sprites, pre-rendered into a cache (type x team x frame x facing) for fast batched draws.
import { TYPES } from './balance.js';

export const PALETTES = {
  normal: [{ main: '#2f6fe4', light: '#dce8fd', dark: '#1d4fb0' }, { main: '#e2463b', light: '#fde0dd', dark: '#a8291f' }],
  cb: [{ main: '#1f77d0', light: '#d6e9fb', dark: '#13528f' }, { main: '#e69b00', light: '#fdeecc', dark: '#9c6800' }],
};
export let TEAM = PALETTES.normal;
export function setPalette(cb) { TEAM = cb ? PALETTES.cb : PALETTES.normal; cache.clear(); }

const INK = '#1c1d22';
const S = 56;           // sprite canvas size (px)
const U = S / 48;       // drawing unit scale
export const SPRITE_SIZE = S;
export const FRAMES = 8; // 0-1 idle, 2-5 walk, 6-7 attack
const cache = new Map();
let contrast = false;
export function setContrast(v) { if (contrast !== v) { contrast = v; cache.clear(); } }

function mk() {
  const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(S, S) : Object.assign(document.createElement('canvas'), { width: S, height: S });
  return c;
}

export function getSprite(type, team, frame, flip) {
  const key = type * 64 + team * 32 + frame * 2 + (flip ? 1 : 0);
  let c = cache.get(key);
  if (!c) {
    c = mk();
    const g = c.getContext('2d');
    g.save();
    if (flip) { g.translate(S, 0); g.scale(-1, 1); }
    g.scale(U, U);
    const pose = frame < 2 ? { walk: 0, bob: frame, atk: 0 } : frame < 6 ? { walk: (frame - 2) / 4, bob: 0, atk: 0 } : { walk: 0, bob: 0, atk: frame - 5 };
    drawUnit(g, TYPES[type], TEAM[team], pose);
    g.restore();
    cache.set(key, c);
  }
  return c;
}

function line(g, x1, y1, x2, y2, w = 3, col = INK) { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); }
function circ(g, x, y, r, fill, stroke = INK, w = 2.6) { g.beginPath(); g.arc(x, y, r, 0, 6.2832); if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = w; g.stroke(); } }
function rrect(g, x, y, w, h, r, fill, stroke = INK, lw = 2.4) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw; g.stroke(); }
}

// Facing right. Feet at y~44, head ~y 13. pose: walk 0..1, bob 0/1, atk 0/1/2
export function drawUnit(g, type, col, pose) {
  g.lineCap = 'round'; g.lineJoin = 'round';
  const crouch = type === 'sniper' ? 6 : 0;
  const bob = pose.bob ? 1 : 0;
  const ph = pose.walk * Math.PI * 2;
  const sw = pose.walk ? Math.sin(ph) : 0;
  const hipY = 33 + crouch * 0.5 + bob * 0.5, hipX = 24;
  const headY = 13 + crouch + bob, headX = 24 + (type === 'sniper' ? 3 : 0);
  const shY = 22 + crouch + bob;
  const lw = contrast ? 3.6 : 3;
  // shadow
  g.fillStyle = 'rgba(0,0,0,0.10)'; g.beginPath(); g.ellipse(24, 45, 10, 2.6, 0, 0, 6.2832); g.fill();
  // back items
  if (type === 'flame') { rrect(g, 13, shY - 2, 8, 14, 3, '#9aa0ab'); line(g, 17, shY + 12, 30, shY + 9, 2, INK); }
  if (type === 'archer') { rrect(g, 14, shY - 4, 5, 13, 2, '#b07a3c'); line(g, 15, shY - 6, 14, shY - 9, 1.6); line(g, 17, shY - 6, 17, shY - 9, 1.6); }
  // legs
  const legL = type === 'sniper' ? [hipX - 4, 44] : [hipX - 5 * sw - 1, 44 - Math.max(0, -Math.cos(ph)) * 2 * (pose.walk ? 1 : 0)];
  const legR = type === 'sniper' ? [hipX + 7, 44] : [hipX + 5 * sw + 1, 44 - Math.max(0, Math.cos(ph)) * 2 * (pose.walk ? 1 : 0)];
  if (type === 'sniper') { line(g, hipX, hipY, hipX + 6, hipY + 4, lw); line(g, hipX + 6, hipY + 4, legR[0], legR[1], lw); line(g, hipX, hipY, legL[0], legL[1], lw); }
  else { line(g, hipX, hipY, legL[0], legL[1], lw); line(g, hipX, hipY, legR[0], legR[1], lw); }
  // body (team-coloured torso)
  const bodyCol = type === 'ninja' ? '#2b2d36' : col.main;
  g.fillStyle = bodyCol; g.strokeStyle = INK; g.lineWidth = 2.4;
  g.beginPath(); g.moveTo(hipX - 5, hipY + 1); g.quadraticCurveTo(hipX - 7, shY, hipX - 2, shY - 2); g.lineTo(hipX + 3, shY - 2); g.quadraticCurveTo(hipX + 7, shY, hipX + 5, hipY + 1); g.closePath(); g.fill(); g.stroke();
  if (type === 'ninja') { // team sash
    line(g, hipX - 5, hipY - 3, hipX + 5, hipY - 3, 3, col.main);
  }
  if (type === 'grenadier') { line(g, hipX - 4, shY, hipX + 4, hipY - 1, 2.6, '#8a5a2b'); for (let k = 0; k < 3; k++) circ(g, hipX - 2 + k * 2.6, shY + 3 + k * 2.6, 1.2, '#444', null); }
  if (type === 'roman') { // lorica stripes
    line(g, hipX - 4, shY + 4, hipX + 4, shY + 4, 1.5, '#e9c46a'); line(g, hipX - 4, shY + 8, hipX + 4, shY + 8, 1.5, '#e9c46a');
  }
  // head
  const skin = '#ffe3c8';
  circ(g, headX, headY, 6.5, type === 'ninja' ? '#2b2d36' : skin, INK, 2.6);
  // eye
  g.fillStyle = INK; g.beginPath(); g.arc(headX + 3, headY - 0.5, 1.1, 0, 6.28); g.fill();
  if (type === 'ninja') { // eye slit + headband + scarf
    g.fillStyle = skin; g.fillRect(headX - 1, headY - 2.2, 7, 3); g.fillStyle = INK; g.beginPath(); g.arc(headX + 3, headY - 0.6, 1, 0, 6.28); g.fill();
    line(g, headX - 6, headY - 3.5, headX + 6, headY - 3.5, 2.6, col.main);
    const tail = pose.walk ? Math.sin(ph * 2) * 2 : 0;
    g.strokeStyle = col.main; g.lineWidth = 2.4; g.beginPath(); g.moveTo(headX - 6, headY - 3); g.quadraticCurveTo(headX - 11, headY - 2 + tail, headX - 15, headY + 1 - tail); g.stroke();
  }
  // hats & helmets
  switch (type) {
    case 'gunner':
      g.fillStyle = col.dark; g.beginPath(); g.arc(headX, headY - 1.5, 6.6, Math.PI, 0); g.fill(); g.strokeStyle = INK; g.lineWidth = 2.2; g.stroke();
      line(g, headX + 2, headY - 1.5, headX + 9, headY - 1.2, 2.4, col.dark); break;
    case 'sniper':
      // ghillie hat: fuzzy green lumps
      for (let k = 0; k < 6; k++) circ(g, headX - 6 + k * 2.4, headY - 5 + (k % 2) * 1.2, 2.4, k % 2 ? '#6f8f3a' : '#55722c', null);
      line(g, headX - 7, headY - 7, headX - 10, headY - 2, 1.5, '#55722c'); break;
    case 'roman':
      g.fillStyle = '#b9bec8'; g.beginPath(); g.arc(headX, headY - 0.5, 7, Math.PI * 1.05, -0.05); g.fill(); g.strokeStyle = INK; g.lineWidth = 2.2; g.stroke();
      line(g, headX - 6, headY + 1, headX - 6, headY + 4, 2, '#b9bec8');
      // red crest
      g.fillStyle = '#d7263d'; g.beginPath(); g.ellipse(headX - 1, headY - 8.5, 6.5, 2.6, 0, 0, 6.28); g.fill(); g.strokeStyle = INK; g.lineWidth = 1.6; g.stroke(); break;
    case 'flame': case 'grenadier':
      g.fillStyle = type === 'flame' ? '#6c7380' : '#5d6b3c'; g.beginPath(); g.arc(headX, headY - 0.5, 7, Math.PI * 1.02, -0.02); g.fill(); g.strokeStyle = INK; g.lineWidth = 2.2; g.stroke();
      if (type === 'flame') { rrect(g, headX + 1, headY - 2, 5, 3.2, 1.2, '#9fd8ff', INK, 1.2); }
      break;
    case 'archer':
      g.fillStyle = col.main; g.beginPath(); g.moveTo(headX - 7, headY + 3); g.quadraticCurveTo(headX - 6, headY - 10, headX + 3, headY - 7.5); g.quadraticCurveTo(headX + 7, headY - 4, headX + 5, headY - 2); g.lineTo(headX - 3, headY - 2); g.closePath(); g.fill(); g.strokeStyle = INK; g.lineWidth = 2.2; g.stroke(); break;
  }
  // arms + weapons
  const a = pose.atk;
  const armSw = pose.walk ? -sw * 3 : 0;
  switch (type) {
    case 'gunner': {
      const kick = a === 1 ? -2 : 0;
      line(g, hipX, shY + 2, hipX + 8 + kick, shY + 5, lw);
      rrect(g, hipX + 2 + kick, shY + 2, 18, 4, 1.5, '#4a4f5a', INK, 2);
      line(g, hipX + 18 + kick, shY + 4, hipX + 22 + kick, shY + 4, 2.2);
      if (a === 1) { g.fillStyle = '#ffd23f'; g.beginPath(); g.moveTo(hipX + 23, shY + 4); g.lineTo(hipX + 30, shY + 1); g.lineTo(hipX + 28, shY + 4); g.lineTo(hipX + 31, shY + 7); g.closePath(); g.fill(); }
      break;
    }
    case 'sniper': {
      line(g, hipX + 2, shY + 2, hipX + 10, shY + 4, lw);
      rrect(g, hipX + 1, shY + 2, 28, 3.2, 1.2, '#3c4048', INK, 1.8);
      rrect(g, hipX + 9, shY - 1, 7, 2.6, 1, '#3c4048', INK, 1.4);
      g.fillStyle = '#fff'; g.beginPath(); g.arc(hipX + 16.5, shY, 1, 0, 6.28); g.fill();
      if (a === 1) { g.fillStyle = '#ffd23f'; g.beginPath(); g.arc(hipX + 32, shY + 3.5, 3, 0, 6.28); g.fill(); }
      break;
    }
    case 'roman': {
      // gladius arm
      const swing = a === 1 ? -0.9 : a === 2 ? 0.7 : 0;
      const sx = hipX + 3, sy = shY + 3;
      const ex = sx + Math.cos(-0.3 + swing) * 8, ey = sy + Math.sin(-0.3 + swing) * 8;
      line(g, sx, sy, ex, ey, lw);
      line(g, ex, ey, ex + Math.cos(-0.9 + swing) * 9, ey + Math.sin(-0.9 + swing) * 9, 2.6, '#c9ced6');
      // scutum shield (in front)
      rrect(g, hipX + 5, shY - 3, 8, 17, 2.4, col.main, INK, 2.4);
      circ(g, hipX + 9, shY + 5.5, 1.8, '#e9c46a', INK, 1.2);
      line(g, hipX + 9, shY - 1, hipX + 9, shY + 3, 1.2, '#e9c46a');
      break;
    }
    case 'ninja': {
      const swing = a === 1 ? -1.2 : a === 2 ? 0.8 : 0.2;
      line(g, hipX, shY + 2, hipX + 7, shY + 5 + armSw, lw);
      const bx = hipX + 7, by = shY + 5 + armSw;
      line(g, bx, by, bx + Math.cos(swing - 0.6) * 10, by + Math.sin(swing - 0.6) * 10, 2.2, '#d8dde5');
      line(g, hipX - 1, shY + 2, hipX - 6, shY + 8 - armSw, lw);
      break;
    }
    case 'flame': {
      line(g, hipX + 1, shY + 3, hipX + 9, shY + 6, lw);
      rrect(g, hipX + 6, shY + 4, 12, 4, 1.6, '#7b828e', INK, 1.8);
      if (a) { g.fillStyle = '#ff8c1a'; g.beginPath(); g.arc(hipX + 20, shY + 6, 2.5, 0, 6.28); g.fill(); }
      break;
    }
    case 'grenadier': {
      const wind = a === 1 ? 1 : a === 2 ? -1 : 0;
      const hx = hipX + (wind > 0 ? -7 : wind < 0 ? 9 : 5), hy = shY + (wind > 0 ? -6 : wind < 0 ? -4 : 6);
      line(g, hipX, shY + 2, hx, hy, lw);
      circ(g, hx + 1.5, hy - 0.5, 2.8, '#3d4a2a', INK, 1.6);
      line(g, hipX - 1, shY + 2, hipX - 5, shY + 9 - armSw, lw);
      break;
    }
    case 'archer': {
      const draw = a === 1 ? 5 : 0;
      line(g, hipX + 1, shY + 3, hipX + 11, shY + 3, lw);
      g.strokeStyle = '#8a5a2b'; g.lineWidth = 2.6; g.beginPath(); g.arc(hipX + 9, shY + 3, 10, -1.2, 1.2); g.stroke();
      line(g, hipX + 9 + Math.cos(-1.2) * 10, shY + 3 + Math.sin(-1.2) * 10, hipX + 9 - draw, shY + 3, 1, '#555');
      line(g, hipX + 9 - draw, shY + 3, hipX + 9 + Math.cos(1.2) * 10, shY + 3 + Math.sin(1.2) * 10, 1, '#555');
      if (a === 1) line(g, hipX + 4 - draw, shY + 3, hipX + 19, shY + 3, 1.6, INK);
      break;
    }
  }
}

// Small icon for toolbars / HUD (static idle pose), drawn into an existing canvas
export function drawIcon(canvas, type, team) {
  const dpr = Math.min(2, (typeof devicePixelRatio !== 'undefined' ? devicePixelRatio : 1));
  const w = canvas.clientWidth || 30, h = canvas.clientHeight || 30;
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  const g = canvas.getContext('2d');
  g.clearRect(0, 0, canvas.width, canvas.height);
  const sc = Math.min(canvas.width, canvas.height) / 48;
  g.save(); g.scale(sc, sc); g.translate(0, -2);
  drawUnit(g, type, TEAM[team], { walk: 0, bob: 0, atk: 0 });
  g.restore();
}
