// BotArena v4 duel engine: sealed bids, deterministic seeds, hash-chained replay log.
// Rules (shown in the app, implemented exactly here):
//   * One order sequence = 30 orders. Each order: size 1-5 units, client ceiling 8-28 credits.
//   * Fulfilling an order costs 3 credits per unit. A valid bid is an integer price with
//     cost < bid <= ceiling, and the bidder must hold at least `size` capacity units.
//   * Both bots bid sealed (neither sees the other's current bid). The LOWEST valid bid wins
//     the order, earns profit = bid - 3*size, and spends `size` capacity. A bot may pass.
//   * If no valid bid is made the order goes to nobody. Equal valid bids: the bot in seat A
//     (fixed priority seat, shown in the UI) wins the tie.
//   * A duel plays the same 30-order sequence twice, seats swapped, capacity reset to 24
//     units for each bot at the start of each playing. Higher total profit wins the duel.
// Bot interface: a bot is { id, name, tagline, decideBid(context) -> integer bid | null }.
// Context gives the order, capacities, scores, orders left, the rival's past bids this
// playing (opponent modelling), this bot's past results, and a deterministic rng stream.

export const RULES = Object.freeze({
  ordersPerSequence: 30,
  sizeMin: 1,
  sizeMax: 5,
  ceilingMin: 8,
  ceilingMax: 28,
  costPerUnit: 3,
  capacityPerPlaying: 24,
  playingsPerDuel: 2,
  tiePrioritySeat: 'A',
});

// ---- deterministic randomness ------------------------------------------------------------
// xmur3-style string hash feeding a mulberry32 stream: same seed, same everything, anywhere.
export function hashSeedString(seedText) {
  let h = 1779033703 ^ seedText.length;
  for (let i = 0; i < seedText.length; i++) {
    h = Math.imul(h ^ seedText.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^= h >>> 16) >>> 0;
  };
}

