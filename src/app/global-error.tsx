"use client";

/**
 * Replaces the root layout when the layout itself fails, so it must render its
 * own <html>/<body> and cannot rely on global styles.
 */
export default function GlobalError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", maxWidth: "28rem", margin: "0 auto", padding: "6rem 1.25rem", color: "#1a1a1a", background: "#fff" }}>
        <title>This page didn’t load</title>
        <h1 style={{ fontSize: "1.5rem", marginBottom: "0.5rem" }}>This page didn’t load</h1>
        <p style={{ color: "#666", marginBottom: "1.5rem" }}>
          Try again in a moment.{error.digest ? ` Reference: ${error.digest}` : ""}
        </p>
        <button
          onClick={() => retry()}
          style={{ padding: "0.5rem 0.9rem", borderRadius: "5px", border: 0, background: "#1a1a1a", color: "#fff", cursor: "pointer" }}
        >
          Try again
        </button>
      </body>
    </html>
  );
}
