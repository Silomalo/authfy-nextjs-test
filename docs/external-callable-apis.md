# External Callable APIs

This document lists every Auth API surface an external application can call, how to authenticate, and the response shape to expect.

## Base URLs

Local defaults:

```text
Auth API: http://localhost:8081
Auth UI:  http://localhost:3000
```

Versioned API paths are under:

```text
/api/v1
```

## Required external API security headers

All protected external data endpoints under `/api/v1/external/**` require **both**:

```http
Authorization: Bearer <app-signed-user-access-token>
X-App-Public-Key: -----BEGIN PUBLIC KEY-----\nMIIB...\n-----END PUBLIC KEY-----
```

The public key may be sent as PEM with escaped newlines (`\n`) or as the base64 public-key body.

The API enforces these checks before returning data:

1. `Authorization` bearer token is present.
2. `X-App-Public-Key` is present.
3. Public key belongs to an active application.
4. Token is an app-signed `access` token, not an internal UI token.
5. Token signature verifies with the application's key material.
6. Token `public_key_fingerprint` matches the public key fingerprint.
7. Token `application_id` matches the application resolved from `X-App-Public-Key` (when present).
8. Token subject user exists and is active.
9. Token `company_id` resolves to an active company that the user is an active member of.
10. The resolved company is subscribed to the application (all-company or category-based access).

The application public key is not a secret. It identifies the calling app, but it is accepted only together with a valid app-signed user token.

## Pagination

Paged endpoints accept Spring pageable query parameters:

| Parameter | Example | Notes |
| --- | --- | --- |
| `page` | `0` | Zero-based page number. |
| `size` | `50` | Page size. |
| `sort` | `name,asc` | Spring sort expression. Can be repeated. |
| `search` | `finance` | Supported where noted. |

Paged response shape:

```json
{
  "content": [],
  "pageable": {},
  "totalElements": 0,
  "totalPages": 0,
  "size": 50,
  "number": 0,
  "first": true,
  "last": true,
  "empty": true
}
```

## OAuth/OIDC login APIs

### Get OIDC discovery metadata

```http
GET /.well-known/openid-configuration
```

Auth: public.

Response:

```json
{
  "issuer": "http://localhost:8081",
  "authorization_endpoint": "http://localhost:3000/oauth/authorize",
  "token_endpoint": "http://localhost:8081/api/v1/oauth/token",
  "userinfo_endpoint": "http://localhost:8081/api/v1/oauth/userinfo",
  "jwks_uri": "http://localhost:8081/api/v1/oauth/jwks",
  "revocation_endpoint": "http://localhost:8081/api/v1/oauth/revoke",
  "end_session_endpoint": "http://localhost:3000/oauth/logout",
  "response_types_supported": ["code"],
  "grant_types_supported": ["authorization_code", "refresh_token"],
  "subject_types_supported": ["public"],
  "id_token_signing_alg_values_supported": ["RS256"],
  "code_challenge_methods_supported": ["S256"],
  "scopes_supported": ["openid", "profile", "email"],
  "claims_supported": ["sub", "aud", "azp", "nonce", "auth_time", "email", "name", "company_id", "app_id"]
}
```

### Get public keys as JWKS

```http
GET /api/v1/oauth/jwks?client_id=hrm
```

Auth: public.

Response:

```json
{
  "keys": [
    {
      "kty": "RSA",
      "use": "sig",
      "alg": "RS256",
      "kid": "app-public-key-fingerprint",
      "n": "base64url-modulus",
      "e": "AQAB",
      "application_id": "application-uuid",
      "app_id": "hrm"
    }
  ]
}
```

Notes:

- `kid` matches the JWT header `kid`.
- `kid` also matches the token claim `public_key_fingerprint`.
- External apps can cache this response, but should refresh it after key rotation.
- Omit `client_id` to receive keys for all active applications.

### Start Authorization Code + PKCE login

Browser redirect to the Auth UI:

