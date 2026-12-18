import { describe, expect, it } from "vitest";
import { quickPages } from "./quick";
import { featuredPeople, personDecks, personDeckUrl, RINGS_CONFIG, ringLabel, storyRings } from "./rings";
import { BUILD_TIME, STREAM_KEYS } from "./streams";

describe("ringLabel", () => {
  it("names a team in full and a person by last name", () => {
    expect(ringLabel({ entities: ["Boise State"] }, "Texas football")).toBe("Boise State");
    expect(ringLabel({ entities: ["Steve Sarkisian", "Boise State"] }, "Texas football")).toBe("Sarkisian");
    expect(ringLabel({ entities: ["Colin Simmons Jr."] }, "Texas football")).toBe("Simmons");
  });

  it("falls back to the section label without the team or gender prefix", () => {
    expect(ringLabel({}, "Women's basketball")).toBe("Basketball");
    expect(ringLabel({ entities: [] }, "Texas football")).toBe("Football");
    expect(ringLabel({}, "Westlake")).toBe("Westlake");
  });
});

describe("personDecks", () => {
  const cutoff = BUILD_TIME.getTime() - RINGS_CONFIG.freshDays * 24 * 60 * 60 * 1000;

  it("hold only recent stories naming the person, for featured people only, in the list's fixed order", () => {
    const order = featuredPeople();
    const decks = personDecks();
    for (let i = 0; i < decks.length; i++) {
      const { person, page } = decks[i]!;
      expect(page.total).toBe(page.cards.length);
      expect(page.total).toBeGreaterThanOrEqual(1);
      expect(decks[i]!.articles).toBeGreaterThanOrEqual(RINGS_CONFIG.minArticles);
      expect(page.total).toBeLessThanOrEqual(RINGS_CONFIG.maxDeck);
      expect(new Set(page.cards.map((c) => c.id)).size).toBe(page.total);
      for (const card of page.cards) {
        expect(card.updatedAt, person.name).toBeGreaterThanOrEqual(cutoff);
        // A people-only story belongs to no section: the person's role is its kicker.
        if (card.article.topics.length === 0) expect(card.label).toBe(person.role);
      }
      expect(order).toContain(person.name);
      if (i > 0) expect(order.indexOf(decks[i - 1]!.person.name)).toBeLessThan(order.indexOf(person.name));
    }
    expect(new Set(decks.map((d) => d.person.slug)).size).toBe(decks.length);
  });
});

describe("storyRings", () => {
  it("put people first, each opening their deck, then stories opening the stream's deck", () => {
    const slugs = new Map(personDecks().map((d) => [d.person.slug, d]));
    for (const key of STREAM_KEYS) {
      const page = quickPages(key)[0];
      if (!page) continue;
      const rings = storyRings(key)!;
      expect(rings.total).toBe(page.total);
      expect(rings.rings.length).toBeLessThanOrEqual(RINGS_CONFIG.max);
      expect(new Set(rings.rings.map((r) => r.label)).size, key).toBe(rings.rings.length);
      let seenStory = false;
      for (const ring of rings.rings) {
        expect(ring.image.src).toMatch(/^https?:\/\//);
        expect(ring.label.length).toBeGreaterThan(0);
        if (ring.kind === "person") {
          expect(seenStory, "people come before stories").toBe(false);
          const slug = ring.href.split("/").at(-2)!;
          const deck = slugs.get(slug)!;
          expect(ring.href).toBe(personDeckUrl(slug));
          expect(ring.id).toBe(deck.page.cards[0]!.id);
          if (key !== "all") expect(deck.person.topic).toBe(key);
        } else {
          seenStory = true;
          expect(ring.href).toBe(`${rings.deckHref}#s-${ring.id}`);
          expect(page.cards.some((c) => c.id === ring.id)).toBe(true);
        }
      }
    }
  });
});
