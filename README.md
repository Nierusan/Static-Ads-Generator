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

- `DATABASE_URL`: PostgreSQL connection string.
- `FAL_KEY`: Required for real image generation.
- `FAL_MODEL`: FAL image model, default `fal-ai/flux/dev`.
- `GEMINI_API_KEY`: Required for AI prompt composition.
- `GEMINI_MODEL`: Gemini text model, default `gemini-1.5-flash`.
- `MAX_UPLOAD_BYTES`: Upload limit, default 10 MB.

## Verification

```bash
npm test
```

The test suite uses Express request injection so it does not need to bind a port.
