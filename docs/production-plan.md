# Production Hardening Plan

## Phase 1: Private Beta on Replit

- Run one Node/Express process with `npm start`.
- Use Replit PostgreSQL through `DATABASE_URL`.
- Set `NODE_ENV=production`, `APP_PASSWORD`, `FAL_KEY`, `GEMINI_API_KEY`, and `STORAGE_DRIVER=postgres`.
- Keep basic auth enabled for the full UI/API except `/api/health`.
- Store uploaded files in PostgreSQL for durability during beta.
- Use route-level limits for generation, prompt, campaign, and upload endpoints.

## Phase 2: Team-Ready Access

- Replace basic auth with user accounts, sessions, and per-user permissions.
- Add audit trails for destructive actions like client deletion and asset deletion.
- Add a client export/delete workflow for data portability and cleanup.
- Add spend controls for FAL and Gemini calls per client.

## Phase 3: Scale Media Storage

- Move uploaded files from PostgreSQL to object storage such as Replit App Storage, S3, or Cloudflare R2.
- Keep database records as metadata only: owner, category, file type, size, storage key, and public serving path.
- Add a background cleanup job for orphaned objects.

## Phase 4: Operational Maturity

- Add CI running `npm test` on each push.
- Add database backups and restore testing.
- Add monitoring for `/api/health`, generation errors, upload failures, and rate-limit pressure.
- Add a migration script path if schema changes grow beyond the current idempotent bootstrap.
