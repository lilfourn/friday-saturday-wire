import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { formatReplies } from "./data";
import { isClean, mergeThreads, parseCount, parseForumListing, repliesGained, type StoredThread, THREAD_FORUMS, threadScore, trendingThreads } from "./threads";

const HOUR = 60 * 60 * 1000;
const NOW = new Date("2026-12-19T21:00:00Z");
const ago = (h: number) => new Date(NOW.getTime() - h * HOUR).toISOString();
const FOOTBALL = THREAD_FORUMS[0];

function thread(partial: Partial<StoredThread>): StoredThread {
  return {
    id: "1",
    title: "Texas Basketball 2026-2027",
    url: "https://surlyhorns.com/board/topic/1-x/",
    startedAt: ago(24 * 300),
    lastPostAt: ago(0.2),
    replies: 2000,
    hot: false,
    pinned: false,
    forum: "Football",
    topics: ["texas-football"],
    samples: [],
    ...partial,
  };
}

describe("parseForumListing", () => {
  const html = readFileSync(new URL("./fixtures/forum-listing.html", import.meta.url), "utf8");

  it("reads title, link, counts, times and the board's Hot badge", () => {
    const rows = parseForumListing(html);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual({
      id: "51905",
      title: "Texas vs Boise St - 2:30pm on TNT/HBO Max/VH1",
      url: "https://surlyhorns.com/board/topic/51905-texas-vs-boise-st-230pm-on-tnthbo-maxvh1/",
      startedAt: "2026-12-19T15:59:14.000Z",
      lastPostAt: "2026-12-19T20:46:30.000Z",
      replies: 110,
      hot: true,
      pinned: true,
    });
    expect(rows[1]).toMatchObject({ hot: false, pinned: true });
  });

  it("returns nothing for a page without topic rows", () => {
    expect(parseForumListing("<html><body>Just a moment...</body></html>")).toEqual([]);
  });
});

describe("helpers", () => {
  it("parses the board's counts", () => {
    expect(parseCount("110")).toBe(110);
    expect(parseCount("2.2k")).toBe(2200);
    expect(parseCount("1,204")).toBe(1204);
    expect(parseCount("lots")).toBeUndefined();
  });

  it("formats replies", () => {
    expect(formatReplies(1)).toBe("1 reply");
    expect(formatReplies(162)).toBe("162 replies");
    expect(formatReplies(2200)).toBe("2.2k replies");
    expect(formatReplies(3000)).toBe("3k replies");
  });

  it("leaves out profane titles", () => {
    expect(isClean("Texas O-line talk")).toBe(true);
    expect(isClean("Fuck you Chip Brown!!!!")).toBe(false);
    expect(isClean("Rasheem Biles is a bad MFer")).toBe(false);
    expect(isClean("It's Friday, assholes")).toBe(false);
    expect(isClean("Tell me about Texas Tech")).toBe(true);
    expect(isClean("Hunter Dickinson transfer thoughts")).toBe(true);
    expect(isClean("Tailgate cocktail recipes")).toBe(true);
    expect(isClean("Dick Vitale calls the game")).toBe(false);
    expect(isClean("Ref is a retard")).toBe(false);
  });
});

describe("trending", () => {
  it("counts replies since our sample from the start of the window", () => {
    const t = thread({ replies: 2300, samples: [[ago(14), 2000], [ago(11), 2100], [ago(1), 2290]] });
    expect(repliesGained(t, NOW)).toBe(200);
  });

  it("counts every reply of a thread started inside the window", () => {
    expect(repliesGained(thread({ startedAt: ago(5), replies: 160 }), NOW)).toBe(160);
  });

  it("estimates from the lifetime rate before there is an hour of history", () => {
    expect(repliesGained(thread({ startedAt: ago(120), replies: 1000, samples: [[ago(0.1), 1000]] }), NOW)).toBe(100);
  });

  it("drops idle threads and favors the board's Hot badge and fresh posts", () => {
    expect(threadScore(thread({ lastPostAt: ago(13), startedAt: ago(5), replies: 500 }), NOW)).toBe(0);
    const hot = thread({ id: "a", hot: true, startedAt: ago(48), replies: 10, samples: [[ago(12), 10]] });
    const quiet = thread({ id: "b", startedAt: ago(48), replies: 30, samples: [[ago(12), 10]] });
    expect(trendingThreads({ updatedAt: "", threads: [quiet, hot] }, NOW).map((t) => t.thread.id)).toEqual(["a", "b"]);
  });

  it("filters by section and skips profane titles", () => {
    const store = {
      updatedAt: "",
      threads: [
        thread({ id: "f", startedAt: ago(2), replies: 50 }),
        thread({ id: "b", startedAt: ago(2), replies: 40, forum: "Basketball", topics: ["texas-athletics"] }),
        thread({ id: "x", startedAt: ago(2), replies: 90, title: "GEORGIA CAN SUCK MY DICK" }),
      ],
    };
    expect(trendingThreads(store, NOW).map((t) => t.thread.id)).toEqual(["f", "b"]);
    expect(trendingThreads(store, NOW, { topic: "texas-athletics" }).map((t) => t.thread.id)).toEqual(["b"]);
  });
});

describe("mergeThreads", () => {
  const listed = { id: "1", title: "T", url: "https://surlyhorns.com/board/topic/1-t/", startedAt: ago(48), lastPostAt: ago(0.1), replies: 120, hot: false, pinned: false };

  it("adds at most one sample an hour and keeps a day of them", () => {
    const first = mergeThreads(undefined, [{ forum: FOOTBALL, threads: [listed] }], new Date(NOW.getTime() - 30 * 60 * 1000));
    const second = mergeThreads(first, [{ forum: FOOTBALL, threads: [{ ...listed, replies: 130 }] }], NOW);
    expect(second.threads[0]!.samples).toHaveLength(1);
    expect(second.threads[0]!.replies).toBe(130);
    const old = { ...second, threads: [{ ...second.threads[0]!, samples: [[ago(30), 50], [ago(2), 100]] as [string, number][] }] };
    expect(mergeThreads(old, [{ forum: FOOTBALL, threads: [listed] }], NOW).threads[0]!.samples.map((s) => s[1])).toEqual([100, 120]);
  });

  it("keeps a forum's threads when its fetch failed, and drops threads idle for a day", () => {
    const prev = mergeThreads(undefined, [{ forum: FOOTBALL, threads: [listed, { ...listed, id: "2", lastPostAt: ago(30) }] }], NOW);
    expect(prev.threads.map((t) => t.id)).toEqual(["1"]);
    expect(mergeThreads(prev, [], NOW).threads.map((t) => t.id)).toEqual(["1"]);
  });
});
