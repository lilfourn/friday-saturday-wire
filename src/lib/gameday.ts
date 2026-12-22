import { type Cluster, displayLead, otherOutletArticles } from "./cluster";
import { buildEntityIndex, type ScheduleGame, tagEntities } from "./entities";
import { nextGame } from "./rank";
import type { Article } from "./types";

/**
 * The game guide at /gameday/: one Texas football game at a time, with its details and the stories
 * about it. It follows data/schedule.json, so it moves on to the next game by itself.
 */
export const GAMEDAY_CONFIG = {
  /** The page stays on a game this long after kickoff, to show the final and its coverage. */
  stayHours: 36,
  /** A story first published this long after kickoff is about the result, as in nextGame. */
  gameHours: 4,
  lookbackDays: 30,
  maxPerSection: 5,
} as const;

const HOUR_MS = 60 * 60 * 1000;

/** Without a kickoff time, 18:00 UTC stands in: noon in Austin in winter, 1 p.m. in daylight time. */
export function kickoffMs(game: Pick<ScheduleGame, "date" | "kickoff">): number {
  return Date.parse(game.kickoff ?? `${game.date}T18:00:00Z`);
}

/** The game under way or just played, else the next one, else the season's last. */
export function focusGame(schedule: ScheduleGame[], now: Date): ScheduleGame | undefined {
  const nowMs = now.getTime();
  const last = schedule.filter((g) => kickoffMs(g) <= nowMs).sort((a, b) => kickoffMs(b) - kickoffMs(a))[0];
  if (last && nowMs - kickoffMs(last) < GAMEDAY_CONFIG.stayHours * HOUR_MS) return last;
  return nextGame(schedule, now) ?? last;
}

/** "CFP Quarterfinal / Rose Bowl" is the Rose Bowl, a CFP Quarterfinal. */
export function eventParts(event: string | undefined): { bowl?: string; round?: string } {
  const parts = (event ?? "").split("/").map((p) => p.trim()).filter(Boolean);
  const bowl = parts.find((p) => /\bBowl\b/.test(p));
  const round = parts.find((p) => p !== bowl);
  return { ...(bowl ? { bowl } : {}), ...(round ? { round } : {}) };
}

/** "11-3" from the results so far, with ties only when there are any. */
export function seasonRecord(games: readonly { result?: string }[]): string {
  const count = (outcome: string) => games.filter((g) => g.result?.startsWith(`${outcome} `)).length;
  const ties = count("T");
  return `${count("W")}-${count("L")}${ties ? `-${ties}` : ""}`;
}

export interface GuideStory {
  cluster: Cluster;
  article: Article;
  also: Article[];
}

export interface GuideSection {
  title: string;
  stories: GuideStory[];
}

/** Betting and forecasts, not "picks Texas" (a recruit) or "fan favorite". */
const ODDS =
  /\b(odds|point spread|favored|underdogs?|predictions?|predicts?|expert picks|betting|moneyline|(?:point|slight|slim|heavy|big) favou?rites?|favou?rites? (?:over|vs|against))\b/i;

/**
 * Whether text is about a game: `opponent` and `game` (the opponent or the bowl), and `other` for
 * another opponent on the schedule. Schools match as they do in entity tags, so "Georgia Tech" is
 * not Georgia and "Florida State" is not Florida.
 */
export function gameMatcher(game: ScheduleGame, schedule: readonly ScheduleGame[]) {
  const opponents = [...new Set([game.opponent, ...schedule.map((g) => g.opponent)])];
  const index = buildEntityIndex({ players: [], coaches: [], opponents }, { coaches: [], opponents: [] });
  const { bowl } = eventParts(game.event);
  return (text: string) => {
    const schools = tagEntities(index, text, undefined, ["texas-football"]);
    const opponent = schools.includes(game.opponent);
    return { opponent, game: opponent || Boolean(bowl && text.includes(bowl)), other: schools.some((s) => s !== game.opponent) };
  };
}

/** Football stories about the game, newest first: they name the opponent or the bowl, and no other opponent in the headline. */
export function guideStories(game: ScheduleGame, schedule: readonly ScheduleGame[], clusters: readonly Cluster[], now: Date): GuideStory[] {
  const match = gameMatcher(game, schedule);
  const cutoff = Math.min(now.getTime(), kickoffMs(game)) - GAMEDAY_CONFIG.lookbackDays * 24 * HOUR_MS;
  return clusters
    .filter((c) => c.topics.includes("texas-football") && c.newestAt >= cutoff)
    .map((cluster) => ({ cluster, article: displayLead(cluster, "texas-football") }))
    .filter(({ article }) => {
      const title = match(article.title);
      return match(`${article.title}\n${article.snippet ?? ""}`).game && (title.opponent || !title.other);
    })
    .sort((a, b) => b.article.publishedAt.localeCompare(a.article.publishedAt) || a.cluster.id.localeCompare(b.cluster.id))
    .map((s) => ({ ...s, also: otherOutletArticles(s.cluster, s.article) }));
}

/** The guide's sections in page order, each story in the first one it fits. Empty sections are left out. */
export function guideSections(game: ScheduleGame, schedule: readonly ScheduleGame[], stories: readonly GuideStory[]): GuideSection[] {
  const match = gameMatcher(game, schedule);
  const { bowl } = eventParts(game.event);
  const over = kickoffMs(game) + GAMEDAY_CONFIG.gameHours * HOUR_MS;
  const sections: { title: string; fits: (s: GuideStory) => boolean }[] = [
    { title: "After the game", fits: (s) => Date.parse(s.cluster.lead.publishedAt) >= over },
    { title: "Podcasts and video", fits: (s) => s.article.kind !== "article" },
    { title: "Odds and predictions", fits: (s) => ODDS.test(s.article.title) },
    { title: game.opponent, fits: (s) => match(s.article.title).opponent },
    { title: bowl ? `Road to the ${bowl}` : "More on the game", fits: () => true },
  ];
  const filled = sections.map(({ title }) => ({ title, stories: [] as GuideStory[] }));
  for (const story of stories) {
    const section = filled[sections.findIndex((s) => s.fits(story))]!;
    if (section.stories.length < GAMEDAY_CONFIG.maxPerSection) section.stories.push(story);
  }
  // Audio and video go last: the page is for reading first.
  const [after, media, ...rest] = filled;
  return [after!, ...rest, media!].filter((s) => s.stories.length > 0);
}
