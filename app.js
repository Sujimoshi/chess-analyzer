import { Chess } from "./vendor/chess.esm.js";
import { Engine } from "./engine.js";

// Arrow coordinates live in the SVG viewBox space (0..480), scaled onto the real board.
const BOARD_PX = 480;

// ---------- DOM ----------
const el = (id) => document.getElementById(id);
const pgnInput = el("pgnInput");
const loadPgnBtn = el("loadPgnBtn");
const newGameBtn = el("newGameBtn");
const flipBtn = el("flipBtn");
const moveListEl = el("moveList");
const pvListEl = el("pvList");
const engineLogEl = el("engineLog");
const engineStatusEl = el("engineStatus");
const evalFillEl = el("evalFill");
const evalTextEl = el("evalText");
const arrowLayer = el("arrowLayer");
const variationBadge = el("variationBadge");

const strengthModeEl = el("strengthMode");
const eloField = el("eloField");
const eloSlider = el("eloSlider");
const eloValue = el("eloValue");
const depthSlider = el("depthSlider");
const depthValue = el("depthValue");
const movetimeSlider = el("movetimeSlider");
const movetimeValue = el("movetimeValue");
const multipvSlider = el("multipvSlider");
const multipvValue = el("multipvValue");
const autoAnalyzeEl = el("autoAnalyze");
const analyzeBtn = el("analyzeBtn");
const stopBtn = el("stopBtn");

// ---------- state ----------
let mainline = buildLine([]); // the loaded game
let line = mainline; // the line being browsed: mainline, or mainline with a replaced tail
let freePlay = true; // no PGN loaded: moves on the board are the game itself
let currentPly = 0;
let liveGame = new Chess();
let board = null;
let orientation = "white";
let currentInfos = new Map(); // multipv index -> info

// ---------- persistence ----------
const STORAGE_KEY = "chess-analyzer-state-v1";
let restoring = false;

