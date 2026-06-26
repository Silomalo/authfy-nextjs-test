"use client";

import { useAuthy } from "authfy/react";

export default function Home() {
  const { status, authenticated, user, scope, expiresAt, error, login, logout, refresh } = useAuthy();

  return (
    <main style={{ maxWidth: 640, margin: "4rem auto", fontFamily: "system-ui, sans-serif", lineHeight: 1.6 }}>
      <h1>authfy — full auto demo</h1>
      <p>
        Status: <strong>{status}</strong>
      </p>

      {status === "loading" && <p>Loading session…</p>}

      {status !== "loading" && !authenticated && (
        <>
          <p>You are signed out.</p>
          {/* Either the provider's login() helper, or a plain link to the route */}
          <button onClick={() => login()}>Sign in with Authy</button>{" "}
          <a href="/api/authy/start">…or via link</a>
        </>
      )}

      {authenticated && (
        <>
          <p>
            Signed in as <strong>{user?.name ?? user?.email ?? user?.id}</strong>
          </p>
          <pre style={{ background: "#1112", padding: "1rem", borderRadius: 8, overflowX: "auto" }}>
            {JSON.stringify({ user, scope, expiresAt: expiresAt && new Date(expiresAt).toISOString() }, null, 2)}
          </pre>
          <button onClick={() => refresh()}>Refresh token</button>{" "}
          <button onClick={() => logout()}>Sign out</button>{" "}
          <button onClick={() => logout(true)}>Global sign out</button>
        </>
      )}

      {error && <p style={{ color: "crimson" }}>Error: {error}</p>}

      <hr style={{ margin: "2rem 0" }} />
      <p>
        <a href="/protected">Visit a guarded page →</a>
      </p>
    </main>
  );
}
