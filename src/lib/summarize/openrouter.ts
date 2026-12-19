import { SUMMARY_SCHEMA } from "./prompt";

export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

export interface ClientConfig {
  apiKey: string;
  /** Sent as HTTP-Referer, which OpenRouter uses to identify the app. */
  siteUrl: string;
  /** Sent as X-Title. */
  siteName: string;
  fetch?: typeof fetch;
  /** Per attempt, response body included. */
  timeoutMs?: number;
  maxRetries?: number;
  /** A Retry-After longer than this ends the request instead of stalling the run. */
  maxRetryWaitMs?: number;
  sleep?: (ms: number) => Promise<void>;
  baseUrl?: string;
}

export interface CompletionRequest {
  model: string;
  system: string;
  user: string;
  /** Ask for JSON through response_format: `schema`, or {"summary": string | null} by default. */
  structured: boolean;
  schema?: { name: string; strict: boolean; schema: object };
  maxTokens: number;
  reasoningEffort?: "low" | "medium" | "high";
  /** A second try: the model's previous reply and what was wrong with it. */
  followUp?: { reply: string; correction: string };
}

export interface Usage {
  promptTokens: number;
  completionTokens: number;
  reasoningTokens: number;
  /** USD, as OpenRouter reports it. */
  cost?: number;
}

export interface Completion {
  content: string;
  finishReason?: string;
  usage: Usage;
}

export class OpenRouterError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    /** The key, credits or permissions are the problem, so every later request would fail too. */
    readonly fatal = false,
  ) {
    super(message);
    this.name = "OpenRouterError";
  }
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Retry-After as milliseconds: delta-seconds or an HTTP date. */
export function parseRetryAfter(value: string | null, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

interface ErrorBody {
  error?: { code?: number; message?: string };
}

interface CompletionBody extends ErrorBody {
  choices?: { message?: { content?: string | null }; finish_reason?: string; error?: { code?: number; message?: string } }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    cost?: number;
    completion_tokens_details?: { reasoning_tokens?: number };
  };
}

/** What to do about a failed attempt. */
function classify(status: number | undefined, hasRetryAfter: boolean): "retry" | "fatal" | "fail" {
  if (status === undefined || status === 408 || status === 429 || status >= 500) return "retry";
  // A 402 with Retry-After is OpenRouter's in-flight budget; without it the account is out of credits.
  if (status === 402) return hasRetryAfter ? "retry" : "fatal";
  if (status === 401 || status === 403) return "fatal";
  return "fail";
}

/** One chat completion through OpenRouter, retrying 408/429/5xx, timeouts and network errors. */
export async function complete(request: CompletionRequest, config: ClientConfig): Promise<Completion> {
  const {
    fetch: fetchImpl = fetch,
    timeoutMs = 30_000,
    maxRetries = 2,
    maxRetryWaitMs = 20_000,
    sleep = defaultSleep,
    baseUrl = OPENROUTER_BASE_URL,
  } = config;
  const body = JSON.stringify({
    model: request.model,
    messages: [
      { role: "system", content: request.system },
      { role: "user", content: request.user },
      ...(request.followUp
        ? [
            { role: "assistant", content: request.followUp.reply },
            { role: "user", content: request.followUp.correction },
          ]
        : []),
    ],
    max_tokens: request.maxTokens,
    ...(request.reasoningEffort ? { reasoning: { effort: request.reasoningEffort } } : {}),
    ...(request.structured
      ? { response_format: { type: "json_schema", json_schema: request.schema ?? SUMMARY_SCHEMA }, provider: { require_parameters: true } }
      : {}),
  });

  for (let attempt = 0; ; attempt++) {
    let status: number | undefined;
    let retryAfter: number | undefined;
    let message: string;
    try {
      const response = await fetchImpl(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json",
          "Accept-Encoding": "br, gzip, deflate",
          "HTTP-Referer": config.siteUrl,
          "X-Title": config.siteName,
        },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      retryAfter = parseRetryAfter(response.headers.get("retry-after"));
      const text = await response.text();
      let json: CompletionBody = {};
      try {
        json = JSON.parse(text) as CompletionBody;
      } catch {
        // An HTML error page or empty body: the status says what happened.
      }
      const choice = json.choices?.[0];
      const error = json.error ?? choice?.error;
      if (response.ok && !error && choice) {
        return {
          content: choice.message?.content ?? "",
          ...(choice.finish_reason ? { finishReason: choice.finish_reason } : {}),
          usage: {
            promptTokens: json.usage?.prompt_tokens ?? 0,
            completionTokens: json.usage?.completion_tokens ?? 0,
            reasoningTokens: json.usage?.completion_tokens_details?.reasoning_tokens ?? 0,
            ...(typeof json.usage?.cost === "number" ? { cost: json.usage.cost } : {}),
          },
        };
      }
      // OpenRouter reports provider failures inside a 200; the error code stands in for the status.
      status = response.ok ? (error?.code ?? 502) : response.status;
      message = `HTTP ${status}: ${error?.message ?? response.statusText ?? "no choices in response"}`;
    } catch (error) {
      const name = (error as Error).name;
      message = name === "TimeoutError" ? `timed out after ${timeoutMs} ms` : `network error: ${(error as Error).message}`;
    }

    const action = classify(status, retryAfter !== undefined);
    if (action === "fatal") throw new OpenRouterError(message, status, true);
    if (action === "fail" || attempt >= maxRetries) throw new OpenRouterError(message, status);
    const wait = retryAfter ?? 1000 * 2 ** attempt;
    if (wait > maxRetryWaitMs) throw new OpenRouterError(`${message} (Retry-After ${Math.ceil(wait / 1000)} s)`, status);
    await sleep(wait);
  }
}

export interface ModelInfo {
  /** Some endpoint accepts response_format with a JSON schema. */
  structured: boolean;
  /** USD per token. */
  pricing?: { prompt: number; completion: number };
}

/** Capabilities and prices from OpenRouter's public endpoint list; undefined when the lookup fails. */
export async function fetchModelInfo(model: string, config: Pick<ClientConfig, "fetch" | "baseUrl">): Promise<ModelInfo | undefined> {
  const { fetch: fetchImpl = fetch, baseUrl = OPENROUTER_BASE_URL } = config;
  try {
    const response = await fetchImpl(`${baseUrl}/models/${model}/endpoints`, {
      headers: { "Accept-Encoding": "br, gzip, deflate" },
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) return undefined;
    const json = (await response.json()) as {
      data?: { endpoints?: { supported_parameters?: string[]; pricing?: { prompt?: string; completion?: string } }[] };
    };
    const endpoints = json.data?.endpoints ?? [];
    if (endpoints.length === 0) return undefined;
    const prompt = Number(endpoints[0]?.pricing?.prompt);
    const completion = Number(endpoints[0]?.pricing?.completion);
    return {
      structured: endpoints.some((e) => e.supported_parameters?.includes("response_format")),
      ...(Number.isFinite(prompt) && Number.isFinite(completion) ? { pricing: { prompt, completion } } : {}),
    };
  } catch {
    return undefined;
  }
}
