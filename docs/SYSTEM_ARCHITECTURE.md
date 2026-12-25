# System Architecture

High-level architecture diagrams and component descriptions for the Loreum platform.

---

## 1. System Context Diagram

External actors and how they interact with Loreum as a whole.

```mermaid
C4Context
    title System Context — Loreum

    Person(author, "Author", "Worldbuilder, writer, game designer")
    Person(reader, "Public Reader", "Views published world wikis")
    Person(ai, "AI Assistant", "Claude, ChatGPT, etc. via MCP")

    System(loreum, "Loreum", "Worldbuilding & story planning platform")

    System_Ext(google, "Google OAuth", "Authentication provider")
    System_Ext(cloudflare, "Cloudflare", "CDN, DNS, tunnel, R2 storage")
    System_Ext(email, "Cloudflare Email Service", "Operator alert email")
    System_Ext(stripe, "Stripe", "Subscription billing")

    Rel(author, loreum, "Creates worlds, entities, stories", "HTTPS")
    Rel(reader, loreum, "Reads public wikis", "HTTPS")
    Rel(ai, loreum, "Queries/mutates world data", "MCP over Streamable HTTP")
    Rel(loreum, google, "OAuth2 login", "HTTPS")
    Rel(loreum, cloudflare, "CDN, file storage, DNS", "HTTPS")
    Rel(loreum, email, "Sends email", "SMTP over TLS")
    Rel(loreum, stripe, "Manages subscriptions", "HTTPS")
```

---

## 2. Component Diagram

Internal services and how they communicate.

```mermaid
graph TB
    subgraph Client
        WEB["Next.js Frontend<br/>(port 3020)"]
    end

    subgraph Application
        API["NestJS API<br/>(port 3021)"]
        SSE["SSE stream (planned)<br/>one-way notifications"]
        WS["WebSocket Gateway (planned)<br/>bidirectional collab"]
        WORKERS["BullMQ Workers<br/>(same process)"]
        MCP["MCP Endpoint + OAuth AS<br/>(/v1/mcp/:project, same process)"]
    end

    subgraph Data
        PG[(PostgreSQL 18)]
        REDIS[(Redis 7)]
        OS[(OpenSearch 2.14)]
    end

    subgraph External
        R2["Cloudflare R2"]
        CF["Cloudflare CDN/Tunnel"]
        EMAIL["Cloudflare Email<br/>(SMTP)"]
        STRIPE["Stripe"]
        GOOGLE["Google OAuth"]
    end

    WEB -- "REST API" --> API
    WEB -. "Notifications (planned, SSE)" .-> SSE
    WEB -. "Yjs CRDT sync (planned, WebSocket)" .-> WS
    MCP -- "Domain services (in-process)" --> API

    API --> PG
    API --> REDIS
    API --> OS
    API -- "Enqueue jobs" --> REDIS
    WORKERS -- "Process jobs" --> REDIS
    WORKERS -- "Call domain services" --> PG

    API --> R2
    API --> EMAIL
    API --> STRIPE
    API --> GOOGLE

    CF --> WEB
    CF --> API
```

### Component Responsibilities

| Component             | Role                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Next.js Frontend**  | SSR/CSR web app. Auth UI, project workspace, entity editor, relationship galaxy, timeline, storyboard.                                                                                                                                                                                                                                                                                                   |
| **NestJS API**        | REST API. Auth (Google OAuth + JWT), CRUD for all domain models, Swagger docs at `/docs`.                                                                                                                                                                                                                                                                                                                |
| **SSE stream**        | **Planned.** One-way server-to-client events (entity/storyboard update notifications) over Server-Sent Events, served by the NestJS process. Chosen for one-directional push: cookie auth works with `EventSource`, reconnection is built in, and it is plain HTTP through Cloudflare. Not yet implemented.                                                                                              |
| **WebSocket Gateway** | **Planned.** Reserved for genuinely bidirectional traffic: collaborative editing via the Yjs CRDT provider and presence. Runs inside the NestJS process. Not yet implemented.                                                                                                                                                                                                                            |
| **BullMQ Workers**    | Async job processing — search indexing, email dispatch, imports. Reading an uploaded file and planning its import run in threads of their own with limits on memory and time (`imports/read-files.ts`, `imports/import-planner.ts`), so a hostile file can't hold up the API. Saves have a queue apart from reads. Centralized QueueModule; domain modules emit events, processors call domain services. |
| **MCP Endpoint**      | Model Context Protocol server for AI assistants. Stateless Streamable HTTP endpoint at `/v1/mcp/:projectSlug` inside the NestJS process (SDK v2). Tools call domain services directly with the project pinned by the credential. Authenticated by OAuth 2.1 access tokens (Loreum is its own authorization server: `/.well-known/oauth-authorization-server`, `/v1/oauth/*`) or project API keys.        |
| **PostgreSQL**        | Primary data store. Prisma ORM with migrations.                                                                                                                                                                                                                                                                                                                                                          |
| **Redis**             | BullMQ job queue, session cache, rate limiting.                                                                                                                                                                                                                                                                                                                                                          |
| **OpenSearch**        | Full-text search across entities, lore articles, timeline events.                                                                                                                                                                                                                                                                                                                                        |

