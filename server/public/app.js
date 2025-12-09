const socket = io();
let currentUser = null;
let currentRoom = null;
let lastGame = null;
let playedCardsInTrick = []; // Track cards played in current trick

// Bid UI helpers (initialized once)
let bidUI = {
  init: false,
  show: (show) => {},
  enable: (enable) => {},
};

function $(id) {
  return document.getElementById(id);
}

async function api(path, body) {
  const res = await fetch(path, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json();
}

// auth
$("btnRegister").onclick = async () => {
  const email = $("email").value;
  const password = $("password").value;
  const r = await api("/api/register", { email, password });
  if (r.token) {
    localStorage.setItem("token", r.token);
    currentUser = r.user;
    onAuth();
  }
};
$("btnLogin").onclick = async () => {
  const email = $("email").value;
  const password = $("password").value;
  const r = await api("/api/login", { email, password });
  if (r.token) {
    localStorage.setItem("token", r.token);
    currentUser = r.user;
    onAuth();
  }
};
$("btnGuest").onclick = () => {
  const name = "Guest";
  currentUser = { id: `guest_${Math.random().toString(36).slice(2, 6)}`, name };
  onAuth();
};

function onAuth() {
  $("auth").style.display = "none";
  $("lobby").style.display = "block";
  const token = localStorage.getItem("token");
  socket.emit("auth", { token, name: currentUser && currentUser.name });
}

// Initialize bid UI handlers once so handlers aren't rebound repeatedly
function initBidUI() {
  if (bidUI.init) return;
  const bc = $("bidControls");
  const input = $("bidInput");
  const submit = $("btnBidSubmit");
  const nil = $("btnBidNil");
  const blind = $("btnBidBlind");

  const doSubmit = (bid, bidType) => {
    if (!currentRoom) return alert("Not in a room");
    socket.emit("make_bid", { roomId: currentRoom.id, bid, bidType }, (res) => {
      if (res && res.error) alert("Bid error: " + res.error);
    });
    // keep UI visible but disable until next turn
    bidUI.enable(false);
  };

  if (submit)
    submit.addEventListener("click", () => {
      const v = parseInt(input.value, 10) || 0;
      doSubmit(v, "normal");
    });
  // allow Enter key to submit bid from the input for convenience
  if (input) {
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        const v = parseInt(input.value, 10) || 0;
        doSubmit(v, "normal");
      }
    });
  }
  if (nil) nil.addEventListener("click", () => doSubmit(0, "nil"));
  if (blind) blind.addEventListener("click", () => doSubmit(0, "blind_nil"));

  bidUI.show = (show) => {
    if (!bc) return;
    bc.style.display = show ? "block" : "none";
  };
  bidUI.enable = (enable) => {
    if (input) input.disabled = !enable;
    if (submit) submit.disabled = !enable;
    if (nil) nil.disabled = !enable;
    if (blind) blind.disabled = !enable;
    if (enable && input) input.focus();
  };

  // Initially hidden and disabled
  bidUI.show(false);
  bidUI.enable(false);
  bidUI.init = true;
}

// ensure bid UI is ready early
initBidUI();
// Bid modal helpers
let bidModal = {
  init: false,
  el: null,
  input: null,
  submit: null,
  nil: null,
  blind: null,
  cancel: null,
  show: (show) => {},
};

