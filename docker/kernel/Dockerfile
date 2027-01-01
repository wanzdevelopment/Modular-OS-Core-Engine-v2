FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
COPY core/kernel/package.json ./core/kernel/
RUN npm ci --workspace=@modular-os/kernel --include-workspace-root=false

COPY core/kernel/tsconfig.json ./core/kernel/
COPY core/kernel/src ./core/kernel/src
RUN npm run build --workspace=@modular-os/kernel

FROM node:22-alpine
WORKDIR /app

ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY core/kernel/package.json ./core/kernel/
RUN npm ci --omit=dev --workspace=@modular-os/kernel --include-workspace-root=false --no-audit --no-fund

COPY --from=builder /app/core/kernel/dist ./dist
COPY core/kernel/package.json ./package.json

USER node
EXPOSE 8000

CMD ["node", "dist/server.js"]
