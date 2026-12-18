import { describe, expect, it, vi } from "vitest";
import { type ClientConfig, complete, type CompletionRequest, fetchModelInfo, OpenRouterError, parseRetryAfter } from "./openrouter";

const REQUEST: CompletionRequest = { model: "test/model", system: "sys", user: "usr", structured: true, maxTokens: 100 };

function ok(content: string, usage: object = { prompt_tokens: 10, completion_tokens: 5 }): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: "stop" }], usage }), { status: 200 });
}

function status(code: number, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ error: { code, message: `error ${code}` } }), { status: code, headers });
}

/** A fetch that answers from the list in order and records each call. */
function scripted(...responses: (Response | Error)[]) {
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => {
    const next = responses.shift();
    if (!next) throw new Error("unexpected extra request");
    if (next instanceof Error) throw next;
    return next;
  });
}

function config(fetchImpl: ClientConfig["fetch"], overrides: Partial<ClientConfig> = {}) {
  const sleep = vi.fn(async (_ms: number) => {});
  return { sleep, config: { apiKey: "k", siteUrl: "https://site.example", siteName: "Site", fetch: fetchImpl, sleep, ...overrides } };
}

describe("complete", () => {
  it("sends the key, attribution headers, schema and reasoning effort, and returns content and usage", async () => {
    const fetchImpl = scripted(
      ok('{"summary":"Hi."}', { prompt_tokens: 120, completion_tokens: 30, cost: 0.000027, completion_tokens_details: { reasoning_tokens: 12 } }),
    );
    const { config: c } = config(fetchImpl);
    const result = await complete({ ...REQUEST, reasoningEffort: "low" }, c);
    expect(result).toEqual({
      content: '{"summary":"Hi."}',
      finishReason: "stop",
      usage: { promptTokens: 120, completionTokens: 30, reasoningTokens: 12, cost: 0.000027 },
    });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    const headers = init!.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer k");
    expect(headers["HTTP-Referer"]).toBe("https://site.example");
    expect(headers["X-Title"]).toBe("Site");
    const body = JSON.parse(init!.body as string);
    expect(body.messages).toEqual([
      { role: "system", content: "sys" },
      { role: "user", content: "usr" },
    ]);
    expect(body.response_format.type).toBe("json_schema");
    expect(body.provider).toEqual({ require_parameters: true });
    expect(body.reasoning).toEqual({ effort: "low" });
  });

  it("leaves out response_format for plain requests", async () => {
    const fetchImpl = scripted(ok("SKIP"));
    const { config: c } = config(fetchImpl);
    await complete({ ...REQUEST, structured: false }, c);
    const body = JSON.parse(fetchImpl.mock.calls[0]![1]!.body as string);
    expect(body.response_format).toBeUndefined();
    expect(body.provider).toBeUndefined();
  });

  it("retries a 429 after the Retry-After delay", async () => {
    const fetchImpl = scripted(status(429, { "Retry-After": "3" }), ok("done"));
    const { config: c, sleep } = config(fetchImpl);
    expect((await complete(REQUEST, c)).content).toBe("done");
    expect(sleep.mock.calls).toEqual([[3000]]);
  });

  it("retries 5xx and network errors with backoff, at most twice", async () => {
    const fetchImpl = scripted(status(503), new TypeError("fetch failed"), status(502));
    const { config: c, sleep } = config(fetchImpl);
    const error = await complete(REQUEST, c).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OpenRouterError);
    expect((error as OpenRouterError).fatal).toBe(false);
    expect((error as OpenRouterError).status).toBe(502);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls).toEqual([[1000], [2000]]);
  });

  it("treats an error inside a 200 response by its code", async () => {
    const providerError = new Response(JSON.stringify({ error: { code: 502, message: "provider down" } }), { status: 200 });
    const fetchImpl = scripted(providerError, ok("recovered"));
    const { config: c } = config(fetchImpl);
    expect((await complete(REQUEST, c)).content).toBe("recovered");
  });

  it("does not retry a 400, and marks bad keys and empty credit as fatal", async () => {
    for (const [code, fatal] of [
      [400, false],
      [401, true],
      [402, true],
      [403, true],
    ] as const) {
      const fetchImpl = scripted(status(code));
      const { config: c, sleep } = config(fetchImpl);
      const error = (await complete(REQUEST, c).catch((e: unknown) => e)) as OpenRouterError;
      expect(error.status).toBe(code);
      expect(error.fatal).toBe(fatal);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(sleep).not.toHaveBeenCalled();
    }
  });

  it("retries a 402 that carries Retry-After (in-flight budget)", async () => {
    const fetchImpl = scripted(status(402, { "Retry-After": "1" }), ok("ok"));
    const { config: c } = config(fetchImpl);
    expect((await complete(REQUEST, c)).content).toBe("ok");
  });

  it("gives up instead of waiting out a Retry-After longer than the cap", async () => {
    const fetchImpl = scripted(status(429, { "Retry-After": "120" }));
    const { config: c, sleep } = config(fetchImpl, { maxRetryWaitMs: 20_000 });
    const error = (await complete(REQUEST, c).catch((e: unknown) => e)) as OpenRouterError;
    expect(error.message).toContain("Retry-After 120 s");
    expect(sleep).not.toHaveBeenCalled();
  });

  it("times out a hung request and retries it", async () => {
    const hang = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason));
        }),
    );
    const { config: c, sleep } = config(hang, { timeoutMs: 20 });
    const error = (await complete(REQUEST, c).catch((e: unknown) => e)) as OpenRouterError;
    expect(error).toBeInstanceOf(OpenRouterError);
    expect(error.message).toBe("timed out after 20 ms");
    expect(hang).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it("recovers when a retry after a timeout succeeds", async () => {
    let calls = 0;
    const flaky = vi.fn((_url: string | URL | Request, init?: RequestInit) => {
      calls++;
      if (calls > 1) return Promise.resolve(ok("late"));
      return new Promise<Response>((_resolve, reject) => init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason)));
    });
    const { config: c } = config(flaky, { timeoutMs: 20 });
    expect((await complete(REQUEST, c)).content).toBe("late");
  });
});

describe("parseRetryAfter", () => {
  it("reads seconds and HTTP dates", () => {
    expect(parseRetryAfter("5")).toBe(5000);
    expect(parseRetryAfter(null)).toBeUndefined();
    expect(parseRetryAfter("Wed, 16 Dec 2026 18:00:10 GMT", Date.parse("2026-12-16T18:00:00Z"))).toBe(10_000);
    expect(parseRetryAfter("soon")).toBeUndefined();
  });
});

describe("fetchModelInfo", () => {
  it("reads structured-output support and prices", async () => {
    const body = {
      data: { endpoints: [{ supported_parameters: ["max_tokens", "response_format"], pricing: { prompt: "0.0000001", completion: "0.0000005" } }] },
    };
    const fetchImpl = scripted(new Response(JSON.stringify(body)));
    expect(await fetchModelInfo("test/model", { fetch: fetchImpl })).toEqual({
      structured: true,
      pricing: { prompt: 0.0000001, completion: 0.0000005 },
    });
    expect(fetchImpl.mock.calls[0]![0]).toBe("https://openrouter.ai/api/v1/models/test/model/endpoints");
  });

  it("returns undefined when the lookup fails", async () => {
    expect(await fetchModelInfo("x/y", { fetch: scripted(new Response("nope", { status: 404 })) })).toBeUndefined();
    expect(await fetchModelInfo("x/y", { fetch: scripted(new TypeError("offline")) })).toBeUndefined();
  });
});
