'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanText, getHintLetters, hideWord, isLetter, isSolved, revealLetter, sanitizeWord } = require('../hangman/logic.js');

test('sanitizeWord normalizes spaces and letter case', () => {
  assert.equal(sanitizeWord('  new   york '), 'NEW YORK');
});

test('sanitizeWord rejects words with fewer than two letters to guess', () => {
  for (const word of ['', 'a', '123', '!?', null, 42]) assert.equal(sanitizeWord(word), '');
});

test('text is limited to 32 characters without splitting emoji', () => {
  assert.equal(cleanText('x'.repeat(50)).length, 32);
  assert.equal(Array.from(cleanText('🐱'.repeat(50))).length, 32);
});

test('only single letters A-Z are accepted as guesses', () => {
  assert.ok(isLetter('A'));
  for (const value of ['', 'AB', 'a', 'Ł', '1', undefined]) assert.equal(isLetter(value), false);
});

test('spaces, digits and symbols are visible from the start', () => {
  assert.deepEqual(hideWord('R2-D2 A'), ['_', '2', '-', '_', '2', ' ', '_']);
});

test('a guess uncovers every occurrence of the letter', () => {
  const hidden = hideWord('BANANA');
  assert.equal(revealLetter('BANANA', hidden, 'A'), true);
  assert.deepEqual(hidden, ['_', 'A', '_', 'A', '_', 'A']);
  assert.equal(revealLetter('BANANA', hidden, 'X'), false);
});

test('letters after an emoji stay in the right place', () => {
  const word = 'CAT🐱DOG';
  const hidden = hideWord(word);
  for (const letter of 'CATDOG') revealLetter(word, hidden, letter);
  assert.equal(hidden.join(''), word);
  assert.ok(isSolved(hidden));
});

test('hints offer each hidden letter once', () => {
  const hidden = hideWord('BANANA');
  revealLetter('BANANA', hidden, 'B');
  assert.deepEqual(getHintLetters('BANANA', hidden), ['A', 'N']);
});
