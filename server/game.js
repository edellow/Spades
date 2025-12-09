const { v4: uuidv4 } = require("uuid");

// Simple UUID-like generator
function generateId() {
  return (
    Math.random().toString(36).substring(2, 15) +
    Math.random().toString(36).substring(2, 15)
  );
}

// Basic Spades game manager. Keeps rooms in memory for this scaffold.
// Teams are (0,2) and (1,3).

const rooms = new Map();

function makeDeck() {
  const suits = ["S", "H", "D", "C"];
  const ranks = [
    "2",
    "3",
    "4",
    "5",
    "6",
    "7",
    "8",
    "9",
    "10",
    "J",
    "Q",
    "K",
    "A",
  ];
  const deck = [];
  for (const s of suits)
    for (const r of ranks) deck.push({ suit: s, rank: r, code: r + s });
  return deck;
}

function shuffle(array) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
}

function sortHand(hand) {
  const order = { C: 0, D: 1, H: 2, S: 3 };
  const rankVal = (r) => {
    if (r === "A") return 14;
    if (r === "K") return 13;
    if (r === "Q") return 12;
    if (r === "J") return 11;
    return parseInt(r, 10);
  };
  return hand.sort(
    (a, b) => order[a.suit] - order[b.suit] || rankVal(b.rank) - rankVal(a.rank)
  );
}

function createRoom({
  name = "Room",
  maxPlayers = 4,
  aiLevels = [],
  hostSocket = null,
  hostUser = null,
}) {
  const id = generateId();
  const room = {
    id,
    name,
    maxPlayers,
    players: [],
    aiLevels,
    host: hostUser ? hostUser : null,
    game: null,
  };
  rooms.set(id, room);
  if (hostSocket) joinRoom(id, hostSocket, hostUser);
  return roomSummary(room);
}

function listRooms() {
  return Array.from(rooms.values()).map((r) => roomSummary(r));
}
function roomSummary(room) {
  return {
    id: room.id,
    name: room.name,
    maxPlayers: room.maxPlayers,
    playerCount: room.players.length,
  };
}

function findPlayerIndex(room, socket) {
  return room.players.findIndex(
    (p) => (p.socket && p.socket.id === socket.id) || p.id === socket.id
  );
}

function joinRoom(roomId, socket, user, aiLevel) {
  const room = rooms.get(roomId);
  if (!room) return { error: "no room" };
  if (room.players.length >= room.maxPlayers) return { error: "room full" };
  const player = {
    id: socket.id,
    socket,
    user,
    isAI: !!aiLevel,
    aiLevel: aiLevel || null,
  };
  room.players.push(player);
  // notify
  broadcastRoom(room, "room_update", roomSummary(room));
  return { ok: true, room: roomSummary(room) };
}

function leaveSocket(socket) {
  for (const room of rooms.values()) {
    const idx = room.players.findIndex(
      (p) => p.socket && p.socket.id === socket.id
    );
    if (idx >= 0) {
      room.players.splice(idx, 1);
      broadcastRoom(room, "room_update", roomSummary(room));
    }
  }
}

function broadcastRoom(room, event, payload) {
  for (const p of room.players) {
    if (p.socket && p.socket.connected) p.socket.emit(event, payload);
  }
}

