<img src="assets/icon.svg" width="64" height="64" alt="">

# Friday & Saturday Wire

A fast, non-commercial fan site with news about Texas Longhorns football and Westlake High School (Austin, Texas) football, plus a section for other Longhorns sports. Each story shows the headline exactly as published, the publisher, the time, about one sentence from the feed's own description (or the page's link-preview description), a hotlinked thumbnail when the publisher supplies one, the other outlets covering the same story and, when the summarizer wrote one, an AI "30-sec read". Every headline links to the original article. The site never copies article text or re-hosts images.

## Stack

- [Astro](https://astro.build) 5, static output, TypeScript strict. Client-side JavaScript: the infinite-scroll loader on stream pages (`public/infinite.js`, under 2 KB) and Pagefind on `/search/`
- One hand-written stylesheet (`src/styles/global.css`), light and dark via `prefers-color-scheme`
- `fast-xml-parser` for RSS 2.0, RSS 1.0, Atom and sitemaps; `parse5` for section pages and page heads; `robots-parser` for robots.txt
- [Pagefind](https://pagefind.app) for site search, built after `astro build`
- Cloudflare Workers static assets for hosting, GitHub Actions for refresh and deploy
- Vitest and fast-check for tests; Node 22, npm

`package.json` pins `@astrojs/language-server` to 2.16.16 through `overrides`. Version 2.17 and later load the newer Rust-based `astro2tsx`, which fails under Astro 5 and breaks `npm run check`. Drop the override when upgrading Astro.

## Commands

| Command | What it does |
| --- | --- |
| `npm run ingest` | Fetch all sources, merge into `data/articles.json` |
| `npm run summarize` | Write missing "30-sec read" summaries into `data/summaries.json` (needs `OPENROUTER_API_KEY`) |
| `npm run source-health` | List sources with no successful fetch in a day |
| `npm run threads` | Read the Surly Horns forum listings into `data/threads.json` |
| `npm run alerts` | Pick this run's push alerts into `data/alerts.json` (news alerts need `OPENROUTER_API_KEY`) |
| `npm run send-alerts` | Send this run's alerts to subscribers (needs `VAPID_PRIVATE_KEY` and the Cloudflare token) |
| `npm run build` | Build the site into `dist/` from the stored articles and summaries, then index it with Pagefind |
| `npm run refresh` | `ingest`, `threads`, `summarize`, `alerts`, then `build` |
| `npm run dev` | Local dev server |
| `npm test` | Unit and property tests |
| `npm run check` | `astro check` (types for `.astro` and `.ts`) |
| `npm run build:js` | Minify `src/scripts/infinite.js` into `public/infinite.js` (a test fails when they differ) |

`SITE_URL` sets the canonical site URL used for links, the sitemap, the RSS feed and the ingest User-Agent. It defaults to `https://newsforjohn.com`.

## How ingest works

`scripts/ingest.ts` runs one pipeline. Every source failing is logged and skipped; none is fatal.

1. **Entities**: the Texas football roster, staff and schedule from the texaslonghorns.com SIDEARM API (`src/lib/sources/sidearm.ts`). The schedule and roster ids are looked up from `/api/v2/sports` each run, never hard-coded. Writes `data/entities.json` (players: name, position, jersey, high school, hometown; coaches; this season's opponents) and `data/schedule.json` (date, kickoff, opponent, H/A/N, result, TV). On failure the stored files stay in use. Westlake's schedule and coaches are hand-maintained in `src/config/westlake-schedule.ts`; Westlake players are minors and never become entities.
2. **Fetch**: every source in `src/config/feeds.ts` goes through the adapter for its `source.kind` (`src/lib/sources/`): `rss`, `news-sitemap`, `sitemap` or `html`. All requests go through the polite client (see [Crawling](#crawling)), with `If-None-Match` / `If-Modified-Since` from `data/feed-state.json`. Podcast feeds (up to 12 MB) are read only until their newest 20 items. Adapters return `RawItem[]` (`src/lib/types.ts`).
3. **article-meta** (`src/lib/sources/article-meta.ts`): for new URLs only (not yet in `data/articles.json`) that match a topic and lack a headline, date, snippet or image, newest first, at most 60 per run and about 15 per host, the page is fetched with a streaming reader that stops at `</head>` or 160 KB. It reads `og:title`, `og:description`, `og:image`, `article:published_time` and JSON-LD headline, date and image, and fills only what the source left out. Article bodies are never fetched or parsed. Feeds whose publisher's terms bar robots or scraping, or whose pages answer bots with a 403, have `articleMeta` set and are never page-fetched; the feed is the only thing read.
4. **Normalize and filter** (`toArticle` in `src/lib/articles.ts`): canonical URL, one-sentence snippet of at most 160 characters, topic rules (`src/config/topics.ts`, matched in `src/lib/topic-match.ts`). Items without a headline or date are skipped. An item that matches no topic but names a [tracked person](#people) in its headline is kept as a people-only story.
5. **Merge** (`mergeArticles`): one entry per canonical URL. When two feeds carry the same URL, the copy from the feed listed first in `FEEDS` wins, so a 304 from one feed never flips the stored copy. Items older than 60 days are dropped, the list is capped at 1,000 plus every Westlake story (Texas publishes enough to push Westlake's season out of a shared cap), and feed, topic, entity and removal config is re-applied on every run. Each article gets `entities` (players, coaches and opponents named in the title or snippet: full names anywhere, unambiguous last names and opponents only in football stories) and a `clusterId` (below). Output is deterministic, so a run with nothing new leaves the files unchanged.
6. **Source material**: `data/source-material.json` (gitignored) gets each stored article's full feed description and, when the feed item carried it, its `content:encoded` / Atom content, as plain text capped at 4,000 characters, for the summarizer. Entries for feeds that answered 304 carry over from the previous run.

### Topic rules

`Topic` in `src/lib/types.ts` documents the rule shape. In short: an item on a `scope: "team"` feed (every item is about UT or Westlake) only needs the sport check; on a `scope: "broad"` feed it also needs an anchor. Strong anchors (Longhorns, Sarkisian, Arch Manning, every roster and staff name; Chaparrals, Chaps, Eanes, Austin Westlake) count anywhere. A bare "Texas" counts only in the title, after other schools and the state as a place ("Texas Tech", "in Texas") are blanked, and high-school words veto it. A bare "Westlake" on a broad feed needs a high-school URL path or an Austin-area rival or district, because DFW has a town called Westlake and other states have Westlake High Schools. Other sports never count as football unless the text also says football. The Westlake minors policy (no crime, discipline or medical stories) applies to every feed. A story naming a UT player from Austin Westlake also lands on the Westlake page, but only if it says "Westlake".

### Images

An image comes from the feed or, for new articles without one, from the page's `og:image`. Per-feed `imageDenyPatterns` drop known stock graphics at ingest (KXAN ships the Westlake Chaparrals logo as a stock image). At build time any image used by 3 or more distinct articles, ignoring size parameters, is treated as a stock photo or logo and not shown (`withoutGenericImages` in `src/lib/images.ts`).

## Sources

`src/config/feeds.ts` lists the original 80 RSS feeds verified on 2026-12-16 (HTTP 200, valid XML, robots-allowed for the `FridaySaturdayWire` token): the official texaslonghorns.com feeds (football, basketball, baseball, softball, volleyball and all sports; robots.txt asks for 30 s between requests, and the all-sports feed carries the other sports), Longhorns beat outlets (Inside Texas, Orangebloods, Burnt Orange Nation, The Athletic's Texas feeds, Longhorns On SI, Hook 'Em Headlines, Yardbarker, The Daily Texan, two fan blogs), Austin and Texas TV and radio (KXAN, KVUE, FOX 7, CBS Austin, Talk 1370, KCEN, FOX 4), national outlets (ESPN, CBS Sports, On3, Bleacher Report, Saturday Down South, Sporting News, Saturday Blitz, College Football News, Yahoo Sports, D1Baseball, SwimSwam, Volleyball Magazine), Westlake and Austin high-school outlets (The Featherduster, KXAN, KVUE and FOX 7 high school, VYPE Austin, Community Impact, TexasHSFootball.com) and podcasts (including the Statesman's and Hearst Texas's shows and the Westlake football program's). Each entry records its terms, `scope`, `hasImages` and ranking `weight`. Yahoo Sports items show the original publisher from each item's `<source>`, linking to Yahoo. Outlets without a usable feed: Hook 'Em/Statesman, Houston Chronicle, Dallas Morning News and Express-News (no RSS; Hearst terms bar crawlers), 247Sports, Longhorns Wire, Athlon, The Spun and Lone Star Live (bot challenge or 402/403), Fort Worth Star-Telegram and Barking Carnival (robots.txt).

`src/config/discovery.ts` lists crawled sources. Enabled: Our Austin (news sitemap and stories sitemap) and Sportskeeda (news sitemap; headline, link and date only, per its terms). `PERMISSION_REQUIRED_SOURCES` (Statesman, Houston Chronicle, Dallas Morning News, Express-News, CBS Sports, FOX Sports, Saturday Down South, the KXAN, KVUE and FOX 7 sitemaps, Dave Campbell's) are `enabled: false`: their terms forbid automated access without consent, and robots.txt allowing a path is not consent. `discoveryFeed` refuses a disabled source, so ingest can never fetch one; enable an entry only after written permission.

## Crawling

`PoliteClient` (`src/lib/sources/polite.ts`) carries every request, feeds included:

- **User-Agent**: `FridaySaturdayWire/1.0 (+<SITE_URL>/about/)`; robots.txt groups match the `FridaySaturdayWire` token.
- **robots.txt**: fetched once per origin per run and honored for every URL. Per RFC 9309, a 4xx answer means no rules; a 5xx, 429 or network error means the whole host is off limits for the run. A disallowed URL is never requested.
- **Politeness**: one request at a time per host. The gap between the end of one request and the start of the next is at least 1 s for feeds and APIs and 10 s for crawling (sitemaps, section pages, article pages), or the host's `Crawl-delay` when that is longer. At most 6 requests are in flight overall. Requests time out after 10 s.
- **Adapters**: `news-sitemap` reads `loc`, `news:title`, `news:publication_date` and `image:loc` from a news sitemap or its index, so no page fetch is needed. `sitemap` reads `loc` and `lastmod` (recent URLs only); such items have no headline until article-meta supplies the page's own, and the URL slug is used only to decide whether a page is worth fetching. `html` reads a section page's JSON-LD (`NewsArticle`, `ItemList`) or, failing that, `<article>` and `h2`/`h3` headline links on the same host, ignoring navigation and footers.

## Source health

A failed fetch keeps the source's previous state, so `checkedAt` in `data/feed-state.json` is its last success. `scripts/source-health.ts` runs after each ingest and lists sources without a success for a day (plus their own poll interval). In GitHub Actions it opens one issue, "News sources are down", keeps it current and closes it when they all work again. Single misses are routine and not reported.

## Clusters, ranking and the stream

`src/lib/cluster.ts` groups articles about the same story: published within 24 hours of each other, with overlapping headline words (weighted Jaccard, stopwords removed, entity names weighted 1.5×). At least one shared word must not be part of a tagged name, so two headlines about Sarkisian and Manning are one story only when they share the news as well as the people. Links are applied strongest first in an order that depends only on the set of articles, and a merge that would chain unrelated stories (low average similarity) is refused, so clustering is deterministic and independent of input order. `clusterId` is the id of the cluster's earliest article. The headline shown is a current one (`displayLead`): among articles written within 12 hours of the newest, the outlet with the highest feed `weight`, then the earliest. The "Trending" list ranks clusters covered by at least two outlets by distinct outlets × recency decay (12-hour half-life) plus a small entity boost.

`src/lib/rank.ts` scores every cluster for the streams; `RANK_CONFIG` holds and documents every coefficient (recency half-life per topic, outlets, feed weight, entity importance including the next opponent and game week, kind, and penalties for near-duplicates and items with no snippet or image). `src/lib/feed.ts` orders the stream: items older than 7 days go last; the same outlet never appears twice in a row while another remains; MMR keeps similar headlines apart; and the home stream places a recent Westlake story in the top 5, then about one Westlake story in 8 and one UT-sports story in 6. Topic pages use the same ranker filtered to the topic.

Streams are paged at 20 items. Page 1 is in the page HTML; `/page/N/` and `/<topic>/page/N/` are full pages with `rel=prev/next`; `/feed/<all|topic>/N/` holds page N's bare `<li>` items (a directory index, because Workers static assets redirect `*.html` URLs), and the list's `data-next` attribute names the next fragment. `public/infinite.js`, loaded with `defer` on stream pages only, appends fragments as the reader nears the end (five pages automatically, then a "More stories" button), skips items already on the page by `data-id`, and records the depth as `?page=N` so a reload restores it. Without JavaScript the "More stories" link after the list goes to `/page/2/`.

Each story shows a kicker only when it adds information (`storyLabel` in `src/lib/labels.ts`): Video or Podcast anywhere; on the home stream also Westlake and the sport of other UT stories. Texas football gets none. The next Texas game from `data/schedule.json` sits above the home and Longhorns streams and opens the game guide. The next game in `src/config/westlake-schedule.ts` sits above Westlake's; once every game there has a result, a "season over" card with the record and results takes its place until the next schedule is entered, and on desktop the five most covered stories fill the rail.

## Game guide

`/gameday/` covers one Texas football game at a time (`src/lib/gameday.ts`): kickoff, TV, place, a countdown, the stories about it in sections (odds and predictions, the opponent, the bowl, podcasts), matching Surly Horns threads and the season's results. It follows `data/schedule.json`: the next game, then that game until 36 hours after kickoff, with the final score and postgame coverage on top once the result is in. A story counts when its headline or snippet names the opponent or the bowl. Odds appear only as links to stories; the site stores no betting line.

## Longhorns calendar

`/calendar/` shows the published Texas Athletics composite schedule and games involving former Longhorns in the NFL, NBA, WNBA and MLB. It opens on Texas teams; typing a name searches the pros as well. Search by player or team, or filter by sport and month. Dates use Central time. A roster match says whose team is playing. It cannot confirm individual participation or injuries.

Ingest writes `data/calendar.json` and stores poll times under `_calendar` in feed state. It checks the SIDEARM composite iCalendar feed every two hours and rotates up to three additional UT rosters per check to respect the host's crawl delay. Football uses the existing team file. Once a day the job joins Sleeper's Texas player records to nflverse games, Fixture Download basketball schedules and MLB Stats API clubs and schedules. Team code mappings live in `src/config/pro-teams.ts`. Failed sources retain their last successful data, and a pro league whose player directory failed to download is retried on the next run. The build hides past dates even when an upstream service is down. A meet of three or more days keeps its published end date and stays listed through its last day. The feed cannot tell a two-day date-only meet from a one-day event, so that one shows its first day only.

The calendar refresh never holds up article merging, and it stops six minutes into a run (`CALENDAR_BUDGET_MS` in `src/lib/sources/pipeline.ts`). Sources it did not finish keep their stored data and are retried on the next run. Each check allows for scheduled runs that start a few minutes early.

Each refresh can make one extra Texas Athletics request to build the alumni directory across varsity sports. It reads the season selector on each roster page, rotates through past rosters and saves progress in `data/calendar.json`. That progress alone does not start a commit: the workflow carries the file between runs in its cache. A new current roster ID triggers a fresh season list. Older seasons take multiple refreshes to appear. Coverage depends on published rosters and the leagues and tours listed here.

For transfers, the daily team lookup also accepts a matching UT sport, full name and high school, or a verified league-specific player ID. The tournament lookup checks historical golf and tennis rosters too. A game represents the athlete’s listed team, even if the athlete does not play.

The Alumni news tab includes stories tagged with former athletes, including retired players and golfers. Roster and directory names are stored in each article's `athletes` field, which only this tab reads, so they do not affect ranking, clustering, ring captions or search. Texas stories take names from every roster. A Westlake-only story takes none, because Westlake players are minors. Pro feeds use full names from the corresponding league directory alongside the featured people list. Current UT rosters are excluded from alumni labels.

The **Tournaments** filter shows individual entries from PGA TOUR, PGA TOUR Champions, Korn Ferry Tour, LPGA and WTA player lists, plus ATP draws published by Tennis.com. Every six hours the pipeline checks ongoing events and the next 35 days against current UT rosters, the golf directory and tracked tennis alumni. A tournament stays visible through its last day. Its dates are the published tournament dates, not tee times or individual match times. The title links to the field. If a field request fails, the last known entries for that event remain until a successful refresh or the end of the tournament. ATP coverage starts when the draw lists the player. LPGA matches require an Entered status and a full name from the linked athlete profile. The additional alumni names in `src/lib/sources/calendar.ts` supplement the pro directory.

## People

`src/config/people.ts` lists the people the site features, in ring order: Texas football's head coach, marquee players (Arch Manning, Colin Simmons) and defensive coordinator, the AD and the basketball, baseball, softball and volleyball coaches, and Longhorns legends and former players now in the pros. Westlake's coaches come from `src/config/westlake-schedule.ts`. Adults only: Westlake players are minors and never appear, and Westlake alumni are out of scope.

- **Tagging** (`src/lib/people.ts`): a tracked name or alias matches as a whole, case-sensitive word. Names shared with other public figures are marked `ambiguous` and only tag stories that already match a Texas topic. `notWhen` skips phrases that merely contain a name, such as the Earl Campbell Tyler Rose Award.
- **People-only stories**: a story with no Texas or Westlake angle (an NFL story about a former Longhorn) is kept when a tracked person is named in its headline. Its `topics` is empty, so it never appears in a section stream, RSS or search (`ARTICLES` in `src/lib/data.ts` excludes it), in the person's deck when featured and on the calendar's Alumni news tab for former athletes. The CBS Sports and Yahoo pro feeds in `src/config/feeds.ts` are people-only feeds, listed last so a topical copy of the same URL wins the merge.
- **Anchors**: the tracked UT coaches of other sports and the AD count as Texas Sports anchors and as its sport word. Former players never anchor, so NFL news stays out of the Longhorns page.
- **Ranking**: tracked leaders and players add 0.5 entity importance and legends 0.3 (`RANK_CONFIG` in `src/lib/rank.ts`).
- **Rings** (`src/lib/rings.ts`): above each stream, after the "Top N" ring, one ring per featured person in a fixed order: the order of `src/config/people.ts` (football's head coach, marquee players and coordinators, then the athletic department and other sports' coaches, then legends), then Westlake's coaches. The row follows the list, not the day's headlines, so it stays the same from day to day; a person with no story in the last 30 days is left out, and a topic page shows only that topic's people. Roster players who aren't on the list get no ring. Each ring opens `/quick/people/<slug>/`, a one-page Quick deck of up to 30 of their stories, kept out of the sitemap and search engines. Story rings fill the row when fewer than 5 people have stories, skipping captions already in the row. A ring turns gray once its first story has been seen in Quick. The picture is a fixed portrait from `src/config/portraits.ts` (Wikimedia Commons, credited at `/about/#photos`); a person without one gets a photo from their own stories, one not already in the row when there is a choice.

Per-person tag feeds were checked on 2026-12-18 (Orangebloods, Saturday Down South, The Daily Texan, Austin Horns Fan, TexasHSFootball.com): only Orangebloods' Sarkisian and Arch Manning tags had recent items, and those repeat its main feed, so none were added.

## Search

`npm run build` runs `pagefind --site dist` after `astro build`. Only topic pages are indexed (`data-pagefind-body` on their stream lists); each story's heading has an id, so results link to the story on its page. `/search/` loads Pagefind's default UI from `/pagefind/` and `public/search.js`; `public/_headers` allows `'wasm-unsafe-eval'` for scripts on that path only.

## 30-second reads

`scripts/summarize.ts` asks a model on [OpenRouter](https://openrouter.ai) for a two- or three-sentence summary of each recent article and stores it in `data/summaries.json`. `Story.astro` shows it in a native `<details>` toggle labeled "30-sec read" in the story's source and time line, credited to the outlets it draws on, with a "may contain errors" note and a link to the full story.

**What the model sees.** Only text the publisher already gave us: the headline, the stored snippet and, for articles in the same `clusterId`, the other outlets' headlines and snippets. It may also see richer publisher text from the optional, gitignored `data/source-material.json` (article id to `{ description?, feedContent? }`): the full feed description or the page's link-preview description, and `feedContent` only when the publisher's own feed item carried it (RSS `content:encoded`, Atom `content`). The ingest may write that file; the summarizer never fetches article pages. The file is model input only: never commit it, and it stays out of the input hash, so losing it later doesn't trigger a rewrite.

**Rules and checks** (`src/lib/summarize/`). The system prompt (`prompt.ts`) asks for neutral wire copy from the material only: two or three short sentences (about 40 to 70 words), the first giving the broad story in plain words and the rest the key details the headline leaves out (names, score, numbers, dates, what's next), with fewer words for thin material and a skip when the material says nothing beyond the headline. A short style guide asks for newspaper sports-desk prose: active voice, singular verbs for teams, names spelled as the material spells them, dates only as given, no hype words, and only periods and commas. Every reply then goes through `validate.ts`: markdown is stripped, and a reply is rejected if it is over 80 words, contains a link, talks about the material instead of the event ("according to", "the description"), uses an em or en dash, a spaced hyphen or a semicolon, uses a stock phrase (`STOCK_PHRASES`: "amid", "underscores", "pivotal", "remains to be seen" and the like, matched in lowercase so proper nouns pass), only rewords the headline (fewer than three content words the headline lacks), gives a month or date the inputs never state, states a number the inputs don't contain (a "trio" or "pair" in the inputs counts), or uses a name, position or class year the inputs never use. A rejected reply gets one retry with the correction, except a number failure, which is dropped. Skips and rejections are stored as `null`, so they aren't retried until the inputs change. Westlake stories that mention injury, discipline, legal or medical matters are never sent (`concernsMinorSafety` in `inputs.ts`), and an existing summary is removed if a story starts to match.

**Budget.** Articles older than 7 days, videos, podcasts and discussion threads are skipped. An article is rewritten only when its input hash changes (for example, another outlet joins its cluster), and at most once per 6 hours. Each run writes at most `SUMMARY_MAX_PER_RUN` (default 40), stories that several outlets cover first, then newest first. Entries for articles no longer in `data/articles.json` are pruned. Output is sorted, so a run with nothing new leaves the file unchanged. Each run logs token use and cost. The default model, `mistralai/mistral-5-nano` at low reasoning effort, was picked on 2026-12-18 by running 30 real stories through the same prompt and checks: all 30 passed, about 43 words each, 2 s median, about $0.00014 per article with retries, or roughly $1.50 a month at 300 new articles a day. `anthropic/claude-haiku-5.5` passed 10 of 12 at about 2.5 times the cost; `z-ai/glm-5.3-flash` is the faster alternative (28 of 30 passed, 1.2 s, $0.00022).

| Variable | Default | |
| --- | --- | --- |
| `OPENROUTER_API_KEY` | none | Without it the step logs a line and exits 0. Locally, put it in `.env.local`. |
| `OPENROUTER_MODEL` | `mistralai/mistral-5-nano` | Any OpenRouter model; JSON-schema output is used when the model supports it. |
| `SUMMARY_MAX_PER_RUN` | `40` | Summaries written per run. |

To rewrite every summary after a prompt change, bump `PROMPT_VERSION` in `src/lib/summarize/prompt.ts`; the 6-hour limit and the per-run cap still apply.

## Surly Horns threads

"Hot on Surly Horns" lists the most active threads on [Surly Horns](https://surlyhorns.com/board/), the Longhorns fan board that replaced Shaggy Bevo: five in the desktop rail, three after the fifth story on page 1 for phones. The home page draws on all four forums read, the Longhorns page on Football, and Texas Sports on UT Sports, Basketball and Baseball. Westlake shows none. Each thread links to the board. Its title is shown as posted, and posts are never fetched.

`scripts/threads.ts` runs after the ingest and reads only the first listing page of each forum in `THREAD_FORUMS` (`src/lib/threads/threads.ts`) through the polite client, 10 s apart. robots.txt allows those pages, and the board's terms (checked 2026-12-19) say nothing about automated access. From each row it keeps the title, link, start and last-post times, reply count and the board's own Hot badge ("trending right now"). `data/threads.json` stores threads active in the last day, each with hourly reply counts. It changes on almost every run, so like `data/feed-state.json` it travels between runs in the Actions cache and is committed only alongside new articles, summaries or alerts.

Ranking (`THREAD_CONFIG`): replies gained over the last 12 hours, plus 60 for the Hot badge, halved for every 3 hours since the last post. A thread idle 12 hours drops out. Until there is an hour of history, the thread's lifetime reply rate stands in. The board rounds counts from 1,000 up ("2.2k"), so growth on the largest threads is measured in hundreds. Titles with profanity are left out (`isClean`). Threads aren't limited to Texas: a Cowboys or other-bowl thread shows when it's what the board is talking about.

## Push alerts

Readers who add the site to their Home Screen (or use a desktop or Android browser) can turn on notifications at `/alerts/`. On iPhone and iPad, Web Push works only in the Home Screen app (iOS 16.4 and later), so Safari readers are told to add it first, and the app shows a one-time "Turn on" offer under the masthead. `public/manifest.webmanifest` makes the Home Screen app standalone; anyone who added the site before the manifest existed has to add it again.

**What alerts.** `scripts/alerts.ts` runs after the summarizer (`src/lib/alerts/`):

- **Final scores**, always: the first run after a Texas football game in `data/schedule.json` (or a Westlake game in `src/config/westlake-schedule.ts`) gets a result, within 18 hours of kickoff. Headline "Texas beats Boise State 38-17", winner first.
- **Big news**, at most one per run: stories covered by 3 or more outlets (2 for Westlake), first reported within 24 hours and updated within 3, never alerted before. Up to five go to the summary model, which picks one or none and writes a headline of at most 8 words (`headline.ts`). The prompt rejects previews, game coverage, teasers, commentary and rumors; the reply passes the same grounding checks as summaries (no names, numbers or dates the material lacks) plus length, punctuation and hype checks. On the past week's 16 most-covered stories (2026-12-19), `mistralai/mistral-5-nano` alerted only "Jelani McDonald wins Jim Thorpe Award". Set `ALERTS_MODEL` to use another model.
- **Limits** (`ALERT_CONFIG`): 3 news alerts per Central day, 2 hours apart, none from 10 p.m. to 7 a.m. Scores are exempt. Westlake stories that may concern a minor's injury, discipline, legal or medical matter are never offered.

**Where they open.** Each alert has a page, `/alerts/<id>/`: our headline, then the story as the streams show it and every outlet's headline, or for a score the stories that broke after kickoff. Alerts are kept 30 days. The pages stay out of the sitemap.

**How they're sent.** The refresh workflow commits `data/alerts.json`, builds and deploys, then runs `scripts/send-alerts.ts`, so every page is live before its notification arrives. Only that run's alerts (`data/alerts-outbox.json`, gitignored) are sent; a failed deploy or send is not retried later. Subscriptions live in the `PUSH_SUBSCRIPTIONS` KV namespace, written by `worker/index.ts`, which runs only for `/api/*` (`run_worker_first`) and accepts same-origin requests for known push services only. The sender reads them through the Cloudflare API with the deploy token, sends with `web-push` and deletes subscriptions the push service reports gone. `public/sw.js` shows the notification and opens its page; it has no fetch handler and caches nothing.

The VAPID public key is in `src/config/push.ts`; its private half is the `VAPID_PRIVATE_KEY` secret. Replacing the pair cuts off every subscriber.

## Add a source

1. Check the publisher's terms and `robots.txt`. Do not add aggregators whose terms forbid reuse (Google News). For crawling, the terms must permit automated access or be silent; robots.txt alone is not consent.
2. RSS: add an entry to `RSS_FEEDS` in `src/config/feeds.ts` with its publisher `name`, content `kind`, `topics`, `scope`, `needsFilter` (false only when every item belongs to all its topics), `hasImages`, `weight`, and `terms`: `pagesAllowed`, `noPages` (the terms bar robots or scraping) or `pagesBlocked` (pages answer bots with a 403), with a note recording what you checked. Feeds are in priority order: list a section feed before the same publisher's all-sports feed. Crawled sources go in `src/config/discovery.ts` with the same fields plus `articleMeta` and `crawlDelaySec`.
3. Run `npm run ingest` and look at what it kept.

A new kind of source is a new member of the `Source` union, one adapter file in `src/lib/sources/` returning `RawItem[]` through the `PoliteClient`, and one `case` in `src/lib/sources/index.ts`.

## Removal requests

Add the article URL to `REMOVED_URLS` in `src/config/removals.ts`. The next ingest drops it and never re-adds it. The westlake topic also excludes crime, discipline and medical stories (see the minors policy on `/about/`).

## Deploy and refresh

`.github/workflows/refresh.yml` runs on every push to `main`, on demand, and every 30 minutes. It installs, runs the ingest and the summarizer, commits `data/articles.json`, `data/summaries.json`, `data/entities.json`, `data/schedule.json` and the events, rosters and pro listings in `data/calendar.json` (with `data/feed-state.json` and the calendar's roster-history progress) when any changed, builds and runs `wrangler deploy`. A run takes a few minutes because of the per-host crawl gaps. Runs never overlap, and each one starts from the latest `main`, so a run that waited in the queue builds on the data the run before it pushed.

Repository settings it needs:

- Secret `CLOUDFLARE_API_TOKEN`: an API token with the *Edit Cloudflare Workers* template
- Secret `CLOUDFLARE_ACCOUNT_ID`
- Variable `SITE_URL`: the public URL, for example `https://news.example.org`
- Secret `OPENROUTER_API_KEY`: for the summaries; without it the site builds without them
- Optional variable `OPENROUTER_MODEL`: overrides the summary model
- Secret `VAPID_PRIVATE_KEY`: signs push alerts; without it they are picked but not sent
- Optional variable `ALERTS_MODEL`: overrides the model that picks news alerts and writes their headlines (default: `OPENROUTER_MODEL`, then `mistralai/mistral-5-nano`)
- Actions workflow permissions: read and write (to push the data commit)

`wrangler.jsonc` serves `dist/` as static assets with `404.html` for unknown paths and runs `worker/index.ts` for `/api/*` only. `public/_headers` sets a 5-minute cache on pages, a one-year immutable cache on `/_astro/*`, and the security headers (CSP, `nosniff`, referrer policy), with the search page's CSP allowing WebAssembly.

## Before launch

- Review each publisher's terms and update `termsNote`.
