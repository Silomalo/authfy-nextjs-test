# Refresh Token

Refresh tokens are intentionally simple in this project. There are only two lifetime settings to control user tokens:

| Setting | Default | Controls |
| --- | --- | --- |
| `access_token_ttl_seconds` | `900` / 15 minutes | How long each access token or OAuth ID token is valid. |
| `refresh_token_ttl_seconds` | `1209600` / 14 days | How long each refresh token is valid. |

Both settings are defined in `api/src/main/java/com/sso/auth/domain/SettingService.java` and stored in the `auth_settings` table.

## Simple rule

1. The user signs in and receives an access token plus a refresh token.
2. The access token is used for API calls until it expires after `access_token_ttl_seconds`.
3. Before or after the access token expires, the app sends the refresh token to the refresh endpoint.
4. If the refresh token is still valid, the API revokes that refresh token and returns a new access token plus a new refresh token.
5. The new access token again lasts for `access_token_ttl_seconds`.
6. The new refresh token again lasts for `refresh_token_ttl_seconds`.
7. If the refresh token expires or is revoked, the user must sign in again.

This means refresh tokens are **rotated**: each refresh token is single-use. The app must replace the old refresh token with the new refresh token returned by the API.

## Reuse detection (refresh-token family)

Each refresh token is part of a **family**. The first refresh token issued at login or at authorization-code exchange starts a new family. Every subsequent refresh inherits the family of the token it replaces. The API tracks:

- `family_id` of each token,
- `parent_token_hash` of the token it replaced,
- `replaced_by_token_hash` once it has been rotated.

If an already-rotated (revoked-with-replacement) refresh token is presented again, the API treats this as a sign of token theft. It revokes **every** refresh token in that family, including the currently active one, and returns `invalid_grant`. The user must sign in again.

This happens automatically; external apps do not need to do anything beyond replacing the refresh token after each call.

## Application public-key gate

For `/api/v1/oauth/token` and `/api/v1/oauth/revoke` the API requires the **application** public key as a per-app gate. The external app sends it on every call:

```http
X-App-Public-Key: <app-public-key>
```

The server validates the key's fingerprint against the application stored on the authorization code or refresh token. Mismatch returns `401 invalid_client`. The public key is rotatable from the application keys admin screen, so a leak can be revoked by rotation.

The public key is **not** a substitute for the JWT signature. The signature is the actual proof of authenticity. The public key gates the per-app entrance only.

## Important behavior

`refresh_token_ttl_seconds` controls the lifetime of the current refresh token.

Example with the default `1209600` seconds / 14 days:

- User signs in on day 1.
- The returned refresh token expires 14 days later.
- If the app refreshes on day 5, the API revokes the day-1 refresh token and returns a new refresh token.
- That new refresh token expires 14 days after day 5.

So an active user can stay signed in as long as the app keeps refreshing before the current refresh token expires. To make sessions shorter, reduce `refresh_token_ttl_seconds`.

## Main Auth UI refresh endpoint

The main Auth UI uses the internal auth refresh endpoint. Internal tokens do not include an application or company.

```http
POST /api/v1/auth/refresh
Content-Type: application/json

{
  "refreshToken": "<refresh-token>"
}
```

Successful response:

```json
{
  "accessToken": "<new-access-token>",
  "refreshToken": "<new-refresh-token>",
  "tokenType": "Bearer",
  "expiresInSeconds": 900,
  "user": {
    "id": "<user-id>",
    "email": "user@example.com",
    "name": "User Name"
  }
}
```

The main UI should:

1. Store the refresh token only in the encrypted server/session layer.
2. Track `expiresInSeconds` for the access token.
3. Call `/api/v1/auth/refresh` when the access token expires.
4. Replace both tokens with the response values.
5. Send the user to login if refresh fails.

### How the main UI implements this

Because refresh tokens are single-use, the refresh must happen in exactly one
place that can rewrite the session cookie. In the main UI that place is the
proxy (`ui/proxy.ts`, Node.js runtime):