function startGame(roomId) {
  const room = rooms.get(roomId);
  if (!room) return { error: "no room" };
  // require at least 1 human player; auto-fill with AI to reach 4 players
  if (room.players.length < 1) return { error: "need players" };
  console.log(
    `Starting game in room ${roomId} with ${room.players.length} players`
  );

  // Auto-fill with AI to always have exactly 4 players
  while (room.players.length < 4) {
    const aiLevel = "Fair";
    const aiPlayer = {
      id: `ai_${generateId()}`,
      socket: null,
      user: { id: `ai_${generateId()}`, name: `AI-${aiLevel}` },
      isAI: true,
      aiLevel,
    };
    room.players.push(aiPlayer);
  }

  // Build deck and deal
  const deck = makeDeck();
  shuffle(deck);
  const hands = [];
  const playerCount = room.players.length;
  const per = Math.floor(deck.length / playerCount);
  for (let i = 0; i < playerCount; i++) {
    const hand = deck.slice(i * per, (i + 1) * per);
    hands.push(sortHand(hand));
  }
  // create game state
  const game = {
    id: generateId(),
    roomId: room.id,
    players: room.players.map((p, i) => ({
      id: p.id,
      user: p.user,
      hand: hands[i],
      tricksWon: 0,
      bid: null,
      bidType: null,
      isAI: p.isAI,
      aiLevel: p.aiLevel,
    })),
    turn: 0,
    trick: [],
    scores: [0, 0],
    bags: [0, 0],
    spadesBroken: false,
    phase: "bidding",
    startedAt: Date.now(),
  };
  // choose a dealer and set bidding start (left of dealer)
  game.dealer = Math.floor(Math.random() * game.players.length);
  game.nextBidIndex = (game.dealer + 1) % game.players.length;
  room.game = game;
  console.log(
    `Game created with ${game.players.length} players, Dealer= ${game.dealer} broadcasting game_started`
  );
  // Log room players and sockets for debugging human bid/prompt issues
  console.log(
    "room.players:",
    room.players.map((p) => ({ id: p.id, hasSocket: !!p.socket }))
  );
  console.log(
    "game.players:",
    game.players.map((p) => ({ id: p.id, isAI: p.isAI }))
  );
  // emit initial hands to connected human players so UI can render immediately
  for (const p of room.players) {
    const gPlayer = game.players.find((gp) => gp.id === p.id);
    if (p.socket && p.socket.connected)
      p.socket.emit("initial_hand", { hand: gPlayer.hand });
  }
  broadcastRoom(room, "game_started", summarizeGame(game));
  // Kick off bidding if AI present
  console.log(`Starting bidding process`);
  processNextInGame(room);
  return { ok: true, game: summarizeGame(game) };
}
// ================================================================================================================
//  processNextInGame
// ================================================================================================================

function processNextInGame(room) {
  const g = room.game;
  if (!g) return;

  // bidding phase: walk players in order starting at nextBidIndex
  let bidderIdx = -1;
  for (let i = 0; i < g.players.length; i++) {
    const idx = (g.nextBidIndex + i) % g.players.length;
    if (g.players[idx].bid === null) {
      bidderIdx = idx;
      break;
    }
  }
  if (bidderIdx === -1) {
    // all bids set -> start trick play
    // clear current bidder indicator
    console.log(`BIDDING COMPLETE`);
    g.phase = "playing";
    broadcastRoom(room, "current_bidder", { playerId: null, index: null });
    broadcastRoom(room, "bidding_complete", {
      bids: g.players.map((p) => ({
        id: p.id,
        bid: p.bid,
        bidType: p.bidType,
      })),
    });
    // set turn to dealer's left (first leader)
    g.turn = g.dealer !== undefined ? (g.dealer + 1) % g.players.length : 0;
    promptPlayerToPlay(room);
    return;
  }

  const bidder = g.players[bidderIdx];
  // inform clients which player is expected to bid now
  broadcastRoom(room, "current_bidder", {
    playerId: bidder.id,
    index: bidderIdx,
  });
  const roomPlayer = room.players.find((rp) => rp.id === bidder.id);
  if (bidder.isAI) {
    const bidObj = require("./ai").computeBid(
      bidder.hand,
      bidder.aiLevel || "Fair"
    );
    bidder.bid = bidObj.bid;
    bidder.bidType = bidObj.type || "normal";

    console.log(`AI Bid complete ID=${bidder.id} Bid=${bidder.bid}`);

    // include current game summary so clients can update local state
    broadcastRoom(room, "player_bid", {
      playerId: bidder.id,
      bid: bidder.bid,
      bidType: bidder.bidType,
      game: summarizeGame(g),
    });
    g.nextBidIndex = (bidderIdx + 1) % g.players.length;
    setTimeout(() => processNextInGame(room), 250);
    return;
  }

  // human: prompt for bid and set a fallback timer (120 seconds to allow player time to think)
  if (roomPlayer && roomPlayer.socket && roomPlayer.socket.connected) {
    console.log(`Sending request_bid to ${roomPlayer.id}`);
    roomPlayer.socket.emit("request_bid", {});
    if (bidder.bidTimer) clearTimeout(bidder.bidTimer);
    bidder.bidTimer = setTimeout(() => {
      if (bidder.bid === null) {
        console.log(`Bid timeout for ${bidder.id} - auto-bidding as fallback`);
        try {
          const ai = require("./ai");
          const bidObj = ai.computeBid(bidder.hand, bidder.aiLevel || "Fair");
          bidder.bid = bidObj.bid;
          bidder.bidType = bidObj.type || "normal";

          console.log(`Human Bid complete ${bidder.id} Bid=${bidder.bid}`);
        } catch (e) {
          bidder.bid = 0;
          bidder.bidType = "normal";
        }
        // include current game summary so clients can update local state
        broadcastRoom(room, "player_bid", {
          playerId: bidder.id,
          bid: bidder.bid,
          bidType: bidder.bidType,
          game: summarizeGame(g),
        });
        g.nextBidIndex = (bidderIdx + 1) % g.players.length;
        processNextInGame(room);
      }
    }, 120000);
  } else {
    // human disconnected or no socket; auto-bid via AI
    console.log(
      `processNextInGame: bidder ${bidder.id} has no socket, auto-bidding`
    );
    try {
      const ai = require("./ai");
      const bidObj = ai.computeBid(bidder.hand, bidder.aiLevel || "Fair");
      bidder.bid = bidObj.bid;
      bidder.bidType = bidObj.type || "normal";
      console.log(`HUMAN AUTO Bid complete ID=${bidder.id} Bid=${bidder.bid}`);
    } catch (e) {
      bidder.bid = 0;
      bidder.bidType = "normal";
    }
    // include current game summary so clients can update local state
    broadcastRoom(room, "player_bid", {
      playerId: bidder.id,
      bid: bidder.bid,
      bidType: bidder.bidType,
      game: summarizeGame(g),
    });
    g.nextBidIndex = (bidderIdx + 1) % g.players.length;
    setTimeout(() => processNextInGame(room), 250);
  }
}

