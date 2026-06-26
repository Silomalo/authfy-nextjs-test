# Authentication Platform

This repository contains a standalone authentication platform made of three Docker services:

- `api/` — Spring Boot authentication and OAuth/OIDC API.
- `ui/` — Next.js admin and authentication UI.
- `support/` — Next.js support/reference app for testing external integrations.

## Technology, strictness, and recommended approach
The security posture is intentionally strict. OAuth/OIDC access is checked at multiple layers: request validation, authenticated user/company/application access precheck, authorization-code creation, token exchange, refresh-token rotation, external API calls, redirect URL allow-listing, PKCE S256, strong startup secrets, hashed opaque authorization/refresh tokens, rate limits, and **per-application** RSA signing keys. This approach is recommended because it keeps sensitive decisions server-side, avoids tokens in URLs, makes bypassing the UI ineffective, and gives administrators precise control over which users, companies, and applications can participate in SSO.

For the complete OAuth/OIDC structure, security model, endpoint contract, and integration approach, see [Full OAuth2/OIDC Authorization Code + PKCE](docs/ful-%20OAuth2-OIDC.md).

## How the app works

The platform centralizes user login, admin management, company access, and OAuth/OIDC-style token issuing.

```mermaid
graph TD
    Browser[Browser / Admin User] --> UI[Next.js UI :3001]
    UI --> API[Spring Boot API :8085]
    API --> DB[(PostgreSQL)]
    External[External company apps] --> API
```

### API

The Spring Boot API owns the backend business logic and persistence layer. It exposes endpoints for:

- user authentication: login, refresh, bootstrap/seed admin, password flows
- current-user access: `/api/v1/me/*`
- admin operations: users, companies, applications, settings, audit logs
- company access and application assignment
- OAuth/OIDC-style authorization, token, revocation, logout, and discovery flows
- JWT creation and validation

The API requires a strong JWT signing secret through `JWT_SECRET` / `app.security.jwt.secret`. The service refuses to start if the secret is missing or shorter than 32 characters.

### UI

The Next.js UI provides the browser-facing admin and login experience. It uses NextAuth for the UI session and calls the API for authentication and admin operations.

In Docker Compose:

- browser access to UI: `http://localhost:3001`
- browser access to support: `http://localhost:3004`
- browser/external access to API: `http://localhost:8085`
- container-to-container UI/support → API calls: `http://api:8085`

### Database

PostgreSQL runs as a separate Docker service and stores users, companies, applications, refresh tokens, OAuth authorization codes, settings, and audit records. The API image includes `postgresql-client` for readiness/debug checks, but the database server itself runs in the `postgres` Compose service.

## Ports

| Service | Internal port | Host port | URL |
| --- | ---: | ---: | --- |
| UI | `3001` | `3001` | `http://localhost:3001` |
| Support | `3004` | `3004` | `http://localhost:3004` |
| API | `8085` | `8085` | `http://localhost:8085` |
| PostgreSQL | `5432` | `5432` | `localhost:5432` |

## One-command local Docker run

From the repository root:

```bash
docker compose up --build
```

This builds and starts:

- PostgreSQL
- Spring Boot API on port `8085`
- Next.js UI on port `3001`
- Next.js support app on port `3004`

Open the UI at:

```text
http://localhost:3001
```

Open the support app at:

```text
http://localhost:3004
```

The API health endpoint is available at:

```text
http://localhost:8085/health
```

## Docker environment

Docker Compose uses three domain-specific Docker env files so each service receives only the variables it owns. The default stack can be built and started with plain `docker compose up --build`; no `--env-file` flag is needed.

- `api/.env.docker` configures PostgreSQL and the Spring Boot API.
- `ui/.env.docker` configures only the Next.js UI.
- `support/.env.docker` configures only the Next.js support app.

The committed files contain deploy-safe placeholders. Replace secrets and public URLs through your deployment environment before production-like runs.

### Docker env flow

```mermaid
flowchart TD
    ApiEnv[api/.env.docker] --> Postgres[PostgreSQL container]
    ApiEnv --> Api[Spring Boot API container]
    UiEnv[ui/.env.docker] --> UiBuild[Next.js UI image build]
    UiEnv --> UiRuntime[Next.js UI container]
    SupportEnv[support/.env.docker] --> SupportBuild[Next.js support image build]
    SupportEnv --> SupportRuntime[Next.js support container]
    UiBuild --> UiRuntime
    SupportBuild --> SupportRuntime
    UiRuntime --> Api
    SupportRuntime --> Api
    Api --> Postgres
```

### What changes in the flow

1. `postgres` reads `api/.env.docker` at container startup for `POSTGRES_DB`, `POSTGRES_USER`, and `POSTGRES_PASSWORD`.
2. `api` reads `api/.env.docker` at container startup for database, JWT, OAuth/OIDC, bootstrap, mail, Redis, and pool settings.
3. `ui` reads `ui/.env.docker` at container startup for NextAuth and UI server settings.
4. `support` reads `support/.env.docker` at container startup for Authy OAuth/support settings.
5. The UI and support Docker builds copy their own `.env.docker` files to `.env.production` before `npm run build`, so build-time Next.js configuration and runtime configuration come from the same service-owned source.

This avoids one shared env file being passed to every container, keeps API secrets out of the Next.js env files, and makes ownership clear when deployment values change.

### Issue this prevents

The previous redirect loop happened because the browser-facing UI URL, NextAuth cookie settings, and container runtime values could drift apart. A login could succeed at the API, but the UI session cookie was not stored or sent back correctly, so the UI treated the user as unauthenticated and redirected back to `/auth/login`.

The split Docker env flow prevents that class of issue by keeping:

