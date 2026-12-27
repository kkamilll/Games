'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const {
  MQTT_BROKERS, connectToRoom, createRoomCode, getRoomBroker, normalizeRoomCode, parseRoomMessage, publishToRoom, secureRandomInt
} = require('../shared/room.js');

class FakeClient extends EventEmitter {
  connected = true;
  ended = false;
  published = [];
  subscribe(topic, options, callback) { callback(null); }
  publish(topic, payload) { this.published.push({ topic, payload }); }
  end() { this.ended = true; }
}

function connect(t, options = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const client = new FakeClient();
  const calls = [];
  globalThis.mqtt = { connect: (url) => { client.url = url; return client; } };
  connectToRoom({
    brokerIdx: 0,
    topic: 'room/ABCDE',
    senderId: 'me',
    isCurrent: () => true,
    onReady: () => calls.push('ready'),
    onMessage: (msg) => calls.push(msg.type),
    onFail: () => calls.push('fail'),
    onConnectionLost: () => calls.push('lost'),
    ...options
  });
  return { client, calls };
}

const packet = (data) => Buffer.from(JSON.stringify(data));

test('a room code points guests to the broker used by the host', () => {
  for (const length of [5, 6]) {
    MQTT_BROKERS.forEach((_, brokerIdx) => {
      for (let i = 0; i < 200; i++) assert.equal(getRoomBroker(createRoomCode(length, brokerIdx), length), brokerIdx);
    });
  }
  for (const code of ['', 'ABC', 'ABCDEF', '2ABCDEF']) assert.equal(getRoomBroker(code, 5), -1);
});

test('typed room codes are normalized', () => {
  assert.equal(normalizeRoomCode(' ab-c3 e '), 'ABC3E');
  assert.equal(normalizeRoomCode(null), '');
});

test('random numbers cover the whole range', () => {
  const values = new Set(Array.from({ length: 1000 }, () => secureRandomInt(6)));
  assert.deepEqual([...values].sort(), [0, 1, 2, 3, 4, 5]);
});

test('malformed, oversized and own messages are ignored', () => {
  assert.equal(parseRoomMessage(Buffer.from('{oops'), 'me'), null);
  assert.equal(parseRoomMessage(packet([1]), 'me'), null);
  assert.equal(parseRoomMessage(packet({ type: 'HELLO' }), 'me'), null);
  assert.equal(parseRoomMessage(packet({ senderId: 'me', msgId: '1' }), 'me'), null);
  assert.equal(parseRoomMessage(packet({ senderId: 'x', msgId: '1', pad: 'x'.repeat(20000) }), 'me'), null);
  assert.equal(parseRoomMessage(packet({ senderId: 'x', msgId: '1', type: 'HELLO' }), 'me').type, 'HELLO');
});

test('each message is delivered once', (t) => {
  const { client, calls } = connect(t);
  client.emit('connect');
  const hello = packet({ type: 'HELLO', senderId: 'x', msgId: '1' });
  client.emit('message', 'room/ABCDE', hello);
  client.emit('message', 'room/ABCDE', hello);
  client.emit('message', 'room/OTHER', packet({ type: 'OTHER', senderId: 'x', msgId: '2' }));
  assert.deepEqual(calls, ['ready', 'HELLO']);
});

test('a broker that does not answer fails once and is closed', (t) => {
  const { client, calls } = connect(t, { brokerIdx: 1 });
  assert.equal(client.url, MQTT_BROKERS[1]);
  t.mock.timers.tick(10000);
  client.emit('error', new Error('late'));
  client.emit('connect');
  assert.deepEqual(calls, ['fail']);
  assert.equal(client.ended, true);
});

test('a cancelled attempt never calls back', (t) => {
  const { client, calls } = connect(t, { isCurrent: () => false });
  client.emit('connect');
  t.mock.timers.tick(10000);
  assert.deepEqual(calls, []);
});

test('losing an open connection is reported', (t) => {
  const { client, calls } = connect(t);
  client.emit('close');
  client.emit('connect');
  client.emit('close');
  assert.deepEqual(calls, ['ready', 'lost']);
});

test('messages are published only while connected, with unique ids', () => {
  const client = new FakeClient();
  publishToRoom(client, 'room/A', 'me', { type: 'A' });
  publishToRoom(client, 'room/A', 'me', { type: 'B' });
  client.connected = false;
  publishToRoom(client, 'room/A', 'me', { type: 'C' });
  publishToRoom(null, 'room/A', 'me', { type: 'D' });
  const sent = client.published.map(({ payload }) => JSON.parse(payload));
  assert.deepEqual(sent.map((m) => m.type), ['A', 'B']);
  assert.notEqual(sent[0].msgId, sent[1].msgId);
});
