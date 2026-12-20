// Preferences: the ONLY thing persisted (localStorage, < 1 KB). Match rules are never stored.
const KEY = 'bdfw_prefs';
export const DEFAULT_PREFS = {
  volume: 0.7, music: true, sfx: true, uiScale: 1, colorBlind: false,
  quality: 'auto', haptics: true, shake: true, particles: 1, reducedMotion: false,
  dmgNumbers: false, healthBars: true, contrast: false,
};
export const prefs = { ...DEFAULT_PREFS };

export function loadPrefs() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw && raw.length < 1024) {
      const o = JSON.parse(raw);
      for (const k of Object.keys(DEFAULT_PREFS)) if (k in o && typeof o[k] === typeof DEFAULT_PREFS[k]) prefs[k] = o[k];
    }
  } catch (e) { /* storage unavailable: keep defaults */ }
  applyPrefs();
  return prefs;
}
export function savePrefs() {
  try {
    const s = JSON.stringify(prefs);
    if (s.length < 1024) localStorage.setItem(KEY, s);
  } catch (e) { /* ignore */ }
  applyPrefs();
}
export function applyPrefs() {
  if (typeof document === 'undefined') return;
  document.documentElement.style.setProperty('--ui', String(prefs.uiScale));
  document.body.classList.toggle('cb', !!prefs.colorBlind);
  document.body.classList.toggle('reduced', !!prefs.reducedMotion);
}
export async function clearAllStoredData() {
  try { localStorage.clear(); } catch (e) { /* ignore */ }
  try { sessionStorage.clear(); } catch (e) { /* ignore */ }
  try {
    if (self.caches) { const keys = await caches.keys(); await Promise.all(keys.map(k => caches.delete(k))); }
  } catch (e) { /* ignore */ }
  try {
    if (navigator.serviceWorker) { const regs = await navigator.serviceWorker.getRegistrations(); await Promise.all(regs.map(r => r.unregister())); }
  } catch (e) { /* ignore */ }
  Object.assign(prefs, DEFAULT_PREFS);
  applyPrefs();
}
export function haptic(pattern) {
  if (!prefs.haptics) return;
  try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (e) { /* silently unsupported (e.g. iOS Safari) */ }
}
