# ⚡ J.A.R.V.I.S. — Personal Life OS

A Jarvis-style command center that runs your life: goals, daily ops, finances, business, fitness, and relationships — with a Claude-powered AI copilot that can **act** on your data (log expenses, check off tasks, update goals) just by talking to it. Voice in / voice out included, free, via the browser.

## Run locally

```bash
npm install
npm start
# → http://localhost:3000
```

First launch walks you through onboarding (name, income targets, financial snapshot, body stats, first tasks).

## Give JARVIS a brain

The dashboard works fully without a key — but the JARVIS chat/voice assistant needs a Claude API key:

1. Get a key at **console.anthropic.com**
2. Either set the environment variable `ANTHROPIC_API_KEY`, **or** paste it in the app under **CONFIG → AI CORE**

Then talk to it: *"Give me a briefing"*, *"I just closed a $2,000 deal"*, *"Log a leg day, 60 minutes"*, *"Add a task to call the bank tomorrow"* — it writes straight to your data.

## Voice

- 🎙 Mic button = speech-to-text (free, browser built-in — Chrome/Edge)
- 🔊 VOICE chip (top right) = spoken replies on/off (free, browser built-in)

No extra API keys needed for voice.

## Deploy on Railway

1. Push this repo to GitHub, then in Railway: **New Project → Deploy from GitHub repo**
2. Railway auto-detects Node and runs `npm start`
3. Set environment variables in the Railway service:
   - `ANTHROPIC_API_KEY` — your Claude key
   - `ACCESS_PASSWORD` — **set this!** It locks the app behind a password since your life data will be on the public internet
4. **Persistence:** add a Railway **Volume** mounted at `/data`, and set env var `DATA_DIR=/data` — otherwise your data resets on every redeploy.

## Data

Everything lives in one JSON file (`data/jarvis-data.json`, or `$DATA_DIR/jarvis-data.json`). Export a backup anytime from **CONFIG → DATA**.

## Stack

- Node.js + Express (no database required)
- `@anthropic-ai/sdk` — Claude Opus 4.8 with adaptive thinking + tool use (10 tools that write to your life DB)
- Vanilla JS/CSS front end — animated arc reactor HUD, particle field, Orbitron/Rajdhani type
