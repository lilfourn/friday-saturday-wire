import { inputText, renderInput } from "./inputs";
import { type ClientConfig, complete, type Usage } from "./openrouter";
import type { Job } from "./plan";
import { systemPrompt } from "./prompt";
import { judgeReply, type Outcome } from "./validate";

export interface JobSettings {
  model: string;
  structured: boolean;
  maxTokens: number;
  reasoningEffort: "low" | "medium" | "high";
  client: ClientConfig;
}

export interface JobResult {
  outcome: Outcome;
  /** One entry per API call. */
  usage: Usage[];
  /** The first reply was rejected and the second try passed. */
  repaired: boolean;
  /** Rejections that led to the second try. */
  firstRejection?: string;
}

/**
 * Asks for one summary. A reply that fails a check with a `fix` gets one more try, with the
 * model's own reply and the correction appended; whatever comes back the second time stands.
 * Throws OpenRouterError when a request fails.
 */
export async function summarizeJob(job: Job, settings: JobSettings): Promise<JobResult> {
  const { model, structured, maxTokens, reasoningEffort, client } = settings;
  const base = { model, system: systemPrompt(structured), user: renderInput(job.input), structured, maxTokens, reasoningEffort };
  const material = inputText(job.input);

  const judge = (content: string, finishReason: string | undefined): Outcome =>
    finishReason === "length"
      ? { kind: "rejected", reason: `hit max_tokens (${maxTokens})`, text: content }
      : judgeReply(content, structured, material, job.input.main.title);

  const first = await complete(base, client);
  const outcome = judge(first.content, first.finishReason);
  if (outcome.kind !== "rejected" || !outcome.fix) return { outcome, usage: [first.usage], repaired: false };

  const second = await complete({ ...base, followUp: { reply: first.content, correction: outcome.fix } }, client);
  const retried = judge(second.content, second.finishReason);
  const final: Outcome = retried.kind === "rejected" ? { ...retried, reason: `${retried.reason} (after retry: ${outcome.reason})` } : retried;
  return { outcome: final, usage: [first.usage, second.usage], repaired: retried.kind === "summary", firstRejection: outcome.reason };
}
