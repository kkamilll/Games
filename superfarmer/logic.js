'use strict';

// Super Farmer rules, independent of the DOM and the network.

const ANIMALS = {
  rabbit:   { emoji: '🐰', name: 'Rabbit',    herdStart: 60 },
  sheep:    { emoji: '🐑', name: 'Sheep',     herdStart: 24 },
  pig:      { emoji: '🐷', name: 'Pig',       herdStart: 20 },
  cow:      { emoji: '🐮', name: 'Cow',       herdStart: 12 },
  horse:    { emoji: '🐴', name: 'Horse',     herdStart: 6 },
  smallDog: { emoji: '🐕', name: 'Small Dog', herdStart: 4 },
  bigDog:   { emoji: '🐩', name: 'Big Dog',   herdStart: 2 }
};

const WIN_ANIMALS = ['rabbit', 'sheep', 'pig', 'cow', 'horse'];

// Two 12-sided dice. Only the first has a wolf and only the second has a fox.
const CUBE1 = ['rabbit', 'rabbit', 'rabbit', 'rabbit', 'rabbit', 'rabbit', 'sheep', 'sheep', 'sheep', 'pig', 'cow', 'wolf'];
const CUBE2 = ['rabbit', 'rabbit', 'rabbit', 'rabbit', 'rabbit', 'rabbit', 'sheep', 'sheep', 'pig', 'pig', 'horse', 'fox'];

// fc/fa: count and animal given, tc/ta: count and animal received
const TRADES = [
  { fc: 6, tc: 1, fa: 'rabbit',   ta: 'sheep' },
  { fc: 2, tc: 1, fa: 'sheep',    ta: 'pig' },
  { fc: 3, tc: 1, fa: 'pig',      ta: 'cow' },
  { fc: 2, tc: 1, fa: 'cow',      ta: 'horse' },
  { fc: 1, tc: 1, fa: 'sheep',    ta: 'smallDog' },
  { fc: 1, tc: 1, fa: 'cow',      ta: 'bigDog' },
  { fc: 1, tc: 6, fa: 'sheep',    ta: 'rabbit' },
  { fc: 1, tc: 2, fa: 'pig',      ta: 'sheep' },
  { fc: 1, tc: 3, fa: 'cow',      ta: 'pig' },
  { fc: 1, tc: 2, fa: 'horse',    ta: 'cow' },
  { fc: 1, tc: 1, fa: 'smallDog', ta: 'sheep' },
  { fc: 1, tc: 1, fa: 'bigDog',   ta: 'cow' }
];

function makeFarm(isHerd = false) {
  return Object.fromEntries(Object.keys(ANIMALS).map((k) => [k, isHerd ? ANIMALS[k].herdStart : 0]));
}

function isValidRoll(r1, r2) {
  return CUBE1.includes(r1) && CUBE2.includes(r2);
}

function findTrade(fa, ta) {
  return TRADES.find((t) => t.fa === fa && t.ta === ta) || null;
}

function moveAnimals(from, to, animal, count) {
  from[animal] -= count;
  to[animal] += count;
}

/** Adds one animal per pair on the farm and dice, limited by the bank. */
function breed(farm, herd, r1, r2) {
  const rolled = {};
  [r1, r2].forEach((animal) => { rolled[animal] = (rolled[animal] || 0) + 1; });

  const gains = {};
  let bankEmpty = false;
  for (const animal in rolled) {
    const due = Math.floor((farm[animal] + rolled[animal]) / 2);
    const gained = Math.min(due, herd[animal]);
    if (gained > 0) {
      moveAnimals(herd, farm, animal, gained);
      gains[animal] = gained;
    } else if (due > 0) {
      bankEmpty = true;
    }
  }
  return { gains, bankEmpty };
}

/** The wolf takes everything except horses, unless a big dog is there to block it. */
function wolfAttack(farm, herd) {
  if (farm.bigDog > 0) {
    moveAnimals(farm, herd, 'bigDog', 1);
    return { blocked: true, lost: {} };
  }
  const lost = {};
  for (const animal in farm) {
    if (animal !== 'horse' && farm[animal] > 0) {
      lost[animal] = farm[animal];
      moveAnimals(farm, herd, animal, farm[animal]);
    }
  }
  return { blocked: false, lost };
}

/** The fox takes all rabbits, unless a small dog is there to block it. */
function foxAttack(farm, herd) {
  if (farm.smallDog > 0) {
    moveAnimals(farm, herd, 'smallDog', 1);
    return { blocked: true, lost: 0 };
  }
  const lost = farm.rabbit;
  moveAnimals(farm, herd, 'rabbit', lost);
  return { blocked: false, lost };
}

function canTrade(farm, herd, trade) {
  return farm[trade.fa] >= trade.fc && herd[trade.ta] >= trade.tc;
}

function tradeAnimals(farm, herd, trade) {
  if (!canTrade(farm, herd, trade)) return false;
  moveAnimals(farm, herd, trade.fa, trade.fc);
  moveAnimals(herd, farm, trade.ta, trade.tc);
  return true;
}

function hasWon(farm) {
  return WIN_ANIMALS.every((animal) => farm[animal] > 0);
}

/** Makes the computer's trades in place and returns them in order. */
function runAITrades(farm, herd) {
  const done = [];
  const attempt = (fa, ta) => {
    const trade = findTrade(fa, ta);
    if (tradeAnimals(farm, herd, trade)) done.push(trade);
  };

  for (let round = 0; round < 10; round++) {
    const before = done.length;

    if (farm.sheep >= 2 && farm.smallDog === 0) attempt('sheep', 'smallDog');
    if (farm.cow >= 2 && farm.bigDog === 0) attempt('cow', 'bigDog');

    // Trade up, but keep at least one of each species
    for (let i = 0; i < WIN_ANIMALS.length - 1; i++) {
      const trade = findTrade(WIN_ANIMALS[i], WIN_ANIMALS[i + 1]);
      while (farm[trade.fa] > trade.fc && canTrade(farm, herd, trade)) attempt(trade.fa, trade.ta);
    }

    // Trade a spare animal down to fill a missing species
    for (let i = WIN_ANIMALS.length - 1; i > 0; i--) {
      const from = WIN_ANIMALS[i];
      const to = WIN_ANIMALS[i - 1];
      if (farm[from] >= 2 && farm[to] === 0) attempt(from, to);
    }

    if (done.length === before) break;
  }
  return done;
}

/** Copies the bank and farms sent by the opponent, or returns null if the numbers cannot be right. */
function parseStateSync(sync) {
  if (!sync || !Array.isArray(sync.farms) || sync.farms.length !== 2) return null;
  const parts = [sync.herd, ...sync.farms];
  if (parts.some((part) => !part || typeof part !== 'object')) return null;

  const [herd, farm1, farm2] = parts.map(() => makeFarm());
  for (const animal in ANIMALS) {
    const counts = parts.map((part) => part[animal]);
    if (counts.some((n) => !Number.isInteger(n) || n < 0)) return null;
    if (counts[0] + counts[1] + counts[2] !== ANIMALS[animal].herdStart) return null;
    [herd[animal], farm1[animal], farm2[animal]] = counts;
  }
  return { herd, farms: [farm1, farm2] };
}

if (typeof module !== 'undefined') {
  module.exports = {
    ANIMALS, CUBE1, CUBE2, TRADES, WIN_ANIMALS, breed, canTrade, findTrade, foxAttack, hasWon,
    isValidRoll, makeFarm, parseStateSync, runAITrades, tradeAnimals, wolfAttack
  };
}