function initBidModal() {
  if (bidModal.init) return;
  bidModal.el = $("bidModal");
  bidModal.input = $("modalBidInput");
  bidModal.submit = $("modalBidSubmit");
  bidModal.nil = $("modalBidNil");
  bidModal.blind = $("modalBidBlind");
  bidModal.cancel = $("modalBidCancel");

  const doSubmit = (bid, bidType) => {
    if (!currentRoom) return alert("Not in a room");
    socket.emit("make_bid", { roomId: currentRoom.id, bid, bidType }, (res) => {
      if (res && res.error) alert("Bid error: " + res.error);
    });
    bidModal.show(false);
  };

  if (bidModal.submit)
    bidModal.submit.addEventListener("click", () => {
      const v = parseInt(bidModal.input.value, 10) || 0;
      doSubmit(v, "normal");
    });
  if (bidModal.nil)
    bidModal.nil.addEventListener("click", () => doSubmit(0, "nil"));
  if (bidModal.blind)
    bidModal.blind.addEventListener("click", () => doSubmit(0, "blind_nil"));
  if (bidModal.cancel)
    bidModal.cancel.addEventListener("click", () => bidModal.show(false));

  // Enter key in modal input
  if (bidModal.input) {
    bidModal.input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        const v = parseInt(bidModal.input.value, 10) || 0;
        doSubmit(v, "normal");
      } else if (e.key === "Escape") {
        bidModal.show(false);
      }
    });
  }

  bidModal.show = (show) => {
    if (!bidModal.el) return;
    bidModal.el.style.display = show ? "flex" : "none";
    if (show && bidModal.input) {
      bidModal.input.value = "";
      bidModal.input.focus();
    }
  };
  bidModal.init = true;
}

socket.on("auth_ok", (payload) => {
  currentUser = payload.user;
  refreshRooms();
});

async function refreshRooms() {
  const r = await api("/api/rooms");
  const rooms = $("rooms");
  rooms.innerHTML = "";
  r.forEach((room) => {
    const d = document.createElement("div");
    d.innerText = `${room.name} (${room.playerCount}/${room.maxPlayers})`;
    const btn = document.createElement("button");
    btn.innerText = "Join";
    btn.onclick = () => joinRoom(room.id);
    d.appendChild(btn);
    rooms.appendChild(d);
  });
}

$("btnCreate").onclick = async () => {
  const name = prompt("Room name") || "Room";
  const r = await api("/api/create-room", { name });
  joinRoom(r.id);
};

function joinRoom(id) {
  socket.emit("join_room", { roomId: id }, (res) => {
    if (res.error) alert(res.error);
    else enterRoom(res.room);
  });
}

function enterRoom(room) {
  currentRoom = room;
  $("lobby").style.display = "none";
  $("room").style.display = "block";
  $("roomName").innerText = room.name;
  socket.on("room_update", (r) => {
    $("players").innerText = `Players: ${r.playerCount}`;
  });
}

$("btnStart").onclick = () => {
  console.log("Start game clicked, roomId:", currentRoom.id);
  socket.emit("start_game", { roomId: currentRoom.id }, (res) => {
    console.log("Start game response:", res);
    if (res.error) alert(res.error);
    else startGameUI(res.game);
  });
};

function startGameUI(game) {
  $("room").style.display = "none";
  $("game").style.display = "block";
  lastGame = game;
  renderGame(game);
}

socket.on("game_started", (g) => {
  // server includes dealer/nextBidIndex; save and render
  lastGame = g;
  startGameUI(g);
  // show initial current bidder if present
  if (g.nextBidIndex !== undefined) {
    const p = g.players[g.nextBidIndex];
    if (p) updateCurrentBidder({ playerId: p.id, index: g.nextBidIndex });
  }
});
socket.on("initial_hand", (payload) => {
  renderHand(payload.hand);
});
socket.on("request_bid", () => {
  // Server explicitly requested a bid: show a modal dialog for clarity
  initBidModal();
  bidModal.show(true);
  // also highlight hand visually
  const h = $("hand");
  if (h) h.classList.add("your-turn");
});

socket.on("request_play", (payload) => {
  // show hand and let user click a card
  renderHand(payload.hand);
});

socket.on("hand_update", (payload) => {
  // update hand without re-prompting (card was just played)
  renderHand(payload.hand);
});

socket.on("card_played", ({ playerId, card }) => {
  playSound();
  // add to played cards display
  playedCardsInTrick.push({ playerId, card });
  renderPlayedCards();

  // if this is the local player's card, remove it from the hand display
  if (playerId === socket.id) {
    const handEl = document.getElementById("hand");
    if (handEl) {
      const cardEls = handEl.querySelectorAll(".card");
      cardEls.forEach((el) => {
        if (
          el.innerText.includes(card.rank) &&
          el.innerText.includes(card.suit)
        ) {
          el.remove();
        }
      });
    }
  }
  if (card.suit === "S") {
    // flash animation
    const el = document.querySelector(".played-card");
    if (el) el.classList.add("spade-flash");
    setTimeout(() => el && el.classList.remove("spade-flash"), 500);
  }
});

