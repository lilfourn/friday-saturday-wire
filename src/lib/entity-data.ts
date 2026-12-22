import entitiesJson from "../../data/entities.json";
import scheduleJson from "../../data/schedule.json";
import { WESTLAKE_COACHES, WESTLAKE_SCHEDULE } from "../config/westlake-schedule";
import { buildEntityIndex, type ScheduleGame, type TeamEntities, type WestlakeEntities } from "./entities";

/** Written by ingest from the SIDEARM API (src/lib/sources/sidearm.ts). */
export const TEXAS_TEAM: TeamEntities = entitiesJson as TeamEntities;
export const TEXAS_SCHEDULE: ScheduleGame[] = scheduleJson as ScheduleGame[];

const WESTLAKE_OPPONENTS = [...new Set(WESTLAKE_SCHEDULE.filter((g) => !g.ambiguous).map((g) => g.opponent))].sort((a, b) => a.localeCompare(b));

export function westlakeEntities(): WestlakeEntities {
  return {
    coaches: [...WESTLAKE_COACHES],
    opponents: [...WESTLAKE_OPPONENTS],
  };
}

export const ENTITY_INDEX = buildEntityIndex(TEXAS_TEAM, westlakeEntities());
