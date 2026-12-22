import { TRACKED_PEOPLE } from "../config/people";
import { PORTRAITS } from "../config/portraits";
import { WESTLAKE_COACHES } from "../config/westlake-schedule";
import { TEXAS_TEAM, westlakeEntities } from "./entity-data";
import { orderStream } from "./feed";
import { imageKey, type ImageSources, imageSources, resizedImageUrl } from "./images";
import { type PersonEntry, peopleDirectory } from "./people";
import { type QuickCard, type QuickPage, quickCard, quickPages, quickUrls } from "./quick";
import { rankClusters } from "./rank";
import { allClusters, BUILD_TIME, rankingContext, type StreamKey } from "./streams";
import type { Article } from "./types";

/**
 * Rings: the row of round pictures above a stream. People come first, from a fixed list in a
 * fixed order (the featured people in src/config/people.ts, then Westlake's coaches), so the row
 * doesn't reshuffle with each day's headlines; anyone with no story in freshDays is left out.
 * Each opens a Quick deck of that person's stories. Story rings (one story each, opening the
 * stream's own deck at it) fill the row when few people have stories.
 */
export const RINGS_CONFIG = {
  /** Rings after the "Top N" ring. */
  max: 12,
  /** Ring diameter in CSS pixels, for the image request. */
  size: 64,
  /** A featured person gets a ring and a deck with at least this many articles from the last freshDays. */
  minArticles: 1,
  freshDays: 30,
  /** Story rings top the row up to this many rings when fewer people qualify. */
  minRings: 5,
  /** Stories in a person's deck. */
  maxDeck: 30,
};

const DAY_MS = 24 * 60 * 60 * 1000;

export interface StoryRing {
  kind: "person" | "story";
  /** Cluster id of the first story it opens: `#s-<id>` in Quick and its "seen" record. */
  id: string;
  href: string;
  /** One or two words under the ring. */
  label: string;
  title: string;
  image: ImageSources;
  /** A photo of the person (src/config/portraits.ts), cropped to the face. */
  portrait?: boolean;
  /** Opening Quick card photo, warmed on pointer/focus intent before navigation. */
  hero?: ImageSources;
}

export interface StoryRings {
  /** Start of the stream's Quick deck. */
  deckHref: string;
  /** Opening Quick card photo for the stream's deck, warmed on pointer/focus intent. */
  deckHero?: ImageSources;
  total: number;
  rings: StoryRing[];
}

export interface PersonDeck {
  person: PersonEntry;
  page: QuickPage;
  /** Articles naming the person across the deck's stories. */
  articles: number;
}

/** Featured people in ring order: the people list, then Westlake's coaches. */
export function featuredPeople(): string[] {
  return [...new Set([...TRACKED_PEOPLE.map((p) => p.name), ...WESTLAKE_COACHES])];
}

export function personDeckUrl(slug: string): string {
  return `/quick/people/${slug}/`;
}

let opponents: Set<string> | undefined;

/**
 * A story ring's caption: the story's first tagged entity (a team as named, a person by last name),
 * else its section label without "Texas"/"Men's"/"Women's", so "Women's basketball" reads "Basketball".
 */
export function ringLabel(article: Pick<Article, "entities">, fallback: string): string {
  opponents ??= new Set([...TEXAS_TEAM.opponents, ...westlakeEntities().opponents]);
  const name = article.entities?.[0]?.trim();
  if (name) {
    if (opponents.has(name)) return name;
    const words = name.split(/\s+/);
    while (words.length > 1 && /^(jr\.?|sr\.?|ii|iii|iv)$/i.test(words[words.length - 1]!)) words.pop();
    return words[words.length - 1]!;
  }
  const short = fallback.replace(/^(?:texas|men['’]s|women['’]s)\s+/i, "");
  return short.charAt(0).toUpperCase() + short.slice(1);
}

let decksCache: PersonDeck[] | undefined;

