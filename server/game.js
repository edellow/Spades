const GameStateMachine = require("./state_machine");

function generateId() {
  return (
    Math.random().toString(36).substring(2, 15) +
    Math.random().toString(36).substring(2, 15)
  );
}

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
    stateMachine: null,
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
  if (room.players.length < 1) return { error: "need players" };

  console.log(
    `[GAME] Starting game in room ${roomId} with ${room.players.length} players`
  );

  // Auto-fill with AI to 4 players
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

  // Deal cards
  const deck = makeDeck();
  shuffle(deck);
  const hands = [];
  const playerCount = room.players.length;
  const per = Math.floor(deck.length / playerCount);
  for (let i = 0; i < playerCount; i++) {
    const hand = deck.slice(i * per, (i + 1) * per);
    hands.push(sortHand(hand));
  }

  // Create game state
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
    dealer: Math.floor(Math.random() * playerCount),
    startedAt: Date.now(),
  };

  room.game = game;
  const sm = new GameStateMachine(room, game);
  room.stateMachine = sm;

  // Emit initial hands to connected players
  for (const p of room.players) {
    const gPlayer = game.players.find((gp) => gp.id === p.id);
    if (p.socket && p.socket.connected) {
      p.socket.emit("initial_hand", { hand: gPlayer.hand });
    }
  }

  broadcastRoom(room, "game_started", sm.summarizeGame());

  // Start state machine
  sm.startBidding();

  return { ok: true, game: sm.summarizeGame() };
}

function makeBid(roomId, socket, bid, bidType = "normal") {
  const room = rooms.get(roomId);
  if (!room || !room.game || !room.stateMachine) return { error: "no game" };
  return room.stateMachine.makeBid(socket.id, bid, bidType);
}

function playCard(roomId, socket, card) {
  const room = rooms.get(roomId);
  if (!room || !room.game || !room.stateMachine) return { error: "no game" };
  return room.stateMachine.playCard(socket.id, card);
}

function onCardAnimDone(socket) {
  for (const room of rooms.values()) {
    if (room.stateMachine) {
      if (room.stateMachine.onCardAnimDone(socket.id)) {
        return true;
      }
    }
  }
  return false;
}

module.exports = {
  createRoom,
  listRooms,
  joinRoom,
  startGame,
  makeBid,
  playCard,
  leaveSocket,
  onCardAnimDone,
  rooms,
};
