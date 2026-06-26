# Full OAuth2/OIDC Authorization Code + PKCE

This document describes the Auth platform's OAuth2/OIDC flow after the move to per-application keys and per-application allowed URLs.

## High-level architecture

- Auth UI runs on Next.js (default `http://localhost:3000`) and hosts the browser-facing endpoints (`/oauth/authorize`, `/oauth/logout`).
- Auth API runs on Spring Boot (default `http://localhost:8081`) and hosts the server-to-server endpoints (`/api/v1/oauth/token`, `/api/v1/oauth/revoke`, `/api/v1/oauth/userinfo`, `/api/v1/oauth/jwks`).
- Each registered **Application** owns its own RSA-2048 signing key pair, its own OAuth `client_id` (the application's `app_id`), and its own list of allowed redirect URLs.
- Each **Company** can subscribe to applications either company-wide or through category-based access.
- A **User** can be a member of multiple companies.

## Core goals

1. External apps prove their identity with their **App public key** (sent as `X-App-Public-Key`) plus a matching `client_id`.
2. JWT access and ID tokens are signed with the application's private key. External apps verify with the published public key (or via JWKS).
3. The **user's company** is resolved server-side from the user's active company memberships at authorization time. The browser is never trusted to declare which company is being used.
4. Authorization succeeds only if the user is an active member of a company that is subscribed to the application.

## Application key model

Each application stores:

| Column | Purpose |
| --- | --- |
| `app_id` | Stable, admin-defined identifier; used as OAuth `client_id` and as `AUTH_APP_ID` in external-app `.env`. Unique. |
| `private_key_pem` | RSA-2048 private key in PKCS#8 PEM. Server-side only. |
| `public_key_pem` | RSA-2048 public key in X.509 PEM. Shared with external apps. |
| `public_key_fingerprint` | Base64url SHA-256 of the X.509 public-key encoding. Used as JWT `kid` and as the token claim `public_key_fingerprint`. |
| `keys_updated_at` | Timestamp of the last key rotation. |
| `allowed_urls` | Newline/comma/whitespace-separated list of allowed origins for `redirect_uri` and `post_logout_redirect_uri`. |

Keys can be rotated from the admin Applications screen:

- **Republish public key** rebuilds the public key from the existing private key (no signature change).
- **Regenerate key pair** issues a new private+public pair. Existing tokens signed with the old key will fail verification.

The JWT header `kid` always equals the application's current `public_key_fingerprint`. The `kid` value is also asserted on every external API call.

## Endpoints

### Browser endpoints (Auth UI, port 3000)

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/oauth/authorize` | Validate request, render consent or auto-approve, issue authorization code. |
| `GET` | `/oauth/logout` | Validate post-logout redirect, clear Auth UI session, redirect back. |

### API endpoints (Auth API, port 8081)

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/v1/oauth/token` | Exchange authorization code or rotate refresh token. |
| `POST` | `/api/v1/oauth/revoke` | Revoke a refresh token. |
| `GET` | `/api/v1/oauth/userinfo` | OIDC userinfo for the bearer token. |
| `GET` | `/api/v1/oauth/jwks` | JWKS for one or all applications. |
| `GET` | `/.well-known/openid-configuration` | OIDC discovery. |
| `GET` | `/.well-known/jwks.json` | Alias for JWKS. |

## Complete authorization flow

1. The external app initiates SSO by redirecting the browser to `GET /oauth/authorize` with PKCE and `client_id = AUTH_APP_ID`.
2. Auth UI calls Auth API to validate the request: the application is resolved from `client_id`, `redirect_uri` is matched against the application's allowed URLs, and PKCE is checked.
3. If the user is not signed in, the browser is sent to `/auth/login` and returned to `/oauth/authorize` after login.
4. Auth API resolves the user's eligible **companies** by looking up the user's active memberships that grant access to the requested application (all-company or category-based). If multiple companies match, the Auth UI asks the user to choose the company workspace before continuing.
5. If the application requires consent, or if company selection is needed, the consent screen is shown; otherwise the request is auto-approved.
6. Auth API issues an authorization code bound to the user, the company, the application, the PKCE challenge, the redirect URI, the scope, and the nonce.
7. The browser is redirected back to the external app with `code` and `state`.
8. The external app calls `POST /api/v1/oauth/token` with the code, PKCE verifier, `client_id`, and `X-App-Public-Key`. Auth API verifies the code, the PKCE verifier, the redirect URI, the client id, and the public key fingerprint, then issues an access token, an ID token, and a refresh token.
9. Subsequent calls to `/api/v1/external/**` send `Authorization: Bearer <access_token>` and `X-App-Public-Key: <app-public-key>`.

## Authorization request

```http
GET /oauth/authorize?
  response_type=code&
  client_id=hrm&
  redirect_uri=https%3A%2F%2Fhrm.example.com%2Fauth%2Fcallback&
  scope=openid%20profile%20email&
  state=<state>&
  nonce=<nonce>&
  code_challenge=<S256-challenge>&
  code_challenge_method=S256
```

Notes:

- `client_id` must equal the application's `app_id`.
- `redirect_uri` must be allowed by the application's `allowed_urls` (same origin, matching path prefix).
- `code_challenge_method` must be `S256` whenever the application requires PKCE (default).
- The browser is not trusted to declare arbitrary company access. When the signed-in user has multiple eligible subscribed companies, the Auth UI adds the selected `company_id` back to the authorization request, and the API validates that the selected company is one of the user's eligible memberships.

## Access checks before authorization is granted

Performed by Auth API in this order:

1. `response_type=code`.
2. Application exists and is `ACTIVE`.
3. `redirect_uri` is allowed for the application.
4. Requested scopes are a subset of the application's allowed scopes and contain `openid`.
5. PKCE challenge is present and `S256` when the application requires PKCE.
6. The user is `ACTIVE` and not locked.
7. At least one of the user's active company memberships is subscribed to the application. If multiple companies match, `company_id` must identify one of those active subscribed companies.

Failures redirect back to the external app with `error=access_denied` and an `error_description`, except invalid pre-flight requests, which render the Auth UI error page.

## Authorization code issuance

The authorization code is a 32-byte random URL-safe token. The hash is stored with:

- `user_id`
- `company_id` (resolved from the user)
- `application_id`
- `code_challenge` and `code_challenge_method`
- `redirect_uri`
- `scope`
- `nonce`
- `expires_at` (5 minutes)

Codes are single-use; `consumed_at` is stamped at exchange time.

## Token exchange

```http
POST /api/v1/oauth/token
Content-Type: application/x-www-form-urlencoded
X-App-Public-Key: <app-public-key>

grant_type=authorization_code&
client_id=hrm&
redirect_uri=https%3A%2F%2Fhrm.example.com%2Fauth%2Fcallback&
code=<code>&
code_verifier=<pkce-verifier>
```

Validation:

- Code exists, is unconsumed, and not expired.
- `client_id` matches the code's application `app_id`.
- `X-App-Public-Key` fingerprint matches the application's stored fingerprint.
- `redirect_uri` matches the code's stored URI.
- PKCE verifier hashes to the stored challenge.
- The user is still active and still has access to the application through their company.

Successful response:

```json
{
  "access_token": "<RS256 JWT>",
  "id_token": "<RS256 JWT>",
  "refresh_token": "<opaque>",
  "token_type": "Bearer",
  "expires_in": 900,
  "scope": "openid profile email"
}
```

## Refresh-token rotation

```http
POST /api/v1/oauth/token
Content-Type: application/x-www-form-urlencoded
X-App-Public-Key: <app-public-key>

grant_type=refresh_token&
client_id=hrm&
refresh_token=<refresh-token>
```

Each refresh rotates the refresh token: the old token is marked revoked with a pointer to its replacement. Replaying a rotated refresh token revokes the entire refresh-token family. See [refresh-token.md](./refresh-token.md) for the full contract.

## Token endpoint app-key gate

Every call to `/api/v1/oauth/token` and `/api/v1/oauth/revoke` must carry `X-App-Public-Key`. The fingerprint is checked against the application stored on the authorization code or refresh token. Mismatch returns `401 invalid_client`. The public key is rotatable; the JWT signature itself remains the proof of authenticity.

## Token claims

### Access token

| Claim | Description |
| --- | --- |
| `iss` | Auth API issuer URL. |
| `sub` | User UUID. |
| `aud` / `azp` / `client_id` | Application's `app_id`. |
| `application_id` | Application UUID. |
| `app_id` | Application's `app_id`. |
| `company_id` | Resolved company UUID. |
| `company_slug` | Resolved company slug. |
| `email`, `name`, `system_role` | Standard user identity. |
| `scope` | Granted scopes. |
| `token_type` | `access`. |
| `public_key_fingerprint` | Application public-key fingerprint. Equals the JWT `kid`. |
| `iat`, `nbf`, `exp`, `jti` | Standard JWT timestamps and identifier. |

### ID token

Same base claims as the access token, plus:

| Claim | Description |
| --- | --- |
| `token_type` | `id`. |
| `auth_time` | Epoch seconds when the user authenticated. |
| `nonce` | Mirror of the authorization-request `nonce` when present. |

## External API calls

External APIs under `/api/v1/external/**` require:

```http
Authorization: Bearer <app-signed-user-access-token>
X-App-Public-Key: <app-public-key>
```

The Auth API:

1. Resolves the application from `X-App-Public-Key`.
2. Verifies the JWT signature with that application's public key.
3. Confirms the JWT `public_key_fingerprint` matches the application's fingerprint.
4. Confirms the JWT `application_id` (when present) matches the application.
5. Loads the company from the JWT `company_id` claim and confirms the user is an active member.
6. Confirms the company is still subscribed to the application.

See [external-callable-apis.md](./external-callable-apis.md) for the detailed endpoint contract.

## SSO logout

Browser-facing endpoint:

```http
GET /oauth/logout?
  post_logout_redirect_uri=https%3A%2F%2Fhrm.example.com&
  client_id=hrm&
  state=<state>
```

Either `client_id` or `app_key_fingerprint` may be used to identify the application. `post_logout_redirect_uri` is validated against the application's allowed URLs.

External apps should also call `POST /api/v1/oauth/revoke` for the current refresh token before clearing local cookies.

## Token lifetime and session policy

Defaults are read from `auth_settings`:

| Setting | Default |
| --- | --- |
| `access_token_ttl_seconds` | `900` (15 min) |
| `refresh_token_ttl_seconds` | `1209600` (14 days) |

Refresh-token rotation, family revocation, and recommended values are documented in [refresh-token.md](./refresh-token.md).

## Admin configuration

### Application fields

| Field | Notes |
| --- | --- |
| `name` | Display name. |
| `app_id` | Unique OAuth `client_id` and `AUTH_APP_ID`. Lowercase letters, digits, hyphen, or underscore; 2-63 characters. |
| `description` | Free text. |
| `appUrl` | Optional dashboard launch URL. It is not used for OAuth redirect validation. |
| `requirePkce` | Defaults to `true`. |
| `consentRequired` | Defaults to `false`. |
| Allowed URLs | Managed from the Applications table actions menu. Per-application allowlist for `redirect_uri` and `post_logout_redirect_uri`. |
| Public/Private keys | Managed from the Applications table actions menu. Auto-generated on first save; rotatable. |

### Company and user assignments

Companies subscribe to applications either company-wide or via category memberships. The OAuth flow uses these subscriptions (combined with the user's active company membership) to derive the company at authorization time and to enforce access on every call to `/api/v1/external/**`.

## Environment variables

External app `.env`:

```env
AUTH_API_URL=http://localhost:8081
AUTH_VIEW_URL=http://localhost:3000
APP_URL=http://localhost:3005
AUTH_APP_ID=hrm
APP_PUBLIC_KEY="-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----"
```

`AUTH_APP_ID` is the OAuth `client_id` (the application's `app_id`). `APP_PUBLIC_KEY` is the application public key copied from the Auth admin Applications screen.

## External application checklist

1. Register the application in Auth admin and copy the App ID and public key.
2. Configure `AUTH_APP_ID` and `APP_PUBLIC_KEY` in the external app's `.env`.
3. Add the external app's callback origin (e.g. `http://localhost:3005`) to the application's allowed URLs.
4. Subscribe the company (or assign a category) to the application from the company admin screen.
5. Add the user to the company.
6. Implement PKCE-based redirect to `/oauth/authorize`, the callback handler that exchanges the code, and the refresh-token rotation flow.
7. Verify access tokens with `APP_PUBLIC_KEY` (or via JWKS) before trusting their claims.

## Security notes

- The application private key never leaves the Auth API.
- The application public key is not a secret, but it is administratively rotatable, so a leak can be revoked.
- The JWT signature is the actual proof of authenticity. The `X-App-Public-Key` header gates the per-app entrance only.
- Refresh tokens are rotated on every use; replay revokes the family.
- Authorization codes are single-use and short-lived (5 minutes).
- Redirect URIs and post-logout redirect URIs are restricted to the application's allowed list.

## Implementation map

| Concern | Source |
| --- | --- |
| Application entity & keys | `api/src/main/java/com/sso/auth/persistence/entities/Application.java`, `domain/AppKeyService.java` |
| Authorization & token flow | `api/src/main/java/com/sso/auth/domain/OAuthService.java` |
| External API access | `api/src/main/java/com/sso/auth/domain/ExternalAppService.java` |
| Bearer token verification | `api/src/main/java/com/sso/auth/security/BearerTokenFilter.java`, `security/JwtService.java` |
| Admin endpoints | `api/src/main/java/com/sso/auth/controllers/AdminController.java`, `domain/AdminService.java` |
| Auth UI consent screen | `ui/app/oauth/authorize/_components/OAuthConsentScreen.tsx` |
| Application admin UI | `ui/app/admin/applications/**` |
| External-app support/reference implementation | `support/**` |
