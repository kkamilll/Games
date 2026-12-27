"use strict";

// Hangman interface: lobby, rounds and online sync. The rules are in logic.js.

const ROOM_TOPIC_PREFIX = "hangman-game-v2/room/";
const ROOM_CODE_LENGTH = 5;
const OFFLINE_MESSAGE = "Could not connect to server. Check your internet connection.";

// ──────────────────────────────────────────────────────────
//  Match & Round State
// ──────────────────────────────────────────────────────────
let match = {
  mode: "online", // "online" | "local"
  names: ["Player 1", "Player 2"],
  scores: [0, 0],
  round: 1,
  setterIdx: 0, // 0 or 1; guesserIdx is 1 - setterIdx
  phase: "LOBBY", // "LOBBY" | "SET_WORD" | "WAITING_WORD" | "PLAYING" | "ROUND_OVER"
  secretWord: "",
  secretCategory: "",
  hiddenWord: [],
  guessedLetters: new Set(),
  mistakes: 0,
  hintUsed: false
};

let selectedMode = "online";
let selectedOnlineTab = "create";
let pendingConfirmAction = "exit";

// Online Network State
let net = {
  client: null,
  topic: "",
  senderId: "",
  peerSenderId: "",
  isHost: false,
  myPlayerIdx: 0,
  roomCode: "",
  connected: false,
  inMatch: false,
  joinTimeout: null,
  helloInterval: null
};

function cleanName(raw, fallback) {
  return cleanText(raw).slice(0, 16).trim() || fallback;
}

function getGuesserIdx() {
  return match.setterIdx === 0 ? 1 : 0;
}

function isLocalSetter() {
  if (match.mode === "local") return true;
  return net.myPlayerIdx === match.setterIdx;
}

function isLocalGuesser() {
  if (match.mode === "local") return true;
  return net.myPlayerIdx === getGuesserIdx();
}

// ──────────────────────────────────────────────────────────
//  Sound & Confetti
// ──────────────────────────────────────────────────────────
const sound = new SoundPlayer("hangman_muted");

const confetti = new Confetti(
  document.getElementById("confetti-canvas"),
  ["#00F0FF", "#9D4EDD", "#00FF9D", "#FF2A5F", "#FFB800", "#FFFFFF"]
);

const SOUNDS = {
  click: [{ freq: [600, 800], length: 0.035, wave: "sine", volume: 0.08 }],
  correct: arpeggio([523.25, 659.25, 783.99], 0.035, { length: 0.2, volume: 0.09 }),
  wrong: [{ freq: [150, 100], length: 0.16, wave: "sawtooth", volume: 0.12 }],
  hint: arpeggio([587.33, 739.99, 880, 1174.66], 0.05, { length: 0.18, wave: "sine" }),
  win: arpeggio([523.25, 659.25, 783.99, 1046.5], 0.1, { length: 0.3, volume: 0.15 }),
  lose: arpeggio([220, 207.65, 196, 185], 0.12, { length: 0.18, wave: "sawtooth" })
};

function playSound(name) {
  sound.play(SOUNDS[name]);
}

function toggleSound() {
  sound.toggle();
  updateSoundButton();
  playSound("click");
}

function updateSoundButton() {
  const btn = document.getElementById("btn-sound");
  document.getElementById("sound-icon").textContent = sound.muted ? "🔇" : "🔊";
  btn.classList.toggle("muted", sound.muted);
  btn.title = sound.muted ? "Sound muted (Click to unmute)" : "Sound enabled (Click to mute)";
}

// ──────────────────────────────────────────────────────────
//  Lobby UI & Mode Selection
// ──────────────────────────────────────────────────────────
function selectMode(mode) {
  selectedMode = mode;
  playSound("click");
  if (mode !== "online" && net.client && !net.inMatch) {
    cleanupOnlineSession(false);
  }
  document.getElementById("mode-online-btn").classList.toggle("active", mode === "online");
  document.getElementById("mode-local-btn").classList.toggle("active", mode === "local");
  document.getElementById("panel-online").classList.toggle("hidden", mode !== "online");
  document.getElementById("panel-local").classList.toggle("hidden", mode !== "local");
}

function selectOnlineTab(tab) {
  selectedOnlineTab = tab;
  playSound("click");
  if (net.client && !net.inMatch) {
    cleanupOnlineSession(false);
  }
  document.getElementById("tab-create").classList.toggle("active", tab === "create");
  document.getElementById("tab-join").classList.toggle("active", tab === "join");
  document.getElementById("online-create-view").classList.toggle("hidden", tab !== "create");
  document.getElementById("online-join-view").classList.toggle("hidden", tab !== "join");
  setOnlineStatus("");
}

