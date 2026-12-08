# 🎮 Web Games Arcade

A collection of three classic multiplayer browser games — **Hangman**, **Ludo**, and **Super Farmer** — unified under a single landing page and built with pure HTML, CSS, and Vanilla JavaScript.

**Tech Stack:** `HTML5` · `CSS3` · `SVG` · `Vanilla JavaScript` · `MQTT over WebSockets` · `Web Audio API`

## Included Games

| Game | Path | Modes | Standalone Repo |
| :--- | :--- | :--- | :--- |
| ⚡ **Hangman** | `/hangman/` | Online 2P, Local 2P | [kkamilll/hangman](https://github.com/kkamilll/hangman) |
| 🎲 **Ludo** | `/ludo/` | 2–4 Players, Online Room, Bots | [kkamilll/ludo](https://github.com/kkamilll/ludo) |
| 🌾 **Super Farmer** | `/superfarmer/` | Online 2P, Local 2P, vs AI | [kkamilll/superfarmer](https://github.com/kkamilll/superfarmer) |

## Technical Highlights

- **Serverless Real-Time Multiplayer:** All three games sync live rooms over public WebSocket MQTT brokers (`broker.emqx.io` with automatic failover to `broker.hivemq.com`) using shareable `?room=CODE` invite links.
- **Zero Dependencies / Build Step:** Pure static frontend with procedural Web Audio API sound effects, scalable SVG graphics, and responsive dark UI.
- **Static Hosting Ready:** Includes `netlify.toml` with security headers (CSP, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`).

## Run Locally

Open `index.html` in any modern browser, or serve the folder locally:

```bash
python -m http.server 8000
```

## Project Structure

```text
Games/
├── index.html       # Arcade landing page
├── style.css        # Landing page styling
├── netlify.toml     # Static deploy config and security headers
├── LICENSE          # MIT License
├── README.md
├── hangman/         # Hangman game
├── ludo/            # Ludo game
└── superfarmer/     # Super Farmer game
```

## Author & License

Created by [Kamil](https://github.com/kkamilll). Licensed under the [MIT License](LICENSE).