- `NEXTAUTH_URL`, `AUTH_DOMAIN`, and `AUTH_COOKIE_SECURE` together in `ui/.env.docker`.
- `PUBLIC_BASE_URL` in `api/.env.docker`, with Spring deriving `JWT_ISSUER`, `OAUTH_ISSUER`, API base URL, and OAuth UI endpoints from it unless explicit override variables are set.
- `AUTH_API_URL=http://api:8085` as the container-to-container UI/support → API URL, while public browser-facing URLs stay configurable through placeholders.

For HTTP or IP-based test deployments, use `AUTH_COOKIE_SECURE=false` and leave `AUTH_DOMAIN` empty. For HTTPS domain deployments, use the public HTTPS UI URL for `NEXTAUTH_URL`, set `AUTH_COOKIE_SECURE=true`, and set `AUTH_DOMAIN` only when you need a parent-domain cookie scope.

Key values in `api/.env.docker`:

```bash
POSTGRES_DB=authy
POSTGRES_USER=authy
POSTGRES_PASSWORD=replace-with-a-strong-postgres-password
PUBLIC_BASE_URL=https://auth.example.com
JWT_SECRET=replace-with-a-long-random-jwt-secret-at-least-32-characters
BOOTSTRAP_SECRET=replace-with-a-random-bootstrap-secret
```

Key values in `ui/.env.docker`:

```bash
NEXTAUTH_URL=https://auth.example.com
NEXTAUTH_SECRET=replace-with-a-long-random-nextauth-secret-at-least-32-characters
AUTH_API_URL=http://api:8085
AUTH_COOKIE_SECURE=false
```

Key values in `support/.env.docker`:

```bash
AUTH_API_URL=http://api:8085
AUTH_VIEW_URL=http://localhost:3001
APP_URL=http://localhost:3004
AUTH_APP_ID=support-app
APP_PUBLIC_KEY="-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----"
```

With the default API config, Spring derives these values from `PUBLIC_BASE_URL`:

```bash
JWT_ISSUER=${PUBLIC_BASE_URL}:8085
OAUTH_ISSUER=${PUBLIC_BASE_URL}:8085
OAUTH_API_BASE_URL=${PUBLIC_BASE_URL}:8085
OAUTH_AUTHORIZATION_ENDPOINT=${PUBLIC_BASE_URL}:3004/oauth/authorize
OAUTH_END_SESSION_ENDPOINT=${PUBLIC_BASE_URL}:3004/oauth/logout
```

If production uses separate API and UI domains, keep `PUBLIC_BASE_URL` as a convenience value and set explicit overrides such as `API_PUBLIC_URL`, `UI_PUBLIC_URL`, `JWT_ISSUER`, `OAUTH_ISSUER`, `OAUTH_AUTHORIZATION_ENDPOINT`, and `OAUTH_END_SESSION_ENDPOINT` in `api/.env.docker`.

For production, prefer HTTPS public URLs, set `AUTH_COOKIE_SECURE=true`, and use secrets from a secret manager or deployment platform.

### Database password changes

The official Postgres image applies `POSTGRES_USER`, `POSTGRES_PASSWORD`, and `POSTGRES_DB` only when the database volume is first initialized. After `postgres-data` already exists, changing `POSTGRES_PASSWORD` in `api/.env.docker` does not change the password stored inside Postgres.

If the API logs `FATAL: password authentication failed for user "authy"`, use one of these fixes:

- Set `POSTGRES_PASSWORD` back to the password used when the current volume was first created.
- Or rotate the existing database user password inside Postgres.
- Or, for disposable local data only, recreate the database volume with `docker compose down -v` and then `docker compose up --build`.

`api/.env.docker` intentionally avoids separate `DB_PASSWORD` and `DB_USERNAME` values. The API falls back to `POSTGRES_PASSWORD` and `POSTGRES_USER`, so the database container and API container do not drift unless explicit `DB_*` overrides are added.

## Docker commands

### Build all images

```bash
docker compose build
```

### Build and run everything

```bash
docker compose build --no-cache
docker compose up -d
```

### Run in the background

```bash
docker compose up --build -d

```

### Rebuild only the API

```bash
docker compose build api
```

Then restart only the API container:

```bash
docker compose up -d api
```

### Rebuild only the UI

```bash
docker compose build ui
```

Then restart only the UI container:

```bash
docker compose up -d ui
```

### Rebuild API without cache

```bash
docker compose build --no-cache api
```

### Rebuild UI without cache

```bash
docker compose build --no-cache ui
```

### View logs

```bash
docker compose logs -f
```

API only:

```bash
docker compose logs -f api
```

UI only:

```bash
docker compose logs -f ui
```

### Stop containers

```bash
docker compose down
```

### Stop containers and remove database volume

This deletes local PostgreSQL data.

```bash
docker compose down -v
```

## Production Docker notes

- Use HTTPS public URLs for `NEXTAUTH_URL`, `JWT_ISSUER`, `OAUTH_ISSUER`, and OAuth endpoint variables.
- Do not use the default Compose fallback secrets in production.
- Keep PostgreSQL data on a managed volume or managed database service.
- Rotate `JWT_SECRET`, `NEXTAUTH_SECRET`, and `BOOTSTRAP_SECRET` using your deployment platform’s secret management.
- The API and UI containers run as non-root users.
- Both containers define health checks.
- The API image is built with Java 21 to match the application runtime.
- The UI image is built with Node 22 to satisfy the UI package engine requirement of Node `>=20.9.0`.

## Local non-Docker development

API:

```bash
cd api
./gradlew bootRun
```

UI:

```bash
cd ui
npm install
npm run dev -- --port 3004
```
