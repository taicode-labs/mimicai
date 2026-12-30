# MimicAI

English | [简体中文](README.md)

[![CI](https://github.com/taicode-labs/mimicai/actions/workflows/ci.yml/badge.svg)](https://github.com/taicode-labs/mimicai/actions/workflows/ci.yml)
[![Build Docker Image](https://github.com/taicode-labs/mimicai/actions/workflows/test-build-image.yml/badge.svg)](https://github.com/taicode-labs/mimicai/actions/workflows/test-build-image.yml)
[![Release Image](https://github.com/taicode-labs/mimicai/actions/workflows/release-image.yml/badge.svg)](https://github.com/taicode-labs/mimicai/actions/workflows/release-image.yml)

MimicAI is an open-source end-to-end performance testing platform for AI gateways. It provides a stable simulated AI upstream, an active load generator, real-time monitors, and loss measurement reports to answer one specific question: **how much latency, complete-request duration, and speed loss does the target gateway add on a real protocol path?**

During testing, the target gateway points its upstream to MimicAI, and MimicAI actively sends formal protocol requests to the target gateway. Each request travels through the target gateway to the calibrated simulated upstream and returns along the same path. This makes it possible to measure gateway loss without depending on a real model service.

The core results are always the same four metrics:

- Target gateway latency loss;
- Target gateway duration loss;
- Generation speed loss;
- Throughput speed loss.

Latency loss measures the added cost before the first content unit arrives, while duration loss measures the added cost for the complete request through the end of the response. Generation speed uses only the post-first-content generation window, while throughput speed uses the complete request duration for all input and output units; non-streaming responses do not expose a separate generation window, so generation speed is not calculated for them. When a gateway converts protocols and rewrites usage counts, speed loss is normalized to the simulated plan's workload units over the matching measured phase so token accounting differences are not misreported as speed loss. The MimicAI self-test baseline, gateway empty-task loss, and gateway actual-task loss are components used to calculate latency loss and explain where the latency comes from. See [`docs/positioning.md`](docs/positioning.md) for the complete measurement model and [`docs/architecture.md`](docs/architecture.md) for the current implementation.

## UI Preview

| Overview | Monitor details |
| --- | --- |
| ![MimicAI overview](docs/screenshots/en/overview.png) | ![MimicAI monitor details](docs/screenshots/en/monitor-detail.png) |

| Report details | Tests |
| --- | --- |
| ![MimicAI report details](docs/screenshots/en/report-detail.png) | ![MimicAI tests](docs/screenshots/en/tasks.png) |

![MimicAI datasets](docs/screenshots/en/datasets.png)

## Quick Start

### Requirements

- Docker Engine 24+ and Docker Compose v2;
- At least 2 vCPUs and 2 GB of available memory are recommended;
- Network access to GitHub Container Registry, Docker Hub, and PostgreSQL image registries;
- By default, only host port `8451` needs to be exposed.

The production image exposes only Nginx port `8080`. Inside the container, the console, management API, simulated upstream, and health checks share one entry point, so multiple ports do not need to be exposed.

### Using a Published Image

Prepare Compose and the environment file in a deployment directory:

```bash
mkdir mimicai
cd mimicai
curl -fsSLO https://raw.githubusercontent.com/taicode-labs/mimicai/main/docker-compose.yml
curl -fsSLO https://raw.githubusercontent.com/taicode-labs/mimicai/main/.env.example
cp .env.example .env
```

Edit `.env`. At minimum, change the PostgreSQL password and set `MIMICAI_IMAGE` to a version from a GitHub Release:

```dotenv
MIMICAI_IMAGE=ghcr.io/taicode-labs/mimicai:<version>
POSTGRES_PASSWORD=replace-with-a-strong-password
MIMICAI_PORT=8451
```

Start and verify the service:

```bash
docker compose pull
docker compose up -d postgres
docker compose run --rm --entrypoint sh mimicai -lc \
  'cd /app/packages/server && node ./node_modules/prisma/build/index.js migrate deploy'
docker compose up -d --no-build
docker compose ps
curl -fsS http://localhost:8451/health
```

Database migrations only run through the explicit command above. The image entrypoint, container startup, and release workflow never migrate or upgrade the database automatically.

If GHCR reports an authorization error, log in first with a GitHub token that has `read:packages` permission:

```bash
echo "$GITHUB_TOKEN" | docker login ghcr.io -u <github-user> --password-stdin
```

### Building from Source

```bash
git clone git@github.com:taicode-labs/mimicai.git
cd mimicai
cp .env.example .env
```

Change the image name in `.env` to a local tag:

```dotenv
MIMICAI_IMAGE=mimicai:local
```

Then build and start:

```bash
docker compose build mimicai
docker compose up -d postgres
docker compose run --rm --entrypoint sh mimicai -lc \
  'cd /app/packages/server && node ./node_modules/prisma/build/index.js migrate deploy'
docker compose up -d
docker compose ps
```

If the base images are unreachable, override them before the command:

```bash
NODE_IMAGE=docker.m.daocloud.io/library/node:22-alpine \
POSTGRES_IMAGE=docker.m.daocloud.io/library/postgres:17-alpine \
docker compose build mimicai
```

### Upgrades, Shutdown, and Data

To upgrade, change `MIMICAI_IMAGE` in `.env` and run:

```bash
docker compose pull mimicai
```

Pulling an image and starting a container never applies database migrations. Before an upgrade, take a complete database backup, explicitly run the target version's migration SQL or command, and verify both schema and data before starting the new image:

```bash
docker compose up -d --no-build
docker compose ps
```

The repository starts its stable release lineage with a single clean initialization migration and does not retain beta-to-beta migrations. Application code, the image entrypoint, and the release workflow never apply migrations automatically. Before upgrading, take a complete database backup, apply and verify the target release's migration manually, and start the new image only after the data is confirmed usable. Stable releases append migrations chronologically and preserve the normal upgrade path.

```bash
docker compose down
```

This stops the containers while preserving data. PostgreSQL data is stored in the `mimicai-postgres` volume, and the gateway API Key encryption key is stored in the `mimicai-state` volume. Both must be preserved during upgrades or migrations. Run `docker compose down -v` only when you intentionally want to remove all data.

### Deploying to Kubernetes with Helm

The [`charts/mimicai`](charts/mimicai) Helm chart deploys both MimicAI and PostgreSQL by default and exposes a unified entry point through a Service and Ingress.

```bash
helm upgrade --install mimicai ./charts/mimicai \
  --namespace mimicai \
  --create-namespace \
  --set image.tag=<version> \
  --set ingress.hosts[0].host=mimicai.example.com
```

Without Ingress, use port forwarding:

```bash
kubectl -n mimicai port-forward svc/mimicai 8451:8080
curl -fsS http://localhost:8451/health
```

Default chart behavior:

- MimicAI runs as a single instance to prevent duplicate real-time monitor scheduling;
- PostgreSQL and the application state directory use persistent volumes;
- The database password is generated automatically during the first installation and reused on upgrades; the gateway credential encryption key is written to the state volume on first startup;
- PVCs and automatically generated Secrets use a retention policy, so `helm uninstall` does not delete data;
- To use an external PostgreSQL database instead of the bundled one, disable `postgresql.enabled` and configure `postgresql.external.databaseUrl`.

See [`charts/mimicai/README.md`](charts/mimicai/README.md) for all parameters.

## Unified Entry Points

| Address | Purpose |
| --- | --- |
| `http://localhost:8451/` | Console |
| `http://localhost:8451/api/*` | Management API; Nginx removes the `/api` prefix when forwarding |
| `http://localhost:8451/v1*` | OpenAI and Anthropic simulated upstream |
| `http://localhost:8451/v1beta*` | Google Gemini simulated upstream |
| `http://localhost:8451/health` | Container and process health check |

## Runtime Configuration

### Compose and Container

| Variable | Default | Description |
| --- | --- | --- |
| `MIMICAI_IMAGE` | `mimicai:local` | MimicAI image used by Compose |
| `MIMICAI_PORT` | `8451` | Host port exposed to clients |
| `POSTGRES_PASSWORD` | `password` | PostgreSQL password |
| `POSTGRES_DB` | `mimicai` | PostgreSQL database name |
| `POSTGRES_IMAGE` | `postgres:17-alpine` | PostgreSQL image |
| `NODE_IMAGE` | `node:22-alpine` | Base image used to build the application image |
| `NPM_REGISTRY` | `https://registry.npmjs.org` | npm registry used during builds |

### MimicAI Runtime

| Variable | Default | Description |
| --- | --- | --- |
| `DATABASE_URL` | Injected by Compose or Helm | PostgreSQL connection string; set manually only when connecting to an external database |
| `MIMICAI_OFFICIAL_DATASET_URL` | Bundled `data/index.json` in this repository | Official dataset index URL; leave empty to disable remote refresh |
| `MIMICAI_PUBLIC_BASE_URL` | Empty | Public root URL through which target gateways reach MimicAI; when empty, the console fills it in from the current domain |

### Gateway Credentials and Access Boundary

Gateway API Keys are encrypted with AES-256-GCM before storage. Management APIs return only `apiKeySet`; they never return plaintext, ciphertext, or reversible content. When the service stores credentials for the first time, it generates a service-user-readable `/var/lib/mimicai/encryption.key` in the state volume. Local development uses `.mimicai/encryption.key`.

MimicAI does not provide login, multi-user, role, or access-token systems. It is designed for single-instance deployment inside a trusted network. The console, management API, and simulated upstream share one entry point. When network isolation is required, access should be restricted by an outer reverse proxy or gateway at the deployment boundary.

## First Use

1. Open `http://localhost:8451`.
2. Confirm the status of MimicAI itself, monitors, and test paths in **Overview**.
3. Review or run **MimicAI Built-in Self-Test** in **Reports** to verify the end-to-end path.
4. Install the required official datasets in **Datasets**.
5. Register target gateways and their protocol endpoints in **Gateways**.
6. Create a test or monitor to start measuring target gateway loss.

The console supports Simplified Chinese and English. Switch language from the language control in the navigation bar or sidebar. The selected language is written to the URL prefix (`/zh-CN/...` or `/en-US/...`), so refreshing or sharing a page preserves the language.

Main console pages:

| Page | Route | Purpose |
| --- | --- | --- |
| Overview | `/overview` | Monitor cards, test paths, integration status, and recent tests |
| Monitors | `/monitors`, `/monitors/:monitorId` | Continuous sampling, trends, and recent samples |
| Tests | `/tasks` | Manual, one-time, Cron, and Turbo tests |
| Reports | `/reports`, `/reports/:executionId` | Latency, duration, and speed loss results, request evidence, and exports |
| Gateways | `/gateways` | Gateways, encrypted credentials, and protocol endpoints |
| Datasets | `/datasets` | Official dataset installation, refresh, upload, and version management |
| Timing Presets | `/timing-presets` | Latency, generation speed, and jitter configuration |

## Integrating a Target Gateway

### 1. Point the Gateway Upstream to MimicAI

| Target gateway location | MimicAI upstream address |
| --- | --- |
| Same Compose network as MimicAI | `http://mimicai:8080` |
| On the host or another container network | `http://host.docker.internal:<MIMICAI_PORT>` |

The target gateway should preserve the `mimicai-task-id` and `mimicai-plan-id` headers whenever possible. Some gateways rebuild requests or drop custom headers, so MimicAI also inserts a standalone user message at the very front of the request message list and puts only the same task and plan identity in it:

- Headers and user-message markers are parallel locator channels; preserving any one complete channel is enough to claim the plan;
- Every channel that survives must agree. Half a header pair, a malformed reserved marker, or conflicting channel values returns `INVALID_REQUEST_CONTROL`;
- The marker only locates the task and immutable plan for this request. MimicAI removes the whole synthetic message or just its marker text before computing the default response, usage, or report evidence;
- `[[mimicai-control:` is a reserved prefix and must not be added manually to datasets or ordinary requests;
- Dataset, latency, generation speed, request source, and all other settings are stored on the server;
- Ordinary requests with no control channel and no reserved marker still receive a valid default response from the matching protocol adapter.

### 2. Register the Gateway and Protocol Endpoints

Complete gateway setup in two steps under **Gateways**:

1. Create the gateway: enter a name, optional description, and API Key;
2. Finish configuration: enter the MimicAI upstream address, default model, and the target gateway request endpoint for each supported protocol.

Protocol endpoints are addresses on the target gateway itself, for example `http://gateway.example.com`. Tests and monitors reference registered endpoints only and do not accept arbitrary target addresses at runtime.

### 3. Create a Test or Monitor

- **Monitors** are the primary day-to-day entry point. They sample continuously at a fixed interval to show latency, duration, and speed loss drift over a recent window;
- **Tests** run a fixed number of requests for verification, regression testing, and stepped Turbo load tests;
- **MimicAI Built-in Self-Test** verifies deployment, protocols, execution, observations, reports, and the loss measurement path.

Built-in protocols:

| Protocol | MimicAI data-plane path |
| --- | --- |
| `openai-chat-completions` | `/v1/chat/completions` |
| `openai-responses` | `/v1/responses` |
| `anthropic-messages` | `/v1/messages` |
| `google-gemini` | `/v1beta/models/*` |

When no dataset is selected, tests and monitors construct a generic Prompt request for the current protocol. Health checks or parameterless integration requests with neither a control channel nor a reserved marker also receive a valid default response from the current protocol adapter.

## Tests, Turbo, and Monitors

Tests and monitors share the same executor, protocol adapters, simulation plans, pre-batch probes, and loss calculation core. They differ only in scheduling and statistical scope.

| Dimension | Tests | Monitors |
| --- | --- | --- |
| Traffic pattern | Fixed concurrency or stepped Turbo concurrency | One request at a fixed interval |
| Lifecycle | Each run produces one report | Continues sampling after being enabled |
| Statistical scope | A single run | Rolling window of the most recent selected days |
| Trigger | Manual, one-time, or Cron | Automatic schedule, plus immediate sampling |

Every run or monitor sampling cycle starts with a startup preflight. By default, startup preflight runs `3` groups with up to `8` groups advancing concurrently. It only verifies paths and does not enter the loss formula; monitors retain no more startup groups than configured and trim excess groups when the setting is lowered. Before each formal request batch, MimicAI sends two concurrent probes for the same protocol:

1. An empty-task probe through the target gateway;
2. A direct self-test probe to MimicAI.

After both probes finish, the batch of formal requests is sent, sharing that current baseline. Probes do not consume formal request concurrency slots. At least 3 formal requests with complete comparisons are required before a valid loss result can be produced.

Turbo mode starts at the initial concurrency and doubles it after each level, up to a maximum concurrency of `200`, never exceeding the request count per level. Each level primarily uses throughput speed P50 as its decision metric and falls back to request throughput when throughput speed is unavailable. Turbo stops when requests fail, the metric declines for two consecutive levels, or the concurrency limit is reached. Every Turbo batch has its own pre-batch probe pair.

Monitor details support 1-day, 7-day, 30-day, and 90-day windows. Samples are retained for 90 days. The recent samples table shows only the latest 20 formal samples so long-term history is not displayed all at once.

Target gateway availability includes only samples where the simulated environment was healthy and the request had already been sent. Requests that were not sent, were interrupted, could not be classified, were measurement-invalid, or occurred while MimicAI was temporarily unavailable or restarting remain in the evidence and are marked **Excluded**. They are not counted toward target gateway success. Each sample's classification is visible in the request evidence.

## Datasets and Replay

### Official Data Repository

Default index:

```text
https://raw.githubusercontent.com/taicode-labs/mimicai/main/data/index.json
```

The current index version is `2026.12.19`, with `schemaVersion` set to `1`, and contains 32 datasets:

- 1 basic example for each of the 4 protocols;
- 7 standard load scenarios for each of the 4 protocols: `tiny`, `prompt-32k`, `output-1k`, `balanced`, `heavy`, `agent-cache`, and `agent-heavy`. The standard matrix version is `1.1.0`; except for `tiny`, each scenario contains 2-3 variants.

The built-in timing presets use three baselines that reflect typical local gateway observations:

| Preset | Simulated baseline latency | Generation speed |
| --- | --- | --- |
| `fast` | `3 s` | `300 tokens/s` |
| `balanced` | `10 s` | `150 tokens/s` |
| `slow` | `20 s` | `50 tokens/s` |

MimicAI supports built-in installation, official index refresh, and user uploads. Every imported dataset creates an immutable `DatasetRevision`. Tests and monitors reference a specific version rather than "latest data".

Repository maintenance commands:

```bash
node scripts/generate-official-datasets.mjs
pnpm run data:build
pnpm run data:check
```

See [`data/README.md`](data/README.md) for the dataset format and validation rules.

### Replay Control

Tests and monitors do not put the dataset, version, latency, jitter, generation speed, or other complete settings into requests. The executor first freezes the selection and jitter samples for the run into an immutable `SimulationPlan`, then locates that plan through both headers and user-message markers:

| Channel | Location | Meaning |
| --- | --- | --- |
| Headers | `mimicai-task-id`, `mimicai-plan-id` | Preferred channel with no prompt side effects |
| Standalone user message | A reserved marker message placed at the front of the request message list | Works across gateways that drop custom headers or convert protocols |

Both channels work across every registered protocol. The data plane resolves all surviving control evidence, verifies the task ID and plan ID together, and strips every synthetic marker before using the business request. Legal gateway rewrites of the model, message structure, or protocol do not block plan execution. Loss reports read the actual executed plan rather than expected values in the task configuration, and never accept overrides from the request side.

The executor always parses the target gateway's response strictly according to the client-facing request protocol declared by the task. The protocol actually observed at MimicAI upstream is used only to generate valid responses and record the execution plan; it is never used to guess or accommodate a target gateway's invalid response format.

Both IDs must appear as a header pair, and message markers must be complete and carry the same task and plan IDs. Any single complete channel can claim the plan; partial, malformed, or conflicting control evidence returns `INVALID_REQUEST_CONTROL`. Query parameters and ordinary request fields do not provide controls for dataset, version, latency, jitter, generation speed, or request type, and the synthetic marker does not carry those settings either. Every plan is a one-time credential. Reuse, forgery, expiration, a task mismatch, or a protocol-binding mismatch fails the request.

Every protocol adapter provides its own valid default response. Requests with no control channel and no reserved prefix use a fixed fast server-side response policy that creates a temporary plan and executes it, so target gateway health checks and parameterless test requests do not fail. That entry point does not accept request-side overrides for dataset, latency, jitter, or generation speed, and does not depend on monitor configuration in the database.

## API

Except for public system endpoints and the simulated data plane, all management endpoints use `POST`. Path parameters use `:id`.

```text
# Datasets and immutable revisions
/dataset/list
/dataset/source/get
/dataset/refresh
/dataset/install/:datasetId
/dataset/upload
/dataset/delete/:datasetName
/dataset/revision/list
/dataset/revision/stats/get
/dataset/revision/import
/dataset/revision/get/:datasetRevisionId
/dataset/revision/entry/query/:datasetRevisionId
/dataset/revision/entry/get/:entryId

# Timing presets
/timing/preset/list
/timing/preset/upsert/:timingPresetName
/timing/preset/delete/:timingPresetName

# Gateways and protocols
/gateway/list
/gateway/create
/gateway/update/:gatewayId
/gateway/delete/:gatewayId
/gateway/test
/protocol/list

# Tests and reports
/test/task/list
/test/task/create
/test/task/update/:taskId
/test/task/delete/:taskId
/test/task/execute/:taskId
/test/execution/query
/test/execution/get/:executionId
/test/execution/request/query/:executionId
/test/execution/request/get/:observationId
/test/execution/cancel/:executionId
/test/execution/export/:executionId

# Monitors
/test/monitor/list
/test/monitor/get/:monitorId
/test/monitor/create
/test/monitor/update/:monitorId
/test/monitor/delete/:monitorId
/test/monitor/sample/:monitorId
```

Public endpoints:

```text
GET       /health
GET       /system/openapi
GET       /system/health
GET       /system/info
GET       /v1
GET       /v1beta
GET|POST  /v1/*
GET|POST  /v1beta/*
```

Runtime OpenAPI is available from `GET /system/openapi`.

## Local Development

Node.js 22, pnpm 12.14, and PostgreSQL 17 are recommended. The project directly uses the published npm packages `@taicode/common-server`, `@taicode/common-web`, and `@taicode/common-base`; dependency copies are not stored in this repository.

```bash
pnpm install
cp packages/server/.env.example packages/server/.env.local
pnpm --filter mimicai-service run deploy
pnpm dev
```

Default local ports:

- API: `8451`
- Console: `8452`

The Vite development server proxies `/api/*` to `VITE_API_BASE_URL` and removes the `/api` prefix.

Common verification commands:

```bash
pnpm --filter mimicai-service lint
pnpm --filter mimicai-service test:unit
pnpm --filter mimicai-service test
pnpm --filter mimicai-service build
pnpm --filter @taicode/mimicai-console lint
pnpm --filter @taicode/mimicai-console build
pnpm run data:check
pnpm lint
pnpm test
pnpm build
docker compose config --quiet
```

`test:unit` runs protocol, executor, measurement, monitor statistics, and architecture-boundary tests that do not require a database. The full `test` suite uses a dedicated PostgreSQL `_test` schema and resets that schema before starting.

## CI and Release

Workflows live in `.github/workflows` and all use GitHub-hosted runners:

| Workflow | Trigger | Contents |
| --- | --- | --- |
| `ci.yml` | Push or pull request to `main` | Build, dataset index validation, lint, migrations, and server tests |
| `test-build-image.yml` | Push or pull request to `main` | Build the production image and verify API, console, and Nginx artifacts |
| `release-image.yml` | GitHub Release published or manual dispatch | Build and push `linux/amd64` and `linux/arm64` GHCR images |

Releases use GitHub Release tags in the form `vX.Y.Z` or a manually entered versioned tag. The workflow validates the version and generates matching image tags. The release process only publishes images and does not deploy to a runtime environment automatically.

## Repository Layout

```text
packages/server       Fastify + @taicode/common-server + Prisma
packages/console      Vite + React + @taicode/common-web
docker/               Entrypoint, Nginx, and Supervisord
data/                 Official dataset repository and index
docs/                 Product positioning, architecture, and roadmap
scripts/              Official dataset generation and index validation
.github/workflows     CI, image verification, and release workflows
charts/mimicai        Kubernetes Helm chart
Dockerfile            Unified multi-stage production image
docker-compose.yml    Local and self-hosted orchestration
```

## Documentation

- [`README.md`](README.md): Chinese documentation;
- [`docs/positioning.md`](docs/positioning.md): product goals, measurement model, and boundaries;
- [`docs/architecture.md`](docs/architecture.md): current architecture, data model, and console conventions;
- [`docs/roadmap.md`](docs/roadmap.md): unfinished work;
- [`data/README.md`](data/README.md): official dataset format and update workflow.
