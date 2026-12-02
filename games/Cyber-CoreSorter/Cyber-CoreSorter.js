"use strict";

const LEGACY_STORAGE_KEY = "francis_arcade_cyber_core_sorter_v2";
const PREFERENCES_KEY = "francis_arcade_cyber_core_sorter_preferences";
const SCORES_KEY_PREFIX = "francis_arcade_cyber_core_sorter_scores_";
const CORE_COLORS = Object.freeze({ cyan: "#5be6d6", magenta: "#ff7098" });
const CORE_FUSE_X = Object.freeze({ cyan: .23, magenta: .14 });
const BOTTOM_GATE_ID = 3;
const GATE_WARNING_SECONDS = .42;
const SIDE_TOP_GATES = [0, 2];
const TOP_GATES_BY_COUNT = [[], [1], SIDE_TOP_GATES, [0, 1, 2]];
const SILO_TYPES = ["cyan", "magenta"];
const SILO_CAPACITY = 40;
const SILO_ENTRY_SECONDS = .35;
const SILO_CHARGE_SECONDS = .58;
const SILO_PURGE_EFFECT_SECONDS = .88;
const PURGE_REST_SECONDS = 3;
const POINTS_EFFECT_SECONDS = .9;
const FIRST_SORT_GOAL = 5;
const LEVEL_TRANSITION_SECONDS = 1.05;
const REACTOR_COLORS = ["#d99b69", "#ffba68", "#ff905e", "#ff6d54"];
const DIFFICULTIES = {
  relax: {
    name: "Détente", description: "Mèches longues et une seconde chance.",
    spawnScale: 1.48, fuseScale: 1.45, speedScale: .82, activeOffset: -1,
    bursts: false, pairedEvery: 0, secondChance: true,
  },
  arcade: {
    name: "Arcade", description: "Cadence classique, trappes en haut et en bas.",
    spawnScale: 1, fuseScale: 1, speedScale: 1, activeOffset: 0,
    bursts: true, pairedEvery: 0, secondChance: false,
  },
  expert: {
    name: "Expert", description: "Mèches courtes et arrivées simultanées.",
    spawnScale: .86, fuseScale: .76, speedScale: 1.14, activeOffset: 1,
    bursts: true, pairedEvery: 3, secondChance: false,
  },
};

function difficultyFor(sorted, key = "arcade") {
  const profile = DIFFICULTIES[key];
  const level = Math.min(12, 1 + Math.floor(sorted / 18));
  return {
    level,
    spawnEvery: Math.round(Math.max(480, 1800 - (level - 1) * 125) * profile.spawnScale),
    fuse: Math.round(Math.max(3000, 8500 - (level - 1) * 430) * profile.fuseScale),
    maxActive: Math.min(10, 3 + Math.floor(level / 2) + profile.activeOffset),
    gateCount: level === 1 ? 1 : level === 2 ? 2 : 3,
    burstChance: profile.bursts && level >= 3 ? Math.min(.62, .18 + level * .045) : 0,
    speed: Math.min(150, 48 + level * 8) * profile.speedScale,
    pairedEvery: profile.pairedEvery,
  };
}

function readStorage(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch (_) { return null; }
}

function writeStorage(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) { /* Le jeu reste jouable sans stockage local. */ }
}

function compareScores(a, b) { return b.score - a.score || b.combo - a.combo || b.cores - a.cores; }

function loadRecords(key) {
  const saved = readStorage(SCORES_KEY_PREFIX + key) ?? (key === "arcade" ? readStorage(LEGACY_STORAGE_KEY) : null);
  const entries = Array.isArray(saved?.leaderboard) ? saved.leaderboard : [];
  const leaderboard = entries.filter((entry) => Number.isFinite(Number(entry?.score)) && Number(entry.score) > 0).map((entry) => ({
    score: Number(entry.score),
    level: Math.max(1, Number(entry.level) || 1),
    combo: Math.max(0, Number(entry.combo) || 0),
    cores: Math.max(0, Number(entry.cores) || 0),
    date: Number.isFinite(Date.parse(entry.date)) ? entry.date : null,
  })).sort(compareScores).slice(0, 10);
  const savedBest = Number(saved?.bestScore);
  const bestScore = Math.max(Number.isFinite(savedBest) ? savedBest : 0, leaderboard[0]?.score ?? 0);
  if (!leaderboard.length && bestScore > 0) leaderboard.push({ score: bestScore, level: 1, combo: 0, cores: 0, date: null });
  return { bestScore, leaderboard };
}

function zoneForX(x, width) {
  if (x <= width * .29) return "cyan";
  if (x >= width * .71) return "magenta";
  return null;
}

class AudioEngine {
  constructor(muted = false) { this.context = null; this.muted = muted; }
  init() {
    if (this.muted) return;
    if (!this.context) this.context = new (window.AudioContext || window.webkitAudioContext)();
    if (this.context.state === "suspended") this.context.resume();
  }
  tone(frequency, duration = .08, type = "sine", volume = .06, delay = 0) {
    if (this.muted || !this.context || window.ArcadeGamePreferences?.allowsSound?.() === false) return;
    const start = this.context.currentTime + delay;
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, start);
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(.001, start + duration);
    oscillator.connect(gain); gain.connect(this.context.destination);
    oscillator.start(start); oscillator.stop(start + duration);
  }
  grab() { this.tone(410, .045, "sine", .035); }
  sort(combo) { this.tone(520 + Math.min(combo, 10) * 22, .09, "triangle", .07); this.tone(780, .11, "sine", .04, .045); }
  spawn() { this.tone(150, .06, "square", .018); }
  gate() { this.tone(82, .12, "sawtooth", .045); this.tone(118, .09, "square", .03, .06); }
  drop(combo) { this.tone(280, .045, "sine", .07); this.tone(640 + Math.min(combo, 12) * 18, .13, "triangle", .065, .035); }
  tick(criticality) { this.tone(920 + criticality * 480, .035, "square", .035); }
  protect() { this.tone(320, .18, "triangle", .08); this.tone(640, .28, "sine", .065, .07); }
  levelUp() { [523, 659, 784, 1046].forEach((note, index) => this.tone(note, .16, "triangle", .055, index * .055)); }
  explode() {
    [150, 95, 52].forEach((note, index) => this.tone(note, .42, "sawtooth", .12, index * .055));
    if (this.muted || !this.context || window.ArcadeGamePreferences?.allowsSound?.() === false) return;
    const length = Math.floor(this.context.sampleRate * .55); const buffer = this.context.createBuffer(1, length, this.context.sampleRate); const data = buffer.getChannelData(0);
    for (let index = 0; index < length; index++) data[index] = (Math.random() * 2 - 1) * (1 - index / length);
    const source = this.context.createBufferSource(); const gain = this.context.createGain(); source.buffer = buffer; gain.gain.value = .16; source.connect(gain); gain.connect(this.context.destination); source.start();
  }
}

class CyberCoreSorter {
  constructor() {
    this.canvas = document.getElementById("gameCanvas");
    this.context = this.canvas.getContext("2d");
    this.coreSprites = Object.fromEntries([...document.querySelectorAll("[data-core-sprite]")].map((image) => [image.dataset.coreSprite, image]));
    this.reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    this.elements = {};
    ["hud", "score", "combo", "level", "best-score", "second-chance", "cyan-count", "magenta-count", "zone-labels", "status-message", "sort-goal", "sort-goal-count", "sort-goal-progress", "difficulty-picker", "difficulty-hint", "start-screen", "pause-screen", "game-over-screen", "game-over-reason", "result-difficulty", "final-score", "final-combo", "new-record", "btn-start", "btn-restart", "btn-menu", "btn-pause", "btn-resume", "btn-quit", "btn-sound", "btn-leaderboard", "btn-close-leaderboard", "leaderboard-dialog", "leaderboard-difficulty", "leaderboard-list", "leaderboard-empty"].forEach((id) => { this.elements[id] = document.getElementById(id); });

    const saved = readStorage(PREFERENCES_KEY);
    const savedDifficulty = saved?.difficulty;
    this.difficultyKey = typeof savedDifficulty === "string" && Object.hasOwn(DIFFICULTIES, savedDifficulty) ? savedDifficulty : "arcade";
    this.records = Object.fromEntries(Object.keys(DIFFICULTIES).map((key) => [key, loadRecords(key)]));
    this.workshop = new SorterWorkshop(this.canvas.parentElement, readStorage, writeStorage);
    const history = Object.values(this.records).flatMap(({ leaderboard }) => leaderboard);
    this.workshop.advance("sorts", Math.max(0, ...history.map((entry) => entry.cores)));
    this.workshop.advance("level", Math.max(1, ...history.map((entry) => entry.level)));
    this.secondChance = false;
    const savedMuted = saved?.muted ?? readStorage(LEGACY_STORAGE_KEY)?.muted;
    const sharedSound = window.ArcadeGamePreferences?.get?.().sound;
    this.audio = new AudioEngine(typeof sharedSound === "boolean" ? !sharedSound : Boolean(savedMuted));
    this.width = 0; this.height = 0; this.ratio = 1;
    this.mode = "menu"; this.cores = []; this.particles = [];
    this.blastWaves = [];
    this.visualLevel = 1;
    this.levelTransition = null;
    this.score = 0; this.combo = 0; this.bestCombo = 0; this.totalSorted = 0;
    this.sorted = { cyan: 0, magenta: 0 };
    this.resetSilos();
    this.gates = []; this.tickClock = 0; this.sinceLastSort = 99;
    this.nextId = 1; this.spawnClock = 0; this.draggedId = null; this.keyboardId = null;
    this.lastTime = performance.now(); this.statusTimer = 0; this.wakeLock = null;

    this.resize(); this.bindEvents(); this.updateSoundButton(); this.updateDifficultyMenu(); this.updateHUD(); this.renderLeaderboard();
    window.ArcadeGamePreferences?.subscribe?.(({ preferences }) => {
      this.audio.muted = !preferences.sound;
      this.updateSoundButton();
    });
    requestAnimationFrame((time) => this.loop(time));
  }