function setOnlineStatus(msg, type = "") {
  const el = document.getElementById("online-status");
  if (!el) return;
  if (!msg) {
    el.classList.add("hidden");
    el.textContent = "";
    el.className = "online-status hidden";
    return;
  }
  el.textContent = msg;
  el.className = `online-status ${type}`.trim();
}

// ──────────────────────────────────────────────────────────
//  MQTT Online Networking
// ──────────────────────────────────────────────────────────

function sendNet(payload) {
  publishToRoom(net.client, net.topic, net.senderId, payload);
}

function cleanupOnlineSession(notifyPeer = true) {
  if (net.joinTimeout) {
    clearTimeout(net.joinTimeout);
    net.joinTimeout = null;
  }
  if (net.helloInterval) {
    clearInterval(net.helloInterval);
    net.helloInterval = null;
  }
  if (notifyPeer && net.client && net.client.connected && net.topic && net.inMatch) {
    sendNet({ type: "LEAVE" });
  }
  if (net.client) {
    const oldClient = net.client;
    net.client = null;
    try {
      oldClient.end(true);
    } catch (_) {}
  }
  net.topic = "";
  net.senderId = "";
  net.peerSenderId = "";
  net.connected = false;
  net.inMatch = false;
  net.roomCode = "";
  net.isHost = false;
  net.myPlayerIdx = 0;

  const waitBox = document.getElementById("room-waiting-box");
  const createBtn = document.getElementById("btn-create-room");
  const subtabs = document.getElementById("online-subtabs");
  const joinBtn = document.getElementById("btn-join-room");

  if (waitBox) waitBox.classList.add("hidden");
  if (createBtn) {
    createBtn.classList.remove("hidden");
    createBtn.disabled = false;
    createBtn.querySelector("span").textContent = "CREATE ROOM";
  }
  if (subtabs) subtabs.classList.remove("hidden");
  if (joinBtn) {
    joinBtn.disabled = false;
    joinBtn.querySelector("span").textContent = "JOIN ROOM";
  }
  setOnlineStatus("");
}

function openConnection(brokerIdx, onReady, onFail) {
  net.client = connectToRoom({
    brokerIdx,
    topic: net.topic,
    senderId: net.senderId,
    isCurrent: (client) => net.client === client,
    onReady,
    onFail,
    onMessage: handleNetMessage,
    onConnectionLost: () => {
      if (net.inMatch) showDisconnected("⚠️ Connection lost.");
    }
  });
}

function showDisconnected(text) {
  net.connected = false;
  if (net.client) {
    const oldClient = net.client;
    net.client = null;
    oldClient.end(true);
  }
  document.getElementById("disconnect-text").textContent = text;
  document.getElementById("disconnect-banner").classList.remove("hidden");
}

function createOnlineRoom(brokerIdx = 0) {
  if (brokerIdx === 0) playSound("click");
  cleanupOnlineSession(false);

  if (!isOnlineAvailable()) {
    setOnlineStatus(OFFLINE_MESSAGE, "error");
    return;
  }

  const hostName = cleanName(document.getElementById("online-name-input").value, "Player 1");
  const code = createRoomCode(ROOM_CODE_LENGTH, brokerIdx);
  net.roomCode = code;
  net.topic = ROOM_TOPIC_PREFIX + code;
  net.senderId = createSenderId("hm");
  net.isHost = true;
  net.myPlayerIdx = 0;

  const createBtn = document.getElementById("btn-create-room");
  createBtn.disabled = true;
  createBtn.querySelector("span").textContent = "CONNECTING...";
  setOnlineStatus("Connecting to online server...");

  openConnection(
    brokerIdx,
    () => {
      net.connected = true;
      match.names[0] = hostName;
      document.getElementById("room-code-display").textContent = code;
      document.getElementById("room-waiting-box").classList.remove("hidden");
      createBtn.classList.add("hidden");
      document.getElementById("online-subtabs").classList.add("hidden");
      setOnlineStatus("Room ready! Share the code or invite link.", "success");
    },
    () => {
      if (brokerIdx + 1 < MQTT_BROKERS.length) {
        createOnlineRoom(brokerIdx + 1);
        return;
      }
      cleanupOnlineSession(false);
      setOnlineStatus(OFFLINE_MESSAGE, "error");
    }
  );
}

