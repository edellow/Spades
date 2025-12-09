// State Machine for Spades Game
// Every action is a state. No action proceeds until its state completes and signals done.

const AI = require("./ai");

class GameStateMachine {
  constructor(room, gameState) {
    this.room = room;
    this.game = gameState;
    this.state = null;
    this.stateData = {};
  }

  // ===== BIDDING PHASE =====
  // States: bidding_player_0, bidding_player_1, etc.

  startBidding() {
    console.log(`[SM] Starting bidding phase`);
    this.game.phase = "bidding";
    this.game.nextBidIndex = (this.game.dealer + 1) % this.game.players.length;
    this.enterBiddingState(this.game.nextBidIndex);
  }

  enterBiddingState(playerIdx) {
    // Check if all bids are in
    if (this.game.players.every((p) => p.bid !== null)) {
      console.log(`[SM] All bids complete, moving to play phase`);
      this.startPlaying();
      return;
    }

    const player = this.game.players[playerIdx];
    this.state = `bidding_player_${playerIdx}`;
    this.stateData = { playerIdx };
    console.log(`[SM] State: ${this.state} (${player.user.name})`);

    // Broadcast current bidder to all clients
    this.broadcastRoom("current_bidder", {
      playerId: player.id,
      index: playerIdx,
    });

    if (player.isAI) {
      // AI: compute bid after short delay
      setTimeout(() => {
        const bidObj = AI.computeBid(player.hand, player.aiLevel || "Fair");
        player.bid = bidObj.bid;
        player.bidType = bidObj.type || "normal";
        console.log(
          `[SM] AI ${player.user.name} bid ${player.bid} (${player.bidType})`
        );
        this.broadcastRoom("player_bid", {
          playerId: player.id,
          bid: player.bid,
          bidType: player.bidType,
          game: this.summarizeGame(),
        });
        this.state = null;
        this.enterBiddingState((playerIdx + 1) % this.game.players.length);
      }, 300);
    } else {
      // Human: request bid, wait for response
      const roomPlayer = this.room.players.find((rp) => rp.id === player.id);
      if (roomPlayer && roomPlayer.socket && roomPlayer.socket.connected) {
        console.log(`[SM] Requesting bid from human ${player.user.name}`);
        roomPlayer.socket.emit("request_bid", {});
      }
    }
  }

  makeBid(socketId, bid, bidType = "normal") {
    const playerIdx = this.game.players.findIndex((p) => p.id === socketId);
    if (playerIdx === -1 || this.state !== `bidding_player_${playerIdx}`) {
      console.log(`[SM] Invalid bid: not current bidder`);
      return { error: "not your turn" };
    }

    const player = this.game.players[playerIdx];
    if (bidType === "nil" || bidType === "blind_nil") {
      player.bid = 0;
      player.bidType = bidType;
    } else {
      player.bid = Math.max(0, Math.min(13, bid || 0));
      player.bidType = "normal";
    }

    console.log(
      `[SM] Human ${player.user.name} bid ${player.bid} (${player.bidType})`
    );
    this.broadcastRoom("player_bid", {
      playerId: player.id,
      bid: player.bid,
      bidType: player.bidType,
      game: this.summarizeGame(),
    });

    this.state = null;
    this.enterBiddingState((playerIdx + 1) % this.game.players.length);
    return { ok: true };
  }

  // ===== PLAYING PHASE =====
  // States: playing_player_0, playing_player_1, anim_card_0, etc., trick_resolved

  startPlaying() {
    console.log(`[SM] Starting play phase`);
    this.game.phase = "playing";
    this.broadcastRoom("bidding_complete", {
      bids: this.game.players.map((p) => ({
        id: p.id,
        bid: p.bid,
        bidType: p.bidType,
      })),
    });
    this.game.turn = (this.game.dealer + 1) % this.game.players.length;
    this.game.trick = [];
    this.enterPlayingState(this.game.turn);
  }

