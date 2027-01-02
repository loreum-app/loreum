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
        WS["Co-editing socket<br/>(/v1/collab, same process)"]
        WORKERS["BullMQ Workers<br/>(same process)"]
        MCP["MCP Endpoint + OAuth AS<br/>(/v1/mcp/:project, same process)"]
    end

    subgraph Data
        PG[(PostgreSQL 18)]
        REDIS[(Redis 7)]
    end

    subgraph External
        R2["Cloudflare R2"]
        CF["Cloudflare CDN/Tunnel"]
        EMAIL["Cloudflare Email<br/>(SMTP)"]
        STRIPE["Stripe"]
        GOOGLE["Google OAuth"]
    end

    WEB -- "REST API" --> API
    WEB -. "Yjs updates (editor planned)" .-> WS
    WS -- "Tickets, access changes" --> REDIS
    MCP -- "Domain services (in-process)" --> API

    API --> PG
    API --> REDIS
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

| Component             | Role                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Next.js Frontend**  | SSR/CSR web app. Auth UI, project workspace, entity editor, relationship galaxy, timeline, storyboard.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **NestJS API**        | REST API. Auth (Google OAuth + JWT), CRUD for all domain models, Swagger docs at `/docs`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **Co-editing socket** | Hocuspocus behind `/v1/collab`, inside the NestJS process, off unless `CO_EDITING_ENABLED` is on. Holds the open rooms and their Yjs documents, who is in each room, and their cursors. See 3b.                                                                                                                                                                                                                                                                                                                                                                                                  |
| **BullMQ Workers**    | Async job processing: email dispatch, reference and image jobs, imports, restores of a world (`world-restore/`), and the first fill of the search index. Reading an uploaded file and planning its import run in threads of their own with limits on memory and time (`imports/read-files.ts`, `imports/import-planner.ts`), so a hostile file can't hold up the API. Saves have a queue apart from reads. In production, restores run in a process of their own with the same code (`restore-worker.ts`). Centralized QueueModule; domain modules emit events, processors call domain services. |
| **MCP Endpoint**      | Model Context Protocol server for AI assistants. Stateless Streamable HTTP endpoint at `/v1/mcp/:projectSlug` inside the NestJS process (SDK v2). Tools call domain services directly with the project pinned by the credential. Authenticated by OAuth 2.1 access tokens (Loreum is its own authorization server: `/.well-known/oauth-authorization-server`, `/v1/oauth/*`) or project API keys.                                                                                                                                                                                                |
| **PostgreSQL**        | Primary data store. Prisma ORM with migrations. Search uses its full text matching and pg_trgm: triggers write the `search_entries` table in the transaction that changes a record (see `docs/superpowers/specs/2026-12-24-workspace-search.md`).                                                                                                                                                                                                                                                                                                                                                |
| **Redis**             | BullMQ job queue, session cache, rate limiting.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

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

    Author->>Web: Fill entity form, submit
    Web->>API: POST /v1/projects/:slug/entities
    API->>API: Validate JWT, check project ownership
    API->>DB: Insert entity + generate slug
    DB->>DB: Triggers write the search index
    DB-->>API: Entity created
    API-->>Web: 201 Created (entity JSON)
    Web-->>Author: Entity page rendered
```

### 3b. Writing Together

The owner and Authors/GMs of a world edit a text together over one WebSocket (`apps/api/src/collab`). Each text is a room with its own Yjs document, which merges concurrent typing, and each record has a room without a text that shows who has it open and who is editing it. Each open page of the workspace also has a room of its own, which tells it when to load again. In the web app, `lib/co-editing` holds a text's connection and unsaved changes, and `components/co-editing` the editor. `lib/live` and `components/live` hold a page's connection, load the page again, and merge a form's changes with a co-author's.

```mermaid
sequenceDiagram
    participant Web as Browser
    participant API as NestJS API
    participant Room as Co-editing socket<br/>(Hocuspocus)
    participant Redis
    participant Store as TextDocuments
    participant DB as PostgreSQL

    Web->>API: POST /v1/projects/:slug/collab/tickets
    API->>API: Session, CSRF token, role, record
    API->>Store: Make the document, if the text has none
    API-->>Web: Ticket for one room, valid once for 60 s
    Web->>Room: Open /v1/collab, send the ticket
    Room->>Redis: Mark the ticket as used
    Room->>Room: Check session and role again
    Room->>Store: Load the document, if the room is new
    Room-->>Web: Text, who is here, their cursors
    Web->>Room: Yjs updates
    Room-->>Web: Everyone else's updates
    Room->>Store: Save 2 s after typing stops, at least every 10 s
    Store->>DB: Text, history entry, and document in one transaction
    Room-->>Web: Saved
    API->>Redis: A form, MCP, or an undo changed the record
    Redis-->>Room: Compare the open text with the record
    Room->>Store: Merge the change into the document
    Room-->>Web: The change, next to what is being typed
    API->>Redis: Someone's access changed
    Redis-->>Room: Check those sockets again
    Room-->>Web: Close (4403) if access was lost
