# Static Ads Generator

A single-process Node + Express monolith for static ad generation, brand setup, template libraries, media assets, prompt composition, brand intelligence, and campaign planning.

## Run locally

```bash
npm install
cp .env.example .env
npm start
```

Open `http://localhost:3000`.

If `DATABASE_URL` is missing, the app starts with an in-memory store for local preview and tests. When `DATABASE_URL` is configured, `database/init.js` runs automatically at startup and idempotently creates or migrates the PostgreSQL schema.

## Environment

- `APP_USERNAME`: Basic-auth username, default `admin`.
- `APP_PASSWORD`: Basic-auth password. Required when `NODE_ENV=production`.
- `DATABASE_URL`: PostgreSQL connection string.
- `STORAGE_DRIVER`: `local` for local development, `postgres` for durable hosted uploads.
- `FAL_KEY`: Required for real image generation.
- `FAL_MODEL`: FAL image model, default `fal-ai/flux/dev`.
- `GEMINI_API_KEY`: Required for AI prompt composition.
- `GEMINI_MODEL`: Gemini text model, default `gemini-1.5-flash`.
- `MAX_UPLOAD_BYTES`: Upload limit, default 10 MB.
- `EXPENSIVE_ROUTE_LIMIT`: 15-minute rate limit for AI/generation routes.
- `UPLOAD_ROUTE_LIMIT`: 15-minute rate limit for upload routes.

## Production Hardening Included

- Optional basic authentication protects the UI and API when `APP_PASSWORD` is set.
- `NODE_ENV=production` refuses to start without `DATABASE_URL` and `APP_PASSWORD`.
- Helmet security headers are enabled with CSP relaxed for the CDN-only frontend.
- Expensive AI/generation routes and upload routes have separate rate limits.
- Uploads use path validation and can be stored durably in PostgreSQL with `STORAGE_DRIVER=postgres`.
- `/api/health` stays public for uptime checks and reports configured dependencies.

## Replit Deployment Path

1. Import this GitHub repository into Replit.
2. Add a PostgreSQL database in Replit and make sure `DATABASE_URL` is available.
3. Add Secrets:
   - `NODE_ENV=production`
   - `APP_USERNAME=admin`
   - `APP_PASSWORD=<strong unique password>`
   - `STORAGE_DRIVER=postgres`
   - `FAL_KEY=<your FAL key>`
   - `GEMINI_API_KEY=<your Gemini key>`
4. Set the run command to `npm start`.
5. Deploy as a Reserved VM or Autoscale deployment.
6. Visit `/api/health` first, then open the app URL and sign in with basic auth.

## Production Notes

Keep client uploads out of git. The `.gitignore` file excludes runtime uploads while preserving `public/uploads/.gitkeep`.

For a private beta, basic auth plus PostgreSQL-backed uploads is enough. For team access or paid customers, replace basic auth with a real user/session system and move large media files to object storage.

## Verification

```bash
npm test
```

The test suite uses Express request injection so it does not need to bind a port.
