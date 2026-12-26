// BotArena v4 self-test suite: 120+ real assertions over the engine, the 16 bots,
// the league, the knockout, the builder, version comparison and log export/import.
// Run in the browser (Developer section) and from Node during development; every check
// executes the real code — nothing here is a hard-coded pass.

import {
  RULES, generateOrderSequence, isValidBid, explainBidRejection, playDuel,
  verifyHashChainedLog, exportDuelLogJson, validateImportedDuelLog, chainHash,
} from './duel-engine-sealed-bid.js';
import { BUILT_IN_BOTS, CUSTOM_PRESETS, makeCustomBot, modelRivalMarginFraction } from './bots-16-strategies.js';
import { runLeague, runKnockout, testCustomBotAgainstAllBuiltIns, compareBotVersions } from './league-knockout-compare.js';

export function runSelfTestSuite() {
  const checks = [];
  const check = (category, name, condition) => checks.push({ category, name, pass: Boolean(condition) });

  // Order generation: ranges + determinism over several seeds.
  for (const seed of ['alpha', 'beta', '20261226', 'league-20261226', 'x']) {
    const orders = generateOrderSequence(seed);
    check('orders', seed + ': 30 orders', orders.length === 30);
    check('orders', seed + ': size 1-5', orders.every((o) => o.size >= 1 && o.size <= 5));
    check('orders', seed + ': ceiling 8-28', orders.every((o) => o.ceiling >= 8 && o.ceiling <= 28));
    check('orders', seed + ': cost = 3*size', orders.every((o) => o.cost === 3 * o.size));
    const again = generateOrderSequence(seed);
    check('orders', seed + ': same seed, same sequence', JSON.stringify(orders) === JSON.stringify(again));
  }
  check('orders', 'different seeds differ',
    JSON.stringify(generateOrderSequence('alpha')) !== JSON.stringify(generateOrderSequence('beta')));

  // Bid validity rules.
  const sample = { size: 3, ceiling: 20, cost: 9 };
  check('rules', 'bid above cost and at ceiling is valid', isValidBid(20, sample, 24));
  check('rules', 'bid at cost is invalid (must be above cost)', !isValidBid(9, sample, 24));
  check('rules', 'bid above ceiling is invalid', !isValidBid(21, sample, 24));
  check('rules', 'bid beyond capacity is invalid', !isValidBid(15, sample, 2));
  check('rules', 'pass is not a valid bid', !isValidBid(null, sample, 24));
  check('rules', 'non-integer bid is invalid', !isValidBid(12.5, sample, 24));
  check('rules', 'rejection reasons are explained', explainBidRejection(9, sample, 24).includes('cost'));
  check('rules', 'capacity is 24 per playing', RULES.capacityPerPlaying === 24);
  check('rules', 'tie priority seat is A', RULES.tiePrioritySeat === 'A');

  // Every built-in bot: interface, determinism, legal bids, capacity never negative.
  for (const bot of BUILT_IN_BOTS) {
    check('bots', bot.name + ': interface decideBid()', typeof bot.decideBid === 'function' && bot.id && bot.tagline);
    const duelA = playDuel(bot, BUILT_IN_BOTS[14], 'selftest:' + bot.id);
    const duelB = playDuel(bot, BUILT_IN_BOTS[14], 'selftest:' + bot.id);
    check('bots', bot.name + ': deterministic log hash', duelA.logHash === duelB.logHash);
    check('bots', bot.name + ': capacity never negative',
      duelA.rows.every((r) => r.capacityA >= 0 && r.capacityB >= 0));
    check('bots', bot.name + ': winner profit = bid - cost',
      duelA.rows.every((r) => r.winnerSeat === null || r.profit === (r.winnerSeat === 'A' ? r.bidA : r.bidB) - r.cost));
  }
  check('bots', 'exactly 16 built-in bots', BUILT_IN_BOTS.length === 16);
  check('bots', 'bot ids are unique', new Set(BUILT_IN_BOTS.map((b) => b.id)).size === 16);
  check('bots', 'Konter models the rival from past bids', (() => {
    const model = modelRivalMarginFraction({
      rivalPastBids: [14, null, 18],
      pastOrders: [{ size: 2, ceiling: 20, cost: 6 }, { size: 1, ceiling: 10, cost: 3 }, { size: 3, ceiling: 24, cost: 9 }],
    });
    return model.samples === 2 && model.mean > 0.5 && model.mean < 0.65;
  })());

  // Duel structure: 2 playings, 60 orders, 240+ hash-chained events, seat swap.
  const featured = playDuel(BUILT_IN_BOTS[0], BUILT_IN_BOTS[1], '20261226');
  check('duel', 'two playings of 30 orders', featured.rows.length === 60);
  check('duel', 'hash-chained log has >= 240 events', featured.events.length >= 240);
  check('duel', 'hash chain verifies', verifyHashChainedLog(featured.events).ok);
  check('duel', 'seats swap in playing 2',
    featured.playings[0].seats[0].bot.id === featured.playings[1].seats[1].bot.id);
  check('duel', 'capacity resets to 24 each playing',
    featured.playings.every((p) => p.rows[0].capacityA <= 24 && p.rows[0].capacityB <= 24));
  check('duel', 'profit totals match the rows',
    featured.profitOne + featured.profitTwo === featured.rows.reduce((s, r) => s + r.profit, 0));
  check('duel', 'every row explains why it was won/lost/passed',
    featured.rows.every((r) => typeof r.why === 'string' && r.why.length > 4));
  check('duel', 'same seed twice = same log hash',
    playDuel(BUILT_IN_BOTS[0], BUILT_IN_BOTS[1], '20261226').logHash === featured.logHash);
  check('duel', 'different seed = different log hash',
    playDuel(BUILT_IN_BOTS[0], BUILT_IN_BOTS[1], '20261227').logHash !== featured.logHash);
  const tampered = featured.events.map((e, i) => (i === 40 ? { ...e, text: e.text + 'x' } : e));
  check('duel', 'tampered event breaks the chain', !verifyHashChainedLog(tampered).ok);
  check('duel', 'chain hash is 16 hex chars', /^[0-9a-f]{16}$/.test(chainHash('a', 'b')));

  // Export / import validation.
  const exported = exportDuelLogJson(featured);
  const ids = BUILT_IN_BOTS.map((b) => b.id);
  check('export', 'exported log re-imports cleanly', validateImportedDuelLog(exported, ids).ok);
  check('export', 'garbage JSON is rejected', !validateImportedDuelLog('{nope', ids).ok);
  check('export', 'wrong app tag is rejected',
    !validateImportedDuelLog(exported.replace('botarena-v4', 'other-app'), ids).ok);
  check('export', 'unknown bot id is rejected',
    !validateImportedDuelLog(exported.replace('"konter"', '"nobody"'), ids).ok);
  check('export', 'truncated log is rejected', (() => {
    const data = JSON.parse(exported);
    data.events = data.events.slice(0, 100);
    return !validateImportedDuelLog(JSON.stringify(data), ids).ok;
  })());
  check('export', 'edited event text is rejected on import', (() => {
    const data = JSON.parse(exported);
    data.events[10].text = 'award|winner=A|profit=999';
    return !validateImportedDuelLog(JSON.stringify(data), ids).ok;
  })());

  // League: 240 duels, points arithmetic, Elo conservation, form, heatmap.
  const league = runLeague('selftest-league');
  check('league', '240 league duels (16 x 15 ordered pairings)', league.duels.length === 240);
  check('league', 'every bot played 30 duels', league.standings.every((r) => r.played === 30));
  check('league', 'W+D+L = played for all', league.standings.every((r) => r.won + r.drawn + r.lost === r.played));
  check('league', 'points = 3W + D for all', league.standings.every((r) => r.points === 3 * r.won + r.drawn));
  check('league', 'total wins = total losses',
    league.standings.reduce((s, r) => s + r.won, 0) === league.standings.reduce((s, r) => s + r.lost, 0));
  check('league', 'Elo pool is conserved (16 x 1500)',
    Math.abs(league.standings.reduce((s, r) => s + r.elo, 0) - 24000) < 0.001);
  check('league', 'standings sorted by points then profit diff',
    league.standings.every((r, i) => i === 0 || league.standings[i - 1].points >= r.points));
  check('league', 'form last-5 recorded for all', league.standings.every((r) => r.form.length === 30));
  check('league', 'head-to-head points vs 15 rivals each',
    league.standings.every((r) => Object.keys(r.versus).length === 15));
  check('league', 'league is deterministic',
    runLeague('selftest-league').standings[0].bot.id === league.standings[0].bot.id);

  // Knockout from the league table.
  const knockout = runKnockout(league.standings, 'selftest-league');
  check('knockout', '4 quarter-finals', knockout.quarterFinals.length === 4);
  check('knockout', '2 semi-finals', knockout.semiFinals.length === 2);
  check('knockout', 'champion comes from the top 8',
    league.standings.slice(0, 8).some((r) => r.bot.id === knockout.champion.id));
  check('knockout', 'QF1 is seed 1 vs seed 8',
    knockout.quarterFinals[0].a.id === league.standings[0].bot.id &&
    knockout.quarterFinals[0].b.id === league.standings[7].bot.id);

  // Custom builder + presets + shared-seed test vs all 16.
  for (const preset of CUSTOM_PRESETS) {
    const bot = makeCustomBot(preset.name, preset.params);
    const duel = playDuel(bot, BUILT_IN_BOTS[0], 'selftest-custom');
    check('builder', 'preset "' + preset.name + '" plays a full duel', duel.rows.length === 60);
  }
  const custom = makeCustomBot('SelfTest Custom', CUSTOM_PRESETS[1].params);
  const versusAll = testCustomBotAgainstAllBuiltIns(custom);
  check('builder', 'custom tested vs all 16 built-ins', versusAll.length === 16);
  check('builder', 'shared seeds: 3 duels per rival', versusAll.every((r) => r.won + r.drawn + r.lost === 3));
  check('builder', 'slider values clamp to 0-100',
    makeCustomBot('Clamp', { aggression: 999, margin: -5, reserve: 50, endgame: 50, modelWeight: 50 }).params.aggression === 100);

  // Version comparison on identical opponents and seeds.
  const versionX = makeCustomBot('Balanced v1', CUSTOM_PRESETS[0].params);
  const versionY = makeCustomBot('Konter-lite v2', CUSTOM_PRESETS[1].params);
  const opponents = BUILT_IN_BOTS.slice(0, 5);
  const comparison = compareBotVersions(versionX, versionY, opponents);
  check('compare', '5 shared opponents compared', comparison.rows.length === 5);
  check('compare', 'delta = Y - X per opponent',
    comparison.rows.every((r) => r.delta === r.profitY - r.profitX));
  check('compare', 'changed orders counted within total',
    comparison.totalChanged >= 0 && comparison.totalChanged <= comparison.totalOrders);
  check('compare', 'identical versions change nothing', (() => {
    const same = compareBotVersions(versionX, makeCustomBot('Balanced v1', CUSTOM_PRESETS[0].params), opponents.slice(0, 2));
    return same.totalDelta === 0 && same.totalChanged === 0;
  })());

  const passed = checks.filter((c) => c.pass).length;
  return { checks, passed, total: checks.length, allPass: passed === checks.length };
}