/** Every featured person with at least minArticles recent articles, in featured order. */
export function personDecks(now = BUILD_TIME): PersonDeck[] {
  if (decksCache && now === BUILD_TIME) return decksCache;
  const directory = peopleDirectory(TEXAS_TEAM);
  const featured = featuredPeople();
  const wanted = new Set(featured);
  const cutoff = now.getTime() - RINGS_CONFIG.freshDays * DAY_MS;
  const byPerson = new Map<string, ReturnType<typeof allClusters>>();
  for (const cluster of allClusters()) {
    if (cluster.newestAt < cutoff) continue;
    for (const name of cluster.entities) {
      if (!wanted.has(name)) continue;
      const list = byPerson.get(name) ?? [];
      list.push(cluster);
      byPerson.set(name, list);
    }
  }
  const decks: PersonDeck[] = [];
  for (const name of featured) {
    const clusters = byPerson.get(name);
    const person = directory.get(name);
    if (!clusters || !person) continue;
    let articles = 0;
    for (const cluster of clusters) for (const a of cluster.articles) if (a.entities?.includes(name)) articles++;
    if (articles < RINGS_CONFIG.minArticles) continue;
    const items = orderStream(rankClusters(clusters, rankingContext()), { now }).slice(0, RINGS_CONFIG.maxDeck);
    const cards: QuickCard[] = items.map((item, i) => quickCard(item, "all", i, person.role));
    decks.push({ person, page: { key: "all", number: 1, total: cards.length, cards }, articles });
  }
  if (now === BUILD_TIME) decksCache = decks;
  return decks;
}

const ringsCache = new Map<StreamKey, StoryRings | undefined>();

export function storyRings(key: StreamKey): StoryRings | undefined {
  if (ringsCache.has(key)) return ringsCache.get(key);
  const first = quickPages(key)[0];
  let result: StoryRings | undefined;
  if (first && first.cards.length > 0) {
    const deckHref = quickUrls(key, 1).page;
    const rings: StoryRing[] = [];
    /** Pictures already in the row: two people in one story photo must not share it. */
    const used = new Set<string>();

    for (const deck of personDecks()) {
      if (key !== "all" && deck.person.topic !== key) continue;
      const pictured = deck.page.cards.filter((card) => card.article.image);
      const firstPictured = pictured[0];
      const portrait = PORTRAITS[deck.person.name];
      if (!firstPictured && !portrait) continue;
      // Without a portrait, prefer a CDN-resizable story photo for the 64px ring avatar so an
      // unresizable multi-megabyte image doesn't stall the strip.
      const photos = pictured.map((card) => card.article.image!.url);
      const resizable = photos.filter((url) => resizedImageUrl(url, RINGS_CONFIG.size * 2));
      const unused = (url: string) => !used.has(imageKey(url));
      const avatar = portrait?.url ?? resizable.find(unused) ?? resizable[0] ?? photos.find(unused) ?? photos[0]!;
      used.add(imageKey(avatar));
      rings.push({
        kind: "person",
        id: deck.page.cards[0]!.id,
        href: personDeckUrl(deck.person.slug),
        label: deck.person.short,
        title: `${deck.person.name}: ${deck.page.total} ${deck.page.total === 1 ? "story" : "stories"}`,
        image: imageSources(avatar, RINGS_CONFIG.size),
        ...(portrait ? { portrait: true } : {}),
        ...(firstPictured?.image ? { hero: firstPictured.image } : {}),
      });
      if (rings.length >= RINGS_CONFIG.max) break;
    }

    if (rings.length < RINGS_CONFIG.minRings) {
      // A caption already in the row ("Westlake" five times) says nothing: skip that story.
      const labels = new Set(rings.map((r) => r.label));
      for (const card of first.cards) {
        const url = card.article.image?.url;
        const label = ringLabel(card.article, card.label);
        if (!url || labels.has(label)) continue;
        labels.add(label);
        rings.push({
          kind: "story",
          id: card.id,
          href: `${deckHref}#s-${card.id}`,
          label,
          title: card.article.title,
          image: imageSources(url, RINGS_CONFIG.size),
          ...(card.image ? { hero: card.image } : {}),
        });
        if (rings.length >= RINGS_CONFIG.minRings) break;
      }
    }
    const deckHero = first.cards.find((c) => c.image)?.image;
    result = { deckHref, ...(deckHero ? { deckHero } : {}), total: first.total, rings };
  }
  ringsCache.set(key, result);
  return result;
}