  roundDifficulty() {
    return difficultyFor(this.totalSorted, this.difficultyKey);
  }
  savePreferences() {
    writeStorage(PREFERENCES_KEY, { difficulty: this.difficultyKey, muted: this.audio.muted });
  }
  updateDifficultyMenu() {
    this.elements["difficulty-picker"].querySelectorAll('input[name="difficulty"]').forEach((input) => {
      input.checked = input.value === this.difficultyKey;
    });
    const profile = DIFFICULTIES[this.difficultyKey];
    this.elements["difficulty-hint"].textContent = profile.description;
    this.elements["leaderboard-difficulty"].textContent = `MODE ${profile.name.toUpperCase()}`;
    this.elements["result-difficulty"].textContent = `${profile.name.toUpperCase()} · INCIDENT CRITIQUE`;
  }
  bindEvents() {
    window.addEventListener("resize", () => this.resize());
    window.addEventListener("keydown", (event) => this.onKeyDown(event));
    this.elements["difficulty-picker"].addEventListener("change", (event) => {
      const { name, value } = event.target;
      if (this.mode !== "menu" || name !== "difficulty" || !Object.hasOwn(DIFFICULTIES, value)) return;
      this.difficultyKey = value;
      this.savePreferences();
      this.updateDifficultyMenu();
      this.updateHUD();
      this.renderLeaderboard();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && this.mode === "running") this.pause();
      else if (!document.hidden && this.mode === "running") this.requestWakeLock();
    });

    this.canvas.addEventListener("pointerdown", (event) => this.pointerDown(event));
    this.canvas.addEventListener("pointermove", (event) => this.pointerMove(event));
    this.canvas.addEventListener("pointerup", (event) => this.pointerUp(event));
    this.canvas.addEventListener("pointercancel", (event) => this.pointerUp(event, true));

