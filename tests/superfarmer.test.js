'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ANIMALS, CUBE1, CUBE2, TRADES, WIN_ANIMALS, breed, findTrade, foxAttack, hasWon,
  isValidRoll, makeFarm, parseStateSync, runAITrades, tradeAnimals, wolfAttack
} = require('../superfarmer/logic.js');

/** Returns a farm with the given animals and a bank holding all the others. */
function setup(animals = {}) {
  const farm = { ...makeFarm(), ...animals };
  const herd = makeFarm(true);
  for (const animal in farm) herd[animal] -= farm[animal];
  return { farm, herd };
}

function assertNothingLost({ farm, herd }) {
  for (const animal in ANIMALS) {
    assert.ok(farm[animal] >= 0 && herd[animal] >= 0, `${animal} is negative`);
    assert.equal(farm[animal] + herd[animal], ANIMALS[animal].herdStart, animal);
  }
}

test('both dice have 12 sides', () => {
  assert.equal(CUBE1.length, 12);
  assert.equal(CUBE2.length, 12);
});

test('a pair on the dice gives one animal', () => {
  const { farm, herd } = setup();
  assert.deepEqual(breed(farm, herd, 'rabbit', 'rabbit').gains, { rabbit: 1 });
});

test('animals on the farm count towards pairs', () => {
  const s = setup({ rabbit: 5, sheep: 1 });
  assert.deepEqual(breed(s.farm, s.herd, 'rabbit', 'sheep').gains, { rabbit: 3, sheep: 1 });
  assertNothingLost(s);
});

test('a single animal on the dice gives nothing to an empty farm', () => {
  const { farm, herd } = setup();
  assert.deepEqual(breed(farm, herd, 'cow', 'horse'), { gains: {}, bankEmpty: false });
});

test('breeding stops when the bank runs out', () => {
  const { farm, herd } = setup({ horse: 5 });
  assert.deepEqual(breed(farm, herd, 'rabbit', 'horse').gains, { horse: 1 });
  assert.equal(breed(farm, herd, 'rabbit', 'horse').bankEmpty, true);
});

test('the wolf leaves only horses', () => {
  const s = setup({ rabbit: 4, sheep: 2, cow: 1, horse: 1, smallDog: 1 });
  assert.deepEqual(wolfAttack(s.farm, s.herd), { blocked: false, lost: { rabbit: 4, sheep: 2, cow: 1, smallDog: 1 } });
  assert.deepEqual(s.farm, { ...makeFarm(), horse: 1 });
  assertNothingLost(s);
});

test('a big dog stops the wolf and returns to the bank', () => {
  const s = setup({ rabbit: 4, bigDog: 1 });
  assert.equal(wolfAttack(s.farm, s.herd).blocked, true);
  assert.deepEqual(s.farm, { ...makeFarm(), rabbit: 4 });
  assertNothingLost(s);
});

test('the fox takes rabbits unless a small dog is there', () => {
  const s = setup({ rabbit: 4, sheep: 1, smallDog: 1 });
  assert.deepEqual(foxAttack(s.farm, s.herd), { blocked: true, lost: 0 });
  assert.deepEqual(foxAttack(s.farm, s.herd), { blocked: false, lost: 4 });
  assert.equal(s.farm.sheep, 1);
  assertNothingLost(s);
});

test('every trade can be reversed', () => {
  for (const { fa, ta, fc, tc } of TRADES) {
    const back = findTrade(ta, fa);
    assert.ok(back, `${ta} to ${fa}`);
    assert.deepEqual([back.fc, back.tc], [tc, fc]);
  }
});

test('a trade needs enough animals on the farm and in the bank', () => {
  const poor = setup({ rabbit: 5 });
  assert.equal(tradeAnimals(poor.farm, poor.herd, findTrade('rabbit', 'sheep')), false);

  const s = setup({ rabbit: 6 });
  s.herd.sheep = 0;
  assert.equal(tradeAnimals(s.farm, s.herd, findTrade('rabbit', 'sheep')), false);
  s.herd.sheep = 24;
  assert.equal(tradeAnimals(s.farm, s.herd, findTrade('rabbit', 'sheep')), true);
  assertNothingLost(s);
});

test('winning takes one of each species', () => {
  const { farm } = setup({ rabbit: 1, sheep: 1, pig: 1, cow: 1 });
  assert.equal(hasWon(farm), false);
  farm.horse = 1;
  assert.equal(hasWon(farm), true);
});

test('messages from the opponent are validated', () => {
  assert.equal(isValidRoll('wolf', 'fox'), true);
  assert.equal(isValidRoll('fox', 'wolf'), false);
  assert.equal(isValidRoll('<img>', undefined), false);
  assert.equal(findTrade('rabbit', 'horse'), null);
  assert.equal(findTrade('<img src=x onerror=alert(1)>', 'sheep'), null);
});

test('a state sync is accepted only when no animals appear or disappear', () => {
  const { farm, herd } = setup({ rabbit: 3 });
  const sync = { herd, farms: [farm, makeFarm()] };
  assert.deepEqual(parseStateSync(sync), sync);
  assert.equal(parseStateSync({ herd, farms: [{ ...farm, horse: 1 }, makeFarm()] }), null);
  assert.equal(parseStateSync({ herd, farms: [{ ...farm, rabbit: '3' }, makeFarm()] }), null);
  assert.equal(parseStateSync({ herd, farms: [farm] }), null);
  assert.equal(parseStateSync(null), null);
});

test('the computer finishes its games without breaking the bank', () => {
  const random = (cube) => cube[Math.floor(Math.random() * cube.length)];
  for (let game = 0; game < 50; game++) {
    const s = setup();
    let turns = 0;
    while (!hasWon(s.farm) && turns < 5000) {
      turns += 1;
      runAITrades(s.farm, s.herd);
      const [r1, r2] = [random(CUBE1), random(CUBE2)];
      if (r1 === 'wolf') wolfAttack(s.farm, s.herd);
      if (r2 === 'fox') foxAttack(s.farm, s.herd);
      if (r1 !== 'wolf' && r2 !== 'fox') breed(s.farm, s.herd, r1, r2);
      const owned = WIN_ANIMALS.filter((animal) => s.farm[animal] > 0).length;
      runAITrades(s.farm, s.herd);
      assert.ok(WIN_ANIMALS.filter((animal) => s.farm[animal] > 0).length >= owned, 'a trade lost a species');
      assertNothingLost(s);
    }
    assert.ok(hasWon(s.farm), `no winner after ${turns} turns`);
  }
});
