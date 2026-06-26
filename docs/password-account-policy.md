# Password and Account Policy

This document describes the Auth platform's self-service account, password reset, email verification, and password policy behavior.

## Password policy settings

The API stores policy values in `auth_settings` and creates defaults automatically:

| Setting | Default | Purpose |
| --- | --- | --- |
| `password_min_length` | `10` | Minimum accepted password length. |
| `password_max_length` | `100` | Maximum accepted password length. |
| `password_require_uppercase` | `true` | Require uppercase letters. |
| `password_require_lowercase` | `true` | Require lowercase letters. |
| `password_require_digit` | `true` | Require digits. |
| `password_require_special` | `true` | Require configured special characters. |
| `password_special_characters` | `@#$%^&+=` | Characters accepted for the special-character rule. |
| `password_block_user_info` | `true` | Reject passwords containing obvious name/email parts. |
| `password_expiry_days` | `0` | Marks passwords stale after N days; `0` disables expiry. |
| `password_update_required_enabled` | `false` | Enables the required-password-update flag for admin reset/expiry workflows. |
| `password_compromised_check_enabled` | `false` | Checks new passwords against the Have I Been Pwned range API. |
| `password_compromised_check_strict` | `false` | Rejects updates if the compromise check is unavailable. |
| `password_reset_token_ttl_minutes` | `30` | Password reset link lifetime. |
| `email_verification_token_ttl_minutes` | `1440` | Email verification link lifetime. |

## Forgot/reset password

`POST /api/v1/auth/forgot-password` accepts an email and always returns a neutral response. If the account exists, the API stores a hashed token in `password_reset_tokens` and emails `/auth/reset-password?token=...`.

`POST /api/v1/auth/reset-password` validates the token, applies the configured password policy, updates the password hash, clears the required-update flag, and marks the token consumed.

## Email verification

`POST /api/v1/auth/email-verification` sends a verification link for the authenticated user when their email is not already verified. `POST /api/v1/auth/verify-email` validates the token stored in `email_verification_tokens` and stamps `emailVerifiedAt`.

Admin-created users can be marked already verified by sending `emailVerified: true` in the create-user payload.

## Required password updates and expiry

Admin password resets can pass `requireChange: true`. Password expiry is evaluated at login. If `password_expiry_days` is greater than zero and the user's `passwordChangedAt` is older than that threshold, the API marks `passwordUpdateRequired` on the user response.

The current implementation surfaces the flag to the UI/account console. When `password_update_required_enabled` is `true`, OAuth application authorization is blocked until the user changes their password through the account console or change-password flow.

## Self-service account console

Authenticated users can call:

- `GET /api/v1/account/me`
- `PATCH /api/v1/account/me`
- `POST /api/v1/auth/change-password`
- `POST /api/v1/auth/email-verification`

The UI exposes these through `/account`.