socket.on("trick_won", (payload) => {
  console.log("ON trick won", payload);
  playedCardsInTrick = []; // Clear played cards for next trick
  renderPlayedCards();
  if (payload.game) {
    lastGame = payload.game;
    renderGame(lastGame);
  }
});

socket.on("player_bid", (payload) => {
  console.log("ON player bid", payload);
  // If server included a summarized game, adopt it and re-render.
  if (payload && payload.game) {
    lastGame = payload.game;
    renderGame(lastGame);
    return;
  }

  // Otherwise, update any known local game state for this single player's bid.
  if (lastGame && lastGame.players) {
    const p = lastGame.players.find((pl) => pl.id === payload.playerId);
    if (p) {
      p.bid = payload.bid;
      p.bidType = payload.bidType || p.bidType;
      renderGame(lastGame);
      return;
    }
  }
  // If we don't have lastGame yet, just log and wait for game_started or bidding_complete
  console.log("player_bid received but no game state to update");
});

socket.on("bidding_complete", (payload) => {
  // payload: { bids: [ {id, bid, bidType}, ... ] }
  console.log("ON bidding_complete", payload);
  if (lastGame && lastGame.players && payload && payload.bids) {
    for (const b of payload.bids) {
      const p = lastGame.players.find((pl) => pl.id === b.id);
      if (p) {
        p.bid = b.bid;
        p.bidType = b.bidType || p.bidType;
      }
    }
    renderGame(lastGame);
  }
});

socket.on("current_bidder", (payload) => {
  updateCurrentBidder(payload);
});

socket.on("round_complete", (payload) => {
  alert(
    `Round complete! Scores: Team 1: ${payload.scores[0]}, Team 2: ${payload.scores[1]}`
  );
  console.log("round data", payload);
});

function renderGame(game) {
  const table = $("table");
  table.innerHTML = "";

  // Find the local player's index (guest at bottom)
  const localIdx = game.players.findIndex((p) => p.id === socket.id);

  // Map positions: if local is at index i, arrange as:
  // top = (i + 1) % 4
  // left = (i + 2) % 4
  // bottom = i (local player)
  // right = (i + 3) % 4
  const positions = ["top", "right", "bottom", "left"];
  let positionMap = {};

  if (localIdx >= 0) {
    positionMap[localIdx] = "bottom";
    positionMap[(localIdx + 1) % 4] = "top";
    positionMap[(localIdx + 2) % 4] = "left";
    positionMap[(localIdx + 3) % 4] = "right";
  } else {
    // fallback: arrange 0=top, 1=left, 2=bottom, 3=right
    positionMap = { 0: "top", 1: "left", 2: "bottom", 3: "right" };
  }

  game.players.forEach((p, idx) => {
    const d = document.createElement("div");
    d.id = `player-${p.id}`;
    const position = positionMap[idx] || positions[idx];
    d.className =
      `player-info ${position}` + (p.id === socket.id ? " you" : "");
    d.setAttribute("data-name", p.name || p.id);

    // Player name
    const nameEl = document.createElement("div");
    nameEl.className = "player-name" + (p.id === socket.id ? " you" : "");
    nameEl.innerText = p.name || p.id;
    d.appendChild(nameEl);

    // Card count with placeholder graphics (compact fan for top/left/right)
    const cardsEl = document.createElement("div");
    cardsEl.className = "cards-container";
    for (let i = 0; i < Math.min(p.handCount, 8); i++) {
      const cardEl = document.createElement("div");
      cardEl.className = "card-placeholder";
      const count = document.createElement("div");
      count.className = "card-count";
      count.innerText = p.handCount;
      cardEl.appendChild(count);
      cardsEl.appendChild(cardEl);
    }
    d.appendChild(cardsEl);

    // Bid info
    if (p.bid !== null) {
      const bidEl = document.createElement("div");
      bidEl.innerText = `My Bid: ${p.bid}${
        p.bidType !== "normal" ? " " + p.bidType : ""
      }`;
      bidEl.style.fontSize = "19px";
      bidEl.style.color = "#cbd5e1";
      bidEl.style.marginTop = "2px";
      d.appendChild(bidEl);
    }

    // Tricks won
    const tricksEl = document.createElement("div");
    tricksEl.className = "tricks-info";
    tricksEl.innerHTML = `<div class="tricks-label">Tricks Won</div><div class="tricks-won">${
      p.tricksWon || 0
    }</div>`;
    d.appendChild(tricksEl);

    table.appendChild(d);
  });
}