function joinOnlineRoom() {
  playSound("click");

  const codeInput = document.getElementById("join-code-input");
  const code = normalizeRoomCode(codeInput.value);
  const brokerIdx = getRoomBroker(code, ROOM_CODE_LENGTH);
  if (brokerIdx === -1) {
    pulseError(codeInput);
    playSound("wrong");
    setOnlineStatus("Enter a valid room code.", "error");
    return;
  }

  cleanupOnlineSession(false);

  if (!isOnlineAvailable()) {
    setOnlineStatus(OFFLINE_MESSAGE, "error");
    return;
  }

  const guestName = cleanName(document.getElementById("online-name-input").value, "Player 2");

  net.roomCode = code;
  net.topic = ROOM_TOPIC_PREFIX + code;
  net.senderId = createSenderId("hm");
  net.isHost = false;
  net.myPlayerIdx = 1;

  const joinBtn = document.getElementById("btn-join-room");
  joinBtn.disabled = true;
  joinBtn.querySelector("span").textContent = "JOINING...";
  setOnlineStatus(`Connecting to room ${code}...`);

  openConnection(
    brokerIdx,
    () => {
      net.connected = true;
      const sendHello = () => sendNet({ type: "HELLO", name: guestName });
      sendHello();
      net.helloInterval = setInterval(sendHello, 1200);

      net.joinTimeout = setTimeout(() => {
        if (!net.inMatch) {
          cleanupOnlineSession(false);
          setOnlineStatus(`Room ${code} not found or host is offline.`, "error");
        }
      }, 10000);
    },
    () => {
      cleanupOnlineSession(false);
      setOnlineStatus(OFFLINE_MESSAGE, "error");
    }
  );
}

function cancelOnlineLobby() {
  playSound("click");
  cleanupOnlineSession(false);
}

function handleNetMessage(msg) {
  if (msg.type === "HELLO" && net.isHost && !net.inMatch) {
    net.peerSenderId = msg.senderId;
    const guestName = cleanName(msg.name, "Player 2");
    const hostName = match.names[0] || "Player 1";

    sendNet({
      type: "START_MATCH",
      names: [hostName, guestName],
      target: net.peerSenderId
    });

    beginOnlineMatch([hostName, guestName]);
    return;
  }

  if (msg.type === "START_MATCH" && !net.isHost && !net.inMatch) {
    if (msg.target !== net.senderId) return;
    if (net.joinTimeout) {
      clearTimeout(net.joinTimeout);
      net.joinTimeout = null;
    }
    if (net.helloInterval) {
      clearInterval(net.helloInterval);
      net.helloInterval = null;
    }
    net.peerSenderId = msg.senderId;
    beginOnlineMatch([cleanName(msg.names?.[0], "Player 1"), cleanName(msg.names?.[1], "Player 2")]);
    return;
  }

  // From here on, only the opponent may change the match
  if (!net.inMatch || msg.senderId !== net.peerSenderId) return;

  if (msg.type === "WORD_SET") {
    if (msg.round !== match.round || match.phase !== "WAITING_WORD") return;
    const cleanWord = sanitizeWord(msg.word);
    if (!cleanWord) return;
    const cleanCat = cleanText(msg.category);
    startRoundPlay(cleanWord, cleanCat);
    return;
  }

  if (msg.type === "GUESS") {
    if (msg.round !== match.round || match.phase !== "PLAYING" || isLocalGuesser()) return;
    const letter = msg.letter;
    if (!isLetter(letter)) return;
    if (msg.isHint) {
      match.hintUsed = true;
      updateHintButton();
      showHintToast(letter);
      playSound("hint");
    }
    applyGuess(letter, Boolean(msg.isHint));
    return;
  }

  if (msg.type === "NEXT_ROUND") {
    const incomingRound = Number(msg.round) || match.round + 1;
    if (incomingRound <= match.round) return;
    if (Array.isArray(msg.scores) && msg.scores.length === 2) {
      match.scores = [Number(msg.scores[0]) || 0, Number(msg.scores[1]) || 0];
    }
    match.round = incomingRound;
    match.setterIdx = msg.setterIdx === 1 ? 1 : 0;
    enterWordSetupPhase();
    return;
  }

  if (msg.type === "RESET_MATCH") {
    match.scores = [0, 0];
    match.round = 1;
    match.setterIdx = 0;
    enterWordSetupPhase();
    return;
  }

  if (msg.type === "LEAVE") {
    showDisconnected("⚠️ Opponent disconnected from the room.");
  }
}

// ──────────────────────────────────────────────────────────
//  Clipboard Helpers (Room Code & Invite Link)
// ──────────────────────────────────────────────────────────
function copyRoomCode() {
  playSound("click");
  if (!net.roomCode) return;
  const btn = document.getElementById("btn-copy-code");
  copyTextToClipboard(net.roomCode).then((ok) => {
    if (ok && btn) {
      btn.textContent = "COPIED!";
      setTimeout(() => {
        btn.textContent = "COPY";
      }, 1800);
    }
  });
}