1. Tokens live in the encrypted next-auth session cookie (JWE). The shared
   encode/decode/refresh helpers are in `ui/lib/session-core.ts`.
2. On every matched request, the proxy decrypts the cookie. When the access
   token is within 60 seconds of expiry (or already expired), it calls
   `/api/v1/auth/refresh`, re-encrypts the session with the new tokens, sets
   the new cookie on the response, **and** forwards the rewritten cookie to
   the current request so server components, server actions, and route
   handlers immediately see the fresh access token.
3. Each successful refresh rolls the session JWE `exp` forward by
   `AUTH_MAX_AGE` seconds (default 3600). `AUTH_MAX_AGE` is therefore an
   *idle window*: the session survives as long as the user comes back before
   `AUTH_MAX_AGE` passes since the last refresh and the refresh token is
   still valid.
4. The next-auth `jwt` callback never refreshes. It often runs where cookies
   cannot be written (server components, server actions); refreshing there
   would consume the single-use refresh token without persisting its
   replacement, and the replay on the next request would revoke the whole
   token family. When the proxy could not refresh, the callback only marks
   the session `TokenExpired` (keeping the tokens so a later request can
   retry), and `AuthGuard` sends the user to login.
5. `SessionProvider` polls `/api/auth/session` every 4 minutes (below the
   15-minute access TTL), so an open idle tab keeps hitting the proxy and the
   session keeps rolling. The proxy skips the other `/api/auth/*` endpoints
   and `/auth/*` pages so it never races a sign-in or sign-out cookie write.
6. Concurrent requests near expiry share a single rotation: refreshes are
   deduplicated per refresh token, and a successful rotation is reused for
   30 seconds so requests that left the browser with the old cookie do not
   trip the reuse detection. (This cache is per server process; multi-instance
   deployments without sticky sessions can still race in rare cases.)

## External OAuth app refresh endpoint

External apps using OAuth2/OIDC refresh through the OAuth token endpoint.

```http
POST /api/v1/oauth/token
Content-Type: application/x-www-form-urlencoded
X-App-Public-Key: <app-public-key>

grant_type=refresh_token&
client_id=<auth-app-id>&
refresh_token=<refresh-token>
```

Successful response:

```json
{
  "access_token": "<new-access-token>",
  "id_token": "<new-id-token>",
  "refresh_token": "<new-refresh-token>",
  "token_type": "Bearer",
  "expires_in": 900,
  "scope": "openid profile email"
}
```

The external app should:

1. Store tokens in HTTP-only secure cookies or server-side session storage.
2. Use `access_token` for API calls.
3. Use `expires_in` to know when the access token expires.
4. Call `/api/v1/oauth/token` with `grant_type=refresh_token` when the access token expires or is close to expiring.
5. Replace the old access token, ID token, and refresh token with the new response values.
6. Send the user through `/oauth/authorize` again if refresh fails with `invalid_grant` or an unauthorized response.

### How the support app implements this

The support console (`support/`) is the reference external app. It stores the
tokens in an encrypted HTTP-only session cookie (valid 14 days, matching the
refresh-token TTL) plus a readable `expiresAt` cookie, and refreshes through
three cooperating layers:

1. **Proxy redirect for page loads** (`support/proxy.ts`): GET navigations
   whose access token expires within 60 seconds are redirected through
   `/api/authy/refresh?return_to=…`, which rotates the tokens, stores the new
   cookies, and redirects back. Non-GET requests (server actions, form
   submissions) pass through untouched so their bodies are not lost.
2. **Refresh-on-expired session endpoint**
   (`support/app/api/authy/session/route.ts`): when the stored access token
   is expired but a refresh token is present, the endpoint rotates the tokens
   itself, sets the new cookies on its response, and reports the refreshed
   session. Clients only see `authenticated: false` when the rotation
   actually failed, in which case the auth cookies are cleared.
3. **Proactive client timer** (`support/lib/authy/AuthyProvider.tsx`): while
   a session is active, the provider schedules a `POST /api/authy/refresh`
   roughly 60 seconds before `expiresAt` and reloads the session afterwards,
   so an open tab never reaches expiry in the first place. `POST` failures
   return JSON with status 401 (no redirect) and clear the auth cookies.

