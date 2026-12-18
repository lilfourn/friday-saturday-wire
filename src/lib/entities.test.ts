import { describe, expect, it } from "vitest";
import { buildEntityIndex, type TeamEntities, tagEntities, westlakeAlumni } from "./entities";

const TEAM: TeamEntities = {
  players: [
    { name: "Arch Manning", position: "QB", jersey: "16", highSchool: "Isidore Newman", hometown: "New Orleans, La." },
    { name: "Colin Simmons", position: "EDGE", highSchool: "Duncanville", hometown: "Duncanville, Texas" },
    { name: "Ryan Wingo", position: "WR", highSchool: "St. Louis University", hometown: "St. Louis, Mo." },
    { name: "DeAndre Moore Jr.", position: "WR", highSchool: "St. John Bosco", hometown: "Los Angeles, Calif." },
    { name: "Trey Owens", position: "QB", highSchool: "Cy-Fair", hometown: "Houston, Texas" },
    { name: "Jalen Owens", position: "DB", highSchool: "Lancaster", hometown: "Lancaster, Texas" },
    { name: "Colton Vasek", position: "EDGE", highSchool: "Westlake", hometown: "Austin, Texas" },
  ],
  coaches: [
    { name: "Steve Sarkisian", title: "Head Coach, Football" },
    { name: "Will Muschamp", title: "Assistant Coach, Football - Defensive Coordinator" },
  ],
  opponents: ["Georgia", "Boise State", "Texas A&M", "Michigan"],
};
const INDEX = buildEntityIndex(TEAM, { coaches: ["Tony Salazar"], opponents: ["Lake Travis", "Vandegrift"] });

describe("tagEntities", () => {
  it("tags full names in any UT story, in order of first mention", () => {
    expect(tagEntities(INDEX, "Arch Manning and Steve Sarkisian preview Boise State", undefined, ["texas-football"])).toEqual([
      "Arch Manning",
      "Steve Sarkisian",
      "Boise State",
    ]);
    expect(tagEntities(INDEX, "ARCH MANNING courtside at basketball opener", undefined, ["texas-athletics"])).toEqual(["Arch Manning"]);
  });

  it("matches an unambiguous last name only in a football story", () => {
    expect(tagEntities(INDEX, "Manning's best throws of the season", undefined, ["texas-football"])).toEqual(["Arch Manning"]);
    expect(tagEntities(INDEX, "Manning's best throws of the season", undefined, ["texas-athletics"])).toEqual([]);
    // Two Owens on the roster: the last name alone is ambiguous.
    expect(tagEntities(INDEX, "Owens shines in bowl practice", undefined, ["texas-football"])).toEqual([]);
    // Very common surnames need the full name; suffixes are ignored for matching.
    expect(tagEntities(INDEX, "Moore and Simmons lead the way", undefined, ["texas-football"])).toEqual([]);
    expect(tagEntities(INDEX, "DeAndre Moore catches two touchdowns", undefined, ["texas-football"])).toEqual(["DeAndre Moore Jr."]);
    // Last names are case-sensitive: "wingo" in a URL-ish word or lowercase text does not count.
    expect(tagEntities(INDEX, "wingo-style trick plays", undefined, ["texas-football"])).toEqual([]);
  });

  it("uses whole words only", () => {
    expect(tagEntities(INDEX, "Mannings family reunion", undefined, ["texas-football"])).toEqual([]);
  });

  it("tags opponents only in football stories, and not inside longer school names", () => {
    expect(tagEntities(INDEX, "Texas hosts Boise State", undefined, ["texas-athletics"])).toEqual([]);
    expect(tagEntities(INDEX, "Georgia Tech hires coordinator; Georgia State next", undefined, ["texas-football"])).toEqual([]);
    expect(tagEntities(INDEX, "Western Michigan and Michigan State both lose", undefined, ["texas-football"])).toEqual([]);
    expect(tagEntities(INDEX, "Rematch with Georgia looms", "Texas A&M fans watch.", ["texas-football"])).toEqual([
      "Georgia",
      "Texas A&M",
    ]);
  });

  it("tags Westlake coaches and opponents only in Westlake stories, and never players", () => {
    expect(tagEntities(INDEX, "Tony Salazar's Chaps face Lake Travis", undefined, ["westlake"])).toEqual(["Tony Salazar", "Lake Travis"]);
    expect(tagEntities(INDEX, "Lake Travis wins district", undefined, ["texas-football"])).toEqual([]);
    // A Westlake student named in a story is not an entity: there is no way to add one.
    expect(tagEntities(INDEX, "Chaps QB Jordan Smith throws four touchdowns", undefined, ["westlake"])).toEqual([]);
  });

  it("uses full-name position when both last name and full name appear, skips extended school prefix before valid mention, and handles emojis/exotic Unicode", () => {
    // Full name takes precedence over earlier last-name mention (Steve Sarkisian at 12 < Arch Manning at 28).
    expect(tagEntities(INDEX, "Manning and Steve Sarkisian talk Arch Manning", undefined, ["texas-football"])).toEqual([
      "Steve Sarkisian",
      "Arch Manning",
    ]);
    // First mention of Georgia is inside Georgia Tech (skipped); second mention is valid.
    expect(tagEntities(INDEX, "Georgia Tech loses while Georgia advances", undefined, ["texas-football"])).toEqual(["Georgia"]);
    // Emojis and exotic Unicode text still tag accurately.
    expect(tagEntities(INDEX, "🏈 ⭐ Arch Manning leads Texas past Boise State", undefined, ["texas-football"])).toEqual([
      "Arch Manning",
      "Boise State",
    ]);
    expect(tagEntities(INDEX, "Steve \u017farkisian previews Georgia", undefined, ["texas-football"])).toEqual([
      "Steve Sarkisian",
      "Georgia",
    ]);
  });
});

describe("westlakeAlumni", () => {
  it("keeps only UT players from Austin's Westlake High School", () => {
    const team: TeamEntities = {
      ...TEAM,
      players: [...TEAM.players, { name: "Kade Phillips", highSchool: "Westlake", hometown: "Atlanta, Ga." }],
    };
    expect(westlakeAlumni(team)).toEqual(["Colton Vasek"]);
  });
});
