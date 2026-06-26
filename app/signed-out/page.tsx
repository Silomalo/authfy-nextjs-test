export default function SignedOut() {
  return (
    <main style={{ maxWidth: 640, margin: "4rem auto", fontFamily: "system-ui, sans-serif" }}>
      <h1>Signed out</h1>
      <p>Your Authy session has ended.</p>
      <p>
        <a href="/api/authy/start">Sign in again</a> · <a href="/">Home</a>
      </p>
    </main>
  );
}