function updateCurrentBidder(payload) {
  // payload: { playerId, index }
  // clear previous
  document
    .querySelectorAll(".player-info.active")
    .forEach((el) => el.classList.remove("active"));
  const el = document.getElementById(`player-${payload.playerId}`);
  if (el) el.classList.add("active");
  const indicator = $("currentBidder");
  if (indicator) {
    if (payload.playerId === null) {
      indicator.innerText = "Bidding complete";
    } else {
      const name = el ? el.getAttribute("data-name") : payload.playerId;
      if (payload.playerId === socket.id)
        indicator.innerText = "Your turn to bid";
      else indicator.innerText = `Waiting for ${name} to bid`;
    }
  }
  // if it's the local player's turn, highlight their hand
  const h = $("hand");
  if (h) {
    if (payload.playerId === socket.id) h.classList.add("your-turn");
    else h.classList.remove("your-turn");
  }

  // Toggle centralized bid UI when it's local player's turn
  initBidUI();
  if (payload.playerId === null) {
    bidUI.show(false);
    bidUI.enable(false);
  } else if (payload.playerId === socket.id) {
    bidUI.show(true);
    bidUI.enable(true);
  } else {
    // hide or disable for other players
    bidUI.show(true);
    bidUI.enable(false);
  }
}

function renderHand(hand) {
  const container = $("hand");
  container.innerHTML = "";
  hand.forEach((c) => {
    const el = document.createElement("div");
    el.className = "card";
    el.innerText = `${c.rank}\n${c.suit}`;
    el.onclick = () => {
      socket.emit("play_card", { roomId: currentRoom.id, card: c }, (res) => {
        if (res.error) alert("Invalid play: " + res.error);
      });
    };
    container.appendChild(el);
  });
}

function renderTableCard(playerId, card) {
  const table = $("table");
  const d = document.createElement("div");
  d.innerText = `${playerId}: ${card.rank}${card.suit}`;
  table.appendChild(d);
}

// Render the cards played in the current trick in the center played-cards area
function renderPlayedCards() {
  const container = $("playedCards");
  if (!container) return;
  container.innerHTML = "";
  if (!playedCardsInTrick || playedCardsInTrick.length === 0) {
    container.innerText = "(no cards played)";
    return;
  }
  // show each played card face-up
  for (const pc of playedCardsInTrick) {
    const card = pc.card;
    const cardEl = document.createElement("div");
    cardEl.className = "played-card";
    const rank = document.createElement("div");
    rank.className = "rank";
    rank.innerText = card.rank;
    const suit = document.createElement("div");
    suit.className = `suit ${card.suit}`;
    // suit symbol
    const suitMap = { S: "♠", H: "♥", D: "♦", C: "♣" };
    suit.innerText = suitMap[card.suit] || card.suit;
    cardEl.appendChild(rank);
    cardEl.appendChild(suit);
    const label = document.createElement("div");
    label.className = "player-label";
    // show short player name if available
    const p =
      lastGame && lastGame.players
        ? lastGame.players.find((pl) => pl.id === pc.playerId)
        : null;
    label.innerText = p ? (p.name || pc.playerId).slice(0, 12) : pc.playerId;
    cardEl.appendChild(label);
    container.appendChild(cardEl);
  }
}

function playSound() {
  // Lazy-create audio element so the browser doesn't prefetch a missing/empty file.
  try {
    if (!window._cardSound) {
      const a = document.createElement("audio");
      a.id = "cardSound";
      a.preload = "none";
      a.src = "assets/card_place.mp3";
      window._cardSound = a;
    }
    const s = window._cardSound;
    if (s) s.play().catch((e) => console.log("audio play failed", e));
  } catch (e) {
    console.log("playSound error", e);
  }
}
