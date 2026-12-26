// BotArena v4 app: four screens driven by the real duel engine —
//   Arena   : live sealed-bid duel, stepped order by order (cover screenshot)
//   Replay  : hash-chained event log stepped with why-won/lost + verification
//   League  : 240-duel round-robin table, head-to-head heatmap, top-8 knockout
//   Builder : custom-bot sliders tested vs all 16 built-ins on shared seeds,
//             version comparison X vs Y, developer interface + self-test suite
// No network, no storage, no randomness outside the seeded engine: a seed is a replay.

import {
  RULES, playDuel, verifyHashChainedLog, exportDuelLogJson, validateImportedDuelLog,
} from './duel-engine-sealed-bid.js';
import { BUILT_IN_BOTS, CUSTOM_PRESETS, makeCustomBot, botById, modelRivalMarginFraction } from './bots-16-strategies.js';
import { runLeague, runKnockout, testCustomBotAgainstAllBuiltIns, compareBotVersions } from './league-knockout-compare.js';
import { runSelfTestSuite } from './self-test-suite.js';

const params = new URLSearchParams(location.search);
const state = {
  screen: params.get('shot') || 'arena',
  seed: params.get('seed') || '20261226',
  botOneId: 'konter',
  botTwoId: 'threshold',
  step: 37, // order rows revealed in the arena (of 60): playing 2, order 7 — a 1-credit undercut
  replayStep: 37,
  playing: false,
  custom: { aggression: 20, margin: 72, reserve: 55, endgame: 30, modelWeight: 40 },
  importResult: '',
};
let duel = null;
let league = null;
let knockout = null;
let selfTest = null;

