# Pinned to the exact image; Dependabot proposes newer ones.
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33

ENV NODE_ENV=production \
    PORT=7284 \
    DATA_DIR=/data

WORKDIR /app
# The one dependency, and an optional one: the Anthropic SDK behind READ A RECEIPT (lib/receipt.js). It is only
# loaded when ANTHROPIC_API_KEY is set. Installed from the lockfile, with npm's cache left out of the image.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY server.js ./
COPY lib ./lib
COPY public ./public

RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 7284

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD wget -qO- "http://127.0.0.1:${PORT:-7284}/healthz" || exit 1

CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
