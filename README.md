# SentinelOps

Policy-Enforced Hybrid Agentic Code & Incident Reviewer.

See [SPEC.md](./SPEC.md) for the full technical specification.

## Milestone 1 Status
- Monorepo workspace configured (`pnpm-workspace.yaml`, `tsconfig.base.json`)
- PostgreSQL 16 + `pgvector` service defined in `docker-compose.yml`
- Shared Zod contracts, routing policies, MCP/approval gate schemas, trace events, and eval schemas implemented in `packages/shared`

## Quick Start (Milestone 1)
```bash
pnpm install
pnpm typecheck
docker compose up -d
```
