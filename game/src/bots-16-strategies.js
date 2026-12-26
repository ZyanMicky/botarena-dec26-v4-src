// The 16 built-in BotArena v4 bots. Every bot implements the same interface:
//   { id, name, tagline, style, decideBid(context) -> integer bid | null (pass) }
// decideBid sees the order (size, ceiling, cost=3*size), both capacities, both profits,
// orders left, the public upcoming sequence, the rival's past bids this playing, and a
// deterministic rng. A bid wins only if it is the lowest valid bid (cost < bid <= ceiling,
// size <= capacity); profit = bid - cost. All 16 are pure functions of the context, so a
// seed fully determines every duel, league and replay.

function headroom(order) { return order.ceiling - order.cost; }

// Bid at a fraction of the headroom above cost: 0 = just above cost, 1 = at the ceiling.
function bidAtMargin(context, marginFraction, minimumProfit = 1) {
  const { order, capacityLeft } = context;
  if (order.size > capacityLeft || headroom(order) < 1) return null;
  const bid = order.cost + Math.max(minimumProfit, Math.round(marginFraction * headroom(order)));
  return bid <= order.ceiling ? bid : null;
}

function profitPerUnitAtMargin(order, marginFraction) {
  return (marginFraction * headroom(order)) / order.size;
}

// Rival modelling: average margin fraction the rival has actually bid at, from past bids.
export function modelRivalMarginFraction(context) {
  const fractions = [];
  context.rivalPastBids.forEach((bid, i) => {
    const past = context.pastOrders[i];
    if (bid !== null && past && headroom(past) > 0 && bid > past.cost && bid <= past.ceiling) {
      fractions.push((bid - past.cost) / headroom(past));
    }
  });
  if (fractions.length === 0) return { samples: 0, mean: 0.45, last: null };
  const mean = fractions.reduce((s, f) => s + f, 0) / fractions.length;
  return { samples: fractions.length, mean, last: fractions[fractions.length - 1] };
}

function recentWinRate(context, windowSize = 6) {
  const recent = context.myPastResults.slice(-windowSize);
  if (recent.length === 0) return 0.5;
  return recent.filter((r) => r === 'W').length / recent.length;
}

function streak(context, mark) {
  let count = 0;
  for (let i = context.myPastResults.length - 1; i >= 0; i--) {
    if (context.myPastResults[i] !== mark) break;
    count++;
  }
  return count;
}

export const BUILT_IN_BOTS = [
  {
    id: 'konter', name: 'Konter', style: 'opponent-modelling',
    tagline: 'Tracks every rival bid, predicts the next one, undercuts it by 1',
    decideBid(context) {
      const model = modelRivalMarginFraction(context);
      const predictedRivalBid = context.order.cost + Math.round(model.mean * headroom(context.order));
      const undercut = predictedRivalBid - 1;
      if (context.order.size > context.capacityLeft || headroom(context.order) < 1) return null;
      if (undercut > context.order.cost && undercut <= context.order.ceiling) return undercut;
      return bidAtMargin(context, 0.30); // prediction too low to beat profitably: value bid
    },
  },
  {
    id: 'momentum', name: 'Momentum', style: 'streak-rider',
    tagline: 'Presses harder on a win streak, eases off after losses',
    decideBid(context) {
      const wins = streak(context, 'W');
      const losses = streak(context, 'L');
      return bidAtMargin(context, 0.42 - 0.05 * wins + 0.04 * losses);
    },
  },
  {
    id: 'endspiel', name: 'Endspiel', style: 'efficiency + endgame',
    tagline: 'Only efficient orders early; dumps spare capacity in the last 6 orders',
    decideBid(context) {
      if (context.ordersLeft <= 6) return bidAtMargin(context, 0.16);
      if (profitPerUnitAtMargin(context.order, 0.5) < 1.1) return null;
      return bidAtMargin(context, 0.48);
    },
  },
  {
    id: 'keeper', name: 'Keeper', style: 'capacity-aware',
    tagline: 'Reserves capacity for the fat orders still to come in the sequence',
    decideBid(context) {
      const futureFat = context.upcomingOrders.filter((o) => headroom(o) >= 10).reduce((s, o) => s + o.size, 0);
      const reserve = Math.min(futureFat, 12);
      if (context.capacityLeft - context.order.size < reserve && headroom(context.order) < 10) return null;
      return bidAtMargin(context, 0.38);
    },
  },
  {
    id: 'dice', name: 'Dice', style: 'seeded-random',
    tagline: 'Seeded-random margin 5-80%: same seed, same dice, every replay',
    decideBid(context) {
      if (context.rng() < 0.12) return null;
      return bidAtMargin(context, 0.05 + context.rng() * 0.75);
    },
  },
  {
    id: 'marginmax', name: 'MarginMax', style: 'fat-margin only',
    tagline: 'Passes thin orders, bids 72% of headroom on the fat ones',
    decideBid(context) {
      if (headroom(context.order) < 8) return null;
      return bidAtMargin(context, 0.72);
    },
  },
  {
    id: 'volume', name: 'Volume', style: 'win-many, thin',
    tagline: 'Bids just above cost to win order after order until capacity runs dry',
    decideBid(context) { return bidAtMargin(context, 0.14); },
  },
  {
    id: 'adaptive', name: 'Adaptive', style: 'win-rate learner',
    tagline: 'Raises margin while winning, cuts it while losing (last-6 window)',
    decideBid(context) {
      return bidAtMargin(context, 0.18 + 0.55 * recentWinRate(context));
    },
  },
  {
    id: 'sniper', name: 'Sniper', style: 'patient, high ratio',
    tagline: 'Waits for ceiling/size >= 5.5, then strikes at 55% margin',
    decideBid(context) {
      if (context.order.ceiling / context.order.size < 5.5 && context.ordersLeft > 4) return null;
      return bidAtMargin(context, 0.55);
    },
  },
  {
    id: 'guardian', name: 'Guardian', style: 'protect the lead',
    tagline: 'Ahead: cheap denial bids. Behind: patient value bids',
    decideBid(context) {
      const lead = context.myProfit - context.rivalProfit;
      return bidAtMargin(context, lead > 12 ? 0.20 : lead < -12 ? 0.50 : 0.36);
    },
  },
  {
    id: 'undercutter', name: 'Undercutter', style: 'fixed lowball',
    tagline: 'Always cost+2 when legal: brutal, capacity-hungry, predictable',
    decideBid(context) { return bidAtMargin(context, 0, 2); },
  },
  {
    id: 'ceilingrider', name: 'CeilingRider', style: 'near-ceiling',
    tagline: 'Bids 88% of headroom: huge profit when the rival passes',
    decideBid(context) { return bidAtMargin(context, 0.88); },
  },
  {
    id: 'threshold', name: 'Threshold', style: 'profit/unit gate',
    tagline: 'Bids only when profit per capacity unit clears 1.6 credits',
    decideBid(context) {
      if (profitPerUnitAtMargin(context.order, 0.45) < 1.6 && context.ordersLeft > 5) return null;
      return bidAtMargin(context, 0.45);
    },
  },
  {
    id: 'comeback', name: 'Comeback', style: 'chases deficits',
    tagline: 'The further behind, the lower the bid: buys wins to close the gap',
    decideBid(context) {
      const deficit = Math.max(0, context.rivalProfit - context.myProfit);
      return bidAtMargin(context, Math.max(0.10, 0.45 - deficit * 0.012));
    },
  },
  {
    id: 'metronome', name: 'Metronome', style: 'fixed 40% margin',
    tagline: 'The control bot: exactly 40% of headroom, every order, no memory',
    decideBid(context) { return bidAtMargin(context, 0.40); },
  },
  {
    id: 'expectedvalue', name: 'ExpectedValue', style: 'grid optimiser',
    tagline: 'Scans every legal bid, picks max expected profit vs the rival model',
    decideBid(context) {
      const { order, capacityLeft } = context;
      if (order.size > capacityLeft || headroom(order) < 1) return null;
      const model = modelRivalMarginFraction(context);
      const predicted = order.cost + model.mean * headroom(order);
      let bestBid = null;
      let bestValue = 0.35; // must beat passing (capacity kept for later orders)
      for (let bid = order.cost + 1; bid <= order.ceiling; bid++) {
        // P(win): rival passes ~15%, else bids near the prediction with spread.
        const winChance = 0.15 + 0.85 / (1 + Math.exp((bid - predicted) / 1.6));
        const value = winChance * (bid - order.cost) - 0.22 * order.size;
        if (value > bestValue) { bestValue = value; bestBid = bid; }
      }
      return bestBid;
    },
  },
];