  enterPlayingState(playerIdx) {
    // Check if trick is complete
    if (this.game.trick.length === this.game.players.length) {
      console.log(`[SM] Trick complete (4 cards), moving to resolve`);
      this.enterTrickResolvedState();
      return;
    }

    const player = this.game.players[playerIdx];
    this.state = `playing_player_${playerIdx}`;
    this.stateData = { playerIdx };
    console.log(`[SM] State: ${this.state} (${player.user.name})`);

    // Broadcast current player to all clients
    this.broadcastRoom("current_player", {
      playerId: player.id,
      index: playerIdx,
    });

    if (player.isAI) {
      // AI: think, then play
      const thinkMs = 1000 + Math.random() * 1000;
      setTimeout(() => {
        const card = AI.chooseCard(
          player.hand,
          this.game,
          player.aiLevel || "Fair"
        );
        const idx = player.hand.findIndex((c) => c.code === card.code);
        if (idx >= 0) player.hand.splice(idx, 1);
        this.game.trick.push({ playerId: player.id, card });

        console.log(
          `[SM] AI ${player.user.name} played ${card.rank}${card.suit}`
        );
        this.broadcastRoom("card_played", { playerId: player.id, card });

        // Move to animation state
        this.enterCardAnimState(playerIdx, card);
      }, thinkMs);
    } else {
      // Human: request play
      const roomPlayer = this.room.players.find((rp) => rp.id === player.id);
      if (roomPlayer && roomPlayer.socket && roomPlayer.socket.connected) {
        console.log(`[SM] Requesting play from human ${player.user.name}`);
        roomPlayer.socket.emit("request_play", { hand: player.hand });
      } else {
        // Disconnected human, auto-play as AI
        const card = AI.chooseCard(player.hand, this.game, "Fair");
        const idx = player.hand.findIndex((c) => c.code === card.code);
        if (idx >= 0) player.hand.splice(idx, 1);
        this.game.trick.push({ playerId: player.id, card });
        this.broadcastRoom("card_played", { playerId: player.id, card });
        this.enterCardAnimState(playerIdx, card);
      }
    }
  }

  playCard(socketId, card) {
    const playerIdx = this.game.players.findIndex((p) => p.id === socketId);
    if (playerIdx === -1 || this.state !== `playing_player_${playerIdx}`) {
      console.log(`[SM] Invalid play: not current player`);
      return { error: "not your turn" };
    }

    const player = this.game.players[playerIdx];

    // Validate card in hand
    const hIdx = player.hand.findIndex((c) => c.code === card.code);
    if (hIdx === -1) return { error: "card not in hand" };

    // Check suit following rules (simplified for brevity)
    const leadSuit =
      this.game.trick.length > 0 ? this.game.trick[0].card.suit : null;
    if (leadSuit) {
      const hasSuit = player.hand.some((c) => c.suit === leadSuit);
      if (hasSuit && card.suit !== leadSuit) {
        return { error: "must follow lead suit" };
      }
    }

    player.hand.splice(hIdx, 1);
    this.game.trick.push({ playerId: player.id, card });

    console.log(
      `[SM] Human ${player.user.name} played ${card.rank}${card.suit}`
    );
    this.broadcastRoom("card_played", { playerId: player.id, card });

    // Update hand display for human
    const roomPlayer = this.room.players.find((rp) => rp.id === player.id);
    if (roomPlayer && roomPlayer.socket && player.hand.length > 0) {
      roomPlayer.socket.emit("hand_update", { hand: player.hand });
    }

    // Move to animation state
    this.enterCardAnimState(playerIdx, card);
    return { ok: true };
  }

  // Animation state: wait for client to signal animation complete
  enterCardAnimState(playerIdx, card) {
    this.state = `anim_card_${playerIdx}`;
    this.stateData = {
      playerIdx,
      card,
      waitingClients: this.getConnectedClientSockets(),
    };
    console.log(
      `[SM] State: ${this.state} - waiting for animation acks from ${this.stateData.waitingClients.length} clients`
    );

    // Fallback: if no clients or timeout
    if (this.stateData.waitingClients.length === 0) {
      setTimeout(() => this.completeCardAnim(), 100);
    } else {
      this._cardAnimTimer = setTimeout(() => {
        console.log(`[SM] Card anim timeout, proceeding`);
        this.stateData.waitingClients = [];
        this.completeCardAnim();
      }, 1500);
    }
  }

