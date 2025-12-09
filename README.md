# Spades Web (MVP)

This repository contains a minimal full-stack prototype of a Spades game server and static client.

Features included in this scaffold:

- User registration and login (email + password) backed by SQLite
- Room creation and join (host can invite or allow random match)
- 1-4 players per room with AI placeholders (Bad→Excellent)
- Full classic Spades rules: nil/blind nil bids, sandbag penalties, spades breaking, lead-suit validation
- Reconnect support: refresh will rejoin using stored session token
- Frontend shows players' cards (sorted) at bottom; flash animation on spade play; audio placeholders

This is an MVP scaffold. For production you'll want to add:

- Email delivery (SMTP) or OAuth providers for account verification
- Payment integration / subscription and ad integration
- High-quality card images and multiple decks
- Hardening, security audits, and load-testing

Quick start (Windows PowerShell):

1. Open PowerShell in this project root (`c:\OneDrive\Source\Spades`).
2. Install Node dependencies:

```powershell
cd server; npm install
```

3. Run the server:

```powershell
cd server; npm start
```

4. Open `http://localhost:3000` in your browser.

Server configuration is in `server/.env` (create if needed). For development defaults are used.

Notes:

- The frontend uses placeholder assets in `server/public/assets` — replace with high-quality images/sounds.
- The AI module supports difficulty levels; tweak heuristics in `server/ai.js`.

If you want, I can now run tests, add real card images, or implement email verification and payments next.
