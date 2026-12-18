import { createHash } from "node:crypto";
import { htmlToText, normalizeTitle, truncateWords } from "../text";
import { PROMPT_VERSION } from "./prompt";
import type { CoverageItem, MaterialStore, SummarizableArticle, SummaryInput } from "./types";

const MAX_COVERAGE = 8;
/**
 * Cluster mates further than this from the main story are left out. A chained cluster can join
 * related events days apart, and the model then mixes their facts.
 */
const COVERAGE_WINDOW_MS = 48 * 60 * 60 * 1000;
const MAX_DESCRIPTION_CHARS = 1500;
const MAX_FEED_CONTENT_CHARS = 8000;

/** Plain text with no angle brackets, so input text can't open or close the prompt's tags. */
function clean(text: string | undefined, max: number): string | undefined {
  if (!text) return undefined;
  const plain = htmlToText(text).replace(/[<>]/g, "");
  if (!plain) return undefined;
  return truncateWords(plain, max);
}

export type ClusterIndex = Map<string, SummarizableArticle[]>;

export function clusterIndex(articles: SummarizableArticle[]): ClusterIndex {
  const index: ClusterIndex = new Map();
  for (const article of articles) {
    if (!article.clusterId) continue;
    const members = index.get(article.clusterId) ?? [];
    members.push(article);
    index.set(article.clusterId, members);
  }
  return index;
}

/** Distinct outlets covering the article's story, itself included. */
export function clusterSources(article: SummarizableArticle, index: ClusterIndex): number {
  const members = article.clusterId ? (index.get(article.clusterId) ?? [article]) : [article];
  return new Set(members.map((a) => a.source)).size;
}

/** True when the article or any member of its cluster belongs to the high-school topic. */
export function isHighSchoolStory(article: SummarizableArticle, index: ClusterIndex): boolean {
  return (
    article.topics.includes("westlake") ||
    Boolean(article.clusterId && index.get(article.clusterId)?.some((member) => member.topics.includes("westlake")))
  );
}