### Frontend dependencies

- `three`, `@react-three/fiber`, and `@react-three/drei` render the relationship galaxy. Drei supplies the orbit controls, fat lines, and performance monitor.
- `d3-force-3d` computes the galaxy's 3D force layout with a Barnes-Hut octree. An O(n²) layout cannot handle worlds at the large-world threshold.
- All of these packages are pinned to exact versions because the scene code depends on Three.js internals that change between minor versions.
- The relationships pages load the map's interface (`components/galaxy/galaxy-stage.tsx`) as a dynamic chunk after hydration, and only in map view on a device with WebGL. The stage loads the scene, and with it Three.js, through a second dynamic import. `d3-force-3d` runs in the layout Web Worker (`lib/galaxy/layout.worker.ts`), and the page imports `lib/galaxy/force-layout.ts` on demand only when no worker can run. The list view and the no-WebGL fallback download none of these.
- `apps/web/lib/galaxy/import-boundary.test.ts` follows static imports from file to file and fails when any file outside `components/galaxy/scene` reaches Three.js, any file other than the force layout and its worker reaches `d3-force-3d`, or any file reaches the stage without a dynamic import. An ESLint rule gives editor feedback on direct imports.

---

## 3. Data Flow Diagrams

### 3a. Entity Creation

```mermaid
sequenceDiagram
    actor Author
    participant Web as Next.js
    participant API as NestJS API
    participant DB as PostgreSQL
    participant Queue as Redis/BullMQ
    participant Worker as Worker
    participant OS as OpenSearch

    Author->>Web: Fill entity form, submit
    Web->>API: POST /v1/projects/:slug/entities
    API->>API: Validate JWT, check project ownership
    API->>DB: Insert entity + generate slug
    DB-->>API: Entity created
    API->>Queue: Enqueue search index job
    API-->>Web: 201 Created (entity JSON)
    Web-->>Author: Entity page rendered

    Queue-->>Worker: Pick up index job
    Worker->>OS: Index entity document
```

Once the SSE stream exists, the API will also emit `entity:updated` to subscribed clients after the insert.

### 3b. Real-Time Collaboration (Planned — Yjs)

Collaborative editing uses Yjs CRDTs over WebSocket, the one place a bidirectional connection is warranted. The Yjs document state lives in memory on the server while a session is active, and persists to PostgreSQL when the last client disconnects (or periodically). Notification events are a separate concern on a separate transport: they go one way, server to client, over the SSE stream.

```mermaid
sequenceDiagram
    actor Author1 as Author A
    actor Author2 as Author B
    participant Web1 as Browser A (Yjs)
    participant Web2 as Browser B (Yjs)
    participant WS as WebSocket Gateway<br/>(y-websocket provider)
    participant DB as PostgreSQL

    Note over Web1,DB: Session start — load document
    Web1->>WS: Connect to doc room
    WS->>DB: Load Yjs document state
    DB-->>WS: Stored CRDT snapshot
    WS-->>Web1: Sync initial state

    Web2->>WS: Connect to doc room
    WS-->>Web2: Sync initial state

    Note over Web1,Web2: Concurrent editing
    Author1->>Web1: Type in description field
    Web1->>WS: Yjs update (binary diff)
    WS-->>Web2: Broadcast update
    Web2-->>Author2: Field updates live

    Author2->>Web2: Edit a different field
    Web2->>WS: Yjs update (binary diff)
    WS-->>Web1: Broadcast update
    Web1-->>Author1: Field updates live

    Note over WS,DB: Periodic + on disconnect
    WS->>DB: Persist merged CRDT state
```

**Key design decisions:**

