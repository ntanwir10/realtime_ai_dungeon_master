# 🐍 Real-Time AI Dungeon Master - Redis AI Challenge Submission

🚀 **AI-powered collaborative storytelling through real-time multiplayer adventures!** Built entirely around **Redis** as the high-performance real-time data layer, this project pushes the boundaries of interactive AI gaming.

> **Real-Time AI Dungeon Master** - The ultimate AI-powered multiplayer game, leveraging Redis for seamless real-time state management and dynamic storytelling.

**Built for the [Redis AI Challenge](https://dev.to/challenges/redis-2025-07-23?)** 🏆

> Competing in the **"Real-Time AI Innovators"** challenge prompt, demonstrating how Redis accelerates the future of AI through high-impact use cases like real-time event streaming, pub/sub broadcasting, and state management.

## 📋 Table of Contents

- [🎯 Project Overview](#-project-overview)
- [Features](#features)
- [Architecture](#architecture)
- [🧠 Semantic Lore System](#-semantic-lore-system)
- [Prerequisites](#prerequisites)
- [Quick Start](#quick-start)
- [🏗️ Service Architecture & Container Details](#️-service-architecture--container-details)
- [Docker Deployment](#docker-deployment)
- [API Endpoints](#api-endpoints)
- [Development](#development)
- [Project Structure](#project-structure)
- [Redis Data Structures](#redis-data-structures)
- [🔧 Redis CLI Commands & Data Access](#-redis-cli-commands--data-access)
- [📊 Real Redis Data Examples](#-real-redis-data-examples)
- [🔍 Understanding Redis Data Structure](#-understanding-redis-data-structure)
- [📋 Redis Command Summary](#-redis-command-summary)
- [Environment Variables](#environment-variables)
- [🔍 Troubleshooting](#-troubleshooting)
- [Contributing](#contributing)
- [Support](#support)

## 🎯 Project Overview

This project was built for the **[Redis AI Challenge](https://dev.to/challenges/redis-2025-07-23?)** for the **"Real-Time AI Innovators"** challenge prompt. The goal was to build an innovative AI-powered application using Redis as the real-time data layer, going beyond simple chatbots to explore high-impact use cases like real-time multiplayer gaming with AI-driven storytelling.

### Challenge Submission Details

- **Challenge:** Redis AI Challenge
- **Prompt:** Real-Time AI Innovators
- **Focus:** Real-time multiplayer AI dungeon master using Redis for state management, event streaming, and pub/sub broadcasting
- **Technology Stack:** Redis, Node.js, React, OpenAI API, Socket.IO, Docker, TypeScript, Tailwind CSS, Vite, nginx

### How This Project Demonstrates Redis AI Innovation

This project showcases how Redis accelerates the future of AI by implementing several high-impact use cases:

#### **1. Real-Time Feature Streaming for ML Workflows**

- **Redis Streams (XADD, XREVRANGE)** capture every player action as immutable events
- **Real-time event processing** feeds AI context for intelligent responses

#### **2. Fast State Retrieval for Prompt Construction**

- **Redis Hashes (HSET, HGETALL)** store game state and context for rapid retrieval
- **Prompt construction** from the last 10 turns of history, the party's state and relevant lore

#### **3. Real-Time State Management for AI Applications**

- **Redis Pub/Sub (PUBLISH, SUBSCRIBE)** enables instant narrative broadcasting to all players
- **Synchronized game state** across multiple players in real-time
- **Low-latency updates** for immersive multiplayer experiences

#### **4. Advanced Redis Data Structures for AI Applications**

- **Redis Sets** track active players in each session with `SADD`, `SREM`, `SCARD`
- **Redis Sorted Set** `games:active` lists sessions by last activity for the session browser (`KEYS` runs only once, at startup, to rebuild it)
- **Redis DEL** provides session cleanup and data management
- **Redis JSON + Search** power semantic lore search: a vector index over the stored embeddings
- **Redis Connection Management** with dual clients (main + subscriber) for optimal performance

#### **5. Semantic Lore System for Enhanced AI Context**

- **Redis JSON (JSON.SET, JSON.GET)** stores lore with embeddings
- **Semantic similarity search**: a RediSearch vector index (`idx:lore`, cosine) answers KNN queries inside Redis
- **Multi-type lore management** (characters, locations, items, world rules, quests)
- **Tag-based indexing** for efficient lore retrieval and categorization
- **Contextual AI responses** that reference relevant lore based on player actions

> **Note**: For detailed Redis feature descriptions, see the [Features](#features) section below.

#### **6. Beyond Simple Chatbots**

- **Complex game logic** with persistent world state
- **Multiplayer coordination** with real-time player tracking
- **Dynamic storytelling** that adapts to collective player actions
- **Session persistence** with automatic rejoining capabilities
- **Semantic search** for contextual AI responses

This demonstrates how Redis can power sophisticated AI applications that go far beyond simple question-answer interactions, creating truly interactive and collaborative AI experiences.

### 🏆 Redis AI Challenge Impact

This project was specifically built for the **[Redis AI Challenge](https://dev.to/challenges/redis-2025-07-23?)** and demonstrates several key innovations in AI-powered applications using Redis:

#### **Challenge Alignment**

- **Challenge**: Redis AI Challenge
- **Prompt**: Real-Time AI Innovators
- **Focus**: Real-time multiplayer AI dungeon master using Redis for state management, event streaming, and pub/sub broadcasting
- **Technology Stack**: Redis, Node.js, React, OpenAI API, Socket.IO, Docker, TypeScript, Tailwind CSS, Vite, nginx

#### **Key Innovations**

This project showcases how Redis accelerates the future of AI through:

- **Real-time multiplayer gaming** with instant state synchronization
- **Semantic lore system** with AI-powered contextual responses
- **Event streaming** for the game history
- **Advanced Redis data structures** (Streams, Hashes, Sets, Sorted Sets, JSON, vector search) for optimal performance
- **Beyond simple chatbots** - creating truly interactive AI experiences

## Features

### Core Game Features

- **Real-time Multiplayer**: Multiple players can join the same game session
- **AI Dungeon Master**: Powered by OpenAI GPT models for dynamic storytelling
- **Session Management**: Create and join game sessions via unique URLs
- **Session Discovery**: Browse and join active sessions with player counts
- **Session Persistence**: The URL `?session=` is the source of truth, so a refresh or shared link rejoins the session; `localStorage` holds the player key, owner tokens and the last session (offered as "Resume last adventure")
- **Session Deletion**: Owner-only (the creating browser holds the owner token); idle sessions expire after 24 hours

### Redis-Powered Infrastructure

- **Redis Streams (XADD, XREVRANGE)**: Immutable event logging for game history
  - Captures every player action as immutable events
  - Keeps the session's turn log
  - Feeds AI context for intelligent responses
- **Redis Hashes (HSET, HGETALL)**: Fast game state management
  - Stores game state and context for rapid retrieval
  - Stores per-player characters (location, HP, inventory) used in prompts
- **Redis Pub/Sub (PUBLISH, SUBSCRIBE)**: Real-time narrative broadcasting
  - Enables instant narrative broadcasting to all players
  - Synchronizes game state across multiple players in real-time
  - Provides low-latency updates for immersive multiplayer experiences
- **Redis Sets (SADD, SREM, SCARD)**: Player tracking and session management
  - Tracks active players in each session
- **Redis Sorted Set (ZADD, ZRANGE, ZREMRANGEBYSCORE)**: Session discovery
  - `games:active` holds session ids scored by last activity, read newest first by the session browser
  - Sessions idle past the 24-hour TTL are dropped from it
- **Redis DEL**: Session cleanup and data management
  - Removes all session data when deleting
  - Session keys also expire 24 hours after the last activity
- **Redis JSON + Search (JSON.SET, JSON.GET, FT.SEARCH)**: Semantic lore system with embeddings
  - Stores each lore entry and its embedding as a JSON document
  - A vector index (`idx:lore`) finds the most similar entries by cosine distance
  - Provides multi-type lore management (characters, locations, items, world rules, quests)
  - Supports tag-based indexing for efficient lore retrieval and categorization

### Real-Time Communication

- **WebSocket Communication**: Real-time updates across all connected players
- **Cross-platform Synchronization**: All players see the same game state
- **Low-latency Updates**: Immersive multiplayer experiences
- **Connection Recovery**: The client reconnects indefinitely and rejoins the same session

### AI Integration

- **Context-Aware Storytelling**: AI adapts to collective player actions
- **Multi-session AI Context**: Session-specific prompts and responses
- **Fallback Responses**: Graceful handling when AI services are unavailable
- **Error-Specific Handling**: Rate limits, quotas, and network issues
- **Real-time Narrative Generation**: Immediate broadcasting to all players
- **Semantic Lore System**: Lore with embedding-based search (top 3 entries injected into the prompt)
- **Contextual AI Responses**: References relevant lore based on player actions

### Production-Ready Features

- **Docker Containerization**: Scalable deployment with docker-compose
- **Health Monitoring**: Redis connection status and system health checks
- **Rate Limiting**: Per-IP limits on REST calls, session creation, game commands and sockets; one AI call per session at a time
- **Error Handling**: Graceful degradation with comprehensive error messages
- **Environment Validation**: Checks the required variables (`REDIS_URL`, `OPENAI_API_KEY`, `PORT`) at startup
- **Graceful Shutdown**: Proper cleanup of connections and resources

### User Experience

- **Modern UI**: Beautiful React interface with Tailwind CSS
- **Theme Support**: Dark/light mode with theme persistence
- **Toast Notifications**: User feedback for all actions
- **Loading States**: Visual feedback during AI processing
- **Error Boundaries**: Crash protection and recovery
- **Responsive Design**: Works on desktop and mobile devices

### Advanced Features

- **Player-Driven Narrative**: Collective actions influence the story
- **Real-time Collaboration**: Shared storytelling experiences
- **Event History**: Redis Streams log every command and DM reply
- **Session Resume**: Refresh or a shared link rejoins the same session and character, and the menu offers "Resume last adventure" while your last session is active
- **Player Context Preservation**: Maintains context across reconnections
- **Semantic Lore Search**: AI-powered contextual responses using embeddings
- **Multi-type Lore Management**: Characters, locations, items, world rules, and quests
- **Tag-based Lore Indexing**: Efficient categorization and retrieval system

## Architecture

### System Architecture

```mermaid
graph TD
    subgraph Players
        A[Player 1] --> C{Frontend UI}
        B[Player 2] --> C{Frontend UI}
    end

    subgraph Backend Infrastructure
        D[Node.js App Server] -- Manages --> E[Game Logic]
        E -- Interacts with --> F[Redis Core]
        E -- Sends prompts to --> G[LLM Service]
    end

    subgraph Redis Core
        F -- Uses --> H[Hashes for State]
        F -- Uses --> I[Streams for Events]
        F -- Uses --> J[Pub/Sub for Broadcasts]
        F -- Uses --> K[JSON for Lore]
    end

    C -- WebSocket --> D
    D -- Pub/Sub --> C
    G -- Returns narrative --> D

    style C fill:#4f46e5,stroke:#1e1b4b,stroke-width:2px,color:#ffffff
    style D fill:#059669,stroke:#064e3b,stroke-width:2px,color:#ffffff
    style F fill:#dc2626,stroke:#7f1d1d,stroke-width:2px,color:#ffffff
    style G fill:#7c3aed,stroke:#581c87,stroke-width:2px,color:#ffffff
```

### Data Flow (A Single Turn)

```mermaid
sequenceDiagram
    participant Player
    participant Frontend
    participant Backend
    participant Redis
    participant LLM

    Player->>Frontend: Types command "attack goblin"
    Frontend->>Backend: Sends command via WebSocket
    Backend->>Redis: XADD to session stream (event log)
    Backend->>Redis: HGETALL party characters (hash) and load lore
    Redis-->>Backend: Returns state data
    Backend->>LLM: Constructs & sends prompt
    LLM-->>Backend: Returns narrative & state changes
    Backend->>Redis: HSET updated characters (hash)
    Backend->>Redis: PUBLISH narrative to session channel
    Redis-->>Backend: Broadcasts to subscribers
    Backend->>Frontend: Relays narrative via WebSocket
    Frontend->>Player: Displays new story text
```

### Docker Architecture Flow

The application uses a **multi-container Docker setup** with nginx as a reverse proxy:

```flow
┌─────────────┐    ┌─────────────┐    ┌─────────────┐
│   Browser   │───►│   nginx     │───►│   React     │
│             │    │  (frontend) │    │   (frontend)│
└─────────────┘    └─────────────┘    └─────────────┘
                           │
                           ▼
                    ┌─────────────┐    ┌─────────────┐
                    │   Backend   │◄──►│    Redis    │
                    │  (Node.js)  │    │   (State)   │
                    └─────────────┘    └─────────────┘
```

**Container Details:**

- **Frontend Container (nginx-based)**: Multi-stage build serving React app with API proxying
- **Backend Container (Node.js)**: Express server with Socket.IO for real-time communication
- **Redis Container**: Redis 8 with the JSON and Search modules (documents and the lore vector index)

## 🧠 Semantic Lore System

The application includes a sophisticated semantic lore system that enhances AI responses with contextual knowledge:

### Lore Types

- **Characters**: NPCs, allies, enemies, and their backstories
- **Locations**: Places, dungeons, cities, and their descriptions
- **Items**: Weapons, artifacts, magical objects, and their properties
- **World Rules**: Magic systems, laws, customs, and game mechanics
- **Quests**: Missions, objectives, and storylines

### Semantic Search Features

- **Embedding Generation**: Uses OpenAI's text-embedding-3-small model
- **Cosine Similarity**: Finds most relevant lore based on semantic similarity
- **Contextual Retrieval**: A KNN query on the `idx:lore` vector index (FLAT, FLOAT32, 1536 dimensions, cosine) returns the nearest entries; the top 3 are injected into the prompt
- **Default Lore**: 9 entries (world rules, characters, locations, items, a quest), created at startup if missing
- **Tag-based Indexing**: Efficient categorization and filtering
- **Multi-type Search**: Search across all lore types or filter by specific type

### Redis JSON Integration

- **JSON.SET**: Stores lore entries with embeddings and metadata
- **JSON.GET**: Retrieves complete lore entries with all fields
- **Type Indexing**: Uses Redis Sets for efficient type-based queries
- **Tag Indexing**: Uses Redis Sets for tag-based filtering
- **Vector Index**: `FT.CREATE idx:lore` over `lore:*` JSON documents (a VECTOR field on `$.embedding`, a TAG on `$.type`), created at startup; `FT.SEARCH` serves both KNN lookups and the full lore list

### Contextual AI Enhancement

- **Automatic Lore Selection**: AI responses include relevant lore context
- **Model**: `gpt-4o-mini` with a JSON-schema reply: the narrative plus the acting player's location, HP change and items gained or lost, which update their character
- **Dynamic Storytelling**: Lore influences narrative generation
- **Consistent World Building**: Maintains lore consistency across sessions
- **Player-Driven Discovery**: Lore reveals based on player actions

## Prerequisites

- Node.js 20.19+ (22 recommended; Vite 7 needs 20.19+)
- Redis 8 (includes the JSON and Search modules) or Redis Stack
- OpenAI API Key

## Quick Start

### Option 1: Docker Compose (Recommended - Easiest)

```bash
# 1. Clone the Repository
git clone https://github.com/ntanwir10/realtime_ai_dungeon_master
cd realtime_ai_dungeon_master

# 2. Set Up Environment Variables
cp backend/.env.example backend/.env
# Edit backend/.env and add your OpenAI API key

# 3. Start Everything with Docker
docker-compose up --build

# 4. Access the Application
# Frontend: http://localhost:5173
# Backend API: http://localhost:3001
# Redis: localhost:6379 (dev compose publishes all three)
```

**What this starts:**

- ✅ **Redis** 8 with the JSON and Search modules (port 6379)
- ✅ **Backend** Node.js server (port 3001)
- ✅ **Frontend** React app with nginx (port 5173)
- ✅ **All networking** between containers

### Option 2: Manual Development Setup

```bash
# 1. Clone the Repository
git clone https://github.com/ntanwir10/realtime_ai_dungeon_master
cd realtime_ai_dungeon_master

# 2. Set Up Environment Variables
cp backend/.env.example backend/.env
# Edit backend/.env and add your OpenAI API key

# 3. Install Dependencies
cd backend && npm install
cd ../frontend && npm install

# 4. Start Redis 8 (includes the JSON and Search modules)
docker run -d -p 6379:6379 redis:8.2.12-bookworm

# 5. Start the Application
# Terminal 1 - Backend
cd backend
npm run dev

# Terminal 2 - Frontend
cd frontend
npm run dev

# 6. Access the Application
# Frontend: http://localhost:5173 (the Vite dev server proxies /api and /socket.io to localhost:3001)
# Backend API: http://localhost:3001
```

Production build of the backend: `cd backend && npm run build && npm start` (runs `dist/src/server.js`).

**Tests:** `cd backend && npm test` runs 11 end-to-end tests against the real backend, a fake OpenAI server (no paid calls) and a separate, disposable Redis server on port 6380 (`docker run -d --name rtdm-tests-redis -p 6380:6379 redis:8.2.12-bookworm`; override with `TEST_REDIS_URL`). Use a separate server rather than a database number: node-redis ignores the `/db` part of the URL and search indexes are server-wide, and the tests clear lore and indexes on the server they use.

### Docker Commands

```bash
# Start all services
docker-compose up --build

# Start in background
docker-compose up -d --build

# Stop all services
docker-compose down

# View logs
docker-compose logs -f

# Restart specific service
docker-compose restart backend
```

## 🏗️ Service Architecture & Container Details

### **Redis Container**

- **Port**: 6379
- **Image**: `redis:8.2.12-bookworm` (Redis 8 includes the JSON and Search modules)
- **Purpose**: Database, event log, pub/sub and the lore vector index
- **Data**: Game sessions, events, lore, player tracking
- **Features**: JSON storage, vector search, streams, pub/sub

### **Backend Container**

- **Port**: 3001
- **Image**: Custom Node.js/TypeScript
- **Purpose**: API server with Socket.IO
- **Features**: Game logic, AI integration, WebSocket handling
- **Health Check**: `http://localhost:3001/api/health`

### **Frontend Container**

- **Port**: 5173
- **Image**: nginx serving React app
- **Purpose**: Web interface
- **Features**: UI, WebSocket client, session management
- **Proxy**: Routes `/api/*` to backend, `/socket.io/*` to backend

### **Network Flow**

```flow
Browser → Frontend (5173) → Backend (3001) → Redis (6379)
```

## Docker Deployment

### 🐳 **OS-Agnostic Multi-Platform Docker Setup**

The application uses a **truly OS-agnostic multi-container Docker setup** that automatically adapts to any platform (macOS, Linux, Windows) without manual configuration.

#### **🏗️ Architecture Overview**

```mermaid
graph TD
    subgraph "Docker Containers"
        A[Frontend Container<br/>nginx + React<br/>Port 5173] --> B[Backend Container<br/>Node.js + TypeScript<br/>Port 3001]
        B --> C[Redis Container<br/>JSON + Search<br/>Port 6379]
    end
    
    subgraph "Platform Support"
        D[macOS ARM64] --> A
        E[macOS AMD64] --> A
        F[Linux AMD64] --> A
        G[Linux ARM64] --> A
        H[Windows AMD64] --> A
    end
```

#### **🔧 Container Details**

##### **Frontend Container (nginx-based):**

- **Multi-stage build**: Builds React app with Node.js, serves with nginx
- **OS-agnostic**: Automatically uses host platform architecture
- **Port 5173**: Serves the React application
- **API Proxy**: Routes `/api/*` requests to backend
- **WebSocket Proxy**: Routes `/socket.io/*` to backend
- **SPA Support**: Handles client-side routing

##### **Backend Container (Node.js):**

- **Port 3001**: Express server with Socket.IO
- **TypeScript**: Compiled at build time; runs `node dist/src/server.js` as the non-root `node` user
- **Node**: Image based on `node:22.23.1-slim`
- **Health checks**: Built-in monitoring and status endpoints
- **Redis integration**: Session and state management
- **Rate limiting**: IPv6-compatible rate limiting

##### **Redis Container:**

- **Port 6379**: Redis 8 with the JSON and Search modules
- **Session storage**: Game state and player data
- **Event streaming**: Real-time updates via Redis Streams
- **Lore system**: Semantic search with embeddings

### 🚀 **Multi-Platform Deployment Options**

#### **Option 1: Development (Single Platform)**

```bash
# Automatically uses host platform
docker-compose up --build

# Run in background
docker-compose up -d --build

# Stop services
docker-compose down
```

#### **Option 2: Production (Multi-Platform)**

```bash
# Build for all platforms using Docker Bake
docker buildx bake all

# Build specific services for all platforms
docker buildx bake backend-all
docker buildx bake frontend-all

# Build for specific platforms
docker buildx build --platform linux/amd64,linux/arm64 ./backend
```

#### **Option 3: Manual Platform-Specific Builds**

```bash
# Backend for specific platform
docker buildx build --platform linux/amd64 -t ai-dungeon-backend ./backend

# Frontend for specific platform
docker buildx build --platform linux/arm64 -t ai-dungeon-frontend ./frontend
```

### 📋 **Docker Configuration Files**

#### **docker-compose.yml (Development)**

- **Automatic platform detection**: No fixed platform specifications
- **Service orchestration**: Redis, Backend, Frontend
- **Volume management**: Persistent Redis data
- **Health checks**: Only the backend image's own `HEALTHCHECK`; this file defines none

#### **docker-compose.prod.yml (Production)**

- **Production optimizations**: Health checks, restart policies
- **Only nginx is the public entry point (port 5173)**: it proxies `/api` and `/socket.io` to the backend; the backend and Redis ports are not published
- **Settings**: `cp backend/.env.production.example backend/.env.production`, then set `OPENAI_API_KEY` (and optionally `ADMIN_TOKEN`). `backend/.env.production` is gitignored so the real key is never committed
- **Deploy**: `docker compose -f docker-compose.prod.yml up -d --build` or `scripts/deploy.sh`. The script checks the OpenAI key with a free call, builds before it replaces the running containers (a failed build leaves the old deployment up), and fails if lore wasn't seeded
- **Service dependencies**: Proper startup order

#### **docker-bake.hcl (Multi-Platform)**

- **Docker Bake configuration**: Advanced build management
- **Platform targets**: linux/amd64, linux/arm64
- **Local build**: `docker buildx bake` builds both images (`realtime-ai-dungeon-master-backend:latest` and `realtime-ai-dungeon-master-frontend:latest`; set the `TAG` variable to change the tag)
- **Multi-platform**: `docker buildx bake all`
- **Build optimization**: Parallel builds, caching
- **Production ready**: Optimized for deployment

### 🔧 **Dockerfile Details**

#### **Backend Dockerfile:**

```dockerfile
# OS-agnostic base image
FROM node:22.23.1-slim AS base

# Multi-stage build for optimization
FROM base AS build
# Install dependencies and compile TypeScript

FROM base AS runner
# Production image, runs as the non-root `node` user
CMD ["node", "dist/src/server.js"]
```

#### **Frontend Dockerfile:**

```dockerfile
# Build stage
FROM node:22.23.1-slim AS builder
# Build React application

# Production stage
FROM nginx:alpine AS production
# Serve with nginx + API proxying
```

### 🌐 **Platform Support Matrix**

| Platform | Architecture          | Support  | Performance |
| -------- | --------------------- | -------- | ----------- |
| macOS    | ARM64 (Apple Silicon) | ✅ Native | ⭐⭐⭐⭐⭐       |
| macOS    | AMD64 (Intel)         | ✅ Native | ⭐⭐⭐⭐⭐       |
| Linux    | AMD64                 | ✅ Native | ⭐⭐⭐⭐⭐       |
| Linux    | ARM64                 | ✅ Native | ⭐⭐⭐⭐⭐       |
| Windows  | AMD64 (WSL2)          | ✅ Native | ⭐⭐⭐⭐        |
| Windows  | AMD64 (Native)        | ✅ Native | ⭐⭐⭐⭐        |

### 🎯 **Key Benefits**

#### **Automatic Platform Detection**

- **No manual configuration**: Works on any system out of the box
- **Native performance**: Uses host architecture for optimal speed
- **Future-proof**: Automatically supports new architectures

#### **Multi-Platform Deployment**

- **Single command**: `docker buildx bake all` builds for all platforms
- **Registry ready**: Push to Docker Hub for cross-platform distribution
- **CI/CD friendly**: Integrates with GitHub Actions, GitLab CI, etc.

#### **Development Experience**

- **Fast builds**: Local development uses host platform
- **Hot reloading**: `npm run dev` (tsx / Vite) outside Docker
- **Easy debugging**: Direct access to container logs

### 🔍 **Troubleshooting Docker Issues**

#### **Platform-Specific Issues**

```bash
# Check Docker platform support
docker buildx ls

# Create multi-platform builder
docker buildx create --name multiplatform --use

# Inspect image platforms
docker buildx imagetools inspect your-image:tag
```

#### **Build Issues**

```bash
# Clean Docker cache
docker system prune -a

# Rebuild without cache
docker-compose build --no-cache

# Check build logs
docker-compose logs --tail=100
```

#### **Runtime Issues**

```bash
# Check container health
docker-compose ps

# View container logs
docker-compose logs -f backend

# Access container shell
docker-compose exec backend sh
```

## API Endpoints

### REST API Endpoints

Error bodies have the form `{ "success": false, "message": "..." }`, usually with a `timestamp`; rate-limit responses add `retryAfter`. Malformed JSON bodies return `400`, and bodies over 100 KB return `413`.

#### **Game Session Management**

##### `POST /api/game`

Creates a new game session. No request body.

**Response (`201`):**

```json
{
  "success": true,
  "sessionId": "abc123def4",
  "ownerToken": "<secret>",
  "message": "Game session created successfully"
}
```

- `sessionId`: 10-character nanoid (letters, digits, `-` and `_`)
- `ownerToken`: secret. The creating browser keeps it and sends it to delete the session.
- Limited to 5 creations per 5 minutes per IP.

---

##### `GET /api/sessions`

Lists the 50 most recently active sessions, sorted by `lastActivity` (newest first).

```json
{
  "success": true,
  "sessions": [
    {
      "sessionId": "abc123def4",
      "playerCount": 2,
      "createdAt": 1703123456789,
      "lastActivity": 1703123456789
    }
  ]
}
```

---

##### `GET /api/sessions/:sessionId`

Returns one session, or `404` if it does not exist.

```json
{
  "success": true,
  "session": {
    "sessionId": "abc123def4",
    "playerCount": 2,
    "createdAt": 1703123456789,
    "lastActivity": 1703123456789,
    "status": "active"
  }
}
```

Player lists and game state are not returned here; they arrive over the socket (`game:joined`, `game:update`).

---

##### `DELETE /api/sessions/:sessionId`

Deletes a session. Requires the `X-Owner-Token` header with the token returned by `POST /api/game`.

- `200` - deleted. Players still in the session receive `game:session_deleted`.
- `403` - token missing or wrong
- `404` - session does not exist

---

#### **Lore**

##### `GET /api/lore[?type=character|location|item|world_rule|quest]`

Returns `{ "success": true, "lore": [...] }` (embeddings are not included).

##### `POST /api/lore`

Body: `{ "type", "title", "content", "tags"? }`. Requires `Authorization: Bearer <ADMIN_TOKEN>`.

- `201` `{ "success": true, "id": "..." }`
- `400` - `type` (max 40 characters), `title` (max 200) or `content` (max 4000) missing or not a string, or `tags` not a list of at most 20 short strings
- `403` - `ADMIN_TOKEN` is not set on the server (endpoint disabled) or the token is wrong

---

#### **Health Check**

##### `GET /api/health`

```json
{
  "status": "healthy",
  "redis": "connected",
  "redisSubscriber": "connected",
  "timestamp": "2024-01-15T10:30:45.123Z",
  "uptime": 3600.5,
  "environment": "production",
  "version": "1.0.0"
}
```

Returns `503` with `status: "unhealthy"` if Redis does not answer a `PING` within 2 seconds or the subscriber connection is down.

---

#### **REST Rate Limits (per client IP)**

- 100 requests per 15 minutes overall (`429` when exceeded)
- Lore endpoints: 20 per 10 minutes
- Session creation: 5 per 5 minutes

---

### WebSocket Events

The application uses Socket.IO for real-time communication. All events are prefixed with `game:`. No acknowledgement callbacks are used.

#### **Client to Server Events**

##### `game:join`

```json
{ "sessionId": "abc123def4", "playerKey": "<secret random key>" }
```

- `playerKey` is optional. The browser generates it, keeps it in `localStorage`, and the server derives a stable public `playerId` from it (SHA-256, first 16 hex characters). A player therefore keeps their id and character across refreshes and reconnects. Without a key, or with one that isn't 16–100 characters, the socket id is used.
- The server replies with `game:joined` (below), or `game:error`:
  - `{ "message": "Session ID is required" }`
  - `{ "message": "Session not found or inactive", "code": "SESSION_NOT_FOUND" }`
  - `{ "message": "This session is full (max 50 players)", "code": "SESSION_FULL" }` - a session holds at most 50 players at once; someone already in it (for example in another tab) always gets in
  - `RATE_LIMITED` - more than 60 joins per minute per IP

---

##### `game:command`

```json
{ "command": "explore the cave entrance" }
```

- `command` is a string, 1-500 characters after trimming. The socket must have joined a session.
- No direct reply; the result arrives through `game:update`.
- Errors arrive as `game:error` with these messages or codes:
  - "Not joined to any session", "Command cannot be empty", "Command is too long (max 500 characters)"
  - `SESSION_NOT_FOUND` - the session was deleted or expired
  - `RATE_LIMITED` - more than 20 game commands per minute per IP (shared by all of a client's sockets)
  - `DM_BUSY` - only one AI call runs per session at a time; the UI disables input for everyone while the DM answers

---

#### **Server to Client Events**

##### `game:joined`

```json
{
  "sessionId": "abc123def4",
  "playerId": "a1b2c3d4e5f60718",
  "history": [
    { "playerId": "a1b2c3d4e5f60718", "action": "command", "text": "look around", "timestamp": 1703123456789 },
    { "playerId": "DM", "action": "narrative", "text": "You stand in a dim tavern...", "timestamp": 1703123457789 }
  ],
  "characters": {
    "a1b2c3d4e5f60718": { "location": "The Rusty Anchor Tavern", "hp": 100, "inventory": [] }
  },
  "timestamp": 1703123456789
}
```

- `history`: the last 50 entries. DM replies use `playerId: "DM"`; `action` is `"command"` or `"narrative"`.
- `characters`: location, HP and inventory per player id, for the players currently in the session (players who left keep theirs for when they return).

##### `game:update`

Sent twice per turn. First, everyone sees who acted:

```json
{ "type": "command", "playerId": "a1b2c3d4e5f60718", "command": "explore the cave entrance", "timestamp": 1703123456789 }
```

Then the DM's answer:

```json
{
  "type": "narrative",
  "narrative": "As you explore the cave entrance...",
  "playerId": "a1b2c3d4e5f60718",
  "command": "explore the cave entrance",
  "characters": { "a1b2c3d4e5f60718": { "location": "Cave Entrance", "hp": 95, "inventory": ["torch"] } },
  "timestamp": 1703123458789
}
```

`error: true` is added to a narrative event when the AI failed and the text is a fallback.

##### `game:player_joined` / `game:player_left`

`{ "playerId", "sessionId", "timestamp" }`

##### `game:session_deleted`

`{ "sessionId", "timestamp" }` - the owner deleted the session.

##### `game:error`

`{ "message", "code"?, "timestamp" }`. Codes are listed under `game:join` and `game:command` above: `SESSION_NOT_FOUND`, `SESSION_FULL`, `RATE_LIMITED`, `DM_BUSY`.

---

### Error Handling

- `400` - bad request (for example malformed JSON, missing lore fields)
- `403` - missing or wrong owner or admin token
- `404` - session not found
- `413` - request body over 100 KB
- `429` - REST rate limit exceeded
- `500` - internal server error
- `503` - health check failure

If the AI fails, players receive a single fallback narrative flagged with `error: true`.

---

### Authentication & Security

- Session delete is owner-only (`X-Owner-Token`); lore editing is admin-only (`ADMIN_TOKEN`, disabled when unset).
- Per-IP limits: REST (see above), 5 session creations per 5 minutes, 60 joins and 20 game commands per minute, and at most 20 concurrent sockets per IP.
- Player text reaches the AI as quoted, single-line data, with the DM's rules in a separate system message.
- JSON request bodies are capped at 100 KB.
- CORS: `FRONTEND_URL` can add an extra allowed origin.
- React escapes all rendered text, and no HTML is rendered from user or model input.
- No secrets are baked into the Docker images (`.dockerignore` excludes `.env*`; compose passes them at runtime).
- Behind the nginx container set `TRUST_PROXY=1` so rate limits see the real client IP. Leave it unset if clients can reach the backend directly, otherwise they could forge `X-Forwarded-For`.

---

### WebSocket Connection Details

The frontend calls the API on its own origin; the Vite dev server (and nginx in Docker) proxies `/api` and `/socket.io` to the backend, so the socket connects to the page's origin.

**Reconnection Behavior:**

- The client reconnects indefinitely (backoff 1s up to 5s) and rejoins the same session.
- The URL `?session=` is the source of truth, so a refresh or a shared link rejoins the session. `localStorage` holds only the player key, owner tokens, the last session id and the theme.
- The backend recovers from Redis outages on its own: it reconnects forever, and a watchdog `PING`s both Redis connections and forces a fresh connection if one hangs. Pub/sub subscriptions come back on every reconnect (node-redis re-sends them and keeps retrying until Redis accepts them).

## Development

### Backend Development

```bash
cd backend
npm run dev            # Start development server (tsx)
npm run build          # Compile TypeScript to dist/
npm start              # Run the compiled server
npm test               # 11 end-to-end tests (real backend, Redis with JSON + Search on port 6380, fake OpenAI)
npm run test:phase1    # Redis smoke test
npm run test:complete  # Opt-in live OpenAI check
```

### Frontend Development

```bash
cd frontend
npm run dev          # Start development server
npm run build        # Build for production
npm run preview      # Preview production build
```

## Project Structure

```tree
realtime_ai_dungeon_master/
├── backend/
│   ├── src/
│   │   ├── server.ts              # Express server with Socket.IO
│   │   ├── gameService.ts         # Game logic and AI integration
│   │   ├── loreService.ts         # Lore system with semantic search
│   │   ├── redisClient.ts         # Redis connection management
│   │   └── utils/
│   │       ├── envValidation.ts   # Environment validation utilities
│   │       ├── errorHandler.ts    # Error handling and logging
│   │       └── rateLimiter.ts    # Rate limiting with IPv6 support
│   ├── scripts/
│   │   ├── test_phase1.ts         # Phase 1 verification tests
│   │   └── test_complete.ts       # Complete implementation tests
│   ├── tests/
│   │   └── game.test.mjs          # End-to-end tests
│   ├── Dockerfile                 # Backend container configuration
│   ├── tsconfig.json              # TypeScript configuration
│   ├── .env.example               # Environment variables template (development)
│   ├── .env.production.example    # Template for docker-compose.prod.yml
│   ├── .dockerignore              # Keeps .env files out of the image
│   └── package.json
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   │   ├── GameView.tsx       # Main game interface
│   │   │   ├── CommandInput.tsx   # Command input component
│   │   │   ├── StoryLog.tsx       # Story display component
│   │   │   ├── LandingPage.tsx    # Session management UI
│   │   │   ├── ErrorBoundary.tsx  # Error handling component
│   │   │   ├── AnimatedCard.tsx   # Animated card wrapper
│   │   │   ├── LoadingSpinner.tsx # Loading indicator
│   │   │   ├── Toast.tsx          # Toast component
│   │   │   ├── ToastProvider.tsx  # Toast notifications
│   │   │   ├── useToast.ts        # Toast hook
│   │   │   ├── theme-provider.tsx # Theme management
│   │   │   └── theme-toggle.tsx   # Theme toggle component
│   │   ├── lib/
│   │   │   └── utils.ts           # Class names, owner tokens and last session in localStorage
│   │   ├── types/
│   │   │   └── toast.ts           # Toast type definitions
│   │   ├── App.tsx                # Main application component
│   │   ├── main.tsx               # Application entry point
│   │   ├── index.css              # Global styles
│   │   └── App.css                # App-specific styles
│   ├── @/components/ui/           # shadcn UI components (Vite aliases `@` to this folder)
│   ├── public/                    # Static assets
│   ├── index.html                 # Vite entry page
│   ├── components.json            # shadcn configuration
│   ├── .dockerignore              # Keeps node_modules and dist out of the build context
│   ├── Dockerfile                 # Frontend container configuration
│   ├── nginx.conf                 # Nginx configuration for production
│   ├── tsconfig*.json             # TypeScript configuration (app and node)
│   ├── vite.config.ts             # Vite configuration
│   ├── tailwind.config.js         # Tailwind CSS configuration
│   ├── postcss.config.js          # PostCSS configuration
│   ├── eslint.config.js           # ESLint configuration
│   └── package.json
├── docker-compose.yml             # Full stack (development)
├── docker-compose.prod.yml        # Production stack (nginx is the only public entry)
├── docker-bake.hcl                # Docker Bake (local and multi-platform builds)
├── scripts/
│   └── deploy.sh                  # Production deploy helper
├── .gitignore                     # Root gitignore
├── README.md                      # Main project documentation
```

## Redis Data Structures

### Game State (Hashes)

- `game:{sessionId}:state` - Current game state and metadata
  - `status`: Session status (active, ended)
  - `created_at`: Timestamp when session was created
  - `last_activity`: Timestamp of last activity
  - `owner_token`: Secret token required to delete the session

### Event Stream (Streams)

- `game:{sessionId}:events` - Immutable log of all game events
  - `playerId`: ID of the player who performed the action
  - `event`: JSON `{action, target}` (`action` is `command`, or `narrative` for DM replies)
  - `timestamp`: When the event occurred
  - DM replies are logged with `playerId` `DM`

### Player Tracking (Sets)

- `game:{sessionId}:players` - Player ids currently in the session
  - Uses `SADD` to add players
  - Uses `SREM` to remove players
  - Uses `SCARD` to count active players

### Characters (Hashes)

- `game:{sessionId}:characters` - `playerId` to JSON `{location, hp, inventory}`

### Pub/Sub Channels

- `game:{sessionId}:updates` - Real-time narrative broadcasts
  - JSON messages with narrative content
  - Broadcast to all players in the session

### Session Discovery (Sorted Set)

- `games:active` - session ids scored by last activity
  - The session browser reads it newest first (`ZRANGE ... REV`)
  - Entries idle past the 24-hour TTL are removed (`ZREMRANGEBYSCORE`)
  - Rebuilt once at startup from `KEYS game:*:state`

### Data Management

- Uses `DEL` for session cleanup
- Removes all session data when deleting
- All session keys expire 24 hours after the last activity
- `ratelimit:commands:{ip}` - counter with a 60-second window (game command limit)

### Lore System (JSON)

- `lore:{id}` - Lore entries with embeddings
  - `id`: Unique lore identifier
  - `type`: Lore type (character, location, item, world_rule, quest)
  - `title`: Lore title
  - `content`: Detailed lore content
  - `embedding`: 1536-float embedding vector, searched through the `idx:lore` vector index
  - `tags`: Array of tags for categorization
  - `created_at`: Timestamp when lore was created
  - `updated_at`: Timestamp when lore was last updated

### Lore Indexing (Sets and a vector index)

- `idx:lore` - RediSearch index on `lore:*` JSON documents: `$.embedding` as a FLAT FLOAT32 1536-dimension cosine VECTOR, `$.type` as a TAG
- `lore:type:{type}` - Index of lore entries by type
  - Uses `SADD` to add lore IDs to type index
  - Uses `SMEMBERS` to get all lore of a specific type
- `lore:tag:{tag}` - Index of lore entries by tag
  - Uses `SADD` to add lore IDs to tag index
  - Uses `SMEMBERS` to get all lore with a specific tag

## 🔧 Redis CLI Commands & Data Access

### Connect to Redis

```bash
# Connect to Docker Redis (if using docker-compose)
docker compose exec redis redis-cli

# Connect to local Redis
redis-cli

# Connect to Redis with password
redis-cli -a your_password

# Connect to remote Redis
redis-cli -h your_redis_host -p 6379
```

### Lore System Commands

```bash
# List all lore entries
KEYS lore:*

# Get lore by type
KEYS lore:world_rule_*

# View lore content
JSON.GET lore:world_rule_1703123456789_abc123

# Search lore by tag
KEYS lore:tag:magic

# Get all lore of a specific type
SMEMBERS lore:type:character

# Get all lore with a specific tag
SMEMBERS lore:tag:magic

# Test RedisJSON module
JSON.SET test $ '{"hello": "world"}'
JSON.GET test
```

### Game Session Commands

```bash
# List active sessions, newest first (what the session browser reads)
ZRANGE games:active 0 -1 REV WITHSCORES

# Get session details
HGETALL game:abc123def4:state

# Get characters
HGETALL game:abc123def4:characters

# View session events
XRANGE game:abc123def4:events - + COUNT 20

# Check player count
SCARD game:abc123def4:players

# List all players in session
SMEMBERS game:abc123def4:players
```

### Data Cleanup Commands

```bash
# Delete specific session
DEL game:abc123def4:state game:abc123def4:events game:abc123def4:players game:abc123def4:characters

# Delete all sessions
DEL $(redis-cli KEYS "game:*")

# Clear all data (DANGER!)
FLUSHALL

# Check memory usage
INFO memory
```

### Monitoring & Debugging Commands

```bash
# Monitor all Redis commands in real-time
MONITOR

# Watch specific patterns
PSUBSCRIBE game:*:updates

# See database statistics
INFO keyspace

# Count all keys
DBSIZE

# See all Redis info
INFO

# Pretty print JSON (if you have jq installed)
redis-cli --raw JSON.GET lore:world_rule_1703123456789_abc123 | jq .

# Get specific session info
HGET game:97oZyf91Wr:state status

# Get session creation time
HGET game:97oZyf91Wr:state created_at

# Get last activity time
HGET game:97oZyf91Wr:state last_activity

# Count events in a session
XLEN game:97oZyf91Wr:events

# Get latest event only
XREVRANGE game:97oZyf91Wr:events + - COUNT 1
```

### Quick Reference Commands

```bash
# 1. Connect to Redis
docker compose exec redis redis-cli

# 2. See active sessions
ZRANGE games:active 0 -1 REV WITHSCORES

# 3. Get session details
HGETALL game:abc123def4:state

# 4. See recent events
XRANGE game:abc123def4:events - + COUNT 5

# 5. Check players
SMEMBERS game:abc123def4:players

# 6. See lore entries
FT.SEARCH idx:lore * RETURN 2 $.title $.type

# 7. View specific lore
JSON.GET lore:world_rule_1703123456789_abc123
```

## 📊 Real Redis Data Examples

Illustrative values; ids and timestamps will differ.

```bash
redis-cli HGETALL "game:abc123def4:state"
# status, active, created_at, 1754535502551, last_activity, 1754542615439, owner_token, <secret>

redis-cli XRANGE "game:abc123def4:events" - + COUNT 2
# playerId a1b2c3d4e5f60718, event {"action":"command","target":"look around"}, timestamp ...
# playerId DM,               event {"action":"narrative","target":"You stand in a dim tavern..."}, timestamp ...

redis-cli SMEMBERS "game:abc123def4:players"
# 1) "a1b2c3d4e5f60718"

redis-cli HGET "game:abc123def4:characters" a1b2c3d4e5f60718
# {"location":"The Rusty Anchor Tavern","hp":100,"inventory":[]}

redis-cli TTL "game:abc123def4:state"
# (integer) 86398   -- session keys expire 24 hours after the last activity

redis-cli KEYS "lore:*"
# the 9 default lore entries plus the lore:type:* and lore:tag:* index sets
```

## 🔍 Understanding Redis Data Structure

### **Key Patterns**

- **Session Keys**: `game:{sessionId}:{type}`
  - `game:97oZyf91Wr:state` - Session metadata
  - `game:97oZyf91Wr:events` - Event stream
  - `game:97oZyf91Wr:players` - Player set
  - `game:97oZyf91Wr:characters` - Per-player location, HP and inventory

### **Session State Fields**

- `status`: "active" | "ended" - Session status
- `owner_token`: Secret used to authorise deletion (never returned by the API)
- `created_at`: Unix timestamp - When session was created
- `last_activity`: Unix timestamp - Last player activity

### **Event Stream Structure**

- **Event ID**: `{timestamp}-{sequence}` (e.g., "1754535510729-0")
- **Player ID**: Stable public player id (`"DM"` for narrator replies)
- **Event Data**: JSON string with action and target
- **Timestamp**: Unix timestamp of event

### **Player Tracking**

- **Player IDs**: 16-hex-character ids derived from the browser's player key (the socket id if no key is sent)
- **Dynamic Membership**: Players can join/leave anytime
- **Real-time Count**: Use SCARD for current player count

### **Memory Efficiency**

- **Expiry**: All session keys expire 24 hours after the last activity
- **Efficient Storage**: Redis streams for events, sets for players, a hash for characters

## 📋 Redis Command Summary

### **Session Management**

| Command                       | Purpose             | Example                 |
| ----------------------------- | ------------------- | ----------------------- |
| `ZRANGE games:active 0 -1 REV` | List active sessions | Newest first           |
| `HGETALL game:{id}:state`     | Get session details | Status, timestamps      |
| `HGET game:{id}:state status` | Get session status  | "active" or "ended"     |

### **Event Tracking**

| Command                                  | Purpose         | Example             |
| ---------------------------------------- | --------------- | ------------------- |
| `XRANGE game:{id}:events - +`            | View all events | Player commands     |
| `XLEN game:{id}:events`                  | Count events    | `(integer) 4`       |
| `XREVRANGE game:{id}:events + - COUNT 1` | Latest event    | Most recent command |

### **Player Management**

| Command                             | Purpose       | Example       |
| ----------------------------------- | ------------- | ------------- |
| `SMEMBERS game:{id}:players`        | List players  | Player IDs    |
| `SCARD game:{id}:players`           | Count players | `(integer) 3` |
| `SADD game:{id}:players {playerId}` | Add player    | Join session  |
| `SREM game:{id}:players {playerId}` | Remove player | Leave session |

### **System Monitoring**

| Command         | Purpose            | Example            |
| --------------- | ------------------ | ------------------ |
| `DBSIZE`        | Total keys         | `(integer) 5`      |
| `INFO memory`   | Memory usage       | `964.05K`          |
| `INFO keyspace` | Database stats     | `keys=5,expires=0` |
| `MONITOR`       | Real-time activity | Watch commands     |

### **Data Management**

| Command           | Purpose        | Example                         |
| ----------------- | -------------- | ------------------------------- |
| `DEL game:{id}:state game:{id}:events game:{id}:players game:{id}:characters` | Delete session | `DEL` doesn't expand `*`; also `ZREM games:active {id}` |
| `FLUSHALL`        | Clear all data | **DANGER** - removes everything |
| `KEYS "*"`        | List all keys  | See entire database             |

## Environment Variables

### Backend (.env)

Only these variables are read. `REDIS_URL` (must start with `redis://` or `rediss://`), `OPENAI_API_KEY` and `PORT` are required:

```env
REDIS_URL=redis://localhost:6379
PORT=3001
NODE_ENV=development
OPENAI_API_KEY=your_openai_api_key_here
# Optional
FRONTEND_URL=            # extra allowed CORS origin
ADMIN_TOKEN=             # enables POST /api/lore (disabled when unset)
TRUST_PROXY=             # hop count; set 1 behind the nginx container
```

Leave `TRUST_PROXY` unset if clients can reach the backend directly, or they could forge `X-Forwarded-For`.

### Frontend (.env)

Optional. The frontend uses its own origin by default (proxied to the backend). Set this only to point at a different API origin:

```env
VITE_API_URL=http://localhost:3001
```

## 🔍 Troubleshooting

### Startup Issues

#### **Docker Compose Fails to Start**

```bash
# Check if ports are available
lsof -ti:3001,5173,6379

# Clean up and restart
docker-compose down
docker system prune -f
docker-compose up --build

# Check Docker logs
docker-compose logs
```

#### **Redis Connection Issues**

```bash
# Check if Redis is running
redis-cli PING

# Check Redis logs
docker compose logs redis

# Check the JSON and Search modules are loaded
redis-cli JSON.SET test $ '{"hello": "world"}'
redis-cli FT._LIST    # should list idx:lore once the backend has started
```

#### **Backend Won't Start**

```bash
# Check if port 3001 is in use
lsof -ti:3001

# Kill process using port 3001
sudo lsof -ti:3001 | xargs kill -9

# Check backend logs
docker-compose logs backend
```

#### **Frontend Won't Load**

```bash
# Check if port 5173 is in use
lsof -ti:5173

# Check frontend logs
docker-compose logs frontend

# Test nginx configuration
docker compose exec frontend nginx -t
```

### Lore System Issues

```bash
# Test RedisJSON (not under lore:, or the index would list it as lore)
redis-cli JSON.SET test:json $ '{"title": "Test"}'
redis-cli JSON.GET test:json

# Check the vector index exists and how many entries it holds
redis-cli FT.INFO idx:lore | grep -A1 num_docs

# Verify lore type indexing
SMEMBERS lore:type:world_rule
```

### Port Already in Use

```bash
# Find processes using port 3001
lsof -ti:3001

# Kill any process using port 3001
sudo lsof -ti:3001 | xargs kill -9

# Or kill Node.js processes
pkill -f "tsx src/server.ts"
```

## Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Add tests if applicable
5. Submit a pull request

## Support

For issues and questions, please open an issue on GitHub.