```http
GET /oauth/authorize?response_type=code&client_id=hrm&redirect_uri=https%3A%2F%2Fhrm.example.com%2Fauth%2Fcallback&scope=openid%20profile%20email&state=<state>&nonce=<nonce>&code_challenge=<challenge>&code_challenge_method=S256
```

Auth: browser user session; unauthenticated users are redirected to `/auth/login` and returned to the authorization request after login.

The external app owns its launch URL and base URL. Auth resolves the application from `client_id`, validates `redirect_uri` against the **application's** Allowed URLs, then checks the PKCE challenge. The user's company is resolved from the user's active memberships that are subscribed to the requested application.

Successful redirect back to the external app:

```http
HTTP/1.1 302 Found
Location: https://hrm.example.com/auth/callback?code=<authorization-code>&state=<state>
```

Denied/error redirect:

```http
HTTP/1.1 302 Found
Location: https://hrm.example.com/auth/callback?error=access_denied&error_description=The%20user%20denied%20the%20authorization%20request&state=<state>
```

### Exchange authorization code for tokens

```http
POST /api/v1/oauth/token
Content-Type: application/x-www-form-urlencoded
X-App-Public-Key: <app-public-key>

grant_type=authorization_code&client_id=hrm&redirect_uri=https%3A%2F%2Fhrm.example.com%2Fauth%2Fcallback&code=<authorization-code>&code_verifier=<pkce-code-verifier>
```

Auth: public server-to-server endpoint. The authorization code, PKCE verifier, and matching app public key are the proof.

Response:

```json
{
  "access_token": "eyJhbGciOiJSUzI1NiIsImtpZCI6...",
  "id_token": "eyJhbGciOiJSUzI1NiIsImtpZCI6...",
  "refresh_token": "opaque-refresh-token",
  "token_type": "Bearer",
  "expires_in": 900,
  "scope": "openid profile email"
}
```

The `access_token`, `id_token`, and `refresh_token` values are returned with a lightweight `cvr1` AES-GCM cover derived from the application public key supplied in `X-App-Public-Key`. External app backends must uncover those values with the same public key before JWT verification/use. After uncovering, the `access_token` and `id_token` are standard RS256 JWTs signed with the application's private key.

### Rotate refresh token

```http
POST /api/v1/oauth/token
Content-Type: application/x-www-form-urlencoded
X-App-Public-Key: <app-public-key>

grant_type=refresh_token&client_id=hrm&refresh_token=<refresh-token>
```

Response shape is the same as authorization-code exchange; returned token fields are `cvr1` covered and must be uncovered by the external app backend before use.

### Revoke refresh token

```http
POST /api/v1/oauth/revoke
Content-Type: application/x-www-form-urlencoded
X-App-Public-Key: <app-public-key>

token=<refresh-token>&token_type_hint=refresh_token&client_id=hrm
```

Auth: public server-to-server endpoint. External apps call this during logout before clearing local cookies/session.

### Global Authy SSO logout

```http
GET /oauth/logout?post_logout_redirect_uri=https%3A%2F%2Fhrm.example.com&client_id=hrm&state=<state>
```

Auth: browser endpoint on the Auth UI. Auth validates `post_logout_redirect_uri` against the application's Allowed URLs through `GET /api/v1/oauth/logout`, clears the Auth UI session, and redirects back to the external app. Either `client_id` or `app_key_fingerprint` may be used to identify the application.

### Get user info

```http
GET /api/v1/oauth/userinfo
Authorization: Bearer <app-signed-user-access-token>
```

Auth: bearer app access token with `openid` scope.

Response:

```json
{
  "sub": "user-uuid",
  "email": "member@example.com",
  "name": "Company Member",
  "company_id": "company-uuid",
  "company_slug": "acme",
  "app_id": "hrm"
}
```

## External company/user/category/app APIs

All endpoints in this section require both:

```http
Authorization: Bearer <app-signed-user-access-token>
X-App-Public-Key: <app-public-key>
```

