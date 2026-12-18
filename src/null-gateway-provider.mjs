/**
 * OpenAI-compatible provider pointed at Null AI Gateway.
 * Only constructed when NULL_AI_GATEWAY + GATEWAY_TOKEN are set.
 */
export function createOpenAICompatibleProvider() {
  const baseURL = (process.env.NULL_AI_GATEWAY || "https://null-ai-gateway.admin-null0.workers.dev").replace(/\/$/, "");
  const apiKey = process.env.GATEWAY_TOKEN;
  if (!apiKey) throw new Error("GATEWAY_TOKEN required");

  const id = process.env.LATCHKEEP_MODEL || "null-gateway";
  const model = process.env.LATCHKEEP_MODEL_NAME || "gemini-2.5-flash";

  return {
    id,
    async generate(request) {
      const messages = request.messages || request.input || [];
      const res = await fetch(`${baseURL}/v1/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          messages,
          temperature: 0.2,
        }),
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`Null AI Gateway ${res.status}: ${text.slice(0, 400)}`);
      }
      const json = await res.json();
      const content = json.choices?.[0]?.message?.content || "";
      return {
        content,
        output: [{ type: "text", text: content }],
      };
    },
  };
}
