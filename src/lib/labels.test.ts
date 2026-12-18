import { describe, expect, it } from "vitest";
import { storyLabel } from "./labels";
import type { Article } from "./types";

const story = (title: string, topics: Article["topics"], kind: Article["kind"] = "article") => ({ title, topics, kind });

describe("storyLabel", () => {
  it("gives Texas football, the default, no label", () => {
    expect(storyLabel(story("2027 Texas football schedule announced", ["texas-football"]), "all")).toBeUndefined();
    expect(storyLabel(story("Scottie Scheffler, golf's crown jewel, visits Texas practice", ["texas-football", "texas-athletics"]), "all")).toBeUndefined();
  });

  it("labels Westlake and other UT sports on the home stream, naming the sport when the headline does", () => {
    expect(storyLabel(story("Westlake's season ends in state semifinals", ["westlake"]), "all")).toBe("Westlake");
    expect(storyLabel(story("Preston career-high leads No. 3 Women’s Basketball to 99-49 win", ["texas-athletics"]), "all")).toBe("Women's basketball");
    expect(storyLabel(story("No. 2/2 Men's Basketball preview: Memphis", ["texas-athletics"]), "all")).toBe("Men's basketball");
    expect(storyLabel(story("Texas RHP Brett Crossland to miss 2027 season", ["texas-athletics"]), "all")).toBe("Baseball");
    expect(storyLabel(story("No. 15 Volleyball’s Stafford named AVCA All-American", ["texas-athletics"]), "all")).toBe("Volleyball");
    expect(storyLabel(story("Longhorn Live to give Texas a new arena", ["texas-athletics"]), "all")).toBe("Texas Sports");
  });

  it("shows no topic labels on topic pages", () => {
    expect(storyLabel(story("Westlake's season ends in state semifinals", ["westlake"]), "westlake")).toBeUndefined();
    expect(storyLabel(story("No. 15 Volleyball falls to No. 1 Nebraska", ["texas-athletics"]), "texas-athletics")).toBeUndefined();
  });

  it("labels videos and podcasts everywhere", () => {
    expect(storyLabel(story("Boise State week: what to watch", ["texas-football"], "podcast"), "all")).toBe("Podcast");
    expect(storyLabel(story("Westlake highlights", ["westlake"], "video"), "westlake")).toBe("Video");
  });
});
