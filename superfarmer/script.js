'use strict';

// Super Farmer interface: lobby, turns, rendering and online sync. The rules are in logic.js.

// =============================================================================
//  SOUND & CONFETTI
// =============================================================================

const sound = new SoundPlayer('farmer_sound_muted');

const SOUNDS = {
  click: [{ freq: 800, length: 0.04, wave: 'sine', volume: 0.05 }],
  roll: arpeggio([150, 210, 165, 195, 180], 0.09, { length: 0.06, volume: 0.12 }),
  gain: arpeggio([523.25, 659.25, 783.99, 1046.5], 0.07, { length: 0.24, wave: 'sine', volume: 0.14 }),
  trade: arpeggio([987.77, 1318.51], 0.08, { length: 0.18, volume: 0.16 }),
  wolf: [{ freq: [220, 65], length: 0.6, wave: 'sawtooth', volume: 0.18 }],
  fox: [{ freq: [400, 700, 300], length: 0.35, volume: 0.16 }],
  victory: [
    [523.25, 659.25, 783.99],
    [587.33, 698.46, 880],
    [659.25, 783.99, 987.77],
    [783.99, 987.77, 1318.51, 1567.98],
  ].flatMap((chord, i) => chord.map(freq => ({ freq, at: i * 0.21, length: 0.65, volume: 0.11 }))),
};

function playSound(name) {
  sound.play(SOUNDS[name]);
}

const confetti = new Confetti(
  document.getElementById('confettiCanvas'),
  ['#facc15', '#22c55e', '#3b82f6', '#ef4444', '#a855f7', '#f97316']
);

// =============================================================================
//  GAME STATE
// =============================================================================

let matchCounter = 0;

let state = {
  matchId: 0,
  mode: '2p',
  names: ['Player 1', 'Player 2'],
  herd: null,
  farms: [null, null],
  currentPlayer: 0,
  phase: 'BEFORE_ROLL',  // 'BEFORE_ROLL' | 'AFTER_ROLL'
  showAllTrades: false,
  gameOver: false,
  rolling: false,
};

let selectedMode = '2p';
let selectedOnlineTab = 'create';

// =============================================================================
//  ONLINE MULTIPLAYER (MQTT over WebSockets — Works on 4G/Wi-Fi & Static Hosts)
// =============================================================================

const ROOM_TOPIC_PREFIX = 'superfarmer-game-v3/room/';
const ROOM_CODE_LENGTH = 5;
const OFFLINE_MESSAGE = 'Could not connect to online server. Please try again.';

let net = {
  client: null,
  topic: '',
  senderId: '',
  peerSenderId: '',
  isHost: false,
  myPlayerIdx: 0,
  roomCode: '',
  connected: false,
  inMatch: false,
  disconnectedMidGame: false,
  joinTimeout: null,
  helloInterval: null,
  startingPlayerNext: 0,
};

function isMyTurn() {
  if (state.mode === 'ai') return state.currentPlayer === 0;
  if (state.mode === 'online') return net.connected && state.currentPlayer === net.myPlayerIdx;
  return true;
}

function setOnlineStatus(msg, type = '') {
  const el = document.getElementById('onlineStatus');
  if (!el) return;
  if (!msg) {
    el.style.display = 'none';
    el.textContent = '';
    el.className = 'online-status';
    return;
  }
  el.style.display = 'block';
  el.textContent = msg;
  el.className = `online-status ${type}`.trim();
}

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
    sendNet({ type: 'LEAVE' });
  }
  if (net.client) {
    const oldClient = net.client;
    net.client = null;
    try { oldClient.end(true); } catch (_) {}
  }
  net.topic = '';
  net.senderId = '';
  net.peerSenderId = '';
  net.connected = false;
  net.inMatch = false;
  net.disconnectedMidGame = false;
  net.roomCode = '';
  net.isHost = false;
  net.myPlayerIdx = 0;

  // Reset lobby UI elements
  const waitBox = document.getElementById('roomWaitingBox');
  const createBtn = document.getElementById('btnCreateRoom');
  const tabs = document.getElementById('onlineTabs');
  const joinBtn = document.getElementById('btnJoinRoom');
  if (waitBox) waitBox.style.display = 'none';
  if (createBtn) { createBtn.style.display = 'block'; createBtn.disabled = false; createBtn.textContent = '🌐 CREATE ROOM'; }
  if (tabs) tabs.style.display = 'grid';
  if (joinBtn) { joinBtn.disabled = false; joinBtn.textContent = '🚀 JOIN ROOM'; }
  setOnlineStatus('');
}

function selectOnlineTab(tab) {
  selectedOnlineTab = tab;
  playSound('click');
  if (net.client) cleanupOnlineSession(false);

  document.getElementById('tabCreate').classList.toggle('active', tab === 'create');
  document.getElementById('tabJoin').classList.toggle('active', tab === 'join');
  document.getElementById('onlineCreateView').style.display = tab === 'create' ? 'flex' : 'none';
  document.getElementById('onlineJoinView').style.display = tab === 'join' ? 'flex' : 'none';
  setOnlineStatus('');
}

function cancelOnlineLobby() {
  playSound('click');
  cleanupOnlineSession(false);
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
    onConnectionLost: () => handlePeerDisconnect('⚠️ Connection lost.'),
  });
}