    this.elements["btn-start"].addEventListener("click", () => this.start());
    this.elements["btn-restart"].addEventListener("click", () => this.restart());
    this.elements["btn-menu"].addEventListener("click", () => this.showMenu());
    this.elements["btn-pause"].addEventListener("click", () => this.pause());
    this.elements["btn-resume"].addEventListener("click", () => this.resume());
    this.elements["btn-quit"].addEventListener("click", () => this.requestMenu());
    this.elements["btn-sound"].addEventListener("click", () => this.toggleSound());
    this.elements["btn-leaderboard"].addEventListener("click", () => this.openLeaderboard());
    this.elements["btn-close-leaderboard"].addEventListener("click", () => this.elements["leaderboard-dialog"].close());
    this.elements["leaderboard-dialog"].addEventListener("click", (event) => { if (event.target === this.elements["leaderboard-dialog"]) this.elements["leaderboard-dialog"].close(); });
  }
  openLeaderboard() {
    this.audio.init(); this.audio.tone(540, .07, "sine", .04); this.renderLeaderboard();
    const dialog = this.elements["leaderboard-dialog"];
    if (typeof dialog.showModal === "function" && !dialog.open) dialog.showModal();
  }
  renderLeaderboard() {
    const list = this.elements["leaderboard-list"]; list.replaceChildren();
    const { leaderboard } = this.records[this.difficultyKey];
    leaderboard.forEach((entry) => {
      const row = document.createElement("li"); row.className = "leaderboard-row";
      const meta = document.createElement("div"); meta.className = "leaderboard-meta";
      const title = document.createElement("strong"); title.textContent = `NIVEAU ${entry.level} · ${entry.cores} NOYAUX`;
      const date = document.createElement("small"); date.textContent = entry.date ? new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "short", year: "numeric" }).format(new Date(entry.date)) : "Ancien record";
      const points = document.createElement("div"); points.className = "leaderboard-points"; points.textContent = entry.score.toLocaleString("fr-FR");
      const combo = document.createElement("small"); combo.textContent = `SÉRIE DE ${entry.combo}`;
      meta.append(title, date); points.appendChild(combo); row.append(meta, points); list.appendChild(row);
    });
    this.elements["leaderboard-empty"].classList.toggle("hidden", leaderboard.length > 0);
  }
  recordScore() {
    if (this.score <= 0) return false;
    const key = this.difficultyKey;
    const current = this.records[key];
    const stored = loadRecords(key);
    const previousBest = Math.max(current.bestScore, stored.bestScore);
    const entry = { score: this.score, level: this.roundDifficulty().level, combo: this.bestCombo, cores: this.totalSorted, date: new Date().toISOString() };
    const unique = new Map([...stored.leaderboard, ...current.leaderboard, entry].map((score) => [JSON.stringify(score), score]));
    const records = {
      bestScore: Math.max(previousBest, this.score),
      leaderboard: [...unique.values()].sort(compareScores).slice(0, 10),
    };
    this.records[key] = records;
    writeStorage(SCORES_KEY_PREFIX + key, records);
    this.renderLeaderboard();
    return this.score > previousBest;
  }
  resize() {
    const oldWidth = this.width || window.innerWidth;
    const oldHeight = this.height || window.innerHeight;
    this.width = window.innerWidth; this.height = window.innerHeight;
    this.ratio = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.width * this.ratio);
    this.canvas.height = Math.round(this.height * this.ratio);
    this.canvas.style.width = `${this.width}px`; this.canvas.style.height = `${this.height}px`;
    this.context.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    this.layoutArena();
    this.cores.forEach((core) => {
      core.radius = this.coreRadius;
      core.x = Math.max(core.radius, Math.min(this.width - core.radius, core.x * this.width / oldWidth));
      core.y = Math.max(this.topCoreY, Math.min(this.bottomCoreY, core.y * this.height / oldHeight));
    });
  }
  layoutArena() {
    const hud = this.elements.hud;
    const hudBottom = (hud.offsetTop + hud.offsetHeight) || (this.width <= 600 ? 130 : 140);
    this.arenaTop = Math.max(105, Math.min(hudBottom + 10, this.height - 185));
    const statusBottom = Number.parseFloat(getComputedStyle(this.elements["status-message"]).bottom) || 36;
    this.arenaBottom = this.height - statusBottom - 54;
    const topClearance = 16;
    const bottomClearance = 15;
    const minimumTravel = 24;
    const preferredRadius = Math.max(25, Math.min(35, this.width * .045));
    const radiusForHeight = Math.max(18, (this.arenaBottom - this.arenaTop - topClearance - bottomClearance - minimumTravel) / 2);
    this.coreRadius = Math.min(preferredRadius, radiusForHeight);
    this.topCoreY = this.arenaTop + this.coreRadius + topClearance;
    this.bottomCoreY = Math.max(this.topCoreY + 1, this.arenaBottom - this.coreRadius - bottomClearance);
    const positions = [.39, .5, .61, .5];
    if (!this.gates.length) this.gates = positions.map((ratio, id) => ({ id, x: this.width * ratio, open: 0, state: "idle", pending: 0, timer: 0 }));
    else this.gates.forEach((gate, index) => { gate.x = this.width * positions[index]; });
  }
  resetSilos() {
    this.siloClock = 0;
    this.siloFill = { cyan: 0, magenta: 0 };
    this.siloGauge = { cyan: 0, magenta: 0 };
    this.siloElectronStarts = { cyan: [], magenta: [] };
    this.siloClears = { cyan: null, magenta: null };
    this.depositEffects = [];
    this.waveResumeAt = 0;
    this.firstGoalAt = null;
  }
  start() {
    if (["won", "lost", "abandoned"].includes(window.ArcadeGameSession?.state)) {
      window.ArcadeGameSession.replay();
      return;
    }
    this.audio.init(); this.requestWakeLock();
    this.mode = "running"; this.cores = []; this.particles = [];
    this.blastWaves = [];
    this.visualLevel = 1;
    this.levelTransition = null;
    this.score = 0; this.combo = 0; this.bestCombo = 0; this.totalSorted = 0; this.sorted = { cyan: 0, magenta: 0 };
    this.secondChance = DIFFICULTIES[this.difficultyKey].secondChance;
    this.resetSilos();
    this.tickClock = 0; this.sinceLastSort = 99;
    this.gates.forEach((gate) => Object.assign(gate, { open: 0, state: "idle", pending: 0, timer: 0 }));
    this.nextWaveFromBottom = false;
    this.lastArrivalFromBottom = true;
    this.waveNumber = 0;
    this.nextId = 1; this.spawnClock = this.roundDifficulty().spawnEvery; this.draggedId = null; this.keyboardId = null;
    this.lastTime = performance.now();
    this.hidePanels();
    this.elements.hud.classList.remove("hidden");
    this.elements.hud.classList.remove("critical");
    this.layoutArena();
    this.elements["zone-labels"].classList.remove("hidden");
    this.elements["sort-goal"].classList.remove("hidden");
    this.elements["btn-pause"].classList.remove("hidden");
    this.updateHUD(); this.showStatus("CONFINEMENT ACTIF", "good");
    window.ArcadeGameSession?.start?.({ game: "cyber-core-sorter", mode: "classic", difficulty: this.difficultyKey });
  }
  restart() {
    if (["won", "lost", "abandoned"].includes(window.ArcadeGameSession?.state)) window.ArcadeGameSession.replay();
    else this.start();
  }
  requestMenu() {
    if (window.ArcadeGameSession?.state === "started") {
      if (!window.confirm("Quitter cette partie en cours ?")) return;
      window.ArcadeGameSession.abandon("core_sorter_menu_return");
    }
    this.showMenu();
  }
  showMenu() {
    this.mode = "menu"; this.cores = []; this.particles = []; this.draggedId = null; this.releaseWakeLock();
    this.blastWaves = [];
    this.levelTransition = null;
    this.depositEffects = [];
    this.hideStatus();
    this.hidePanels(); this.elements["start-screen"].classList.remove("hidden");
    this.elements.hud.classList.add("hidden"); this.elements.hud.classList.remove("critical"); this.elements["zone-labels"].classList.add("hidden"); this.elements["btn-pause"].classList.add("hidden");
    this.elements["sort-goal"].classList.add("hidden");
  }
  hidePanels() { ["start-screen", "pause-screen", "game-over-screen"].forEach((id) => this.elements[id].classList.add("hidden")); }
  pause() {
    if (this.mode !== "running") return;
    this.mode = "paused"; this.draggedId = null; this.canvas.classList.remove("dragging"); this.releaseWakeLock();
    this.elements["pause-screen"].classList.remove("hidden"); this.elements["btn-pause"].classList.add("hidden");
  }
  resume() {
    if (this.mode !== "paused") return;
    this.mode = "running"; this.lastTime = performance.now(); this.elements["pause-screen"].classList.add("hidden"); this.elements["btn-pause"].classList.remove("hidden");
    this.audio.init(); this.requestWakeLock();
  }
  toggleSound() {
    this.audio.muted = !this.audio.muted;
    window.ArcadeGamePreferences?.update?.({ sound: !this.audio.muted });
    if (!this.audio.muted) { this.audio.init(); this.audio.tone(660, .08, "sine", .05); }
    this.updateSoundButton(); this.savePreferences();
  }
  updateSoundButton() {
    const button = this.elements["btn-sound"];
    button.textContent = this.audio.muted ? "×" : "♪";
    button.setAttribute("aria-pressed", String(this.audio.muted));
    button.setAttribute("aria-label", this.audio.muted ? "Activer le son" : "Désactiver le son");
  }
  async requestWakeLock() {
    try { if ("wakeLock" in navigator && !this.wakeLock) this.wakeLock = await navigator.wakeLock.request("screen"); } catch (_) { this.wakeLock = null; }
  }
  async releaseWakeLock() {
    try { await this.wakeLock?.release(); } catch (_) { /* Wake Lock déjà libéré. */ }
    this.wakeLock = null;
  }

  pointerPosition(event) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }
  pointerDown(event) {
    if (this.mode !== "running") return;
    const point = this.pointerPosition(event);
    const core = [...this.cores].reverse().find((item) => Math.hypot(point.x - item.x, point.y - item.y) <= item.radius * 1.25);
    if (!core) return;
    event.preventDefault(); this.canvas.setPointerCapture?.(event.pointerId);
    this.draggedId = core.id; this.keyboardId = core.id; core.dragging = true;
    core.offsetX = point.x - core.x; core.offsetY = point.y - core.y;
    this.canvas.classList.add("dragging"); this.audio.init(); this.audio.grab();
  }
  pointerMove(event) {
    if (this.mode !== "running" || this.draggedId === null) return;
    const core = this.cores.find((item) => item.id === this.draggedId);
    if (!core) return;
    event.preventDefault(); const point = this.pointerPosition(event);
    core.x = Math.max(core.radius, Math.min(this.width - core.radius, point.x - core.offsetX));
    core.y = Math.max(this.topCoreY, Math.min(this.bottomCoreY, point.y - core.offsetY));
  }
  pointerUp(event, cancelled = false) {
    if (this.draggedId === null) return;
    const core = this.cores.find((item) => item.id === this.draggedId);
    this.draggedId = null; this.canvas.classList.remove("dragging");
    try { this.canvas.releasePointerCapture?.(event.pointerId); } catch (_) { /* Capture déjà perdue. */ }
    if (!core) return;
    core.dragging = false;
    if (cancelled || this.mode !== "running") return;
    const zone = zoneForX(core.x, this.width);
    if (zone) this.resolveCore(core, zone);
  }
  onKeyDown(event) {
    if (event.key === "Escape" || event.key.toLowerCase() === "p") {
      if (this.mode === "running") this.pause(); else if (this.mode === "paused") this.resume();
      return;
    }
    if (this.mode !== "running" || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    let core = this.cores.find((item) => item.id === this.keyboardId);
    if (!core) core = [...this.cores].sort((a, b) => a.remaining - b.remaining)[0];
    if (!core) return;
    this.keyboardId = core.id;
    this.resolveCore(core, event.key === "ArrowLeft" ? "cyan" : "magenta");
  }

  triggerWave(settings) {
    const paired = settings.pairedEvery > 0 && (this.waveNumber + 1) % settings.pairedEvery === 0;
    const topGates = TOP_GATES_BY_COUNT[settings.gateCount];
    let chosen;
    if (paired) {
      const idleTop = SIDE_TOP_GATES.filter((index) => this.gates[index].state === "idle");
      const pending = this.gates.reduce((count, gate) => count + gate.pending, 0);
      if (!idleTop.length || this.gates[BOTTOM_GATE_ID].state !== "idle" || this.cores.length + pending + 2 > settings.maxActive) return false;
      chosen = [idleTop[Math.floor(Math.random() * idleTop.length)], BOTTOM_GATE_ID];
    } else {
      const activeIndexes = this.nextWaveFromBottom ? [BOTTOM_GATE_ID] : topGates;
      const idle = activeIndexes.filter((index) => this.gates[index].state === "idle");
      if (!idle.length) return false;
      const simultaneous = settings.burstChance > 0 && idle.length > 1 && Math.random() < .46;
      chosen = simultaneous ? idle.sort(() => Math.random() - .5).slice(0, 2) : [idle[Math.floor(Math.random() * idle.length)]];
    }
    chosen.forEach((index) => {
      const gate = this.gates[index];
      gate.state = "warning"; gate.timer = GATE_WARNING_SECONDS;
      gate.pending = !paired && Math.random() < settings.burstChance ? 2 : 1;
      this.audio.gate();
    });
    this.waveNumber++;
    this.nextWaveFromBottom = !this.nextWaveFromBottom;
    return true;
  }
  updateGates(delta, maxActive) {
    this.gates.forEach((gate) => {
      if (gate.state === "warning") { gate.timer -= delta; if (gate.timer <= 0) gate.state = "opening"; }
      else if (gate.state === "opening") { gate.open = Math.min(1, gate.open + delta * 3.5); if (gate.open >= 1) { gate.state = "releasing"; gate.timer = 0; } }
      else if (gate.state === "releasing") {
        gate.timer -= delta;
        if (gate.timer <= 0 && gate.pending > 0 && this.cores.length < maxActive) { this.spawnCore(gate.id); gate.pending--; gate.timer = .2; }
        if (gate.pending === 0) { gate.state = "holding"; gate.timer = .18; }
      } else if (gate.state === "holding") { gate.timer -= delta; if (gate.timer <= 0) gate.state = "closing"; }
      else if (gate.state === "closing") { gate.open = Math.max(0, gate.open - delta * 3); if (gate.open <= 0) gate.state = "idle"; }
    });
  }
  spawnCore(gateIndex = 1) {
    const settings = this.roundDifficulty();
    if (this.cores.length >= settings.maxActive) return;
    const gate = this.gates[gateIndex] || this.gates[1];
    const fromBottom = gate.id === BOTTOM_GATE_ID;
    const x = gate.x + (Math.random() - .5) * 10;
    const y = fromBottom ? this.bottomCoreY : this.topCoreY;
    const type = Math.random() < .5 ? "cyan" : "magenta";
    this.cores.push({
      id: this.nextId++, type, x, y, radius: this.coreRadius,
      vx: (Math.random() - .5) * 26, vy: fromBottom ? -settings.speed : settings.speed,
      remaining: settings.fuse, maxFuse: settings.fuse,
      phase: Math.random() * Math.PI * 2, dragging: false, offsetX: 0, offsetY: 0,
    });
    this.lastArrivalFromBottom = fromBottom;
    this.audio.spawn();
  }
  resolveCore(core, zone) {
    if (zone !== core.type) {
      this.failCore(core, `Un noyau ${core.type === "cyan" ? "cyan" : "magenta"} a été envoyé dans le mauvais canal.`);
      return;
    }
    this.cores = this.cores.filter((item) => item.id !== core.id);
    const oldLevel = this.roundDifficulty().level;
    this.combo = this.sinceLastSort <= 2.35 ? this.combo + 1 : 1; this.sinceLastSort = 0; this.bestCombo = Math.max(this.bestCombo, this.combo);
    const multiplier = Math.min(5, 1 + Math.floor(this.combo / 5));
    const points = 100 * multiplier;
    this.score += points; this.totalSorted++; this.sorted[zone]++; this.siloFill[zone]++;
    const shellUnlocked = this.workshop.advance("sorts", this.totalSorted);
    const enterAt = this.siloClock + (this.reducedMotion.matches ? 0 : SILO_ENTRY_SECONDS);
    this.siloElectronStarts[zone][this.siloFill[zone] - 1] = enterAt;
    this.depositEffects.push({
      type: zone, x: core.x / this.width, y: core.y / this.height, start: this.siloClock,
      label: multiplier > 1 ? `+${points} · ×${multiplier}` : `+${points}`,
    });
    this.audio.drop(this.combo);

    if (this.siloFill[zone] >= SILO_CAPACITY) this.purgeSilo(zone, 4000 * multiplier);
    const newLevel = this.roundDifficulty().level;
    if (this.totalSorted === FIRST_SORT_GOAL) {
      this.firstGoalAt = this.siloClock;
      this.audio.levelUp();
      this.showStatus(shellUnlocked ? "PALIER · COQUES COURSE" : "PALIER ATTEINT", "reward", 1350);
    }
    if (newLevel > oldLevel) {
      const effectUnlocked = this.workshop.advance("level", newLevel);
      this.visualLevel = newLevel;
      this.levelTransition = this.reducedMotion.matches ? null : { age: 0 };
      if (this.siloClock >= this.waveResumeAt) {
        this.audio.levelUp();
        if (effectUnlocked) this.showStatus("ONDES DÉBLOQUÉES", "reward", 1350);
        else if (!this.levelTransition) this.showStatus(`NIVEAU ${newLevel}`, "good");
      }
    }
    this.updateHUD();
  }
  purgeSilo(type, bonus) {
    const releaseAt = this.siloClock + (this.reducedMotion.matches ? 0 : SILO_CHARGE_SECONDS);
    this.score += bonus;
    const themeUnlocked = this.workshop.advance("purge", 1);
    this.siloClears[type] = {
      electrons: this.siloElectronStarts[type], releaseAt, label: `+${bonus.toLocaleString("fr-FR")}`,
    };
    this.siloFill[type] = 0;
    this.siloElectronStarts[type] = [];
    this.waveResumeAt = releaseAt + PURGE_REST_SECONDS;
    this.nextWaveFromBottom = !this.lastArrivalFromBottom;
    this.gates.forEach((gate) => Object.assign(gate, {
      state: gate.open > 0 ? "closing" : "idle", pending: 0, timer: 0,
    }));
    this.showStatus(`${themeUnlocked ? "FORGE DÉBLOQUÉE" : "PURGE"} · RÉPIT ${PURGE_REST_SECONDS} S`, "reward", null);
  }
  failCore(core, reason) {
    this.createBlast(core.x, core.y, CORE_COLORS[core.type]);
    if (!this.secondChance) {
      this.endGame(reason);
      return;
    }
    this.secondChance = false;
    this.cores = this.cores.filter((item) => item.id !== core.id);
    if (this.draggedId === core.id) {
      this.draggedId = null;
      this.canvas.classList.remove("dragging");
    }
    if (this.keyboardId === core.id) this.keyboardId = null;
    this.cores.forEach((item) => { item.remaining = Math.max(item.remaining, 1400); });
    this.combo = 0; this.sinceLastSort = 99;
    this.audio.protect();
    this.showStatus("SECONDE CHANCE UTILISÉE", "reward", 1500);
    this.updateHUD();
  }
  endGame(reason) {
    if (this.mode !== "running") return;
    this.mode = "gameover"; this.draggedId = null; this.canvas.classList.remove("dragging"); this.elements.hud.classList.remove("critical"); this.audio.explode(); this.releaseWakeLock();
    this.levelTransition = null;
    this.depositEffects = [];
    this.hideStatus();
    document.getElementById("game-container").classList.remove("screen-shake"); void document.getElementById("game-container").offsetWidth; document.getElementById("game-container").classList.add("screen-shake");
    const newRecord = this.recordScore();
    this.updateHUD();
    this.elements["game-over-reason"].textContent = reason;
    this.elements["final-score"].textContent = this.score.toLocaleString("fr-FR");
    this.elements["final-combo"].textContent = this.bestCombo.toLocaleString("fr-FR");
    this.elements["new-record"].classList.toggle("hidden", !newRecord);
    this.elements["btn-pause"].classList.add("hidden");
    this.elements["sort-goal"].classList.add("hidden");
    setTimeout(() => { if (this.mode === "gameover") this.elements["game-over-screen"].classList.remove("hidden"); }, 520);
    window.ArcadeGameSession?.lose?.({ score: this.score, bestCombo: this.bestCombo, level: this.roundDifficulty().level, difficulty: this.difficultyKey, reason });
  }
  updateHUD() {
    const formattedScore = this.score.toLocaleString("fr-FR");
    if (this.elements.score.textContent !== formattedScore) this.elements.score.textContent = formattedScore;
    this.elements.combo.textContent = this.combo;
    const level = String(this.roundDifficulty().level);
    if (this.elements.level.textContent !== level) this.elements.level.textContent = level;
    this.elements["best-score"].textContent = this.records[this.difficultyKey].bestScore.toLocaleString("fr-FR");
    this.elements["second-chance"].classList.toggle("hidden", !this.secondChance);
    SILO_TYPES.forEach((type) => this.updateSiloCount(type));
    const goalProgress = Math.min(this.totalSorted, FIRST_SORT_GOAL);
    this.elements["sort-goal-progress"].value = goalProgress;
    this.elements["sort-goal-count"].textContent = `${goalProgress} / ${FIRST_SORT_GOAL}`;
    this.elements["sort-goal"].classList.toggle("reached", goalProgress === FIRST_SORT_GOAL);
  }
  updateSiloCount(type) {
    const fill = this.siloClears[type]?.electrons ? SILO_CAPACITY : this.siloFill[type];
    this.elements[`${type}-count`].textContent = `${fill} / ${SILO_CAPACITY}`;
  }
  showStatus(message, type = "", duration = 900) {
    this.hideStatus();
    const element = this.elements["status-message"];
    element.textContent = message; element.className = `status-message show ${type}`;
    if (duration !== null) this.statusTimer = setTimeout(() => this.hideStatus(), duration);
  }
  hideStatus() {
    clearTimeout(this.statusTimer);
    this.elements["status-message"].classList.remove("show");
  }
  createBlast(x, y, color, purge = false) {
    const pulse = this.workshop.equipment.effect === "pulse" && !this.reducedMotion.matches;
    if (pulse) this.blastWaves.push({ x, y, color, life: .8, radius: purge ? 130 : 110 });
    const count = pulse ? 26 : purge ? 70 : 54;
    for (let index = 0; index < count; index++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = purge ? 90 + Math.random() * 330 : 70 + Math.random() * 280;
      const life = purge ? .8 + Math.random() * .7 : .9 + Math.random() * .45;
      const size = 2 + Math.random() * (pulse ? 4 : purge ? 6 : 7);
      this.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life, maxLife: purge ? 1.5 : 1.35, size, color, pulse });
    }
  }

  updateSiloEffects(delta) {
    const clock = this.siloClock;
    this.depositEffects = this.depositEffects.filter((effect) => clock - effect.start < POINTS_EFFECT_SECONDS);
    if (this.waveResumeAt > 0 && clock >= this.waveResumeAt) {
      this.waveResumeAt = 0;
      this.hideStatus();
    }
    if (this.firstGoalAt !== null && clock - this.firstGoalAt >= 1.35) {
      this.firstGoalAt = null;
      this.elements["sort-goal"].classList.add("hidden");
    }

    SILO_TYPES.forEach((type) => {
      const clear = this.siloClears[type];
      if (clear?.electrons && clock >= clear.releaseAt) {
        clear.electrons = null;
        this.updateSiloCount(type);
        if (!this.reducedMotion.matches) {
          const { chamberX, chamberY, chamberW, chamberH } = this.siloLayout(type);
          this.createBlast(chamberX + chamberW / 2, chamberY + chamberH / 2, CORE_COLORS[type], true);
        }
        this.audio.levelUp();
      }
      if (clear && clock - clear.releaseAt >= SILO_PURGE_EFFECT_SECONDS) this.siloClears[type] = null;

      const reduced = this.reducedMotion.matches;
      const entries = clear?.electrons || this.siloElectronStarts[type];
      let target = clear?.electrons ? SILO_CAPACITY : this.siloFill[type];
      while (!reduced && target > 0 && entries[target - 1] > clock) target--;
      const distance = target - this.siloGauge[type];
      if (reduced || Math.abs(distance) < .02) this.siloGauge[type] = target;
      else this.siloGauge[type] += distance * Math.min(1, delta * (distance < 0 ? 13 : 10));
    });
  }
  update(delta) {
    if (this.mode === "running") {
      if (this.levelTransition) {
        this.levelTransition.age += delta;
        const progress = this.levelTransition.age / LEVEL_TRANSITION_SECONDS;
        if (progress >= 1 || this.reducedMotion.matches) this.levelTransition = null;
        else delta *= .32 + .68 * progress * progress;
      }
      const settings = this.roundDifficulty(); this.sinceLastSort += delta;
      this.siloClock += delta;
      this.updateSiloEffects(delta);
      this.spawnClock = Math.min(settings.spawnEvery, this.spawnClock + delta * 1000);
      if (this.siloClock >= this.waveResumeAt && this.spawnClock >= settings.spawnEvery && this.cores.length < settings.maxActive && this.triggerWave(settings)) this.spawnClock = 0;
      this.updateGates(delta, settings.maxActive);
      let expired = null;
      this.cores.forEach((core) => {
        core.remaining -= delta * 1000 * (core.dragging ? .2 : 1);
        const urgency = 1 - Math.max(0, core.remaining / core.maxFuse);
        core.phase += delta * (4.8 + urgency * 8);
        if (!core.dragging) {
          core.x += core.vx * delta; core.y += core.vy * delta; core.vy = Math.min(settings.speed * 1.25, core.vy + settings.speed * .08 * delta);
          const left = this.width * .31 + core.radius; const right = this.width * .69 - core.radius;
          if (core.x < left || core.x > right) { core.x = Math.max(left, Math.min(right, core.x)); core.vx *= -.85; }
          if (core.y > this.bottomCoreY) { core.y = this.bottomCoreY; core.vy = -settings.speed * .52; }
          if (core.y < this.topCoreY) { core.y = this.topCoreY; core.vy = settings.speed; }
        }
        if (core.remaining <= 0 && !expired) expired = core;
      });
      const critical = this.cores.filter((core) => core.remaining / core.maxFuse < .26);
      this.elements.hud.classList.toggle("critical", critical.length > 0);
      if (critical.length) {
        const danger = Math.max(...critical.map((core) => 1 - core.remaining / core.maxFuse)); this.tickClock -= delta;
        if (this.tickClock <= 0) { this.audio.tick(danger); this.tickClock = Math.max(.09, .43 - danger * .36); }
      } else this.tickClock = 0;
      if (this.sinceLastSort > 2.8 && this.combo) { this.combo = 0; this.updateHUD(); }
      if (expired) this.failCore(expired, "La charge d'un noyau a atteint sa masse critique.");
    }
    this.particles.forEach((particle) => { particle.life -= delta; particle.x += particle.vx * delta; particle.y += particle.vy * delta; particle.vx *= .975; particle.vy *= .975; });
    this.particles = this.particles.filter((particle) => particle.life > 0);
    this.blastWaves.forEach((wave) => { wave.life -= delta; });
    this.blastWaves = this.blastWaves.filter((wave) => wave.life > 0);
  }
  loop(time) {
    const delta = Math.min(.04, Math.max(0, (time - this.lastTime) / 1000)); this.lastTime = time;
    this.update(delta); this.render(time / 1000); requestAnimationFrame((next) => this.loop(next));
  }

  render(time) {
    const ctx = this.context; ctx.clearRect(0, 0, this.width, this.height);
    this.drawArena(ctx, time);
    this.drawReactor(ctx);
    this.drawSilos(ctx, time); this.drawGates(ctx);
    this.drawDeposits(ctx);
    this.cores.forEach((core) => this.drawCore(ctx, core));
    this.drawParticles(ctx);
    this.drawPurgeBonuses(ctx);
  }
  drawArena(ctx, time) {
    const leftEdge = this.width * .29; const rightEdge = this.width * .71;
    const cyanGradient = ctx.createLinearGradient(0, 0, leftEdge, 0); cyanGradient.addColorStop(0, "#2cafa326"); cyanGradient.addColorStop(1, "#2cafa303");
    const magentaGradient = ctx.createLinearGradient(rightEdge, 0, this.width, 0); magentaGradient.addColorStop(0, "#de526203"); magentaGradient.addColorStop(1, "#de526226");
    ctx.fillStyle = cyanGradient; ctx.fillRect(0, 0, leftEdge, this.height);
    ctx.fillStyle = magentaGradient; ctx.fillRect(rightEdge, 0, this.width - rightEdge, this.height);
    const trackBottom = this.arenaBottom + 12;
    const track = ctx.createLinearGradient(leftEdge, 0, rightEdge, 0);
    track.addColorStop(0, "#d0a07b05"); track.addColorStop(.5, "#d0a07b18"); track.addColorStop(1, "#d0a07b05");
    ctx.fillStyle = track; ctx.fillRect(leftEdge, this.arenaTop, rightEdge - leftEdge, Math.max(0, trackBottom - this.arenaTop));
    ctx.save(); ctx.setLineDash([8, 12]); ctx.lineDashOffset = this.reducedMotion.matches ? 0 : -time * 14; ctx.lineWidth = 2;
    ctx.strokeStyle = "#5be6d66b"; ctx.beginPath(); ctx.moveTo(leftEdge, this.arenaTop); ctx.lineTo(leftEdge, trackBottom); ctx.stroke();
    ctx.strokeStyle = "#ff70986b"; ctx.beginPath(); ctx.moveTo(rightEdge, this.arenaTop); ctx.lineTo(rightEdge, trackBottom); ctx.stroke();
    ctx.restore();

    const accent = REACTOR_COLORS[Math.floor((this.visualLevel - 1) / 3)];
    const section = Math.max(0, trackBottom - this.arenaTop - 34) / 11;
    const segmentHeight = Math.min(18, section * .62);
    for (let index = 0; index < this.visualLevel - 1; index++) {
      const y = this.arenaTop + 17 + ((index * 5 + 5) % 11) * section;
      ctx.fillStyle = `${accent}a8`;
      ctx.fillRect(leftEdge + 5, y, 3, segmentHeight);
      ctx.fillRect(rightEdge - 8, y, 3, segmentHeight);
      ctx.fillStyle = `${accent}24`;
      ctx.fillRect(leftEdge + 8, y, 5, segmentHeight);
      ctx.fillRect(rightEdge - 13, y, 5, segmentHeight);
    }
  }
  drawReactor(ctx) {
    const level = this.visualLevel;
    const stage = Math.floor((level - 1) / 3);
    const accent = REACTOR_COLORS[stage];
    const radius = Math.max(28, Math.min(124, this.width * .15, (this.arenaBottom - this.arenaTop) * .43));
    const transition = this.reducedMotion.matches ? null : this.levelTransition;
    const phase = transition ? transition.age / LEVEL_TRANSITION_SECONDS : 1;
    const plateLevel = phase < .17 ? level - 1 : level;
    const reveal = phase < .17 ? 1 : Math.max(0, Math.min(1, (phase - .3) / .4));
    ctx.save();
    ctx.translate(this.width / 2, (this.arenaTop + this.arenaBottom) / 2);

    const ambient = ctx.createRadialGradient(0, 0, radius * .12, 0, 0, radius * 2.45);
    ambient.addColorStop(0, `${accent}65`); ambient.addColorStop(.57, `${accent}20`); ambient.addColorStop(1, `${accent}00`);
    ctx.globalAlpha = .38 + level * .045;
    ctx.fillStyle = ambient;
    ctx.fillRect(-radius * 2.45, -radius * 2.45, radius * 4.9, radius * 4.9);
    ctx.globalAlpha = 1;

    if (reveal > 0) this.drawReactorPlate(ctx, radius, plateLevel, accent, reveal);
    if (transition) this.drawReactorImpact(ctx, radius, accent, phase, level);
    ctx.restore();
  }
  drawReactorPlate(ctx, radius, level, accent, opacity) {
    ctx.save();
    ctx.globalAlpha = opacity;
    const steel = ctx.createLinearGradient(-radius, -radius, radius, radius);
    steel.addColorStop(0, "#664535"); steel.addColorStop(.45, "#2c201c");
    steel.addColorStop(.55, "#34231e"); steel.addColorStop(1, "#161110");
    ctx.fillStyle = steel; ctx.strokeStyle = `${accent}8a`; ctx.lineWidth = 2;
    const stage = Math.floor((level - 1) / 3);
    const sides = 6 + stage * 2;
    ctx.beginPath();
    for (let index = 0; index < sides; index++) {
      const angle = index * Math.PI * 2 / sides + Math.PI / sides;
      ctx.lineTo(Math.cos(angle) * radius * .76, Math.sin(angle) * radius * .76);
    }
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.lineWidth = 1.5; ctx.strokeStyle = `${accent}60`;
    ctx.beginPath(); ctx.arc(0, 0, radius * .57, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, radius * .9, 0, Math.PI * 2); ctx.stroke();
    for (let ring = 0; ring < stage; ring++) {
      ctx.beginPath(); ctx.arc(0, 0, radius * (.66 + ring * .059), 0, Math.PI * 2); ctx.stroke();
    }

    for (let index = 0; index < 12; index++) {
      const angle = index * Math.PI / 6 - Math.PI / 2;
      ctx.save(); ctx.rotate(angle);
      ctx.fillStyle = index < level ? accent : "#94695144";
      ctx.fillRect(radius * .94, -1.6, radius * .12, 3.2);
      ctx.restore();
    }
    ctx.fillStyle = `${accent}92`;
    ctx.font = `800 ${Math.round(radius * .43)}px Orbitron`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(String(level).padStart(2, "0"), 0, 0);
    ctx.restore();
  }
  drawReactorImpact(ctx, radius, accent, phase, level) {
    ctx.save();
    if (phase < .26) {
      ctx.globalAlpha = Math.min(1, phase * 7) * (1 - phase);
      ctx.strokeStyle = "#ffdd9e"; ctx.lineWidth = 2;
      ctx.beginPath();
      for (let index = 0; index < 6; index++) {
        const angle = index * Math.PI / 3 + .24;
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(angle + .18) * radius * .36, Math.sin(angle + .18) * radius * .36);
        ctx.lineTo(Math.cos(angle) * radius * .72, Math.sin(angle) * radius * .72);
      }
      ctx.stroke();
    }
    const burst = Math.max(0, (phase - .13) / .87);
    if (burst > 0) {
      ctx.globalAlpha = (1 - burst) * .68;
      ctx.lineWidth = 2 + (1 - burst) * 4; ctx.strokeStyle = accent;
      ctx.beginPath(); ctx.arc(0, 0, radius * (.26 + burst * 2.25), 0, Math.PI * 2); ctx.stroke();
      for (let index = 0; index < 14; index++) {
        const angle = index * 2.4;
        const travel = radius * (.24 + index % 4 * .13 + burst * (.95 + index % 5 * .25));
        const size = radius * (.045 + index % 3 * .024);
        ctx.save(); ctx.translate(Math.cos(angle) * travel, Math.sin(angle) * travel + burst * burst * radius * .32);
        ctx.rotate(angle + burst * (index % 2 ? 3 : -3));
        ctx.fillStyle = index % 3 ? "#80513c" : "#ffd99a";
        ctx.strokeStyle = accent; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(-size, -size); ctx.lineTo(size * 1.6, -size * .3); ctx.lineTo(size * .2, size); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.restore();
      }
    }
    ctx.globalAlpha = Math.max(0, Math.min(1, phase * 7, (1 - phase) * 5));
    ctx.fillStyle = "#ffe6b9"; ctx.strokeStyle = "#21150f"; ctx.lineWidth = 4;
    ctx.font = `800 ${Math.round(Math.max(15, radius * .27))}px Orbitron`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    const title = `NIVEAU ${String(level).padStart(2, "0")}`;
    ctx.strokeText(title, 0, -radius * .38);
    ctx.fillText(title, 0, -radius * .38);
    ctx.restore();
  }
  drawGates(ctx) {
    const activeTop = TOP_GATES_BY_COUNT[this.roundDifficulty().gateCount];
    this.gates.forEach((gate) => {
      const bottom = gate.id === BOTTOM_GATE_ID;
      const direction = bottom ? -1 : 1;
      const width = bottom ? Math.max(52, Math.min(112, this.width * .14)) : Math.max(36, Math.min(92, this.width * .09));
      const lit = bottom || activeTop.includes(gate.id) || gate.state !== "idle";
      const warning = gate.state === "warning";
      ctx.save(); ctx.translate(gate.x, bottom ? this.arenaBottom : this.arenaTop + 1);
      ctx.fillStyle = lit ? "#221815" : "#1c1615"; ctx.strokeStyle = warning ? "#ffcc80" : lit ? "#ba875d" : "#5c4539"; ctx.lineWidth = 2;
      this.roundRect(ctx, -width / 2, -11, width, 22, 5); ctx.fill(); ctx.stroke();
      ctx.save(); ctx.clip();
      const separation = gate.open * width * .38;
      ctx.fillStyle = lit ? "#6b4738" : "#392c27";
      ctx.fillRect(-width / 2 + 3 - separation, -8, width / 2 - 5, 16); ctx.fillRect(2 + separation, -8, width / 2 - 5, 16);
      ctx.restore();

      if (lit && gate.open < .25) {
        ctx.strokeStyle = warning ? "#ffdb9c" : "#c59366"; ctx.lineCap = "round"; ctx.lineJoin = "round";
        const markY = warning ? direction * 18 : 0;
        const markSize = warning ? 7 : 4;
        ctx.beginPath(); ctx.moveTo(-markSize, markY - direction * 3); ctx.lineTo(0, markY + direction * 3); ctx.lineTo(markSize, markY - direction * 3); ctx.stroke();
        if (warning) {
          const progress = this.reducedMotion.matches ? 1 : 1 - gate.timer / GATE_WARNING_SECONDS;
          ctx.fillStyle = "#ffcc80";
          ctx.fillRect(-width / 2 + 5, -2, (width - 10) * progress, 4);
        }
      }
      ctx.restore();
    });
  }
  siloLayout(type) {
    const top = Math.min(142, this.height * .21);
    const bottom = this.height - 68;
    const height = Math.max(170, bottom - top);
    const siloWidth = Math.max(82, this.width * .255 - 18);
    const isCyan = type === "cyan";
    const x = isCyan ? 10 : this.width - siloWidth - 10;
    return {
      x, top, bottom, height, siloWidth, isCyan,
      hatchX: isCyan ? x + siloWidth - 2 : x + 2, intakeY: top + 72,
      chamberX: x + 13, chamberY: top + 39, chamberW: siloWidth - 26, chamberH: height - 70,
    };
  }
  drawSilos(ctx, time) {
    SILO_TYPES.forEach((type) => {
      const { x, top, bottom, height, siloWidth, isCyan, hatchX, intakeY, chamberX, chamberY, chamberW, chamberH } = this.siloLayout(type);
      const color = CORE_COLORS[type];
      const clear = this.siloClears[type];
      const fill = clear?.electrons ? SILO_CAPACITY : this.siloFill[type];
      const entries = clear?.electrons || this.siloElectronStarts[type];
      const gauge = this.siloGauge[type] / SILO_CAPACITY;
      ctx.save();

      // Tuyau d'admission et trappe circulaire dirigés vers la piste centrale.
      const pipeEnd = isCyan ? this.width * .292 : this.width * .708;
      const entryAge = this.siloClock - (entries[fill - 1] ?? -1);
      const intakePulse = !this.reducedMotion.matches && entryAge >= -.08 ? Math.max(0, 1 - Math.abs(entryAge) / .32) : 0;
      const accepting = intakePulse > 0;
      ctx.strokeStyle = "#8b5b40"; ctx.lineWidth = 12; ctx.beginPath(); ctx.moveTo(hatchX, intakeY); ctx.lineTo(pipeEnd, intakeY); ctx.stroke();
      ctx.strokeStyle = accepting ? color : `${color}66`; ctx.lineWidth = accepting ? 4 : 3; ctx.beginPath(); ctx.moveTo(hatchX, intakeY); ctx.lineTo(pipeEnd, intakeY); ctx.stroke();
      ctx.fillStyle = "#171214"; ctx.strokeStyle = "#b18663"; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(hatchX, intakeY, 19, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      const hatchPulse = this.reducedMotion.matches ? 0 : Math.sin(time * 2.2) * 1.5;
      ctx.strokeStyle = accepting ? "#ffe8c9" : color; ctx.lineWidth = 2 + intakePulse * 2; ctx.beginPath(); ctx.arc(hatchX, intakeY, 11 + hatchPulse + intakePulse * 3, 0, Math.PI * 2); ctx.stroke();

      const frame = ctx.createLinearGradient(x, 0, x + siloWidth, 0);
      frame.addColorStop(0, "#251918"); frame.addColorStop(.14, "#75503d"); frame.addColorStop(.3, "#36251f");
      frame.addColorStop(.69, "#281c19"); frame.addColorStop(.88, "#825c42"); frame.addColorStop(1, "#261917");
      ctx.fillStyle = frame; ctx.strokeStyle = "#bc9169"; ctx.lineWidth = 2;
      ctx.shadowColor = "#100907cc"; ctx.shadowBlur = 15;
      this.roundRect(ctx, x, top, siloWidth, height, 20); ctx.fill();
      ctx.shadowBlur = 0; ctx.stroke();
      ctx.strokeStyle = "#261814"; ctx.lineWidth = 2;
      this.roundRect(ctx, x + 5, top + 5, siloWidth - 10, height - 10, 15); ctx.stroke();

      const cap = ctx.createLinearGradient(0, top, 0, top + 31);
      cap.addColorStop(0, "#b68860"); cap.addColorStop(.36, "#614230"); cap.addColorStop(1, "#2c1e19");
      ctx.fillStyle = cap; ctx.strokeStyle = "#c7946c9a"; ctx.lineWidth = 1;
      this.roundRect(ctx, x + 9, top + 8, siloWidth - 18, 25, 7); ctx.fill(); ctx.stroke();
      ctx.fillStyle = "#30201c";
      this.roundRect(ctx, x + 9, bottom - 25, siloWidth - 18, 17, 5); ctx.fill(); ctx.stroke();
      ctx.fillStyle = `${color}85`;
      for (let index = 0; index < 3; index++) ctx.fillRect(x + siloWidth / 2 - 12 + index * 9, bottom - 19, 6, 3);

      const glassRadius = Math.min(20, chamberW / 3);
      const glass = ctx.createLinearGradient(chamberX, 0, chamberX + chamberW, 0);
      glass.addColorStop(0, "#120e11"); glass.addColorStop(.19, `${color}26`); glass.addColorStop(.49, "#161416");
      glass.addColorStop(.79, `${color}16`); glass.addColorStop(1, "#0b1014");
      ctx.fillStyle = glass; ctx.strokeStyle = `${color}85`; ctx.lineWidth = 2;
      this.roundRect(ctx, chamberX, chamberY, chamberW, chamberH, glassRadius); ctx.fill(); ctx.stroke();
      ctx.save(); this.roundRect(ctx, chamberX, chamberY, chamberW, chamberH, glassRadius); ctx.clip();
      const energyTop = chamberY + chamberH * (1 - gauge);
      const energy = ctx.createLinearGradient(0, energyTop, 0, chamberY + chamberH);
      energy.addColorStop(0, `${color}49`); energy.addColorStop(.14, `${color}21`); energy.addColorStop(1, `${color}52`);
      ctx.fillStyle = energy; ctx.fillRect(chamberX, energyTop, chamberW, chamberY + chamberH - energyTop);
      ctx.strokeStyle = `${color}52`; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(chamberX, energyTop); ctx.lineTo(chamberX + chamberW, energyTop); ctx.stroke();

      const reflection = ctx.createLinearGradient(chamberX, 0, chamberX + chamberW * .22, 0);
      reflection.addColorStop(0, "#fff2db00"); reflection.addColorStop(.44, "#fff4ea2e"); reflection.addColorStop(1, "#fff2db00");
      ctx.fillStyle = reflection; ctx.fillRect(chamberX, chamberY + 7, chamberW * .22, chamberH - 14);
      this.drawSiloElectrons(ctx, type, chamberX, chamberY, chamberW, chamberH, intakeY, fill, entries);
      if (clear) this.drawSiloPurge(ctx, clear, color, chamberX, chamberY, chamberW, chamberH);
      ctx.restore();

      // Jauge verticale, plaque technique et boulons d'armature.
      const gaugeX = isCyan ? x + siloWidth - 10 : x + 5;
      const gaugeHeight = chamberH - 16;
      const gaugeTop = chamberY + 8 + gaugeHeight * (1 - gauge);
      ctx.fillStyle = "#150f10"; ctx.fillRect(gaugeX, chamberY + 8, 5, gaugeHeight);
      ctx.fillStyle = color; ctx.fillRect(gaugeX, gaugeTop, 5, gaugeHeight * gauge);
      ctx.fillStyle = "#261714b0";
      for (let tick = 1; tick < 8; tick++) ctx.fillRect(gaugeX, chamberY + 8 + gaugeHeight * tick / 8, 5, 1.5);
      if (accepting) {
        ctx.globalAlpha = intakePulse;
        ctx.fillStyle = "#ffe8c9"; ctx.fillRect(gaugeX - 1, gaugeTop - 2, 6, 4);
        ctx.globalAlpha = 1;
      }
      ctx.save(); ctx.translate(x + siloWidth / 2, top + 22);
      ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.lineJoin = "round"; ctx.lineCap = "round";
      ctx.beginPath();
      if (isCyan) {
        ctx.moveTo(-6, -3); ctx.lineTo(0, 3); ctx.lineTo(6, -3);
      } else {
        ctx.moveTo(0, -6); ctx.lineTo(6, 0); ctx.lineTo(0, 6); ctx.lineTo(-6, 0); ctx.closePath();
      }
      ctx.stroke(); ctx.restore();
      [[x + 12, top + 15], [x + siloWidth - 12, top + 15], [x + 12, bottom - 16], [x + siloWidth - 12, bottom - 16]].forEach(([boltX, boltY]) => {
        ctx.fillStyle = "#bb8b63"; ctx.strokeStyle = "#3e2d27"; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(boltX, boltY, 3, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = "#e8bb90"; ctx.fillRect(boltX - 1.7, boltY - .5, 3.4, 1);
      });

      ctx.restore();
    });
  }
  drawSiloElectrons(ctx, type, x, y, width, height, intakeY, fill, starts) {
    if (!fill) return;

    const color = CORE_COLORS[type];
    const reduceMotion = this.reducedMotion.matches;
    const clock = reduceMotion ? 0 : this.siloClock;
    const radius = Math.max(2.5, Math.min(3.8, width * .045));
    const padding = radius * 2 + 2;
    const intakeX = type === "cyan" ? x + width - padding : x + padding;
    const phaseOffset = type === "cyan" ? .2 : 1.6;

    for (let index = 0; index < fill; index++) {
      const age = clock - (starts[index] ?? -1);
      if (!reduceMotion && age < 0) continue;
      const phaseX = phaseOffset + index * 2.4 + clock * (.78 + index % 5 * .13);
      const phaseY = phaseOffset + index * 1.9 + clock * (.45 + index % 7 * .07);
      const roamX = x + width / 2 + (width / 2 - padding) * (.78 * Math.cos(phaseX) + .2 * Math.sin(phaseY));
      const roamY = y + height / 2 + (height / 2 - padding) * Math.sin(phaseY);
      const entry = reduceMotion ? 1 : Math.min(1, age / .55);
      const progress = entry * (2 - entry);
      const px = intakeX + (roamX - intakeX) * progress;
      const py = intakeY + (roamY - intakeY) * progress;

      ctx.fillStyle = `${color}40`;
      ctx.beginPath(); ctx.arc(px, py, radius * 1.8, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(px, py, radius, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#fff4db";
      ctx.beginPath(); ctx.arc(px, py, radius * .46, 0, Math.PI * 2); ctx.fill();
    }
  }
  drawSiloPurge(ctx, clear, color, x, y, width, height) {
    const age = this.siloClock - clear.releaseAt;
    ctx.save();
    if (age < 0) {
      const charge = 1 + age / SILO_CHARGE_SECONDS;
      ctx.globalAlpha = .25 + charge * .65;
      ctx.strokeStyle = "#ffcf87"; ctx.lineWidth = 2 + charge * 3;
      this.roundRect(ctx, x + 2, y + 2, width - 4, height - 4, 12); ctx.stroke();
    } else if (!this.reducedMotion.matches) {
      const phase = Math.min(1, age / SILO_PURGE_EFFECT_SECONDS);
      const sweepY = y + height * (1 - phase);
      const sweep = ctx.createLinearGradient(0, sweepY - 34, 0, sweepY + 34);
      sweep.addColorStop(0, `${color}00`); sweep.addColorStop(.5, "#ffefd1e8"); sweep.addColorStop(1, `${color}00`);
      ctx.globalAlpha = 1 - phase * .62;
      ctx.fillStyle = sweep; ctx.fillRect(x, sweepY - 34, width, 68);
    }
    ctx.restore();
  }
  drawPurgeBonuses(ctx) {
    SILO_TYPES.forEach((type) => {
      const clear = this.siloClears[type];
      if (!clear || this.siloClock < clear.releaseAt) return;
      const { chamberX, chamberY, chamberW, chamberH } = this.siloLayout(type);
      const x = chamberX + chamberW / 2;
      const y = chamberY + chamberH / 2;
      const age = this.siloClock - clear.releaseAt;
      ctx.save();
      ctx.font = "800 14px Orbitron";
      const width = Math.min(chamberW - 8, ctx.measureText(clear.label).width + 16);
      ctx.globalAlpha = this.reducedMotion.matches ? 1 : Math.min(1, (SILO_PURGE_EFFECT_SECONDS - age) * 4);
      this.drawPointsBadge(ctx, clear.label, x, y, width, "#ffce82");
      ctx.restore();
    });
  }
  drawDeposits(ctx) {
    const reduceMotion = this.reducedMotion.matches;
    const labels = [];
    for (let index = this.depositEffects.length - 1; index >= 0; index--) {
      const effect = this.depositEffects[index];
      const age = this.siloClock - effect.start;
      const color = CORE_COLORS[effect.type];
      const x = effect.x * this.width;
      const y = effect.y * this.height;

      if (!reduceMotion && age < SILO_ENTRY_SECONDS) {
        const { hatchX, intakeY } = this.siloLayout(effect.type);
        const progress = age / SILO_ENTRY_SECONDS;
        const pull = progress * progress * (3 - 2 * progress);
        const px = x + (hatchX - x) * pull;
        const py = y + (intakeY - y) * pull - Math.sin(Math.PI * pull) * 15;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate((effect.type === "cyan" ? -1 : 1) * pull * .48);
        ctx.globalAlpha = 1 - Math.pow(progress, 4);
        this.drawCoreSprite(ctx, effect.type, this.coreRadius * (1 - pull * .76));
        ctx.restore();
      }

      ctx.save();
      ctx.font = `800 ${this.width <= 600 ? 12 : 14}px Orbitron`;
      const width = ctx.measureText(effect.label).width + 16;
      const labelX = Math.max(width / 2 + 5, Math.min(this.width - width / 2 - 5, x));
      const rise = reduceMotion ? 0 : age * 32;
      const labelY = Math.max(this.arenaTop + 16, y - this.coreRadius - 11 - rise);
      const overlaps = labels.some((label) => Math.abs(label.x - labelX) < (label.width + width) / 2 + 3 && Math.abs(label.y - labelY) < 26);
      if (!overlaps) {
        ctx.globalAlpha = reduceMotion ? 1 : Math.min(1, (POINTS_EFFECT_SECONDS - age) * 4);
        this.drawPointsBadge(ctx, effect.label, labelX, labelY, width, color);
        labels.push({ x: labelX, y: labelY, width });
      }
      ctx.restore();
    }
  }
  drawPointsBadge(ctx, label, x, y, width, color) {
    ctx.fillStyle = "#211917f5"; ctx.strokeStyle = color; ctx.lineWidth = 1.25;
    this.roundRect(ctx, x - width / 2, y - 12, width, 24, 6); ctx.fill(); ctx.stroke();
    ctx.fillStyle = "#fff1dc"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(label, x, y, width - 10);
  }
  roundRect(ctx, x, y, width, height, radius) { ctx.beginPath(); ctx.moveTo(x+radius,y); ctx.arcTo(x+width,y,x+width,y+height,radius); ctx.arcTo(x+width,y+height,x,y+height,radius); ctx.arcTo(x,y+height,x,y,radius); ctx.arcTo(x,y,x+width,y,radius); ctx.closePath(); }
  drawCoreSprite(ctx, type, radius) {
    const size = radius * 2.42;
    const sprite = this.coreSprites[type];
    if (sprite?.complete && sprite.naturalWidth) {
      ctx.drawImage(sprite, -size / 2, -size / 2, size, size);
    } else {
      ctx.fillStyle = "#28201e"; ctx.strokeStyle = CORE_COLORS[type];
      ctx.beginPath(); ctx.arc(0, 0, radius, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
  }
  drawCore(ctx, core) {
    const { type, radius } = core;
    const color = CORE_COLORS[type];
    const remaining = Math.max(0, core.remaining / core.maxFuse);
    const urgency = 1 - remaining;
    const critical = remaining < .28;
    const animate = !this.reducedMotion.matches && this.mode === "running";
    const step = core.phase;
    const sway = animate ? Math.sin(step) : 0;
    const lift = core.dragging ? 4 : 0;
    const squash = 1 + sway * (critical ? .08 : .035);
    ctx.save();
    ctx.translate(core.x, core.y);

    ctx.fillStyle = "#0006";
    ctx.beginPath(); ctx.ellipse(0, radius * .9, radius * .75, radius * .19, 0, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = core.dragging ? 3.5 : 2.5;
    ctx.strokeStyle = "#120d0caa";
    ctx.beginPath(); ctx.arc(0, 0, radius + 7, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = critical ? "#ff9263" : color;
    ctx.lineCap = "round";
    ctx.beginPath(); ctx.arc(0, 0, radius + 7, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * remaining); ctx.stroke();

    ctx.save();
    ctx.translate(0, sway * radius * .07 - lift);
    ctx.rotate(sway * (critical ? .14 : .075));
    ctx.scale(squash, 1 / squash);
    this.drawCoreSprite(ctx, type, radius);

    const racer = this.workshop.equipment.shell === "racer";
    const fuseX = radius * (racer ? .33 : CORE_FUSE_X[type]);
    const fuseY = -radius * (racer ? 1.12 : 1.05);
    const spark = animate ? (1 + Math.sin(step * 2.2)) / 2 : .5;
    const sparkSize = 1.4 + urgency * 2 + spark;
    ctx.fillStyle = critical ? "#ff9d59" : "#ffdb8d";
    ctx.beginPath(); ctx.arc(fuseX, fuseY, sparkSize, 0, Math.PI * 2); ctx.fill();
    if (critical) {
      ctx.strokeStyle = "#ffe5a8"; ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(fuseX - 3, fuseY - 4); ctx.lineTo(fuseX - 5, fuseY - 8 - spark * 2);
      ctx.moveTo(fuseX + 4, fuseY - 3); ctx.lineTo(fuseX + 7 + spark * 2, fuseY - 6);
      ctx.stroke();
    }
    ctx.restore();

    if (critical) {
      const badgeY = radius + 10;
      ctx.fillStyle = "#261913"; this.roundRect(ctx, -12, badgeY - 8, 24, 16, 5); ctx.fill();
      ctx.fillStyle = "#ffedd4"; ctx.font = "700 11px Orbitron"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(Math.ceil(core.remaining / 1000), 0, badgeY);
    }
    if (core.id === this.keyboardId) {
      ctx.strokeStyle = "#fff1dc"; ctx.lineWidth = 1; ctx.setLineDash([3, 4]);
      ctx.beginPath(); ctx.arc(0, 0, radius + 11, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.restore();
  }
  drawParticles(ctx) {
    if (this.blastWaves.length && !this.reducedMotion.matches) {
      ctx.save();
      this.blastWaves.forEach(({ x, y, color, life, radius }) => {
        const strength = life / .8;
        const size = radius * (1 - strength);
        ctx.globalAlpha = strength * .7;
        ctx.strokeStyle = color; ctx.lineWidth = 1.5 + strength * 3;
        ctx.beginPath(); ctx.arc(x, y, size + 8, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = "#ffdaa0"; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.arc(x, y, size * .72 + 4, 0, Math.PI * 2); ctx.stroke();
      });
      ctx.restore();
    }
    this.particles.forEach((particle) => {
      const { x, y, size, color, pulse } = particle;
      ctx.save();
      ctx.globalAlpha = Math.max(0, particle.life / particle.maxLife);
      ctx.fillStyle = color; ctx.shadowColor = color; ctx.shadowBlur = pulse ? 5 : 10;
      ctx.beginPath();
      if (pulse) {
        ctx.moveTo(x, y - size); ctx.lineTo(x + size * .7, y);
        ctx.lineTo(x, y + size); ctx.lineTo(x - size * .7, y); ctx.closePath();
      } else ctx.arc(x, y, size, 0, Math.PI * 2);
      ctx.fill(); ctx.restore();
    });
  }
}

if (typeof module !== "undefined" && module.exports) module.exports = { difficultyFor, zoneForX };
function configureCyberCoreShell() {
  window.ArcadeGameShell?.configure?.({
    pause: () => window.cyberCoreSorter?.pause(),
    resume: () => window.cyberCoreSorter?.resume(),
  });
}

if (typeof window !== "undefined") {
  window.addEventListener("arcade:shell-ready", configureCyberCoreShell);
  window.addEventListener("DOMContentLoaded", () => {
    window.cyberCoreSorter = new CyberCoreSorter();
    configureCyberCoreShell();
  });
}
