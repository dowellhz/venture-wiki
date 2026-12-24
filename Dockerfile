FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
COPY vendor/pptxgenjs/ ./vendor/pptxgenjs/
RUN npm ci --omit=dev --ignore-scripts --no-fund --no-audit && npm cache clean --force
COPY . .
RUN find /app -path /app/node_modules -prune -o -exec chmod a+rX {} + \
    && mkdir -p /var/lib/wiki/data && chown -R node:node /var/lib/wiki
USER node
ENV NODE_ENV=production HOST=0.0.0.0 PORT=1234 WIKI_DATA_DIR=/var/lib/wiki/data WIKI_ENV_FILE=/var/lib/wiki/.env WIKI_BOOTSTRAP_DIR=/var/lib/wiki
EXPOSE 1234
CMD ["sh", "docker/start.sh"]