```

**Key design decisions:**

- A ticket replaces the session cookie on the socket. Validating a session can rotate its token, and a socket can't store the new cookie dependably. The upgrade request must also carry the web app's exact origin.
- Players never join the room of a text or record. They are refused by role before the record is looked up, so a refusal says nothing about secret sections.
- A player's page has a room that only this player joins. After a change in the world, `PageUpdates` reads the page as the player sees it and compares its digest with the last one. The player hears of a change only when the digest differs, so a change to a hidden record is silent. Players' pages are read one at a time, each waits at most once, and the worlds take turns. An author's page hears of every change in the world. Its notice names records only when nothing but their texts was saved by co-editing, and pages that show none of them then load nothing. Every other change can show on any page, through a name, a link, a date, or what is hidden. The page loads its data through the usual routes, which apply the usual access rules.
- A form sends the values it was opened with (`expected`), and the API compares them with the stored ones under the record's lock. When one differs, nothing is saved, and the form merges what only one person changed and asks about the rest.
- `AccessChanges.publish` announces over Redis that a member, plan, session, or world changed, and every API process checks the sockets concerned at once. A check of all sockets every 30 seconds covers a lost announcement.
- The server writes each person's name into their presence. A client can send only its own cursor.
- `RoomDocuments` is the interface for loading and storing a document, and `TextDocuments` (`collab/documents`) implements it. A document stays in memory until its save succeeds, also after everyone left.
- The record's own column stays the text that everyone reads. `text_documents` holds the shared document and the text it stands for, always written together. When the column differs from that text, something outside the room wrote it, and the difference is applied to the document. This happens at every load and save, when a change to the record is announced, and every 30 seconds. Forms, MCP, undo, restore, renames, and an earlier release therefore need no code of their own to reach an open text.
- A save merges the live document into the stored one, so two API processes can have one text open. Texts are converted without a transaction, and the result is stored under the record's lock only when nothing else changed the text or its document meanwhile. Otherwise the conversion is made again.
- Text that can't be saved, such as one over the length limit, is stored apart from the saved text until a save fits. People who open the text later are told so too. A server that stops before a save is finished stores the text the same way. A document that can't be repaired is kept for recovery, and a new one starts from the saved text under another epoch.
- The room removes content that no editor writes as soon as a client sends it, and closes only that client's socket.
- A secret section that authors remove is deleted by the next save. `removed_sections` keeps who could read it for 30 days, so that undoing the removal in the editor brings its readers back if its words are the same. An undo or a restore in the history always leaves what it brings back shared with nobody (`audit/undo-unsharing.ts`). So does every change that takes a section out of an entity's Notes, which only authors read: a section there can have readers from an earlier release, or from the text it was in before. A copied or pasted section gets a new id that nobody has access to. Authors are told of every section that nobody can read for such a reason, until one of them has seen it.
- `MarkdownThread` parses, repairs and writes texts over 4,000 characters in a worker thread, because a long text would hold up every request for up to several seconds. It has two threads, and shares them by how much time each person's texts took lately, so that a slow text delays mostly its own authors.
- A document never keeps changes that build on ones it doesn't have, because Yjs would go through them again for every later change. The server drops them during a client's first sync, which repeats them, and closes the socket for a new sync after it.
- The browser says "Saved" only after the server's notice, and only while it has no change that the server hasn't confirmed. Until then it keeps a copy in IndexedDB, stored with the account and the document's epoch. Signing out, and losing access, delete it.
- Every way in which a text can stop being editable leaves its author's unsaved words on the page to be copied, or in the browser's copy until the text can be opened again.
- While `CO_EDITING_ENABLED` is off, for players, and for a text too complex to share, the record's own form with Save is used.
- `CollabLimits` holds the limits on messages, sockets, rooms, and document size.
- When its blue/green slot stops being live, a process stores its texts and closes its sockets (see "Co-editing sockets" in DEPLOYMENT.md).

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

### 3d. Subscription Checkout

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
    Stripe-->>API: Client secret
    API-->>Web: Client secret and publishable key
    Web-->>Author: Stripe's payment form on /checkout

    Author->>Stripe: Pay
    par
        Stripe->>API: Webhook: checkout.session.completed
    and
        Web->>API: POST /v1/billing/checkout/confirm
    end
    API->>Stripe: Read the subscription
    API->>DB: Save the plan
    API-->>Web: The new plan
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
    NEST --> R2
    NEST --> EMAIL_SVC
    NEST --> STRIPE_SVC
```

### Infrastructure Summary

| Layer           | Technology                                   | Notes                                                                        |
| --------------- | -------------------------------------------- | ---------------------------------------------------------------------------- |
| **DNS + CDN**   | Cloudflare                                   | Tunnel for origin protection, R2 for file uploads                            |
| **Frontend**    | Next.js 16                                   | Server-rendered, port 3020                                                   |
| **API**         | NestJS                                       | REST + BullMQ workers, port 3021, co-editing WebSocket                       |
| **MCP**         | @modelcontextprotocol/server + node (SDK v2) | Streamable HTTP endpoint at `/v1/mcp/:project`, OAuth 2.1 AS, in API process |
| **Database**    | PostgreSQL 18                                | Prisma ORM, single migration-managed schema                                  |
| **Cache/Queue** | Redis 7                                      | BullMQ jobs, session store, rate limiting                                    |
| **Search**      | PostgreSQL full text and pg_trgm             | One index table, written by triggers                                         |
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

This runs PostgreSQL and Redis in Docker, and an OpenSearch container that nothing uses. The API (3021, MCP at `/v1/mcp/<project>`) and web app (3020) run natively via Turborepo.
