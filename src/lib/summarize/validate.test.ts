import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  countWords,
  extractNumbers,
  judgeReply,
  MAX_WORDS,
  parseReply,
  restatesHeadline,
  stripMarkdown,
  unseenDates,
  unseenNumbers,
  unseenTerms,
} from "./validate";

const INPUT = "No. 5 Texas faces No. 12 Boise State on Saturday in the first round of the College Football Playoff. Texas won 31-17 last week before 101,000 fans.";

describe("parseReply", () => {
  it("reads structured replies", () => {
    expect(parseReply('{"summary": null}', true)).toEqual({ kind: "skip" });
    expect(parseReply('{"summary": "SKIP"}', true)).toEqual({ kind: "skip" });
    expect(parseReply('{"summary": "Texas plays Saturday."}', true)).toEqual({ kind: "text", text: "Texas plays Saturday." });
    expect(parseReply('```json\n{"summary": "Texas plays."}\n```', true)).toEqual({ kind: "text", text: "Texas plays." });
  });

  it("reads plain replies, including SKIP variants", () => {
    for (const reply of ["SKIP", " SKIP. ", "SKIP - not enough", "**SKIP**", ""]) {
      expect(parseReply(reply, false)).toEqual({ kind: "skip" });
    }
    expect(parseReply("Texas plays Saturday.", false)).toEqual({ kind: "text", text: "Texas plays Saturday." });
    expect(parseReply("Skipping practice is not an option, the coach said.", false).kind).toBe("text");
  });
});

describe("stripMarkdown", () => {
  it("removes markdown, emoji and wrapping quotes", () => {
    expect(stripMarkdown("## Recap\n- **Texas** won.\n- It was _close_. 🏈")).toBe("Recap Texas won. It was close.");
    expect(stripMarkdown('"Texas won."')).toBe("Texas won.");
    expect(stripMarkdown("Use `code` here")).toBe("Use code here");
  });

  it("keeps ordinary punctuation and numbers", () => {
    expect(stripMarkdown("No. 5 Texas won 31-17; Boise State's run ended.")).toBe("No. 5 Texas won 31-17; Boise State's run ended.");
  });
});

describe("extractNumbers", () => {
  it("normalizes digits and words", () => {
    expect([...extractNumbers("101,000 fans, 05 picks, 3.50 yards, twenty-one points, fifth-ranked, 6A")].sort()).toEqual(
      ["101000", "21", "3.5", "5", "6"].sort(),
    );
  });

  it("does not demand ambiguous words from a summary", () => {
    expect([...extractNumbers("one of the first teams in the second half", "summary")]).toEqual([]);
    expect([...extractNumbers("one of the first teams")]).toEqual(["1"]);
  });

  it("expands scaled amounts", () => {
    expect([...extractNumbers("$100K and $1.1M and 2 million fans")].sort()).toEqual(["100000", "1100000", "2000000"]);
    expect(unseenNumbers("Three players earned honors.", "Football trio earn All-America honors")).toEqual([]);
    expect(unseenNumbers("A trio earned honors.", "Three players earned honors")).toEqual([]);
    expect(unseenNumbers("Four players earned honors.", "Football trio earn honors")).toEqual(["4"]);
    expect([...extractNumbers("ran the 100m in 10.2")].sort()).toEqual(["10.2", "100"]);
  });
});

describe("unseenNumbers", () => {
  it("accepts numbers stated in the inputs, in digits or words", () => {
    expect(unseenNumbers("Fifth-ranked Texas meets 12th-seeded Boise State after a 31-17 win in front of 101,000.", INPUT)).toEqual([]);
  });

  it("accepts a scaled amount written another way, and rejects one changed in size", () => {
    expect(unseenNumbers("Manning donated $100,000.", "Arch Manning donates $100K to Austin nonprofit")).toEqual([]);
    expect(unseenNumbers("Manning donated $100K.", "Arch Manning donates $100,000")).toEqual([]);
    expect(unseenNumbers("Manning donated $100.", "Arch Manning donates $100K")).toEqual(["100"]);
    expect(unseenNumbers("The deal is worth $100K.", "The deal is worth $100")).toEqual(["100000"]);
  });

  it("flags numbers the inputs never state", () => {
    expect(unseenNumbers("Texas won 31-14 for its 11th win.", INPUT)).toEqual(["14", "11"]);
    expect(unseenNumbers("Texas has won three straight.", INPUT)).toEqual(["3"]);
  });

  it("passes any summary built only from the inputs' numbers", () => {
    const known = ["5", "12", "31", "17", "101,000"];
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...known), { maxLength: 6 }), fc.array(fc.constantFrom("Texas", "won", "the", "game"), { maxLength: 6 }), (nums, words) => {
        const summary = [...nums, ...words].join(" ");
        expect(unseenNumbers(summary, INPUT)).toEqual([]);
      }),
    );
  });
});

