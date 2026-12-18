import { health } from "./health.mjs";
const h = health();
if (!h.ok) throw new Error("health failed");
console.log("build-check ok", h.service);
