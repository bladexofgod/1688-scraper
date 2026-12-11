# 1688 Scraper API — always-on host only (Railway / Render / Fly.io / VPS).
# Do NOT deploy to Vercel serverless: this needs a persistent Chrome,
# a logged-in ~/.1688 session, and 30-120s runs.
FROM node:24-bookworm-slim

# System deps Playwright Chromium needs
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl \
    libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 \
    libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 \
    libgbm1 libasound2 libpango-1.0-0 libcairo2 libatspi2.0-0 \
  && rm -rf /var/lib/apt/lists/*

# 1688-cli (global) + its Playwright Chromium (incl. headless shell)
RUN npm i -g 1688-cli \
  && /usr/local/lib/node_modules/1688-cli/node_modules/.bin/playwright install chromium \
  && /usr/local/lib/node_modules/1688-cli/node_modules/.bin/playwright install --only-shell chromium \
  || true

WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY server.js mock-data.js ./

# The 1688 login session lives here — mount a persistent volume on it
# (Railway Volume / Render Disk at /root/.1688), or login is lost on redeploy.
VOLUME /root/.1688

ENV PORT=3000 MOCK_1688=0
EXPOSE 3000
CMD ["npm", "start"]
