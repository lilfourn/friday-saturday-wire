import { EMPTY_TEAM, peopleNames, type TeamEntities, westlakeAlumni } from "../lib/entities";
import { TRACKED_PEOPLE } from "./people";
import { TEXAS_TEAM, westlakeEntities } from "../lib/entity-data";
import type { Topic, TopicId } from "../lib/types";

// Keyword rules ported from the feed-research notes (tested on live feeds 2026-12-16) onto the
// include / ignore / exclude design described on `Topic` in src/lib/types.ts.

// Other schools, teams and institutions whose names contain "Texas" or "UT". Blanked before
// matching, so "Texas beats Texas A&M" still counts as Texas.
const NOT_UT_AUSTIN = [
  "Texas A&M",
  "Texas Tech",
  "Texas State",
  "Texas Southern",
  "Texas Christian",
  "Texas Wesleyan",
  "Texas Lutheran",
  "Texas Woman's",
  "Texas-Arlington",
  "Texas-San Antonio",
  "Texas-El Paso",
  "Texas-Rio Grande Valley",
  "North Texas",
  "East Texas",
  "West Texas",
  "South Texas",
  "Central Texas",
  "Southeast Texas",
  "UT Arlington",
  "UT-Arlington",
  "UT San Antonio",
  "UT Tyler",
  "UT Rio Grande Valley",
  "UT Permian Basin",
  "UT Martin",
  "UT Chattanooga",
  "UTSA",
  "UTEP",
  "UTRGV",
  "Texas high school",
  "Texas HS",
  "Texas Bowl",
  "Texas Rangers",
  "Texas Stars",
  "Texas Legends",
  "Texas Motor Speedway",
  "Texas Legislature",
  "Texas Senate",
  "Texas House",
  "Texas DPS",
  "Texas Tribune",
  "Texas Monthly",
  "Texas Sports Hall of Fame",
  // Texas Association of Basketball Coaches, of Sports Officials, of Private and Parochial Schools.
  "Texas Association",
  // The state as a place, not the team.
  "in Texas",
  "across Texas",
  "around Texas",
  "throughout Texas",
];

/** Names that only ever mean UT Austin. */
const UT_STRONG = [
  "Longhorns",
  "Longhorn",
  "UT Austin",
  "UT-Austin",
  "Bevo",
  "Hook 'em",
  "Hook ’em",
  "Hook Em",
  "Hookem",
  "Darrell K Royal",
  "Darrell K. Royal",
  "DKR",
];

// "Texas" names many things; "Horns" also turns up as "fans blew horns". Title mentions only.
const TEXAS_WEAK = ["Texas", "Horns"];

const FOOTBALL_ANCHORS = ["Sarkisian", "Arch Manning"];

// High school context: vetoes a bare "Texas" (never a strong anchor) for the UT topics.
const HIGH_SCHOOL = ["UIL", "varsity", "Class 6A", "Class 5A", "Class 4A", "Class 3A", "Class 2A", "Class 1A"];

// Never bare "track", and never "diving" (a diving catch is football).
const OTHER_SPORTS = [
  "basketball",
  "hoops",
  "baseball",
  "softball",
  "volleyball",
  "beach volleyball",
  "track and field",
  "track & field",
  "cross country",
  "swimming",
  "swim",
  "golf",
  "tennis",
  "soccer",
  "rowing",
  "wrestling",
  "College World Series",
  "Women's College World Series",
  "March Madness",
  "Final Four",
  "Sweet 16",
  "Elite Eight",
  "NCAA Tournament",
  "pitcher",
  "RHP",
  "LHP",
  "Tommy John",
];

const FOOTBALL_TERMS = [
  "football",
  "quarterback",
  "QB",
  "CFP",
  "College Football Playoff",
  "SEC Championship",
  "SEC title",
  "SEC title game",
  "playoff",
  "bowl game",
  "touchdown",
  "recruit",
  "recruits",
  "recruiting",
  "commit",
  "commits",
  "commitment",
  "signee",
  "signees",
  "signing day",
  "early signing period",
  "transfer portal",
  "Heisman",
  "Lombardi",
  "Thorpe",
  "Butkus",
  "Biletnikoff",
  "Bednarik",
  "All-American",
  "NFL draft",
  "depth chart",
  "spring game",
  "kickoff",
  "coordinator",
  "linebacker",
  "lineman",
  "defender",
  "defenders",
  "defensive",
  "offensive",
  "safety",
  "edge rusher",
  "cornerback",
  "wide receiver",
  "receiver",
  "running back",
  "tight end",
  "offensive line",
  "defensive line",
  "defensive end",
  "Red River",
];

// High school football and playoff vocabulary for Westlake; other sports are vetoed separately.
const HS_FOOTBALL_TERMS = [
  ...FOOTBALL_TERMS,
  "playoffs",
  "bi-district",
  "area round",
  "regional final",
  "quarterfinal",
  "quarterfinals",
  "semifinal",
  "semifinals",
  "state championship",
  "state title",
  "state final",
  "district title",
  "district championship",
  "onside kick",
  "field goal",
  "interception",
  "fumble",
  "end zone",
  "Chaparral Stadium",
  "scrimmage",
  "gridiron",
  "Friday night lights",
  "head coach",
  "yards",
];