- **Yjs** handles conflict resolution — no OT server logic needed
- **y-websocket** provider on the NestJS gateway manages document rooms
- Each entity/lore article/scene is a separate Yjs document
- Rich text fields use Yjs bindings for the editor (TipTap + `y-prosemirror` or similar)
- Simple fields (name, tags) use `Y.Map` — last-write-wins is fine at field granularity
- Notification events (`entity:updated`, etc.) still fire over the SSE stream for clients not in the editing session (dashboards, entity lists)

### 3c. AI Query via MCP

```mermaid
sequenceDiagram
    actor User
    participant AI as AI Assistant
    participant API as NestJS API (/v1/mcp)
    participant DB as PostgreSQL

    User->>AI: "Tell me about the elven kingdoms"
    AI->>API: POST /v1/mcp (tools/call search_project, Bearer key)
    API->>API: Validate bearer (OAuth token or API key), check audience = project URL
    API->>DB: Query entities + lore
    DB-->>API: Matching entities + lore
    API-->>AI: Tool result (JSON-RPC)
    AI-->>User: Summarized answer with world context
```

### 3d. Subscription Checkout (Planned)

```mermaid
sequenceDiagram
    actor Author
    participant Web as Next.js
    participant API as NestJS API
    participant Stripe as Stripe
    participant DB as PostgreSQL

    Author->>Web: Click "Upgrade to Pro"
    Web->>API: POST /v1/billing/checkout
    API->>Stripe: Create Checkout Session
    Stripe-->>API: Session URL
    API-->>Web: Redirect URL
    Web-->>Author: Redirect to Stripe Checkout

    Stripe->>API: Webhook: checkout.session.completed
    API->>DB: Update user tier to Pro
    API-->>Author: Pro features unlocked
```

---

## 4. Deployment Diagram

```mermaid
graph TB
    subgraph Internet
        USER["Users / Browsers"]
        AI_CLIENT["AI Assistants"]
    end

    subgraph Cloudflare
        DNS["DNS<br/>loreum.app"]
        CDN["CDN / Tunnel"]
    end

    subgraph "Application Server"
        NEXT["Next.js<br/>SSR + Static"]
        NEST["NestJS API<br/>+ Workers<br/>+ MCP endpoint"]
    end

    subgraph "Managed Services"
        PG[(PostgreSQL 18<br/>+ Backups)]
        REDIS[(Redis 7)]
        OS[(OpenSearch 2.14)]
        R2["Cloudflare R2<br/>File Storage"]
        EMAIL_SVC["Cloudflare Email<br/>(SMTP)"]
        STRIPE_SVC["Stripe<br/>Billing"]
    end

    USER --> DNS --> CDN
    CDN --> NEXT
    CDN --> NEST
    AI_CLIENT -- "/v1/mcp" --> CDN

    NEST --> PG
    NEST --> REDIS
    NEST --> OS
    NEST --> R2
    NEST --> EMAIL_SVC
    NEST --> STRIPE_SVC
```

### Infrastructure Summary

| Layer           | Technology                                   | Notes                                                                        |
| --------------- | -------------------------------------------- | ---------------------------------------------------------------------------- |
| **DNS + CDN**   | Cloudflare                                   | Tunnel for origin protection, R2 for file uploads                            |
| **Frontend**    | Next.js 16                                   | Server-rendered, port 3020                                                   |
| **API**         | NestJS                                       | REST + BullMQ workers, port 3021; SSE and WebSocket planned                  |
| **MCP**         | @modelcontextprotocol/server + node (SDK v2) | Streamable HTTP endpoint at `/v1/mcp/:project`, OAuth 2.1 AS, in API process |
| **Database**    | PostgreSQL 18                                | Prisma ORM, single migration-managed schema                                  |
| **Cache/Queue** | Redis 7                                      | BullMQ jobs, session store, rate limiting                                    |
| **Search**      | OpenSearch 2.14                              | Full-text indexing of all content                                            |
| **Storage**     | Cloudflare R2                                | Entity images, file uploads                                                  |
| **Email**       | Cloudflare Email Service, over SMTP          | Operator alerts                                                              |
| **Billing**     | Stripe                                       | Checkout sessions, webhooks, subscription management                         |

### Local Development

```sh
# Start infrastructure
docker compose up -d

# Start all apps
pnpm dev
```

This runs PostgreSQL, Redis, and OpenSearch in Docker. The API (3021, MCP at `/v1/mcp/<project>`) and web app (3020) run natively via Turborepo.
