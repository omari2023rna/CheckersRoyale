# Checkers Royale — Ultimate Update 2.00 Test Report

Date: 2026-12-23
Automated Verification Suite: `node tests/verify_2_00.mjs`
Result: **33 / 33 PASSED (0 failed)**
Backup Before ELO/Friends Update: `backup/pre_elo_friends/`

## Summary of Competitive ELO (Glicko-2), Onboarding Placement & Friends Update
1. **Competitive Rating System (`server/glicko2.js`, `server/db.js`, `server/gameServer.js`)**:
   - Genuine Mark Glickman **Glicko-2** implementation (Rating + RD + Volatility with Illinois algorithm solver) computed strictly server-side.
   - Floor enforced at **100**; **no upper cap** (progression past 500, 1000, 2000+ is unlimited).
   - Single-match rating delta clamped strictly to **`[-19, +19]`** after genuine Glicko-2 calculation; floor `100` enforced after clamping.
   - Only completed **Ranked Match** games affect ratings; Casual Match, Casual Rooms, Play with Friends, and move quality ratings never alter rating/RD/volatility or write to `rating_history`.
   - Atomic `BEGIN IMMEDIATE` finalization with `rating_applied` flag and immutable `rating_history` table (`UNIQUE(match_id, user_id)`), exposed at `GET /api/rating-history`.
   - Pre-existing legacy accounts keep their saved rating untouched (`needs_placement = 0`).
   - End-of-match summary (`#endElo`) shows `Before → ±Delta → After` strictly for `ranked`.

2. **One-Time Onboarding Experience Placement (`#s-placement`, `POST /api/auth/placement`)**:
   - Shown once right after creating a new account (and saving the Recovery Code); cannot be bypassed via Back or entering Ranked queue (`PLACEMENT_REQUIRED`).
   - Title: `How would you describe your checkers experience?`
   - Description: `Choose the option that best describes your experience with checkers.`
   - 7 options with **zero** digits or ELO/rating/points text visible anywhere in the UI:
     - `Complete Beginner` → `100`
     - `Very Beginner` → `150`
     - `Beginner` → `200`
     - `Beginner Intermediate` → `250`
     - `Intermediate` → `300`
     - `Advanced` → `400`
     - `Expert` → `500`
   - Client-supplied ELO values are ignored; repeat submissions return `409 PLACEMENT_ALREADY_SET`.

3. **Play with Friends (`#s-play-friends`) & Authoritative Invites**:
   - `Play Online → Play with Friends` opens `#s-play-friends` directly (never opens Account). Back returns to `#s-online`.
   - Empty state shows `You don't have any friends yet.` with `Add Friends` button.
   - Server enforces accepted friendship, target online status (`409 FRIEND_OFFLINE`), duplicate pending prevention (`409 INVITE_PENDING`), 2-minute TTL (`expires_at`), automatic expiration sweep (`invite:expired`), explicit cancellation (`POST /api/invites/cancel`), decline (`invite:declined`), and shared-room start on accept (`match:started`).

4. **Account → Friends (`#s-account`)**:
   - Simplified to show current accepted friends, incoming friend requests/invites, `Add Friends` button, and privacy toggle `Appear in friend suggestions` (`PATCH /api/auth/privacy`).
   - Search bar and People You May Know were moved out of `#s-account` into standalone `#s-add-friends`.

5. **Add Friends (`#s-add-friends`) & People You May Know (`#pymkSection`)**:
   - Standalone screen whose Back button returns to the screen that opened it (`#s-account` or `#s-play-friends`).
   - Rate-limited, debounced (300ms), sequence-guarded username search with clear (`×`) button; excludes self and blocked users; reflects `none`, `pending_out`, `pending_in`, and `friends`.
   - Atomic mutual auto-accept in `POST /api/friends/request` when an opposite pending request already exists.
   - `People You May Know` queries real friends-of-friends ONLY (`GROUP BY c.id`, zero random users, zero duplicates), excluding self/friends/pending/blocked/`show_in_suggestions = 0`, showing `Suggested through <mutualFriendName>`.
   - Strict zero-footprint hiding when empty (`<section id="pymkSection" hidden>` with `display:none!important`, zero margin/padding/border, zero heading/empty card/divider).
   - Auto-refreshes live on WebSocket events (`friends:updated`, `friend:accepted`, `friend:declined`, `friend:request`, `friend:presence`).