function copyInviteLink() {
  playSound("click");
  if (!net.roomCode) return;
  const baseUrl = window.location.href.split("?")[0].split("#")[0];
  const url = `${baseUrl}?room=${net.roomCode}`;
  const btn = document.getElementById("btn-copy-invite");
  copyTextToClipboard(url).then((ok) => {
    if (ok && btn) {
      btn.textContent = "✓ INVITE LINK COPIED!";
      setTimeout(() => {
        btn.textContent = "🔗 COPY INVITE LINK";
      }, 2000);
    }
  });
}

async function copyTextToClipboard(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (_) {}

  try {
    const temp = document.createElement("textarea");
    temp.value = text;
    temp.setAttribute("readonly", "");
    temp.style.position = "fixed";
    temp.style.opacity = "0";
    document.body.appendChild(temp);
    temp.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(temp);
    return ok;
  } catch (_) {
    return false;
  }
}

function clearUrlParams() {
  try {
    if (window.location.search || window.location.hash) {
      window.history.replaceState({}, "", window.location.pathname);
    }
  } catch (_) {}
}

// ──────────────────────────────────────────────────────────
//  Match Starters (Online & Local)
// ──────────────────────────────────────────────────────────
function beginOnlineMatch(names) {
  net.inMatch = true;
  match.mode = "online";
  match.names = names;
  match.scores = [0, 0];
  match.round = 1;
  match.setterIdx = 0;

  clearUrlParams();
  document.getElementById("disconnect-banner").classList.add("hidden");

  const pill = document.getElementById("online-room-pill");
  if (pill) {
    pill.textContent = `🌐 ${net.roomCode}`;
    pill.classList.remove("hidden");
  }

  document.getElementById("lobby-overlay").classList.add("hidden");
  document.getElementById("game").classList.remove("hidden");
  playSound("correct");
  enterWordSetupPhase();
}

function startLocalMatch() {
  playSound("click");
  cleanupOnlineSession(false);

  const p1 = cleanName(document.getElementById("local-p1-input").value, "Player 1");
  const p2 = cleanName(document.getElementById("local-p2-input").value, "Player 2");

  match.mode = "local";
  match.names = [p1, p2];
  match.scores = [0, 0];
  match.round = 1;
  match.setterIdx = 0;

  document.getElementById("disconnect-banner").classList.add("hidden");
  document.getElementById("online-room-pill").classList.add("hidden");
  document.getElementById("lobby-overlay").classList.add("hidden");
  document.getElementById("game").classList.remove("hidden");

  enterWordSetupPhase();
}

// ──────────────────────────────────────────────────────────
//  Phase 1: Word & Category Setup
// ──────────────────────────────────────────────────────────
function enterWordSetupPhase() {
  confetti.stop();
  match.secretWord = "";
  match.secretCategory = "";
  match.hiddenWord = [];
  match.guessedLetters.clear();
  match.mistakes = 0;
  if (endRoundTimerId) {
    clearTimeout(endRoundTimerId);
    endRoundTimerId = null;
  }
  match.hintUsed = false;

  updateMistakesUI();
  updateHintButton();

  document.getElementById("phase-playing").classList.add("hidden");

  const setterName = match.names[match.setterIdx];
  const guesserName = match.names[getGuesserIdx()];

  if (isLocalSetter()) {
    match.phase = "SET_WORD";
    document.getElementById("phase-waiting-word").classList.add("hidden");
    document.getElementById("phase-set-word").classList.remove("hidden");

    document.getElementById("setter-heading").textContent =
      match.mode === "local" ? `${setterName.toUpperCase()}: SET WORD` : "YOUR TURN TO SET WORD";
    document.getElementById("setter-subtext").textContent =
      `${guesserName} will try to guess your word (don't let them peek!).`;

    resetWordInputs();
  } else {
    match.phase = "WAITING_WORD";
    document.getElementById("phase-set-word").classList.add("hidden");
    document.getElementById("phase-waiting-word").classList.remove("hidden");

    document.getElementById("waiting-heading").textContent = `WAITING FOR ${setterName.toUpperCase()}...`;
    document.getElementById("waiting-subtext").textContent =
      `${setterName} is choosing a category and secret word for Round ${match.round}.`;
  }

  updateScoreboardUI();
}

function resetWordInputs() {
  const catInput = document.getElementById("category-input");
  const catCounter = document.getElementById("cat-counter");
  const wordInput = document.getElementById("word-input");
  const wordCounter = document.getElementById("char-counter");

  if (catInput && catCounter) {
    catInput.value = "";
    catCounter.textContent = "0/32";
  }
  if (wordInput && wordCounter) {
    wordInput.value = "";
    wordCounter.textContent = "0/32";
  }
  if (catInput) {
    setTimeout(() => catInput.focus(), 80);
  }
}

