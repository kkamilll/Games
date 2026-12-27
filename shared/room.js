'use strict';

// Online rooms over public MQTT brokers, shared by all games.
// A room is an MQTT topic. The room code also tells guests which broker the host is on.

const MQTT_BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt'
];
const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ3456789';
const BACKUP_BROKER_PREFIX = '2';
const CONNECT_TIMEOUT_MS = 6500;
const MAX_PAYLOAD_BYTES = 16384;
const MAX_SEEN_MESSAGES = 400;

let messageCounter = 0;

function secureRandomInt(max) {
  const limit = Math.floor(0x100000000 / max) * max;
  const buffer = new Uint32Array(1);
  do {
    globalThis.crypto.getRandomValues(buffer);
  } while (buffer[0] >= limit);
  return buffer[0] % max;
}

function randomString(chars, length) {
  return Array.from({ length }, () => chars[secureRandomInt(chars.length)]).join('');
}

function createSenderId(prefix) {
  return `${prefix}_${randomString('abcdefghijklmnopqrstuvwxyz0123456789', 16)}`;
}

function createRoomCode(length, brokerIdx = 0) {
  const code = randomString(ROOM_CODE_CHARS, length);
  return brokerIdx === 0 ? code : BACKUP_BROKER_PREFIX + code;
}

function normalizeRoomCode(raw) {
  return String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Returns the index of the broker that hosts the room, or -1 if the code is invalid. */
function getRoomBroker(code, length) {
  if (code.length === length) return 0;
  if (code.length === length + 1 && code.startsWith(BACKUP_BROKER_PREFIX)) return 1;
  return -1;
}

function isOnlineAvailable() {
  return typeof globalThis.mqtt !== 'undefined';
}

function parseRoomMessage(payload, ownSenderId) {
  if (!payload || payload.length > MAX_PAYLOAD_BYTES) return null;
  let msg;
  try {
    msg = JSON.parse(payload.toString());
  } catch {
    return null;
  }
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return null;
  if (typeof msg.senderId !== 'string' || !msg.senderId || msg.senderId.length > 64) return null;
  if (typeof msg.msgId !== 'string' || !msg.msgId || msg.msgId.length > 96) return null;
  return msg.senderId === ownSenderId ? null : msg;
}

function publishToRoom(client, topic, senderId, payload) {
  if (!client?.connected || !topic) return;
  messageCounter += 1;
  const envelope = { ...payload, senderId, msgId: `${senderId}_${messageCounter}` };
  client.publish(topic, JSON.stringify(envelope), { qos: 1 });
}

/**
 * Connects to one broker and joins the room topic. Callbacks are skipped once
 * isCurrent(client) is false, so a cancelled attempt cannot come back to life.
 */
function connectToRoom({ brokerIdx, topic, senderId, isCurrent, onReady, onMessage, onFail, onConnectionLost }) {
  const client = globalThis.mqtt.connect(MQTT_BROKERS[brokerIdx], {
    clientId: senderId,
    clean: true,
    connectTimeout: 6000,
    reconnectPeriod: 3000,
    keepalive: 25,
    will: {
      topic,
      payload: JSON.stringify({ type: 'LEAVE', senderId, msgId: `${senderId}_will` }),
      qos: 1,
      retain: false
    }
  });
  const seen = new Set();
  let ready = false;
  let failed = false;

  const fail = () => {
    if (ready || failed) return;
    failed = true;
    clearTimeout(guard);
    client.end(true);
    if (isCurrent(client)) onFail();
  };
  const guard = setTimeout(fail, CONNECT_TIMEOUT_MS);

  client.on('connect', () => {
    if (failed || !isCurrent(client)) return;
    client.subscribe(topic, { qos: 1 }, (err) => {
      if (failed || ready || !isCurrent(client)) return;
      if (err) {
        fail();
        return;
      }
      ready = true;
      clearTimeout(guard);
      onReady();
    });
  });

  client.on('message', (messageTopic, payload) => {
    if (!isCurrent(client) || messageTopic !== topic) return;
    const msg = parseRoomMessage(payload, senderId);
    if (!msg || seen.has(msg.msgId)) return;
    seen.add(msg.msgId);
    if (seen.size > MAX_SEEN_MESSAGES) seen.delete(seen.values().next().value);
    onMessage(msg);
  });

  client.on('error', fail);
  client.on('close', () => {
    if (ready && isCurrent(client)) onConnectionLost();
  });

  return client;
}

if (typeof module !== 'undefined') {
  module.exports = {
    MQTT_BROKERS, connectToRoom, createRoomCode, createSenderId, getRoomBroker,
    normalizeRoomCode, parseRoomMessage, publishToRoom, secureRandomInt
  };
}
