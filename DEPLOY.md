# Hosting Hack Yap

Thanks for hosting! It's one Docker command, and it runs on a home server or a VPS.

## What you need
- Linux (x86_64 **or ARM**, e.g. Raspberry Pi / Oracle Ampere) with **Docker + Docker Compose** (`docker compose version` should work)
- ~2 CPU cores, 2 GB RAM. Disk: ~4 MB per cached song (the default cap is 20 GB, set by `CACHE_GB`)
- Upload speed: ~0.15 Mbps per person listening to music

> A **home** server is actually better than a cloud VPS for music: YouTube blocks datacenter IPs far more often.

## 1. Get the code
```bash
git clone https://github.com/hridhaan-s/frequency.git
cd frequency
cp .env.example .env      # optional: no env is required, defaults work
```

## 2a. Start it with no domain (free HTTPS link)
```bash
docker compose --profile tunnel up -d --build
docker compose logs tunnel | grep -o 'https://[a-z0-9-]*\.trycloudflare\.com'
```
That prints a link like `https://random-words.trycloudflare.com`. Send it to Hridhaan.
Nothing needs opening on the router.
⚠️ The link **changes every time the tunnel restarts**, so it's for testing only. Use 2b once there's a domain.

## 2b. Start it on a real domain (when ready)
1. Point the domain's **A record** at this server's public IP.
2. Open ports **80 and 443** on the router/firewall to this machine.
3. Put `FREQ_DOMAIN=frequency.yourdomain.com` in `.env`, then:
```bash
docker compose --profile tunnel down
docker compose --profile domain up -d --build
```
Caddy gets the HTTPS certificate automatically.

## Updating
```bash
git pull
docker compose --profile domain up -d --build     # or --profile tunnel
```

## Useful commands
```bash
docker compose ps                         # is it running?
docker compose logs -f frequency          # live logs
docker compose exec frequency yt-dlp -U   # update yt-dlp if YouTube playback breaks
```

## Backups
Everything (accounts, messages, uploads, song cache) lives in `./data`.
Back up `./data/frequency.db` (the cache can be re-downloaded):
```bash
docker compose exec frequency node -e "new (require('node:sqlite').DatabaseSync)('/data/frequency.db').exec(\"VACUUM INTO '/data/backup.db'\")"
```

## Calls: set up a TURN relay (important)
Calls connect directly between people when they can. Across different home/mobile networks
(Jio, Airtel, college Wi-Fi…) that often fails, and a **TURN relay** carries the audio/video instead.
Pick one, put the values in `.env`, then `docker compose --profile tunnel up -d` (or `domain`):

- **Easiest: Cloudflare Realtime TURN (free tier, no router changes).** In dash.cloudflare.com go to
  Realtime → TURN Server → Create, then copy the **Key ID** and **API token** into
  `CF_TURN_KEY_ID` / `CF_TURN_API_TOKEN`.
- **Self-hosted coturn:** open **UDP+TCP 3478** and **UDP 49160–49250** on the router to this
  machine, set `TURN_SECRET` (long random), `TURN_EXTERNAL_IP` (your public IP) and
  `TURN_URLS=turn:<public-ip>:3478?transport=udp,turn:<public-ip>:3478?transport=tcp`, then
  `docker compose --profile turn up -d`.

Check it: in a call, the top bar says **Connected · relay** when the relay is being used, and each
person's tile shows signal bars (hover for ms / loss).

## Known limits (beta)
- The music downloader (yt-dlp) occasionally breaks when YouTube changes things. `yt-dlp -U` (above) fixes it.
