// Frequency music service.
//  - search: YouTube Music, YouTube, SoundCloud and pasted links (via yt-dlp)
//  - stream: ad-free audio, proxied straight from the source while a copy is cached to disk
//  - lyrics (LRCLIB), radio (YouTube mixes), previews (Deezer 30 s clips)
//  - library: likes, playlists, history
//  - frequencies: synced rooms. "u:<userId>" is a person's own frequency, "c:<channelId>" a channel's.

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');

const UA = 'Frequency/0.1 (self-hosted music for friends)';

// Factory options:
//   db, dataDir, now, q, teamsFor, conns, emit, broadcastTeam   (as before)
//   channelAccess(userId, channelId) -> boolean   who may see a channel (team channels and DMs)
//   broadcastChannel(channelId, obj)              send obj to everyone who can see that channel
//   channelTeam(channelId)                        still accepted; only used as a fallback when the two above are missing
module.exports = function createMusic({ db, dataDir, now, q, teamsFor, channelTeam, channelAccess, broadcastChannel, conns, emit, broadcastTeam }) {
  const CACHE = path.join(dataDir, 'cache');
  fs.mkdirSync(CACHE, { recursive: true });
  const CACHE_BYTES = Number(process.env.CACHE_GB || 20) * 1024 ** 3;
  const YTDLP = process.env.YTDLP || [path.join(__dirname, 'bin', 'yt-dlp')].find((p) => fs.existsSync(p)) || 'yt-dlp';
  const FORMAT = 'bestaudio[ext=webm]/bestaudio[ext=m4a]/bestaudio[protocol^=http]/bestaudio';

  db.exec(`
  CREATE TABLE IF NOT EXISTS tracks (
    id TEXT PRIMARY KEY, src TEXT NOT NULL, url TEXT NOT NULL, title TEXT NOT NULL,
    artist TEXT DEFAULT '', duration INTEGER DEFAULT 0, art TEXT DEFAULT '', added_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS likes (user_id INTEGER NOT NULL, track_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, track_id));
  CREATE TABLE IF NOT EXISTS history (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, track_id TEXT NOT NULL, at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS history_by_user ON history(user_id, at);
  CREATE TABLE IF NOT EXISTS playlists (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT NOT NULL, created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS playlist_tracks (playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    track_id TEXT NOT NULL, pos REAL NOT NULL, PRIMARY KEY (playlist_id, track_id));
  CREATE TABLE IF NOT EXISTS lyrics (track_id TEXT PRIMARY KEY, synced TEXT, plain TEXT, fetched_at INTEGER NOT NULL);
  `);
  // migration: playlists imported from YouTube / YT Music / SoundCloud remember where they came from
  {
    const cols = new Set(db.prepare('PRAGMA table_info(playlists)').all().map((c) => c.name));
    if (!cols.has('source_url')) db.exec('ALTER TABLE playlists ADD COLUMN source_url TEXT');
    if (!cols.has('synced_at')) db.exec('ALTER TABLE playlists ADD COLUMN synced_at INTEGER');
  }

  // ------------------------------------------------------------ yt-dlp
  let ytdlpOk = null;
  function ytdlp(args, timeout = 20000) {
    return new Promise((resolve, reject) => {
      const p = spawn(YTDLP, ['--no-warnings', '--ignore-config', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '', err = '';
      const t = setTimeout(() => p.kill('SIGKILL'), timeout);
      p.stdout.on('data', (d) => (out += d));
      p.stderr.on('data', (d) => (err += d));
      p.on('error', (e) => { clearTimeout(t); ytdlpOk = false; reject(new Error(`yt-dlp not available (${e.code || e.message})`)); });
      p.on('close', (code) => { clearTimeout(t); if (code === 0) { ytdlpOk = true; resolve(out); } else reject(new Error(err.trim().split('\n').pop() || `yt-dlp exited ${code}`)); });
    });
  }
  const ytJson = async (args, timeout) => JSON.parse(await ytdlp(['-J', ...args], timeout));

  // ------------------------------------------------------------ tracks
  const YT_ID = /^[A-Za-z0-9_-]{11}$/;
  const cleanArtist = (s) => String(s || '').replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim();
  function bestThumb(e, ytId) {
    const th = (e.thumbnails || []).filter((t) => t.url).sort((a, b) => (b.width || 0) - (a.width || 0))[0];
    if (th) return th.url;
    if (e.thumbnail) return e.thumbnail;
    return ytId ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : '';
  }
  function fromEntry(e, src) {
    if (!e) return null;
    if (src === 'soundcloud') {
      const url = e.webpage_url || e.url;
      if (!url || !/soundcloud\.com\//.test(url)) return null;
      return { id: 'sc:' + crypto.createHash('sha1').update(url).digest('hex').slice(0, 16), src, url,
        title: e.title || 'Untitled', artist: cleanArtist(e.uploader || e.artist || e.channel), duration: Math.round(e.duration || 0), art: bestThumb(e) };
    }
    const id = e.id;
    if (!YT_ID.test(id || '')) return null;
    const artist = cleanArtist((Array.isArray(e.artists) && e.artists[0]) || e.artist || e.creator || e.channel || e.uploader);
    return { id: 'yt:' + id, src, url: `https://www.youtube.com/watch?v=${id}`, title: e.track || e.title || 'Untitled',
      artist, duration: Math.round(e.duration || 0), art: bestThumb(e, id) };
  }
  const upsert = q(`INSERT INTO tracks (id, src, url, title, artist, duration, art, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET title = CASE WHEN excluded.title != 'Untitled' THEN excluded.title ELSE tracks.title END, artist = CASE WHEN excluded.artist != '' THEN excluded.artist ELSE tracks.artist END,
    duration = CASE WHEN excluded.duration > 0 THEN excluded.duration ELSE tracks.duration END,
    art = CASE WHEN excluded.art != '' THEN excluded.art ELSE tracks.art END`);
  function saveTrack(t) {
    if (!t || !t.id || !t.url) return null;
    const clean = { id: String(t.id).slice(0, 80), src: String(t.src || 'youtube'), url: String(t.url), title: String(t.title || 'Untitled').slice(0, 200),
      artist: String(t.artist || '').slice(0, 120), duration: Math.max(0, Math.round(Number(t.duration) || 0)), art: String(t.art || '').slice(0, 500) };
    if (!/^(yt|sc):/.test(clean.id)) return null;
    if (clean.id.startsWith('yt:') && clean.url !== `https://www.youtube.com/watch?v=${clean.id.slice(3)}`) return null;
    if (clean.id.startsWith('sc:') && !/^https:\/\/(www\.|m\.)?soundcloud\.com\//.test(clean.url)) return null;
    upsert.run(clean.id, clean.src, clean.url, clean.title, clean.artist, clean.duration, clean.art, now());
    return getTrack(clean.id);
  }
  const getTrack = (id) => q('SELECT id, src, url, title, artist, duration, art FROM tracks WHERE id = ?').get(String(id)) || null;

  // ------------------------------------------------------------ search
  const searchCache = new Map();
  async function search(query) {
    query = String(query || '').trim().slice(0, 200);
    if (!query) return [];
    const hit = searchCache.get(query);
    if (hit && now() - hit.at < 10 * 60 * 1000) return hit.results;
    let results = [];
    if (/^https?:\/\//i.test(query)) results = await fromLink(query);
    else {
      const enc = encodeURIComponent(query);
      const run = (src, args) => ytJson(['--flat-playlist', ...args], 20000)
        .then((j) => (j.entries || []).map((e) => fromEntry(e, src)).filter(Boolean)).catch((e) => { console.warn(`[music] ${src}: ${e.message}`); return []; });
      const [ytm, yt, sc] = await Promise.all([
        run('ytmusic', ['--playlist-end', '10', `https://music.youtube.com/search?q=${enc}#songs`]),
        run('youtube', [`ytsearch6:${query}`]),
        run('soundcloud', [`scsearch5:${query}`]),
      ]);
      const seen = new Set();
      results = [...ytm, ...yt, ...sc].filter((t) => !seen.has(t.id) && seen.add(t.id));
    }
    results.forEach(saveTrack);
    if (results.length) searchCache.set(query, { at: now(), results });
    if (!results.length && ytdlpOk === false) throw new Error('Music search needs yt-dlp installed on the server.');
    return results;
  }
  async function fromLink(url) {
    let host = '';
    try { host = new URL(url).hostname.toLowerCase(); } catch {}
    if (!/(^|\.)(youtube\.com|youtu\.be|soundcloud\.com)$/.test(host)) throw new Error('Paste a YouTube, YouTube Music or SoundCloud link.');
    const src = /soundcloud\.com/.test(url) ? 'soundcloud' : /music\.youtube\.com/.test(url) ? 'ytmusic' : 'youtube';
    const v = url.match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/)([A-Za-z0-9_-]{11})/);
    if (v && src !== 'soundcloud') {
      const j = await ytJson(['--no-playlist', `https://www.youtube.com/watch?v=${v[1]}`], 25000);
      return [fromEntry(j, src)].filter(Boolean);
    }
    const j = await ytJson(['--flat-playlist', '--playlist-end', '100', url], 30000);
    if (j.entries) return j.entries.filter((e) => e && !/^\[(private|deleted|unavailable)( video)?\]$/i.test(String(e.title || ''))).map((e) => fromEntry(e, src)).filter(Boolean);
    return [fromEntry(j, src)].filter(Boolean);
  }

  // ------------------------------------------------------------ playlists from links (YouTube, YT Music, SoundCloud)
  const PL_MAX = 500;
  /** A cleaned, canonical playlist URL, or null if this isn't a playlist link we accept. Only YouTube/SoundCloud hosts (SSRF guard). */
  function playlistUrl(raw) {
    let u;
    try { u = new URL(String(raw || '').trim()); } catch { return null; }
    if (!/^https?:$/.test(u.protocol)) return null;
    const host = u.hostname.toLowerCase();
    if (!/(^|\.)(youtube\.com|youtu\.be|soundcloud\.com)$/.test(host)) return null;
    if (/soundcloud\.com$/.test(host)) {
      const parts = u.pathname.split('/').filter(Boolean);
      if (!parts.length || !/^[\w-]+$/.test(parts[0])) return null;
      // /user/sets/name, /user/likes, /user/tracks, /user/popular-tracks
      if ((parts[1] === 'sets' && parts[2] && parts.length <= 4) || (parts.length === 2 && /^(likes|tracks|popular-tracks|reposts)$/.test(parts[1]))) {
        return { url: `https://soundcloud.com/${parts.map(encodeURIComponent).join('/')}`, src: 'soundcloud' };
      }
      return null;
    }
    const music = /^music\.youtube\.com$/.test(host);
    const src = music ? 'ytmusic' : 'youtube';
    const list = u.searchParams.get('list');
    if (list && /^[\w-]{10,64}$/.test(list)) {
      // mixes (RD…) only resolve from a watch URL; everything else is a normal playlist
      if (/^RD/.test(list)) { const v = u.searchParams.get('v'); return /^[\w-]{11}$/.test(v || '') ? { url: `https://www.youtube.com/watch?v=${v}&list=${list}`, src } : null; }
      return { url: `https://${music ? 'music' : 'www'}.youtube.com/playlist?list=${list}`, src };
    }
    const b = music && u.pathname.match(/^\/browse\/([\w-]{6,80})$/);
    if (b) return { url: `https://music.youtube.com/browse/${b[1]}`, src };
    return null;
  }
  const friendly = (e) => (/not available \(ENOENT/.test(e.message) ? 'Playlist import needs yt-dlp installed on the server.' : e.message.replace(/^ERROR:\s*/, ''));
  /** Fetch a playlist's title and tracks (in source order, deduped). */
  async function fetchPlaylist(raw) {
    const pl = playlistUrl(raw);
    if (!pl) throw Object.assign(new Error('That isn’t a playlist link. Paste a YouTube or YouTube Music playlist/album, or a SoundCloud set or likes page.'), { status: 400 });
    let j;
    try { j = await ytJson(['--flat-playlist', '--playlist-end', String(PL_MAX), '--', pl.url], 120000); }
    catch (e) { throw Object.assign(new Error(friendly(e)), { status: ytdlpOk === false ? 503 : 502 }); }
    const seen = new Set();
    const tracks = (j.entries || [])
      .filter((e) => e && !/^\[(private|deleted|unavailable)( video)?\]$/i.test(String(e.title || '')))
      .map((e) => fromEntry(e, pl.src)).filter(Boolean).map(saveTrack).filter(Boolean)
      .filter((t) => !seen.has(t.id) && seen.add(t.id)).slice(0, PL_MAX);
    if (!tracks.length) throw Object.assign(new Error('Found that playlist, but there were no playable tracks in it.'), { status: 422 });
    const name = String(j.title || j.playlist_title || '').replace(/^(Album|Playlist)\s*[-–:]\s*/i, '').trim().slice(0, 60) || 'Imported playlist';
    return { url: pl.url, name, tracks };
  }
  const importing = new Set();
  async function importPlaylist(userId, raw) {
    if (importing.has(userId)) throw Object.assign(new Error('Already importing a playlist, hang on.'), { status: 429 });
    importing.add(userId);
    try {
      const f = await fetchPlaylist(raw);
      const r = q('INSERT INTO playlists (user_id, name, created_at, source_url, synced_at) VALUES (?, ?, ?, ?, ?)').run(userId, f.name, now(), f.url, now());
      const id = Number(r.lastInsertRowid);
      setPlaylistTracks(id, f.tracks.map((t) => t.id));
      return { id, name: f.name, count: f.tracks.length, source_url: f.url };
    } finally { importing.delete(userId); }
  }
  /** Make playlist `id` contain exactly `ids`, in that order. Returns { added, removed }. */
  function setPlaylistTracks(id, ids) {
    const before = new Set(q('SELECT track_id FROM playlist_tracks WHERE playlist_id = ?').all(id).map((r) => r.track_id));
    const want = new Set(ids);
    db.exec('BEGIN');
    try {
      const del = q('DELETE FROM playlist_tracks WHERE playlist_id = ? AND track_id = ?');
      for (const t of before) if (!want.has(t)) del.run(id, t);
      const put = q('INSERT INTO playlist_tracks (playlist_id, track_id, pos) VALUES (?, ?, ?) ON CONFLICT(playlist_id, track_id) DO UPDATE SET pos = excluded.pos');
      ids.forEach((t, i) => put.run(id, t, i + 1));
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return { added: ids.filter((t) => !before.has(t)).length, removed: [...before].filter((t) => !want.has(t)).length };
  }
  const syncing = new Set();
  async function syncPlaylist(pl) {
    if (!pl.source_url) throw Object.assign(new Error('This playlist wasn’t imported from a link, so there’s nothing to sync.'), { status: 400 });
    if (syncing.has(pl.id)) throw Object.assign(new Error('Already syncing.'), { status: 429 });
    syncing.add(pl.id);
    try {
      const f = await fetchPlaylist(pl.source_url);
      const d = setPlaylistTracks(pl.id, f.tracks.map((t) => t.id));
      q('UPDATE playlists SET synced_at = ? WHERE id = ?').run(now(), pl.id);
      return { ...d, count: f.tracks.length, synced_at: now() };
    } finally { syncing.delete(pl.id); }
  }

  // ------------------------------------------------------------ streaming + cache
  const safeName = (id) => id.replace(/[^a-zA-Z0-9_-]/g, '_');
  const MIME = { webm: 'audio/webm', weba: 'audio/webm', m4a: 'audio/mp4', mp4: 'audio/mp4', mp3: 'audio/mpeg', opus: 'audio/ogg', ogg: 'audio/ogg' };
  function cachedFile(id) {
    const base = safeName(id) + '.';
    const f = fs.readdirSync(CACHE).find((n) => n.startsWith(base) && !n.endsWith('.part') && !n.includes('.temp') && !n.endsWith('.ytdl'));
    return f ? path.join(CACHE, f) : null;
  }
  const resolving = new Map(), resolved = new Map();
  function resolve(track) {
    const r = resolved.get(track.id);
    if (r && r.expires > now() + 60_000) return Promise.resolve(r);
    if (resolving.has(track.id)) return resolving.get(track.id);
    const p = ytJson(['--no-playlist', '-f', FORMAT, track.url], 30000).then((j) => {
      const exp = Number(new URL(j.url).searchParams.get('expire')) * 1000 || now() + 30 * 60 * 1000;
      const out = { url: j.url, ext: j.ext || 'webm', headers: j.http_headers || {}, protocol: j.protocol || 'https', expires: exp, size: j.filesize || j.filesize_approx || 0 };
      if (j.duration && !track.duration) q('UPDATE tracks SET duration = ? WHERE id = ?').run(Math.round(j.duration), track.id);
      resolved.set(track.id, out);
      return out;
    }).finally(() => resolving.delete(track.id));
    resolving.set(track.id, p);
    return p;
  }
  const downloading = new Map();
  function download(track) {
    if (cachedFile(track.id)) return Promise.resolve(cachedFile(track.id));
    if (downloading.has(track.id)) return downloading.get(track.id);
    const p = ytdlp(['--no-playlist', '-f', FORMAT, '-o', path.join(CACHE, safeName(track.id) + '.%(ext)s'), track.url], 10 * 60 * 1000)
      .then(() => { pruneCache(); return cachedFile(track.id); })
      .catch((e) => { console.warn(`[music] download ${track.id}: ${e.message}`); return null; })
      .finally(() => downloading.delete(track.id));
    downloading.set(track.id, p);
    return p;
  }
  function pruneCache() {
    const files = fs.readdirSync(CACHE).map((n) => { const f = path.join(CACHE, n); const s = fs.statSync(f); return { f, size: s.size, t: s.atimeMs }; });
    let total = files.reduce((a, b) => a + b.size, 0);
    for (const x of files.sort((a, b) => a.t - b.t)) { if (total <= CACHE_BYTES) break; fs.rmSync(x.f, { force: true }); total -= x.size; }
  }
  function serveFile(req, res, file) {
    const stat = fs.statSync(file);
    const type = MIME[path.extname(file).slice(1)] || 'application/octet-stream';
    const m = String(req.headers.range || '').match(/bytes=(\d*)-(\d*)/);
    if (m) {
      const start = m[1] ? Number(m[1]) : Math.max(0, stat.size - Number(m[2]));
      const end = m[1] && m[2] ? Math.min(Number(m[2]), stat.size - 1) : stat.size - 1;
      if (start >= stat.size) { res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }); return res.end(); }
      res.writeHead(206, { 'Content-Type': type, 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=86400' });
      fs.createReadStream(file, { start, end }).pipe(res);
    } else {
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': stat.size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=86400' });
      fs.createReadStream(file).pipe(res);
    }
    try { fs.utimesSync(file, new Date(), stat.mtime); } catch {}
  }
  async function stream(req, res, track) {
    const file = cachedFile(track.id);
    if (file) return serveFile(req, res, file);
    let r;
    try { r = await resolve(track); } catch (e) { return json(res, 502, { error: e.message }); }
    if (/^https?$/.test(r.protocol) && !/m3u8/.test(r.protocol)) {
      download(track); // keep a copy for next time
      const up = await fetch(r.url, { headers: { ...r.headers, Range: req.headers.range || 'bytes=0-' } }).catch(() => null);
      if (up && (up.status === 200 || up.status === 206) && up.body) {
        const h = { 'Content-Type': MIME[r.ext] || up.headers.get('content-type') || 'audio/webm', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
        for (const k of ['content-length', 'content-range']) if (up.headers.get(k)) h[k] = up.headers.get(k);
        res.writeHead(up.status, h);
        const body = Readable.fromWeb(up.body);
        body.on('error', () => res.destroy());
        req.on('close', () => body.destroy());
        return body.pipe(res);
      }
      resolved.delete(track.id);
    }
    const f = await download(track); // HLS sources (some SoundCloud) or a failed proxy: fetch fully, then serve
    if (f) return serveFile(req, res, f);
    return json(res, 502, { error: 'Could not fetch this track.' });
  }

  // ------------------------------------------------------------ lyrics (LRCLIB)
  const cleanTitle = (s) => String(s).replace(/\s*[([][^)\]]*(official|video|audio|lyric|visuali[sz]er|remaster|hd|4k|mv|explicit)[^)\]]*[)\]]/gi, '')
    .replace(/\s*[-|]\s*(official.*|lyrics?.*)$/i, '').replace(/\s+(ft|feat)\.?\s.*$/i, '').trim();
  function parseLrc(lrc) {
    if (!lrc) return null;
    const out = [];
    for (const line of lrc.split('\n')) {
      const m = line.match(/^\[(\d+):(\d+(?:\.\d+)?)\](.*)$/);
      if (m) out.push({ t: Number(m[1]) * 60 + Number(m[2]), line: m[3].trim() });
    }
    return out.length ? out : null;
  }
  async function lyrics(track) {
    const c = q('SELECT synced, plain, fetched_at FROM lyrics WHERE track_id = ?').get(track.id);
    if (c && now() - c.fetched_at < 7 * 86400e3) return { synced: parseLrc(c.synced), plain: c.plain || null };
    let title = cleanTitle(track.title), artist = track.artist;
    const dash = title.match(/^(.+?)\s+-\s+(.+)$/);
    if (dash && (!artist || title.toLowerCase().startsWith(artist.toLowerCase()))) { artist = dash[1]; title = dash[2]; }
    let hit = null;
    try {
      const u = new URL('https://lrclib.net/api/get');
      u.search = new URLSearchParams({ track_name: title, artist_name: artist, ...(track.duration ? { duration: String(track.duration) } : {}) });
      const r = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(6000) });
      if (r.ok) hit = await r.json();
      if (!hit || (!hit.syncedLyrics && !hit.plainLyrics)) {
        const s = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(`${title} ${artist}`)}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(6000) });
        const list = s.ok ? await s.json() : [];
        hit = list.find((x) => x.syncedLyrics) || list[0] || null;
      }
    } catch {}
    const synced = hit?.syncedLyrics || null, plain = hit?.plainLyrics || null;
    q('INSERT OR REPLACE INTO lyrics (track_id, synced, plain, fetched_at) VALUES (?, ?, ?, ?)').run(track.id, synced, plain, now());
    return { synced: parseLrc(synced), plain };
  }

  // ------------------------------------------------------------ radio (YouTube mix) + previews (Deezer)
  async function radio(track, exclude = new Set()) {
    let list = [];
    if (track.id.startsWith('yt:')) {
      const id = track.id.slice(3);
      const j = await ytJson(['--flat-playlist', '--playlist-end', '25', `https://www.youtube.com/watch?v=${id}&list=RD${id}`], 25000).catch(() => null);
      list = (j?.entries || []).map((e) => fromEntry(e, track.src === 'ytmusic' ? 'ytmusic' : 'youtube')).filter(Boolean);
    }
    if (!list.length) list = await search(`${track.artist} ${cleanTitle(track.title)} similar`).catch(() => []);
    return list.filter((t) => t.id !== track.id && !exclude.has(t.id)).map(saveTrack).filter(Boolean);
  }

  // Previews: Deezer finds similar artists (its track data is blocked in some regions, e.g. India),
  // the iTunes Search API supplies 30-second preview clips.
  const COUNTRY = (process.env.MUSIC_COUNTRY || 'IN').toUpperCase();
  const STARTER_ARTISTS = ['Arijit Singh', 'The Weeknd', 'AP Dhillon', 'Taylor Swift', 'Prateek Kuhad', 'Travis Scott', 'Billie Eilish', 'Anuv Jain', 'Drake', 'Kendrick Lamar', 'Lana Del Rey', 'Diljit Dosanjh'];
  async function getJson(url) {
    const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(6000) });
    if (!r.ok) throw new Error(`${r.status} from ${new URL(url).host}`);
    return r.json();
  }
  async function relatedArtists(name) {
    try {
      const a = (await getJson(`https://api.deezer.com/search/artist?q=${encodeURIComponent(name)}&limit=1`)).data?.[0];
      if (!a) return [];
      return ((await getJson(`https://api.deezer.com/artist/${a.id}/related?limit=6`)).data || []).map((x) => x.name);
    } catch { return []; }
  }
  async function clipsFor(artist, limit, reason) {
    try {
      const j = await getJson(`https://itunes.apple.com/search?term=${encodeURIComponent(artist)}&entity=song&attribute=artistTerm&limit=${limit}&country=${COUNTRY}`);
      return (j.results || []).filter((t) => t.previewUrl).map((t) => ({
        title: t.trackName, artist: t.artistName, art: String(t.artworkUrl100 || '').replace('100x100bb', '600x600bb'),
        preview: t.previewUrl, reason,
      }));
    } catch { return []; }
  }
  async function previews(userId) {
    const seeds = q(`SELECT t.artist FROM history h JOIN tracks t ON t.id = h.track_id WHERE h.user_id = ? AND t.artist != ''
      GROUP BY t.artist ORDER BY MAX(h.at) DESC LIMIT 4`).all(userId).map((r) => r.artist);
    const fresh = !seeds.length;
    const pick = fresh ? [...STARTER_ARTISTS].sort(() => Math.random() - 0.5).slice(0, 4) : seeds;
    const batches = await Promise.all(pick.map(async (name) => {
      const rel = (await relatedArtists(name)).sort(() => Math.random() - 0.5).slice(0, 3);
      const sources = rel.length ? rel : [name];
      const lists = await Promise.all(sources.map((a) => clipsFor(a, 3, fresh ? `Popular pick · ${name} vibes` : `Similar to ${name}`)));
      return lists.flat();
    }));
    const seen = new Set();
    const all = batches.flat().filter((t) => { const k = `${t.title}|${t.artist}`.toLowerCase(); return !seen.has(k) && seen.add(k); });
    return all.sort(() => Math.random() - 0.5).slice(0, 15);
  }

  // ------------------------------------------------------------ library
  function library(userId) {
    const likes = q(`SELECT t.id, t.src, t.url, t.title, t.artist, t.duration, t.art FROM likes l JOIN tracks t ON t.id = l.track_id
      WHERE l.user_id = ? ORDER BY l.at DESC LIMIT 500`).all(userId);
    const history = q(`SELECT t.id, t.src, t.url, t.title, t.artist, t.duration, t.art, MAX(h.at) AS last FROM history h JOIN tracks t ON t.id = h.track_id
      WHERE h.user_id = ? GROUP BY t.id ORDER BY last DESC LIMIT 24`).all(userId);
    const playlists = q(`SELECT p.id, p.name, p.source_url, p.synced_at, COUNT(pt.track_id) AS count,
      (SELECT t.art FROM playlist_tracks x JOIN tracks t ON t.id = x.track_id WHERE x.playlist_id = p.id ORDER BY x.pos LIMIT 1) AS art
      FROM playlists p LEFT JOIN playlist_tracks pt ON pt.playlist_id = p.id WHERE p.user_id = ? GROUP BY p.id ORDER BY p.created_at DESC`).all(userId);
    return { likes, history, playlists };
  }
  /** Hack Premium home: everything comes from this person's own likes and listening history. */
  function home(userId) {
    const T = 't.id, t.src, t.url, t.title, t.artist, t.duration, t.art';
    const DAY = 86400000, t0 = now();
    const top = (since, limit) => q(`SELECT ${T}, COUNT(*) AS plays FROM history h JOIN tracks t ON t.id = h.track_id
      WHERE h.user_id = ? AND h.at > ? GROUP BY t.id ORDER BY plays DESC, MAX(h.at) DESC LIMIT ?`).all(userId, since, limit);
    const favorites = q(`SELECT ${T} FROM likes l JOIN tracks t ON t.id = l.track_id WHERE l.user_id = ? ORDER BY l.at DESC LIMIT 60`).all(userId);
    const recent = q(`SELECT ${T}, MAX(h.at) AS last FROM history h JOIN tracks t ON t.id = h.track_id
      WHERE h.user_id = ? GROUP BY t.id ORDER BY last DESC LIMIT 24`).all(userId);
    // played a lot before, not in the last two weeks
    const jumpBack = q(`SELECT ${T}, COUNT(*) AS plays, MAX(h.at) AS last FROM history h JOIN tracks t ON t.id = h.track_id
      WHERE h.user_id = ? GROUP BY t.id HAVING last < ? ORDER BY plays DESC LIMIT 16`).all(userId, t0 - 14 * DAY);
    const artists = q(`SELECT t.artist AS name, COUNT(*) AS plays,
        (SELECT t2.art FROM tracks t2 JOIN history h2 ON h2.track_id = t2.id WHERE h2.user_id = ? AND t2.artist = t.artist AND t2.art != '' ORDER BY h2.at DESC LIMIT 1) AS art,
        (SELECT t3.id FROM tracks t3 JOIN history h3 ON h3.track_id = t3.id WHERE h3.user_id = ? AND t3.artist = t.artist GROUP BY t3.id ORDER BY COUNT(*) DESC LIMIT 1) AS seed
      FROM history h JOIN tracks t ON t.id = h.track_id WHERE h.user_id = ? AND t.artist != '' AND h.at > ?
      GROUP BY t.artist ORDER BY plays DESC LIMIT 12`).all(userId, userId, userId, t0 - 90 * DAY);
    const stats = q('SELECT COUNT(*) AS plays, COUNT(DISTINCT track_id) AS tracks FROM history WHERE user_id = ? AND at > ?').get(userId, t0 - 30 * DAY);
    const { playlists } = library(userId);
    return { favorites, top: top(t0 - 30 * DAY, 30), onRepeat: top(t0 - 7 * DAY, 20), recent, jumpBack, artists, playlists, stats,
      likedIds: favorites.map((x) => x.id) };
  }
  function recordHistory(userIds, trackId) {
    const ins = q('INSERT INTO history (user_id, track_id, at) VALUES (?, ?, ?)');
    for (const u of userIds) {
      const last = q('SELECT track_id FROM history WHERE user_id = ? ORDER BY at DESC LIMIT 1').get(u);
      if (!last || last.track_id !== trackId) ins.run(u, trackId, now());
    }
  }

  // ------------------------------------------------------------ frequencies (synced rooms)
  /** key -> { key, kind, ownerId?, channelId?, current, queue, prev, startedAt, paused, pausedPos, rate, radio, listeners:Set<cid> } */
  const rooms = new Map();
  // Rooms survive restarts/deploys: their state is saved here and restored (paused where they were) on boot.
  db.exec('CREATE TABLE IF NOT EXISTS fm_rooms (key TEXT PRIMARY KEY, state TEXT NOT NULL, updated_at INTEGER NOT NULL)');
  const saveQ = q('INSERT INTO fm_rooms (key, state, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at');
  const dirty = new Set();
  function persist(r) {
    dirty.add(r.key);
    if (persist.t) return;
    persist.t = setTimeout(() => {
      persist.t = null;
      for (const k of dirty) {
        const x = rooms.get(k); if (!x) continue;
        try {
          if (!x.current && !x.queue.length) q('DELETE FROM fm_rooms WHERE key = ?').run(k);
          else saveQ.run(k, JSON.stringify({ current: x.current, queue: x.queue.slice(0, 200), prev: x.prev.slice(-20), pos: position(x), paused: x.paused, autoPaused: x.autoPaused, rate: x.rate, radio: x.radio }), now());
        } catch (e) { console.error('fm persist', e.message); }
      }
      dirty.clear();
    }, 1000);
  }
  function room(key) {
    let r = rooms.get(key);
    if (!r) {
      const [kind, id] = key.split(':');
      r = { key, kind: kind === 'u' ? 'user' : 'channel', ownerId: kind === 'u' ? Number(id) : null, channelId: kind === 'c' ? Number(id) : null,
        current: null, queue: [], prev: [], startedAt: 0, paused: true, pausedPos: 0, rate: 1, radio: true, listeners: new Set() };
      rooms.set(key, r);
      const saved = q('SELECT state FROM fm_rooms WHERE key = ?').get(key);
      if (saved) {
        try {
          const st = JSON.parse(saved.state);
          Object.assign(r, { current: st.current || null, queue: st.queue || [], prev: st.prev || [], rate: st.rate || 1, radio: st.radio !== false,
            paused: true, pausedPos: Math.max(0, st.pos || 0), autoPaused: !st.paused || !!st.autoPaused });
        } catch {}
      }
    }
    return r;
  }
  /** Keep the music going: a room that paused only because everyone left picks up where it was when someone tunes back in. */
  function wake(r) {
    if (r.current && r.paused && r.autoPaused) { r.paused = false; r.startedAt = now() - (r.pausedPos / r.rate) * 1000; }
    r.autoPaused = false;
  }
  for (const row of q('SELECT key FROM fm_rooms').all()) if (/^(u|c):\d+$/.test(row.key)) room(row.key);
  const position = (r) => (r.paused ? r.pausedPos : ((now() - r.startedAt) / 1000) * r.rate);
  function canAccess(userId, key) {
    const m = /^(u|c):(\d+)$/.exec(String(key)); if (!m) return false;
    if (m[1] === 'c') {
      if (typeof channelAccess === 'function') return !!channelAccess(userId, Number(m[2]));
      const t = typeof channelTeam === 'function' ? channelTeam(Number(m[2])) : null; // fallback until DMs are wired
      return t != null && teamsFor(userId).some((x) => x.id === t);
    }
    if (Number(m[2]) === userId) return true;
    const mine = new Set(teamsFor(userId).map((t) => t.id));
    return teamsFor(Number(m[2])).some((t) => mine.has(t.id));
  }
  function broadcastSummary(r, sum) {
    if (r.kind === 'channel') {
      if (typeof broadcastChannel === 'function') return broadcastChannel(r.channelId, sum);
      const t = typeof channelTeam === 'function' ? channelTeam(r.channelId) : null; // fallback
      if (t != null) broadcastTeam(t, sum);
      return;
    }
    for (const t of teamsFor(r.ownerId)) broadcastTeam(t.id, sum);
  }
  const listenerUsers = (r) => [...new Set([...r.listeners].map((cid) => conns.get(cid)?.user.id).filter(Boolean))];
  function snapshot(r) {
    return { key: r.key, kind: r.kind, ownerId: r.ownerId, channelId: r.channelId, current: r.current, queue: r.queue.slice(0, 100),
      startedAt: r.startedAt, paused: r.paused, pausedPos: r.pausedPos, rate: r.rate, radio: r.radio, listeners: listenerUsers(r), serverNow: now() };
  }
  function summary(r) {
    return { key: r.key, kind: r.kind, ownerId: r.ownerId, channelId: r.channelId, paused: r.paused, listeners: listenerUsers(r),
      current: r.current && { id: r.current.id, title: r.current.title, artist: r.current.artist, art: r.current.art } };
  }
  function push(r) {
    const snap = JSON.stringify({ t: 'fm.state', state: snapshot(r) });
    for (const cid of r.listeners) { const c = conns.get(cid); if (c && c.ws.readyState === 1) c.ws.send(snap); }
    persist(r);
    broadcastSummary(r, { t: 'fm.onair', room: summary(r) });
  }
  function start(r, track) {
    if (r.current) { r.prev.push(r.current); if (r.prev.length > 50) r.prev.shift(); }
    r.current = track; r.startedAt = now(); r.paused = false; r.pausedPos = 0;
    recordHistory(listenerUsers(r), track.id);
    if (r.queue[0]) download(r.queue[0]); // prefetch
  }
  async function advance(r) {
    if (r.advancing) return;
    r.advancing = true;
    try {
      if (!r.queue.length && r.radio && r.current) {
        const played = new Set([r.current.id, ...r.prev.map((t) => t.id)]);
        r.queue.push(...(await radio(r.current, played)).slice(0, 10));
      }
      const next = r.queue.shift();
      if (next) start(r, next);
      else { r.paused = true; r.pausedPos = 0; r.current = null; }
    } finally { r.advancing = false; }
    push(r);
  }
  function untune(cid) {
    const c = conns.get(cid); if (!c || !c.fm) return;
    const r = rooms.get(c.fm); c.fm = null;
    if (!r) return;
    r.listeners.delete(cid);
    if (!r.listeners.size && !r.paused) { r.pausedPos = position(r); r.paused = true; r.autoPaused = true; }
    push(r);
  }

  function handleWs(cid, m) {
    if (!String(m.t).startsWith('fm.')) return false;
    const c = conns.get(cid); if (!c) return true;
    const me = c.user;
    let key = m.key === 'me' ? `u:${me.id}` : m.key;
    if (m.t === 'fm.untune') { untune(cid); return true; }
    if (m.t === 'fm.onair.list') {
      const list = [...rooms.values()].filter((r) => (r.current || r.listeners.size) && canAccess(me.id, r.key)).map(summary);
      emit(c.ws, { t: 'fm.onair.all', rooms: list });
      return true;
    }
    if (!key) key = c.fm;
    if (!key || !canAccess(me.id, key)) { emit(c.ws, { t: 'fm.gone', key }); if (!m.quiet) emit(c.ws, { t: 'toast', text: 'You can’t tune into that frequency.' }); return true; }
    const r = room(key);

    if (m.t === 'fm.tune') {
      if (c.fm !== key) { untune(cid); c.fm = key; r.listeners.add(cid); }
      wake(r);
      if (r.current && !r.paused) recordHistory([me.id], r.current.id);
      push(r);
      return true;
    }
    if (c.fm !== key) { untune(cid); c.fm = key; r.listeners.add(cid); }

    if (m.t === 'fm.play') {
      const track = saveTrack(m.track); if (!track) return true;
      if (Array.isArray(m.queue)) r.queue = m.queue.slice(0, 200).map(saveTrack).filter(Boolean);
      start(r, track); push(r);
    } else if (m.t === 'fm.enqueue') {
      const list = (Array.isArray(m.tracks) ? m.tracks : [m.track]).slice(0, 200).map(saveTrack).filter(Boolean);
      if (m.next) r.queue.unshift(...list); else r.queue.push(...list);
      if (!r.current) { const first = r.queue.shift(); if (first) start(r, first); }
      push(r);
    } else if (m.t === 'fm.ctl') {
      const pos = position(r);
      switch (m.action) {
        case 'pause': if (!r.paused) { r.paused = true; r.pausedPos = pos; } r.autoPaused = false; break;
        case 'play': if (r.paused && r.current) { r.paused = false; r.startedAt = now() - (pos / r.rate) * 1000; } break;
        case 'seek': { const s = Math.max(0, Number(m.pos) || 0); if (r.paused) r.pausedPos = s; else r.startedAt = now() - (s / r.rate) * 1000; break; }
        case 'rate': {
          const rate = Math.min(1.6, Math.max(0.5, Number(m.rate) || 1));
          if (!r.paused) r.startedAt = now() - (pos / rate) * 1000;
          r.rate = rate; break;
        }
        case 'radio': r.radio = !!m.on; break;
        case 'remove': r.queue.splice(Number(m.index), 1); break;
        case 'move': { const [t] = r.queue.splice(Number(m.from), 1); if (t) r.queue.splice(Number(m.to), 0, t); break; }
        case 'clear': r.queue = []; break;
        case 'prev':
          if (pos > 5 || !r.prev.length) { if (r.paused) r.pausedPos = 0; else r.startedAt = now(); }
          else { if (r.current) r.queue.unshift(r.current); r.current = r.prev.pop(); r.startedAt = now(); r.pausedPos = 0; r.paused = false; }
          break;
        case 'next': advance(r); return true;
        case 'ended': if (r.current && m.id === r.current.id && pos > (r.current.duration || 30) * 0.5) { advance(r); return true; } return true;
        case 'stop': r.current = null; r.queue = []; r.paused = true; r.pausedPos = 0; break;
        default: return true;
      }
      push(r);
    }
    return true;
  }

  // ------------------------------------------------------------ HTTP routes (all need a signed-in user)
  function json(res, status, body) { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); }
  async function route(req, res, url, me, readJson) {
    const p = url.pathname;
    if (!p.startsWith('/api/fm/')) return false;
    let m;
    try {
      if (p === '/api/fm/search') return json(res, 200, { results: await search(url.searchParams.get('q')) }), true;
      if ((m = p.match(/^\/api\/fm\/stream\/(.+)$/))) {
        const t = getTrack(decodeURIComponent(m[1]));
        if (!t) return json(res, 404, { error: 'Unknown track.' }), true;
        await stream(req, res, t); return true;
      }
      if ((m = p.match(/^\/api\/fm\/lyrics\/(.+)$/))) {
        const t = getTrack(decodeURIComponent(m[1]));
        return json(res, t ? 200 : 404, t ? await lyrics(t) : { error: 'Unknown track.' }), true;
      }
      if ((m = p.match(/^\/api\/fm\/radio\/(.+)$/))) {
        const t = getTrack(decodeURIComponent(m[1]));
        return json(res, t ? 200 : 404, t ? { results: await radio(t) } : { error: 'Unknown track.' }), true;
      }
      if (p === '/api/fm/previews') return json(res, 200, { items: await previews(me.id) }), true;
      if (p === '/api/fm/library') return json(res, 200, library(me.id)), true;
      if (p === '/api/fm/home') return json(res, 200, home(me.id)), true;
      if (p === '/api/fm/like' && req.method === 'POST') {
        const t = saveTrack((await readJson(req)).track);
        if (!t) return json(res, 400, { error: 'Bad track.' }), true;
        const had = q('SELECT 1 FROM likes WHERE user_id = ? AND track_id = ?').get(me.id, t.id);
        if (had) q('DELETE FROM likes WHERE user_id = ? AND track_id = ?').run(me.id, t.id);
        else q('INSERT INTO likes (user_id, track_id, at) VALUES (?, ?, ?)').run(me.id, t.id, now());
        return json(res, 200, { liked: !had }), true;
      }
      if (p === '/api/fm/playlists' && req.method === 'POST') {
        const name = String((await readJson(req)).name || '').trim().slice(0, 60);
        if (!name) return json(res, 400, { error: 'Name the playlist.' }), true;
        const r = q('INSERT INTO playlists (user_id, name, created_at) VALUES (?, ?, ?)').run(me.id, name, now());
        return json(res, 200, { id: Number(r.lastInsertRowid), name }), true;
      }
      if (p === '/api/fm/playlists/import' && req.method === 'POST') {
        const raw = String((await readJson(req)).url || '').slice(0, 1000);
        try { return json(res, 200, await importPlaylist(me.id, raw)), true; }
        catch (e) { return json(res, e.status || 502, { error: e.message }), true; }
      }
      if ((m = p.match(/^\/api\/fm\/playlists\/(\d+)(\/tracks|\/sync)?$/))) {
        const pl = q('SELECT id, name, user_id, source_url, synced_at FROM playlists WHERE id = ?').get(Number(m[1]));
        if (!pl || pl.user_id !== me.id) return json(res, 404, { error: 'No such playlist.' }), true;
        if (m[2] === '/sync') {
          if (req.method !== 'POST') return json(res, 405, { error: 'Use POST.' }), true;
          try { return json(res, 200, await syncPlaylist(pl)), true; }
          catch (e) { return json(res, e.status || 502, { error: e.message }), true; }
        }
        if (!m[2] && req.method === 'GET') {
          const tracks = q(`SELECT t.id, t.src, t.url, t.title, t.artist, t.duration, t.art FROM playlist_tracks x JOIN tracks t ON t.id = x.track_id
            WHERE x.playlist_id = ? ORDER BY x.pos`).all(pl.id);
          return json(res, 200, { id: pl.id, name: pl.name, source_url: pl.source_url || null, synced_at: pl.synced_at || null, tracks }), true;
        }
        if (!m[2] && req.method === 'DELETE') { q('DELETE FROM playlist_tracks WHERE playlist_id = ?').run(pl.id); q('DELETE FROM playlists WHERE id = ?').run(pl.id); return json(res, 200, { ok: true }), true; }
        if (!m[2] && req.method === 'PATCH') {
          // rename and/or reorder: { name?, order?: [trackId, …] } (order must list exactly the playlist's tracks)
          const b = await readJson(req);
          if (b.name !== undefined) {
            const name = String(b.name || '').trim().slice(0, 60);
            if (!name) return json(res, 400, { error: 'Name the playlist.' }), true;
            q('UPDATE playlists SET name = ? WHERE id = ?').run(name, pl.id);
          }
          if (Array.isArray(b.order)) {
            const have = new Set(q('SELECT track_id FROM playlist_tracks WHERE playlist_id = ?').all(pl.id).map((r) => r.track_id));
            const order = [...new Set(b.order.map(String))];
            if (order.length !== have.size || !order.every((t) => have.has(t))) return json(res, 400, { error: 'Order must list every track in the playlist once.' }), true;
            setPlaylistTracks(pl.id, order);
          }
          return json(res, 200, { ok: true, name: q('SELECT name FROM playlists WHERE id = ?').get(pl.id).name }), true;
        }
        if (m[2] === '/tracks' && req.method === 'POST') {
          const b = await readJson(req);
          const list = (Array.isArray(b.tracks) ? b.tracks : [b.track]).map(saveTrack).filter(Boolean);
          let pos = (q('SELECT MAX(pos) AS m FROM playlist_tracks WHERE playlist_id = ?').get(pl.id)?.m || 0);
          const ins = q('INSERT OR IGNORE INTO playlist_tracks (playlist_id, track_id, pos) VALUES (?, ?, ?)');
          for (const t of list) ins.run(pl.id, t.id, ++pos);
          return json(res, 200, { ok: true, added: list.length }), true;
        }
        if (m[2] === '/tracks' && req.method === 'DELETE') {
          q('DELETE FROM playlist_tracks WHERE playlist_id = ? AND track_id = ?').run(pl.id, String(url.searchParams.get('track')));
          return json(res, 200, { ok: true }), true;
        }
      }
      if (p === '/api/fm/status') return json(res, 200, { ytdlp: ytdlpOk, binary: YTDLP }), true;
      return json(res, 404, { error: 'Unknown endpoint.' }), true;
    } catch (e) {
      console.warn('[music]', e.message);
      return json(res, 502, { error: e.message }), true;
    }
  }

  /** For public profiles: what this person is playing right now (if anything), and whether the viewer may tune in. */
  function onAir(userId, viewerId) {
    const r = rooms.get(`u:${userId}`);
    if (!r || !r.current || r.paused) return null;
    return { title: r.current.title, artist: r.current.artist, art: r.current.art, listeners: listenerUsers(r).length,
      key: r.key, canTune: !!viewerId && canAccess(viewerId, r.key) };
  }

  return { route, handleWs, untune, onAir, playlistUrl, likedIds: (userId) => q('SELECT track_id FROM likes WHERE user_id = ?').all(userId).map((r) => r.track_id) };
};