function submitSecretWord() {
  if (match.phase !== "SET_WORD") return;

  const catInput = document.getElementById("category-input");
  const wordInput = document.getElementById("word-input");
  const category = cleanText(catInput.value);
  const word = sanitizeWord(wordInput.value);

  if (!word) {
    pulseError(wordInput);
    playSound("wrong");
    if (wordInput) wordInput.focus();
    return;
  }

  playSound("click");

  if (match.mode === "online") {
    sendNet({
      type: "WORD_SET",
      round: match.round,
      word,
      category
    });
  }

  startRoundPlay(word, category);
}

function pulseError(el) {
  if (!el) return;
  el.classList.add("shake-error");
  setTimeout(() => el.classList.remove("shake-error"), 500);
}

// ──────────────────────────────────────────────────────────
//  Phase 2: Active Gameplay
// ──────────────────────────────────────────────────────────
function startRoundPlay(word, category) {
  match.secretWord = word;
  match.secretCategory = category || "";
  match.mistakes = 0;
  if (endRoundTimerId) {
    clearTimeout(endRoundTimerId);
    endRoundTimerId = null;
  }
  match.hintUsed = false;
  match.guessedLetters.clear();
  match.phase = "PLAYING";

  confetti.stop();

  // Reset hangman SVG pieces
  for (let i = 0; i <= 8; i++) {
    const p = document.getElementById("p" + i);
    if (p) {
      p.classList.remove("show");
      p.style.visibility = "hidden";
    }
  }

  match.hiddenWord = hideWord(match.secretWord);

  document.getElementById("phase-set-word").classList.add("hidden");
  document.getElementById("phase-waiting-word").classList.add("hidden");
  document.getElementById("phase-playing").classList.remove("hidden");

  updateScoreboardUI();
  updateCategoryUI();
  updateSpectateUI();
  updateMistakesUI();
  updateHintButton();
  renderWord(false);
  renderKeyboard();
}

function updateScoreboardUI() {
  const guesserIdx = getGuesserIdx();

  document.getElementById("name-p0").textContent = match.names[0];
  document.getElementById("name-p1").textContent = match.names[1];
  document.getElementById("pts-p0").textContent = match.scores[0];
  document.getElementById("pts-p1").textContent = match.scores[1];
  document.getElementById("round-badge").textContent = `ROUND ${match.round}`;

  document.getElementById("role-p0").textContent = match.setterIdx === 0 ? "✏️" : "🔍";
  document.getElementById("role-p1").textContent = match.setterIdx === 1 ? "✏️" : "🔍";

  const activeIdx = match.phase === "PLAYING" ? guesserIdx : match.setterIdx;
  document.getElementById("score-p0").classList.toggle("active-turn", activeIdx === 0);
  document.getElementById("score-p1").classList.toggle("active-turn", activeIdx === 1);

  const turnBanner = document.getElementById("turn-banner");
  if (match.phase === "PLAYING") {
    turnBanner.textContent = `${match.names[guesserIdx]} guessing`;
  } else if (match.phase === "ROUND_OVER") {
    turnBanner.textContent = "Round finished";
  } else {
    turnBanner.textContent = `${match.names[match.setterIdx]} setting word`;
  }
}

function updateCategoryUI() {
  const badge = document.getElementById("category-badge");
  const valueEl = document.getElementById("category-value");
  if (!badge || !valueEl) return;

  if (match.secretCategory) {
    valueEl.textContent = match.secretCategory;
    badge.classList.remove("hidden");
  } else {
    valueEl.textContent = "";
    badge.classList.add("hidden");
  }
}

function updateSpectateUI() {
  const banner = document.getElementById("spectate-banner");
  const text = document.getElementById("spectate-text");
  if (!banner || !text) return;

  if (match.mode === "online" && !isLocalGuesser()) {
    const guesserName = match.names[getGuesserIdx()];
    text.textContent = `👀 Watching ${guesserName} guess • Word: ${match.secretWord}`;
    banner.classList.remove("hidden");
  } else {
    banner.classList.add("hidden");
    text.textContent = "";
  }
}