describe("judgeReply", () => {
  const ok = "Texas opens the College Football Playoff against Boise State on Saturday after a 31-17 win last week.";

  it("returns a valid summary as plain text", () => {
    expect(judgeReply(JSON.stringify({ summary: `**${ok}**` }), true, INPUT)).toEqual({ kind: "summary", text: ok });
  });

  it("treats SKIP and null as a skip", () => {
    expect(judgeReply('{"summary": null}', true, INPUT)).toEqual({ kind: "skip" });
    expect(judgeReply("SKIP", false, INPUT)).toEqual({ kind: "skip" });
  });

  it(`rejects replies over ${MAX_WORDS} words`, () => {
    const atCap = Array.from({ length: MAX_WORDS }, () => "word").join(" ");
    expect(judgeReply(atCap, false, INPUT).kind).toBe("summary");
    const over = `${atCap} more`;
    expect(judgeReply(over, false, INPUT)).toMatchObject({ kind: "rejected", reason: `${MAX_WORDS + 1} words` });
    expect(countWords("Texas — won, 31-17 .")).toBe(3);
  });

  it("rejects URLs, bare domains and markdown links", () => {
    for (const reply of [`${ok} More at https://example.com/x.`, `${ok} See www.example.com.`, `${ok} Read it on texassports.com.`, `[Texas](https://x.y) won.`]) {
      expect(judgeReply(reply, false, INPUT)).toMatchObject({ kind: "rejected", reason: "contains a URL" });
    }
  });

  it("rejects summaries with numbers not in the inputs, with no retry", () => {
    const outcome = judgeReply("Texas beat Boise State 31-14.", false, INPUT);
    expect(outcome).toMatchObject({ kind: "rejected", reason: "numbers not in the inputs: 14" });
    expect(outcome).not.toHaveProperty("fix");
  });

  it("offers a correction for every other rejection", () => {
    for (const reply of [`${ok} https://x.com`, `${ok} Coach Steve Sarkisian agreed.`, `${ok} The description is cut off.`, Array.from({ length: 120 }, () => "word").join(" ")]) {
      const outcome = judgeReply(reply, false, INPUT);
      expect(outcome.kind).toBe("rejected");
      expect(outcome).toHaveProperty("fix");
    }
  });

  it("rejects summaries with names or positions not in the inputs", () => {
    expect(judgeReply(`${ok} Coach Steve Sarkisian called it a big win.`, false, INPUT)).toMatchObject({
      kind: "rejected",
      reason: "terms not in the inputs: Steve, Sarkisian",
    });
  });

  it("rejects summaries that talk about the material instead of the event (live runs, 2026-12-16)", () => {
    for (const reply of [
      "Texas plays Boise State in the College Football Playoff. The inputs provide little more beyond that stretch, so no further details are included.",
      "Texas plays Boise State on Saturday, according to KVUE.",
      "Texas plays Boise State. The description says the rest of that detail is cut off.",
      "Texas plays Boise State. A separate report in the same coverage group mentions the game.",
      "Texas plays Boise State. The report comes as the College Football Playoff begins.",
      "No. 5 Texas and No. 12 Boise State meet this week, and a preview says the Broncos' balanced offense is looking to pull off an upset.",
      "Westlake beat Dripping Springs 41-22. Four other Central Texas teams also played in regional finals, though their results are not detailed here.",
    ]) {
      expect(judgeReply(reply, false, INPUT)).toMatchObject({ kind: "rejected" });
      expect((judgeReply(reply, false, INPUT) as { reason: string }).reason).toMatch(/^talks about the source material/);
    }
  });

  it("rejects a JSON reply nested inside the summary text", () => {
    // A real reply from a run with more reasoning effort, cut off at max_tokens.
    const nested = JSON.stringify({ summary: '{"summary": "Westlake held a 27-14 lead over C.E. King at halftime,' });
    expect(judgeReply(nested, true, INPUT)).toMatchObject({ kind: "rejected", reason: "malformed reply" });
  });
});