function createOnlineRoom(brokerIdx = 0) {
  if (brokerIdx === 0) playSound('click');

  cleanupOnlineSession(false);
  if (!isOnlineAvailable()) {
    setOnlineStatus(OFFLINE_MESSAGE, 'error');
    return;
  }

  const displayCode = createRoomCode(ROOM_CODE_LENGTH, brokerIdx);
  const roomTopic = ROOM_TOPIC_PREFIX + displayCode;

  net.isHost = true;
  net.myPlayerIdx = 0;
  net.roomCode = displayCode;
  net.topic = roomTopic;
  net.senderId = createSenderId('sf');

  const createBtn = document.getElementById('btnCreateRoom');
  createBtn.disabled = true;
  createBtn.textContent = '⏳ Creating room...';
  setOnlineStatus('Connecting to game server...');

  openConnection(
    brokerIdx,
    () => {
      setOnlineStatus('');
      document.getElementById('onlineTabs').style.display = 'none';
      createBtn.style.display = 'none';
      document.getElementById('roomCodeDisplay').textContent = displayCode;
      document.getElementById('roomWaitingBox').style.display = 'flex';
    },
    () => {
      if (brokerIdx + 1 < MQTT_BROKERS.length) {
        createOnlineRoom(brokerIdx + 1);
      } else {
        cleanupOnlineSession(false);
        setOnlineStatus(OFFLINE_MESSAGE, 'error');
      }
    }
  );
}

function joinOnlineRoom() {
  playSound('click');

  if (!isOnlineAvailable()) {
    setOnlineStatus(OFFLINE_MESSAGE, 'error');
    return;
  }

  const input = document.getElementById('joinRoomCodeInput');
  const rawCode = normalizeRoomCode(input.value);
  const brokerIdx = getRoomBroker(rawCode, ROOM_CODE_LENGTH);
  if (brokerIdx === -1) {
    setOnlineStatus('Please enter a valid room code.', 'error');
    input.focus();
    return;
  }

  cleanupOnlineSession(false);
  const roomTopic = ROOM_TOPIC_PREFIX + rawCode;

  net.isHost = false;
  net.myPlayerIdx = 1;
  net.roomCode = rawCode;
  net.topic = roomTopic;
  net.senderId = createSenderId('sf');

  const joinBtn = document.getElementById('btnJoinRoom');
  joinBtn.disabled = true;
  joinBtn.textContent = '⏳ Joining...';
  setOnlineStatus(`Connecting to room ${rawCode}...`);

  net.joinTimeout = setTimeout(() => {
    if (!net.inMatch) {
      cleanupOnlineSession(false);
      setOnlineStatus(`Room ${rawCode} not found. Make sure the host is waiting.`, 'error');
    }
  }, 12000);

  openConnection(
    brokerIdx,
    () => {
      const myName = document.getElementById('player1Name').value.trim() || 'Player 2';
      setOnlineStatus(`Connected to server — waiting for host of ${rawCode}...`);
      sendNet({ type: 'HELLO', name: myName });
      net.helloInterval = setInterval(() => {
        if (net.inMatch || !net.client) {
          clearInterval(net.helloInterval);
          net.helloInterval = null;
          return;
        }
        sendNet({ type: 'HELLO', name: myName });
      }, 1800);
    },
    () => {
      cleanupOnlineSession(false);
      setOnlineStatus(OFFLINE_MESSAGE, 'error');
    }
  );
}

function handlePeerDisconnect(reasonText) {
  if (state.mode !== 'online') return;
  if (!net.connected && !net.disconnectedMidGame) return;

  net.connected = false;
  net.disconnectedMidGame = true;
  if (net.client) {
    const oldClient = net.client;
    net.client = null;
    oldClient.end(true);
  }

  const pill = document.getElementById('onlineRoomPill');
  if (pill) {
    pill.textContent = '🔴 Disconnected';
    pill.classList.add('disconnected');
  }
  const banner = document.getElementById('disconnectBanner');
  const bannerText = document.getElementById('disconnectBannerText');
  if (banner && bannerText) {
    bannerText.textContent = reasonText;
    banner.style.display = 'flex';
  }
  log(reasonText, 'bad');
  updateTurnUI();
  setupExchangeUI();
}

function cleanName(raw, fallback) {
  return (typeof raw === 'string' ? raw.trim().slice(0, 16) : '') || fallback;
}

/** True when the message comes from the opponent during the opponent's turn. */
function isOpponentMove(msg) {
  return state.mode === 'online' && net.inMatch && !state.gameOver
    && msg.senderId === net.peerSenderId && state.currentPlayer !== net.myPlayerIdx;
}

function handleNetMessage(msg) {
  switch (msg.type) {
    case 'HELLO': {
      if (!net.isHost) return;
      if (net.inMatch && net.peerSenderId && net.peerSenderId !== msg.senderId) {
        sendNet({ type: 'ROOM_FULL', target: msg.senderId });
        return;
      }
      if (net.inMatch && net.peerSenderId === msg.senderId) {
        // Guest retried HELLO before receiving START_GAME — re-send START_GAME
        sendNet({
          type: 'START_GAME',
          names: state.names,
          startingPlayer: state.currentPlayer,
          target: msg.senderId,
        });
        return;
      }
      net.peerSenderId = msg.senderId;
      net.connected = true;
      net.inMatch = true;
      net.disconnectedMidGame = false;
      net.startingPlayerNext = 0;

      const hostName = document.getElementById('player1Name').value.trim() || 'Player 1';
      const guestName = cleanName(msg.name, 'Player 2');
      startOnlineMatch(hostName, guestName, 0);
      sendNet({
        type: 'START_GAME',
        names: [hostName, guestName],
        startingPlayer: 0,
        target: msg.senderId,
      });
      break;
    }

    case 'ROOM_FULL': {
      if (net.isHost || net.inMatch) return;
      if (msg.target && msg.target !== net.senderId) return;
      cleanupOnlineSession(false);
      setOnlineStatus('This room is already full.', 'error');
      break;
    }

    case 'START_GAME': {
      if (net.isHost) return;
      if (msg.target !== net.senderId) return;
      if (net.inMatch && msg.senderId !== net.peerSenderId) return;
      if (net.inMatch && !state.gameOver && !msg.isRematch) return;
      if (net.joinTimeout) {
        clearTimeout(net.joinTimeout);
        net.joinTimeout = null;
      }
      if (net.helloInterval) {
        clearInterval(net.helloInterval);
        net.helloInterval = null;
      }
      net.peerSenderId = msg.senderId;
      net.connected = true;
      net.inMatch = true;
      net.disconnectedMidGame = false;
      const p1 = cleanName(msg.names?.[0], 'Player 1');
      const p2 = cleanName(msg.names?.[1], 'Player 2');
      startOnlineMatch(p1, p2, msg.startingPlayer === 1 ? 1 : 0);
      break;
    }

    case 'ROLL': {
      if (!isOpponentMove(msg) || state.rolling || state.phase !== 'BEFORE_ROLL') return;
      if (!isValidRoll(msg.r1, msg.r2)) return;
      executeThrow(state.currentPlayer, msg.r1, msg.r2);
      break;
    }

    case 'TRADE': {
      const trade = findTrade(msg.fa, msg.ta);
      if (!isOpponentMove(msg) || !trade) return;
      flushPendingRoll();
      executeExchange(trade, true);
      break;
    }

    case 'END_TURN': {
      if (!isOpponentMove(msg)) return;
      flushPendingRoll();
      if (!state.gameOver) advanceTurn(true, parseStateSync(msg.stateSync));
      break;
    }

    case 'REMATCH_REQUEST': {
      if (!net.isHost || !net.connected) return;
      if (net.peerSenderId && msg.senderId !== net.peerSenderId) return;
      net.startingPlayerNext = net.startingPlayerNext === 0 ? 1 : 0;
      startOnlineMatch(state.names[0], state.names[1], net.startingPlayerNext);
      sendNet({
        type: 'START_GAME',
        names: [state.names[0], state.names[1]],
        startingPlayer: net.startingPlayerNext,
        target: net.peerSenderId,
        isRematch: true,
      });
      break;
    }

    case 'LEAVE': {
      if (!net.inMatch) return;
      if (net.peerSenderId && msg.senderId !== net.peerSenderId) return;
      handlePeerDisconnect('⚠️ Opponent left the game.');
      break;
    }
  }
}