// ──────────────────────────────────────────────────────────
//  Word Tiles Board & Keyboard
// ──────────────────────────────────────────────────────────
function renderWord(animate = false) {
  const container = document.getElementById("word-board");
  if (!container) return;

  container.innerHTML = "";

  const words = match.secretWord.split(" ").map((word) => Array.from(word));
  const maxWordLen = words.reduce((max, w) => Math.max(max, w.length), 0);
  container.classList.toggle("compact", maxWordLen >= 8 && maxWordLen < 13);
  container.classList.toggle("ultra-compact", maxWordLen >= 13);

  let globalCharIndex = 0;

  words.forEach((word) => {
    const wordGroup = document.createElement("div");
    wordGroup.className = "word-group";

    for (let i = 0; i < word.length; i++) {
      const charExpected = word[i];
      const charHidden = match.hiddenWord[globalCharIndex];

      const box = document.createElement("div");
      box.className = "letter-box";

      if (isLetter(charExpected)) {
        if (charHidden !== "_") {
          box.textContent = charHidden;
          box.classList.add("revealed");
          if (animate) box.classList.add("pop");
        } else {
          box.textContent = "";
        }
      } else {
        box.textContent = charExpected;
        box.classList.add("symbol");
      }

      wordGroup.appendChild(box);
      globalCharIndex++;
    }

    container.appendChild(wordGroup);
    globalCharIndex++;
  });
}

function renderKeyboard() {
  const keyboard = document.getElementById("keyboard");
  if (!keyboard) return;
  keyboard.innerHTML = "";
  keyboard.classList.toggle("locked", !isLocalGuesser());

  ALPHABET.split("").forEach((letter) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "key-btn";
    btn.id = "key-" + letter;
    btn.textContent = letter;
    btn.setAttribute("aria-label", "Letter " + letter);
    btn.onclick = () => {
      if (!isLocalGuesser()) return;
      handleLocalGuess(letter, false);
    };
    keyboard.appendChild(btn);
  });
}

function handleLocalGuess(letter, isHint = false) {
  if (match.phase !== "PLAYING" || !isLocalGuesser()) return;
  if (match.guessedLetters.has(letter)) return;

  if (match.mode === "online") {
    sendNet({
      type: "GUESS",
      round: match.round,
      letter,
      isHint
    });
  }

  applyGuess(letter, isHint);
}

let endRoundTimerId = null;

function applyGuess(letter, isHint = false) {
  if (match.phase !== "PLAYING") return;
  if (match.guessedLetters.has(letter)) return;
  match.guessedLetters.add(letter);

  const keyBtn = document.getElementById("key-" + letter);

  if (revealLetter(match.secretWord, match.hiddenWord, letter)) {
    if (keyBtn) keyBtn.classList.add("correct");
    if (!isHint) playSound("correct");

    renderWord(true);

    if (isSolved(match.hiddenWord)) {
      match.phase = "ROUND_OVER";
      if (endRoundTimerId) clearTimeout(endRoundTimerId);
      endRoundTimerId = setTimeout(() => {
        endRoundTimerId = null;
        if (match.phase === "ROUND_OVER") endRound(true);
      }, 350);
    }
  } else {
    if (keyBtn) keyBtn.classList.add("wrong");
    playSound("wrong");

    showHangmanPart(match.mistakes);
    match.mistakes++;
    updateMistakesUI();

    if (match.mistakes >= MAX_MISTAKES) {
      match.phase = "ROUND_OVER";
      if (endRoundTimerId) clearTimeout(endRoundTimerId);
      endRoundTimerId = setTimeout(() => {
        endRoundTimerId = null;
        if (match.phase === "ROUND_OVER") endRound(false);
      }, 450);
    }
  }
}

// ──────────────────────────────────────────────────────────
//  Hint System
// ──────────────────────────────────────────────────────────
function useHint() {
  if (match.phase !== "PLAYING" || match.hintUsed || !isLocalGuesser()) return;

  const unrevealed = getHintLetters(match.secretWord, match.hiddenWord);
  if (unrevealed.length === 0) return;

  const hintLetter = unrevealed[Math.floor(Math.random() * unrevealed.length)];

  match.hintUsed = true;
  playSound("hint");
  updateHintButton();
  showHintToast(hintLetter);

  handleLocalGuess(hintLetter, true);
}

function showHintToast(letter) {
  const hintStatus = document.getElementById("hint-status");
  if (hintStatus) {
    hintStatus.textContent = `💡 ${letter}`;
    hintStatus.classList.add("show");
    setTimeout(() => hintStatus.classList.remove("show"), 2400);
  }
}

function updateHintButton() {
  const btn = document.getElementById("btn-hint");
  if (!btn) return;
  const canUse = match.phase === "PLAYING" && !match.hintUsed && isLocalGuesser();
  btn.classList.toggle("disabled", !canUse);
  btn.innerHTML = match.hintUsed
    ? `<span>💡</span><span class="hint-count">0</span>`
    : `<span>💡</span><span class="hint-count">1</span>`;
}

