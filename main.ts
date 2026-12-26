// BotArena v4 entry program (Node 22, standard library only).
// Hands the app in: copies game/ (static files, no build step, no network) and
// screenshots/ to /output, then writes /output/dossier.json with make.fun's vendored
// buildDossier library, unchanged. Locally: mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';
// @ts-expect-error plain-JS game modules, imported to prove the shipped engine runs as-is
import { playDuel, verifyHashChainedLog } from './game/src/duel-engine-sealed-bid.js';
// @ts-expect-error plain-JS game modules
import { BUILT_IN_BOTS } from './game/src/bots-16-strategies.js';
// @ts-expect-error plain-JS game modules
import { runLeague, runKnockout } from './game/src/league-knockout-compare.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// --- authored exhibition ladder -----------------------------------------------------------
// Before handing anything in, run the exact engine the browser ships: the featured duel
// (Konter vs Threshold, seed 20261226) plus the full 240-duel league and top-8 knockout.
// If the engine were broken or non-deterministic this program would say so loudly instead
// of quietly packaging a mock-up. The numbers printed here match the screenshots.
const konter = BUILT_IN_BOTS.find((bot: { id: string }) => bot.id === 'konter');
const threshold = BUILT_IN_BOTS.find((bot: { id: string }) => bot.id === 'threshold');
const featured = playDuel(konter, threshold, '20261226');
const featuredAgain = playDuel(konter, threshold, '20261226');
const chain = verifyHashChainedLog(featured.events);
if (!chain.ok || featured.logHash !== featuredAgain.logHash || featured.events.length < 240) {
  console.error('BotArena engine check FAILED: chain ok=' + chain.ok +
    ' events=' + featured.events.length + ' deterministic=' + (featured.logHash === featuredAgain.logHash));
  process.exit(1);
}
const league = runLeague();
const knockout = runKnockout(league.standings);
console.log('BotArena v4 exhibition: Konter ' + featured.profitOne + ' — ' + featured.profitTwo +
  ' Threshold (seed 20261226, ' + featured.events.length + ' events, log #' + featured.logHash + ')');
console.log('League: ' + league.duels.length + ' duels, champion ' + knockout.champion.name +
  ', league leader ' + league.standings[0].bot.name + ' (' + league.standings[0].points + ' pts)');

// --- hand the entry in ---------------------------------------------------------------------
mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
}

const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};
try {
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
  console.log('dossier.json written to ' + out);
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  console.error('main.ts: no dossier.json written: ' + err.message);
  process.exitCode = 1;
}