const MINORS_POLICY = [
  "arrest",
  "arrested",
  "charged",
  "charges",
  "indicted",
  "police",
  "sheriff",
  "suspended",
  "suspension",
  "expelled",
  "disciplinary",
  "discipline",
  "lawsuit",
  "injury",
  "injuries",
  "injured",
  "concussion",
  "hospitalized",
  "surgery",
  "medical",
];

// Other Westlakes: blanked when the phrase names them, vetoed when the story is set elsewhere.
const OTHER_WESTLAKES = [
  "Westlake Village",
  "Westlake Demons",
  "Westlake Lions",
  "Westlake Warriors",
  "Westlake Thunder",
  "Westlake Wolverines",
  "Westlake Rams",
  "Westlake Academy",
  ...["Ohio", "OH", "Calif", "California", "CA", "Ga", "GA", "Georgia", "La", "LA", "Louisiana", "Utah", "UT", "Md", "MD"].flatMap(
    (state) => [`Westlake, ${state}`, `Westlake (${state}`],
  ),
  "Westlake (Atlanta)",
  "Westlake High School in Atlanta",
  "Westlake Chemical",
  "Westlake Corp",
  "Westlake Royal",
  "Westlake Dermatology",
  "Westlake Legal",
  "Westlake Financial",
  "Westlake Ace",
];
// Westlake teams and activities that are not football (UT has none of these, so they stay out of OTHER_SPORTS).
const NOT_FOOTBALL = ["water polo", "lacrosse", "cheerleading", "cheer squad", "dance team", "marching band", "powerlifting", "bowling", "hockey", "gymnastics", "esports", "robotics", "theatre", "theater", "choir", "orchestra"];
const ELSEWHERE = ["Thousand Oaks", "Atlanta", "Cleveland", "Saratoga Springs", "Waldorf", "Calcasieu"];

/**
 * Coaches and leaders of other UT sports (src/config/people.ts) anchor Texas Sports and stand in
 * for its sport word: "Everything Sean Miller said after No. 2 Texas beat Memphis" names no sport.
 * Ambiguous names and former players never anchor, so NFL stories stay people-only.
 */
const ATHLETICS_LEADERS = TRACKED_PEOPLE.filter((p) => p.group === "texas-leader" && p.topic === "texas-athletics" && !p.ambiguous).map(
  (p) => p.name,
);

/** Topic rules with the current roster's player and coach names as extra Longhorns anchors. */
export function buildTopics(team: TeamEntities = EMPTY_TEAM, westlakeOpponents: string[] = []): Record<TopicId, Topic> {
  const people = peopleNames(team);
  const alumni = westlakeAlumni(team);
  return {
    "texas-football": {
      label: "Longhorns",
      title: "Texas Longhorns football",
      slug: "texas-football",
      description: "Texas Longhorns football headlines: players, coaches, recruiting and opponents.",
      include: [...UT_STRONG, ...FOOTBALL_ANCHORS, ...people],
      weak: { phrases: TEXAS_WEAK, titleOnly: true, exclude: HIGH_SCHOOL },
      require: [...FOOTBALL_TERMS, ...FOOTBALL_ANCHORS, "DKR", "Darrell K Royal", "Darrell K. Royal", ...people],
      excludeUnless: { phrases: OTHER_SPORTS, unless: ["football", ...FOOTBALL_ANCHORS, ...people] },
      ignore: NOT_UT_AUSTIN,
      exclude: [],
    },
    westlake: {
      label: "Westlake",
      title: "Westlake High School football",
      slug: "westlake",
      description: "Westlake High School (Austin, Texas) football headlines.",
      // DFW has a town called Westlake and other states have Westlake High Schools, so on broad
      // feeds a bare "Westlake" needs a high-school URL or an Austin-area rival or place.
      include: ["Chaparrals", "Chaps", "Eanes", "Austin Westlake", "Westlake Chaps", "Westlake Chaparrals"],
      weak: {
        phrases: ["Westlake"],
        context: [
          "Lake Travis",
          "Dripping Springs",
          "Vandegrift",
          "Westlake Hills",
          "West Lake Hills",
          "25-6A",
          "26-6A",
          "6A-DI",
          "6A-DII",
          "6A Division I",
          "6A Division II",
          "Region IV",
          ...westlakeOpponents,
        ],
        urlPattern: /\/(high-?school|hs|preps?)([-/]|$)|high-school|highschool/i,
      },
      require: HS_FOOTBALL_TERMS,
      ignore: OTHER_WESTLAKES,
      exclude: [...OTHER_SPORTS, ...NOT_FOOTBALL, ...ELSEWHERE],
      // Minors policy (see /about/#minors): no crime, discipline or medical stories about players.
      policyExclude: MINORS_POLICY,
      crossover: { names: alumni, with: ["Westlake"] },
    },
    "texas-athletics": {
      label: "Texas Sports",
      title: "Texas Longhorns athletics",
      slug: "texas-athletics",
      description: "Headlines about other Texas Longhorns sports: basketball, baseball, softball, volleyball, track and more.",
      include: [...UT_STRONG, ...ATHLETICS_LEADERS],
      weak: { phrases: TEXAS_WEAK, titleOnly: true, exclude: HIGH_SCHOOL },
      require: [...OTHER_SPORTS, ...ATHLETICS_LEADERS],
      ignore: NOT_UT_AUSTIN,
      exclude: [],
    },
  };
}

export const TOPICS: Record<TopicId, Topic> = buildTopics(TEXAS_TEAM, westlakeEntities().opponents);
