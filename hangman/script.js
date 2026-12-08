// ──────────────────────────────────────────────────────────
//  HANGMAN – ONLINE 2P (MQTT WebSockets) & LOCAL 2P ENGINE
// ──────────────────────────────────────────────────────────

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const MAX_MISTAKES = 9;

const MQTT_BROKERS = [
  "wss://broker.emqx.io:8084/mqtt",
  "wss://broker.hivemq.com:8884/mqtt"
];
const ROOM_TOPIC_PREFIX = "hangman-cyber-v1/room/";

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
let soundEnabled = true;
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
  helloInterval: null,
  msgCounter: 0,
  seenMsgIds: new Set()
};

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
//  Web Audio API – Procedural Sound Synthesizer
// ──────────────────────────────────────────────────────────
let audioCtx = null;

function getAudioContext() {
  if (!audioCtx) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (AudioContextClass) {
      audioCtx = new AudioContextClass();
    }
  }
  if (audioCtx && audioCtx.state === "suspended") {
    audioCtx.resume();
  }
  return audioCtx;
}

function playSound(type) {
  if (!soundEnabled) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;

    if (type === "click") {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(600, now);
      osc.frequency.exponentialRampToValueAtTime(800, now + 0.035);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.linearRampToValueAtTime(0.001, now + 0.035);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.04);
    } else if (type === "correct") {
      [523.25, 659.25, 783.99].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(freq, now + i * 0.035);
        gain.gain.setValueAtTime(0.09, now + i * 0.035);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + i * 0.035);
        osc.stop(now + 0.26);
      });
    } else if (type === "wrong") {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(150, now);
      osc.frequency.linearRampToValueAtTime(100, now + 0.16);
      gain.gain.setValueAtTime(0.12, now);
      gain.gain.linearRampToValueAtTime(0.001, now + 0.16);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.16);
    } else if (type === "hint") {
      [587.33, 739.99, 880, 1174.66].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + idx * 0.05);
        gain.gain.setValueAtTime(0.1, now + idx * 0.05);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.05 + 0.18);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.05);
        osc.stop(now + idx * 0.05 + 0.2);
      });
    } else if (type === "win") {
      const notes = [
        { f: 523.25, d: 0.1, t: 0 },
        { f: 659.25, d: 0.1, t: 0.1 },
        { f: 783.99, d: 0.1, t: 0.2 },
        { f: 1046.5, d: 0.35, t: 0.3 }
      ];
      notes.forEach((n) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(n.f, now + n.t);
        gain.gain.setValueAtTime(0.15, now + n.t);
        gain.gain.exponentialRampToValueAtTime(0.001, now + n.t + n.d);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + n.t);
        osc.stop(now + n.t + n.d + 0.02);
      });
    } else if (type === "lose") {
      [220, 207.65, 196, 185].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(freq, now + idx * 0.12);
        gain.gain.setValueAtTime(0.1, now + idx * 0.12);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.12 + 0.18);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.12);
        osc.stop(now + idx * 0.12 + 0.2);
      });
    }
  } catch (e) {
    console.warn("Audio error:", e);
  }
}

function toggleSound() {
  soundEnabled = !soundEnabled;
  try {
    localStorage.setItem("wisielec_sound", soundEnabled ? "1" : "0");
  } catch (_) {}
  updateSoundButton();
  if (soundEnabled) {
    getAudioContext();
    playSound("click");
  }
}

function updateSoundButton() {
  const btn = document.getElementById("btn-sound");
  const icon = document.getElementById("sound-icon");
  if (btn) {
    if (icon) icon.textContent = soundEnabled ? "🔊" : "🔇";
    btn.classList.toggle("muted", !soundEnabled);
    btn.setAttribute(
      "title",
      soundEnabled ? "Sound enabled (Click to mute)" : "Sound muted (Click to unmute)"
    );
  }
}

