// Simple AI heuristics for bid and play. Difficulty levels: Bad, Fair, Good, Excellent.

function computeBid(hand, level = "Fair") {
  // crude heuristic: count high cards and spades
  const rankVal = (r) => {
    if (r === "A") return 14;
    if (r === "K") return 13;
    if (r === "Q") return 12;
    if (r === "J") return 11;
    return parseInt(r, 10);
  };
  let score = 0;
  let spadeCount = 0;
  let highSpades = 0;

  for (const c of hand) {
    const v = rankVal(c.rank);
    if (c.suit === "S") {
      spadeCount++;
      if (v >= 11) highSpades++;
      // spades are valuable but weight is reduced slightly to avoid overbidding
      score += v >= 11 ? 1.0 : 0.5;
    } else {
      // non-spades contribute less to guaranteed tricks
      score += v >= 11 ? 0.6 : 0.1;
    }
  }

  // Consider nil bid if hand is weak and has many low cards
  const lowCards = hand.filter((c) => {
    const v = rankVal(c.rank);
    return v <= 8;
  }).length;

  const canGoNil = lowCards >= 10 && highSpades === 0;

  // level modifier
  const mods = { Bad: -1, Fair: 0, Good: 1, Excellent: 2 };
  const mod = mods[level] || 0;

  // Base rounded bid estimate
  let bid = Math.max(0, Math.min(13, Math.round(score + mod)));

  // Compress extreme bids to avoid many AIs pushing total over 13.
  // Reduce aggressive high bids: bring values >7 closer to the mid-range.
  if (bid > 7) {
    bid = 6 + Math.round((bid - 6) / 2);
  }

  // Return bid object with type
  if (
    canGoNil &&
    Math.random() <
      (level === "Bad"
        ? 0.3
        : level === "Fair"
        ? 0.2
        : level === "Good"
        ? 0.15
        : 0.1)
  ) {
    return { bid: 0, type: Math.random() < 0.3 ? "blind_nil" : "nil" };
  }

  return { bid, type: "normal" };
}

function chooseCard(hand, game, level = "Fair") {
  // Very simple play logic: try to follow suit; otherwise play lowest. On lead, play highest non-spade unless desperate.
  if (!hand || hand.length === 0) return null;

  const rankVal = (r) => {
    if (r === "A") return 14;
    if (r === "K") return 13;
    if (r === "Q") return 12;
    if (r === "J") return 11;
    return parseInt(r, 10);
  };
  const compare = (a, b) => rankVal(b.rank) - rankVal(a.rank);
  const compareAsc = (a, b) => rankVal(a.rank) - rankVal(b.rank);

  // Check current player's bid type
  const currentPlayer = game.players[game.turn];
  const isNilBid =
    currentPlayer &&
    (currentPlayer.bidType === "nil" || currentPlayer.bidType === "blind_nil");

  if (game.trick.length === 0) {
    // Lead card: for nil bids, play lowest; otherwise play highest non-spade if possible
    if (isNilBid) {
      return hand.sort(compareAsc)[0];
    }
    const nonSpades = hand.filter((c) => c.suit !== "S");
    const sel = nonSpades.length
      ? nonSpades.sort(compare)[0]
      : hand.sort(compare)[0];
    return sel;
  } else {
    // Follow suit if possible
    const leadSuit = game.trick[0].card.suit;
    const same = hand.filter((c) => c.suit === leadSuit);

    if (same.length > 0) {
      // If nil bid, play lowest to avoid taking
      if (isNilBid) {
        return same.sort(compareAsc)[0];
      }
      // Otherwise play lowest to avoid taking unless we can beat it
      return same.sort(compareAsc)[0];
    }

    // No lead suit -> for nil play lowest, else lowest non-spade if possible
    if (isNilBid) {
      return hand.sort(compareAsc)[0];
    }
    const nonSpades = hand.filter((c) => c.suit !== "S");
    return nonSpades.length
      ? nonSpades.sort(compareAsc)[0]
      : hand.sort(compareAsc)[0];
  }
}

module.exports = { computeBid, chooseCard };