// ──────────────────────────────────────────────────────────
//  UI Updates for Mistakes
// ──────────────────────────────────────────────────────────
function updateMistakesUI() {
  const val = document.getElementById("mistake-count");
  if (val) val.textContent = match.mistakes;

  const percent = (match.mistakes / MAX_MISTAKES) * 100;
  const bar = document.getElementById("progress-bar");
  if (bar) {
    bar.style.width = percent + "%";
    if (match.mistakes <= 3) {
      bar.style.background = "var(--neon-emerald)";
      bar.style.boxShadow = "0 0 8px var(--neon-emerald)";
    } else if (match.mistakes <= 6) {
      bar.style.background = "var(--neon-amber)";
      bar.style.boxShadow = "0 0 8px var(--neon-amber)";
    } else {
      bar.style.background = "var(--neon-crimson)";
      bar.style.boxShadow = "0 0 8px var(--neon-crimson)";
    }
  }

  if (val) {
    if (match.mistakes <= 3) val.style.color = "var(--neon-emerald)";
    else if (match.mistakes <= 6) val.style.color = "var(--neon-amber)";
    else val.style.color = "var(--neon-crimson)";
  }
}

function showHangmanPart(nr) {
  const p = document.getElementById("p" + nr);
  if (p) {
    p.style.visibility = "visible";
    p.classList.add("show");
  }
}

// ──────────────────────────────────────────────────────────
//  End Round & Swap Turns
// ──────────────────────────────────────────────────────────
function endRound(guesserWon) {
  const guesserIdx = getGuesserIdx();
  const winnerIdx = guesserWon ? guesserIdx : match.setterIdx;
  match.scores[winnerIdx] += 1;

  updateScoreboardUI();
  updateHintButton();

  const keyboard = document.getElementById("keyboard");
  keyboard.classList.remove("locked");

  const localWon = match.mode === "local" ? guesserWon : winnerIdx === net.myPlayerIdx;
  const color = localWon ? "var(--neon-emerald)" : "var(--neon-crimson)";
  const emoji = localWon ? "🏆" : "💀";
  const winnerName = match.names[winnerIdx];
  const msg = guesserWon ? `${winnerName} GUESSED IT!` : `${winnerName} SCORES!`;

  if (localWon) {
    playSound("win");
    confetti.start();
  } else {
    playSound("lose");
  }

  if (!guesserWon) {
    revealFullWordOnLoss();
  }

  keyboard.innerHTML = "";

  const card = document.createElement("div");
  card.className = `result-card ${localWon ? "win" : "lose"}`;

  const emojiEl = document.createElement("div");
  emojiEl.className = "result-emoji";
  emojiEl.textContent = emoji;

  const msgEl = document.createElement("div");
  msgEl.className = "result-msg";
  msgEl.style.color = color;
  msgEl.textContent = msg;

  const wordEl = document.createElement("div");
  wordEl.className = "result-word";
  wordEl.textContent = match.secretWord;

  const actionsEl = document.createElement("div");
  actionsEl.className = "result-actions";

  const nextBtn = document.createElement("button");
  nextBtn.type = "button";
  nextBtn.className = "btn-action primary";
  nextBtn.textContent = "NEXT ROUND (SWAP ROLES)";
  nextBtn.onclick = startNextRound;

  actionsEl.appendChild(nextBtn);
  card.appendChild(emojiEl);
  card.appendChild(msgEl);
  card.appendChild(wordEl);
  card.appendChild(actionsEl);
  keyboard.appendChild(card);
}

function revealFullWordOnLoss() {
  const container = document.getElementById("word-board");
  if (!container) return;

  const boxes = container.querySelectorAll(".letter-box");
  let charIdx = 0;
  const letterChars = Array.from(match.secretWord).filter(isLetter);

  boxes.forEach((box) => {
    if (!box.classList.contains("symbol")) {
      if (!box.classList.contains("revealed")) {
        box.textContent = letterChars[charIdx] || "";
        box.classList.add("revealed", "missed");
      }
      charIdx++;
    }
  });
}

function startNextRound() {
  playSound("click");
  const nextRound = match.round + 1;
  const nextSetterIdx = match.setterIdx === 0 ? 1 : 0;

  match.round = nextRound;
  match.setterIdx = nextSetterIdx;

  if (match.mode === "online" && net.connected) {
    sendNet({
      type: "NEXT_ROUND",
      round: nextRound,
      setterIdx: nextSetterIdx,
      scores: [...match.scores]
    });
  }

  enterWordSetupPhase();
}

