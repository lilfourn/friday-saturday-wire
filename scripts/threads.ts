// Reads the first listing page of each Surly Horns forum in THREAD_FORUMS through the polite
// client (robots.txt, 10 s between requests) and updates data/threads.json for the build.
import { readFile, writeFile } from "node:fs/promises";
import { DEFAULT_SITE_URL } from "../src/config/site";
import { PoliteClient } from "../src/lib/sources";
import { userAgentFor } from "../src/lib/sources/http";
import { type ListedThread, mergeThreads, parseForumListing, THREAD_FORUMS, THREADS_BASE, THREADS_CRAWL_GAP_MS, type ThreadStore, trendingThreads } from "../src/lib/threads/threads";

const THREADS_PATH = new URL("../data/threads.json", import.meta.url);

function warn(message: string): void {
  console.warn(process.env.GITHUB_ACTIONS ? `::warning::${message}` : `warning: ${message}`);
}

async function main(): Promise<void> {
  const now = new Date();
  const previous = await readFile(THREADS_PATH, "utf8")
    .then((text) => JSON.parse(text) as ThreadStore)
    .catch(() => undefined);
  const client = new PoliteClient({ userAgent: userAgentFor(process.env.SITE_URL || DEFAULT_SITE_URL), concurrency: 1 });

  const listings: { forum: (typeof THREAD_FORUMS)[number]; threads: ListedThread[] }[] = [];
  for (const forum of THREAD_FORUMS) {
    const url = `${THREADS_BASE}forum/${forum.id}/`;
    try {
      const result = await client.get(url, "text/html", { purpose: "crawl", minGapMs: THREADS_CRAWL_GAP_MS, maxBytes: 2_000_000 });
      if (result.status !== "ok") {
        warn(`threads: ${url} returned ${result.status}; keeping stored threads`);
        continue;
      }
      const threads = parseForumListing(result.body);
      // An empty listing means the markup changed or we got a challenge page: keep what we had.
      if (threads.length === 0) warn(`threads: no topics parsed from ${url}`);
      else listings.push({ forum, threads });
    } catch (error) {
      warn(`threads: ${url} failed: ${(error as Error).message}`);
    }
  }

  const store = mergeThreads(previous, listings, now);
  const next = `${JSON.stringify(store, null, 2)}\n`;
  // updatedAt alone changing is not worth a write.
  const unchanged = previous && JSON.stringify({ ...previous, updatedAt: "" }) === JSON.stringify({ ...store, updatedAt: "" });
  if (!unchanged) await writeFile(THREADS_PATH, next);
  const top = trendingThreads(store, now)
    .map((t, i) => `  ${i + 1}. [${t.thread.forum}${t.thread.hot ? ", hot" : ""}, +${t.gained}] ${t.thread.title}`)
    .join("\n");
  console.log(`threads: ${listings.length}/${THREAD_FORUMS.length} forums read, ${store.threads.length} active threads stored\n${top}`);
}

await main();
