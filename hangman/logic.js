'use strict';

// Hangman rules, independent of the DOM and the network.

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const MAX_MISTAKES = 9;
const MAX_TEXT_LENGTH = 32;

function isLetter(char) {
  return typeof char === 'string' && /^[A-Z]$/.test(char);
}

function cleanText(raw) {
  if (typeof raw !== 'string') return '';
  return Array.from(raw.trim().replace(/\s+/g, ' ')).slice(0, MAX_TEXT_LENGTH).join('').trim();
}

/** Returns the word in upper case, or '' if it has fewer than two letters to guess. */
function sanitizeWord(raw) {
  const word = cleanText(cleanText(raw).toUpperCase());
  return Array.from(word).filter(isLetter).length >= 2 ? word : '';
}

function hideWord(word) {
  return Array.from(word).map((char) => (isLetter(char) ? '_' : char));
}

/** Uncovers a letter in place and returns whether the word contains it. */
function revealLetter(word, hiddenWord, letter) {
  let found = false;
  Array.from(word).forEach((char, i) => {
    if (char === letter) {
      hiddenWord[i] = letter;
      found = true;
    }
  });
  return found;
}

function isSolved(hiddenWord) {
  return !hiddenWord.includes('_');
}

function getHintLetters(word, hiddenWord) {
  return [...new Set(Array.from(word).filter((_, i) => hiddenWord[i] === '_'))];
}

if (typeof module !== 'undefined') {
  module.exports = {
    ALPHABET, MAX_MISTAKES, cleanText, getHintLetters, hideWord, isLetter, isSolved, revealLetter, sanitizeWord
  };
}