// ──────────────────────────────────────────────────────────
//  Reset Match & Exit Confirm Modals
// ──────────────────────────────────────────────────────────
function openConfirmModal(action, icon, title, text, confirmLabel) {
  pendingConfirmAction = action;
  playSound("click");
  document.getElementById("confirm-icon").textContent = icon;
  document.getElementById("confirm-title").textContent = title;
  document.getElementById("confirm-text").textContent = text;
  document.getElementById("confirm-ok-btn").textContent = confirmLabel;
  document.getElementById("confirm-overlay").classList.remove("hidden");
}

function promptRestartMatch() {
  const desc =
    match.mode === "online"
      ? "Reset scores to 0 – 0 and restart Round 1 for both players?"
      : "Reset scores to 0 – 0 and start fresh from Round 1?";
  openConfirmModal("restart", "🔄", "Reset match?", desc, "Reset");
}

function promptExitGame() {
  const desc =
    match.mode === "online"
      ? "Leave the online room and return to the main menu?"
      : "Return to the main menu? Current scores will be lost.";
  openConfirmModal("exit", "🚪", "Exit to menu?", desc, "Exit");
}

function closeConfirmModal() {
  playSound("click");
  document.getElementById("confirm-overlay").classList.add("hidden");
}

function closeConfirmOnBg(e) {
  if (e.target === document.getElementById("confirm-overlay")) {
    closeConfirmModal();
  }
}

function confirmModalAction() {
  closeConfirmModal();
  if (pendingConfirmAction === "restart") {
    resetCurrentMatch();
  } else {
    exitToLobby();
  }
}

function resetCurrentMatch() {
  match.scores = [0, 0];
  match.round = 1;
  match.setterIdx = 0;

  if (match.mode === "online" && net.connected) {
    sendNet({ type: "RESET_MATCH", setterIdx: 0 });
  }

  enterWordSetupPhase();
}

function exitToLobby() {
  if (endRoundTimerId) {
    clearTimeout(endRoundTimerId);
    endRoundTimerId = null;
  }
  confetti.stop();
  match.phase = "LOBBY";
  if (match.mode === "online" || net.client) {
    cleanupOnlineSession(true);
  }
  document.getElementById("confirm-overlay").classList.add("hidden");
  document.getElementById("disconnect-banner").classList.add("hidden");
  document.getElementById("game").classList.add("hidden");
  document.getElementById("lobby-overlay").classList.remove("hidden");
}

// ──────────────────────────────────────────────────────────
//  Physical Keyboard
// ──────────────────────────────────────────────────────────
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;

  const confirmOverlay = document.getElementById("confirm-overlay");
  if (confirmOverlay && !confirmOverlay.classList.contains("hidden")) {
    if (e.key === "Escape") closeConfirmModal();
    return;
  }

  if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
  if (match.phase !== "PLAYING" || !isLocalGuesser()) return;

  const key = e.key.toUpperCase();
  if (isLetter(key)) {
    handleLocalGuess(key, false);
  } else if (e.key === "1") {
    useHint();
  }
});

window.addEventListener("beforeunload", () => {
  if (net.client && net.client.connected && net.inMatch) {
    sendNet({ type: "LEAVE" });
  }
});

// ──────────────────────────────────────────────────────────
//  Bootstrap
// ──────────────────────────────────────────────────────────
window.addEventListener("DOMContentLoaded", () => {
  updateSoundButton();

  // Wire up category & secret word inputs
  const catInput = document.getElementById("category-input");
  const catCounter = document.getElementById("cat-counter");
  const wordInput = document.getElementById("word-input");
  const wordCounter = document.getElementById("char-counter");

  if (catInput && catCounter) {
    catInput.addEventListener("input", () => {
      catCounter.textContent = `${catInput.value.length}/32`;
    });
    catInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        if (wordInput) wordInput.focus();
      }
    });
  }

  if (wordInput && wordCounter) {
    wordInput.addEventListener("input", () => {
      wordCounter.textContent = `${wordInput.value.length}/32`;
    });
    wordInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        submitSecretWord();
      }
    });
  }

  // Enter in join code joins room
  const joinCodeInput = document.getElementById("join-code-input");
  if (joinCodeInput) {
    joinCodeInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") joinOnlineRoom();
    });
  }

  // Auto-open Join Room if opened via invite link (?room=XXXXX)
  const params = new URLSearchParams(window.location.search);
  const roomFromUrl = normalizeRoomCode(params.get("room"));
  if (roomFromUrl) {
    selectMode("online");
    selectOnlineTab("join");
    if (joinCodeInput) joinCodeInput.value = roomFromUrl;
    setOnlineStatus(`Invited to room ${roomFromUrl}. Enter your name and click Join!`, "success");
  }
});

