'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { GameState, PLAYERS_CFG, PLAYER_KEYS, TRACK, sanitizeName, validateSlots, validateSnapshot } = require('../ludo/src/game.js');

function newGame(types = { red: 'human', blue: 'human', green: 'off', yellow: 'off' }) {
  const game = new GameState();
  game.setupGame(Object.fromEntries(PLAYER_KEYS.map((key) => [key, { name: key, type: types[key] }])));
  return game;
}

/** Puts a piece on the track the given number of steps after its start field. */
function place(game, color, id, stepCount) {
  const pawn = game.pawns.find((p) => p.playerId === color && p.id === id);
  const position = (PLAYERS_CFG[color].startIndex + stepCount) % 36;
  return Object.assign(pawn, { state: 'track', position, stepCount });
}

function placeHome(game, color, id, position) {
  const pawn = game.pawns.find((p) => p.playerId === color && p.id === id);
  return Object.assign(pawn, { state: 'home', position, stepCount: 36 + position });
}

test('the track has 36 different fields', () => {
  assert.equal(new Set(TRACK.map(({ x, y }) => `${x},${y}`)).size, 36);
});

test('leaving the base takes a six', () => {
  const game = newGame();
  game.rollDice(5);
  assert.equal(game.getValidMoves().length, 0);
  game.rollDice(6);
  assert.equal(game.getValidMoves().length, 4);
  const { pawn } = game.movePawn(game.pawns[0]);
  assert.deepEqual([pawn.state, pawn.position], ['track', PLAYERS_CFG.red.startIndex]);
});

test('a player with no pieces on the track gets three rolls', () => {
  const game = newGame();
  assert.equal(game.getMaxRollsForCurrentTurn(), 3);
  place(game, 'red', 0, 4);
  assert.equal(game.getMaxRollsForCurrentTurn(), 1);
});

test('landing on an opponent sends the piece back to base', () => {
  const game = newGame();
  const red = place(game, 'red', 0, 8);
  const blue = place(game, 'blue', 0, 2);
  game.rollDice(3);
  const { captureEvent } = game.movePawn(red);
  assert.equal(captureEvent.victim, 'blue');
  assert.deepEqual([blue.state, blue.stepCount], ['base', -1]);
});

test('a piece cannot land on another piece of the same color', () => {
  const game = newGame();
  const pawn = place(game, 'red', 0, 1);
  place(game, 'red', 1, 4);
  game.rollDice(3);
  assert.equal(game.isValidMove(pawn, 3), false);
  assert.equal(game.movePawn(pawn), null);
});

test('entering the home lane takes an exact roll', () => {
  const game = newGame();
  const pawn = place(game, 'red', 0, 35);
  assert.equal(game.isValidMove(pawn, 5), false);
  game.rollDice(4);
  game.movePawn(pawn);
  assert.deepEqual([pawn.state, pawn.position], ['home', 3]);
});

test('the game ends when all four pieces are home', () => {
  const game = newGame();
  [3, 2, 1].forEach((position, id) => placeHome(game, 'red', id, position));
  const last = place(game, 'red', 3, 35);
  game.rollDice(1);
  game.movePawn(last);
  assert.deepEqual([game.phase, game.winner], ['FINISHED', 'red']);
});

test('a six gives another roll, but not after three in a row', () => {
  const game = newGame();
  place(game, 'red', 0, 0);
  for (const expected of ['red', 'red', 'blue']) {
    game.rollDice(6);
    game.endTurn();
    assert.equal(game.getActivePlayerKey(), expected);
  }
});

test('turns skip colors that are not playing', () => {
  const game = newGame({ red: 'human', blue: 'off', green: 'ai', yellow: 'off' });
  game.rollDice(1);
  game.endTurn();
  assert.equal(game.getActivePlayerKey(), 'green');
});

test('the bot prefers a capture to any other move', () => {
  const game = newGame();
  place(game, 'red', 0, 20);
  const attacker = place(game, 'red', 1, 8);
  place(game, 'blue', 0, 2);
  game.rollDice(3);
  assert.equal(game.getBestAIMove(), attacker);
});

test('snapshots survive a round trip and reject bad data', () => {
  const game = newGame();
  place(game, 'red', 0, 10);
  const snapshot = JSON.parse(JSON.stringify(game.serialize()));
  assert.deepEqual(validateSnapshot(snapshot), snapshot);
  assert.equal(new GameState().loadSnapshot(snapshot), true);

  assert.equal(validateSnapshot(null), null);
  assert.equal(validateSnapshot({ ...snapshot, diceValue: 7 }), null);
  assert.equal(validateSnapshot({ ...snapshot, winner: 'pink' }), null);
  assert.equal(validateSnapshot({ ...snapshot, pawns: snapshot.pawns.slice(1) }), null);
});

test('lobby data and names are cleaned', () => {
  assert.equal(sanitizeName('  Ann\u0000a  ', 'Player'), 'Anna');
  assert.equal(sanitizeName('', 'Player'), 'Player');
  assert.equal(sanitizeName('x'.repeat(40), 'Player').length, 12);
  assert.equal(validateSlots({ red: { mode: 'admin' } }), null);
});

test('four bots always finish the game with one winner', () => {
  for (let round = 0; round < 20; round++) {
    const game = newGame({ red: 'ai', blue: 'ai', green: 'ai', yellow: 'ai' });
    let rolls = 0;
    while (game.phase === 'PLAYING' && rolls < 20000) {
      rolls += 1;
      game.rollDice();
      const pawn = game.getBestAIMove();
      if (pawn) {
        game.movePawn(pawn);
        game.endTurn();
      } else if (game.rollCount >= game.getMaxRollsForCurrentTurn()) {
        game.endTurn(false);
      }
      assert.ok(validateSnapshot(game.serialize()), 'invalid state');
      const cells = game.pawns.map((p) => `${p.state === 'track' ? '' : p.playerId}${p.state}${p.position}`);
      assert.equal(new Set(cells).size, 16, 'two pieces share a field');
    }
    assert.equal(game.phase, 'FINISHED');
  }
});
