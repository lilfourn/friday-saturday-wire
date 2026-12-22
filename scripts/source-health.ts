// Runs after the ingest and says which sources have been down for more than a day. In GitHub Actions
// (GH_TOKEN set) it keeps one open issue in step with the list; anywhere else it only prints it.
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { FEEDS } from "../src/config/feeds";
import { downReport, downSources, issueCommand, type OpenIssue, untriedSources } from "../src/lib/sources/health";
import { parseIngestState } from "../src/lib/sources/pipeline";

const STATE_PATH = new URL("../data/feed-state.json", import.meta.url);

const gh = (args: string[]) => execFileSync("gh", args, { encoding: "utf8" }).trim();

const state = parseIngestState(JSON.parse(await readFile(STATE_PATH, "utf8")));
const down = downSources(FEEDS, state, new Date());
const untried = untriedSources(FEEDS, state);
console.log(down.length ? `sources: ${down.length}/${FEEDS.length} down for more than a day\n${downReport(down)}` : "sources: none down for more than a day");
if (untried.length) console.log(`sources: not loaded yet: ${untried.join(", ")}`);

if (process.env.GITHUB_ACTIONS && process.env.GH_TOKEN) {
  // The author filter takes the bot's login; "app/github-actions" matches nothing. It also keeps a
  // stranger's issue with the same title on this public repo from being edited.
  const open = JSON.parse(
    gh(["issue", "list", "--state", "open", "--author", "github-actions[bot]", "--json", "number,title,body", "--limit", "50"]),
  ) as OpenIssue[];
  const command = issueCommand(down, open);
  if (command) console.log(gh(command));
}
