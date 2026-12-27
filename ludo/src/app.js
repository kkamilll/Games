// Ludo interface: setup, board rendering, turns and online sync. The rules are in game.js.

(function() {
  'use strict';

  const ROOM_TOPIC_PREFIX = 'ludo-game-v2/room/';
  const ROOM_CODE_LENGTH = 6;
  const OFFLINE_MESSAGE = 'Could not reach online servers. Please try again.';

  // --------------------------------------------------------------------------
  // DOM References
  // --------------------------------------------------------------------------
  const setupScreen = document.getElementById('setup-screen');
  const gameScreen = document.getElementById('game-screen');
  const boardSvg = document.getElementById('board-svg');
  const boardOverlays = document.getElementById('board-overlays');
  const eventToast = document.getElementById('event-toast');

  // Mode Tabs
  const tabLocal = document.getElementById('tab-local');
  const tabOnline = document.getElementById('tab-online');
  const localSetupView = document.getElementById('local-setup-view');
  const onlineSetupView = document.getElementById('online-setup-view');

  // Online UI
  const onlineEntry = document.getElementById('online-entry');
  const onlineLobby = document.getElementById('online-lobby');
  const onlinePlayerNameInput = document.getElementById('online-player-name');
  const createRoomBtn = document.getElementById('create-room-btn');
  const joinRoomCodeInput = document.getElementById('join-room-code');
  const joinRoomBtn = document.getElementById('join-room-btn');
  const onlineStatusMsg = document.getElementById('online-status-msg');
  const lobbyRoomCodeEl = document.getElementById('lobby-room-code');
  const copyCodeBtn = document.getElementById('copy-code-btn');
  const copyLinkBtn = document.getElementById('copy-link-btn');
  const lobbyConnectionStatus = document.getElementById('lobby-connection-status');
  const lobbySlotsEl = document.getElementById('lobby-slots');
  const leaveRoomBtn = document.getElementById('leave-room-btn');
  const startOnlineBtn = document.getElementById('start-online-btn');
  const guestWaitingNote = document.getElementById('guest-waiting-note');

  // Game Sidebar & Controls
  const startBtn = document.getElementById('start-game-btn');
  const rollBtn = document.getElementById('roll-dice-btn');
  const diceCube = document.getElementById('dice-cube');
  const turnPlayerName = document.getElementById('active-player-name');
  const turnIndicator = document.getElementById('active-player-indicator');
  const turnMessage = document.getElementById('turn-message');
  const gameRoomBadge = document.getElementById('game-room-badge');
  const gameRoomCodeText = document.getElementById('game-room-code-text');
  const gameMyColorTag = document.getElementById('game-my-color-tag');
  const restartGameBtn = document.getElementById('restart-game-btn');
  const restartBtnLabel = document.getElementById('restart-btn-label');
  const soundToggleBtn = document.getElementById('sound-toggle-btn');
  const soundIcon = document.getElementById('sound-icon');
  const setupRulesBtn = document.getElementById('setup-rules-btn');
  const gameRulesBtn = document.getElementById('game-rules-btn');
  const rulesModal = document.getElementById('rules-modal');
  const closeRulesBtn = document.getElementById('close-rules-btn');
  const closeRulesX = document.getElementById('close-rules-x');

  const scoreboardList = document.getElementById('scoreboard-list');
  const speedPills = document.getElementById('speed-pills');

  const victoryModal = document.getElementById('victory-modal');
  const winnerTitle = document.getElementById('winner-title');
  const winnerMessage = document.getElementById('winner-message');
  const victoryRestartBtn = document.getElementById('victory-restart-btn');

  // --------------------------------------------------------------------------
  // Sound & Confetti
  // --------------------------------------------------------------------------
  const sound = new SoundPlayer('ludo_muted');
  const confetti = new Confetti(
    document.getElementById('confetti-canvas'),
    ['#ef233c', '#3b82f6', '#22c55e', '#facc15', '#ffffff', '#c084fc']
  );

  const SOUNDS = {
    roll: Array.from({ length: 6 }, (_, i) => ({
      freq: [220 + (5 - i) * 55, 60],
      at: Math.pow(i / 5, 1.4) * 0.42,
      length: 0.045,
      volume: 0.09
    })),
    move: [{ freq: [320, 580], length: 0.09, wave: 'sine', volume: 0.08 }],
    capture: [{ freq: [420, 95], length: 0.25, wave: 'sawtooth', volume: 0.11 }],
    home: arpeggio([523.25, 659.25, 783.99], 0.07, { length: 0.18 }),
    win: arpeggio([523.25, 659.25, 783.99, 1046.5], 0.11, { length: 0.35, volume: 0.12 })
  };

  function playSound(name) {
    sound.play(SOUNDS[name]);
  }

  function toggleSound() {
    sound.toggle();
    updateSoundUI();
    playSound('move');
  }

  function updateSoundUI() {
    if (!soundToggleBtn || !soundIcon) return;
    soundIcon.textContent = sound.muted ? '🔇' : '🔊';
    soundToggleBtn.classList.toggle('is-muted', sound.muted);
  }

  function openRulesModal() {
    rulesModal.classList.remove('hidden');
  }

  function closeRulesModal() {
    rulesModal.classList.add('hidden');
  }

  // --------------------------------------------------------------------------
  // Runtime State & Online Session State
  // --------------------------------------------------------------------------
  const state = new GameState();

  const SPEED_PRESETS = {
    1: { rollDelay: 900, moveDelay: 300, animStep: 180 }, // Slow
    2: { rollDelay: 500, moveDelay: 160, animStep: 110 }, // Normal
    3: { rollDelay: 200, moveDelay: 60,  animStep: 50 },  // Fast
    4: { rollDelay: 30,  moveDelay: 10,  animStep: 1 }    // Instant
  };

  let currentSpeed = SPEED_PRESETS[2];
  let isAnimating = false;
  let aiTimeoutId = null;
  let toastTimeoutId = null;
  let diceTimer1 = null;
  let diceTimer2 = null;

  // Online MQTT state (zero-backend)
  const online = {
    active: false,         // true when in online lobby or match
    isHost: false,
    roomCode: '',
    myColor: null,         // 'red' | 'blue' | 'green' | 'yellow'
    client: null,
    topic: '',
    senderId: '',
    hostSenderId: '',
    slots: null,           // { red: {mode, name, senderId}, ... }
    joinTimeout: null,
    helloInterval: null,
    queue: []              // guest only: game messages waiting for the current animation
  };

  // --------------------------------------------------------------------------
  // Initialization
  // --------------------------------------------------------------------------
  function init() {
    initUIListeners();
    initTypePills();
    updateSoundUI();
    renderSvgBoard();
    checkInviteUrl();
  }

  function checkInviteUrl() {
    const params = new URLSearchParams(window.location.search);
    const room = normalizeRoomCode(params.get('room'));
    if (getRoomBroker(room, ROOM_CODE_LENGTH) !== -1) {
      switchModeTab('online');
      joinRoomCodeInput.value = room;
      setOnlineStatus(`Room ${room} ready — enter your name and click Join.`);
    }
  }

  function initUIListeners() {
    tabLocal.addEventListener('click', () => {
      if (online.active) {
        if (!confirm('Leave the current online room?')) return;
        disconnectOnline();
      } else if (online.client || online.joinTimeout || online.helloInterval) {
        disconnectOnline(false);
        createRoomBtn.disabled = false;
        joinRoomBtn.disabled = false;
        setOnlineStatus('');
      }
      switchModeTab('local');
    });

    tabOnline.addEventListener('click', () => {
      switchModeTab('online');
    });

    startBtn.addEventListener('click', handleStartLocalGame);
    rollBtn.addEventListener('click', handleHumanRoll);

    speedPills.querySelectorAll('.speed-pill').forEach(pill => {
      pill.addEventListener('click', () => {
        const val = parseInt(pill.dataset.speed, 10);
        if (!SPEED_PRESETS[val]) return;
        currentSpeed = SPEED_PRESETS[val];
        speedPills.querySelectorAll('.speed-pill').forEach(p => p.classList.remove('active'));
        pill.classList.add('active');
      });
    });

    restartGameBtn.addEventListener('click', handleRestartOrLeave);
    soundToggleBtn.addEventListener('click', toggleSound);
    setupRulesBtn.addEventListener('click', openRulesModal);
    gameRulesBtn.addEventListener('click', openRulesModal);
    closeRulesBtn.addEventListener('click', closeRulesModal);
    closeRulesX.addEventListener('click', closeRulesModal);
    rulesModal.addEventListener('click', (e) => {
      if (e.target === rulesModal) closeRulesModal();
    });

    victoryRestartBtn.addEventListener('click', () => {
      confetti.stop();
      victoryModal.classList.add('hidden');
      if (online.active) {
        if (online.isHost) {
          sendNet({ type: 'RETURN_TO_LOBBY', slots: online.slots });
        }
        returnToOnlineLobby();
      } else {
        resetToSetup();
      }
    });

    document.getElementById('dice-3d-wrapper').addEventListener('click', () => {
      if (!rollBtn.disabled && state.phase === 'PLAYING' && isMyTurn()) {
        handleHumanRoll();
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !rulesModal.classList.contains('hidden')) {
        closeRulesModal();
        return;
      }
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'BUTTON')) return;
      if (e.code === 'Space' || e.code === 'Enter') {
        if (state.phase === 'PLAYING' && !rollBtn.disabled && isMyTurn() && rulesModal.classList.contains('hidden')) {
          e.preventDefault();
          handleHumanRoll();
        }
      }
    });

    // Online buttons
    createRoomBtn.addEventListener('click', () => createOnlineRoom());
    joinRoomBtn.addEventListener('click', joinOnlineRoom);
    joinRoomCodeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') joinOnlineRoom();
    });
    leaveRoomBtn.addEventListener('click', () => {
      disconnectOnline();
      showOnlineEntry();
    });
    startOnlineBtn.addEventListener('click', handleStartOnlineGame);

    window.addEventListener('beforeunload', () => {
      if (online.active) {
        disconnectOnline(true);
      }
    });

    copyCodeBtn.addEventListener('click', () => copyText(online.roomCode, copyCodeBtn, 'Copied!'));
    copyLinkBtn.addEventListener('click', () => {
      const url = new URL(window.location.href);
      url.searchParams.set('room', online.roomCode);
      copyText(url.toString(), copyLinkBtn, 'Link Copied!');
    });
  }

  function switchModeTab(mode) {
    const isOnline = mode === 'online';
    tabLocal.classList.toggle('active', !isOnline);
    tabLocal.setAttribute('aria-selected', String(!isOnline));
    tabOnline.classList.toggle('active', isOnline);
    tabOnline.setAttribute('aria-selected', String(isOnline));
    localSetupView.classList.toggle('hidden', isOnline);
    onlineSetupView.classList.toggle('hidden', !isOnline);
  }

  function copyText(text, btn, successLabel) {
    const orig = btn.dataset.label || btn.textContent;
    btn.dataset.label = orig;
    const done = () => {
      btn.textContent = successLabel;
      setTimeout(() => { btn.textContent = orig; }, 1600);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
    } else {
      fallbackCopy(text, done);
    }
  }

  function fallbackCopy(text, cb) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (_) {}
    document.body.removeChild(ta);
    cb();
  }

  function initTypePills() {
    document.querySelectorAll('.type-toggle-group').forEach(group => {
      const targetInputId = group.dataset.target;
      const targetInput = document.getElementById(targetInputId);
      const card = group.closest('.selector-card');

      group.querySelectorAll('.type-pill').forEach(pill => {
        pill.addEventListener('click', () => {
          group.querySelectorAll('.type-pill').forEach(p => p.classList.remove('active'));
          pill.classList.add('active');
          const val = pill.dataset.value;
          targetInput.value = val;

          if (val === 'off') {
            card.classList.add('is-off');
          } else {
            card.classList.remove('is-off');
          }
        });
      });
    });
  }

  function showToast(text, colorKey = 'default') {
    clearTimeout(toastTimeoutId);
    eventToast.textContent = text;
    eventToast.className = 'event-toast';
    if (isValidColor(colorKey)) {
      eventToast.style.borderColor = `var(--${colorKey}-color)`;
    } else {
      eventToast.style.borderColor = 'rgba(255,255,255,0.25)';
    }
    eventToast.classList.remove('hidden');

    toastTimeoutId = setTimeout(() => {
      eventToast.classList.add('hidden');
    }, 2000);
  }

  // The host ignores guest actions while this timer is pending, so it must be cleared after it fires
  function scheduleTurnAction(action, delay) {
    clearTimeout(aiTimeoutId);
    aiTimeoutId = setTimeout(() => {
      aiTimeoutId = null;
      action();
    }, delay);
  }

  function clearAllTimers() {
    clearTimeout(aiTimeoutId);
    aiTimeoutId = null;
    clearTimeout(toastTimeoutId);
    clearTimeout(diceTimer1);
    clearTimeout(diceTimer2);
  }

  // --------------------------------------------------------------------------
  // Online Multiplayer (MQTT over WebSockets)
  // --------------------------------------------------------------------------

  function setOnlineStatus(msg, isError = false) {
    if (!msg) {
      onlineStatusMsg.classList.add('hidden');
      onlineStatusMsg.textContent = '';
      onlineStatusMsg.classList.remove('is-error');
      return;
    }
    onlineStatusMsg.textContent = msg;
    onlineStatusMsg.classList.toggle('is-error', isError);
    onlineStatusMsg.classList.remove('hidden');
  }

  function showOnlineEntry() {
    onlineEntry.classList.remove('hidden');
    onlineLobby.classList.add('hidden');
    createRoomBtn.disabled = false;
    joinRoomBtn.disabled = false;
  }

  function showOnlineLobby() {
    onlineEntry.classList.add('hidden');
    onlineLobby.classList.remove('hidden');
    lobbyRoomCodeEl.textContent = online.roomCode;
    startOnlineBtn.classList.toggle('hidden', !online.isHost);
    guestWaitingNote.classList.toggle('hidden', online.isHost);
    renderLobbySlots();
  }

  function sendNet(payload) {
    publishToRoom(online.client, online.topic, online.senderId, payload);
  }

  function disconnectOnline(notifyPeers = true) {
    if (online.joinTimeout) {
      clearTimeout(online.joinTimeout);
      online.joinTimeout = null;
    }
    if (online.helloInterval) {
      clearInterval(online.helloInterval);
      online.helloInterval = null;
    }
    if (notifyPeers && online.client && online.client.connected && online.topic && online.active) {
      sendNet({ type: 'LEAVE' });
    }
    if (online.client) {
      const oldClient = online.client;
      online.client = null;
      try { oldClient.end(true); } catch (_) {}
    }
    online.active = false;
    online.isHost = false;
    online.roomCode = '';
    online.myColor = null;
    online.topic = '';
    online.senderId = '';
    online.hostSenderId = '';
    online.slots = null;
    online.queue = [];
  }

  function openConnection(roomCode, brokerIdx, onReady, onFail) {
    online.topic = ROOM_TOPIC_PREFIX + roomCode;
    online.senderId = createSenderId('ludo');
    online.client = connectToRoom({
      brokerIdx,
      topic: online.topic,
      senderId: online.senderId,
      isCurrent: (client) => online.client === client,
      onReady,
      onFail,
      onMessage: (msg) => (online.isHost ? handleHostReceiveData(msg) : handleGuestReceiveData(msg)),
      onConnectionLost: () => {
        // A host waiting in the lobby can simply reconnect
        if (!online.active || (online.isHost && state.phase === 'SETUP')) return;
        leaveOnlineGame('Connection lost.');
      }
    });
  }

  function leaveOnlineGame(message) {
    disconnectOnline(false);
    resetToSetup();
    switchModeTab('online');
    showOnlineEntry();
    setOnlineStatus(message, true);
  }

  function failOnlineEntry(message) {
    disconnectOnline(false);
    showOnlineEntry();
    setOnlineStatus(message, true);
  }

  function createOnlineRoom(brokerIdx = 0) {
    const hostName = sanitizeName(onlinePlayerNameInput.value, 'Host');
    disconnectOnline(false);
    if (!isOnlineAvailable()) {
      failOnlineEntry(OFFLINE_MESSAGE);
      return;
    }
    setOnlineStatus('Creating room...');
    createRoomBtn.disabled = true;
    joinRoomBtn.disabled = true;

    const code = createRoomCode(ROOM_CODE_LENGTH, brokerIdx);
    online.isHost = true;

    openConnection(
      code,
      brokerIdx,
      () => {
        online.active = true;
        online.roomCode = code;
        online.myColor = 'red';
        online.hostSenderId = online.senderId;
        online.slots = {
          red:    { mode: 'human', name: hostName, senderId: online.senderId },
          blue:   { mode: 'open',  name: '',       senderId: null },
          green:  { mode: 'open',  name: '',       senderId: null },
          yellow: { mode: 'open',  name: '',       senderId: null }
        };
        setOnlineStatus('');
        lobbyConnectionStatus.textContent = 'Room ready — share the code or link with friends!';
        showOnlineLobby();
      },
      () => {
        if (brokerIdx + 1 < MQTT_BROKERS.length) createOnlineRoom(brokerIdx + 1);
        else failOnlineEntry(OFFLINE_MESSAGE);
      }
    );
  }

  function findColorBySender(senderId) {
    if (!online.slots) return null;
    return PLAYER_KEYS.find(k => online.slots[k].senderId === senderId) || null;
  }

  function handleHostReceiveData(msg) {
    if (msg.type === 'HELLO') {
      const guestName = sanitizeName(msg.name, 'Player');
      const existingColor = findColorBySender(msg.senderId);
      if (existingColor) {
        sendNet({
          type: 'WELCOME',
          targetId: msg.senderId,
          color: existingColor,
          roomCode: online.roomCode,
          slots: online.slots
        });
        return;
      }

      if (state.phase !== 'SETUP') {
        sendNet({ type: 'JOIN_REJECTED', targetId: msg.senderId, reason: 'Game already in progress.' });
        return;
      }

      const openColor = PLAYER_KEYS.find(k => online.slots[k].mode === 'open');
      if (!openColor) {
        sendNet({ type: 'JOIN_REJECTED', targetId: msg.senderId, reason: 'Room is full.' });
        return;
      }

      online.slots[openColor] = { mode: 'human', name: guestName, senderId: msg.senderId };
      sendNet({
        type: 'WELCOME',
        targetId: msg.senderId,
        color: openColor,
        roomCode: online.roomCode,
        slots: online.slots
      });
      sendNet({ type: 'LOBBY_UPDATE', slots: online.slots });
      lobbyConnectionStatus.textContent = `${guestName} joined as ${PLAYERS_CFG[openColor].colorName}!`;
      renderLobbySlots();
      return;
    }

    const senderColor = findColorBySender(msg.senderId);
    if (!senderColor) return;

    if (msg.type === 'LEAVE') {
      const leavingName = online.slots[senderColor].name || PLAYERS_CFG[senderColor].colorName;
      if (state.phase === 'SETUP') {
        online.slots[senderColor] = { mode: 'open', name: '', senderId: null };
        renderLobbySlots();
        sendNet({ type: 'LOBBY_UPDATE', slots: online.slots });
        lobbyConnectionStatus.textContent = `${leavingName} left the lobby.`;
      } else if (state.phase === 'PLAYING') {
        online.slots[senderColor] = { mode: 'open', name: '', senderId: null };
        if (state.players[senderColor]) {
          state.players[senderColor].type = 'ai';
          state.players[senderColor].name = `${leavingName} (Bot)`;
          showToast(`${leavingName} left — Bot took over`, senderColor);
          sendNet({
            type: 'PLAYER_LEFT_BOT',
            color: senderColor,
            name: state.players[senderColor].name,
            snapshot: state.serialize()
          });
          updateScoreboard();
          if (state.getActivePlayerKey() === senderColor && !isAnimating && !aiTimeoutId) {
            state.hasRolled = false;
            state.rollCount = 0;
            startPlayerTurn();
          }
        }
      } else if (state.phase === 'FINISHED') {
        online.slots[senderColor] = { mode: 'open', name: '', senderId: null };
      }
      return;
    }

    if (msg.type === 'ACTION_ROLL') {
      if (state.phase !== 'PLAYING' || isAnimating || aiTimeoutId) return;
      if (state.getActivePlayerKey() !== senderColor) return;
      if (state.hasRolled && (state.getValidMoves().length > 0 || state.rollCount >= state.getMaxRollsForCurrentTurn())) return;
      performAuthoritativeRoll();
      return;
    }

    if (msg.type === 'ACTION_MOVE') {
      if (state.phase !== 'PLAYING' || isAnimating || !state.hasRolled) return;
      if (state.getActivePlayerKey() !== senderColor) return;
      if (!Number.isInteger(msg.pawnId) || msg.pawnId < 0 || msg.pawnId > 3) return;
      const pawn = state.pawns.find(p => p.playerId === senderColor && p.id === msg.pawnId);
      if (!pawn || !state.isValidMove(pawn, state.diceValue)) return;
      performAuthoritativeMove(pawn);
    }
  }

  function joinOnlineRoom() {
    const code = normalizeRoomCode(joinRoomCodeInput.value);
    const brokerIdx = getRoomBroker(code, ROOM_CODE_LENGTH);
    if (brokerIdx === -1) {
      setOnlineStatus('Enter a valid room code.', true);
      return;
    }

    const guestName = sanitizeName(onlinePlayerNameInput.value, 'Player');
    disconnectOnline(false);
    if (!isOnlineAvailable()) {
      failOnlineEntry(OFFLINE_MESSAGE);
      return;
    }
    setOnlineStatus(`Connecting to room ${code}...`);
    createRoomBtn.disabled = true;
    joinRoomBtn.disabled = true;
    online.isHost = false;

    openConnection(
      code,
      brokerIdx,
      () => {
        const sendHello = () => sendNet({ type: 'HELLO', name: guestName });
        sendHello();
        online.helloInterval = setInterval(sendHello, 1500);

        online.joinTimeout = setTimeout(() => {
          if (!online.active) {
            failOnlineEntry('Room not found or host is offline.');
          }
        }, 10000);
      },
      () => failOnlineEntry(OFFLINE_MESSAGE)
    );
  }

  function handleGuestReceiveData(msg) {
    if (msg.type === 'WELCOME' && !online.active && msg.targetId === online.senderId) {
      if (!isValidColor(msg.color)) return;
      const cleanSlots = validateSlots(msg.slots);
      if (!cleanSlots) return;
      const cleanCode = normalizeRoomCode(msg.roomCode);
      if (getRoomBroker(cleanCode, ROOM_CODE_LENGTH) === -1) return;

      if (online.helloInterval) { clearInterval(online.helloInterval); online.helloInterval = null; }
      if (online.joinTimeout) { clearTimeout(online.joinTimeout); online.joinTimeout = null; }
      online.active = true;
      online.roomCode = cleanCode;
      online.myColor = msg.color;
      online.hostSenderId = msg.senderId;
      online.slots = cleanSlots;
      setOnlineStatus('');
      lobbyConnectionStatus.textContent = `Connected as ${PLAYERS_CFG[msg.color].colorName}!`;
      showOnlineLobby();
      return;
    }

    if (msg.type === 'JOIN_REJECTED' && !online.active && msg.targetId === online.senderId) {
      const reason = typeof msg.reason === 'string' ? msg.reason.slice(0, 80) : 'Could not join room.';
      failOnlineEntry(reason);
      return;
    }

    // Ignore all subsequent messages unless active AND strictly sent by the Host
    if (!online.active || msg.senderId !== online.hostSenderId) return;

    if (msg.type === 'LEAVE') {
      leaveOnlineGame('Host left the room.');
      return;
    }

    if (msg.type === 'LOBBY_UPDATE') {
      const cleanSlots = validateSlots(msg.slots);
      if (!cleanSlots) return;
      online.slots = cleanSlots;
      renderLobbySlots();
      return;
    }

    if (msg.type === 'GAME_START') {
      if (!state.loadSnapshot(msg.snapshot)) return;
      online.queue = [];
      enterGameScreen();
      return;
    }

    if (msg.type === 'RETURN_TO_LOBBY') {
      const cleanSlots = validateSlots(msg.slots);
      if (cleanSlots) online.slots = cleanSlots;
      returnToOnlineLobby();
      return;
    }

    online.queue.push(msg);
    processGuestQueue();
  }

  // Plays the host's messages in order, one animation at a time
  function processGuestQueue() {
    while (!isAnimating && online.queue.length > 0) {
      applyHostMessage(online.queue.shift());
    }
  }

  function applyHostMessage(msg) {
    if (msg.type === 'DICE_ROLLED') {
      if (state.phase !== 'PLAYING') return;
      if (!Number.isInteger(msg.roll) || msg.roll < 1 || msg.roll > 6) return;
      if (!Number.isInteger(msg.rollCount) || msg.rollCount < 0 || msg.rollCount > 3) return;
      if (!Number.isInteger(msg.consecutiveSixes) || msg.consecutiveSixes < 0 || msg.consecutiveSixes > 3) return;
      state.diceValue = msg.roll;
      state.hasRolled = true;
      state.rollCount = msg.rollCount;
      state.consecutiveSixes = msg.consecutiveSixes;
      rollBtn.disabled = true;
      rollBtn.textContent = 'Rolling...';
      animateDiceRoll(msg.roll, () => {
        if (state.phase !== 'PLAYING') return;
        handleRollResult();
        processGuestQueue();
      });
      return;
    }

    if (msg.type === 'PAWN_MOVED') {
      if (state.phase !== 'PLAYING') return;
      if (!isValidColor(msg.playerId)) return;
      if (!Number.isInteger(msg.pawnId) || msg.pawnId < 0 || msg.pawnId > 3) return;
      if (!Number.isInteger(msg.diceValue) || msg.diceValue < 1 || msg.diceValue > 6) return;
      clearPawnHighlights();
      const pawn = state.pawns.find(p => p.playerId === msg.playerId && p.id === msg.pawnId);
      if (pawn) {
        state.diceValue = msg.diceValue;
        animatePawnOnly(pawn).then(processGuestQueue);
      }
      return;
    }

    if (msg.type === 'TURN_SYNC') {
      applyGuestTurnSync(msg);
      return;
    }

    if (msg.type === 'PLAYER_LEFT_BOT') {
      if (!isValidColor(msg.color)) return;
      if (!state.loadSnapshot(msg.snapshot)) return;
      const safeName = sanitizeName(msg.name, `${PLAYERS_CFG[msg.color].colorName} Bot`);
      showToast(`${safeName} took over`, msg.color);
      updateScoreboard();
    }
  }

  function applyGuestTurnSync(msg) {
    if (!state.loadSnapshot(msg.snapshot)) return;
    renderPawns();

    if (isValidColor(msg.enteredHome)) {
      playSound('home');
      showToast('Piece Home!', msg.enteredHome);
    }
    if (msg.captureEvent && isValidColor(msg.captureEvent.attacker)) {
      playSound('capture');
      showToast('Captured!', msg.captureEvent.attacker);
    }
    if (msg.extraRoll === true) {
      showToast('Rolled a 6! +1 Roll', state.getActivePlayerKey());
    }

    if (state.phase === 'FINISHED') {
      handleVictory();
    } else {
      startPlayerTurn();
    }
  }

  function renderLobbySlots() {
    if (!online.slots) return;
    lobbySlotsEl.innerHTML = '';

    let activeCount = 0;

    PLAYER_KEYS.forEach(color => {
      const slot = online.slots[color];
      const isOccupiedHuman = slot.mode === 'human';
      const isBot = slot.mode === 'ai';
      if (isOccupiedHuman || isBot) activeCount++;

      const card = document.createElement('div');
      card.className = `lobby-slot slot-${color}${slot.mode === 'off' ? ' is-off' : ''}`;

      const badge = document.createElement('div');
      badge.className = `color-badge badge-${color}`;

      const body = document.createElement('div');
      body.className = 'lobby-slot-body';

      const header = document.createElement('div');
      header.className = 'lobby-slot-header';

      const nameEl = document.createElement('span');
      nameEl.className = 'lobby-slot-name';
      if (isOccupiedHuman) {
        nameEl.textContent = slot.name;
      } else if (isBot) {
        nameEl.textContent = `${PLAYERS_CFG[color].colorName} Bot`;
      } else if (slot.mode === 'open') {
        nameEl.textContent = 'Open Slot';
        nameEl.classList.add('is-open');
      } else {
        nameEl.textContent = 'Off';
        nameEl.classList.add('is-open');
      }
      header.appendChild(nameEl);

      if (color === online.myColor) {
        const youBadge = document.createElement('span');
        youBadge.className = 'lobby-badge badge-you';
        youBadge.textContent = online.isHost ? 'Host · You' : 'You';
        header.appendChild(youBadge);
      } else if (slot.senderId && slot.senderId === online.hostSenderId) {
        const hostBadge = document.createElement('span');
        hostBadge.className = 'lobby-badge';
        hostBadge.textContent = 'Host';
        header.appendChild(hostBadge);
      }

      body.appendChild(header);

      // Host can toggle unoccupied slots between Open / Bot / Off
      if (online.isHost && !isOccupiedHuman) {
        const toggle = document.createElement('div');
        toggle.className = 'type-toggle-group';
        [
          { value: 'open', label: 'Open' },
          { value: 'ai', label: 'Bot' },
          { value: 'off', label: 'Off' }
        ].forEach(opt => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `type-pill${slot.mode === opt.value ? ' active' : ''}`;
          btn.textContent = opt.label;
          btn.addEventListener('click', () => {
            online.slots[color] = {
              mode: opt.value,
              name: opt.value === 'ai' ? `${PLAYERS_CFG[color].colorName} Bot` : '',
              senderId: null
            };
            renderLobbySlots();
            sendNet({ type: 'LOBBY_UPDATE', slots: online.slots });
          });
          toggle.appendChild(btn);
        });
        body.appendChild(toggle);
      }

      card.appendChild(badge);
      card.appendChild(body);
      lobbySlotsEl.appendChild(card);
    });

    if (online.isHost) {
      startOnlineBtn.disabled = activeCount < 2;
      startOnlineBtn.textContent = activeCount < 2 ? 'Need 2+ Players' : 'Start Game';
    }
  }

  function handleStartOnlineGame() {
    if (!online.active || !online.isHost || !online.slots) return;

    const cfg = {};
    PLAYER_KEYS.forEach(color => {
      const slot = online.slots[color];
      if (slot.mode === 'human') {
        cfg[color] = { name: slot.name, type: 'human' };
      } else if (slot.mode === 'ai') {
        cfg[color] = { name: slot.name || `${PLAYERS_CFG[color].colorName} Bot`, type: 'ai' };
      } else {
        cfg[color] = { name: PLAYERS_CFG[color].colorName, type: 'off' };
      }
    });

    const activeCount = Object.values(cfg).filter(p => p.type !== 'off').length;
    if (activeCount < 2) {
      alert('Need at least 2 players or bots to start!');
      return;
    }

    state.setupGame(cfg);
    sendNet({ type: 'GAME_START', snapshot: state.serialize() });
    enterGameScreen();
  }

  function returnToOnlineLobby() {
    clearAllTimers();
    confetti.stop();
    victoryModal.classList.add('hidden');
    eventToast.classList.add('hidden');
    state.phase = 'SETUP';
    isAnimating = false;
    online.queue = [];

    setupScreen.classList.remove('hidden');
    gameScreen.classList.add('hidden');
    boardOverlays.innerHTML = '';

    switchModeTab('online');
    showOnlineLobby();
  }

  // --------------------------------------------------------------------------
  // SVG Board Rendering
  // --------------------------------------------------------------------------
  function renderSvgBoard() {
    const toPx = (val) => val * 100 + 50;
    let svgHtml = '';

    // Defs: warm wood gradient, subtle drop shadow, crisp arrowhead
    svgHtml += `
      <defs>
        <linearGradient id="boardWood" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#ebd5b3" />
          <stop offset="50%" stop-color="#dfbe8e" />
          <stop offset="100%" stop-color="#cfa66e" />
        </linearGradient>
        <radialGradient id="centerGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#fff8ea" stop-opacity="0.7" />
          <stop offset="100%" stop-color="#d4b07a" stop-opacity="0" />
        </radialGradient>
        <filter id="fieldShadow" x="-15%" y="-15%" width="130%" height="130%">
          <feDropShadow dx="0" dy="2" stdDeviation="2" flood-color="#2b1b0e" flood-opacity="0.22" />
        </filter>
        <marker id="arrowhead" markerWidth="10" markerHeight="7" refX="7" refY="3.5" orient="auto">
          <polygon points="0 0, 10 3.5, 0 7" fill="#3a2718" />
        </marker>
      </defs>
    `;

    // Board background with warm walnut border
    svgHtml += `<rect x="6" y="6" width="1088" height="1088" fill="url(#boardWood)" stroke="#4a311d" stroke-width="12" rx="28" />`;
    svgHtml += `<rect x="18" y="18" width="1064" height="1064" fill="none" stroke="rgba(255,248,232,0.35)" stroke-width="3" rx="20" />`;

    // Symmetrical colored corner base pads (centered on 170/930, 220x220)
    const basePads = [
      { x: 60,  y: 60,  color: PLAYERS_CFG.red.colorHex },
      { x: 820, y: 60,  color: PLAYERS_CFG.blue.colorHex },
      { x: 820, y: 820, color: PLAYERS_CFG.green.colorHex },
      { x: 60,  y: 820, color: PLAYERS_CFG.yellow.colorHex }
    ];
    basePads.forEach(pad => {
      svgHtml += `<rect x="${pad.x}" y="${pad.y}" width="220" height="220" rx="32" fill="${pad.color}" fill-opacity="0.14" stroke="${pad.color}" stroke-opacity="0.38" stroke-width="3" />`;
    });

    // Subtle center emblem
    svgHtml += `<circle cx="${toPx(5)}" cy="${toPx(5)}" r="54" fill="url(#centerGlow)" />`;
    svgHtml += `<circle cx="${toPx(5)}" cy="${toPx(5)}" r="34" fill="#f7ead4" stroke="#4a311d" stroke-width="4" />`;
    svgHtml += `<polygon points="550,524 557,542 576,542 561,553 566,571 550,560 534,571 539,553 524,542 543,542" fill="#4a311d" opacity="0.72" />`;

    // Connecting lines
    svgHtml += `<g stroke="#3a2718" stroke-width="5" stroke-linecap="round" fill="none" opacity="0.82">`;

    for (let i = 0; i < TRACK.length; i++) {
      const p1 = TRACK[i];
      const p2 = TRACK[(i + 1) % TRACK.length];
      svgHtml += `<line x1="${toPx(p1.x)}" y1="${toPx(p1.y)}" x2="${toPx(p2.x)}" y2="${toPx(p2.y)}" />`;
    }

    svgHtml += `<line x1="${toPx(0)}" y1="${toPx(5)}" x2="${toPx(4)}" y2="${toPx(5)}" />`;
    svgHtml += `<line x1="${toPx(5)}" y1="${toPx(0)}" x2="${toPx(5)}" y2="${toPx(4)}" />`;
    svgHtml += `<line x1="${toPx(10)}" y1="${toPx(5)}" x2="${toPx(6)}" y2="${toPx(5)}" />`;
    svgHtml += `<line x1="${toPx(5)}" y1="${toPx(10)}" x2="${toPx(5)}" y2="${toPx(6)}" />`;

    svgHtml += `</g>`;

    // Direction Arrows (rendered from PLAYERS_CFG)
    svgHtml += `<g stroke="#3a2718" stroke-width="4" stroke-linecap="round" fill="none" opacity="0.78">`;
    PLAYER_KEYS.forEach(key => {
      const a = PLAYERS_CFG[key].arrow;
      svgHtml += `<line x1="${toPx(a.x1)}" y1="${toPx(a.y1)}" x2="${toPx(a.x2)}" y2="${toPx(a.y2)}" marker-end="url(#arrowhead)" />`;
    });
    svgHtml += `</g>`;

    // Base Pockets
    svgHtml += `<g filter="url(#fieldShadow)">`;
    PLAYER_KEYS.forEach(key => {
      const cfg = PLAYERS_CFG[key];
      cfg.basePockets.forEach(pos => {
        svgHtml += `<circle cx="${toPx(pos.x)}" cy="${toPx(pos.y)}" r="38" fill="${cfg.colorHex}" stroke="#2b1b0e" stroke-width="5" />`;
        svgHtml += `<circle cx="${toPx(pos.x)}" cy="${toPx(pos.y)}" r="28" fill="none" stroke="rgba(255,255,255,0.28)" stroke-width="2" />`;
      });
    });

    // Track Circles
    const R = 36;
    TRACK.forEach((pos, idx) => {
      let fillColor = '#fffdf8';
      let ringColor = null;
      if (idx === PLAYERS_CFG.red.startIndex) { fillColor = PLAYERS_CFG.red.lightHex; ringColor = PLAYERS_CFG.red.colorHex; }
      else if (idx === PLAYERS_CFG.blue.startIndex) { fillColor = PLAYERS_CFG.blue.lightHex; ringColor = PLAYERS_CFG.blue.colorHex; }
      else if (idx === PLAYERS_CFG.green.startIndex) { fillColor = PLAYERS_CFG.green.lightHex; ringColor = PLAYERS_CFG.green.colorHex; }
      else if (idx === PLAYERS_CFG.yellow.startIndex) { fillColor = PLAYERS_CFG.yellow.lightHex; ringColor = PLAYERS_CFG.yellow.colorHex; }

      svgHtml += `<circle cx="${toPx(pos.x)}" cy="${toPx(pos.y)}" r="${R}" fill="${fillColor}" stroke="#2b1b0e" stroke-width="4.5" />`;
      if (ringColor) {
        svgHtml += `<circle cx="${toPx(pos.x)}" cy="${toPx(pos.y)}" r="24" fill="none" stroke="${ringColor}" stroke-width="3" opacity="0.6" />`;
      }
    });

    // Home Path Circles
    PLAYER_KEYS.forEach(key => {
      const cfg = PLAYERS_CFG[key];
      cfg.homePath.forEach(pos => {
        svgHtml += `<circle cx="${toPx(pos.x)}" cy="${toPx(pos.y)}" r="${R}" fill="${cfg.colorHex}" stroke="#2b1b0e" stroke-width="4.5" />`;
        svgHtml += `<circle cx="${toPx(pos.x)}" cy="${toPx(pos.y)}" r="25" fill="none" stroke="rgba(255,255,255,0.3)" stroke-width="2" />`;
      });
    });
    svgHtml += `</g>`;

    boardSvg.innerHTML = svgHtml;
  }

  // --------------------------------------------------------------------------
  // Local Game Start, Screen Transitions & Reset
  // --------------------------------------------------------------------------
  function handleStartLocalGame() {
    const cfg = {
      red: {
        name: sanitizeName(document.getElementById('red-name').value, 'Player 1'),
        type: document.getElementById('red-type').value
      },
      blue: {
        name: sanitizeName(document.getElementById('blue-name').value, 'Player 2'),
        type: document.getElementById('blue-type').value
      },
      green: {
        name: sanitizeName(document.getElementById('green-name').value, 'Player 3'),
        type: document.getElementById('green-type').value
      },
      yellow: {
        name: sanitizeName(document.getElementById('yellow-name').value, 'Player 4'),
        type: document.getElementById('yellow-type').value
      }
    };

    const activeCount = Object.values(cfg).filter(p => p.type !== 'off').length;
    if (activeCount < 2) {
      alert('Please select at least 2 active players!');
      return;
    }

    state.setupGame(cfg);
    enterGameScreen();
  }

  function enterGameScreen() {
    setupScreen.classList.add('hidden');
    gameScreen.classList.remove('hidden');

    if (online.active) {
      gameRoomBadge.classList.remove('hidden');
      gameRoomCodeText.textContent = `Room: ${online.roomCode}`;
      gameMyColorTag.textContent = `You: ${PLAYERS_CFG[online.myColor].colorName}`;
      restartBtnLabel.textContent = online.isHost ? 'Lobby' : 'Leave';
    } else {
      gameRoomBadge.classList.add('hidden');
      restartBtnLabel.textContent = 'Menu';
    }

    createPawnElements();
    startPlayerTurn();
  }

  function handleRestartOrLeave() {
    if (online.active) {
      if (online.isHost) {
        if (!confirm('Return all players to the online lobby?')) return;
        sendNet({ type: 'RETURN_TO_LOBBY', slots: online.slots });
        returnToOnlineLobby();
      } else {
        if (!confirm('Leave this online game?')) return;
        disconnectOnline();
        resetToSetup();
        switchModeTab('online');
        showOnlineEntry();
      }
    } else {
      if (!confirm('Restart and return to setup?')) return;
      resetToSetup();
    }
  }

  function resetToSetup() {
    clearAllTimers();
    confetti.stop();
    victoryModal.classList.add('hidden');
    eventToast.classList.add('hidden');

    state.phase = 'SETUP';
    setupScreen.classList.remove('hidden');
    gameScreen.classList.add('hidden');
    boardOverlays.innerHTML = '';
    isAnimating = false;
  }

  // --------------------------------------------------------------------------
  // Pawns Rendering & Responsive Positioning
  // --------------------------------------------------------------------------
  function createPawnElements() {
    boardOverlays.innerHTML = '';
    state.pawns.forEach(p => {
      if (!state.players[p.playerId]?.active) return;

      const pawnEl = document.createElement('div');
      pawnEl.id = `pawn-${p.playerId}-${p.id}`;
      pawnEl.className = `pawn pawn-${p.playerId}`;
      pawnEl.dataset.playerId = p.playerId;
      pawnEl.dataset.pawnId = p.id;

      boardOverlays.appendChild(pawnEl);
    });
    renderPawns();
  }

  function getPawnCoords(pawn) {
    const cfg = PLAYERS_CFG[pawn.playerId];
    if (pawn.state === 'base') {
      return cfg.basePockets[pawn.position];
    } else if (pawn.state === 'track') {
      return TRACK[pawn.position];
    } else if (pawn.state === 'home') {
      return cfg.homePath[pawn.position];
    }
    return {x: 0, y: 0};
  }

  function setPawnElementCoords(el, coords) {
    const leftPercent = ((coords.x + 0.5) / 11) * 100;
    const topPercent = ((coords.y + 0.5) / 11) * 100;
    el.style.left = `${leftPercent}%`;
    el.style.top = `${topPercent}%`;
  }

  function renderPawns() {
    const cellPawnMap = {};

    state.pawns.forEach(p => {
      if (!state.players[p.playerId]?.active) return;

      const coords = getPawnCoords(p);
      const key = `${coords.x},${coords.y}`;

      if (!cellPawnMap[key]) {
        cellPawnMap[key] = [];
      }

      const el = document.getElementById(`pawn-${p.playerId}-${p.id}`);
      if (el) {
        cellPawnMap[key].push(el);
        el.className = `pawn pawn-${p.playerId}`;
        el.style.transform = '';
      }
    });

    for (const key in cellPawnMap) {
      const elements = cellPawnMap[key];
      const [x, y] = key.split(',').map(Number);
      const count = elements.length;

      elements.forEach((el, index) => {
        setPawnElementCoords(el, { x, y });
        if (count > 1) {
          el.classList.add(`stacked-offset-${index % 4}`);
        }
      });
    }
  }

  // --------------------------------------------------------------------------
  // Turn Flow, Dice & Pawn Movement (Local + Authoritative Online)
  // --------------------------------------------------------------------------
  function isMyTurn() {
    const player = state.getActivePlayer();
    if (!player || player.type !== 'human') return false;
    if (!online.active) return true;
    return state.getActivePlayerKey() === online.myColor;
  }

  function isAuthority() {
    return !online.active || online.isHost;
  }

  function startPlayerTurn() {
    if (state.phase !== 'PLAYING') {
      if (state.phase === 'FINISHED') handleVictory();
      return;
    }

    const pKey = state.getActivePlayerKey();
    const player = state.getActivePlayer();

    gameScreen.dataset.turn = pKey;
    diceCube.className = `dice-cube show-${state.diceValue}`;
    turnIndicator.className = `active-player-indicator ${pKey}`;
    turnPlayerName.textContent = player.name;

    clearPawnHighlights();
    updateScoreboard();

    if (player.type === 'human') {
      if (isMyTurn()) {
        rollBtn.disabled = false;
        rollBtn.textContent = 'Roll Dice';
        turnMessage.textContent = online.active ? 'Your turn — roll dice' : 'Roll dice';
      } else {
        rollBtn.disabled = true;
        rollBtn.textContent = 'Waiting...';
        turnMessage.textContent = `${player.name}'s turn`;
      }
    } else {
      rollBtn.disabled = true;
      rollBtn.textContent = 'Bot rolling...';
      turnMessage.textContent = 'Bot rolling...';
      if (isAuthority()) {
        scheduleTurnAction(handleAIRoll, currentSpeed.rollDelay);
      }
    }
  }

  function handleHumanRoll() {
    if (state.phase !== 'PLAYING' || isAnimating || !isMyTurn()) return;
    rollBtn.disabled = true;
    rollBtn.textContent = 'Rolling...';

    if (online.active && !online.isHost) {
      sendNet({ type: 'ACTION_ROLL' });
      return;
    }

    performAuthoritativeRoll();
  }

  function handleAIRoll() {
    if (state.phase !== 'PLAYING' || isAnimating || !isAuthority()) return;
    performAuthoritativeRoll();
  }

  function performAuthoritativeRoll() {
    const roll = state.rollDice();
    if (online.active && online.isHost) {
      sendNet({
        type: 'DICE_ROLLED',
        roll,
        rollCount: state.rollCount,
        consecutiveSixes: state.consecutiveSixes
      });
    }
    animateDiceRoll(roll, () => {
      if (state.phase !== 'PLAYING') return;
      handleRollResult();
    });
  }

  function animateDiceRoll(finalValue, callback) {
    isAnimating = true;
    playSound('roll');
    diceCube.className = 'dice-cube rolling';

    diceTimer1 = setTimeout(() => {
      if (state.phase !== 'PLAYING') {
        isAnimating = false;
        return;
      }
      diceCube.className = `dice-cube show-${finalValue}`;

      diceTimer2 = setTimeout(() => {
        isAnimating = false;
        if (state.phase !== 'PLAYING') return;
        callback();
      }, 550);
    }, 450);
  }

  function handleRollResult() {
    if (state.phase !== 'PLAYING') return;
    const val = state.diceValue;
    diceCube.className = `dice-cube show-${val}`;

    const validMoves = state.getValidMoves();
    const player = state.getActivePlayer();

    if (validMoves.length === 0) {
      const maxRolls = state.getMaxRollsForCurrentTurn();
      const remainingRolls = maxRolls - state.rollCount;

      if (remainingRolls > 0) {
        turnMessage.textContent = `No moves (${state.rollCount}/${maxRolls})`;

        if (player.type === 'human') {
          if (isMyTurn()) {
            rollBtn.disabled = false;
            rollBtn.textContent = 'Roll Again';
          }
        } else if (isAuthority()) {
          scheduleTurnAction(handleAIRoll, currentSpeed.rollDelay);
        }
      } else {
        turnMessage.textContent = 'No moves';

        if (isAuthority()) {
          scheduleTurnAction(() => {
            if (state.phase !== 'PLAYING') return;
            state.endTurn(false);
            if (online.active && online.isHost) {
              sendNet({
                type: 'TURN_SYNC',
                snapshot: state.serialize()
              });
            }
            startPlayerTurn();
          }, currentSpeed.rollDelay);
        }
      }
    } else {
      if (player.type === 'human') {
        if (isMyTurn()) {
          turnMessage.textContent = `Pick a piece (+${val})`;
          rollBtn.textContent = `Pick a Piece (+${val})`;
          highlightSelectablePawns(validMoves);
        } else {
          turnMessage.textContent = `${player.name} choosing (+${val})`;
          rollBtn.textContent = 'Waiting...';
        }
      } else if (isAuthority()) {
        scheduleTurnAction(() => {
          if (state.phase !== 'PLAYING') return;
          const bestPawn = state.getBestAIMove();
          performAuthoritativeMove(bestPawn);
        }, currentSpeed.moveDelay);
      }
    }
  }

  function highlightSelectablePawns(pawns) {
    pawns.forEach(p => {
      const el = document.getElementById(`pawn-${p.playerId}-${p.id}`);
      if (el) {
        el.classList.add('selectable');
        el.style.pointerEvents = 'auto';

        const clickHandler = () => {
          if (isAnimating || state.phase !== 'PLAYING' || !isMyTurn()) return;
          clearPawnHighlights();

          if (online.active && !online.isHost) {
            sendNet({ type: 'ACTION_MOVE', pawnId: p.id });
            return;
          }

          performAuthoritativeMove(p);
        };

        el._clickHandler = clickHandler;
        el.addEventListener('click', clickHandler);
      }
    });
  }

  function clearPawnHighlights() {
    state.pawns.forEach(p => {
      const el = document.getElementById(`pawn-${p.playerId}-${p.id}`);
      if (el) {
        el.classList.remove('selectable');
        if (el._clickHandler) {
          el.removeEventListener('click', el._clickHandler);
          el._clickHandler = null;
        }
      }
    });
  }

  function calculatePawnPathCoords(pawn, diceVal) {
    const coordsPath = [];
    const cfg = PLAYERS_CFG[pawn.playerId];

    if (pawn.state === 'base') {
      coordsPath.push(TRACK[cfg.startIndex]);
    } else if (pawn.state === 'track') {
      for (let i = 1; i <= diceVal; i++) {
        const step = pawn.stepCount + i;
        if (step <= 35) {
          coordsPath.push(TRACK[(pawn.position + i) % 36]);
        } else if (cfg.homePath[step - 36]) {
          coordsPath.push(cfg.homePath[step - 36]);
        }
      }
    } else if (pawn.state === 'home') {
      for (let i = 1; i <= diceVal; i++) {
        const nextPos = pawn.position + i;
        if (cfg.homePath[nextPos]) {
          coordsPath.push(cfg.homePath[nextPos]);
        }
      }
    }
    return coordsPath;
  }

  async function animatePawnOnly(pawn) {
    if (!pawn || state.phase !== 'PLAYING') return;
    isAnimating = true;
    const coordsPath = calculatePawnPathCoords(pawn, state.diceValue);
    const el = document.getElementById(`pawn-${pawn.playerId}-${pawn.id}`);

    if (el) {
      el.className = `pawn pawn-${pawn.playerId}`;
    }

    for (let i = 0; i < coordsPath.length; i++) {
      if (state.phase !== 'PLAYING') {
        isAnimating = false;
        return;
      }
      const coords = coordsPath[i];

      await new Promise(resolve => {
        playSound('move');
        if (el) {
          setPawnElementCoords(el, coords);
        }
        setTimeout(resolve, currentSpeed.animStep);
      });
    }

    isAnimating = false;
  }

  async function performAuthoritativeMove(pawn) {
    if (!pawn || state.phase !== 'PLAYING' || !isAuthority()) return;

    if (online.active && online.isHost) {
      sendNet({
        type: 'PAWN_MOVED',
        playerId: pawn.playerId,
        pawnId: pawn.id,
        diceValue: state.diceValue
      });
    }

    await animatePawnOnly(pawn);

    if (state.phase !== 'PLAYING') return;

    const result = state.movePawn(pawn);
    const enteredHome = result && result.oldState !== 'home' && pawn.state === 'home' ? pawn.playerId : null;
    const captureEvent = result ? result.captureEvent : null;

    if (enteredHome) {
      playSound('home');
      showToast('Piece Home!', enteredHome);
    }
    if (captureEvent) {
      playSound('capture');
      showToast('Captured!', captureEvent.attacker);
    }

    renderPawns();

    const turnChanged = state.endTurn();
    const extraRoll = state.phase === 'PLAYING' && !turnChanged && state.diceValue === 6;

    if (online.active && online.isHost) {
      sendNet({
        type: 'TURN_SYNC',
        snapshot: state.serialize(),
        enteredHome,
        captureEvent,
        extraRoll
      });
    }

    if (state.phase === 'FINISHED') {
      handleVictory();
    } else {
      if (extraRoll) {
        showToast('Rolled a 6! +1 Roll', state.getActivePlayerKey());
      }
      startPlayerTurn();
    }
  }

  // --------------------------------------------------------------------------
  // Scoreboard & Victory Modal
  // --------------------------------------------------------------------------
  function updateScoreboard() {
    scoreboardList.innerHTML = '';

    PLAYER_KEYS.forEach(key => {
      const player = state.players[key];
      if (!player?.active) return;

      const pawns = state.pawns.filter(p => p.playerId === key);
      const card = document.createElement('div');
      card.className = `score-card ${key}`;

      if (state.getActivePlayerKey() === key && state.phase === 'PLAYING') {
        card.classList.add('active-turn');
      }

      const info = document.createElement('div');
      info.className = 'score-player-info';

      const dot = document.createElement('div');
      dot.className = `score-color-dot ${key}`;

      const nameSpan = document.createElement('span');
      nameSpan.className = 'score-player-name';
      nameSpan.textContent = player.name;

      const typeTag = document.createElement('span');
      typeTag.className = 'score-type-tag';
      if (online.active && key === online.myColor) {
        typeTag.textContent = 'YOU';
      } else {
        typeTag.textContent = player.type === 'human' ? 'P' : 'BOT';
      }

      info.appendChild(dot);
      info.appendChild(nameSpan);
      info.appendChild(typeTag);

      const pawnsDiv = document.createElement('div');
      pawnsDiv.className = 'score-pawns-container';

      pawns.forEach(p => {
        const pDot = document.createElement('div');
        pDot.className = 'score-pawn-dot';
        pDot.textContent = p.id + 1;

        if (p.state === 'base') pDot.classList.add('in-base');
        if (p.state === 'track') pDot.classList.add('on-track');
        if (p.state === 'home') pDot.classList.add('at-goal');

        pawnsDiv.appendChild(pDot);
      });

      const topRow = document.createElement('div');
      topRow.className = 'score-top-row';
      topRow.appendChild(info);
      topRow.appendChild(pawnsDiv);

      const totalSteps = pawns.reduce((acc, p) => acc + Math.max(0, p.stepCount + 1), 0);
      const pct = Math.min(100, Math.round((totalSteps / (4 * 40)) * 100));
      const progressTrack = document.createElement('div');
      progressTrack.className = 'score-progress-track';
      const progressFill = document.createElement('div');
      progressFill.className = 'score-progress-fill';
      progressFill.style.width = `${pct}%`;
      progressTrack.appendChild(progressFill);

      card.appendChild(topRow);
      card.appendChild(progressTrack);
      scoreboardList.appendChild(card);
    });
  }

  function handleVictory() {
    playSound('win');
    confetti.start();
    const winner = state.players[state.winner];
    winnerTitle.textContent = 'Victory!';
    winnerMessage.textContent = '';
    const strong = document.createElement('strong');
    strong.textContent = winner ? winner.name : 'Player';
    winnerMessage.appendChild(strong);
    winnerMessage.appendChild(document.createTextNode(' got all pieces home!'));
    victoryRestartBtn.textContent = online.active ? 'Back to Lobby' : 'Play Again';
    victoryModal.classList.remove('hidden');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
