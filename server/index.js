const path = require("path");
const express = require("express");
const http = require("http");
const cors = require("cors");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const { Server } = require("socket.io");
const DB = require("./db");
const GameManager = require("./game");
const AI = require("./ai");

const SECRET = process.env.SPADES_SECRET || "dev_secret_change_me";

const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);
const io = new Server(server);

// Simple static serving (client is in public/)
app.use(express.static(path.join(__dirname, "public")));

// Initialize DB
const db = new DB(path.join(__dirname, "spades.db"));

// Basic auth endpoints
app.post("/api/register", async (req, res) => {
  const { email, password, name } = req.body || {};
  if (!email || !password)
    return res.status(400).send({ error: "email+password required" });
  const existing = db.getUserByEmail(email);
  if (existing) return res.status(400).send({ error: "email exists" });
  const hash = await bcrypt.hash(password, 10);
  const user = db.createUser(email, hash, name || "Player");
  const token = jwt.sign({ id: user.id }, SECRET);
  res.send({
    token,
    user: { id: user.id, email: user.email, name: user.name },
  });
});

app.post("/api/login", async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password)
    return res.status(400).send({ error: "email+password required" });
  const user = db.getUserByEmail(email);
  if (!user) return res.status(400).send({ error: "invalid credentials" });
  const ok = await bcrypt.compare(password, user.password_hash);
  if (!ok) return res.status(400).send({ error: "invalid credentials" });
  const token = jwt.sign({ id: user.id }, SECRET);
  res.send({
    token,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      rating: user.rating,
    },
  });
});

// Minimal endpoints to list rooms and create
app.get("/api/rooms", (req, res) => {
  res.send(GameManager.listRooms());
});

app.post("/api/create-room", (req, res) => {
  const { name, maxPlayers = 4, aiLevels = [] } = req.body || {};
  const room = GameManager.createRoom({ name, maxPlayers, aiLevels });
  res.send(room);
});

// WebSocket handling
io.on("connection", (socket) => {
  console.log("socket connected", socket.id);

  socket.on("auth", (payload) => {
    // payload may include token or guest name
    socket.data.user = null;
    if (payload && payload.token) {
      try {
        const data = jwt.verify(payload.token, SECRET);
        const user = db.getUserById(data.id);
        if (user) {
          socket.data.user = {
            id: user.id,
            name: user.name,
            email: user.email,
            rating: user.rating,
          };
        }
      } catch (e) {}
    }
    if (!socket.data.user) {
      // guest
      socket.data.user = {
        id: `guest_${socket.id}`,
        name:
          payload && payload.name
            ? payload.name
            : `Guest-${socket.id.slice(0, 4)}`,
      };
    }
    socket.emit("auth_ok", { user: socket.data.user });
  });

  socket.on("join_room", (payload, cb) => {
    const { roomId, aiLevel } = payload || {};
    const result = GameManager.joinRoom(
      roomId,
      socket,
      socket.data.user,
      aiLevel
    );
    cb(result);
  });

  socket.on("create_room", (payload, cb) => {
    const { name, maxPlayers, aiLevels } = payload || {};
    const room = GameManager.createRoom({
      name,
      maxPlayers,
      aiLevels,
      hostSocket: socket,
      hostUser: socket.data.user,
    });
    cb(room);
  });

  socket.on("start_game", (payload, cb) => {
    console.log("start_game event received, payload:", payload);
    const { roomId } = payload || {};
    console.log("roomId:", roomId);
    const res = GameManager.startGame(roomId);
    console.log("startGame result:", res);
    cb(res);
  });

  socket.on("make_bid", (payload, cb) => {
    const { roomId, bid, bidType } = payload || {};
    const res = GameManager.makeBid(roomId, socket, bid, bidType);
    cb(res);
  });

  socket.on("play_card", (payload, cb) => {
    const { roomId, card } = payload || {};
    const res = GameManager.playCard(roomId, socket, card);
    cb(res);
  });

  socket.on("card_anim_done", (payload) => {
    const { roomId } = payload || {};
    const room = GameManager.rooms && GameManager.rooms.get(roomId);
    if (room) {
      const { onCardAnimDone } = GameManager;
      if (onCardAnimDone) onCardAnimDone(socket, room);
    }
  });

  socket.on("disconnect", () => {
    console.log("socket disconnected", socket.id);
    GameManager.leaveSocket(socket);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Server listening on ${PORT}`));