  onCardAnimDone(socketId) {
    if (!this.state || !this.state.startsWith("anim_card")) {
      return false;
    }

    const clients = this.stateData.waitingClients;
    const idx = clients.findIndex((s) => s === socketId);
    if (idx >= 0) {
      clients.splice(idx, 1);
      console.log(
        `[SM] Card anim done from ${socketId}, remaining: ${clients.length}`
      );
    }

    if (clients.length === 0) {
      clearTimeout(this._cardAnimTimer);
      this.completeCardAnim();
      return true;
    }

    return false;
  }

  completeCardAnim() {
    const playerIdx = this.stateData.playerIdx;
    console.log(`[SM] Card animation complete`);
    this.state = null;

    // Advance to next player
    const nextIdx = (playerIdx + 1) % this.game.players.length;
    this.enterPlayingState(nextIdx);
  }

  // Trick resolution state
  enterTrickResolvedState() {
    this.state = "trick_resolved";
    console.log(`[SM] State: trick_resolved`);

    // Determine winner
    const lead = this.game.trick[0].card.suit;
    let winning = this.game.trick[0];
    for (const t of this.game.trick.slice(1)) {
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

    const winnerIdx = this.game.players.findIndex(
      (p) => p.id === winning.playerId
    );
    this.game.players[winnerIdx].tricksWon++;

    console.log(
      `[SM] Trick won by ${this.game.players[winnerIdx].user.name} with ${winning.card.rank}${winning.card.suit}`
    );

    this.broadcastRoom("trick_won", {
      winnerId: winning.playerId,
      card: winning.card,
      game: this.summarizeGame(),
    });

    // Pause before clearing/continuing
    setTimeout(() => {
      this.game.trick = [];
      this.state = null;

      // Check if round is over
      if (this.game.players.every((p) => p.hand.length === 0)) {
        this.endRound();
      } else {
        // Start next trick from winner
        this.enterPlayingState(winnerIdx);
      }
    }, 1500);
  }

  endRound() {
    console.log(`[SM] Round complete, scoring`);
    // Scoring logic (same as before)
    const teamScores = [0, 0];
    const teamBags = [0, 0];

    for (let t = 0; t < 2; t++) {
      let teamTricks = 0;
      let teamBid = 0;

      for (let i = t; i < this.game.players.length; i += 2) {
        const p = this.game.players[i];
        teamTricks += p.tricksWon;
        if (p.bidType === "nil") {
          if (p.tricksWon === 0) {
            teamScores[t] += 100;
          } else {
            teamScores[t] -= 100;
          }
        } else if (p.bidType === "blind_nil") {
          if (p.tricksWon === 0) {
            teamScores[t] += 200;
          } else {
            teamScores[t] -= 200;
          }
        } else {
          teamBid += p.bid;
        }
      }

      if (teamBid > 0) {
        const nonNilTricks = teamTricks;
        if (nonNilTricks >= teamBid) {
          teamScores[t] += teamBid * 10 + (nonNilTricks - teamBid);
          teamBags[t] += nonNilTricks - teamBid;
        } else {
          teamScores[t] -= teamBid * 10;
        }
      }
    }

    for (let t = 0; t < 2; t++) {
      this.game.bags[t] += teamBags[t];
      if (this.game.bags[t] >= 10) {
        const penalties = Math.floor(this.game.bags[t] / 10);
        teamScores[t] -= penalties * 100;
        this.game.bags[t] %= 10;
      }
    }

    this.game.scores[0] += teamScores[0];
    this.game.scores[1] += teamScores[1];

    this.broadcastRoom("round_complete", {
      scores: this.game.scores,
      teamScores,
      teamBags,
      bags: this.game.bags,
    });

    this.state = null;
  }

  // ===== HELPERS =====

  broadcastRoom(event, payload) {
    for (const p of this.room.players) {
      if (p.socket && p.socket.connected) {
        p.socket.emit(event, payload);
      }
    }
  }

  getConnectedClientSockets() {
    return this.room.players
      .filter((p) => p.socket && p.socket.connected)
      .map((p) => p.socket.id);
  }

  summarizeGame() {
    return {
      id: this.game.id,
      players: this.game.players.map((p) => ({
        id: p.id,
        name: p.user && p.user.name ? p.user.name : p.id,
        handCount: p.hand.length,
        bid: p.bid,
        bidType: p.bidType,
        tricksWon: p.tricksWon,
      })),
      turn: this.game.turn,
      dealer: this.game.dealer,
      phase: this.game.phase,
    };
  }
}

module.exports = GameStateMachine;
