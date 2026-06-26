"use client";

import { AuthGuard, useAuthy } from "authfy/react";

function Secret() {
  const { user } = useAuthy();
  return (
    <main style={{ maxWidth: 640, margin: "4rem auto", fontFamily: "system-ui, sans-serif" }}>
      <h1>Protected page</h1>
      <p>Only authenticated users see this. Hello, {user?.name ?? user?.email}.</p>
      <p>
        <a href="/">← Back home</a>
      </p>
    </main>
  );
}

export default function ProtectedPage() {
  // Unauthenticated visitors are redirected to the Authy sign-in automatically.
  return (
    <AuthGuard>
      <Secret />
    </AuthGuard>
  );
}
