# Frequency

**Find your frequency.** Chat, calls, screen share and music in one tab, for people who ship at 3am. Built by TEAM HR.

> Beta. See [DEPLOY.md](DEPLOY.md) to host it.

## What's in it
- **Teams and channels**: invite links, presence, typing, reactions, markdown and syntax-highlighted code blocks, `Ctrl K` palette, slash commands
- **Calls**: voice + screen share in every channel, with picture-in-picture pop-out
- **Frequency (music)**: search YouTube Music / YouTube / SoundCloud or paste a link; ad-free streaming with a server-side cache; your own frequency, tune into a friend's, or a channel's shared one; synced lyrics; queue + auto-radio; likes, playlists, history; Previews (30 s clips); sound FX (sped up, nightcore, slowed + reverb, bass boost, 8D)
- **Profiles** at `/your-handle`, with GitHub linking, repo cards in chat, and a share-a-repo picker
- Optional **Sign in with GitHub**

## Run locally
```bash
npm install
npm start                 # http://localhost:4100
node seed.js              # optional demo account
npm test                  # end-to-end tests (server must be running)
```
Needs Node 22.5+ (built-in `node:sqlite`), plus `yt-dlp` and `ffmpeg` on PATH for music.

## Layout
```
server.js      HTTP API, WebSocket events, accounts/teams/chat, call signalling
music.js       search, streaming + cache, lyrics, radio, previews, library, synced rooms
github.js      GitHub profile/repo lookups and OAuth
public/        index (landing), signup, app, profile pages + css/js
test/e2e.js    end-to-end tests
```