6. **Preserved Features & Unmodified Files**:
   - `tools/audio.js` was NOT modified or deleted (0 music logic; 24 SFX cues intact; user has not tested/approved audio yet).
   - `app/src/main/assets/original/flying_king_checkers_8x8.html`, `shared/engine.js`, and `shared/analyzer.js` were NOT modified.
   - Earlier 9 UI/UX & Opening-book fixes (main-screen-only Account/Version, settings-free Casual Match 5m, dedicated Top 100 `#s-leaderboard`, split Casual Rooms, Game Review starting at end, exclusive `Opening ◇`, smart centering, classic board) remain intact and passing.

## Changed Files (Latest Update)
- Added: `server/glicko2.js`
- Updated: `server/db.js`, `server/gameServer.js`, `tools/ui.css`, `tools/shell.html`, `tools/ui.js`, `tests/verify_2_00.mjs`, `package.json`, `TEST_REPORT_2_00.md`
- Rebuilt outputs: `public/index.html`, `app/src/main/assets/index.html`, `tests/index.test.html`
- Updated archive: `CheckersRoyale_2_00_project.zip`
- Backup: `backup/pre_elo_friends/`
- Unmodified: `tools/audio.js`, `shared/engine.js`, `shared/analyzer.js`, `app/src/main/assets/original/flying_king_checkers_8x8.html`

## Automated Test Results (`node tests/verify_2_00.mjs`) — 33 / 33 PASS
- `E-01`..`E-10`: Checkers engine, multi-capture fix, flying kings, promotion, mandatory capture (no longest-capture), Conservation Guard, 80-half-move draw, 6 AI levels **PASS**.
- `A-01`..`A-02`: 7 exclusive ratings, 19/19 legal `OPENING_BOOK` lines, exclusive `Opening ◇` gray, Blunder/Mistake detection **PASS**.
- `A-03`: Glicko-2 math (win/loss/draw, RD & volatility update, ±19 clamp, floor 100, no upper cap) **PASS**.
- `S-01`..`S-04`: Registration (`needsPlacement=true`), generic login errors, Guest restrictions, recovery code rotation, Friends search/request/accept/presence **PASS**.
- `G-01`: All 7 onboarding experience mappings (`100..500`), client ELO spoof ignored, Ranked blocked before placement (`PLACEMENT_REQUIRED`), repeat returns `409`, legacy account (`1200`, `needs_placement=0`) preserved, zero digits/ELO terms inside `#s-placement` & `expOptions` **PASS**.
- `S-05`: Casual Online room locks settings on join, zero ELO or `rating_history` impact **PASS**.
- `S-06`: Ranked Matchmaking, authoritative moves, duplicate/illegal rejection, atomic Glicko-2 update (`+19/-19`, RD decreased), duplicate resign does not double-count **PASS**.
- `G-02`: `GET /api/rating-history` audit log & SQLite `UNIQUE(match_id, user_id)` constraint **PASS**.
- `S-07`: Play with Friends invite honors color preference, zero ELO impact **PASS**.
- `F-01`: Online-only invites (`409 FRIEND_OFFLINE`), duplicate block (`409 INVITE_PENDING`), decline, expiration sweep, cancel (`invite:expired`) **PASS**.
- `F-02`: Atomic mutual friend request auto-accept, People You May Know friends-of-friends ONLY, deduplication (`2 -> 1`), privacy opt-out, block/unblock hiding, removal cleanup **PASS**.
- `S-08`..`S-16`: 3 built HTML bundles syntax, UI overhaul & zero-footprint `#pymkSection[hidden]`, `HttpOnly` cookie restore, Casual Rooms auto-join, Casual Match forced 5m, SFX-only 24 cues, Arabic localization & **194/194 DOM ID integrity**, Top 100 Leaderboard (`:memory:` DB, cap=100, outside=#104), Game Review start-at-end & read-only guards **PASS**.

## Not Built / Not Verified in This Container
- **`CheckersRoyale.apk` (Android)** & **`CheckersRoyale.exe` (Windows)**: Not compiled in this container (no Android SDK/Java or Electron Builder/Wine/NSIS).
- **Real-device / multi-browser testing & audio approval**: Automated verification ran in Node.js against an isolated `:memory:` database (zero fake players added to `data/checkers_royale.sqlite`). Real-device multi-account UI interaction and sound playback have not yet been tested by the user.