function coverageFor(article: SummarizableArticle, index: ClusterIndex): CoverageItem[] {
  if (!article.clusterId) return [];
  const seen = new Set([`${article.source}|${normalizeTitle(article.title)}`]);
  const time = Date.parse(article.publishedAt);
  const mates: { article: SummarizableArticle; distance: number }[] = [];
  for (const mate of index.get(article.clusterId) ?? []) {
    if (mate.id === article.id || mate.kind === "discussion") continue;
    const distance = Math.abs(Date.parse(mate.publishedAt) - time);
    if (distance <= COVERAGE_WINDOW_MS) mates.push({ article: mate, distance });
  }
  mates.sort(
    (a, b) =>
      a.distance - b.distance ||
      a.article.publishedAt.localeCompare(b.article.publishedAt) ||
      a.article.id.localeCompare(b.article.id),
  );
  const coverage: CoverageItem[] = [];
  for (const { article: mate } of mates) {
    const key = `${mate.source}|${normalizeTitle(mate.title)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const snippet = clean(mate.snippet, MAX_DESCRIPTION_CHARS);
    coverage.push({ source: mate.source, title: clean(mate.title, 300) ?? mate.title, ...(snippet ? { snippet } : {}) });
    if (coverage.length === MAX_COVERAGE) break;
  }
  return coverage;
}

export function attachMaterial(input: SummaryInput, material: MaterialStore[string] | undefined): SummaryInput {
  if (!material || (!material.description && !material.feedContent)) return input;
  const description = clean(material.description, MAX_DESCRIPTION_CHARS);
  const feedContent = clean(material.feedContent, MAX_FEED_CONTENT_CHARS);
  const keepDescription = Boolean(description && description.length > (input.main.snippet?.length ?? 0));
  if (!keepDescription && !feedContent) return input;
  return {
    ...input,
    main: {
      ...input.main,
      ...(keepDescription ? { description } : {}),
      ...(feedContent ? { feedContent } : {}),
    },
  };
}

export function buildSummaryInput(
  article: SummarizableArticle,
  index: ClusterIndex,
  materials: MaterialStore = {},
  options: { includeMaterial?: boolean } = {},
): SummaryInput {
  const { includeMaterial = true } = options;
  const snippet = clean(article.snippet, MAX_DESCRIPTION_CHARS);
  const base: SummaryInput = {
    id: article.id,
    highSchool: isHighSchoolStory(article, index),
    main: {
      source: article.source,
      title: clean(article.title, 300) ?? article.title,
      ...(snippet ? { snippet } : {}),
    },
    coverage: coverageFor(article, index),
  };
  return includeMaterial ? attachMaterial(base, materials[article.id]) : base;
}

/**
 * Hash of the stored inputs plus the model and prompt version. The transient material is left
 * out: it exists only while the item is still in the publisher's feed, and its disappearing
 * later must not trigger a rewrite from thinner inputs.
 */
export function inputHash(input: SummaryInput, model: string): string {
  const { source, title, snippet } = input.main;
  const stable = [PROMPT_VERSION, model, input.highSchool, [source, title, snippet ?? ""], input.coverage.map((c) => [c.source, c.title, c.snippet ?? ""])];
  return createHash("sha256").update(JSON.stringify(stable)).digest("hex").slice(0, 16);
}

/** Outlets credited under the summary, main story first. */
export function inputSources(input: SummaryInput): string[] {
  return [...new Set([input.main.source, ...input.coverage.map((c) => c.source)])];
}

/** The user message. */
export function renderInput(input: SummaryInput): string {
  const { main } = input;
  const lines = [
    `<story level="${input.highSchool ? "high school" : "college"}">`,
    `<source>${main.source}</source>`,
    `<headline>${main.title}</headline>`,
  ];
  const description = main.description ?? main.snippet;
  if (description) lines.push(`<description>${description}</description>`);
  if (main.feedContent) lines.push(`<feed_text>${main.feedContent}</feed_text>`);
  lines.push("</story>");
  if (input.coverage.length > 0) {
    lines.push("<other_coverage>");
    for (const item of input.coverage) {
      lines.push("<report>", `<source>${item.source}</source>`, `<headline>${item.title}</headline>`);
      if (item.snippet) lines.push(`<description>${item.snippet}</description>`);
      lines.push("</report>");
    }
    lines.push("</other_coverage>");
  }
  return lines.join("\n");
}

/** Every piece of text the model was given, for checking its output against. */
export function inputText(input: SummaryInput): string {
  const { main } = input;
  return [
    main.source,
    main.title,
    main.snippet,
    main.description,
    main.feedContent,
    ...input.coverage.flatMap((c) => [c.source, c.title, c.snippet]),
  ]
    .filter((t): t is string => Boolean(t))
    .join("\n");
}

const SENSITIVE =
  /\b(injur\w*|hurt|hospital\w*|surgery|concussion\w*|medical|illness|sick|died|dies|death|dead|passed away|killed|crash\w*|arrest\w*|charged|charges|police|jail\w*|court|lawsuit|sued|suspen\w*|expel\w*|disciplin\w*|ejected|ejection|investigat\w*|misconduct|assault\w*|hazing|ineligible|eligibility)\b/i;

/**
 * High-school stories that may involve a minor's injury, discipline, legal or medical matter.
 * Deliberately broad: these are never sent to the model, and any existing summary is dropped.
 */
export function concernsMinorSafety(input: SummaryInput): boolean {
  return input.highSchool && SENSITIVE.test(inputText(input));
}

/** Headline only: nothing for the model to summarize beyond it. */
export function isThin(input: SummaryInput): boolean {
  const headline = normalizeTitle(input.main.title);
  const adds = (text: string | undefined) => Boolean(text) && normalizeTitle(text!) !== headline;
  const { snippet, description, feedContent } = input.main;
  return !adds(snippet) && !adds(description) && !adds(feedContent) && input.coverage.length === 0;
}
