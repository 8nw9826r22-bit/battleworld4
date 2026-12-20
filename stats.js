// Cheap post-match counters, updated as events occur. Nothing is stored after the match.
import { TYPES } from './balance.js';

export class Stats {
  constructor() {
    const z = () => Object.fromEntries(TYPES.map(t => [t, 0]));
    this.team = [0, 1].map(() => ({
      placed: 0, lost: 0, kills: 0, killsByType: z(), deathsByType: z(), placedByType: z(),
      mineKills: 0, fireKills: 0, flagPickups: 0, flagReturns: 0, flagCaptures: 0,
      stanceChanges: 0, healed: 0, fledByType: z(), escortByType: z(),
    }));
    this.environmentKills = 0;
    this.topKiller = null; // { type, team, kills, id }
  }
  placed(team, type) { this.team[team].placed++; this.team[team].placedByType[type]++; }
  death(team, type, killerTeam, killerType, cause) {
    this.team[team].lost++; this.team[team].deathsByType[type]++;
    if (killerTeam >= 0 && killerTeam !== team) {
      this.team[killerTeam].kills++;
      if (killerType) this.team[killerTeam].killsByType[killerType]++;
      if (cause === 'mine') this.team[killerTeam].mineKills++;
      if (cause === 'fire' || cause === 'lava') this.team[killerTeam].fireKills++;
    } else {
      this.environmentKills++;
      if (cause === 'fire' || cause === 'lava') this.team[1 - team].fireKills++;
    }
  }
  noteKiller(id, type, team, kills) {
    if (!this.topKiller || kills > this.topKiller.kills) this.topKiller = { id, type, team, kills };
  }
}
