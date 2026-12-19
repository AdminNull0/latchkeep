/**
 * Localhost-only adapter inside the container:
 * Accepts Tirion's OpenAI-compatible /v1/chat/completions requests,
 * forwards them to NULL_AI_GATEWAY with x-null-fallback: true (non-streaming,
 * stripping heavy tool schemas that free-tier upstream providers reject),
 * and returns either JSON or SSE chunks matching what Tirion requested.
 */
import http from "node:http";
import { fileURLToPath } from "node:url";

const DEFAULT_GATEWAY = "https://null-ai-gateway.admin-null0.workers.dev";

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

export function sanitizeMessages(rawMessages) {
  if (!Array.isArray(rawMessages) || rawMessages.length === 0) {
    return [{ role: "user", content: "Reply OK" }];
  }
  const filtered = rawMessages
    .filter((m) => m && (m.role === "user" || m.role === "assistant" || m.role === "system"))
    .map((m) => ({
      role: m.role,
      content: typeof m.content === "string" ? m.content.slice(0, 4000) : JSON.stringify(m.content).slice(0, 4000),
    }));
  return filtered.length ? filtered : [{ role: "user", content: "Reply OK" }];
}

export function createBridgeServer({
  gateway = process.env.NULL_AI_GATEWAY || DEFAULT_GATEWAY,
  fetchImpl = fetch,
} = {}) {
  const baseUrl = gateway.replace(/\/$/, "");

  return http.createServer(async (req, res) => {
    if (req.method === "GET" && req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ ok: true, upstream: baseUrl }));
    }
    if (req.method !== "POST" || !req.url?.startsWith("/v1/chat/completions")) {
      res.writeHead(404, { "content-type": "application/json" });
      return res.end(JSON.stringify({ error: { message: `Not found: ${req.url}`, type: "invalid_request_error" } }));
    }

    try {
      const raw = await readBody(req);
      const body = JSON.parse(raw || "{}");
      const wantStream = Boolean(body.stream);
      const token = process.env.GATEWAY_TOKEN || (req.headers.authorization || "").replace(/^Bearer\s+/i, "");

      const upstreamRes = await fetchImpl(`${baseUrl}/v1/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "content-type": "application/json",
          "x-null-fallback": "true",
        },
        body: JSON.stringify({
          model: body.model || "gemini:gemini-flash-lite-latest",
          messages: sanitizeMessages(body.messages),
          max_tokens: Math.min(Number(body.max_tokens || body.max_completion_tokens || 256), 512),
          stream: false,
        }),
      });

      const data = await upstreamRes.json();
      if (!upstreamRes.ok) {
        res.writeHead(upstreamRes.status, { "content-type": "application/json" });
        return res.end(JSON.stringify(data));
      }

      if (!wantStream) {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify(data));
      }

      const content = data?.choices?.[0]?.message?.content ?? "OK";
      const id = data?.id || `chatcmpl-${Date.now()}`;
      const model = data?.model || body.model || "gemini:gemini-flash-lite-latest";
      const created = data?.created || Math.floor(Date.now() / 1000);

      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        connection: "keep-alive",
      });
      const chunk1 = {
        id,
        object: "chat.completion.chunk",
        created,
        model,
        choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: null }],
      };
      const chunk2 = {
        id,
        object: "chat.completion.chunk",
        created,
        model,
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
        usage: data?.usage,
      };
      res.write(`data: ${JSON.stringify(chunk1)}\n\n`);
      res.write(`data: ${JSON.stringify(chunk2)}\n\n`);
      res.write("data: [DONE]\n\n");
      res.end();
    } catch (err) {
      res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: err.message, type: "bridge_error" } }));
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.TIRION_BRIDGE_PORT || 4141);
  const server = createBridgeServer();
  server.listen(port, "127.0.0.1", () => {
    console.error(`tirion-gateway-bridge listening on 127.0.0.1:${port}`);
  });
}
