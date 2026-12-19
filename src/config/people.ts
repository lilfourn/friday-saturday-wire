import type { TopicId } from "../lib/types";

/**
 * The people the site features, in ring order: rings follow this list, not whoever is in the
 * day's headlines, so the row stays the same from one day to the next (src/lib/rings.ts).
 * Westlake's coaches (westlake-schedule.ts) come after them. Maintained by hand; reviewed
 * 2026-12-18. Stories naming them are tagged; a story with no Texas or Westlake angle
 * that names someone here (an NFL story about a former Longhorn) is kept as a people-only story:
 * it appears in that person's ring and Quick deck, never in a section stream, RSS or search.
 *
 * Adults only. Westlake players are minors: never add them here. Westlake alumni are out of
 * scope by choice (2026-12-18).
 */
export interface TrackedPerson {
  name: string;
  /** Under the ring, when the last name is not the natural short form ("Bijan", "Sark"). */
  short?: string;
  /** One line under the name on the person's Quick deck. Keep it durable: no current NFL team. */
  role: string;
  group: "texas-leader" | "texas-player" | "texas-legend";
  /** Section whose rings show this person. */
  topic: TopicId;
  /** Other spellings matched exactly, case-sensitive, as whole words. */
  aliases?: string[];
  /**
   * The name is shared with other public figures, so it is tagged only in stories that already
   * match a Texas topic and never keeps a people-only story.
   */
  ambiguous?: boolean;
  /** Phrases that contain the name but are not about the person (an award named for them). */
  notWhen?: string[];
}

export const TRACKED_PEOPLE: readonly TrackedPerson[] = [
  // Texas football's head coach and marquee players, then the coordinators.
  { name: "Steve Sarkisian", short: "Sarkisian", role: "Texas football head coach", group: "texas-leader", topic: "texas-football", aliases: ["Sark"] },
  { name: "Arch Manning", short: "Arch", role: "Texas QB", group: "texas-player", topic: "texas-football" },
  { name: "Colin Simmons", role: "Texas edge rusher", group: "texas-player", topic: "texas-football" },
  { name: "Will Muschamp", role: "Texas defensive coordinator", group: "texas-leader", topic: "texas-football" },

  // Leaders of the athletic department and other UT sports.
  { name: "Chris Del Conte", short: "Del Conte", role: "Texas athletic director", group: "texas-leader", topic: "texas-athletics", aliases: ["Del Conte"] },
  { name: "Sean Miller", role: "Texas men's basketball coach", group: "texas-leader", topic: "texas-athletics" },
  { name: "Vic Schaefer", role: "Texas women's basketball coach", group: "texas-leader", topic: "texas-athletics" },
  { name: "Jim Schlossnagle", role: "Texas baseball coach", group: "texas-leader", topic: "texas-athletics", aliases: ["Schlossnagle"] },
  { name: "Mike White", role: "Texas softball coach", group: "texas-leader", topic: "texas-athletics", ambiguous: true },
  { name: "Jerritt Elliott", role: "Texas volleyball coach", group: "texas-leader", topic: "texas-athletics" },

  // Longhorns legends and former Longhorns in the pros.
  { name: "Vince Young", role: "Former Texas QB, 2005 national champion", group: "texas-legend", topic: "texas-football" },
  { name: "Mack Brown", role: "Former Texas head coach", group: "texas-legend", topic: "texas-football" },
  { name: "Colt McCoy", role: "Former Texas QB", group: "texas-legend", topic: "texas-football" },
  { name: "Earl Campbell", role: "Texas Heisman winner, 1977", group: "texas-legend", topic: "texas-football", notWhen: ["Earl Campbell Tyler Rose Award", "Earl Campbell Award"] },
  { name: "Ricky Williams", role: "Texas Heisman winner, 1998", group: "texas-legend", topic: "texas-football", ambiguous: true },
  ...[
    ["Scottie Scheffler", "golf"], ["Jordan Spieth", "golf"], ["Ben Crenshaw", "golf"], ["Tom Kite", "golf"],
    ["Roger Clemens", "baseball"], ["Huston Street", "baseball"], ["Cat Osterman", "softball"],
    ["Clarissa Davis", "basketball"], ["LaMarcus Aldridge", "basketball"],
    ["Sanya Richards-Ross", "track"], ["Ryan Crouser", "shot put"], ["Tara Davis-Woodhall", "long jump"],
    ["Townley Haas", "swimming"], ["Carson Foster", "swimming"],
    ["Lulu Sun", "tennis"], ["Peyton Stearns", "tennis"], ["Julia Grosso", "soccer"],
    ["Trinity Byars", "soccer"], ["Madisen Skinner", "volleyball"], ["Logan Eggleston", "volleyball"],
  ].map(([name, sport]): TrackedPerson => ({
    name: name!, role: `Former Texas ${sport} athlete`, group: "texas-legend", topic: "texas-athletics",
  })),
  { name: "Kevin Durant", role: "Former Texas basketball star", group: "texas-legend", topic: "texas-athletics" },
  { name: "Justin Tucker", role: "Former Texas kicker", group: "texas-legend", topic: "texas-football" },
  { name: "Sam Ehlinger", role: "Former Texas QB", group: "texas-legend", topic: "texas-football" },
  { name: "Bijan Robinson", short: "Bijan", role: "Former Texas RB", group: "texas-legend", topic: "texas-football", aliases: ["Bijan"] },
  { name: "Quinn Ewers", role: "Former Texas QB", group: "texas-legend", topic: "texas-football" },
  { name: "Xavier Worthy", role: "Former Texas WR", group: "texas-legend", topic: "texas-football" },
  { name: "Jahdae Barron", role: "Former Texas DB, Thorpe Award winner", group: "texas-legend", topic: "texas-football" },
  { name: "Kelvin Banks Jr.", short: "Banks", role: "Former Texas OT", group: "texas-legend", topic: "texas-football", aliases: ["Kelvin Banks"] },
  { name: "Matthew Golden", role: "Former Texas WR", group: "texas-legend", topic: "texas-football" },
  { name: "Jonathon Brooks", role: "Former Texas RB", group: "texas-legend", topic: "texas-football" },
  { name: "Byron Murphy II", short: "Murphy", role: "Former Texas DT", group: "texas-legend", topic: "texas-football", aliases: ["Byron Murphy"] },
  { name: "T'Vondre Sweat", role: "Former Texas DT", group: "texas-legend", topic: "texas-football" },
  { name: "Adonai Mitchell", role: "Former Texas WR", group: "texas-legend", topic: "texas-football" },
  { name: "Ja'Tavion Sanders", role: "Former Texas TE", group: "texas-legend", topic: "texas-football" },
];
