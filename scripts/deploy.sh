#!/bin/bash

# AI Dungeon Master Deployment Script
# This script deploys the application to production

set -e

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# Configuration
COMPOSE_FILE="docker-compose.prod.yml"

echo -e "${GREEN}🚀 Starting AI Dungeon Master deployment...${NC}"

# Check if Docker is running
if ! docker info > /dev/null 2>&1; then
    echo -e "${RED}❌ Docker is not running. Please start Docker and try again.${NC}"
    exit 1
fi

# Compose v2 is "docker compose"; fall back to the standalone docker-compose
if docker compose version > /dev/null 2>&1; then
    COMPOSE=(docker compose -f "$COMPOSE_FILE")
elif command -v docker-compose &> /dev/null; then
    COMPOSE=(docker-compose -f "$COMPOSE_FILE")
else
    echo -e "${RED}❌ Docker Compose is not installed. Please install it and try again.${NC}"
    exit 1
fi

# The backend reads its settings, including the OpenAI key, from backend/.env.production
# (untracked, so the real key is never committed)
if [ ! -f backend/.env.production ]; then
    echo -e "${YELLOW}⚠️  Create it first: cp backend/.env.production.example backend/.env.production${NC}"
    exit 1
fi
if grep -qE '^OPENAI_API_KEY=(your_openai_api_key_here)?$' backend/.env.production; then
    echo -e "${YELLOW}⚠️  Set OPENAI_API_KEY in backend/.env.production before deploying.${NC}"
    exit 1
fi

# A wrong key still deploys "healthy", just with no lore and no AI, so check it before
# touching the running deployment. Listing models is free; the header goes via stdin, not argv.
OPENAI_KEY=$(sed -n 's/^OPENAI_API_KEY=//p' backend/.env.production | tail -1 | tr -d "\"'\r")
KEY_STATUS=$(printf 'Authorization: Bearer %s\n' "$OPENAI_KEY" |
    curl -s -o /dev/null -w '%{http_code}' --max-time 15 -H @- https://api.openai.com/v1/models) || true
unset OPENAI_KEY
if [ "$KEY_STATUS" != "200" ]; then
    echo -e "${RED}❌ OpenAI did not accept OPENAI_API_KEY in backend/.env.production (HTTP $KEY_STATUS; 000 = unreachable).${NC}"
    exit 1
fi
echo -e "${GREEN}✅ OpenAI key accepted${NC}"

# Build and start services
echo -e "${YELLOW}🔨 Building and starting services...${NC}"
# Build before touching the running stack: if the build fails, the old deployment keeps serving.
# "up" then replaces only the containers whose image or config changed.
"${COMPOSE[@]}" build --no-cache
"${COMPOSE[@]}" up -d --remove-orphans

# Wait for services to be healthy
echo -e "${YELLOW}⏳ Waiting for services to be healthy...${NC}"
sleep 30

# Check service health
echo -e "${YELLOW}🔍 Checking service health...${NC}"

# Check Redis
if "${COMPOSE[@]}" exec -T redis redis-cli ping | grep -q "PONG"; then
    echo -e "${GREEN}✅ Redis is healthy${NC}"
else
    echo -e "${RED}❌ Redis is not healthy${NC}"
    exit 1
fi

# Check Backend (only reachable through nginx in production)
if curl -f http://localhost:5173/api/health > /dev/null 2>&1; then
    echo -e "${GREEN}✅ Backend is healthy${NC}"
else
    echo -e "${RED}❌ Backend is not healthy${NC}"
    exit 1
fi

# Check Frontend
if curl -f http://localhost:5173 > /dev/null 2>&1; then
    echo -e "${GREEN}✅ Frontend is healthy${NC}"
else
    echo -e "${RED}❌ Frontend is not healthy${NC}"
    exit 1
fi

# The backend seeds lore with OpenAI embeddings before it starts listening, so it's done by now;
# none means seeding failed (e.g. a key with no quota left)
if curl -fsS http://localhost:5173/api/lore 2>/dev/null | grep -q '"title"'; then
    echo -e "${GREEN}✅ Lore is seeded${NC}"
else
    echo -e "${RED}❌ No lore: seeding failed. See: ${COMPOSE[*]} logs backend${NC}"
    exit 1
fi

echo -e "${GREEN}🎉 Deployment completed successfully!${NC}"
echo -e "${GREEN}📱 Frontend: http://localhost:5173${NC}"
echo -e "${GREEN}🔧 Backend API (via nginx): http://localhost:5173/api${NC}"
echo -e "${GREEN}📊 Health Check: http://localhost:5173/api/health${NC}"

# Show logs
echo -e "${YELLOW}📋 Recent logs:${NC}"
"${COMPOSE[@]}" logs --tail=20
