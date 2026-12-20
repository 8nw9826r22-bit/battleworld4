# Battle Draw: Flag Wars

A two-player, same-screen, touch-first battle game for the browser, played in landscape. Each player draws an army and terrain on their own half in secret, then presses Start. Hundreds of little doodle soldiers then fight it out. **You win by stealing the enemy flag and carrying it back across the centre line.** During the battle each player has three live commands: **ATTACK**, **DEFENCE**, **REGROUP** and **HOLD**. You can change command once every 10 seconds.

* Pure static site: no build step, no frameworks, no external assets, fonts or CDNs. Everything is drawn on `<canvas>`, and every sound is synthesised with Web Audio.
* Installable as a PWA and playable offline after the first visit.
* Touch, mouse and keyboard all work at the same time. Two players can use the screen at once.

## What's new in v1.2

* **Grenadiers toned down.** Throw range 230 → 180 and blast radius 48 → 36. In tests, 25 grenadiers used to kill 88% of an equal-points army in the first 10 battle-seconds. They now kill about 71%, and their win rate in that test falls from 100% to 60%. The blast radius was the main cause, because units drawn with the brush stand about 16 px apart.
* **Archers shorter-ranged.** Range 340 → 260. That is well short of snipers (440) and still longer than gunners (190).
* **Roman shields stop more arrows.** The front shield now blocks 65% of arrow damage (bullets stay at 40%).
* **Trees are walkable.** Units can walk through trees at 10% lower speed instead of going around them, and you can draw units inside trees. Trees still block gunner fire, so a forest is cover against gunners. Sniper shots still pass through trees, and arrows are still caught by the canopy.
* **Ninjas vault thicker walls.** Ninjas can vault walls up to 48 px thick (was 17 px), so walls drawn with the default brush can now be vaulted. The vault cooldown is still 6 s. Ninjas can also vault into a walled-in flag.
* **Touchscreens can paint to the bottom edge.** On iPhone and iPad the battlefield now stops above the home-bar swipe zone, which used to swallow touches near the bottom. Terrain strokes within one brush width of the top or bottom edge now fill all the way to that edge.
* Tests: `node scenario-tests.mjs` now has 18 checks, including walkable trees and the thick-wall ninja vault, and all 18 pass.

## What's new in v1.1

