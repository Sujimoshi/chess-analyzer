# Chess Analyzer

Static, client-side chess analysis board (works as a Telegram Mini App).

- Stockfish 19 (lite, single-threaded WASM) in a Web Worker
- Engine strength: full, or limited via `UCI_LimitStrength` + `UCI_Elo` (1320–3190)
- MultiPV arrows, eval bar, PGN import, move navigation, variations
- State (PGN, current move, variation, settings) persisted in `localStorage`

Run locally: `python3 -m http.server 8921`, open http://localhost:8921.

Third-party: [chess.js](https://github.com/jhlywa/chess.js) (BSD-2), [chessboard.js](https://chessboardjs.com) (MIT), jQuery (MIT), [stockfish.js](https://github.com/nmrugg/stockfish.js) (GPLv3, see `vendor/stockfish-LICENSE.txt`).
