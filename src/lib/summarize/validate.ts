export const MAX_WORDS = 80;

export type Outcome =
  | { kind: "summary"; text: string }
  | { kind: "skip" }
  /** `fix` is the correction to send the model for one more try; without it the reply is dropped. */
  | { kind: "rejected"; reason: string; text: string; fix?: string };

const SKIP = /^\W*SKIP\b/;

/** The model's raw reply to a summary or skip: JSON when the request was structured, else plain text. */
export function parseReply(content: string, structured: boolean): { kind: "skip" } | { kind: "text"; text: string } {
  let text = content.trim();
  if (structured || text.startsWith("{")) {
    const json = /\{[\s\S]*\}/.exec(text)?.[0];
    if (json) {
      try {
        const parsed = JSON.parse(json) as { summary?: unknown };
        if (parsed.summary === null || parsed.summary === undefined) return { kind: "skip" };
        if (typeof parsed.summary === "string") text = parsed.summary.trim();
      } catch {
        // Not JSON after all: treat the reply as plain text.
      }
    }
  }
  if (!text || SKIP.test(text)) return { kind: "skip" };
  return { kind: "text", text };
}

const URL_LIKE = /(https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(com|net|org|edu|gov|io|co|us|tv|news|ly)\b/i;

/** One paragraph of plain text: markdown, emoji and wrapping quotes removed. */
export function stripMarkdown(text: string): string {
  return text
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*(?:[-*+•]|\d+[.)])\s+/gm, "")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[\s(])[*_](\S(?:.*?\S)?)[*_](?=[\s).,;:!?]|$)/g, "$1$2")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/[*`]/g, "")
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["“](.*)["”]$/s, "$1")
    .trim();
}

export function countWords(text: string): number {
  return text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

const UNITS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6,
  seventh: 7, eighth: 8, ninth: 9, tenth: 10, eleventh: 11, twelfth: 12,
};
const TENS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  twentieth: 20, thirtieth: 30, fortieth: 40, fiftieth: 50,
};

/**
 * Words too common in non-numeric senses ("one of", "second half", "first round") to demand
 * from the inputs. They still count when they appear in the inputs.
 */
const AMBIGUOUS = new Set(["one", "first", "second"]);

const NUMBER_WORD = new RegExp(
  `\\b(?:(${Object.keys(TENS).join("|")})(?:[-\\s](${Object.keys(UNITS).join("|")}))?|(${Object.keys(UNITS).join("|")}))\\b`,
  "gi",
);

const GROUPS: Record<string, number> = { duo: 2, pair: 2, trio: 3, quartet: 4 };
const GROUP_WORD = new RegExp(`\\b(?:${Object.keys(GROUPS).join("|")})\\b`, "gi");

const SCALES: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, b: 1e9, billion: 1e9 };
/** A digit run with an optional scale: "100K", "$1.5M", "2 million". Lowercase "m" is left alone, since "100m" is usually meters. */
const DIGITS = /(\d+(?:\.\d+)?)(?:\s?(thousand|million|billion)\b|([kKMB])\b)?/g;

/**
 * Every number in the text as a canonical string: "1,000" is "1000", "05" is "5", "$100K" is
 * "100000", "twenty-one" is "21". In a summary the words in AMBIGUOUS don't count.
 */
export function extractNumbers(text: string, side: "input" | "summary" = "input"): Set<string> {
  const numbers = new Set<string>();
  for (const [, value, word, letter] of text.replace(/(\d),(?=\d{3}\b)/g, "$1").matchAll(DIGITS)) {
    const scale = SCALES[(word ?? letter ?? "").toLowerCase()] ?? 1;
    numbers.add(String(Math.round(Number(value) * scale * 1e6) / 1e6));
  }
  for (const [, tens, unit, single] of text.matchAll(NUMBER_WORD)) {
    if (tens) numbers.add(String(TENS[tens.toLowerCase()]! + (unit ? UNITS[unit.toLowerCase()]! : 0)));
    else if (single && !(side === "summary" && AMBIGUOUS.has(single.toLowerCase()))) numbers.add(String(UNITS[single.toLowerCase()]));
  }
  // An input's "trio" lets the summary say "three" (never the other way round).
  if (side === "input") for (const [word] of text.matchAll(GROUP_WORD)) numbers.add(String(GROUPS[word.toLowerCase()]));
  return numbers;
}

/** Numbers the summary states that appear nowhere in the inputs. */
export function unseenNumbers(summary: string, input: string): string[] {
  const known = extractNumbers(input, "input");
  return [...extractNumbers(summary, "summary")].filter((n) => !known.has(n));
}

/** Lowercase words with possessives and a plural "s" removed, so "Longhorns'" matches "Longhorn". */
function stem(word: string): string {
  return word
    .toLowerCase()
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")
    .replace(/['’]s$/, "")
    .replace(/(?<=\p{L}{3})s$/u, "");
}

function stems(text: string): Set<string> {
  return new Set(text.split(/[^\p{L}\p{N}.'’-]+/u).map(stem).filter(Boolean));
}

/** Runs of capitalized words after the first word of each sentence, such as "College Football Playoff": names, places, teams, days, awards. */
function properRuns(text: string): string[][] {
  const runs: string[][] = [];
  for (const sentence of text.split(/(?<=[.!?])\s+/)) {
    let run: string[] = [];
    for (const word of sentence.split(/\s+/).slice(1)) {
      const proper = /^[("“‘']*(\p{Lu}[\p{L}\p{N}.'’-]*)/u.exec(word)?.[1];
      if (proper && stem(proper)) run.push(proper);
      if (!proper || /[,;:)”"]$/.test(word)) {
        if (run.length > 0) runs.push(run);
        run = [];
      }
    }
    if (run.length > 0) runs.push(run);
  }
  return runs;
}

/**
 * Positions and class years, the background a model most often adds from stale knowledge, with
 * unambiguous roster abbreviations. Short tokens that collide with ordinary English ("So", "K", "P")
 * are omitted so they never falsely ground a role.
 */
const ROLE_ABBREVIATIONS: Record<string, string | undefined> = {
  quarterback: "QB",
  "wide receiver": "WR",
  receiver: "WR",
  "running back": "RB",
  "tight end": "TE",
  linebacker: "LB",
  cornerback: "CB",
  "defensive back": "DB",
  "defensive end": "DE",
  "defensive tackle": "DT",
  "edge rusher": "EDGE",
  "offensive lineman": "OL",
  lineman: "OL",
  kicker: undefined,
  punter: undefined,
  freshman: "Fr",
  sophomore: undefined,
  junior: "Jr",
  senior: "Sr",
  redshirt: "RS",
};

const ROLE_INPUT_MATCHERS: Record<string, { word: RegExp; abbrev?: RegExp }> = Object.fromEntries(
  Object.entries(ROLE_ABBREVIATIONS).map(([key, abbrev]) => [
    key,
    {
      word: new RegExp(key.replace("man", "m[ae]n"), "i"),
      ...(abbrev ? { abbrev: new RegExp(`\\b${abbrev}\\b`) } : {}),
    },
  ]),
);

const ROLE_TERMS = new RegExp(
  `\\b(?:${Object.keys(ROLE_ABBREVIATIONS)
    .sort((a, b) => b.length - a.length)
    .map((term) => term.replace("man", "m[ae]n"))
    .join("|")})s?\\b`,
  "gi",
);

/** The role's singular form, as a key of ROLE_ABBREVIATIONS. */
function roleKey(term: string): string {
  return term.toLowerCase().replace(/men$/, "man").replace(/s$/, "");
}

/** Names and role words in the summary that the inputs never use. */
export function unseenTerms(summary: string, input: string): string[] {
  const known = stems(input);
  const inputLower = input.toLowerCase();
  const names = properRuns(summary)
    .flatMap((run) => {
      // An expanded acronym: "College Football Playoff" for the input's "CFP".
      if (run.length > 1 && new RegExp(`\\b${run.map((word) => word[0]).join("")}\\b`).test(input)) return [];
      return run.filter((word) => !known.has(stem(word)));
    })
    .map((word) => word.replace(/[^\p{L}\p{N}]+$/u, ""));
  const roles = [...summary.matchAll(ROLE_TERMS)]
    .map(([term]) => roleKey(term))
    .filter((key) => {
      const matcher = ROLE_INPUT_MATCHERS[key];
      return !matcher || (!matcher.word.test(inputLower) && !matcher.abbrev?.test(input));
    });
  return [...new Set([...names, ...roles])];
}

/** Em and en dashes, or a spaced hyphen used as one. */
const DASH = /[\u2013\u2014]|\s-\s/;

/**
 * Stock phrasing that reads as machine-written or as hype, matched in lowercase only, so proper
 * nouns ("Players Era Showcase") pass. Each maps to the plain alternative offered on the retry.
 */
const STOCK_PHRASES: [RegExp, string][] = [
  [/\bamid\b/, "say what happened and when"],
  [/\bunderscor(?:e|es|ed|ing)\b/, "state the fact"],
  [/\bhighlight(?:s|ed|ing)?\b/, "state the fact"],
  [/\bshowcas(?:e|es|ed|ing)\b/, "say what they did"],
  [/\btestament\b/, "state the fact"],
  [/\b(?:pivotal|crucial)\b/, "say what is at stake"],
  [/\bpoised to\b/, "say what is expected"],
  [/\bremains to be seen\b|\btime will tell\b/, "leave it out"],
  [/\bsets? the stage\b/, "say what comes next"],
  [/\bdelv(?:e|es|ing)\b|\bnavigat(?:e|es|ing)\b|\blandscape\b|\brealm\b/, "use a plain word"],
  [/\bboast(?:s|ed|ing)?\b/, "use has or have"],
  [/\bnotably\b|\bit'?s worth noting\b/, "state the fact"],
  [/\bin a bid to\b/, "use to"],
  [/\bwill be watching\b|\ball eyes\b/, "leave it out"],
];

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\b\.?(?:\s+(\d{1,2})\b)?/g;

/** Months ("12") and month-days ("12-19") named in the text. */
function dates(text: string): Set<string> {
  const found = new Set<string>();
  for (const [, month, day] of text.matchAll(MONTH)) {
    const m = String(MONTHS.indexOf(month!.slice(0, 3).toLowerCase()) + 1);
    found.add(m);
    if (day) found.add(`${m}-${Number(day)}`);
  }
  return found;
}

/** Months and dates in the summary that the inputs never give ("September 19" for a December game). */
export function unseenDates(summary: string, input: string): string[] {
  const known = dates(input);
  return [...dates(summary)].filter((d) => !known.has(d));
}

const FILLER = new Set(
  "a an the and or but of to in on for with at by from as is are was were be been being has have had his her its their he she it they this that these those will would can could after before about into over than then who what when where which not no also just new says said say".split(" "),
);

/** Content words, crudely stemmed so "makes", "making" and "made" share "mak". */
function contentStems(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of text.toLowerCase().split(/[^\p{L}\p{N}']+/u)) {
    const word = raw.replace(/'s$|'$/, "").replace(/^'+/, "");
    if (!word || FILLER.has(word)) continue;
    out.add(word.replace(/(?<=\p{L}{3})(?:ing|ed|es|e|s|ly)$/u, "").slice(0, 6));
  }
  return out;
}

/** True when the summary adds fewer than three content words to the headline. */
export function restatesHeadline(summary: string, headline: string): boolean {
  const known = contentStems(headline);
  let added = 0;
  for (const word of contentStems(summary)) if (!known.has(word)) added++;
  return added < 3;
}

/** Talk about the material instead of the event: "according to KVUE", "the description says", "results are not detailed here". */
const META =
  /\b(?:according to|descriptions?|the inputs?|other coverage|coverage group|cut off|reported|(?:the|a|another) (?:main |same |separate |other )?(?:story|article|headline|report|preview)s?|(?:not|n't) (?:been )?(?:detailed|given|provided|listed|specified|included|stated))\b/i;

/**
 * Turns a model reply into the summary to store, a skip, or a rejection with its reason. With
 * `headline`, a summary that only rewords it is rejected too.
 */
export function judgeReply(content: string, structured: boolean, input: string, headline?: string): Outcome {
  const reply = parseReply(content, structured);
  if (reply.kind === "skip") return reply;
  const reject = (reason: string, text: string, fix?: string): Outcome => ({ kind: "rejected", reason, text, ...(fix ? { fix } : {}) });
  if (URL_LIKE.test(reply.text)) return reject("contains a URL", reply.text, "That summary contains a link. Rewrite it as plain text.");
  if (/[{}]/.test(reply.text)) return reject("malformed reply", reply.text, "That reply was malformed. Send the summary again.");
  const text = stripMarkdown(reply.text);
  if (!text || SKIP.test(text)) return { kind: "skip" };
  const words = countWords(text);
  if (words > MAX_WORDS) return reject(`${words} words`, text, `That summary is ${words} words. Rewrite it in under 70.`);
  const meta = META.exec(text)?.[0];
  if (meta) {
    return reject(`talks about the source material ("${meta}")`, text, `That summary talks about the material ("${meta}"). Rewrite it to state only the facts themselves, or skip.`);
  }
  if (DASH.test(text)) {
    return reject("uses a dash", text, "That summary uses a dash. Rewrite it with commas or separate sentences, and no dashes.");
  }
  if (text.includes(";")) {
    return reject("uses a semicolon", text, "That summary uses a semicolon. Rewrite it as separate short sentences.");
  }
  for (const [pattern, plain] of STOCK_PHRASES) {
    const hit = pattern.exec(text)?.[0];
    if (hit) return reject(`stock phrase ("${hit}")`, text, `Rewrite that summary without "${hit}": ${plain}.`);
  }
  if (headline && restatesHeadline(text, headline)) {
    return reject("restates the headline", text, "That summary only restates the headline. Add the key details the material gives, or skip.");
  }
  const badDates = unseenDates(text, input);
  if (badDates.length > 0) {
    return reject(`dates not in the inputs: ${badDates.join(", ")}`, text, "That summary gives a month or date the material never states. Rewrite it with dates exactly as the material gives them, or none.");
  }
  // Dropped without a retry: a retry could just swap in a different unsupported number.
  const numbers = unseenNumbers(text, input);
  if (numbers.length > 0) return reject(`numbers not in the inputs: ${numbers.join(", ")}`, text);
  const terms = unseenTerms(text, input);
  if (terms.length > 0) {
    const list = terms.map((t) => `"${t}"`).join(", ");
    return reject(`terms not in the inputs: ${terms.join(", ")}`, text, `That summary uses ${list}, which the material never says. Rewrite it with only what the material states, or skip.`);
  }
  return { kind: "summary", text };
}