function loadSoundPreference() {
  try {
    const soundSaved = localStorage.getItem("wisielec_sound");
    if (soundSaved !== null) {
      soundEnabled = soundSaved === "1";
    }
  } catch (_) {}
  updateSoundButton();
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
function generateRoomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 5; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

function makeSenderId() {
  return "hm_" + Math.random().toString(36).slice(2, 10) + "_" + Date.now().toString(36);
}

function nextMsgId() {
  net.msgCounter += 1;
  return `${net.senderId}_${net.msgCounter}`;
}

function sendNet(payload) {
  if (net.client && net.client.connected && net.topic) {
    try {
      const envelope = {
        ...payload,
        senderId: net.senderId,
        msgId: nextMsgId()
      };
      net.client.publish(net.topic, JSON.stringify(envelope), { qos: 1 });
    } catch (err) {
      console.error("Failed to send network message:", err);
    }
  }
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
  net.msgCounter = 0;
  net.seenMsgIds.clear();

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

function connectMqttWithFallback(brokerIdx, roomTopic, onReady, onFail) {
  if (typeof mqtt === "undefined") {
    onFail("mqtt-missing");
    return;
  }
  if (brokerIdx >= MQTT_BROKERS.length) {
    onFail("all-brokers-failed");
    return;
  }

  const brokerUrl = MQTT_BROKERS[brokerIdx];
  const senderId = net.senderId;
  let settled = false;

  const client = mqtt.connect(brokerUrl, {
    clientId: senderId,
    clean: true,
    connectTimeout: 6000,
    reconnectPeriod: 3000,
    keepalive: 25,
    will: {
      topic: roomTopic,
      payload: JSON.stringify({ type: "LEAVE", senderId, msgId: "will_" + senderId }),
      qos: 1,
      retain: false
    }
  });

  net.client = client;

  const guard = setTimeout(() => {
    if (!settled) {
      settled = true;
      try {
        client.end(true);
      } catch (_) {}
      if (net.client === client) net.client = null;
      connectMqttWithFallback(brokerIdx + 1, roomTopic, onReady, onFail);
    }
  }, 6500);

  client.on("connect", () => {
    if (net.client !== client) return;
    client.subscribe(roomTopic, { qos: 1 }, (err) => {
      if (settled) return;
      clearTimeout(guard);
      settled = true;
      if (err) {
        try {
          client.end(true);
        } catch (_) {}
        if (net.client === client) net.client = null;
        connectMqttWithFallback(brokerIdx + 1, roomTopic, onReady, onFail);
        return;
      }
      onReady(client);
    });
  });

  client.on("message", (topic, message) => {
    if (net.client !== client || topic !== roomTopic) return;
    let msg;
    try {
      msg = JSON.parse(message.toString());
    } catch (_) {
      return;
    }
    if (!msg || typeof msg !== "object") return;
    if (msg.senderId === net.senderId) return;
    if (msg.msgId) {
      if (net.seenMsgIds.has(msg.msgId)) return;
      net.seenMsgIds.add(msg.msgId);
      if (net.seenMsgIds.size > 300) {
        const first = net.seenMsgIds.values().next().value;
        net.seenMsgIds.delete(first);
      }
    }
    handleNetMessage(msg);
  });

  client.on("error", () => {
    if (!settled) {
      clearTimeout(guard);
      settled = true;
      try {
        client.end(true);
      } catch (_) {}
      if (net.client === client) net.client = null;
      connectMqttWithFallback(brokerIdx + 1, roomTopic, onReady, onFail);
    }
  });
}

function createOnlineRoom() {
  getAudioContext();
  playSound("click");
  cleanupOnlineSession(false);

  const nameInput = document.getElementById("online-name-input");
  const hostName = (nameInput.value || "").trim().slice(0, 16) || "Player 1";

  const code = generateRoomCode();
  net.roomCode = code;
  net.topic = ROOM_TOPIC_PREFIX + code;
  net.senderId = makeSenderId();
  net.isHost = true;
  net.myPlayerIdx = 0;

  const createBtn = document.getElementById("btn-create-room");
  createBtn.disabled = true;
  createBtn.querySelector("span").textContent = "CONNECTING...";
  setOnlineStatus("Connecting to online server...");

  connectMqttWithFallback(
    0,
    net.topic,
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
      cleanupOnlineSession(false);
      setOnlineStatus("Could not connect to server. Check your internet connection.", "error");
    }
  );
}

function joinOnlineRoom() {
  getAudioContext();
  playSound("click");

  const codeInput = document.getElementById("join-code-input");
  const code = (codeInput.value || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (code.length !== 5) {
    pulseError(codeInput);
    playSound("wrong");
    setOnlineStatus("Enter a valid 5-character room code.", "error");
    return;
  }

  cleanupOnlineSession(false);

  const nameInput = document.getElementById("online-name-input");
  const guestName = (nameInput.value || "").trim().slice(0, 16) || "Player 2";

  net.roomCode = code;
  net.topic = ROOM_TOPIC_PREFIX + code;
  net.senderId = makeSenderId();
  net.isHost = false;
  net.myPlayerIdx = 1;

  const joinBtn = document.getElementById("btn-join-room");
  joinBtn.disabled = true;
  joinBtn.querySelector("span").textContent = "JOINING...";
  setOnlineStatus(`Connecting to room ${code}...`);

  connectMqttWithFallback(
    0,
    net.topic,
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
      setOnlineStatus("Could not connect to server. Check your internet connection.", "error");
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
    const guestName = (typeof msg.name === "string" ? msg.name.trim().slice(0, 16) : "") || "Player 2";
    const hostName = match.names[0] || "Player 1";

    sendNet({
      type: "START_MATCH",
      names: [hostName, guestName],
      scores: [0, 0],
      round: 1,
      setterIdx: 0,
      target: net.peerSenderId
    });

    beginOnlineMatch([hostName, guestName], [0, 0], 1, 0);
    return;
  }

  if (msg.type === "START_MATCH" && !net.isHost) {
    if (msg.target && msg.target !== net.senderId) return;
    if (net.joinTimeout) {
      clearTimeout(net.joinTimeout);
      net.joinTimeout = null;
    }
    if (net.helloInterval) {
      clearInterval(net.helloInterval);
      net.helloInterval = null;
    }
    net.peerSenderId = msg.senderId;
    beginOnlineMatch(
      Array.isArray(msg.names) ? msg.names : ["Player 1", "Player 2"],
      Array.isArray(msg.scores) ? msg.scores : [0, 0],
      msg.round || 1,
      msg.setterIdx || 0
    );
    return;
  }

  if (!net.inMatch) return;

  if (msg.type === "WORD_SET") {
    if (msg.round !== match.round) return;
    const cleanWord = sanitizeWord(msg.word);
    if (!cleanWord) return;
    const cleanCat = sanitizeCategory(msg.category);
    startRoundPlay(cleanWord, cleanCat);
    return;
  }

  if (msg.type === "GUESS") {
    if (msg.round !== match.round || match.phase !== "PLAYING") return;
    const letter = typeof msg.letter === "string" ? msg.letter.toUpperCase() : "";
    if (!ALPHABET.includes(letter)) return;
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
    net.connected = false;
    document.getElementById("disconnect-banner").classList.remove("hidden");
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
function beginOnlineMatch(names, scores, round, setterIdx) {
  net.inMatch = true;
  match.mode = "online";
  match.names = [names[0] || "Player 1", names[1] || "Player 2"];
  match.scores = [scores[0] || 0, scores[1] || 0];
  match.round = round || 1;
  match.setterIdx = setterIdx === 1 ? 1 : 0;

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
  getAudioContext();
  playSound("click");
  cleanupOnlineSession(false);

  const p1 = (document.getElementById("local-p1-input").value || "").trim().slice(0, 16) || "Player 1";
  const p2 = (document.getElementById("local-p2-input").value || "").trim().slice(0, 16) || "Player 2";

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
  stopConfetti();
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
  const catInput = document.getElementById("kategoria-input");
  const catCounter = document.getElementById("cat-counter");
  const wordInput = document.getElementById("haslo-input");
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

function sanitizeCategory(raw) {
  if (typeof raw !== "string") return "";
  return raw.trim().replace(/\s+/g, " ").slice(0, 32);
}

function sanitizeWord(raw) {
  if (typeof raw !== "string") return "";
  const word = raw.trim().replace(/\s+/g, " ").toUpperCase().slice(0, 32);
  const letterCount = (word.match(/[A-Z]/g) || []).length;
  return letterCount >= 2 ? word : "";
}

function submitSecretWord() {
  getAudioContext();
  if (match.phase !== "SET_WORD") return;

  const catInput = document.getElementById("kategoria-input");
  const wordInput = document.getElementById("haslo-input");
  const category = sanitizeCategory(catInput ? catInput.value : "");
  const word = sanitizeWord(wordInput ? wordInput.value : "");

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

  stopConfetti();

  // Reset hangman SVG pieces
  for (let i = 0; i <= 8; i++) {
    const p = document.getElementById("p" + i);
    if (p) {
      p.classList.remove("show");
      p.style.visibility = "hidden";
    }
  }

  match.hiddenWord = Array.from(match.secretWord).map((c) => {
    if (ALPHABET.includes(c)) return "_";
    return c;
  });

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
  const container = document.getElementById("rozw");
  if (!container) return;

  container.innerHTML = "";

  const words = match.secretWord.split(" ");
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

      if (ALPHABET.includes(charExpected)) {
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
  const klaw = document.getElementById("klawiatura");
  if (!klaw) return;
  klaw.innerHTML = "";
  klaw.classList.toggle("locked", !isLocalGuesser());

  ALPHABET.split("").forEach((letter) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "key-btn";
    btn.id = "key-" + letter;
    btn.textContent = letter;
    btn.setAttribute("aria-label", "Letter " + letter);
    btn.onclick = () => {
      if (!isLocalGuesser()) return;
      getAudioContext();
      handleLocalGuess(letter, false);
    };
    klaw.appendChild(btn);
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
  const chars = Array.from(match.secretWord);

  if (chars.includes(letter)) {
    if (keyBtn) keyBtn.classList.add("correct");
    if (!isHint) playSound("correct");

    for (let i = 0; i < chars.length; i++) {
      if (chars[i] === letter) {
        match.hiddenWord[i] = letter;
      }
    }

    renderWord(true);

    if (!match.hiddenWord.includes("_")) {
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

  getAudioContext();

  const unrevealed = [];
  for (let i = 0; i < match.secretWord.length; i++) {
    const l = match.secretWord[i];
    if (ALPHABET.includes(l) && match.hiddenWord[i] === "_" && !unrevealed.includes(l)) {
      unrevealed.push(l);
    }
  }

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
  const val = document.getElementById("licznik-bledow");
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

  const klaw = document.getElementById("klawiatura");
  klaw.classList.remove("locked");

  const localWon = match.mode === "local" ? guesserWon : winnerIdx === net.myPlayerIdx;
  const color = localWon ? "var(--neon-emerald)" : "var(--neon-crimson)";
  const emoji = localWon ? "🏆" : "💀";
  const winnerName = match.names[winnerIdx];
  const msg = guesserWon ? `${winnerName} GUESSED IT!` : `${winnerName} SCORES!`;

  if (localWon) {
    playSound("win");
    startConfetti();
  } else {
    playSound("lose");
  }

  if (!guesserWon) {
    revealFullWordOnLoss();
  }

  klaw.innerHTML = "";

  const card = document.createElement("div");
  card.className = `wynik-card ${localWon ? "win" : "lose"}`;

  const emojiEl = document.createElement("div");
  emojiEl.className = "wynik-emoji";
  emojiEl.textContent = emoji;

  const msgEl = document.createElement("div");
  msgEl.className = "wynik-msg";
  msgEl.style.color = color;
  msgEl.textContent = msg;

  const wordEl = document.createElement("div");
  wordEl.className = "wynik-haslo";
  wordEl.textContent = match.secretWord;

  const actionsEl = document.createElement("div");
  actionsEl.className = "wynik-actions";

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
  klaw.appendChild(card);
}

function revealFullWordOnLoss() {
  const container = document.getElementById("rozw");
  if (!container) return;

  const boxes = container.querySelectorAll(".letter-box");
  let charIdx = 0;
  const letterChars = Array.from(match.secretWord).filter((c) => ALPHABET.includes(c));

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
  stopConfetti();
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
  if (ALPHABET.includes(key)) {
    getAudioContext();
    handleLocalGuess(key, false);
  } else if (e.key === "1") {
    useHint();
  }
});

// ──────────────────────────────────────────────────────────
//  Lightweight Confetti Engine (Cyber Palette)
// ──────────────────────────────────────────────────────────
let confettiActive = false;
let confettiAnimId = null;
const particles = [];
const CONFETTI_COLORS = ["#00F0FF", "#9D4EDD", "#00FF9D", "#FF2A5F", "#FFB800", "#FFFFFF"];

function startConfetti() {
  const canvas = document.getElementById("confetti-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  particles.length = 0;

  for (let i = 0; i < 90; i++) {
    particles.push({
      x: canvas.width / 2 + (Math.random() - 0.5) * 200,
      y: canvas.height * 0.4 + (Math.random() - 0.5) * 100,
      vx: (Math.random() - 0.5) * 12,
      vy: (Math.random() - 0.8) * 14,
      size: Math.random() * 7 + 4,
      color: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)],
      rotation: Math.random() * 360,
      rotSpeed: (Math.random() - 0.5) * 10,
      opacity: 1
    });
  }

  confettiActive = true;

  function render() {
    if (!confettiActive) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    let alive = 0;
    particles.forEach((p) => {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.32;
      p.vx *= 0.98;
      p.rotation += p.rotSpeed;
      if (p.y > canvas.height * 0.6) p.opacity -= 0.018;

      if (p.opacity > 0 && p.y < canvas.height + 40) {
        alive++;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate((p.rotation * Math.PI) / 180);
        ctx.globalAlpha = Math.max(0, p.opacity);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6);
        ctx.restore();
      }
    });

    if (alive > 0 && confettiActive) {
      confettiAnimId = requestAnimationFrame(render);
    } else {
      stopConfetti();
    }
  }

  if (confettiAnimId) cancelAnimationFrame(confettiAnimId);
  render();
}

function stopConfetti() {
  confettiActive = false;
  if (confettiAnimId) {
    cancelAnimationFrame(confettiAnimId);
    confettiAnimId = null;
  }
  const canvas = document.getElementById("confetti-canvas");
  if (canvas) {
    const ctx = canvas.getContext("2d");
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
}

window.addEventListener("resize", () => {
  const canvas = document.getElementById("confetti-canvas");
  if (canvas && confettiActive) {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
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
  loadSoundPreference();

  // Wire up category & secret word inputs
  const catInput = document.getElementById("kategoria-input");
  const catCounter = document.getElementById("cat-counter");
  const wordInput = document.getElementById("haslo-input");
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
  const roomFromUrl = (params.get("room") || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (roomFromUrl) {
    selectMode("online");
    selectOnlineTab("join");
    if (joinCodeInput) joinCodeInput.value = roomFromUrl;
    setOnlineStatus(`Invited to room ${roomFromUrl}. Enter your name and click Join!`, "success");
  }
});
