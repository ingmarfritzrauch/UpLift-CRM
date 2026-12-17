# Uplift CRM: Server und Oberfläche in einem Container.
FROM node:22-alpine AS bau
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
ENV NODE_ENV=production PORT=3000
WORKDIR /app
COPY --from=bau /app/package.json ./
COPY --from=bau /app/node_modules node_modules
COPY --from=bau /app/apps/api/package.json apps/api/
COPY --from=bau /app/apps/api/dist apps/api/dist
COPY --from=bau /app/apps/web/dist apps/web/dist
COPY --from=bau /app/db db
COPY --from=bau /app/scripts scripts
# Ablage für große Studio-Dateien (über 25 MB); auf dem Server ein eigenes Volume.
ENV DATEI_VERZEICHNIS=/app/dateien
RUN mkdir -p /app/dateien && chown node:node /app/dateien
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:3000/api/gesundheit || exit 1
CMD ["sh", "scripts/start.sh"]