function startOnlineMatch(name1, name2, startingPlayer = 0) {
  state = {
    matchId: ++matchCounter,
    mode: 'online',
    names: [name1, name2],
    herd: makeFarm(true),
    farms: [makeFarm(), makeFarm()],
    currentPlayer: startingPlayer,
    phase: 'BEFORE_ROLL',
    showAllTrades: false,
    gameOver: false,
    rolling: false,
  };

  // Clear invite ?room= param from URL bar cleanly without reloading
  if (window.history && window.history.replaceState && window.location.search.includes('room=')) {
    window.history.replaceState({}, document.title, window.location.pathname);
  }

  document.getElementById('confirmResetModal').style.display = 'none';
  document.getElementById('winnerScreen').style.display = 'none';
  document.getElementById('startScreen').style.display = 'none';
  document.getElementById('gameScreen').style.display = 'flex';
  document.getElementById('disconnectBanner').style.display = 'none';

  const pill = document.getElementById('onlineRoomPill');
  if (pill) {
    pill.textContent = `🟢 Online · ${net.roomCode}`;
    pill.classList.remove('disconnected');
    pill.style.display = 'inline-flex';
  }

  document.getElementById('p1Label').textContent = net.myPlayerIdx === 0 ? `${name1} (You)` : name1;
  document.getElementById('p2Label').textContent = net.myPlayerIdx === 1 ? `${name2} (You)` : name2;
  document.getElementById('p2Avatar').textContent = '🧑‍🌾';

  document.getElementById('diceResult').textContent = isMyTurn()
    ? 'Your turn — roll the dice!'
    : `Waiting for ${state.names[state.currentPlayer]} to roll...`;
  document.getElementById('diceSubText').textContent = '';
  document.getElementById('die1').querySelector('.die-face').textContent = '🎲';
  document.getElementById('die2').querySelector('.die-face').textContent = '🎲';
  document.getElementById('logContent').innerHTML = '';
  document.getElementById('toggleAllTradesBtn').textContent = 'Show all rates ▾';

  renderAll();
  log(`🌐 Online match started (Room ${net.roomCode}) — ${playerTag(startingPlayer)} goes first`, 'info');
}

function copyTextToClipboard(text, successMsg) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => {
      setOnlineStatus(successMsg, 'success');
    }).catch(() => {
      fallbackCopy(text, successMsg);
    });
  } else {
    fallbackCopy(text, successMsg);
  }
}

function fallbackCopy(text, successMsg) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
    setOnlineStatus(successMsg, 'success');
  } catch (_) {
    setOnlineStatus(`Copy manually: ${text}`, '');
  }
  document.body.removeChild(ta);
}

function copyRoomCode() {
  playSound('click');
  if (!net.roomCode) return;
  copyTextToClipboard(net.roomCode, `Room code "${net.roomCode}" copied!`);
}

function copyInviteLink() {
  playSound('click');
  if (!net.roomCode) return;
  const baseUrl = window.location.origin && window.location.origin !== 'null'
    ? `${window.location.origin}${window.location.pathname}`
    : window.location.href.split('?')[0];
  const inviteUrl = `${baseUrl}?room=${net.roomCode}`;
  copyTextToClipboard(inviteUrl, 'Invite link copied! Send it to your friend.');
}

// =============================================================================
//  START SCREEN & TOGGLES
// =============================================================================

function selectMode(mode) {
  if (selectedMode === 'online' && mode !== 'online') {
    cleanupOnlineSession(false);
  }
  selectedMode = mode;
  playSound('click');
  document.getElementById('mode2p').classList.toggle('selected', mode === '2p');
  document.getElementById('modeOnline').classList.toggle('selected', mode === 'online');
  document.getElementById('modeAI').classList.toggle('selected', mode === 'ai');

  const p1Label = document.getElementById('player1NameLabel');
  if (p1Label) {
    p1Label.innerHTML = mode === 'online'
      ? '<span class="label-dot p1-dot"></span> Your Name'
      : '<span class="label-dot p1-dot"></span> Player 1';
  }
  document.getElementById('player2NameWrap').style.display = mode === '2p' ? 'flex' : 'none';
  document.getElementById('onlinePanel').style.display = mode === 'online' ? 'flex' : 'none';
  document.getElementById('localStartBtn').style.display = mode === 'online' ? 'none' : 'block';
}

