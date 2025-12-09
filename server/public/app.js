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

// Show a temporary status message on the status line (auto-fade after 4 seconds)
function showStatus(message, duration = 4000) {
  const indicator = $("currentBidder");
  if (!indicator) return;
  const original = indicator.innerText;
  indicator.innerText = message;
  indicator.style.color = "#f87171"; // error red
  setTimeout(() => {
    indicator.innerText = original;
    indicator.style.color = "";
  }, duration);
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

  // Add click handlers for all bid number buttons
  const bidButtons = document.querySelectorAll(".bid-btn");
  bidButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const bid = parseInt(btn.getAttribute("data-bid"), 10);
      doSubmit(bid, "normal");
    });
  });

  if (bidModal.nil)
    bidModal.nil.addEventListener("click", () => doSubmit(0, "nil"));
  if (bidModal.blind)
    bidModal.blind.addEventListener("click", () => doSubmit(0, "blind_nil"));
  if (bidModal.cancel)
    bidModal.cancel.addEventListener("click", () => bidModal.show(false));

  bidModal.show = (show) => {
    if (!bidModal.el) return;
    bidModal.el.style.display = show ? "flex" : "none";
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

// Update bottom notice when the server indicates current player during play
socket.on("current_player", (payload) => {
  // reuse the same updater used for bidding; payload shape matches {playerId, index}
  updateCurrentBidder(payload);
});

socket.on("hand_update", (payload) => {
  // update hand without re-prompting (card was just played)
  renderHand(payload.hand);
});

socket.on("card_played", ({ playerId, card }) => {
  playSound();
  
  const slotIndex = playedCardsInTrick.length;
  playedCardsInTrick.push({ playerId, card });
  
  // Create a fake "back of card" animation from player position
  let sourceRect = null;
  if (playerId === socket.id) {
    const handEl = document.getElementById("hand");
    if (handEl) {
      const cardEls = handEl.querySelectorAll(".card");
      for (const el of cardEls) {
        if (
          el.getAttribute("data-rank") === String(card.rank) &&
          el.getAttribute("data-suit") === String(card.suit)
        ) {
          sourceRect = el.getBoundingClientRect();
          el.remove();
          break;
        }
      }
    }
  }
  if (!sourceRect) {
    const playerEl = document.getElementById(`player-${playerId}`);
    if (playerEl) sourceRect = playerEl.getBoundingClientRect();
  }
  
  // Create fake card back element
  if (sourceRect) {
    const fakeCard = document.createElement("div");
    fakeCard.style.position = "fixed";
    fakeCard.style.left = `${sourceRect.left}px`;
    fakeCard.style.top = `${sourceRect.top}px`;
    fakeCard.style.width = `${sourceRect.width}px`;
    fakeCard.style.height = `${sourceRect.height}px`;
    fakeCard.style.background = "#1a4d8f";
    fakeCard.style.border = "2px solid #0d2647";
    fakeCard.style.borderRadius = "6px";
    fakeCard.style.zIndex = "9999";
    fakeCard.style.transition = "opacity 300ms ease";
    document.body.appendChild(fakeCard);
    
    // Fade out fake card
    setTimeout(() => {
      fakeCard.style.opacity = "0";
      setTimeout(() => fakeCard.remove(), 300);
    }, 10);
  }
  
  // Add real card to container immediately, faded in
  const container = $("playedCards");
  if (container) {
    const cardEl = document.createElement("div");
    cardEl.className = "played-card";
    cardEl.setAttribute("data-slot", slotIndex);
    cardEl.style.opacity = "0";
    
    const suitMap = { S: "♠", H: "♥", D: "♦", C: "♣" };
    
    const rankEl = document.createElement("div");
    rankEl.className = "rank";
    rankEl.innerText = card.rank;
    
    const suitEl = document.createElement("div");
    suitEl.className = `suit ${card.suit}`;
    suitEl.innerText = suitMap[card.suit] || card.suit;
    
    const labelEl = document.createElement("div");
    labelEl.className = "player-label";
    const p = lastGame && lastGame.players ? lastGame.players.find((pl) => pl.id === playerId) : null;
    labelEl.innerText = p ? (p.name || playerId).slice(0, 12) : playerId;
    
    cardEl.appendChild(rankEl);
    cardEl.appendChild(suitEl);
    cardEl.appendChild(labelEl);
    cardEl.setAttribute("data-player-id", playerId);
    cardEl.setAttribute("data-rank", card.rank);
    cardEl.setAttribute("data-suit", card.suit);
    container.appendChild(cardEl);
    
    // Fade in real card
    setTimeout(() => {
      cardEl.style.transition = "opacity 300ms ease";
      cardEl.style.opacity = "1";
    }, 50);
    
    // Spade flash
    if (card.suit === "S") {
      setTimeout(() => {
        cardEl.classList.add("spade-flash");
        setTimeout(() => cardEl.classList.remove("spade-flash"), 500);
      }, 350);
    }
  }
  
  // Notify server animation complete
  setTimeout(() => {
    if (currentRoom && currentRoom.id) {
      socket.emit("card_anim_done", { roomId: currentRoom.id });
    }
  }, 350);
});

socket.on("trick_won", (payload) => {
  console.log("ON trick won", payload);
  // Cards are already visible in center - snapshot them for animation
  // (don't re-render to avoid flash)

  // snapshot the current trick so any plays that arrive during the pause
  // (start of next trick) won't be animated with the previous trick
  const snapshot = playedCardsInTrick.slice();
  const winnerId =
    (payload && (payload.winnerId || payload.winner || payload.playerId)) ||
    null;
  const updatedGame = payload && payload.game;

  // wait a short time so players can see the final played cards, then animate them
  const PAUSE_MS = 2500;
  setTimeout(() => {
    animateTrickToWinner(snapshot, winnerId).then(() => {
      // Clear the played cards array completely for next trick
      playedCardsInTrick = [];
      // Clear the container directly (cards were already removed by animation)
      const container = $("playedCards");
      if (container) container.innerHTML = "";
      if (updatedGame) {
        lastGame = updatedGame;
        renderGame(lastGame);
      }
    });
  }, PAUSE_MS);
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
  // Clear any played cards that may have lingered (race condition safety)
  playedCardsInTrick = [];
  const container = $("playedCards");
  if (container) container.innerHTML = "";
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

  // Map positions: if local is at index i, arrange clockwise as:
  // bottom = i (local player, index 0)
  // left = (i + 1) % 4 (next player clockwise, index 1)
  // top = (i + 2) % 4 (partner across, index 2)
  // right = (i + 3) % 4 (previous player, index 3)
  const positions = ["top", "right", "bottom", "left"];
  let positionMap = {};

  if (localIdx >= 0) {
    positionMap[localIdx] = "bottom";
    positionMap[(localIdx + 1) % 4] = "left";
    positionMap[(localIdx + 2) % 4] = "top";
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
  // payload: { playerId, index, phase? }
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
      // Determine if we're in bidding or playing phase
      const isPlayPhase = lastGame && lastGame.phase === "playing";

      if (isPlayPhase) {
        // Playing phase messages
        if (payload.playerId === socket.id)
          indicator.innerText = "Your turn to play";
        else indicator.innerText = `${name} is playing`;
      } else {
        // Bidding phase messages
        if (payload.playerId === socket.id)
          indicator.innerText = "Your turn to bid";
        else indicator.innerText = `Waiting for ${name} to bid`;
      }
    }
  }
  // if it's the local player's turn, highlight their hand
  const h = $("hand");
  if (h) {
    if (payload.playerId === socket.id) h.classList.add("your-turn");
    else h.classList.remove("your-turn");
  }

  // Toggle centralized bid UI when it's local player's turn (only during bidding)
  const isPlayPhase = lastGame && lastGame.phase === "playing";
  if (!isPlayPhase) {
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
}

function renderHand(hand) {
  const container = $("hand");
  container.innerHTML = "";
  hand.forEach((c) => {
    const el = document.createElement("div");
    el.className = "card";
    // create rank and suit elements to match the played-card styling
    const rankEl = document.createElement("div");
    rankEl.className = "rank";
    rankEl.innerText = c.rank;
    const suitEl = document.createElement("div");
    suitEl.className = `suit ${c.suit}`;
    const suitMap = { S: "♠", H: "♥", D: "♦", C: "♣" };
    suitEl.innerText = suitMap[c.suit] || c.suit;
    el.appendChild(rankEl);
    el.appendChild(suitEl);
    // add data attributes for easier matching/debugging
    el.setAttribute("data-rank", c.rank);
    el.setAttribute("data-suit", c.suit);
    el.onclick = () => {
      socket.emit("play_card", { roomId: currentRoom.id, card: c }, (res) => {
        if (res.error) showStatus("Error: " + res.error);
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
    return;
  }
  // show each played card face-up
  for (const pc of playedCardsInTrick) {
    const card = pc.card;
    const cardEl = document.createElement("div");
    cardEl.className = "played-card enter";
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
    // add data attributes so we can reliably match DOM nodes to played entries
    cardEl.setAttribute("data-player-id", pc.playerId);
    cardEl.setAttribute("data-rank", card.rank);
    cardEl.setAttribute("data-suit", card.suit);
    container.appendChild(cardEl);
    // remove the entry class after the animation finishes so subsequent transforms are clean
    setTimeout(() => {
      cardEl.classList.remove("enter");
      // Notify server that this client finished the card-enter animation
      try {
        if (currentRoom && currentRoom.id)
          socket.emit("played_anim_done", { roomId: currentRoom.id });
      } catch (e) {
        console.log("played_anim_done emit failed", e);
      }
    }, 300);
  }
}

// Animate the currently displayed trick cards to the winner player's UI element.
// Returns a Promise that resolves once the animation completes.
function animateTrickToWinner(snapshot, winnerId) {
  return new Promise((resolve) => {
    const container = $("playedCards");
    if (!container) return resolve();
    
    console.log(`Animating trick: snapshot has ${snapshot.length} cards, DOM has ${container.children.length} cards`);

    // Find DOM elements matching the snapshot entries (in order)
    const cardEls = [];
    const used = new Set();
    snapshot.forEach((pc) => {
      const selector = `[data-player-id="${pc.playerId}"][data-rank="${pc.card.rank}"][data-suit="${pc.card.suit}"]`;
      const found = container.querySelectorAll(selector);
      console.log(`Looking for ${pc.card.rank}${pc.card.suit} from ${pc.playerId}: found ${found.length}`);
      for (const el of found) {
        if (!used.has(el)) {
          used.add(el);
          cardEls.push(el);
          break;
        }
      }
    });
    
    console.log(`Found ${cardEls.length} cards to animate`);

    if (cardEls.length === 0) return resolve();

    // Find winner element on the page
    let targetEl = null;
    if (winnerId) targetEl = document.getElementById(`player-${winnerId}`);
    if (!targetEl) targetEl = document.querySelector(".player-info.active");
    let targetRect = targetEl ? targetEl.getBoundingClientRect() : null;

    const docScrollX = window.scrollX || window.pageXOffset || 0;
    const docScrollY = window.scrollY || window.pageYOffset || 0;

    cardEls.forEach((el, i) => {
      el.style.willChange = "transform, opacity";
      el.classList.add("fly-to-winner");
      const rect = el.getBoundingClientRect();
      if (targetRect) {
        const cardCenterX = rect.left + rect.width / 2 + docScrollX;
        const cardCenterY = rect.top + rect.height / 2 + docScrollY;
        const targetCenterX =
          targetRect.left + targetRect.width / 2 + docScrollX;
        const targetCenterY =
          targetRect.top + targetRect.height / 2 + docScrollY;
        const deltaX = targetCenterX - cardCenterX;
        const deltaY = targetCenterY - cardCenterY;
        const stagger = i * 60;
        setTimeout(() => {
          el.style.transform = `translate(${deltaX}px, ${deltaY}px) scale(0.6)`;
          el.style.opacity = "0.95";
        }, 20 + stagger);
      } else {
        setTimeout(() => el.classList.add("fade-away"), 10 + i * 40);
      }
    });

    const TOTAL_MS = 900 + cardEls.length * 60;
    setTimeout(() => {
      cardEls.forEach((el) => {
        el.style.willChange = "";
        el.classList.remove("fly-to-winner");
        // remove the animated element from DOM
        if (el && el.parentNode) el.parentNode.removeChild(el);
      });
      // Notify server that the trick-to-winner animation finished on this client
      try {
        if (currentRoom && currentRoom.id)
          socket.emit("played_anim_done", { roomId: currentRoom.id });
      } catch (e) {
        console.log("played_anim_done emit failed", e);
      }
      resolve();
    }, TOTAL_MS);
  });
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
