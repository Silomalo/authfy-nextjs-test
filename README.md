# authfy test app (Next.js 16)

A minimal Next.js 16 (App Router, Turbopack) app demonstrating the **full-auto**
integration of the local [`authfy`](../authfy) library, consumed via `npm link`.

## How it was wired

The entire integration is just these touch points:

| File | Purpose |
| --- | --- |
| [`.env`](.env) | Authy config — read automatically by `authfy/next/auto`. |
| [`app/api/authy/[...authy]/route.ts`](app/api/authy/%5B...authy%5D/route.ts) | One catch-all route: `export { GET, POST } from "authfy/next/auto"`. Handles start/callback/refresh/logout/session. |
| [`proxy.ts`](proxy.ts) | Next 16 proxy (was `middleware.ts`) for silent token refresh. |
| [`app/layout.tsx`](app/layout.tsx) | Wraps the app in `<AuthyProvider>`. |
| [`app/page.tsx`](app/page.tsx) | Uses `useAuthy()` for sign in/out + session display. |
| [`app/protected/page.tsx`](app/protected/page.tsx) | Uses `<AuthGuard>` to gate a page. |
| [`next.config.ts`](next.config.ts) | `turbopack.root` widened to the parent dir so the `npm link`ed package (outside this project) resolves. |

That's the whole setup — no `lib/authy.ts`, no per-route files.

## Linking (already done in this workspace)

Build and globally link the local package:

```bash
# in ../authfy
npm run build && npm link
```

Then connect this app to that linked package:

```bash
# in this app
npm link authfy
```

To remove the local link later and go back to a normal install:

```bash
# in the test app
cd ../test
npm unlink authfy
npm install
```

To also remove the global `authfy` link created from `../authfy`:

```bash
# remove the global link
cd ../authfy
npm unlink -g authfy
```

If you want this app to use the published npm package after unlinking, install it explicitly:

```bash
# in this app
npm install authfy
```

The only link-specific config is `turbopack.root` in `next.config.ts` (required
by Turbopack to resolve a package that lives outside the project root). When
authfy is installed from npm normally, you can delete that and the file becomes
empty config.

## Run

```bash
npm run dev   # http://localhost:3000
```

Point `.env` at a running Authy stack (API + view app), then click **Sign in**.
You'll be redirected through the Authy `/oauth/authorize` PKCE flow and back to
`/api/authy/callback`.
