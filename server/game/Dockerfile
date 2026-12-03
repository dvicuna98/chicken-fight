# Game server: Node on Alpine. Serves the web, keeps the rooms and runs the fights.
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app/server/game
COPY server/game/package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY server/game/server.mjs ./
COPY web/ /app/web/
USER node
EXPOSE 8787
CMD ["node", "server.mjs"]