function promptPlayerToPlay(room) {
  const g = room.game;
  if (!g) return;
  // Safety: prevent re-entrance during same trick
  if (g._prompting) {
    console.log(`promptPlayerToPlay: already prompting, skipping`);
    return;
  }
  g._prompting = true;

  const p = g.players[g.turn];
  if (!p) {
    g._prompting = false;
    return;
  }

  // inform all clients which player is expected to play now
  broadcastRoom(room, "current_player", { playerId: p.id, index: g.turn });

  if (p.isAI) {
    // AI plays immediately
    const card = require("./ai").chooseCard(p.hand, g, p.aiLevel || "Fair");
    const idx = p.hand.findIndex((c) => c.code === card.code);
    if (idx >= 0) p.hand.splice(idx, 1);
    g.trick.push({ playerId: p.id, card });
    console.log(
      `AI played: ${p.id} card=${card.rank}${card.suit}, trick now has ${g.trick.length} cards`
    );
    broadcastRoom(room, "card_played", { playerId: p.id, card });
    g.turn = (g.turn + 1) % g.players.length;

    // Check if trick is complete
    if (g.trick.length === g.players.length) {
      g._prompting = false;
      resolveTrick(room);
    } else {
      // Schedule next prompt with delay to allow network propagation
      g._prompting = false;
      setTimeout(() => promptPlayerToPlay(room), 350);
    }
  } else {
    // Human: ask them to play
    const roomPlayer = room.players.find((rp) => rp.id === p.id);
    if (roomPlayer && roomPlayer.socket && roomPlayer.socket.connected) {
      console.log(`Prompting human ${p.id} to play`);
      roomPlayer.socket.emit("request_play", { hand: p.hand });
      g._prompting = false;
    } else {
      // Human disconnected; auto-play as AI
      console.log(`Human ${p.id} disconnected, auto-playing`);
      g._prompting = false;
      const card = require("./ai").chooseCard(p.hand, g, "Fair");
      const idx = p.hand.findIndex((c) => c.code === card.code);
      if (idx >= 0) p.hand.splice(idx, 1);
      g.trick.push({ playerId: p.id, card });
      broadcastRoom(room, "card_played", { playerId: p.id, card });
      g.turn = (g.turn + 1) % g.players.length;
      if (g.trick.length === g.players.length) {
        resolveTrick(room);
      } else {
        setTimeout(() => promptPlayerToPlay(room), 350);
      }
    }
  }
}

