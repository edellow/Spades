const Database = require("better-sqlite3");

class DB {
  constructor(filename) {
    this.db = new Database(filename);
    this.init();
  }

  init() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT UNIQUE,
        password_hash TEXT,
        name TEXT,
        rating INTEGER DEFAULT 1200
      );
      CREATE TABLE IF NOT EXISTS games (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        room_id TEXT,
        state TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `);
  }

  createUser(email, password_hash, name) {
    const stmt = this.db.prepare(
      "INSERT INTO users (email, password_hash, name) VALUES (?,?,?)"
    );
    const info = stmt.run(email, password_hash, name);
    return this.getUserById(info.lastInsertRowid);
  }

  getUserByEmail(email) {
    return this.db.prepare("SELECT * FROM users WHERE email = ?").get(email);
  }

  getUserById(id) {
    return this.db.prepare("SELECT * FROM users WHERE id = ?").get(id);
  }

  saveGame(roomId, state) {
    const stmt = this.db.prepare(
      "INSERT INTO games (room_id, state) VALUES (?,?)"
    );
    stmt.run(roomId, JSON.stringify(state));
  }
}

module.exports = DB;
