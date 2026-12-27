# Games

[![CI](https://github.com/kkamilll/Games/actions/workflows/ci.yml/badge.svg)](https://github.com/kkamilll/Games/actions/workflows/ci.yml)

Hangman, Ludo and Super Farmer in the browser. Play on one device, or online with a room code. Written in plain HTML, CSS and JavaScript, with no framework and no backend.

**[Play the games](https://kkamilll.github.io/Games/)**

| Hangman | Ludo | Super Farmer |
| :---: | :---: | :---: |
| ![Hangman](docs/hangman.png) | ![Ludo](docs/ludo.png) | ![Super Farmer](docs/superfarmer.png) |
| 2 players, local or online | 2–4 players, local, online or bots | 2 players, local, online or computer |

## Features

- Online rooms with a code and an invite link, no account needed.
- Computer opponents in Ludo and Super Farmer.
- In online Ludo, a bot takes over when a guest leaves.
- Works on phones and desktop, with sound effects generated in the browser.

## Quick start

There is nothing to install or build.

```bash
git clone https://github.com/kkamilll/Games.git
```

Open `index.html` in a browser.

## How online play works

Players in a room exchange messages over a public MQTT broker (WebSocket), with a second broker as a backup. In Ludo the host's browser rolls the dice and checks every move. Incoming messages are validated before they change the game.

The brokers are public and messages are not encrypted, so this suits casual games between friends.

## Development

```bash
npm test    # Node.js 22 or newer, no dependencies
```

```text
hangman/       logic.js: rules, script.js: interface
ludo/          src/game.js: rules and bot, src/app.js: interface
superfarmer/   logic.js: rules and computer player, script.js: interface
shared/        online rooms, sound and confetti
tests/         rules and networking tests (node:test)
```

## Author and license

Created by [Kamil](https://github.com/kkamilll). Released under the [MIT License](LICENSE).