function saveState() {
  if (restoring) return;
  const state = {
    pgn: pgnInput.value,
    currentPly,
    lineSans: line.sans,
    orientation,
    strengthMode: strengthModeEl.value,
    elo: eloSlider.value,
    depth: depthSlider.value,
    movetime: movetimeSlider.value,
    multipv: multipvSlider.value,
    autoAnalyze: autoAnalyzeEl.checked,
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {}
}

function loadSavedState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

// ---------- board ----------
board = Chessboard("board", {
  position: liveGame.fen(),
  draggable: true,
  pieceTheme: "vendor/img/chesspieces/wikipedia/{piece}.png",
  onDragStart: (source, piece) => {
    if (piece[0] !== liveGame.turn() || liveGame.isGameOver()) return false;
    document.documentElement.classList.add("dragging");
    return true;
  },
  onDrop: handleDrop,
  onSnapEnd: () => document.documentElement.classList.remove("dragging"),
});

// ---------- touch: no page scroll while interacting with the board ----------
// chessboard.js binds touchmove on window, which browsers treat as passive, so its preventDefault
// is ignored and the page scrolls under the dragged piece. Cancel the gesture ourselves.
let touchOnBoard = false;
document.addEventListener("touchstart", (e) => { touchOnBoard = !!e.target.closest?.("#boardOuter"); }, { passive: true });
document.addEventListener("touchmove", (e) => { if (touchOnBoard) e.preventDefault(); }, { passive: false });
document.addEventListener("touchend", () => { touchOnBoard = false; document.documentElement.classList.remove("dragging"); });
document.addEventListener("touchcancel", () => { touchOnBoard = false; document.documentElement.classList.remove("dragging"); });

// ---------- tap to select, tap to move ----------
let selectedSq = null;
const squareEl = (sq) => document.querySelector(`#board .square-55d63[data-square="${sq}"]`);

function clearSelection() {
  selectedSq = null;
  document.querySelectorAll("#board .sel-from, #board .sel-to").forEach((n) => n.classList.remove("sel-from", "sel-to"));
}

function selectSquare(sq) {
  clearSelection();
  const moves = liveGame.moves({ square: sq, verbose: true });
  if (!moves.length) return false;
  selectedSq = sq;
  squareEl(sq)?.classList.add("sel-from");
  for (const m of moves) squareEl(m.to)?.classList.add("sel-to");
  return true;
}

function onSquareTap(sq) {
  if (liveGame.isGameOver()) return clearSelection();
  const piece = liveGame.get(sq);
  const own = piece && piece.color === liveGame.turn();
  if (selectedSq && sq !== selectedSq) {
    const from = selectedSq;
    if (applyMove(from, sq)) return;
    if (own) return void selectSquare(sq);
    return clearSelection();
  }
  if (selectedSq === sq) return clearSelection();
  if (own) selectSquare(sq);
}

let tapStart = null;
const squareAt = (x, y) => document.elementFromPoint(x, y)?.closest?.("#board .square-55d63")?.dataset.square ?? null;
document.addEventListener("pointerdown", (e) => {
  tapStart = e.target.closest?.("#boardOuter") ? { x: e.clientX, y: e.clientY, sq: squareAt(e.clientX, e.clientY) } : null;
});
document.addEventListener("pointerup", (e) => {
  const t = tapStart; tapStart = null;
  if (!t || !t.sq) return;
  if (Math.hypot(e.clientX - t.x, e.clientY - t.y) > 8) return;
  if (squareAt(e.clientX, e.clientY) !== t.sq) return;
  onSquareTap(t.sq);
});

// Overlay the arrow SVG exactly on chessboard.js's inner board (its size is floor(width/8)*8 + border).
function fitArrowLayer() {
  const inner = document.querySelector("#board .board-b72b1");
  if (!inner) return;
  const outer = el("boardOuter").getBoundingClientRect();
  const r = inner.getBoundingClientRect();
  const b = parseFloat(getComputedStyle(inner).borderLeftWidth) || 0;
  Object.assign(arrowLayer.style, {
    left: `${r.left - outer.left + b}px`,
    top: `${r.top - outer.top + b}px`,
    width: `${r.width - 2 * b}px`,
    height: `${r.height - 2 * b}px`,
  });
}

window.addEventListener("resize", () => {
  board.resize();
  fitArrowLayer();
});
fitArrowLayer();

const tg = window.Telegram?.WebApp;
if (tg?.initData) {
  tg.ready();
  tg.expand();
  tg.disableVerticalSwipes?.();
  tg.setHeaderColor?.("#1e1e1e");
  tg.setBackgroundColor?.("#1e1e1e");
  // Bot API 8.0: true fullscreen on phones (desktop clients would cover the whole monitor)
  if (["android", "ios"].includes(tg.platform) && tg.isVersionAtLeast?.("8.0") && !tg.isFullscreen) {
    tg.requestFullscreen();
  }
}

// Plays from->to if legal and records it in the line. Returns true on success.
function applyMove(source, target) {
  let move;
  try {
    // chess.js 1.x throws on illegal moves instead of returning null
    move = liveGame.move({ from: source, to: target, promotion: "q" });
  } catch {
    return false;
  }
  clearSelection();
  if (line.sans[currentPly] !== move.san) {
    line = {
      fens: [...line.fens.slice(0, currentPly + 1), liveGame.fen()],
      sans: [...line.sans.slice(0, currentPly), move.san],
    };
    if (freePlay) mainline = line;
  }
  goToPly(currentPly + 1);
  return true;
}

function handleDrop(source, target) {
  document.documentElement.classList.remove("dragging");
  if (source === target) return "snapback"; // a tap: handled by onSquareTap
  if (!applyMove(source, target)) return "snapback";
}

function syncBoard() {
  clearSelection();
  board.position(liveGame.fen(), true);
  clearArrows();
  variationBadge.classList.toggle("hidden", divergencePly() === null);
  renderMoveList();
}

// ---------- PGN / moves ----------
function buildLine(sans) {
  const g = new Chess();
  const fens = [g.fen()];
  for (const san of sans) {
    g.move(san);
    fens.push(g.fen());
  }
  return { fens, sans: [...sans] };
}

// Index of the first move where `line` departs from the loaded game, or null.
function divergencePly() {
  for (let i = 0; i < line.sans.length; i++) {
    if (line.sans[i] !== mainline.sans[i]) return i;
  }
  return null;
}

function setGame(sans) {
  mainline = buildLine(sans);
  line = mainline;
  freePlay = sans.length === 0;
  goToPly(mainline.sans.length);
}

function loadPgn(pgn) {
  const g = new Chess();
  try {
    g.loadPgn(pgn);
  } catch (err) {
    alert("Не удалось разобрать PGN: " + err.message);
    return;
  }
  setGame(g.history());
}

function newGame() {
  setGame([]);
}

function goToPly(ply) {
  currentPly = Math.max(0, Math.min(ply, line.fens.length - 1));
  liveGame = new Chess(line.fens[currentPly]);
  syncBoard();
  maybeAutoAnalyze();
  saveState();
}

function resetToMainline() {
  const d = divergencePly();
  if (d === null) return;
  line = mainline;
  goToPly(d);
}

function renderMoveList() {
  moveListEl.innerHTML = "";
  const d = divergencePly();
  for (let i = 0; i < line.sans.length; i++) {
    const ply = i + 1;
    if (i % 2 === 0 || i === d) {
      const num = document.createElement("span");
      num.className = "num";
      num.textContent = `${Math.floor(i / 2) + 1}.` + (i % 2 ? ".." : "");
      moveListEl.appendChild(num);
    }
    const span = document.createElement("span");
    span.className = "move"
      + (ply === currentPly ? " active" : "")
      + (d !== null && i >= d ? " var" : "");
    span.textContent = line.sans[i];
    span.onclick = () => goToPly(ply);
    moveListEl.appendChild(span);
    moveListEl.appendChild(document.createTextNode(" "));
  }
  // Scroll only the list itself: scrollIntoView() would also scroll the page to the list.
  const active = moveListEl.querySelector(".active");
  if (active) {
    const top = active.offsetTop - moveListEl.offsetTop;
    if (top < moveListEl.scrollTop) moveListEl.scrollTop = top;
    else if (top + active.offsetHeight > moveListEl.scrollTop + moveListEl.clientHeight)
      moveListEl.scrollTop = top + active.offsetHeight - moveListEl.clientHeight;
  }
}

// ---------- engine ----------
const engine = new Engine({
  onLine: (line) => logLine(line),
  onReady: () => {
    engineStatusEl.textContent = "движок готов";
    applyStrengthConfig();
    engine.setMultiPV(parseInt(multipvSlider.value, 10));
    maybeAutoAnalyze();
  },
  onInfo: (info) => {
    currentInfos.set(info.multipv, info);
    renderPvList();
    if (info.multipv === 1) updateEvalBar(info);
  },
  onBestmove: () => {
    engineStatusEl.textContent = "анализ завершён";
  },
});

function logLine(line) {
  engineLogEl.textContent += line + "\n";
  engineLogEl.scrollTop = engineLogEl.scrollHeight;
  if (engineLogEl.textContent.length > 20000) {
    engineLogEl.textContent = engineLogEl.textContent.slice(-15000);
  }
}

function applyStrengthConfig() {
  const mode = strengthModeEl.value;
  engine.configureStrength({
    mode,
    elo: parseInt(eloSlider.value, 10),
  });
}

function analyzeCurrentPosition() {
  if (!engine.ready) return;
  currentInfos.clear();
  pvListEl.innerHTML = "";
  clearArrows();
  applyStrengthConfig();
  engine.setMultiPV(parseInt(multipvSlider.value, 10));
  engineStatusEl.textContent = "анализирую…";
  engine.analyze(liveGame.fen(), {
    depth: parseInt(depthSlider.value, 10),
    movetime: parseInt(movetimeSlider.value, 10),
  });
}

function maybeAutoAnalyze() {
  if (autoAnalyzeEl.checked) analyzeCurrentPosition();
}

// ---------- eval bar ----------
function scoreToWhiteCp(info) {
  const sideToMove = liveGame.turn(); // 'w' or 'b'
  const sign = sideToMove === "w" ? 1 : -1;
  if (info.mate !== null) return { mate: info.mate * sign };
  if (info.cp !== null) return { cp: info.cp * sign };
  return { cp: 0 };
}

function updateEvalBar(info) {
  const s = scoreToWhiteCp(info);
  let whiteFraction;
  let label;
  if (s.mate !== undefined) {
    whiteFraction = s.mate > 0 ? 1 : 0;
    label = `M${Math.abs(s.mate)}`;
  } else {
    const cp = s.cp;
    whiteFraction = 1 / (1 + Math.exp(-cp / 300));
    label = (cp / 100).toFixed(1);
    if (cp > 0) label = "+" + label;
  }
  evalFillEl.style.height = `${Math.round(whiteFraction * 100)}%`;
  evalTextEl.textContent = label;
}

// ---------- PV list + arrows ----------
const ARROW_COLORS = ["#6aa84f", "#cc8800", "#3c78d8", "#a64d79", "#999999"];

function renderPvList() {
  pvListEl.innerHTML = "";
  clearArrows();
  const sorted = [...currentInfos.values()].sort((a, b) => a.multipv - b.multipv);
  for (const info of sorted) {
    const s = scoreToWhiteCp(info);
    const li = document.createElement("li");
    const scoreSpan = document.createElement("span");
    scoreSpan.className = "score";
    scoreSpan.textContent = s.mate !== undefined
      ? `#M${Math.abs(s.mate)}`
      : (s.cp > 0 ? "+" : "") + (s.cp / 100).toFixed(2);
    li.appendChild(scoreSpan);
    li.appendChild(document.createTextNode(sanLinePreview(info.pv)));
    pvListEl.appendChild(li);

    if (info.pv.length > 0) {
      drawArrow(info.pv[0], ARROW_COLORS[(info.multipv - 1) % ARROW_COLORS.length], info.multipv === 1 ? 1 : 0.55);
    }
  }
}

function sanLinePreview(pvUci) {
  // Best-effort SAN preview of the first few plies of a UCI pv line, without mutating liveGame.
  try {
    const tmp = new Chess(liveGame.fen());
    const sans = [];
    for (let i = 0; i < Math.min(pvUci.length, 6); i++) {
      const u = pvUci[i];
      const from = u.slice(0, 2), to = u.slice(2, 4), promo = u.slice(4, 5) || undefined;
      const m = tmp.move({ from, to, promotion: promo });
      if (!m) break;
      sans.push(m.san);
    }
    return sans.join(" ");
  } catch {
    return pvUci.slice(0, 6).join(" ");
  }
}

function squareCenter(square, boardPx) {
  const file = square.charCodeAt(0) - "a".charCodeAt(0); // 0-7
  const rank = parseInt(square[1], 10) - 1; // 0-7
  const size = boardPx / 8;
  let col = file, row = 7 - rank;
  if (orientation === "black") {
    col = 7 - file;
    row = rank;
  }
  return { x: col * size + size / 2, y: row * size + size / 2 };
}

function drawArrow(uciMove, color, opacity) {
  const from = uciMove.slice(0, 2);
  const to = uciMove.slice(2, 4);
  const p1 = squareCenter(from, BOARD_PX);
  const p2 = squareCenter(to, BOARD_PX);
  const markerId = `arrowhead-${color.replace("#", "")}-${Math.round(opacity * 100)}`;

  if (!arrowLayer.querySelector(`#${markerId}`)) {
    const defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
    defs.innerHTML = `<marker id="${markerId}" markerWidth="8" markerHeight="8" refX="2" refY="4" orient="auto">
      <path d="M0,0 L8,4 L0,8 Z" fill="${color}" />
    </marker>`;
    arrowLayer.appendChild(defs);
  }

  const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
  // shorten the line a bit so the arrowhead doesn't sit on top of the piece center
  const dx = p2.x - p1.x, dy = p2.y - p1.y;
  const len = Math.hypot(dx, dy) || 1;
  const shrink = 18;
  const ex = p2.x - (dx / len) * shrink;
  const ey = p2.y - (dy / len) * shrink;

  line.setAttribute("x1", p1.x);
  line.setAttribute("y1", p1.y);
  line.setAttribute("x2", ex);
  line.setAttribute("y2", ey);
  line.setAttribute("stroke", color);
  line.setAttribute("stroke-width", "7");
  line.setAttribute("stroke-linecap", "round");
  line.setAttribute("opacity", opacity);
  line.setAttribute("marker-end", `url(#${markerId})`);
  arrowLayer.appendChild(line);
}

function clearArrows() {
  arrowLayer.innerHTML = "";
}

// ---------- UI wiring ----------
loadPgnBtn.onclick = () => loadPgn(pgnInput.value);
newGameBtn.onclick = newGame;
flipBtn.onclick = () => {
  orientation = orientation === "white" ? "black" : "white";
  board.flip();
  renderPvList();
  saveState();
};
el("navStart").onclick = () => goToPly(0);
el("navPrev").onclick = () => goToPly(currentPly - 1);
el("navNext").onclick = () => goToPly(currentPly + 1);
el("navEnd").onclick = () => goToPly(line.sans.length);
el("resetVariationBtn").onclick = resetToMainline;
analyzeBtn.onclick = analyzeCurrentPosition;
stopBtn.onclick = () => engine.stop();

document.addEventListener("keydown", (e) => {
  if (e.target === pgnInput) return;
  if (e.key === "ArrowLeft") { e.preventDefault(); goToPly(currentPly - 1); }
  if (e.key === "ArrowRight") { e.preventDefault(); goToPly(currentPly + 1); }
});

strengthModeEl.onchange = () => {
  const mode = strengthModeEl.value;
  eloField.classList.toggle("hidden", mode !== "elo");
  applyStrengthConfig();
  maybeAutoAnalyze();
  saveState();
};
eloSlider.oninput = () => { eloValue.textContent = eloSlider.value; applyStrengthConfig(); };
eloSlider.onchange = () => { maybeAutoAnalyze(); saveState(); };
depthSlider.oninput = () => { depthValue.textContent = depthSlider.value; };
depthSlider.onchange = () => { maybeAutoAnalyze(); saveState(); };
movetimeSlider.oninput = () => { movetimeValue.textContent = movetimeSlider.value; };
movetimeSlider.onchange = () => { maybeAutoAnalyze(); saveState(); };
multipvSlider.oninput = () => { multipvValue.textContent = multipvSlider.value; };
multipvSlider.onchange = () => {
  engine.setMultiPV(parseInt(multipvSlider.value, 10));
  maybeAutoAnalyze();
  saveState();
};
autoAnalyzeEl.onchange = saveState;

// ---------- restore saved state ----------
function restoreState() {
  const saved = loadSavedState();
  if (!saved) {
    renderMoveList();
    return;
  }
  restoring = true;

  if (saved.strengthMode === "max" || saved.strengthMode === "elo") {
    strengthModeEl.value = saved.strengthMode;
  }
  eloSlider.value = saved.elo ?? eloSlider.value;
  eloValue.textContent = eloSlider.value;
  depthSlider.value = saved.depth ?? depthSlider.value;
  depthValue.textContent = depthSlider.value;
  movetimeSlider.value = saved.movetime ?? movetimeSlider.value;
  movetimeValue.textContent = movetimeSlider.value;
  multipvSlider.value = saved.multipv ?? multipvSlider.value;
  multipvValue.textContent = multipvSlider.value;
  autoAnalyzeEl.checked = saved.autoAnalyze ?? autoAnalyzeEl.checked;
  eloField.classList.toggle("hidden", strengthModeEl.value !== "elo");

  if (saved.orientation === "black" && orientation === "white") {
    orientation = "black";
    board.flip();
  }

  if (saved.pgn) {
    pgnInput.value = saved.pgn;
    try {
      const g = new Chess();
      g.loadPgn(saved.pgn);
      mainline = buildLine(g.history());
      line = mainline;
      freePlay = mainline.sans.length === 0;
    } catch {
      // saved PGN no longer parses; fall back to a fresh board
    }
  }
  if (saved.lineSans) {
    try {
      line = buildLine(saved.lineSans);
      if (freePlay) mainline = line;
    } catch {
      line = mainline;
    }
  }
  currentPly = Math.max(0, Math.min(saved.currentPly ?? line.sans.length, line.sans.length));
  liveGame = new Chess(line.fens[currentPly]);

  restoring = false;
  syncBoard();
}

restoreState();