function startGame() {
  playSound('click');

  const name1 = document.getElementById('player1Name').value.trim() || 'Player 1';
  const name2 = selectedMode === 'ai' ? 'Computer' : (document.getElementById('player2Name').value.trim() || 'Player 2');

  state = {
    matchId: ++matchCounter,
    mode: selectedMode,
    names: [name1, name2],
    herd: makeFarm(true),
    farms: [makeFarm(), makeFarm()],
    currentPlayer: 0,
    phase: 'BEFORE_ROLL',
    showAllTrades: false,
    gameOver: false,
    rolling: false,
  };

  document.getElementById('startScreen').style.display = 'none';
  document.getElementById('gameScreen').style.display = 'flex';
  document.getElementById('disconnectBanner').style.display = 'none';
  document.getElementById('onlineRoomPill').style.display = 'none';

  document.getElementById('p1Label').textContent = name1;
  document.getElementById('p2Label').textContent = name2;
  document.getElementById('p2Avatar').textContent = selectedMode === 'ai' ? '🤖' : '🧑‍🌾';

  document.getElementById('diceResult').textContent = `${name1}, roll the dice!`;
  document.getElementById('diceSubText').textContent = '';
  document.getElementById('die1').querySelector('.die-face').textContent = '🎲';
  document.getElementById('die2').querySelector('.die-face').textContent = '🎲';
  document.getElementById('logContent').innerHTML = '';
  document.getElementById('toggleAllTradesBtn').textContent = 'Show all rates ▾';

  renderAll();
  log(`🌾 Game started — ${playerTag(0)} goes first`, 'info');
}

function toggleSound() {
  const isMuted = sound.toggle();
  const icon = document.getElementById('soundIcon');
  if (icon) icon.textContent = isMuted ? '🔇' : '🔊';
  if (!isMuted) playSound('click');
}

function toggleBank() {
  playSound('click');
  const strip = document.getElementById('bankStrip');
  const btn = document.getElementById('bankToggleBtn');
  const open = strip.style.display === 'none';
  strip.style.display = open ? 'flex' : 'none';
  btn.classList.toggle('active', open);
}

function toggleHistory() {
  const drawer = document.getElementById('historyDrawer');
  const btn = document.getElementById('historyToggleBtn');
  const open = drawer.style.display === 'none';
  drawer.style.display = open ? 'block' : 'none';
  btn.textContent = open ? 'Hide ▴' : 'History ▾';
}

function toggleShowAllTrades() {
  playSound('click');
  state.showAllTrades = !state.showAllTrades;
  document.getElementById('toggleAllTradesBtn').textContent =
    state.showAllTrades ? 'Available only ▴' : 'Show all rates ▾';
  setupExchangeUI();
}

// =============================================================================
//  RENDERING UI
// =============================================================================

function renderAll() {
  renderHerd();
  renderFarm(0);
  renderFarm(1);
  updateTurnUI();
  setupExchangeUI();
}

function renderHerd() {
  const el = document.getElementById('herdDisplay');
  el.innerHTML = '';
  for (const k in ANIMALS) {
    const a = ANIMALS[k];
    el.innerHTML += `
      <span class="bank-pill ${state.herd[k] === 0 ? 'empty' : ''}" id="slot-herd-${k}" title="${a.name} in Bank">
        ${a.emoji} <span id="herd-${k}">${state.herd[k]}</span>
      </span>`;
  }
}

function renderFarm(playerIdx) {
  const pNum = playerIdx + 1;
  const el = document.getElementById(`p${pNum}-farm`);
  el.innerHTML = '';

  WIN_ANIMALS.forEach(k => {
    const a = ANIMALS[k];
    const count = state.farms[playerIdx][k];
    const owned = count > 0;
    el.innerHTML += `
      <div class="species-slot ${owned ? 'owned' : ''}" id="slot-p${pNum}-${k}" title="${a.name}">
        <span class="species-check" id="p${pNum}-check-${k}">✅</span>
        <span class="species-emoji">${a.emoji}</span>
        <span class="species-count" id="p${pNum}-${k}">${count}</span>
      </div>`;
  });

  updatePlayerBadges(playerIdx);
}

function updateCounts() {
  for (const k in ANIMALS) {
    const hEl = document.getElementById(`herd-${k}`);
    const hSlot = document.getElementById(`slot-herd-${k}`);
    if (hEl) hEl.textContent = state.herd[k];
    if (hSlot) hSlot.classList.toggle('empty', state.herd[k] === 0);

    for (let i = 0; i < 2; i++) {
      const pNum = i + 1;
      const count = state.farms[i][k];
      const fEl = document.getElementById(`p${pNum}-${k}`);
      if (fEl) fEl.textContent = count;

      if (WIN_ANIMALS.includes(k)) {
        const fSlot = document.getElementById(`slot-p${pNum}-${k}`);
        if (fSlot) fSlot.classList.toggle('owned', count > 0);
      }
    }
  }
  updatePlayerBadges(0);
  updatePlayerBadges(1);
  setupExchangeUI();
}

function updatePlayerBadges(playerIdx) {
  const pNum = playerIdx + 1;
  const farm = state.farms[playerIdx];

  const winCount = WIN_ANIMALS.filter(k => farm[k] > 0).length;
  document.getElementById(`p${pNum}-progress-label`).textContent = `${winCount} / 5`;
  document.getElementById(`p${pNum}-progress`).style.width = `${(winCount / 5) * 100}%`;

  const foxPill = document.getElementById(`slot-p${pNum}-smallDog`);
  const wolfPill = document.getElementById(`slot-p${pNum}-bigDog`);
  if (foxPill) foxPill.classList.toggle('active-def', farm.smallDog > 0);
  if (wolfPill) wolfPill.classList.toggle('active-def', farm.bigDog > 0);
  document.getElementById(`p${pNum}-smallDog`).textContent = farm.smallDog;
  document.getElementById(`p${pNum}-bigDog`).textContent = farm.bigDog;
}