describe("unseenTerms", () => {
  const manningInput =
    "KVUE\nArch Manning donates $100K to Austin nonprofit to help NICU families\nManning's donation builds on his relationship with families and patients at St. David's HealthCare hospitals.";

  it("flags a position the inputs never give (live run, 2026-12-16)", () => {
    const summary =
      "Texas quarterback Arch Manning has donated $100,000 to an Austin nonprofit that supports families with babies in neonatal intensive care units (NICUs). The gift builds on his existing relationship with families and patients at St. David's HealthCare hospitals.";
    expect(unseenTerms(summary, manningInput)).toEqual(["quarterback"]);
    expect(unseenTerms(summary.replace("Texas quarterback ", ""), manningInput)).toEqual([]);
  });

  it("accepts roster abbreviations, plurals and possessives from the inputs", () => {
    const input = "UNT WR Justin Stevenson to enter the portal as the No. 5 Texas Longhorns prepare for the Boise State Broncos.";
    expect(unseenTerms("UNT wide receiver Justin Stevenson will enter the portal. The Longhorn's next game is against Boise State.", input)).toEqual([]);
    expect(unseenTerms("Stevenson, a junior wide receiver, will enter the portal.", input)).toEqual(["junior"]);
  });

  it("accepts an expanded acronym from the inputs (live run, 2026-12-16)", () => {
    const input = "No. 5 Texas vs No. 12 Boise State opponent preview: Balanced Broncos offense looks to upset Longhorns in CFP";
    expect(unseenTerms("No. 5 Texas faces No. 12 Boise State in the College Football Playoff this week.", input)).toEqual([]);
    expect(unseenTerms("Texas faces Boise State in the College Football Championship.", input)).toEqual(["College", "Football", "Championship"]);
  });

  it("flags invented names, places and days", () => {
    expect(unseenTerms("Texas plays Boise State on Saturday in Austin.", "Texas plays Boise State.")).toEqual(["Saturday", "Austin"]);
  });

  it("rejects unsupported malformed role plurals without throwing during refresh", () => {
    for (const role of ["freshmens", "linemens", "offensive linemens"]) {
      const outcome = judgeReply("Texas signs " + role + ".", false, "Texas signed players.");
      expect(outcome.kind).toBe("rejected");
    }
  });

  it("accepts irregular man/men plurals for roles (lineman/linemen, freshman/freshmen)", () => {
    expect(unseenTerms("Texas added offensive lineman John Doe.", "Texas added offensive linemen John Doe.")).toEqual([]);
    expect(unseenTerms("Texas added freshman John Doe.", "Texas added freshmen John Doe and Jane Doe.")).toEqual([]);
    expect(unseenTerms("Texas added offensive linemen John Doe.", "Texas added offensive lineman John Doe.")).toEqual([]);
  });

  it("does not let standalone So, K, or P falsely ground sophomore, kicker, or punter", () => {
    expect(unseenTerms("The sophomore John Doe scored.", "So John Doe scored for Texas.")).toEqual(["sophomore"]);
    expect(unseenTerms("The kicker John Doe scored.", "John Doe played at Darrell K Royal Stadium.")).toEqual(["kicker"]);
    expect(unseenTerms("The punter John Doe kicked.", "John Doe (P.J.) kicked for Texas.")).toEqual(["punter"]);
    expect(unseenTerms("The sophomore John Doe scored.", "Sophomore John Doe scored for Texas.")).toEqual([]);
    expect(unseenTerms("The kicker John Doe scored.", "Texas kicker John Doe scored.")).toEqual([]);
  });
});

describe("style checks", () => {
  const ok = "Texas faces Boise State on Saturday in the first round of the College Football Playoff.";

  it("rejects dashes and semicolons with a fix for the retry", () => {
    expect(judgeReply(`${ok.slice(0, -1)} \u2014 a home game.`, false, INPUT)).toMatchObject({ kind: "rejected", reason: "uses a dash", fix: expect.any(String) });
    expect(judgeReply("Texas faces Boise State \u2013 at home.", false, INPUT)).toMatchObject({ reason: "uses a dash" });
    expect(judgeReply("Texas faces Boise State - at home.", false, INPUT)).toMatchObject({ reason: "uses a dash" });
    expect(judgeReply("Texas faces Boise State on Saturday; Texas won 31-17 last week.", false, INPUT)).toMatchObject({ reason: "uses a semicolon" });
    // Hyphenated words and scores are fine.
    expect(judgeReply("Texas won 31-17 last week and faces Boise State in a first-round game.", false, INPUT)).toMatchObject({ kind: "summary" });
  });

  it("rejects stock phrases in lowercase but not proper nouns", () => {
    expect(judgeReply("Texas faces Boise State amid a playoff push.", false, INPUT)).toMatchObject({ reason: 'stock phrase ("amid")' });
    expect(judgeReply("The win underscores Texas' depth before Boise State.", false, INPUT)).toMatchObject({ reason: 'stock phrase ("underscores")' });
    expect(judgeReply("Texas plays in the Players Era Showcase.", false, "Texas plays in the Players Era Showcase this week.")).toMatchObject({ kind: "summary" });
  });

  it("rejects a month or date the inputs never give", () => {
    expect(unseenDates("Texas plays Saturday, September 19.", "Texas plays Boise State on Dec. 19.")).toEqual(["9", "9-19"]);
    expect(unseenDates("Texas plays Dec. 19.", "Texas plays Boise State on December 19.")).toEqual([]);
    expect(unseenDates("The game is in December.", "Texas plays Dec. 19.")).toEqual([]);
    expect(judgeReply("Texas faces Boise State on Saturday, September 19, in the first round.", false, INPUT)).toMatchObject({ reason: "dates not in the inputs: 9, 9-19" });
  });

  it("spots a summary that only rewords the headline", () => {
    const headline = "ESPN analyst makes the case for Arch Manning coming back to Texas in 2027";
    expect(restatesHeadline("An ESPN analyst is making the case for Arch Manning to return to Texas in 2027.", headline)).toBe(true);
    expect(restatesHeadline("Dan Orlovsky says Manning's accuracy and decisions against the blitz need another year of work.", headline)).toBe(false);
    expect(judgeReply("An ESPN analyst made the case for Arch Manning to return to Texas in 2027.", false, `${headline}. More.`, headline)).toMatchObject({
      reason: "restates the headline",
    });
  });
});
