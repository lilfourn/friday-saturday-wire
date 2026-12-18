import raw from "../../data/articles.json";
import { withoutGenericImages } from "./images";
import { dedupeHeadlines } from "./select";
import type { Article } from "./types";

/**
 * Every stored article, newest first, with syndicated copies of the same headline removed and
 * stock or logo images (shared by 3 or more articles) dropped. Includes people-only stories.
 */
export const ALL_ARTICLES: Article[] = dedupeHeadlines(withoutGenericImages(raw as Article[]));

/** Articles with a topic: streams, RSS, search and everything but people decks use these. */
export const ARTICLES: Article[] = ALL_ARTICLES.filter((a) => a.topics.length > 0);