All three layers go through a single-flight wrapper
(`refreshTokensOnce` in `support/lib/authy/auth-api.server.ts`): concurrent
rotations of the same refresh token share one request, and a successful
rotation is reused for 30 seconds so a request that left the browser with the
old cookie does not trigger the family-revoking reuse detection. (The cache is
per server process; multi-instance deployments without sticky sessions can
still race in rare cases.)

## Logout and revocation

External OAuth apps should revoke the current refresh token during logout:

```http
POST /api/v1/oauth/revoke
Content-Type: application/x-www-form-urlencoded
X-App-Public-Key: <app-public-key>

token=<refresh-token>&
token_type_hint=refresh_token&
client_id=<auth-app-id>
```

After logout, the app should also clear its local cookies/session.

## Main UI flow

```mermaid
sequenceDiagram
    participant User
    participant UI as Main Auth UI
    participant API as Auth API

    User->>UI: Sign in
    UI->>API: POST /api/v1/auth/login
    API-->>UI: accessToken + refreshToken + expiresInSeconds
    UI->>UI: Store refresh token in encrypted session
    UI->>API: Call APIs with accessToken

    Note over UI: access_token_ttl_seconds passes

    UI->>API: POST /api/v1/auth/refresh
    API->>API: Validate refresh token expiry/revocation
    API->>API: Revoke old refresh token
    API-->>UI: New accessToken + new refreshToken
    UI->>UI: Replace stored tokens
    UI->>API: Continue API calls with new accessToken

    Note over UI,API: If refresh fails, clear session and show login
```

## External OAuth app flow

```mermaid
sequenceDiagram
    participant User
    participant App as External App
    participant AuthUI as Auth UI
    participant API as Auth API

    User->>App: Open protected page
    App->>AuthUI: Redirect to /oauth/authorize (client_id = AUTH_APP_ID)
    AuthUI->>API: Validate authorization request (resolves application)
    AuthUI->>AuthUI: User logs in if needed
    API->>API: Resolve user's company (membership subscribed to app)
    AuthUI-->>App: Redirect back with authorization code
    App->>API: POST /api/v1/oauth/token (code + PKCE + X-App-Public-Key)
    API-->>App: access_token + id_token + refresh_token + expires_in
    App->>App: Store tokens in HTTP-only cookie or server session
    App->>API: Call protected APIs with access_token + X-App-Public-Key

    Note over App: access_token_ttl_seconds passes

    App->>API: POST /api/v1/oauth/token grant_type=refresh_token (X-App-Public-Key)
    API->>API: Validate refresh token + family + client + app public key
    API->>API: Revoke old refresh token, link replacement
    API-->>App: New access_token + id_token + refresh_token
    App->>App: Replace stored tokens
    App->>API: Continue API calls with new access_token

    Note over App,API: If a rotated token is replayed,\nthe entire refresh-token family is revoked.
    Note over App,API: If refresh fails, start /oauth/authorize again.
```

## Choosing the values

For simple control, tune only these two values:

| Desired behavior | Suggested setting change |
| --- | --- |
| Access tokens should expire faster | Lower `access_token_ttl_seconds`. |
| Users should need to re-login sooner when inactive | Lower `refresh_token_ttl_seconds`. |
| Users should stay signed in longer while active | Increase `refresh_token_ttl_seconds`. |

Recommended starting values:

| Environment | `access_token_ttl_seconds` | `refresh_token_ttl_seconds` |
| --- | --- | --- |
| Local/dev | `900` | `1209600` |
| Production workforce app | `900` | `28800` / 8 hours or `86400` / 1 day |
| Production consumer-style app | `900` | `604800` / 7 days or `1209600` / 14 days |

Keep `access_token_ttl_seconds` short because access tokens are bearer tokens. Use `refresh_token_ttl_seconds` as the main control for how long a user can continue a session without signing in again.
