import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { cleanTitle, decodeEntities, firstSentence, htmlToText, makeSnippet, normalizeTitle, truncateWords } from "./text";

describe("decodeEntities", () => {
  it("decodes named, decimal and hex entities once", () => {
    expect(decodeEntities("Westlake&#039;s A &amp; M &#x2019; &hellip; &rsquo;")).toBe("Westlake's A & M ’ … ’");
    expect(decodeEntities("&amp;amp;")).toBe("&amp;");
  });

  it("leaves unknown or invalid entities alone", () => {
    expect(decodeEntities("&bogus; &#0; &#xD800;")).toBe("&bogus; &#0; &#xD800;");
  });
});

describe("cleanTitle", () => {
  it("keeps the headline wording exactly, including publisher suffixes", () => {
    expect(cleanTitle("  Texas falls to Georgia - KXAN.com \n")).toBe("Texas falls to Georgia - KXAN.com");
    expect(cleanTitle("Arch Manning hit hard. &#039;He battled,&#039; Sarkisian says")).toBe(
      "Arch Manning hit hard. 'He battled,' Sarkisian says",
    );
  });

  it("removes markup from HTML-typed titles without touching text like <3", () => {
    expect(cleanTitle("<em>Texas</em> wins")).toBe("Texas wins");
    expect(cleanTitle("Fans <3 the Horns")).toBe("Fans <3 the Horns");
  });
});

describe("htmlToText", () => {
  it("drops tags, scripts, styles and comments", () => {
    expect(htmlToText('<p>Hi <b>there</b></p><script>alert(1)</script><style>p{}</style><!-- x -->&amp; bye')).toBe(
      "Hi there & bye",
    );
  });
});

describe("firstSentence", () => {
  it("stops at the first sentence end", () => {
    expect(firstSentence("Texas won 34-17. The Longhorns advance.")).toBe("Texas won 34-17.");
    expect(firstSentence("What a game! Next up: Georgia.")).toBe("What a game!");
  });

  it("does not stop at initials or abbreviations", () => {
    expect(firstSentence("Westlake lost to C.E. King in the semifinals. More later.")).toBe(
      "Westlake lost to C.E. King in the semifinals.",
    );
    expect(firstSentence("No. 3 Texas beat No. 1 Georgia. Wow.")).toBe("No. 3 Texas beat No. 1 Georgia.");
    expect(firstSentence("The U.S. team won. Then lost.")).toBe("The U.S. team won.");
  });

  it("returns the whole text when there is no sentence end", () => {
    expect(firstSentence("No period here")).toBe("No period here");
  });
});

describe("truncateWords", () => {
  it("cuts on a word boundary and adds an ellipsis within the limit", () => {
    expect(truncateWords("one two three four", 12)).toBe("one two…");
  });

  it("never exceeds the limit and keeps a prefix of the input", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 400 }), fc.integer({ min: 10, max: 200 }), (text, max) => {
        const out = truncateWords(text, max);
        expect(out.length).toBeLessThanOrEqual(max);
        if (out === text) return;
        expect(out.endsWith("…")).toBe(true);
        expect(text.startsWith(out.slice(0, -1))).toBe(true);
      }),
    );
  });
});

describe("makeSnippet", () => {
  it("takes one sentence from the description HTML", () => {
    expect(
      makeSnippet("<p>The postseason accolades continue piling up for Texas football. Four players earned honors.</p>"),
    ).toBe("The postseason accolades continue piling up for Texas football.");
  });

  it("caps a long first sentence at 160 characters on a word boundary", () => {
    const long = `${"word ".repeat(60)}end.`;
    const snippet = makeSnippet(long)!;
    expect(snippet.length).toBeLessThanOrEqual(160);
    expect(snippet).toMatch(/word…$/);
  });

  it("returns undefined for empty descriptions", () => {
    expect(makeSnippet(undefined)).toBeUndefined();
    expect(makeSnippet("<p> </p>")).toBeUndefined();
  });

  it("is always plain text of at most 160 characters", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 600 }), (html) => {
        const snippet = makeSnippet(html);
        if (snippet === undefined) return;
        expect(snippet.length).toBeLessThanOrEqual(160);
        expect(snippet).toBe(snippet.trim());
        expect(snippet).not.toMatch(/<\/?[a-z][^>]*>/i);
      }),
    );
  });
});

describe("normalizeTitle", () => {
  it("ignores case, punctuation, curly quotes and accents", () => {
    expect(normalizeTitle("Westlake’s season ENDS — in semis!")).toBe(normalizeTitle("westlakes season ends in semis"));
    expect(normalizeTitle("Pokémon")).toBe("pokemon");
  });

  it("is idempotent", () => {
    fc.assert(
      fc.property(fc.string(), (t) => {
        expect(normalizeTitle(normalizeTitle(t))).toBe(normalizeTitle(t));
      }),
    );
  });

  it("matches the Unicode NFKD reference across ASCII, curly punctuation, accents, emojis, and long strings", () => {
    const reference = (t: string) =>
      t
        .normalize("NFKD")
        .replace(/\p{M}/gu, "")
        .toLowerCase()
        .replace(/['’‘`]/g, "")
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim();
    const mixedChar = fc.constantFrom(
      "a", "Z", "0", " ", "-", "'", "’", "‘", "`", "—", "–", "…", "\u00a0", "é", "ñ", "ü", "e\u0301", "⭐", "🏈", "!",
    );
    fc.assert(
      fc.property(fc.array(mixedChar, { maxLength: 60 }).map((a) => a.join("")), (s) => {
        expect(normalizeTitle(s)).toBe(reference(s));
      }),
    );
    const huge = "Texas Longhorns’ Win — ".repeat(300);
    expect(normalizeTitle(huge)).toBe(reference(huge));
  });
});

describe("firstSentence and htmlToText edge cases", () => {
  it("handles non-ASCII words and leading punctuation in firstSentence", () => {
    expect(firstSentence("Dr. José scored. Next up: playoffs.")).toBe("Dr. José scored.");
    expect(firstSentence("É. Smith won. More later.")).toBe("É. Smith won.");
    expect(firstSentence(".. Next sentence.")).toBe("..");
  });

  it("strips uppercase script/style tags and passes plain text through untouched", () => {
    expect(htmlToText("<SCRIPT>x=1</SCRIPT><Style>body{}</Style>Hello")).toBe("Hello");
    expect(htmlToText("Plain text with no markup or entities")).toBe("Plain text with no markup or entities");
  });
});