The user's company is taken from the bearer token's `company_id` claim.

### Get current company

```http
GET /api/v1/external/company
Authorization: Bearer <app-signed-user-access-token>
X-App-Public-Key: <app-public-key>
```

Response:

```json
{
  "id": "company-uuid",
  "name": "Acme Company",
  "slug": "acme",
  "status": "ACTIVE"
}
```

### Get all users in the user's company

```http
GET /api/v1/external/users?page=0&size=50&search=member
Authorization: Bearer <app-signed-user-access-token>
X-App-Public-Key: <app-public-key>
```

Returns active company memberships for the company resolved from the bearer token.

Response:

```json
{
  "content": [
    {
      "id": "membership-uuid",
      "userId": "user-uuid",
      "email": "member@example.com",
      "name": "Company Member",
      "systemRole": "USER",
      "userStatus": "ACTIVE",
      "role": "MEMBER",
      "membershipStatus": "ACTIVE",
      "categories": [
        {
          "id": "category-uuid",
          "companyId": "company-uuid",
          "name": "Finance",
          "slug": "finance",
          "description": "Finance team",
          "status": "ACTIVE"
        }
      ]
    }
  ],
  "totalElements": 1,
  "totalPages": 1,
  "size": 50,
  "number": 0,
  "first": true,
  "last": true,
  "empty": false
}
```

### Get company categories

```http
GET /api/v1/external/categories?page=0&size=50&search=finance
Authorization: Bearer <app-signed-user-access-token>
X-App-Public-Key: <app-public-key>
```

Response item shape:

```json
{
  "id": "category-uuid",
  "companyId": "company-uuid",
  "name": "Finance",
  "slug": "finance",
  "description": "Finance team",
  "status": "ACTIVE"
}
```

### Get users in a category

```http
GET /api/v1/external/categories/{categoryId}/users?page=0&size=50&search=member
Authorization: Bearer <app-signed-user-access-token>
X-App-Public-Key: <app-public-key>
```

| Parameter | Type | Notes |
| --- | --- | --- |
| `categoryId` | UUID | Company category UUID. Must belong to the token's company. |

### Get applications available to the company

```http
GET /api/v1/external/applications?page=0&size=50&search=hrm
Authorization: Bearer <app-signed-user-access-token>
X-App-Public-Key: <app-public-key>
```

Response:

```json
{
  "content": [
    {
      "id": "company-application-or-application-uuid",
      "companyId": "company-uuid",
      "companyName": "Acme Company",
      "applicationId": "application-uuid",
      "applicationName": "HRM",
      "status": "ACTIVE",
      "startsAt": null,
      "expiresAt": null,
      "allCompany": true,
      "categories": []
    }
  ]
}
```

### Get users subscribed to a specific application

```http
GET /api/v1/external/applications/{applicationId}/users?page=0&size=50&search=member
Authorization: Bearer <app-signed-user-access-token>
X-App-Public-Key: <app-public-key>
```

| Parameter | Type | Notes |
| --- | --- | --- |
| `applicationId` | UUID | Application UUID. |

Returns active users in the token's company who can access the requested application through either:

- all-company application access, or
- category-based application access.

## Common error responses

Spring may return a standard error body. Typical statuses:

| Status | Meaning |
| --- | --- |
| `400` | Missing/invalid `X-App-Public-Key`, invalid UUID, invalid request body, or malformed redirect URI. |
| `401` | Missing/invalid bearer token, expired token, invalid authorization code, invalid refresh token. |
| `403` | Token is not app-signed, token fingerprint does not match the public key, user is inactive, user is not a company member, or company/app access is denied. |
| `404` | Company, user, category, or application not found. |

Example:

```json
{
  "timestamp": "2026-05-31T12:00:00Z",
  "status": 403,
  "error": "Forbidden",
  "message": "Token key fingerprint does not match the public key",
  "path": "/api/v1/external/users"
}
```
