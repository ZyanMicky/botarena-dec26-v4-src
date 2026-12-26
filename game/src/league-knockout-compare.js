// League, knockout, custom-bot testing and version comparison for BotArena v4.
// Everything runs the real duel engine on shared seeds: the same seed list is used for
// every pairing, so bots are compared on identical order sequences, never on luck.

import { playDuel } from './duel-engine-sealed-bid.js';
import { BUILT_IN_BOTS } from './bots-16-strategies.js';

export const LEAGUE_SEED = 'league-20261226';
export const SHARED_TEST_SEEDS = ['shared-1', 'shared-2', 'shared-3'];

// Round-robin over ordered pairings: 16 bots x 15 rivals = 240 league duels, so every
// bot meets every rival from both seat assignments (each duel itself is seat-swapped).
export function runLeague(seed = LEAGUE_SEED) {
  const table = new Map(BUILT_IN_BOTS.map((bot) => [bot.id, {
    bot, played: 0, won: 0, drawn: 0, lost: 0, points: 0,
    profitFor: 0, profitAgainst: 0, elo: 1500, form: [], versus: {},
  }]));
  const duels = [];
  for (const home of BUILT_IN_BOTS) {
    for (const away of BUILT_IN_BOTS) {
      if (home.id === away.id) continue;
      const duel = playDuel(home, away, seed + ':' + home.id + '>' + away.id);
      duels.push(duel);
      recordLeagueResult(table.get(home.id), table.get(away.id), duel.profitOne, duel.profitTwo);
    }
  }
  const standings = [...table.values()].sort((a, b) =>
    b.points - a.points || (b.profitFor - b.profitAgainst) - (a.profitFor - a.profitAgainst) || b.elo - a.elo);
  standings.forEach((row, i) => { row.rank = i + 1; row.avgProfit = row.profitFor / row.played; });
  return { seed, duels, standings };
}

function recordLeagueResult(homeRow, awayRow, homeProfit, awayProfit) {
  const homeWon = homeProfit > awayProfit;
  const drawn = homeProfit === awayProfit;
  for (const [row, mine, theirs, rivalId] of [
    [homeRow, homeProfit, awayProfit, awayRow.bot.id],
    [awayRow, awayProfit, homeProfit, homeRow.bot.id],
  ]) {
    row.played += 1;
    row.profitFor += mine;
    row.profitAgainst += theirs;
    const mark = mine > theirs ? 'W' : mine === theirs ? 'D' : 'L';
    if (mark === 'W') { row.won += 1; row.points += 3; }
    if (mark === 'D') { row.drawn += 1; row.points += 1; }
    if (mark === 'L') row.lost += 1;
    row.form.push(mark);
    row.versus[rivalId] = (row.versus[rivalId] ?? 0) + (mark === 'W' ? 3 : mark === 'D' ? 1 : 0);
  }
  // Elo, K=24, expected score from the pre-duel ratings.
  const expectedHome = 1 / (1 + Math.pow(10, (awayRow.elo - homeRow.elo) / 400));
  const actualHome = homeWon ? 1 : drawn ? 0.5 : 0;
  homeRow.elo += 24 * (actualHome - expectedHome);
  awayRow.elo += 24 * ((1 - actualHome) - (1 - expectedHome));
}

// Top-8 knockout seeded from the league table: QF 1v8 4v5 2v7 3v6, then SF, then final.
export function runKnockout(standings, seed = LEAGUE_SEED) {
  const top = standings.slice(0, 8).map((row) => row.bot);
  const playTie = (a, b, label) => {
    const duel = playDuel(a, b, seed + ':ko:' + label + ':' + a.id + '>' + b.id);
    // A drawn knockout duel goes to the higher league seed (shown in the bracket).
    const winner = duel.winnerId === b.id ? b : a;
    return { label, a, b, profitA: duel.profitOne, profitB: duel.profitTwo, winner, duel };
  };
  const quarterFinals = [
    playTie(top[0], top[7], 'QF1'), playTie(top[3], top[4], 'QF2'),
    playTie(top[1], top[6], 'QF3'), playTie(top[2], top[5], 'QF4'),
  ];
  const semiFinals = [
    playTie(quarterFinals[0].winner, quarterFinals[1].winner, 'SF1'),
    playTie(quarterFinals[2].winner, quarterFinals[3].winner, 'SF2'),
  ];
  const final = playTie(semiFinals[0].winner, semiFinals[1].winner, 'FINAL');
  return { quarterFinals, semiFinals, final, champion: final.winner };
}

// Test one custom bot against all 16 built-ins on the same shared seeds for everyone.
export function testCustomBotAgainstAllBuiltIns(customBot, seeds = SHARED_TEST_SEEDS) {
  return BUILT_IN_BOTS.map((rival) => {
    let won = 0, drawn = 0, lost = 0, profit = 0, rivalProfit = 0;
    for (const seed of seeds) {
      const duel = playDuel(customBot, rival, 'custom-test:' + seed + ':' + rival.id);
      profit += duel.profitOne;
      rivalProfit += duel.profitTwo;
      if (duel.profitOne > duel.profitTwo) won++;
      else if (duel.profitOne === duel.profitTwo) drawn++;
      else lost++;
    }
    return { rival, won, drawn, lost, avgProfit: profit / seeds.length, avgRivalProfit: rivalProfit / seeds.length, seeds: seeds.length };
  });
}

// Version comparison: bot X and bot Y face the SAME 5 opponents on the SAME seeds.
// Reports the profit delta per opponent and how many orders changed winner or bid.
export function compareBotVersions(botX, botY, opponents, seeds = SHARED_TEST_SEEDS) {
  const rows = opponents.map((opponent) => {
    let profitX = 0, profitY = 0, opponentVsX = 0, opponentVsY = 0, changedOrders = 0, totalOrders = 0;
    for (const seed of seeds) {
      const duelX = playDuel(botX, opponent, 'version-compare:' + seed + ':' + opponent.id);
      const duelY = playDuel(botY, opponent, 'version-compare:' + seed + ':' + opponent.id);
      profitX += duelX.profitOne; opponentVsX += duelX.profitTwo;
      profitY += duelY.profitOne; opponentVsY += duelY.profitTwo;
      duelX.rows.forEach((rowX, i) => {
        const rowY = duelY.rows[i];
        totalOrders++;
        const winnerX = rowX.winnerId === botX.id ? 'me' : rowX.winnerId === opponent.id ? 'opp' : 'none';
        const winnerY = rowY.winnerId === botY.id ? 'me' : rowY.winnerId === opponent.id ? 'opp' : 'none';
        // Compare the version's own bid in whichever seat it sat this playing.
        const bidX = rowX.playing === 1 ? rowX.bidA : rowX.bidB;
        const bidY = rowY.playing === 1 ? rowY.bidA : rowY.bidB;
        if (winnerX !== winnerY || bidX !== bidY) changedOrders++;
      });
    }
    return {
      opponent, profitX, profitY, delta: profitY - profitX,
      opponentVsX, opponentVsY, changedOrders, totalOrders,
    };
  });
  return {
    rows,
    totalDelta: rows.reduce((s, r) => s + r.delta, 0),
    totalChanged: rows.reduce((s, r) => s + r.changedOrders, 0),
    totalOrders: rows.reduce((s, r) => s + r.totalOrders, 0),
  };
}
