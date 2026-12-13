import { afterEach, describe, expect, it, vi } from "vitest";

const KEYS = ["LLM_PROVIDER", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GROQ_API_KEY"];

async function load(values: Record<string, string>) {
  vi.resetModules();
  for (const key of KEYS) vi.stubEnv(key, values[key] ?? "");
  return import("./model");
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Groq", () => {
  it("is used when it has the only key, and leaves scans to the built-in scorer", async () => {
    const model = await load({ GROQ_API_KEY: "gsk_test" });
    expect(model.resolveProvider()).toBe("groq");
    expect(model.modelName()).toBe("openai/gpt-oss-120b");
    expect(model.curatesWithModel()).toBe(false);
  });

  it("does not replace a paid provider, and never runs without its key", async () => {
    expect((await load({ GROQ_API_KEY: "gsk_test", OPENAI_API_KEY: "sk-test" })).resolveProvider()).toBe("openai");
    expect((await load({ LLM_PROVIDER: "groq", OPENAI_API_KEY: "sk-test" })).resolveProvider()).toBeNull();
  });

  it("sends the chat to Groq with a bounded answer", async () => {
    const calls: { url: string; auth: string | null; body: Record<string, unknown> }[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      calls.push({ url: request.url, auth: request.headers.get("authorization"), body: await request.json() });
      return Response.json({
        id: "1", object: "chat.completion", created: 1, model: "m",
        choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "Hello" } }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      });
    });
    const chat = await (await load({ GROQ_API_KEY: "gsk_test" })).getChatModel();
    expect((await chat!.invoke("Hi")).content).toBe("Hello");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(calls[0].auth).toBe("Bearer gsk_test");
    expect(calls[0].body).toMatchObject({ model: "openai/gpt-oss-120b", reasoning_effort: "low" });
    expect(calls[0].body.max_tokens ?? calls[0].body.max_completion_tokens).toBe(1024);
  });
});