function updateTurnUI() {
  const p = state.currentPlayer;
  const name = state.names[p];
  const isAI = state.mode === 'ai' && p === 1;
  const isOnline = state.mode === 'online';
  const canAct = isMyTurn();

  const gameScreen = document.getElementById('gameScreen');
  gameScreen.classList.toggle('turn-p1', p === 0);
  gameScreen.classList.toggle('turn-p2', p === 1);

  if (isOnline) {
    document.getElementById('turnBadgeText').textContent = canAct ? 'Your Turn' : `${name}'s Turn`;
  } else {
    document.getElementById('turnBadgeText').textContent = isAI ? `🤖 ${name}'s Turn` : `${name}'s Turn`;
  }

  document.getElementById('p1Card').classList.toggle('active', p === 0);
  document.getElementById('p2Card').classList.toggle('active', p === 1);

  document.getElementById('p1TurnTag').textContent = p === 0 ? 'TURN' : 'WAIT';
  document.getElementById('p2TurnTag').textContent = p === 1 ? (isAI ? 'AI' : 'TURN') : 'WAIT';

  document.getElementById('marketOwnerPill').textContent = name;
  document.getElementById('exchangeSection').classList.toggle('locked', !canAct || state.rolling || state.gameOver);

  // Single primary action button — impossible to click the wrong one!
  const btn = document.getElementById('primaryActionBtn');
  btn.classList.remove('mode-roll', 'mode-end', 'mode-ai');

  if (isOnline && !net.connected) {
    btn.classList.add('mode-ai');
    btn.textContent = '🔴 Opponent Disconnected';
    btn.disabled = true;
  } else if (isAI) {
    btn.classList.add('mode-ai');
    btn.textContent = '🤖 AI is playing...';
    btn.disabled = true;
  } else if (isOnline && !canAct) {
    btn.classList.add('mode-ai');
    btn.textContent = state.rolling ? `🎲 ${name} is rolling...` : `⏳ Waiting for ${name}...`;
    btn.disabled = true;
  } else if (state.phase === 'BEFORE_ROLL') {
    btn.classList.add('mode-roll');
    btn.textContent = state.rolling ? '🎲 Rolling...' : '🎲 ROLL DICE';
    btn.disabled = state.rolling || state.gameOver;
  } else {
    btn.classList.add('mode-end');
    btn.textContent = '➡️ END TURN';
    btn.disabled = state.rolling || state.gameOver;
  }
}

// =============================================================================
//  FLOATING DELTAS & LOGGING
// =============================================================================

