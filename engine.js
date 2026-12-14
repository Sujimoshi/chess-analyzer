// Thin wrapper around the stockfish.js UCI worker.
export class Engine {
  constructor({ onLine, onInfo, onBestmove, onReady } = {}) {
    this.worker = new Worker("vendor/stockfish-19-lite-single.js");
    this.onLine = onLine || (() => {});
    this.onInfo = onInfo || (() => {});
    this.onBestmove = onBestmove || (() => {});
    this.onReady = onReady || (() => {});
    this.ready = false;

    this.worker.onmessage = (e) => {
      const line = typeof e.data === "string" ? e.data : "";
      if (!line) return;
      this.onLine(line);
      if (line === "uciok") {
        this.ready = true;
        this.onReady();
      } else if (line.startsWith("info") && line.includes(" pv ")) {
        this.onInfo(parseInfoLine(line));
      } else if (line.startsWith("bestmove")) {
        const parts = line.split(" ");
        this.onBestmove(parts[1]);
      }
    };

    this.send("uci");
  }

  send(cmd) {
    this.worker.postMessage(cmd);
  }

  setOption(name, value) {
    this.send(`setoption name ${name} value ${value}`);
  }

  // mode: "max" | "elo"
  configureStrength({ mode, elo }) {
    if (mode === "elo") {
      this.setOption("UCI_LimitStrength", "true");
      this.setOption("UCI_Elo", Math.round(elo));
      this.setOption("Skill Level", 20);
    } else {
      this.setOption("UCI_LimitStrength", "false");
      this.setOption("Skill Level", 20);
    }
  }

  setMultiPV(n) {
    this.setOption("MultiPV", n);
  }

  stop() {
    this.send("stop");
  }

  analyze(fen, { depth, movetime }) {
    this.send("stop");
    this.send("position fen " + fen);
    const limits = [];
    if (depth) limits.push(`depth ${depth}`);
    if (movetime) limits.push(`movetime ${movetime}`);
    this.send("go " + limits.join(" "));
  }

  terminate() {
    this.worker.terminate();
  }
}

// Parses a line like:
// info depth 14 seldepth 20 multipv 1 score cp 32 nodes 123456 nps 900000 pv e2e4 e7e5 g1f3
function parseInfoLine(line) {
  const get = (re) => {
    const m = line.match(re);
    return m ? m[1] : null;
  };
  const depth = get(/\bdepth (\d+)/);
  const multipv = get(/\bmultipv (\d+)/);
  const cp = get(/\bscore cp (-?\d+)/);
  const mate = get(/\bscore mate (-?\d+)/);
  const pvMatch = line.match(/\bpv (.+)$/);
  const pv = pvMatch ? pvMatch[1].trim().split(/\s+/) : [];
  return {
    depth: depth ? parseInt(depth, 10) : null,
    multipv: multipv ? parseInt(multipv, 10) : 1,
    cp: cp !== null ? parseInt(cp, 10) : null,
    mate: mate !== null ? parseInt(mate, 10) : null,
    pv,
  };
}