export function makeSeededRng(seedText) {
  let state = hashSeedString(String(seedText))();
  return function nextRandom() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// FNV-1a 64-bit-ish chain hash (two 32-bit lanes) rendered as 16 hex chars.
export function chainHash(previousHash, eventText) {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ previousHash.length;
  const text = previousHash + '|' + eventText;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193) >>> 0;
    b = Math.imul(b ^ (text.charCodeAt(i) + i), 0x85ebca6b) >>> 0;
    b = ((b << 13) | (b >>> 19)) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

// ---- orders ------------------------------------------------------------------------------
export function generateOrderSequence(seed) {
  const rng = makeSeededRng('orders:' + seed);
  const orders = [];
  for (let i = 0; i < RULES.ordersPerSequence; i++) {
    const size = RULES.sizeMin + Math.floor(rng() * (RULES.sizeMax - RULES.sizeMin + 1));
    const ceiling = RULES.ceilingMin + Math.floor(rng() * (RULES.ceilingMax - RULES.ceilingMin + 1));
    orders.push({ index: i + 1, size, ceiling, cost: RULES.costPerUnit * size });
  }
  return orders;
}

export function isValidBid(bid, order, capacityLeft) {
  return Number.isInteger(bid) && bid > order.cost && bid <= order.ceiling && order.size <= capacityLeft;
}

export function explainBidRejection(bid, order, capacityLeft) {
  if (bid === null || bid === undefined) return 'pass';
  if (!Number.isInteger(bid)) return 'not an integer bid';
  if (order.size > capacityLeft) return 'size ' + order.size + ' exceeds capacity ' + capacityLeft;
  if (bid <= order.cost) return 'bid ' + bid + ' not above cost ' + order.cost;
  if (bid > order.ceiling) return 'bid ' + bid + ' above ceiling ' + order.ceiling;
  return 'valid';
}

// ---- one playing of the sequence ---------------------------------------------------------
function playOneSequence(botSeatA, botSeatB, orders, seed, playingNumber, log) {
  const seats = [
    { seat: 'A', bot: botSeatA, capacity: RULES.capacityPerPlaying, profit: 0, won: 0 },
    { seat: 'B', bot: botSeatB, capacity: RULES.capacityPerPlaying, profit: 0, won: 0 },
  ];
  const pastBids = { A: [], B: [] }; // every bid each seat made (null = pass), for modelling
  const pastResults = { A: [], B: [] };
  const rows = [];
  log.push('playing-start|' + playingNumber + '|A=' + botSeatA.id + '|B=' + botSeatB.id + '|capacity=24+24');

  for (const order of orders) {
    const bids = seats.map((me, i) => {
      const rival = seats[1 - i];
      const context = {
        order,
        seat: me.seat,
        capacityLeft: me.capacity,
        rivalCapacityLeft: rival.capacity,
        myProfit: me.profit,
        rivalProfit: rival.profit,
        ordersLeft: RULES.ordersPerSequence - order.index,
        ordersSeen: order.index - 1,
        rivalPastBids: pastBids[rival.seat].slice(),
        myPastBids: pastBids[me.seat].slice(),
        myPastResults: pastResults[me.seat].slice(),
        pastOrders: orders.slice(0, order.index - 1),
        upcomingOrders: orders.slice(order.index), // the sequence is public: planning is legal
        rng: makeSeededRng(seed + ':' + playingNumber + ':' + me.bot.id + ':' + order.index),
      };
      const raw = me.bot.decideBid(context);
      return raw === undefined ? null : raw;
    });

    const valid = bids.map((bid, i) => isValidBid(bid, order, seats[i].capacity));
    let winner = -1;
    let why;
    if (valid[0] && valid[1]) {
      if (bids[0] < bids[1]) { winner = 0; why = 'lower sealed bid ' + bids[0] + ' < ' + bids[1]; }
      else if (bids[1] < bids[0]) { winner = 1; why = 'lower sealed bid ' + bids[1] + ' < ' + bids[0]; }
      else { winner = 0; why = 'equal bids ' + bids[0] + ' — seat A tie priority'; }
    } else if (valid[0] || valid[1]) {
      winner = valid[0] ? 0 : 1;
      const loserBid = bids[1 - winner];
      why = 'only valid bid (' + explainBidRejection(loserBid, order, seats[1 - winner].capacity) + ' by rival)';
    } else {
      why = 'no valid bid — order goes to nobody (' +
        explainBidRejection(bids[0], order, seats[0].capacity) + ' / ' +
        explainBidRejection(bids[1], order, seats[1].capacity) + ')';
    }

    let profit = 0;
    if (winner >= 0) {
      profit = bids[winner] - order.cost;
      seats[winner].profit += profit;
      seats[winner].capacity -= order.size;
      seats[winner].won += 1;
    }
    pastBids.A.push(bids[0]);
    pastBids.B.push(bids[1]);
    pastResults.A.push(winner === 0 ? 'W' : winner === 1 ? 'L' : '-');
    pastResults.B.push(winner === 1 ? 'W' : winner === 0 ? 'L' : '-');

    const row = {
      playing: playingNumber, order: order.index, size: order.size, ceiling: order.ceiling,
      cost: order.cost, bidA: bids[0], bidB: bids[1], validA: valid[0], validB: valid[1],
      winnerSeat: winner === -1 ? null : seats[winner].seat,
      winnerId: winner === -1 ? null : seats[winner].bot.id,
      profit, why,
      capacityA: seats[0].capacity, capacityB: seats[1].capacity,
      profitA: seats[0].profit, profitB: seats[1].profit,
    };
    rows.push(row);
    log.push('order|' + playingNumber + '.' + order.index + '|size=' + order.size + '|ceil=' + order.ceiling);
    log.push('bid|A=' + (bids[0] === null ? 'pass' : bids[0]) + '|valid=' + (valid[0] ? 1 : 0));
    log.push('bid|B=' + (bids[1] === null ? 'pass' : bids[1]) + '|valid=' + (valid[1] ? 1 : 0));
    log.push('award|winner=' + (row.winnerSeat ?? 'none') + '|profit=' + profit +
      '|cap=' + seats[0].capacity + '+' + seats[1].capacity + '|score=' + seats[0].profit + '+' + seats[1].profit);
  }
  log.push('playing-end|' + playingNumber + '|score=' + seats[0].profit + '+' + seats[1].profit +
    '|won=' + seats[0].won + '+' + seats[1].won);
  return { seats, rows };
}

// ---- a full duel: same sequence twice, seats swapped -------------------------------------
export function playDuel(botOne, botTwo, seed) {
  const orders = generateOrderSequence(seed);
  const logLines = ['duel-start|seed=' + seed + '|bots=' + botOne.id + ' vs ' + botTwo.id +
    '|rules=30orders,size1-5,ceil8-28,cost3,cap24,tieA'];
  const first = playOneSequence(botOne, botTwo, orders, seed, 1, logLines);
  const second = playOneSequence(botTwo, botOne, orders, seed, 2, logLines);

  const profitOne = first.seats[0].profit + second.seats[1].profit;
  const profitTwo = first.seats[1].profit + second.seats[0].profit;
  const wonOne = first.seats[0].won + second.seats[1].won;
  const wonTwo = first.seats[1].won + second.seats[0].won;
  logLines.push('duel-end|profit=' + profitOne + '+' + profitTwo + '|orders=' + wonOne + '+' + wonTwo);

  // Hash-chain every event: event n carries hash(prevHash, eventText); tampering breaks it.
  let previous = 'botarena-v4-genesis';
  const events = logLines.map((text, i) => {
    const hash = chainHash(previous, text);
    const event = { n: i + 1, text, prev: previous, hash };
    previous = hash;
    return event;
  });

  return {
    seed: String(seed),
    botOneId: botOne.id, botTwoId: botTwo.id,
    orders,
    playings: [first, second],
    rows: [...first.rows, ...second.rows],
    profitOne, profitTwo, wonOne, wonTwo,
    winnerId: profitOne > profitTwo ? botOne.id : profitTwo > profitOne ? botTwo.id : null,
    events,
    logHash: previous,
  };
}

export function verifyHashChainedLog(events) {
  let previous = 'botarena-v4-genesis';
  for (let i = 0; i < events.length; i++) {
    const event = events[i];
    if (event.n !== i + 1 || event.prev !== previous) return { ok: false, atEvent: i + 1, reason: 'chain link broken' };
    if (chainHash(previous, event.text) !== event.hash) return { ok: false, atEvent: i + 1, reason: 'hash mismatch (tampered event)' };
    previous = event.hash;
  }
  return { ok: true, events: events.length, logHash: previous };
}

// ---- JSON export / import of a duel log ---------------------------------------------------
export function exportDuelLogJson(duel) {
  return JSON.stringify({
    app: 'botarena-v4', kind: 'duel-log', version: 4,
    seed: duel.seed, bots: [duel.botOneId, duel.botTwoId],
    profit: [duel.profitOne, duel.profitTwo], logHash: duel.logHash,
    events: duel.events,
  }, null, 1);
}

export function validateImportedDuelLog(jsonText, knownBotIds) {
  let data;
  try { data = JSON.parse(jsonText); } catch { return { ok: false, reason: 'not valid JSON' }; }
  if (!data || data.app !== 'botarena-v4' || data.kind !== 'duel-log') return { ok: false, reason: 'not a botarena-v4 duel-log' };
  if (typeof data.seed !== 'string' || !Array.isArray(data.bots) || data.bots.length !== 2) return { ok: false, reason: 'missing seed or bots[2]' };
  if (knownBotIds && !data.bots.every((id) => knownBotIds.includes(id))) return { ok: false, reason: 'unknown bot id: ' + data.bots.join(',') };
  if (!Array.isArray(data.events) || data.events.length < 240) return { ok: false, reason: 'event log too short: ' + (data.events?.length ?? 0) + ' < 240' };
  const chain = verifyHashChainedLog(data.events);
  if (!chain.ok) return { ok: false, reason: 'hash chain fails at event ' + chain.atEvent + ': ' + chain.reason };
  if (chain.logHash !== data.logHash) return { ok: false, reason: 'logHash does not match the chain head' };
  return { ok: true, seed: data.seed, bots: data.bots, events: data.events.length, logHash: data.logHash };
}
