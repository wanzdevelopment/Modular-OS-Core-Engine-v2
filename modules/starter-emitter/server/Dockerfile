FROM node:22-alpine

WORKDIR /app
COPY packages/core-bridge-sdk/package.json ./node_modules/@modular-os/bridge/package.json
COPY packages/core-bridge-sdk/dist ./node_modules/@modular-os/bridge/dist
COPY modules/starter-emitter/server/package.json ./package.json
COPY modules/starter-emitter/server/server.mjs ./server.mjs

USER node
EXPOSE 4101

CMD ["node", "server.mjs"]
