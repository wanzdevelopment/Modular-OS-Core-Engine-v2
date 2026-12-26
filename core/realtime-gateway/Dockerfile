FROM node:22-alpine

WORKDIR /app
COPY core/realtime-gateway/package.json ./
COPY core/realtime-gateway/src ./src

USER node
EXPOSE 8081

CMD ["node", "src/server.mjs"]
