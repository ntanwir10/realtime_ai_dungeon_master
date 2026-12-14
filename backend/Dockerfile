# Node 22 LTS (Debian slim: glibc, so native packages work without extra libs)
FROM node:22.23.1-slim AS base
WORKDIR /app

# All dependencies, for compiling TypeScript
FROM base AS build
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# Production image: runtime dependencies + compiled JavaScript only
FROM base AS runner
ENV NODE_ENV=production
ENV PORT=3001
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist

# The base image's non-root user
USER node

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "require('http').get('http://localhost:3001/api/health', (res) => { process.exit(res.statusCode === 200 ? 0 : 1) })"

CMD ["node", "dist/src/server.js"]