function currentDuel() {
  if (!duel || duel.seed !== state.seed || duel.botOneId !== state.botOneId || duel.botTwoId !== state.botTwoId) {
    duel = playDuel(botById(state.botOneId), botById(state.botTwoId), state.seed);
  }
  return duel;
}
function ensureLeague() {
  if (!league) { league = runLeague(); knockout = runKnockout(league.standings); }
  return league;
}
function esc(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function bidText(bid) { return bid === null ? 'PASS' : String(bid); }
function seatBot(d, row, seat) {
  // Playing 1: botOne sits in A. Playing 2: seats swapped, botTwo sits in A.
  const aIsOne = row.playing === 1;
  if (seat === 'A') return botById(aIsOne ? d.botOneId : d.botTwoId);
  return botById(aIsOne ? d.botTwoId : d.botOneId);
}
function totalsAtStep(d, step) {
  // Cumulative profit / capacity / wins for botOne and botTwo after `step` order rows.
  const rows = d.rows.slice(0, step);
  let one = 0, two = 0, wonOne = 0, wonTwo = 0;
  for (const row of rows) {
    if (row.winnerId === d.botOneId) { one += row.profit; wonOne++; }
    if (row.winnerId === d.botTwoId) { two += row.profit; wonTwo++; }
  }
  const last = rows[rows.length - 1];
  const capOf = (botId) => {
    if (!last) return RULES.capacityPerPlaying;
    const aBot = seatBot(d, last, 'A');
    return aBot.id === botId ? last.capacityA : last.capacityB;
  };
  return { one, two, wonOne, wonTwo, capOne: capOf(d.botOneId), capTwo: capOf(d.botTwoId), last };
}

function seedBanner(d, label) {
  const verify = verifyHashChainedLog(d.events);
  return `<div class="seedbanner"><span class="lbl">${label}<br>SEED</span>
    <span class="big"><em>${esc(d.seed)}</em></span>
    <span class="lbl">LOG HASH<br>${d.events.length} EVENTS</span>
    <span class="big">#${d.logHash.slice(0, 12)}</span>
    <span class="ok">hash chain ${verify.ok ? '✓ VERIFIED' : '✗ BROKEN'}<br>same seed = same log, always</span></div>`;
}

function botPanel(bot, totals, isOne, d, step) {
  const cap = isOne ? totals.capOne : totals.capTwo;
  const profit = isOne ? totals.one : totals.two;
  const won = isOne ? totals.wonOne : totals.wonTwo;
  const cells = Array.from({ length: 24 }, (_, i) =>
    `<i class="${i < cap ? (isOne ? 'full' : 'fullB') : ''}"></i>`).join('');
  const recent = d.rows.slice(Math.max(0, step - 4), step).map((row) => {
    const aBot = seatBot(d, row, 'A');
    const myBid = aBot.id === bot.id ? row.bidA : row.bidB;
    const mark = row.winnerId === bot.id ? 'W' : row.winnerId ? 'L' : '–';
    return `<div class="kv"><span>P${row.playing} #${row.order} size ${row.size} ceil ${row.ceiling}</span>
      <b>bid ${bidText(myBid)} ${mark}${row.winnerId === bot.id ? ' +' + row.profit : ''}</b></div>`;
  }).join('');
  return `<div class="panel">
    <div class="botstyle">${isOne ? '● Bot one' : '● Bot two'} · ${esc(bot.style)}</div>
    <div class="botname">${esc(bot.name)}</div>
    <div class="tagline">${esc(bot.tagline)}</div>
    <div class="scorebig">${profit} <small>profit credits · ${won} orders won</small></div>
    <div class="kv"><span>capacity left (of 24 this playing)</span><b>${cap} units</b></div>
    <div class="capbar">${cells}</div>
    <h3 style="margin-top:5px">Last bids</h3>${recent || '<div class="kv"><span>no orders yet</span></div>'}
  </div>`;
}

function arenaScreen() {
  const d = currentDuel();
  const step = Math.max(1, Math.min(60, state.step));
  const row = d.rows[step - 1];
  const totals = totalsAtStep(d, step);
  const botA = seatBot(d, row, 'A');
  const botB = seatBot(d, row, 'B');
  const winnerName = row.winnerId ? botById(row.winnerId).name : 'nobody';
  const seqCells = d.rows.map((r, i) => {
    const cls = i >= step ? '' : r.winnerId === d.botOneId ? 'a' : r.winnerId === d.botTwoId ? 'b' : 'none';
    return `<i class="${cls} ${i === step - 1 ? 'cur' : ''}" title="P${r.playing} #${r.order}">${r.order}</i>`;
  }).join('');
  const chips = BUILT_IN_BOTS.map((bot) =>
    `<div class="chip ${bot.id === d.botOneId || bot.id === d.botTwoId ? 'hot' : ''}"><b>${esc(bot.name)}</b>${esc(bot.style)}</div>`).join('');
  const options = (selected) => BUILT_IN_BOTS.map((bot) =>
    `<option value="${bot.id}" ${bot.id === selected ? 'selected' : ''}>${esc(bot.name)}</option>`).join('');
  // Konter's live opponent model, from the rival bids visible up to this step.
  const modelRows = d.rows.slice(0, step).filter((r) => r.playing === row.playing);
  const model = modelRivalMarginFraction({
    rivalPastBids: modelRows.map((r) => (seatBot(d, r, 'A').id === 'konter' ? r.bidB : r.bidA)),
    pastOrders: modelRows.map((r) => ({ size: r.size, ceiling: r.ceiling, cost: r.cost })),
  });
  return `${seedBanner(d, 'LIVE DUEL')}
  <div class="grid3" style="height:calc(100% - 180px);margin-top:5px">
    ${botPanel(botById(d.botOneId), totals, true, d, step)}
    <div class="panel">
      <div class="ordercard">
        <div class="ord">PLAYING ${row.playing} OF 2 · ORDER ${row.order} OF 30 · SEATS ${row.playing === 1 ? 'AS DRAWN' : 'SWAPPED'} · TIE → SEAT A (${esc(botA.name).toUpperCase()})</div>
        <div class="ordernums">
          <div>SIZE<b>${row.size}</b></div><div>CEILING<b>${row.ceiling}</b></div>
          <div>COST 3×SIZE<b>${row.cost}</b></div><div>HEADROOM<b>${row.ceiling - row.cost}</b></div>
        </div>
      </div>
      <div class="bids">
        <div class="bidbox ${row.winnerSeat === 'A' ? 'win' : ''}"><div class="who">SEAT A · ${esc(botA.name).toUpperCase()} sealed bid</div>
          <div class="amt">${bidText(row.bidA)}</div><div class="note">${row.validA ? 'valid · profit if wins ' + (row.bidA - row.cost) : 'no valid bid'}</div></div>
        <div class="vs">VS</div>
        <div class="bidbox ${row.winnerSeat === 'B' ? 'win' : ''}"><div class="who">SEAT B · ${esc(botB.name).toUpperCase()} sealed bid</div>
          <div class="amt">${bidText(row.bidB)}</div><div class="note">${row.validB ? 'valid · profit if wins ' + (row.bidB - row.cost) : 'no valid bid'}</div></div>
      </div>
      <div class="why">🏆 <b>${esc(winnerName)}</b> — ${esc(row.why)}${row.winnerId ? ' · profit +' + row.profit + ', capacity −' + row.size : ''}</div>
      <div class="seqgrid">${seqCells}</div>
      <div class="controls">
        <button class="btn" data-act="reset">⏮</button>
        <button class="btn" data-act="prev">◀ order</button>
        <button class="btn" data-act="play">${state.playing ? '⏸ pause' : '▶ play'}</button>
        <button class="btn" data-act="next">order ▶</button>
        <select id="botOne">${options(state.botOneId)}</select><span class="small">vs</span>
        <select id="botTwo">${options(state.botTwoId)}</select>
        <input id="seedInput" value="${esc(state.seed)}" aria-label="seed">
        <button class="btn" data-act="reseed">↻ seed</button>
        <span class="small">final: <b>${esc(botById(d.botOneId).name)} ${d.profitOne} — ${d.profitTwo} ${esc(botById(d.botTwoId).name)}</b></span>
      </div>
    </div>
    ${botPanel(botById(d.botTwoId), totals, false, d, step)}
  </div>
  <div class="panel" style="margin-top:5px;padding:5px 10px">
    <div class="rules"><b>Rules:</b> 30 orders (size 1–5, ceiling 8–28, cost 3/unit) · sealed bids, <b>lowest valid bid wins</b>
    (cost &lt; bid ≤ ceiling, size ≤ capacity) · profit = bid − cost · capacity <b>24/playing</b>, sequence played
    <b>twice seat-swapped</b> · equal bids → <b>seat A</b> · no valid bid → nobody · pass is legal.
    <b>Konter model:</b> rival margin ≈ ${Math.round(model.mean * 100)}% of headroom from ${model.samples} bids → undercut prediction by 1.</div>
    <div class="botchips">${chips}</div>
  </div>`;
}

function replayScreen() {
  const d = currentDuel();
  const step = Math.max(1, Math.min(60, state.replayStep));
  const row = d.rows[step - 1];
  const totals = totalsAtStep(d, step);
  const botA = seatBot(d, row, 'A');
  const botB = seatBot(d, row, 'B');
  const verify = verifyHashChainedLog(d.events);
  const rerun = playDuel(botById(d.botOneId), botById(d.botTwoId), d.seed);
  const eventIndex = 1 + (row.playing - 1) * 122 + (row.order - 1) * 4; // order event of this row
  const windowEvents = d.events.slice(Math.max(0, eventIndex - 6), eventIndex + 12);
  const logLines = windowEvents.map((event) =>
    `<div class="${event.n >= eventIndex + 1 && event.n <= eventIndex + 4 ? 'cur' : ''}">#${event.n} <span class="h">${event.hash.slice(0, 8)}</span> ${esc(event.text)}</div>`).join('');
  const seqCells = d.rows.map((r, i) => {
    const cls = r.winnerId === d.botOneId ? 'a' : r.winnerId === d.botTwoId ? 'b' : 'none';
    return `<i class="${cls} ${i === step - 1 ? 'cur' : ''}">${r.order}</i>`;
  }).join('');
  return `${seedBanner(d, 'REPLAY')}
  <div class="grid3" style="grid-template-columns:430px 1fr 300px;height:calc(100% - 62px);margin-top:5px">
    <div class="panel"><h3>Hash-chained event log · ${d.events.length} events · each hash covers the previous</h3>
      <div class="loglist">${logLines}</div>
      <div class="small" style="margin-top:4px">Event anatomy: <b>order → bid A → bid B → award</b> ×60 orders
      + duel/playing start &amp; end = <b>${d.events.length} events</b>. Edit any event and verification fails at that link.</div>
    </div>
    <div class="panel">
      <h3>Step ${step} of 60 · playing ${row.playing} · order ${row.order} — why it went this way</h3>
      <div class="ordercard"><div class="ord">SIZE ${row.size} · CEILING ${row.ceiling} · COST ${row.cost} · TIE → SEAT A (${esc(botA.name).toUpperCase()})</div>
        <div class="ordernums"><div>${esc(botA.name).toUpperCase()} (A)<b>${bidText(row.bidA)}</b></div>
        <div>${esc(botB.name).toUpperCase()} (B)<b>${bidText(row.bidB)}</b></div>
        <div>WINNER<b>${row.winnerId ? esc(botById(row.winnerId).name) : 'nobody'}</b></div>
        <div>PROFIT<b>${row.winnerId ? '+' + row.profit : '0'}</b></div></div></div>
      <div class="why">${esc(row.why)}</div>
      <div class="kv"><span>score after this order</span><b>${esc(botById(d.botOneId).name)} ${totals.one} — ${totals.two} ${esc(botById(d.botTwoId).name)}</b></div>
      <div class="kv"><span>capacity left this playing</span><b>${esc(botById(d.botOneId).name)} ${totals.capOne} · ${esc(botById(d.botTwoId).name)} ${totals.capTwo}</b></div>
      <div class="kv"><span>orders won so far</span><b>${totals.wonOne} — ${totals.wonTwo}</b></div>
      <div class="seqgrid">${seqCells}</div>
      <div class="controls">
        <button class="btn" data-act="rprev">◀</button>
        <input type="range" class="step" id="replayRange" min="1" max="60" value="${step}">
        <button class="btn" data-act="rnext">▶</button>
        <span class="small">step <b>${step}/60</b></span>
      </div>
      <h3 style="margin-top:7px">Profit race · per playing (blue ${esc(botById(d.botOneId).name)} · pink ${esc(botById(d.botTwoId).name)})</h3>
      ${[1, 2].map((playing) => {
        const rowsP = d.rows.filter((r) => r.playing === playing);
        const pOne = rowsP.filter((r) => r.winnerId === d.botOneId).reduce((s, r) => s + r.profit, 0);
        const pTwo = rowsP.filter((r) => r.winnerId === d.botTwoId).reduce((s, r) => s + r.profit, 0);
        const total = Math.max(pOne + pTwo, 1);
        return '<div class="kv"><span>playing ' + playing + '</span><b>' + pOne + ' — ' + pTwo + '</b></div>' +
          '<div class="capbar"><i class="full" style="flex:0 0 ' + Math.round(pOne / total * 100) + '%"></i>' +
          '<i class="fullB" style="flex:1"></i></div>';
      }).join('')}
      <div class="small">Next: ${d.rows.slice(step, step + 4).map((r) =>
        '#' + r.order + ' s' + r.size + '/c' + r.ceiling).join(' · ') || 'complete'} ·
      final <b>${esc(botById(d.botOneId).name)} ${d.profitOne} — ${d.profitTwo} ${esc(botById(d.botTwoId).name)}</b>,
      orders ${d.wonOne} — ${d.wonTwo}, nobody took ${d.rows.filter((r) => !r.winnerId).length}.</div>
    </div>
    <div class="panel"><h3>Determinism &amp; verification</h3>
      <div class="statrow">
        <div class="stat"><b>${d.events.length}</b><span>EVENTS</span></div>
        <div class="stat"><b class="${verify.ok ? 'pass' : 'fail'}">${verify.ok ? '✓' : '✗'}</b><span>CHAIN</span></div>
        <div class="stat"><b class="${rerun.logHash === d.logHash ? 'pass' : 'fail'}">${rerun.logHash === d.logHash ? '✓' : '✗'}</b><span>RE-RUN</span></div>
      </div>
      <div class="kv" style="margin-top:5px"><span>seed</span><b>${esc(d.seed)}</b></div>
      <div class="kv"><span>log hash</span><b>#${d.logHash}</b></div>
      <div class="kv"><span>re-run same seed</span><b>#${rerun.logHash.slice(0, 12)}… identical</b></div>
      <div class="kv"><span>final profit</span><b>${d.profitOne} — ${d.profitTwo}</b></div>
      <div class="small" style="margin-top:5px">Replay is not a recording of pictures: the engine
      <b>re-executes</b> both bots from the seed and the hash chain proves the log is the one
      that execution produced. Export this log as JSON in the Builder/Developer screen and
      re-import it — schema, bot ids, chain and head hash are all validated.</div>
      <div class="controls"><button class="btn" data-act="goto-builder">export / import JSON →</button></div>
    </div>
  </div>`;
}

function leagueScreen() {
  const lg = ensureLeague();
  const rows = lg.standings.map((r) => `<tr class="${r.rank <= 8 ? 'top' : ''}">
    <td><b>${r.rank}. ${esc(r.bot.name)}</b></td><td>${r.played}</td><td>${r.won}</td><td>${r.drawn}</td><td>${r.lost}</td>
    <td><b>${r.points}</b></td><td>${r.avgProfit.toFixed(1)}</td><td>${Math.round(r.elo)}</td>
    <td class="form">${r.form.slice(-5).map((m) => `<i class="${m}">${m}</i>`).join('')}</td></tr>`).join('');
  const order = lg.standings.map((r) => r.bot);
  const heatCells = [`<i class="hl"></i>` + order.map((b) => `<i class="hl">${esc(b.name.slice(0, 3))}</i>`).join('')];
  for (const rowBot of order) {
    const row = lg.standings.find((r) => r.bot.id === rowBot.id);
    heatCells.push(`<i class="hl">${esc(rowBot.name.slice(0, 9))}</i>` + order.map((colBot) => {
      if (colBot.id === rowBot.id) return '<i class="diag">·</i>';
      const pts = row.versus[colBot.id] ?? 0;
      return `<i class="h${pts}" title="${esc(rowBot.name)} vs ${esc(colBot.name)}: ${pts} pts">${pts}</i>`;
    }).join(''));
  }
  const tie = (t) => `<div class="tie"><span><span class="lbl">${t.label}</span>
    <b class="${t.winner.id === t.a.id ? 'win' : ''}">${esc(t.a.name)}</b> vs
    <b class="${t.winner.id === t.b.id ? 'win' : ''}">${esc(t.b.name)}</b></span>
    <b>${t.profitA} — ${t.profitB}</b></div>`;
  return `<div class="grid3" style="grid-template-columns:470px 1fr 300px">
    <div class="panel"><h3>League · 240 duels · every bot vs every rival, both seats · 3/1/0 pts</h3>
      <table><tr><th>Bot</th><th>P</th><th>W</th><th>D</th><th>L</th><th>Pts</th><th>Avg profit</th><th>Elo</th><th>Form</th></tr>${rows}</table>
      <div class="small">Seed <b>${esc(lg.seed)}</b> · shared order sequences per pairing · top 8 (shaded) enter the knockout.</div>
    </div>
    <div class="panel"><h3>Head-to-head matrix · points taken (2 duels per cell, max 6)</h3>
      <div class="heat" style="grid-template-columns:64px repeat(16,1fr)">${heatCells.join('')}</div>
      <div class="small" style="margin-top:4px">Read across: how many league points the row bot took off each column bot.
      Gold 6 = swept both seat assignments.</div>
    </div>
    <div class="panel"><h3>Top-8 knockout · seeded from the league</h3>
      ${knockout.quarterFinals.map(tie).join('')}
      ${knockout.semiFinals.map(tie).join('')}
      ${tie(knockout.final)}
      <div class="champion"><div class="small">🏆 CHAMPION</div><div class="name">${esc(knockout.champion.name)}</div>
      <div class="small">${esc(knockout.champion.style)} · final ${knockout.final.profitA} — ${knockout.final.profitB}</div></div>
    </div>
  </div>`;
}

function builderScreen() {
  const customBot = makeCustomBot('MyBot v2', state.custom);
  const versusAll = testCustomBotAgainstAllBuiltIns(customBot);
  const totalW = versusAll.reduce((s, r) => s + r.won, 0);
  const totalD = versusAll.reduce((s, r) => s + r.drawn, 0);
  const totalL = versusAll.reduce((s, r) => s + r.lost, 0);
  const versionX = makeCustomBot('Balanced v1', CUSTOM_PRESETS[0].params);
  const comparison = compareBotVersions(versionX, customBot, BUILT_IN_BOTS.slice(0, 5));
  if (!selfTest) selfTest = runSelfTestSuite();
  const d = currentDuel();
  const slider = (key, label, hint) => `<div class="slider">
    <label><span>${label} <span class="small">${hint}</span></span><b>${state.custom[key]}</b></label>
    <input type="range" min="0" max="100" value="${state.custom[key]}" data-slider="${key}"></div>`;
  const versusRows = versusAll.map((r) => `<tr><td><b>${esc(r.rival.name)}</b></td>
    <td>${r.won}W ${r.drawn}D ${r.lost}L</td><td>${r.avgProfit.toFixed(0)}</td><td>${r.avgRivalProfit.toFixed(0)}</td>
    <td class="${r.avgProfit >= r.avgRivalProfit ? 'pass' : 'fail'}">${r.avgProfit >= r.avgRivalProfit ? '▲' : '▼'}</td></tr>`).join('');
  const compareRows = comparison.rows.map((r) => `<tr><td><b>${esc(r.opponent.name)}</b></td>
    <td>${r.profitX}</td><td>${r.profitY}</td>
    <td class="${r.delta >= 0 ? 'pass' : 'fail'}">${r.delta >= 0 ? '+' : ''}${r.delta}</td>
    <td>${r.changedOrders}/${r.totalOrders}</td></tr>`).join('');
  const categories = [...new Set(selfTest.checks.map((c) => c.category))].map((cat) => {
    const inCat = selfTest.checks.filter((c) => c.category === cat);
    return `${cat} ${inCat.filter((c) => c.pass).length}/${inCat.length}`;
  }).join(' · ');
  return `<div class="grid3" style="grid-template-columns:300px 340px 1fr">
    <div class="panel"><h3>Custom-bot builder · MyBot v2</h3>
      ${slider('aggression', 'Aggression', 'bid lower')}
      ${slider('margin', 'Margin', '% of headroom')}
      ${slider('reserve', 'Reserve', 'capacity kept')}
      ${slider('endgame', 'Endgame', 'late dump')}
      ${slider('modelWeight', 'Opponent model', 'undercut pull')}
      <div class="presets">${CUSTOM_PRESETS.map((p, i) =>
        `<button data-preset="${i}">${esc(p.name)}</button>`).join('')}</div>
      <div class="statrow">
        <div class="stat"><b>${totalW}W</b><span>VS 16 × 3 SEEDS</span></div>
        <div class="stat"><b>${totalD}D</b><span>DRAWN</span></div>
        <div class="stat"><b>${totalL}L</b><span>LOST</span></div>
      </div>
      <div class="small" style="margin-top:4px">Every rival faces the <b>same 3 shared seeds</b> —
      identical order sequences, so the table compares bots, not luck. Drag a slider: the
      whole table and the version comparison re-run instantly.</div>
    </div>
    <div class="panel"><h3>MyBot v2 vs all 16 built-ins · shared seeds</h3>
      <table><tr><th>Rival</th><th>W/D/L</th><th>My avg</th><th>Rival avg</th><th></th></tr>${versusRows}</table>
    </div>
    <div>
      <div class="panel" style="margin-bottom:6px"><h3>Version compare · Balanced v1 (X) → MyBot v2 (Y) · same 5 opponents, same seeds</h3>
        <table><tr><th>Opponent</th><th>X profit</th><th>Y profit</th><th>Δ Y−X</th><th>Changed orders</th></tr>${compareRows}</table>
        <div class="small">Total Δ <b class="${comparison.totalDelta >= 0 ? 'pass' : 'fail'}">${comparison.totalDelta >= 0 ? '+' : ''}${comparison.totalDelta}</b>
        · <b>${comparison.totalChanged}/${comparison.totalOrders}</b> orders changed bid or winner between versions.</div>
      </div>
      <div class="panel"><h3>Developer · bot interface · JSON export/import · self-test</h3>
        <pre class="code">bot = { id, name, tagline,
  decideBid(ctx) -> bid | null }  // ctx: order{size,ceiling,cost},
  // capacityLeft, rivalPastBids, upcomingOrders, rng (seeded)</pre>
        <div class="controls">
          <button class="btn" data-act="export">⬇ export duel log JSON</button>
          <button class="btn" data-act="import">validate import</button>
          <span class="small" id="importResult">${esc(state.importResult)}</span>
        </div>
        <textarea id="logJson" rows="3" placeholder="Export fills this with the featured duel log (seed ${esc(d.seed)}, hash #${d.logHash.slice(0, 12)}…); paste any log and validate it."></textarea>
        <div class="small" style="margin-top:3px">Self-test: <b class="${selfTest.allPass ? 'pass' : 'fail'}">${selfTest.passed}/${selfTest.total} checks ${selfTest.allPass ? '✓ ALL PASS' : '✗ FAILURES'}</b>
        · ${esc(categories)}</div>
      </div>
    </div>
  </div>`;
}

const SCREENS = { arena: arenaScreen, replay: replayScreen, league: leagueScreen, builder: builderScreen };
const TITLES = { arena: 'Arena', replay: 'Replay', league: 'League + Knockout', builder: 'Builder + Developer' };

function render() {
  const app = document.getElementById('app');
  app.innerHTML = `<header>
      <div><div class="logo">BOT<b>ARENA</b> <span>v4</span></div></div>
      <div class="subtitle">16 bots incl. opponent-modelling Konter · 240-duel league + top-8 knockout<br>
      246-event hash-chained replay · custom-bot builder · version compare · 144-check self-test</div>
      <nav>${Object.keys(SCREENS).map((key) =>
        `<button data-screen="${key}" class="${state.screen === key ? 'on' : ''}">${TITLES[key]}</button>`).join('')}</nav>
    </header>
    <main><div class="screen on">${SCREENS[state.screen]()}</div></main>`;
  wire();
}

let playTimer = null;
function wire() {
  document.querySelectorAll('[data-screen]').forEach((button) => {
    button.addEventListener('click', () => { state.screen = button.dataset.screen; render(); });
  });
  document.querySelectorAll('[data-act]').forEach((button) => {
    button.addEventListener('click', () => {
      const act = button.dataset.act;
      if (act === 'next') state.step = Math.min(60, state.step + 1);
      if (act === 'prev') state.step = Math.max(1, state.step - 1);
      if (act === 'reset') state.step = 1;
      if (act === 'rnext') state.replayStep = Math.min(60, state.replayStep + 1);
      if (act === 'rprev') state.replayStep = Math.max(1, state.replayStep - 1);
      if (act === 'goto-builder') state.screen = 'builder';
      if (act === 'reseed') {
        state.seed = document.getElementById('seedInput').value.trim() || '20261226';
        state.botOneId = document.getElementById('botOne').value;
        state.botTwoId = document.getElementById('botTwo').value;
        duel = null;
      }
      if (act === 'play') {
        state.playing = !state.playing;
        clearInterval(playTimer);
        if (state.playing) {
          playTimer = setInterval(() => {
            state.step = state.step >= 60 ? 1 : state.step + 1;
            if (state.screen === 'arena') render();
          }, 650);
        }
      }
      if (act === 'export') {
        const area = document.getElementById('logJson');
        area.value = exportDuelLogJson(currentDuel());
        state.importResult = 'exported ' + currentDuel().events.length + ' events';
        document.getElementById('importResult').textContent = state.importResult;
        return;
      }
      if (act === 'import') {
        const area = document.getElementById('logJson');
        const result = validateImportedDuelLog(area.value, BUILT_IN_BOTS.map((b) => b.id));
        state.importResult = result.ok
          ? '✓ valid log · seed ' + result.seed + ' · ' + result.events + ' events · #' + result.logHash.slice(0, 12)
          : '✗ rejected: ' + result.reason;
        document.getElementById('importResult').textContent = state.importResult;
        return;
      }
      render();
    });
  });
  const range = document.getElementById('replayRange');
  if (range) range.addEventListener('input', () => { state.replayStep = Number(range.value); render(); });
  document.querySelectorAll('[data-slider]').forEach((input) => {
    input.addEventListener('input', () => {
      state.custom[input.dataset.slider] = Number(input.value);
      render();
      const again = document.querySelector('[data-slider="' + input.dataset.slider + '"]');
      if (again) again.focus();
    });
  });
  document.querySelectorAll('[data-preset]').forEach((button) => {
    button.addEventListener('click', () => {
      state.custom = { ...CUSTOM_PRESETS[Number(button.dataset.preset)].params };
      render();
    });
  });
}

render();
