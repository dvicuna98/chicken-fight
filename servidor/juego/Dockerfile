# Servidor del juego: Node sobre Alpine. Sirve la web, lleva las salas y corre las peleas.
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app/servidor/juego
COPY servidor/juego/package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY servidor/juego/servidor.mjs ./
COPY web/ /app/web/
USER node
EXPOSE 8787
CMD ["node", "servidor.mjs"]
