import test from "node:test";
import assert from "node:assert/strict";
import { createBridgeServer, sanitizeMessages } from "../src/tirion-gateway-bridge.mjs";

test("sanitizeMessages trims and filters roles", () => {
  assert.deepEqual(sanitizeMessages(null), [{ role: "user", content: "Reply OK" }]);
  assert.deepEqual(sanitizeMessages([{ role: "tool", content: "x" }]), [{ role: "user", content: "Reply OK" }]);
  const out = sanitizeMessages([
    { role: "system", content: "sys" },
    { role: "user", content: { a: 1 } },
    { role: "assistant", content: "ok" },
  ]);
  assert.equal(out.length, 3);
  assert.equal(out[1].content, '{"a":1}');
});

async function withServer(fetchImpl, fn) {
  const server = createBridgeServer({ gateway: "https://example.invalid", fetchImpl });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

test("bridge handles health, 404, JSON, SSE stream, upstream error, and bridge error", async () => {
  let mode = "ok";
  const fakeFetch = async () => {
    if (mode === "throw") throw new Error("network down");
    if (mode === "502") {
      return { ok: false, status: 502, json: async () => ({ error: { message: "bad gw" } }) };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        id: "cmpl-1",
        model: "gemini:gemini-flash-lite-latest",
        created: 123,
        choices: [{ message: { role: "assistant", content: "ACK #101" } }],
      }),
    };
  };

  await withServer(fakeFetch, async (base) => {
    const h = await fetch(`${base}/health`);
    assert.equal(h.status, 200);
    assert.equal((await h.json()).ok, true);

    const nf = await fetch(`${base}/v1/responses`, { method: "POST" });
    assert.equal(nf.status, 404);

    const j = await fetch(`${base}/v1/chat/completions`, {
      method: "POST",
      headers: { authorization: "Bearer test", "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: "hi" }], stream: false }),
    });
    assert.equal(j.status, 200);
    assert.equal((await j.json()).choices[0].message.content, "ACK #101");

    const s = await fetch(`${base}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: "hi" }], stream: true }),
    });
    assert.equal(s.status, 200);
    const sse = await s.text();
    assert.match(sse, /ACK #101/);
    assert.match(sse, /\[DONE\]/);

    mode = "502";
    const bad = await fetch(`${base}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }),
    });
    assert.equal(bad.status, 502);

    mode = "throw";
    const err = await fetch(`${base}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }),
    });
    assert.equal(err.status, 502);
  });
});