function makeBid(roomId, socket, bid, bidType = "normal") {
  const room = rooms.get(roomId);
  if (!room || !room.game) return { error: "no game" };
  const g = room.game;
  const playerIdx = g.players.findIndex((p) => p.id === socket.id);
  if (playerIdx === -1) return { error: "not in game" };
  const player = g.players[playerIdx];
  if (player.bid !== null) return { error: "already bid" };

  // Enforce turn order if nextBidIndex is set
  if (g.nextBidIndex !== undefined && playerIdx !== g.nextBidIndex) {
    console.log(
      `makeBid: out of order bid from ${socket.id}; expected index ${g.nextBidIndex}`
    );
    return { error: "not your turn to bid" };
  }

  // Validate bid
  if (bidType === "nil" || bidType === "blind_nil") {
    player.bid = 0;
    player.bidType = bidType;
  } else {
    player.bid = Math.max(0, Math.min(13, bid || 0));
    player.bidType = "normal";
  }

  // clear any bid timer
  if (player.bidTimer) {
    clearTimeout(player.bidTimer);
    player.bidTimer = null;
  }

  // include current game summary so clients can update local state
  broadcastRoom(room, "player_bid", {
    playerId: player.id,
    bid: player.bid,
    bidType: player.bidType,
    game: summarizeGame(g),
  });

  // advance bidding index
  g.nextBidIndex = (playerIdx + 1) % g.players.length;
  // continue the bidding process
  processNextInGame(room);
  return { ok: true };
}

function playCard(roomId, socket, card) {
  const room = rooms.get(roomId);
  if (!room || !room.game) return { error: "no game" };
  const g = room.game;
  const idx = g.players.findIndex((p) => p.id === socket.id);
  if (idx === -1) return { error: "not in game" };
  if (g.turn !== idx) return { error: "not your turn" };
  const player = g.players[idx];
  // validate card in hand
  const hIdx = player.hand.findIndex((c) => c.code === card.code);
  if (hIdx === -1) return { error: "card not in hand" };

  // Check lead-suit rules
  const leadSuit = g.trick.length > 0 ? g.trick[0].card.suit : null;
  const hasSuit = player.hand.some((c) => c.suit === leadSuit);
  const hasNonSpade = player.hand.some((c) => c.suit !== "S");

  if (g.trick.length > 0) {
    // Must follow lead suit if possible
    if (hasSuit && card.suit !== leadSuit)
      return { error: "must follow lead suit" };
    // Cannot lead spade unless spadesBroken or only spades left or nil bid
    if (
      card.suit === "S" &&
      g.trick.length === 0 &&
      !g.spadesBroken &&
      hasNonSpade &&
      player.bidType !== "nil" &&
      player.bidType !== "blind_nil"
    ) {
      return { error: "cannot break spades yet" };
    }
  }

  // Break spades
  if (card.suit === "S" && g.trick.length > 0) {
    g.spadesBroken = true;
  }

  player.hand.splice(hIdx, 1);
  g.trick.push({ playerId: player.id, card });
  console.log(
    `Human played: ${player.id} card=${card.rank}${card.suit}, trick now has ${g.trick.length} cards`
  );
  broadcastRoom(room, "card_played", { playerId: player.id, card });
  // if player still has cards, update their hand display immediately
  if (player.hand.length > 0) {
    const roomPlayer = room.players.find((rp) => rp.id === player.id);
    if (roomPlayer && roomPlayer.socket && roomPlayer.socket.connected) {
      roomPlayer.socket.emit("hand_update", { hand: player.hand });
    }
  }
  g.turn = (g.turn + 1) % g.players.length;
  // Only resolve trick when all 4 players have played
  if (g.trick.length === g.players.length) {
    resolveTrick(room);
  } else {
    promptPlayerToPlay(room);
  }
  return { ok: true };
}

