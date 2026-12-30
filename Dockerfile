FROM node:26-alpine

ENV NODE_ENV=production \
    PORT=7284 \
    DATA_DIR=/data

WORKDIR /app
COPY package.json server.js ./
COPY lib ./lib
COPY public ./public

RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 7284

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD wget -qO- http://127.0.0.1:7284/healthz || exit 1

CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
