import rss from "@astrojs/rss";
import type { APIRoute } from "astro";
import { SITE_NAME, TAGLINE } from "../config/site";
import { TOPICS } from "../config/topics";
import { ARTICLES } from "../lib/data";

export const GET: APIRoute = (context) =>
  rss({
    title: SITE_NAME,
    description: TAGLINE,
    site: context.site!,
    items: ARTICLES.slice(0, 50).map((article) => ({
      title: article.title,
      link: article.url,
      pubDate: new Date(article.publishedAt),
      ...(article.snippet ? { description: article.snippet } : {}),
      categories: article.topics.map((topic) => TOPICS[topic].title),
    })),
  });
