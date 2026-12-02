FROM node:24-slim

# ffmpeg + yt-dlp (+ Deno, which yt-dlp uses to handle YouTube's player JS).
# Picks the right binaries for the CPU, so it builds on x86_64 and ARM (aarch64 / armv7).
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg ca-certificates curl unzip \
 && arch="$(uname -m)" \
 && case "$arch" in \
      aarch64|arm64) YTDLP=yt-dlp_linux_aarch64; DENO=deno-aarch64-unknown-linux-gnu ;; \
      armv7l|armhf)  YTDLP=yt-dlp_linux_armv7l;  DENO= ;; \
      *)             YTDLP=yt-dlp_linux;         DENO=deno-x86_64-unknown-linux-gnu ;; \
    esac \
 && curl -fsSL -o /usr/local/bin/yt-dlp "https://github.com/yt-dlp/yt-dlp/releases/latest/download/$YTDLP" \
 && chmod +x /usr/local/bin/yt-dlp \
 && if [ -n "$DENO" ]; then \
      curl -fsSL -o /tmp/deno.zip "https://github.com/denoland/deno/releases/latest/download/$DENO.zip" \
      && unzip -q /tmp/deno.zip -d /usr/local/bin && chmod +x /usr/local/bin/deno && rm /tmp/deno.zip; \
    fi \
 && yt-dlp --version \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .

ENV NODE_ENV=production PORT=4100 DATA_DIR=/data
VOLUME /data
EXPOSE 4100
CMD ["node", "server.js"]