export function botById(id) {
  return BUILT_IN_BOTS.find((bot) => bot.id === id) ?? null;
}

// ---- custom-bot builder -------------------------------------------------------------------
// Sliders (all 0-100): aggression (bid lower), margin (target headroom fraction),
// reserve (capacity kept for later), endgame (late capacity dump), modelWeight
// (how strongly the rival model pulls the bid to a 1-credit undercut).
export const CUSTOM_PRESETS = [
  { name: 'Balanced v1', params: { aggression: 45, margin: 42, reserve: 30, endgame: 50, modelWeight: 35 } },
  { name: 'Konter-lite', params: { aggression: 60, margin: 38, reserve: 25, endgame: 55, modelWeight: 90 } },
  { name: 'Fat Hunter', params: { aggression: 20, margin: 70, reserve: 55, endgame: 30, modelWeight: 15 } },
  { name: 'Volume Rush', params: { aggression: 85, margin: 16, reserve: 5, endgame: 80, modelWeight: 25 } },
];

export function makeCustomBot(name, params) {
  const p = {
    aggression: clamp100(params.aggression), margin: clamp100(params.margin),
    reserve: clamp100(params.reserve), endgame: clamp100(params.endgame),
    modelWeight: clamp100(params.modelWeight),
  };
  return {
    id: 'custom-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    name, style: 'custom builder', params: p,
    tagline: 'Custom: aggr ' + p.aggression + ' margin ' + p.margin + ' reserve ' + p.reserve +
      ' endgame ' + p.endgame + ' model ' + p.modelWeight,
    decideBid(context) {
      const { order, capacityLeft, ordersLeft } = context;
      if (order.size > capacityLeft || headroom(order) < 1) return null;
      const reserveUnits = Math.round((p.reserve / 100) * 12);
      const late = ordersLeft <= 6;
      if (!late && capacityLeft - order.size < reserveUnits && headroom(order) < 9) return null;
      let fraction = p.margin / 100 - (p.aggression - 50) / 250;
      if (late) fraction -= (p.endgame / 100) * 0.28;
      let bid = bidAtMargin(context, Math.max(0.03, fraction));
      if (bid === null) return null;
      if (p.modelWeight > 0) {
        const model = modelRivalMarginFraction(context);
        if (model.samples >= 2) {
          const undercut = order.cost + Math.round(model.mean * headroom(order)) - 1;
          if (undercut > order.cost && undercut <= order.ceiling) {
            bid = Math.round(bid + (undercut - bid) * (p.modelWeight / 100));
            bid = Math.max(order.cost + 1, Math.min(order.ceiling, bid));
          }
        }
      }
      return bid;
    },
  };
}

function clamp100(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : 50;
}