function showFloatingDelta(elementId, text, isPositive = true) {
  const target = document.getElementById(elementId);
  if (!target) return;
  const rect = target.getBoundingClientRect();
  const container = document.getElementById('floatingDeltaContainer');
  if (!container) return;

  const delta = document.createElement('div');
  delta.className = `floating-delta ${isPositive ? 'plus' : 'minus'}`;
  delta.textContent = text;
  delta.style.left = `${rect.left + rect.width / 2}px`;
  delta.style.top = `${rect.top + rect.height / 3}px`;
  container.appendChild(delta);

  setTimeout(() => delta.remove(), 1100);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function playerTag(playerIdx) {
  const cls = playerIdx === 0 ? 'p1' : 'p2';
  return `<span class="log-player-tag ${cls}">${escapeHtml(state.names[playerIdx])}</span>`;
}

function log(msg, type = '') {
  const lastMove = document.getElementById('lastMoveText');
  if (lastMove) lastMove.innerHTML = msg;

  const box = document.getElementById('logContent');
  if (!box) return;
  const div = document.createElement('div');
  div.className = `log-entry ${type}`;
  div.innerHTML = msg;
  box.prepend(div);
}

// =============================================================================
//  TURN LOGIC & DICE ROLLING
// =============================================================================

function rollDie(cube) {
  return cube[Math.floor(Math.random() * cube.length)];
}

function getAnimalEmoji(result) {
  if (result === 'wolf') return '🐺';
  if (result === 'fox')  return '🦊';
  return ANIMALS[result].emoji;
}

function handlePrimaryAction() {
  if (state.gameOver || state.rolling) return;
  if (!isMyTurn()) return;

  if (state.phase === 'BEFORE_ROLL') {
    const r1 = rollDie(CUBE1);
    const r2 = rollDie(CUBE2);
    if (state.mode === 'online') {
      sendNet({ type: 'ROLL', r1, r2 });
    }
    executeThrow(state.currentPlayer, r1, r2);
  } else {
    playSound('click');
    advanceTurn(false);
  }
}

let rollTimeoutId = null;
let pendingRollFinish = null;

function flushPendingRoll() {
  if (rollTimeoutId) {
    clearTimeout(rollTimeoutId);
    rollTimeoutId = null;
  }
  if (pendingRollFinish) {
    const fn = pendingRollFinish;
    pendingRollFinish = null;
    fn();
  }
}

function clearPendingRoll() {
  if (rollTimeoutId) {
    clearTimeout(rollTimeoutId);
    rollTimeoutId = null;
  }
  pendingRollFinish = null;
}

function executeThrow(playerIdx, forcedR1 = null, forcedR2 = null) {
  clearPendingRoll();
  const myMatchId = state.matchId;
  state.rolling = true;
  playSound('roll');
  updateTurnUI();

  const die1El = document.getElementById('die1');
  const die2El = document.getElementById('die2');
  die1El.classList.add('rolling');
  die2El.classList.add('rolling');
  die1El.querySelector('.die-face').textContent = '🎲';
  die2El.querySelector('.die-face').textContent = '🎲';

  const finishRoll = () => {
    rollTimeoutId = null;
    pendingRollFinish = null;
    die1El.classList.remove('rolling');
    die2El.classList.remove('rolling');
    if (state.matchId !== myMatchId || state.gameOver) return;

    const r1 = forcedR1 !== null ? forcedR1 : rollDie(CUBE1);
    const r2 = forcedR2 !== null ? forcedR2 : rollDie(CUBE2);

    die1El.querySelector('.die-face').textContent = getAnimalEmoji(r1);
    die2El.querySelector('.die-face').textContent = getAnimalEmoji(r2);

    processRoll(playerIdx, r1, r2);

    state.rolling = false;
    state.phase = 'AFTER_ROLL';
    updateCounts();
    updateTurnUI();

    if (!state.gameOver) checkWin(playerIdx);
  };

  pendingRollFinish = finishRoll;
  rollTimeoutId = setTimeout(finishRoll, 540);
}

function processRoll(playerIdx, r1, r2) {
  const farm = state.farms[playerIdx];
  const pNum = playerIdx + 1;
  const resultEl = document.getElementById('diceResult');
  const subEl = document.getElementById('diceSubText');

  const isWolf = (r1 === 'wolf');
  const isFox = (r2 === 'fox');

  if (isWolf || isFox) {
    let msgs = [];
    if (isWolf) msgs.push(handleWolf(playerIdx));
    if (isFox)  msgs.push(handleFox(playerIdx));
    resultEl.textContent = msgs.join(' · ');
    subEl.textContent = '';
    return;
  }

  const { gains, bankEmpty } = breed(farm, state.herd, r1, r2);
  const gainedList = Object.entries(gains).map(([animal, count]) => {
    const text = `+${count} ${ANIMALS[animal].emoji}`;
    showFloatingDelta(`slot-p${pNum}-${animal}`, text, true);
    return text;
  });

  if (gainedList.length > 0) {
    playSound('gain');
    resultEl.textContent = `Gained ${gainedList.join('  ')}`;
    subEl.textContent = isMyTurn() ? 'Trade below or click End Turn' : `${state.names[playerIdx]} is deciding...`;
    log(`${playerTag(playerIdx)} rolled ${getAnimalEmoji(r1)}${getAnimalEmoji(r2)} ➔ <strong>${gainedList.join(', ')}</strong>`, 'good');
  } else if (bankEmpty) {
    resultEl.textContent = 'Bank out of stock';
    subEl.textContent = isMyTurn() ? 'No animals left in Bank for this pair' : `${state.names[playerIdx]} is deciding...`;
    log(`${playerTag(playerIdx)} rolled ${getAnimalEmoji(r1)}${getAnimalEmoji(r2)} — bank empty`, '');
  } else {
    resultEl.textContent = 'No new pairs';
    subEl.textContent = isMyTurn() ? 'Need 2 of a kind (farm + dice)' : `${state.names[playerIdx]} is deciding...`;
    log(`${playerTag(playerIdx)} rolled ${getAnimalEmoji(r1)}${getAnimalEmoji(r2)} — no pairs`, '');
  }
}

function handleWolf(playerIdx) {
  const pNum = playerIdx + 1;
  playSound('wolf');

  const { blocked, lost } = wolfAttack(state.farms[playerIdx], state.herd);
  if (blocked) {
    showFloatingDelta(`slot-p${pNum}-bigDog`, '-1 🐩', false);
    log(`${playerTag(playerIdx)} 🐺 Wolf blocked by Big Dog 🐩!`, 'good');
    return '🛡️ Big Dog stopped the Wolf!';
  }

  const lostList = Object.entries(lost).map(([animal, count]) => {
    showFloatingDelta(`slot-p${pNum}-${animal}`, `-${count} ${ANIMALS[animal].emoji}`, false);
    return `${count}${ANIMALS[animal].emoji}`;
  });
  log(`${playerTag(playerIdx)} 🐺 Wolf attack! ${lostList.length ? 'Lost ' + lostList.join(', ') : 'Nothing to eat'}`, 'bad');
  return lostList.length ? '🐺 Wolf ate your herd!' : '🐺 Wolf found nothing';
}

function handleFox(playerIdx) {
  const pNum = playerIdx + 1;
  playSound('fox');

  const { blocked, lost } = foxAttack(state.farms[playerIdx], state.herd);
  if (blocked) {
    showFloatingDelta(`slot-p${pNum}-smallDog`, '-1 🐕', false);
    log(`${playerTag(playerIdx)} 🦊 Fox blocked by Small Dog 🐕!`, 'good');
    return '🛡️ Small Dog stopped the Fox!';
  }

  if (lost > 0) showFloatingDelta(`slot-p${pNum}-rabbit`, `-${lost} 🐰`, false);
  log(`${playerTag(playerIdx)} 🦊 Fox attack! ${lost ? `Lost ${lost}🐰` : 'No rabbits'}`, 'bad');
  return lost ? `🦊 Fox ate ${lost} 🐰!` : '🦊 Fox found no rabbits';
}

function advanceTurn(fromRemote = false, stateSync = null) {
  if (stateSync) {
    state.herd = stateSync.herd;
    state.farms = stateSync.farms;
  }

  state.currentPlayer = state.currentPlayer === 0 ? 1 : 0;
  state.phase = 'BEFORE_ROLL';

  if (!fromRemote && state.mode === 'online') {
    sendNet({
      type: 'END_TURN',
      stateSync: {
        herd: { ...state.herd },
        farms: [{ ...state.farms[0] }, { ...state.farms[1] }],
      },
    });
  }

  updateCounts();
  updateTurnUI();

  const nextName = state.names[state.currentPlayer];
  const isAI = state.mode === 'ai' && state.currentPlayer === 1;
  if (state.mode === 'online') {
    document.getElementById('diceResult').textContent = isMyTurn()
      ? 'Your turn — roll the dice!'
      : `Waiting for ${nextName} to roll...`;
  } else {
    document.getElementById('diceResult').textContent = isAI ? `${nextName} is rolling...` : `${nextName}, roll the dice!`;
  }
  document.getElementById('diceSubText').textContent = '';

  if (isAI && !state.gameOver) {
    setTimeout(() => runAITurn(), 800);
  }
}

// =============================================================================
//  SMART TRADE BAR (1-CLICK CHIPS)
// =============================================================================

function setupExchangeUI() {
  const container = document.getElementById('exchangeTools');
  if (!container) return;
  container.innerHTML = '';

  const playerFarm = state.farms[state.currentPlayer];
  const canAct = isMyTurn() && !state.rolling && !state.gameOver;

  const enriched = TRADES.map(t => ({ ...t, isAffordable: canTrade(playerFarm, state.herd, t) }));

  const list = state.showAllTrades
    ? [...enriched].sort((a, b) => Number(b.isAffordable) - Number(a.isAffordable))
    : enriched.filter(t => t.isAffordable);

  if (list.length === 0) {
    container.innerHTML = `<span class="trade-empty">No trades available right now — roll the dice to collect animals.</span>`;
    return;
  }

  list.forEach(t => {
    const canClick = t.isAffordable && canAct;
    const btn = document.createElement('button');
    btn.className = `trade-chip ${t.isAffordable ? '' : 'disabled-chip'}`;
    btn.disabled = !canClick;
    btn.title = `Give ${t.fc} ${ANIMALS[t.fa].name} → Get ${t.tc} ${ANIMALS[t.ta].name}`;
    btn.onclick = () => executeExchange(t);
    btn.innerHTML = `
      <span class="chip-side"><span class="chip-num">${t.fc}</span><span class="chip-emoji">${ANIMALS[t.fa].emoji}</span></span>
      <span class="chip-arrow">➔</span>
      <span class="chip-side"><span class="chip-num">${t.tc}</span><span class="chip-emoji">${ANIMALS[t.ta].emoji}</span></span>
    `;
    container.appendChild(btn);
  });
}

function executeExchange(trade, fromRemote = false) {
  if (state.gameOver || state.rolling) return;
  if (!fromRemote && !isMyTurn()) return;
  const p = state.currentPlayer;
  const pNum = p + 1;
  if (!tradeAnimals(state.farms[p], state.herd, trade)) return;

  const { fc, tc, fa, ta } = trade;
  if (!fromRemote && state.mode === 'online') {
    sendNet({ type: 'TRADE', fa, ta });
  }

  playSound('trade');
  showFloatingDelta(`slot-p${pNum}-${fa}`, `-${fc} ${ANIMALS[fa].emoji}`, false);
  showFloatingDelta(`slot-p${pNum}-${ta}`, `+${tc} ${ANIMALS[ta].emoji}`, true);

  logTrade(p, trade);

  updateCounts();
  checkWin(p);
}

// =============================================================================
//  ARTIFICIAL INTELLIGENCE (AI)
// =============================================================================

function runAITurn() {
  const myMatchId = state.matchId;
  if (state.gameOver || state.currentPlayer !== 1) return;

  setTimeout(() => {
    if (state.gameOver || state.matchId !== myMatchId) return;
    smartAIExchange(1);

    setTimeout(() => {
      if (state.gameOver || state.matchId !== myMatchId) return;
      executeThrow(1);

      setTimeout(() => {
        if (state.gameOver || state.matchId !== myMatchId) return;
        smartAIExchange(1);
        setTimeout(() => {
          if (!state.gameOver && state.matchId === myMatchId) advanceTurn();
        }, 850);
      }, 1000);
    }, 700);
  }, 600);
}

function logTrade(playerIdx, { fc, tc, fa, ta }) {
  log(`${playerTag(playerIdx)} traded ${fc}${ANIMALS[fa].emoji} ➔ ${tc}${ANIMALS[ta].emoji}`, 'trade');
}

function smartAIExchange(playerIdx) {
  const trades = runAITrades(state.farms[playerIdx], state.herd);
  if (trades.length === 0) return;
  trades.forEach(trade => logTrade(playerIdx, trade));
  playSound('trade');
  updateCounts();
  checkWin(playerIdx);
}

// =============================================================================
//  WIN CONDITION & MODALS
// =============================================================================

function checkWin(playerIdx) {
  if (hasWon(state.farms[playerIdx])) {
    state.gameOver = true;
    showWinner(state.names[playerIdx]);
    return true;
  }
  return false;
}

function showWinner(name) {
  playSound('victory');
  document.getElementById('winnerName').textContent = `${name} wins!`;

  const primaryBtn = document.getElementById('winnerPrimaryBtn');
  const menuBtn = document.getElementById('winnerMenuBtn');
  if (state.mode === 'online' && net.connected) {
    primaryBtn.textContent = '🔄 Rematch';
    primaryBtn.disabled = false;
    menuBtn.textContent = '🏠 Leave Room';
    menuBtn.style.display = 'inline-block';
  } else {
    primaryBtn.textContent = '🔄 Play Again';
    primaryBtn.disabled = false;
    menuBtn.textContent = '🏠 Main Menu';
    menuBtn.style.display = 'inline-block';
  }

  document.getElementById('winnerScreen').style.display = 'flex';
  updateTurnUI();
  confetti.start();
  log(`🏆 <strong>${escapeHtml(name)}</strong> won the game!`, 'good');
}

function handleWinnerPlayAgain() {
  playSound('click');
  confetti.stop();
  if (state.mode === 'online' && net.connected) {
    if (net.isHost) {
      net.startingPlayerNext = net.startingPlayerNext === 0 ? 1 : 0;
      startOnlineMatch(state.names[0], state.names[1], net.startingPlayerNext);
      sendNet({
        type: 'START_GAME',
        names: [state.names[0], state.names[1]],
        startingPlayer: net.startingPlayerNext,
        target: net.peerSenderId,
        isRematch: true,
      });
    } else {
      const primaryBtn = document.getElementById('winnerPrimaryBtn');
      primaryBtn.disabled = true;
      primaryBtn.textContent = '⏳ Starting rematch...';
      sendNet({ type: 'REMATCH_REQUEST' });
    }
  } else {
    restartCurrentMatch();
  }
}

function restartToStartScreen() {
  clearPendingRoll();
  confetti.stop();
  state.matchId = ++matchCounter;
  state.gameOver = true;
  state.rolling = false;
  if (state.mode === 'online' || net.client) {
    cleanupOnlineSession(true);
  }
  document.getElementById('confirmResetModal').style.display = 'none';
  document.getElementById('winnerScreen').style.display = 'none';
  document.getElementById('gameScreen').style.display = 'none';
  document.getElementById('disconnectBanner').style.display = 'none';
  document.getElementById('onlineRoomPill').style.display = 'none';
  document.getElementById('startScreen').style.display = 'flex';
}

function toggleRules() {
  playSound('click');
  const m = document.getElementById('rulesModal');
  m.style.display = m.style.display === 'flex' ? 'none' : 'flex';
}

function closeRulesOnBg(e) {
  if (e.target === document.getElementById('rulesModal')) toggleRules();
}

let pendingConfirmAction = 'exit';

function openConfirmModal(action, icon, title, text, confirmLabel, isRestartStyle = false) {
  pendingConfirmAction = action;
  playSound('click');
  document.getElementById('confirmModalIcon').textContent = icon;
  document.getElementById('confirmModalTitle').textContent = title;
  document.getElementById('confirmModalText').textContent = text;
  const btn = document.getElementById('confirmModalBtn');
  btn.textContent = confirmLabel;
  btn.classList.toggle('restart-style', isRestartStyle);
  document.getElementById('confirmResetModal').style.display = 'flex';
}

function promptRestartMatch() {
  if (state.mode === 'online' && !net.connected) {
    promptExitGame();
    return;
  }
  const desc = state.mode === 'online'
    ? 'This will reset the match for both players in the room.'
    : 'Reset all farms and start fresh with the same players.';
  openConfirmModal('restart', '🔄', 'Restart match?', desc, 'Restart', true);
}

function promptExitGame() {
  const desc = state.mode === 'online'
    ? 'You will leave the online room and return to the main menu.'
    : 'Current game progress will be lost.';
  openConfirmModal('exit', '🚪', 'Exit to menu?', desc, 'Exit Game', false);
}

function closeResetModal() {
  playSound('click');
  document.getElementById('confirmResetModal').style.display = 'none';
}

function closeResetOnBg(e) {
  if (e.target === document.getElementById('confirmResetModal')) closeResetModal();
}

function confirmModalAction() {
  closeResetModal();
  if (pendingConfirmAction === 'restart') {
    restartCurrentMatch();
  } else {
    restartToStartScreen();
  }
}

function restartCurrentMatch() {
  clearPendingRoll();
  confetti.stop();
  if (state.mode === 'online') {
    if (!net.connected) {
      restartToStartScreen();
      return;
    }
    if (net.isHost) {
      net.startingPlayerNext = net.startingPlayerNext === 0 ? 1 : 0;
      startOnlineMatch(state.names[0], state.names[1], net.startingPlayerNext);
      sendNet({
        type: 'START_GAME',
        names: [state.names[0], state.names[1]],
        startingPlayer: net.startingPlayerNext,
        target: net.peerSenderId,
        isRematch: true,
      });
    } else {
      sendNet({ type: 'REMATCH_REQUEST' });
      log('🔄 Requested a match restart...', 'info');
    }
    return;
  }

  // Local 2P or vs AI: instant fresh match with same players & mode
  state = {
    matchId: ++matchCounter,
    mode: state.mode,
    names: [...state.names],
    herd: makeFarm(true),
    farms: [makeFarm(), makeFarm()],
    currentPlayer: 0,
    phase: 'BEFORE_ROLL',
    showAllTrades: false,
    gameOver: false,
    rolling: false,
  };

  document.getElementById('winnerScreen').style.display = 'none';
  document.getElementById('diceResult').textContent = `${state.names[0]}, roll the dice!`;
  document.getElementById('diceSubText').textContent = '';
  document.getElementById('die1').querySelector('.die-face').textContent = '🎲';
  document.getElementById('die2').querySelector('.die-face').textContent = '🎲';
  document.getElementById('logContent').innerHTML = '';
  document.getElementById('toggleAllTradesBtn').textContent = 'Show all rates ▾';

  renderAll();
  log(`🔄 Match restarted — ${playerTag(0)} goes first`, 'info');
}

function toggleFullscreen() {
  playSound('click');
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.().catch(() => {});
  } else {
    document.exitFullscreen?.().catch(() => {});
  }
}

document.addEventListener('fullscreenchange', () => {
  const btn = document.getElementById('fullscreenToggleBtn');
  if (btn) btn.classList.toggle('active', Boolean(document.fullscreenElement));
});

window.onload = function () {
  const icon = document.getElementById('soundIcon');
  if (icon && sound.muted) icon.textContent = '🔇';

  // Auto-open Join Room if opened via an invite link (?room=XXXXX)
  const params = new URLSearchParams(window.location.search);
  const roomFromUrl = normalizeRoomCode(params.get('room'));
  if (roomFromUrl) {
    selectMode('online');
    selectOnlineTab('join');
    const codeInput = document.getElementById('joinRoomCodeInput');
    if (codeInput) codeInput.value = roomFromUrl;
    setOnlineStatus(`Invited to room ${roomFromUrl}. Enter your name and click Join!`, 'success');
  }

  // Allow pressing Enter in room code input to join
  const codeInput = document.getElementById('joinRoomCodeInput');
  if (codeInput) {
    codeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') joinOnlineRoom();
    });
  }
};

window.addEventListener('beforeunload', () => {
  if (net.client && net.client.connected && net.inMatch) {
    sendNet({ type: 'LEAVE' });
  }
});