function resolveTrick(room) {
  const g = room.game;
  // Safety check: ensure trick has exactly 4 cards
  if (!g.trick || g.trick.length !== g.players.length) {
    console.log(
      `resolveTrick: trick incomplete (${g.trick.length}/${g.players.length}), deferring`
    );
    return;
  }
  // determine winning card: highest of lead suit unless spade present
  const lead = g.trick[0].card.suit;
  let winning = g.trick[0];
  for (const t of g.trick.slice(1)) {
    const c = t.card;
    const w = winning.card;
    const rankVal = (r) => {
      if (r === "A") return 14;
      if (r === "K") return 13;
      if (r === "Q") return 12;
      if (r === "J") return 11;
      return parseInt(r, 10);
    };
    const cIsSpade = c.suit === "S";
    const wIsSpade = w.suit === "S";
    if (cIsSpade && !wIsSpade) {
      winning = t;
    } else if (c.suit === w.suit && rankVal(c.rank) > rankVal(w.rank)) {
      winning = t;
    }
  }
  const winnerIdx = g.players.findIndex((p) => p.id === winning.playerId);
  const team = winnerIdx % 2;
  g.players[winnerIdx].tricksWon++;
  broadcastRoom(room, "trick_won", {
    winnerId: winning.playerId,
    card: winning.card,
    game: summarizeGame(g),
  });
  g.trick = [];
  g.turn = winnerIdx;
  // check for end of round: all hands empty
  const anyCards = g.players.some((p) => p.hand.length > 0);
  if (!anyCards) {
    scoreRound(room);
    return;
  }
  setTimeout(() => promptPlayerToPlay(room), 400);
}

function scoreRound(room) {
  const g = room.game;
  // Classic Spades scoring with nil/blind nil support
  const teamScores = [0, 0];
  const teamBags = [0, 0];

  for (let t = 0; t < 2; t++) {
    let teamTricks = 0;
    let teamBid = 0;
    let teamNilCount = 0;

    for (let i = t; i < g.players.length; i += 2) {
      const p = g.players[i];
      teamTricks += p.tricksWon;
      if (p.bidType === "nil") {
        teamNilCount++;
        if (p.tricksWon === 0) {
          teamScores[t] += 100; // nil made
        } else {
          teamScores[t] -= 100; // nil failed
        }
      } else if (p.bidType === "blind_nil") {
        teamNilCount++;
        if (p.tricksWon === 0) {
          teamScores[t] += 200; // blind nil made
        } else {
          teamScores[t] -= 200; // blind nil failed
        }
      } else {
        teamBid += p.bid;
      }
    }

    // Non-nil bids
    if (teamBid > 0) {
      const nonNilTricks =
        teamTricks -
        g.players.filter(
          (p, i) => i % 2 === t && p.bidType === "nil" && p.tricksWon === 0
        ).length -
        g.players.filter(
          (p, i) =>
            i % 2 === t && p.bidType === "blind_nil" && p.tricksWon === 0
        ).length;
      if (nonNilTricks >= teamBid) {
        teamScores[t] += teamBid * 10 + (nonNilTricks - teamBid);
        teamBags[t] += nonNilTricks - teamBid;
      } else {
        teamScores[t] -= teamBid * 10;
      }
    }
  }

  // Apply sandbag penalties every 10 bags
  for (let t = 0; t < 2; t++) {
    g.bags[t] += teamBags[t];
    if (g.bags[t] >= 10) {
      const penalties = Math.floor(g.bags[t] / 10);
      teamScores[t] -= penalties * 100;
      g.bags[t] %= 10;
    }
  }

  g.scores[0] += teamScores[0];
  g.scores[1] += teamScores[1];

  broadcastRoom(room, "round_complete", {
    scores: g.scores,
    teamScores,
    teamBags,
    bags: g.bags,
    players: g.players.map((p) => ({
      id: p.id,
      bid: p.bid,
      bidType: p.bidType,
      tricksWon: p.tricksWon,
    })),
  });
  room.game = null;
}

function summarizeGame(g) {
  return {
    id: g.id,
    players: g.players.map((p) => ({
      id: p.id,
      name: p.user && p.user.name ? p.user.name : p.id,
      handCount: p.hand.length,
      bid: p.bid,
      bidType: p.bidType,
      tricksWon: p.tricksWon,
    })),
    turn: g.turn,
    dealer: g.dealer,
    nextBidIndex: g.nextBidIndex,
    phase: g.phase,
  };
}

module.exports = {
  createRoom,
  listRooms,
  joinRoom,
  startGame,
  makeBid,
  playCard,
  leaveSocket,
};
