# KeepCast runs its TypeScript directly on Node 24 (type stripping), so the
# image is just Node, the four runtime dependencies and the source.
FROM node:26-alpine

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
 && npm cache clean --force

COPY src ./src
COPY web ./web

LABEL io.hass.type="addon" \
      io.hass.version="0.1.0" \
      org.opencontainers.image.title="KeepCast" \
      org.opencontainers.image.description="Keeps a Home Assistant dashboard on every Google Nest Hub" \
      org.opencontainers.image.source="https://github.com/liltaket/keepcast" \
      org.opencontainers.image.licenses="MIT"

CMD ["node", "src/main.ts"]