* **Slower, calmer battles.** The battle runs at half speed (`PACE = 0.5` in `balance.js`), closer to neal.fun's Battle Draw. The stance cooldown (10 s) and the battle timer are still counted in real seconds. Use the 2× and 4× speed buttons to fast-forward.
* **HOLD play style.** A fourth stance: every unit holds the spot where you drew it. Ranged units fire from their post, and melee steps out at most 70 units to strike, then returns. It is on the battle stance pad (keys G / ').
* **Choose your play style from the start.** Attack, Defence, Regroup or Hold, picked on your handoff card or with the **Style** button above LOCK IN.
* **Distinct movement styles.**
  * Gunners run and gun: they keep advancing while firing.
  * Snipers move slowly, hang well behind the line, creep into trees for cover and pick targets from there.
  * Grenadiers and archers hang back.
  * Ninjas dart in bursts and run ahead of the army.
  * Flamethrowers trudge in just behind the frontline.
  * Romans march in formation.
* **Snipers and trees.** Sniper shots pass through trees (walls still stop them), and snipers can stand inside tree cover. Gunners cannot shoot back through the foliage, but arrows and grenades still arc in.
* **Flamethrowers no longer torch their own army.** Allies are only lightly scorched (20% damage) and are never set alight, and a flamethrower will not fire when friends fill its cone, even when it is desperate. Fuel-tank explosions only do 30% damage to allies, and forest fires spread more slowly. Tested: a block of 12 flamethrowers next to Romans now does at most 61 HP of friendly fire in 10 s, out of about 3,000 HP.
* **Walled-in flags.** You can paint terrain right up to your flag (only the flag base must stay clear). If **Walls destructible by grenades** is on, you may fully enclose your flag with walls. Enemy grenadiers then blast a way in, and raiders follow. Water or lava may never fully seal a flag (trees are walkable since v1.2).
* **🎲 Random Test Battle** on the main menu. Pick units per side (10–300), *Random mix* or *One random type each*, a starting play style (or random) and random terrain, then press **Run**. Both sides get the same number of units but different characters. The results screen lists both line-ups with kills and deaths per type, and **Run another random battle** rolls a new one.
* **Fixed:**
  * Unit counters in the toolbar now fit their buttons. They show what's left, abbreviated (60, 1k, ∞), and the full count is in a tooltip.
  * Grenadiers no longer stand idle when facing a single low-value target.
  * The deploy layout is flat (no folders), and a visible error message appears instead of a blank page if a file is missing.

---

## Deploy to GitHub Pages (exact steps)

1. Create a new repository on GitHub, for example `battle-draw`.
2. Upload **all the files** from the zip to the root of the repository, on the `main` branch. This version has no subfolders, so a plain file upload (including Safari's) works. `index.html` must sit at the top level with every `.js` file beside it.
   * On the web: **Add file → Upload files**, drag in everything from the unzipped folder (including the `js`, `icons`, `tests` and `tools` folders and the hidden `.nojekyll` file), then **Commit changes**.
   * Or with git: `git init && git add -A && git commit -m "Battle Draw" && git branch -M main && git remote add origin https://github.com/<you>/battle-draw.git && git push -u origin main`
3. In the repository, open **Settings → Pages**.
4. Under **Build and deployment**, set **Source** to **Deploy from a branch**.
5. Set **Branch** to `main` and the folder to `/ (root)`, then press **Save**.
6. Wait about a minute, then open `https://<you>.github.io/battle-draw/`.
7. On a phone or tablet, use **Add to Home Screen** (iOS Safari share sheet, or the Android Chrome menu). The game then opens full-screen in landscape and works offline.

> The hidden `.nojekyll` file stops GitHub from running Jekyll, which would otherwise skip some files. Some unzip tools and file pickers hide files whose names start with a dot. If yours does, create an empty file named `.nojekyll` in the repository root by hand.

**Local testing:** ES modules do not load from `file://`, so serve the folder over HTTP. Any static server works, for example `python3 -m http.server 8000`. Then open `http://localhost:8000/`.

---

## How to play

1. **PLAY → Match rules.** Pick timers, unit limits (per type or a points budget, with optional handicap), terrain limits, stance settings and AI toggles. Then both players tap **Accept** on the Rules card and choose who builds first (Blue, Red or a coin flip).
2. **Build turns, one player at a time.** With Hidden Setup on (the default), a full-screen handoff card says *"BLUE'S TURN. Red, look away!"*. The other half of the screen is covered by a curtain. On your turn:
   * Place your **flag** first. It cannot go within 40 units of the centre line or on water, lava, walls or trees.
   * Paint **units** by dragging a finger, or tap to drop one. Draw modes are Scatter, Line, Block, Column and Ring. Romans drawn in Line, Block or Column keep that shape as their formation.
   * Paint **terrain**: walls, water, lava, landmines and trees. The eraser removes terrain and units.
   * Use **More** for brush size, density, starting stance, select-and-move, mirror (symmetry), map templates and Clear half.
   * Tap **LOCK IN**. If the build timer runs out, you are locked in automatically. A missing flag is auto-placed, and a sealed flag gets a path carved open.
3. **Hold START BATTLE** for 1 second. Curtains lift, then 3-2-1-FIGHT!
4. **Battle.** Your only controls are the three stance buttons on your side. The radial sweep shows the shared cooldown.
5. **Win** by bringing the enemy flag into your half. You also win by wiping out the enemy army, or by the timeout rule (draw, sudden death, or most army points), or by forfeit (both players must confirm).

### Controls

| | Player 1 (Blue, left) | Player 2 (Red, right) |
|---|---|---|
| Units (Gunner, Sniper, Roman, Ninja, Flame, Grenadier, Archer) | Q W E R T Y U | I O P [ ] \ ; |
| Terrain (Wall, Water, Lava, Mine, Tree) | 1 2 3 4 5 | 6 7 8 9 0 |
| Flag tool | F | H |
| Undo / Redo | Z / X | N / M |
| Attack / Defence / Regroup / Hold | A / S / D / G | J / K / L / ' |
| Pause | Space or Esc | Space or Esc |

Touch gestures: drag to paint, tap to place one, long-press a placed unit or the flag to pick it up and drag it, two-finger tap to undo (your own half only), long-press a tool for the brush/density popover. While you draw, the placement ring sits slightly above your fingertip so your finger does not hide it.

---

## Storage statement

**Stored:** one small preferences object in `localStorage` under the key `bdfw_prefs`. It is under 1 KB and holds volume, music and sound-effects toggles, haptics, UI size, colour-blind palette, quality, particle density, reduced motion, screen shake, high-contrast outlines and health bars. The service worker also keeps the **static app shell only** (HTML, CSS, JS, icons) in a versioned cache (`bdfw-shell-v…`) so the game works offline. Old caches are deleted on update.

**Never stored:** match rules, armies, layouts, terrain, results, statistics, history or replays. Match rules live in memory only, so a Rematch in the same session can reuse them. They are gone when the tab closes.

**Settings → Clear all stored data** wipes `localStorage`, `sessionStorage`, every Cache Storage entry, and unregisters the service worker.

---

## File tree

```
index.html            app shell (DOM containers, viewport/no-zoom meta)
style.css             layout, docks, screens, animations (safe-area aware, compact rail for short screens)
manifest.json         PWA manifest (fullscreen, landscape)
sw.js                 service worker: versioned app-shell cache only
.nojekyll             tells GitHub Pages not to run Jekyll
package.json          {"type":"module"} so Node can run the tools (not needed by the site)
icons/                procedurally generated icons (tools/make-icons.py)
(all files sit at the top level; the list below groups them by role)
  main.js             app controller: menu → setup → sequential hidden build → start → battle → results
  balance.js          EVERY balance number and AI personality parameter (single tuning file)
  rng.js              seedable RNG (mulberry32) for reproducible simulation
  settings.js         preferences (the only persisted data), haptics, clear-all-data
  nozoom.js           hard no-zoom / no-browser-gesture protections
  input.js            pointer router: player assignment by start position, locking, clamping, gestures, palm rejection
  build.js            build model: placement, draw modes, terrain painting, flag, selection, undo/redo, seal check, templates
  docks.js            per-player build toolbar and battle stance pad
  ui.js               DOM helpers, setup/rules/settings screens, guides, confetti
  render.js           canvas renderer: terrain, units, flags, projectiles, effects, particles, kill-cam camera
  sprites.js          procedural doodle sprites with a pre-rendered cache (type × team × frame × facing)
  audio.js            synthesised sound effects, stance horns and a small chiptune loop
  sim.js              fixed-timestep simulation (DOM-free): movement, collisions, flags, mines, trees, healing, win checks
  units.js            struct-of-arrays unit storage
  spatial.js          spatial hash (counting sort), nearest-first capped queries, per-cell threat sums
  pathing.js          nav grid (16-unit cells) and group flow fields (Dijkstra) with density, lava and mine costs
  terrain.js          terrain grid (8-unit cells), line-of-sight rules, mines, burning trees
  combat.js           damage pipeline, attacks, projectiles, explosions, deaths, statuses
  ai.js               team objective coordinator (quotas), per-unit think (objectives, fleeing, targeting), per-tick act
  stances.js          stance cooldown, regroup lifecycle, stalemate breaker
  formations.js       Roman squads: centurion, standard, column/line/loose, shield wall, dissolve
  stats.js            cheap post-match counters
  scenarios.js        balance scenarios S1–S9, policies, congestion test
  balance-runner.js   balance suite (matrices + pass criteria), shared by Node and the browser
  balance-page.js     ?balance=1 in-browser simulator
  inputlab.js         ?inputlab=1 Input Lab
tests/
  input.html, input-tests.js   automated input-system tests (synthetic PointerEvents)
tools/
  balance.mjs         headless balance simulator (Node, worker threads)
  policies.mjs        stance-policy tournament only
  duel.mjs            single-matchup diagnostic trace
  scenario-tests.mjs  headless walkthrough of the section 14 scenarios
  smoke.mjs           quick simulation smoke test
  make-icons.py       procedural icon generator (Pillow)
  balance-report.txt  last balance run output
```

Hidden developer links: tap the **BATTLE DRAW** title five times on the main menu to show links to the Input Lab, the Balance simulator and the Input tests.

---

## Architecture notes

* **Fixed logical arena** of 1280 × 720 units, scaled to fit between the two side docks and letterboxed on white. All ranges and radii are in arena units, so fairness never depends on the device.
* **Simulation** runs at a fixed 30 Hz, separate from rendering. Rendering interpolates positions between steps. Game speed (1×, 2×, 4×) and the slow-motion kill-cam scale the accumulator.
* **Performance:** struct-of-arrays units, a counting-sort spatial hash rebuilt every tick, nearest-first capped neighbour queries, and per-cell threat sums so a local power ratio costs O(cells) instead of O(neighbours). AI thinks every 250 ms, staggered across units. Flow fields are shared per team and goal and recomputed amortised (at most two per tick). Sprites are pre-rendered. Particles are pooled, and the particle cap follows the quality setting. Device pixel ratio is capped at 2 (1 on Low). An automatic performance mode drops effects when frame time rises.
* **AI:** every unit holds one objective from a strict hierarchy: (1) protect or recover the own flag, (2) raid or escort for the enemy flag, (3) eliminate threats, (4) pursue and keep formation. A team coordinator fills quotas by proximity and role fit, with 1.5 s commit hysteresis. The stance sets the parameters (trigger radius, quotas, leash, flee multiplier). On top of that sit per-type personalities, fleeing based on the local power ratio, escorts and counter-raid evaluation.
* **Movement:** shared Dijkstra flow fields on a 16-unit nav grid. Water costs more, lava much more (carriers accept it more readily), and friendly mines are avoided while enemy mines stay hidden. A density field adds a cost to crowded cells so queues repel traffic. Separation steering allows soft pass-through for allies moving in opposite directions. The stuck detector tells congestion apart from being stuck alone: in congestion a unit queues, compresses its spacing and gets a sidestep bias; alone it is nudged, then re-paths once, rate-limited. Roman columns narrow to single or double file in narrow passages.

---

## Milestone reports

Every milestone below was tested in this build environment: Node 22 for the simulation, and headless Google Chrome via Playwright for the browser. Real-device testing was not possible here; see *Manual device checklist* and *Known limitations*.

**M1 Shell.** Landscape layout with two docks and a letterboxed arena; scaling; rotate blocker; fullscreen; PWA manifest, service worker and icons. *Tested:* the menu renders with no console errors at 1280×640 and at 667×375 (phone landscape, DPR 2). At a 600×900 portrait viewport the rotate blocker appears and the game pauses. After rotating back, Resume works.

**M2 Input system and Input Lab.** `tests/input.html`: **15/15 pass** in headless Chrome. Covered: player assignment by start position; owner locking and clamping when a finger crosses the centre line; two players drawing at once; a second finger not breaking the first stroke; `pointercancel`; palm rejection; tap vs stroke; two-finger-tap undo; long-press pick-up and drag; hold-to-commit; undo/redo and own-half clamping in the build model; toolbar hit-testing (every target ≥48 px and hit-testable on all three tabs); the stance cooldown refusing early taps; gesturestart, ctrl+wheel, dblclick, ctrl+= and two-finger touchstart all `defaultPrevented`, and a second quick touchend (double-tap) prevented. The Input Lab (`?inputlab=1`) loads with no errors and shows the multi-touch visualiser, both full toolbars, the stroke recorder and replay, the hit-test overlay, the cooldown stub, the no-zoom pad (with viewport scale readout) and latency/dropped-pointer counters.

**M3 Build phase.** A scripted play-through clicks PLAY, accepts the rules, builds with curtains and handoffs, locks in both players, holds START (a 0.4 s press does not start; a 1.15 s press does), counts down and fights to a result screen. Build timer expiry with no flag auto-places the flag and locks in. A sealed flag is detected by flood fill, which blocks Lock In; on timer expiry a path is carved open.

**M4 Movement.** Congestion test: **100/100 Romans pass a 60-wide gap within 40 s**, with about 8–10 re-paths per second for the whole group (budget: 25).

**M5 Combat.** All seven units, projectiles, statuses, terrain effects, mines (chain detonation), burning trees that open paths, and flag pickup, drop, return and capture.

**M6 Stances.** Cooldown, same-stance taps, Regroup lifecycle, the stalemate breaker and the Regroup dimming rule: see the scenario tests below.

**M7 Personalities, fleeing, escorts, formations.** Covered by the scenario tests below.

**M8 Balance.** Simulator built and run at 300 runs per cell. 3 of 8 criteria pass; see *Balance*.

**M9 Polish.** Animated sprites (walk cycles, attack frames, hit flash, death spin then an X or a poof), stance auras, the flag-carrier trail and route line, escort rings, flee icons, tracers, arcs, explosions with screen shake, flames, embers, ripples, lava bubbles, tree sway and burning, mine beeps, toasts, banners, the countdown, confetti, the kill-cam, synthesised audio and the stats screen.

### Scenario walkthrough (`node scenario-tests.mjs`): 17/17 pass (v1.1)

```
PASS Stance tapped during cooldown is refused; same stance does not consume cooldown
PASS Regroup is refused (dimmed) while the own flag is being carried
PASS Regroup heals, auto-ends after 6-9s, returns to Attack without touching the cooldown
PASS Stalemate breaker forces both armies into Attack after 20s without damage  — fired at 20.0s
PASS 100 Romans pass a 60-wide gap (>=90% in 40s, re-paths budgeted)  — 100/100 through
PASS Flamethrower holds fire near allies (less friendly fire than baseline), then burns everything when swarmed  — friendly-fire damage 99 (personality) vs 354 (baseline)
PASS A sniper flees when swarmed
PASS Carrier is escorted; when killed, an escort picks the flag up and continues
PASS Counter-raid vs recovery decision  — light defence: counter-raiders + hunters; heavy defence: recovery only
PASS A tree burns down and opens a path
PASS Build timer expiry with no flag: auto flag placement and a sealed flag gets carved open
PASS 1,000 of each unit type on one side (7,000 units) simulates without errors
PASS 2,000-unit battle step time (performance target)
PASS HOLD play style: units stay at the positions they were drawn at
PASS Snipers take cover inside trees and shoot through them; gunners cannot shoot back through the trees
PASS Walled-in flag: allowed only with destructible walls, and grenadiers blast a way in
PASS Flamethrowers placed in a tight block do not wipe out their own army
```

Browser walkthrough, all passing: Clear all stored data leaves `localStorage` empty; both players tapping stance buttons in the same frame both register; a stance tap during cooldown shakes and is refused; pause freezes the sim clock and resume continues it; portrait shows the blocker and pauses; Regroup shows the green recovery zone; Rematch returns to a fresh, empty sequential setup; no console errors.

### Manual device checklist (real phones and tablets)

1. Both players draw with one finger each at the same time: both halves get units.
2. Drag from your half across the centre line: units stay on your half, and the stroke keeps its owner.
3. Put a second finger down while drawing: the first stroke continues.
4. Two-finger tap on your half: undo for that player only.
5. Long-press a placed unit or the flag, then drag it.
6. Double-tap, pinch and long-press the Input Lab test pad, the canvas and the buttons: the page never zooms (scale stays 1.00).
7. Rapid taps on toolbar buttons: every tap registers and nothing zooms.
8. Rest a palm on the screen: the palm counter rises and nothing is drawn.
9. Tap a stance twice in quick succession: the second tap is refused with a shake, a buzz and a vibration (Android).
10. Turn on the hit-test overlay in the Input Lab: every target is green.
11. Rotate to portrait: the rotate blocker appears and the game pauses.
12. Install to the home screen, go offline, and relaunch: the game loads.

---

## Balance

All numbers live in `js/balance.js`. Run the suite with:

```
node balance.mjs 300 --neutral          # full suite (takes a while on 2 cores)
node balance.mjs 20 --no-extras         # quick pair matrices only
node policies.mjs 30                    # stance-policy tournament only
node duel.mjs S3 sniper roman 4         # trace one matchup
node scenario-tests.mjs                 # behaviour checks
```

or open `index.html?balance=1` in a browser. Pair scenarios are cost-normalised (66 points per side, about 5–7 units), seeded, and run half with each side swapped. Draws count as half a win.

### v1.1 quick check (20 runs per cell, after the movement-style changes)

Overall win rate across S1–S6: gunner 51.1%, sniper 54.2%, roman 54.0%, ninja 49.7%, flame 45.9%, grenadier 48.8%, archer 46.4%. All seven are inside the 45–55% target at this sample size. Changes in v1.1: gunner damage 10 → 12, sniper speed 40 → 34, flamethrower speed 58 → 52 and HP back to 95, grenadier damage 36 → 27, blast radius 48, 1 throw per 3.0 s, archer damage 21 → 23. `balance-report.txt` holds this quick run. **The 300-run results below are from v1.0 and have not been re-run for v1.1.** Run `node balance.mjs 300 --neutral` (about 45 minutes on 2 cores) for a full re-check.

### v1.0 results (300 runs per pair cell; extras at 60 runs; neutrality at 100 runs)

| Criterion | Result | Notes |
|---|---|---|
| (a) pair expectations within ±3 pp, none above 85% | **FAIL** | 57 cells outside their band; many equal-cost squad fights land near 0% or 100% |
| (b) every unit 45–55% overall across S1–S6 | **FAIL (close)** | 5 of 7 inside; ninja 56.6%, archer 41.8% |
| (c) each unit top-2 in ≥2 and bottom-2 in ≥2 scenarios | **FAIL** | ninja is never bottom-2; gunner and archer are never top-2 |
| (d) mixed army beats mono spam ≥52% (S8, S9) | **PASS** | 85–100% |
| (e) no stance policy beats another by more than 58% | **FAIL** | Always Defence beats Always Attack 70%; the Regroup policy loses 77–83% to the plain policies |
| (f) personality neutrality ≤4 pp per unit | **FAIL** | shifts of 4–18 pp; personalities change *who* wins matchups, not only how they look |
| (g) left/right flag fairness 47–53% | **PASS** | 52.5%. No flag captures happened in mirrored Attack-vs-Attack skirmishes (fights end by elimination), so the per-type capture share could not be measured |
| (h) 100 Romans through a 60-wide gap | **PASS** | 100/100 in 40 s, 9.9 re-paths/s |

Each unit does show the intended home turf in the rank tables: the sniper is best in S1 and S5, the flamethrower dominates S3 close contact, Romans are strong in S3/S4, the grenadier is strong in S2/S6, and the archer and sniper are weak in close contact.

### Changes from the starting stats

* Gunner: damage 9 → 10, reload 1.0 → 0.9 s, base accuracy 0.92.
* Sniper: 1 shot per 2.2 s → 2.6 s. New close-range accuracy penalty (−45% at minimum range, fading to 0 at 200). Stagger 0.35 → 0.2 s, halved on 150+ HP units.
* Roman: front-arc shield block 60% → 40%.
* Ninja: HP 65 → 80, damage 20 → 22. Hit-and-run disengage 1.5 → 0.7 s, and only below 35% HP. Gentler arcs.
* Flamethrower: HP 95 → 105, speed 55 → 58, range 80 → 85, 22 → 20 dmg/s.
* Grenadier: damage 45 → 36, blast radius 55 → 50, 1 throw per 2.5 → 2.6 s.
* Archer: HP 60 → 75, speed 58 → 60, range 320 → 340, damage 15 → 21, 1 shot per 1.1 → 1.0 s.
* Defence stance: −15% → −8% damage taken, +10% → +5% accuracy when still.
* Regroup: +25% → +40% speed, heal 3% → 5% per second, per-regroup cap 35% → 45%, heal pause after a hit 2 → 1.5 s.
* Engine fixes found by the balance runs: units with no target used to walk to the enemy flag instead of the nearest enemy; the team coordinator only ever ran for one team; Roman squads now fight loose when their centurion is in contact; melee targets are spread instead of piling onto one enemy.

### Win-rate matrices (row beats column, %)

```
S1  row beats column (%)
        gunner sniper roman  ninja  flame  grenad archer 
gunner      -     79      0      4     99     56     28    
sniper     21      -    100     45     99     53     81    
roman     100      0      -     99      0     24     92    
ninja      96     55      1      -      0    100     71    
flame       1      1    100    100      -      0      0    
grenadier  44     48     76      0    100      -     49    
archer     72     19      8     29    100     51      -    

S2  row beats column (%)
        gunner sniper roman  ninja  flame  grenad archer 
gunner      -    100      0      5     93     51     97    
sniper      0      -     95     19     58      2     41    
roman     100      5      -    100      0     19    100    
ninja      95     81      0      -      0    100     94    
flame       7     42    100    100      -      1     29    
grenadier  49     98     81      0     99      -     87    
archer      3     59      0      6     71     13      -    

S3  row beats column (%)
        gunner sniper roman  ninja  flame  grenad archer 
gunner      -    100      0      0      0     83    100    
sniper      0      -     50      0      0      8      0    
roman     100     50      -     99      2     70    100    
ninja     100    100      1      -      1    100    100    
flame     100    100     98     99      -     84    100    
grenadier  18     92     30      0     16      -     62    
archer      0    100      0      0      0     38      -    

S4  row beats column (%)
        gunner sniper roman  ninja  flame  grenad archer 
gunner      -     91      7     14     87     54     48    
sniper      9      -     65     18     75      8     38    
roman      94     35      -     93     13     39     73    
ninja      86     82      7      -      6    100     69    
flame      13     25     87     94      -      0     12    
grenadier  46     92     61      0    100      -     37    
archer     52     62     27     31     88     63      -    

S5  row beats column (%)
        gunner sniper roman  ninja  flame  grenad archer 
gunner      -      9      0     15    100     44     19    
sniper     91      -    100     28    100     99     97    
roman     100      0      -    100      4     27     76    
ninja      85     72      0      -      1    100     59    
flame       0      0     96     99      -      0      0    
grenadier  56      2     73      0    100      -     51    
archer     81      3     24     41    100     49      -    

S6  row beats column (%)
        gunner sniper roman  ninja  flame  grenad archer 
gunner      -     85      1     27    100     52     44    
sniper     15      -    100     58    100     31     76    
roman      99      0      -    100      0      0     43    
ninja      73     42      0      -      0    100     59    
flame       0      0    100    100      -      0      0    
grenadier  49     69    100      0    100      -     60    
archer     56     24     57     41    100     40      -    

Overall average win rate across S1-S6:
  gunner     47.0%
  sniper     49.4%
  roman      54.3%
  ninja      56.6%
  flame      46.9%
  grenadier  54.0%
  archer     41.8%

Rank per scenario (best -> worst):
  S1: sniper 66, ninja 54, grenadier 53, roman 53, archer 46, gunner 44, flame 34
  S2: grenadier 69, ninja 62, gunner 58, roman 54, flame 46, sniper 36, archer 25
  S3: flame 97, roman 70, ninja 67, gunner 47, grenadier 36, archer 23, sniper 10
  S4: ninja 58, roman 58, grenadier 56, archer 54, gunner 50, flame 39, sniper 35
  S5: sniper 86, ninja 53, roman 51, archer 50, grenadier 47, flame 33, gunner 31
  S6: sniper 63, grenadier 63, archer 53, gunner 51, ninja 46, roman 40, flame 33
Top-2 counts: {"gunner":0,"sniper":3,"roman":2,"ninja":4,"flame":1,"grenadier":2,"archer":0}
Bottom-2 counts: {"gunner":2,"sniper":3,"roman":1,"ninja":0,"flame":4,"grenadier":0,"archer":2}

```

Full output, including every failing cell: `tools/balance-report.txt`.

---

## Known limitations

* **Balance targets are only partly met: 3 of 8 criteria pass** (see the table above). Fights between equal-cost squads are close to deterministic, so many pair cells land near 0% or 100% instead of the 54–78% bands. Personalities, stance policies and unit identity also miss their targets. Fixing this needs more tuning time, and possibly smaller, noisier test fights or a different metric such as HP margin. The section 7.2 targets were not edited; the misses are reported as-is. `js/balance.js` and the tools are set up for anyone who continues tuning.
* **Build order has no in-simulation effect**, so "first vs second builder" fairness cannot be measured headlessly. The only asymmetry is information, and hidden setup removes it. Left-vs-right fairness is measured.
* **Shared-screen secrecy.** Unrevealed landmines are hidden from everyone during the battle (on one shared screen, a "faint icon for the owner" would also be visible to the opponent). The *Mines visible to the enemy* rule shows them to both.
* **Performance:** 2,000 units step in roughly 4–9 ms per 30 Hz tick on this machine. 7,000 units on one side (1,000 of each type) works, but the simulation step reaches about 15 ms idle and more in heavy combat, so very large armies play in slight slow motion on slower phones. Automatic performance mode only reduces visual effects.
* **Walled-in flags need grenadiers.** If the attacking side has no grenadiers, a wall-sealed flag cannot be reached (ninjas can still vault walls up to 48 px thick). The battle is then decided by elimination or the timeout rule.
* **HOLD and squads:** Roman squads hold around their centurion's drawn position, so individual Romans may shift by a few units to keep formation.
* **Alternative routes** come from density-weighted flow fields plus sidestep bias, not from a separate second-best field per chokepoint.
* **Gunner "step behind cover while reloading"** is not implemented as a separate behaviour; gunners keep loose spacing and focus-fire.
* **First-launch tutorial:** because nothing may be stored, the game cannot remember whether you have seen the tutorial. The menu highlights *How to Play* in each new session instead, and *Practice build* is one tap away.
* **Haptics** use `navigator.vibrate`, which iOS Safari does not support; it fails silently there, as the spec allows. Screen Wake Lock and orientation lock are requested where the browser supports them.
* Real-device testing (iOS Safari, Android Chrome, tablets) was **not** possible in this build environment. Please run the manual checklist above before relying on it.
