import { TOPICS } from "../config/topics";
import type { StreamKey } from "./streams";
import type { Article, FeedKind } from "./types";

const KIND_LABELS: Record<Exclude<FeedKind, "article">, string> = {
  video: "Video",
  podcast: "Podcast",
  discussion: "Discussion",
};

/** Matched on the headline, most specific first ("women's basketball" before "basketball"). */
const SPORTS: readonly (readonly [RegExp, string])[] = [
  [/\bwomen['’]?s basketball\b/i, "Women's basketball"],
  [/\bmen['’]?s basketball\b/i, "Men's basketball"],
  [/\b(basketball|hoops)\b/i, "Basketball"],
  [/\bsoftball\b/i, "Softball"],
  [/\b(baseball|RHP|LHP|pitcher)\b/i, "Baseball"],
  [/\bvolleyball\b/i, "Volleyball"],
  [/\b(track and field|track & field)\b/i, "Track & field"],
  [/\bcross country\b/i, "Cross country"],
  [/\b(swimming|diving)\b/i, "Swimming & diving"],
  [/\bgolf\b/i, "Golf"],
  [/\btennis\b/i, "Tennis"],
  [/\bsoccer\b/i, "Soccer"],
  [/\browing\b/i, "Rowing"],
];

/**
 * The kicker above a headline, only when it tells the reader something the page does not:
 * the content kind (video, podcast, discussion) everywhere; on the home stream also Westlake,
 * and for other UT sports the sport named in the headline (else "Texas Sports"). Texas football
 * is the default and gets no label, and topic pages show no topic labels.
 */
export function storyLabel(article: Pick<Article, "kind" | "topics" | "title">, stream: StreamKey): string | undefined {
  if (article.kind !== "article") return KIND_LABELS[article.kind];
  if (stream !== "all") return undefined;
  if (article.topics.includes("westlake")) return TOPICS.westlake.label;
  if (article.topics.includes("texas-athletics") && !article.topics.includes("texas-football")) {
    const title = article.title;
    for (let i = 0; i < SPORTS.length; i++) {
      const entry = SPORTS[i]!;
      if (entry[0].test(title)) return entry[1];
    }
    return TOPICS["texas-athletics"].label;
  }
  return undefined;
}
