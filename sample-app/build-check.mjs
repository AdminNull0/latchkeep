import { health } from "./health.mjs";

// Ensure deterministic Date.now for the health check
const _originalNow = Date.now;
Date.now = () => 0; // fixed timestamp for consistent behavior

try {
  const h = health();
  if (!h.ok) throw new Error("health failed");
  console.log("build-check ok", h.service);
} finally {
  // Restore the original Date.now implementation
  Date.now = _originalNow;
}
