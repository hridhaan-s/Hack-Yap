# Hack Yap

**Where hackers yap.** Chat, DMs, calls, screen share and music in one tab, for people who ship at 3am. Built by TEAM HR.

> Beta. See [DEPLOY.md](DEPLOY.md) to host it.

## What's in it
- **Universal search** (Ctrl G): messages, people, channels, files with from:/in:/has:/during: filters
- **Scheduled meets**: RSVP, reminders + push, one-tap join, .ics
- **Message options**: edit, delete, reply, pin, save for later, mark unread, copy link
- **Teams, channels and DMs**: invite links, presence, typing, reactions, markdown and syntax-highlighted code blocks, `Ctrl K` palette, slash commands
- **Attachments**: files, images, video; paste screenshots with `Ctrl V` or drag and drop (25 MB each, `UPLOAD_MB` to change)
- **Calls**: voice, camera and screen share in every channel and DM; full call view with focus/filmstrip, deafen, device switching, and a pop-out floating call window
- **Push notifications** (DMs, mentions, pings, reactions) even when the app is closed; installable as an app (PWA) on phones and desktop
- **Status** (WhatsApp-style 24 h photo/video/text stories with replies and seen-by), **Activity** (mentions, pings, reactions) with sounds and desktop notifications, `@here` / `@channel`
- **Custom profile pictures** (upload or GitHub), OLED-black UI, works on phones
- **Frequency (music)**: playlist import + sync (YouTube / YT Music / SoundCloud); search YouTube Music / YouTube / SoundCloud or paste a link; ad-free streaming with a server-side cache; your own frequency, tune into a friend's, or a channel's shared one; synced lyrics; queue + auto-radio; likes, playlists, history; Previews (30 s clips); sound FX (sped up, nightcore, slowed + reverb, bass boost, 8D)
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
