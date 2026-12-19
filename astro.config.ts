import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import sitemap from "@astrojs/sitemap";
import type { AstroIntegration } from "astro";
import { defineConfig } from "astro/config";
import { DEFAULT_SITE_URL } from "./src/config/site";

const EARLY_HINT_ROUTES: ReadonlyArray<[route: string, htmlRel: string]> = [
  ["/", "index.html"],
  ["/texas-football/", "texas-football/index.html"],
  ["/westlake/", "westlake/index.html"],
  ["/texas-athletics/", "texas-athletics/index.html"],
  ["/quick/", "quick/index.html"],
  ["/quick/texas-football/", "quick/texas-football/index.html"],
  ["/quick/westlake/", "quick/westlake/index.html"],
  ["/quick/texas-athletics/", "quick/texas-athletics/index.html"],
];

const MAX_PEOPLE_EARLY_HINTS = 40;

const EARLY_HINTS_MARKER = "# Early Hints preconnect for lead image origins (auto-updated by astro build).";

/**
 * Computes exact route-scoped SHA-256 CSP hashes for all build-inlined `<style>` blocks and
 * Cloudflare 103 Early Hints `Link: <origin>; rel=preconnect` headers for primary entry routes,
 * sealing both into `dist/_headers` with zero `'unsafe-inline'`.
 */
function buildHeaders(): AstroIntegration {
  return {
    name: "csp-and-early-hints",
    hooks: {
      "astro:build:done": ({ dir }) => {
        const root = fileURLToPath(dir);
        const buckets = { main: new Set<string>(), quick: new Set<string>(), search: new Set<string>() };
        const walk = (dirPath: string) => {
          for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
            const full = join(dirPath, entry.name);
            if (entry.isDirectory()) {
              if (entry.name === "feed" || entry.name === "pagefind" || entry.name === "_astro") continue;
              walk(full);
            } else if (entry.name.endsWith(".html")) {
              const rel = relative(root, full).replaceAll("\\", "/");
              const bucket = rel.startsWith("quick/") ? buckets.quick : rel.startsWith("search/") ? buckets.search : buckets.main;
              const html = readFileSync(full, "utf8");
              for (const m of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)) {
                const hash = createHash("sha256").update(m[1]!, "utf8").digest("base64");
                bucket.add(`'sha256-${hash}'`);
              }
            }
          }
        };
        walk(root);

        const formatStyleSrc = (set: Set<string>) =>
          set.size ? `style-src 'self' ${[...set].sort().join(" ")};` : "";
        const routeBuckets: Record<string, Set<string>> = {
          "/*": buckets.main,
          "/quick/*": buckets.quick,
          "/search/": buckets.search,
        };

        const headersPath = join(root, "_headers");
        const rawHeaders = readFileSync(headersPath, "utf8");
        const markerIdx = rawHeaders.indexOf(EARLY_HINTS_MARKER);
        const baseHeaders = (markerIdx === -1 ? rawHeaders : rawHeaders.slice(0, markerIdx)).trimEnd();

        const blocks = baseHeaders.split(/\n\n+/);
        const updated = blocks
          .map((block) => {
            const routeLine = block
              .split("\n")
              .find((l) => l.length > 0 && !l.startsWith("#") && !l.startsWith(" "))
              ?.trim();
            const set = routeLine ? routeBuckets[routeLine] : undefined;
            const styleSrc = set ? formatStyleSrc(set) : "";
            if (!styleSrc) return block;
            return block.replace(
              /^(\s*Content-Security-Policy:\s*default-src 'self';(?:\s*script-src [^;]+;)?)(?:\s*style-src [^;]+;)?/m,
              `$1 ${styleSrc}`,
            );
          })
          .join("\n\n");

        const earlyRoutes: Array<[route: string, htmlRel: string, maxLinks: number]> = EARLY_HINT_ROUTES.map(
          ([route, htmlRel]) => [route, htmlRel, route.startsWith("/quick/") ? 2 : 1],
        );
        const peopleDir = join(root, "quick", "people");
        if (existsSync(peopleDir)) {
          const slugs = readdirSync(peopleDir, { withFileTypes: true })
            .filter((e) => e.isDirectory())
            .map((e) => e.name)
            .sort()
            .slice(0, MAX_PEOPLE_EARLY_HINTS);
          for (const slug of slugs) {
            earlyRoutes.push([`/quick/people/${slug}/`, `quick/people/${slug}/index.html`, 2]);
          }
        }

        const hintBlocks: string[] = [];
        for (const [route, htmlRel, maxLinks] of earlyRoutes) {
          const htmlPath = join(root, htmlRel);
          if (!existsSync(htmlPath)) continue;
          const html = readFileSync(htmlPath, "utf8");
          const links: string[] = [];
          for (const m of html.matchAll(/<link\b[^>]*rel="preconnect"[^>]*href="(https:\/\/[^"]+)"/gi)) {
            const origin = m[1]!;
            if (!links.includes(origin)) links.push(origin);
            if (links.length >= maxLinks) break;
          }
          if (links.length) {
            hintBlocks.push(`${route}\n${links.map((o) => `  Link: <${o}>; rel=preconnect`).join("\n")}`);
          }
        }

        const out = hintBlocks.length
          ? `${updated.trimEnd()}\n\n${EARLY_HINTS_MARKER}\n${hintBlocks.join("\n\n")}\n`
          : `${updated.trimEnd()}\n`;
        writeFileSync(headersPath, out);
      },
    },
  };
}

export default defineConfig({
  site: process.env.SITE_URL || DEFAULT_SITE_URL,
  output: "static",
  trailingSlash: "always",
  build: {
    // Inline split per-route stylesheets to eliminate render-blocking CSS RTTs;
    // buildHeaders() seals exact route-scoped SHA-256 hashes into dist/_headers (no 'unsafe-inline').
    inlineStylesheets: "always",
  },
  vite: {
    build: {
      // Never inline <script> chunks (strict CSP script-src 'self' forbids inline scripts).
      assetsInlineLimit: 0,
      modulePreload: false,
      rollupOptions: {
        external: ["/pagefind/pagefind.js"],
      },
    },
  },
  integrations: [
    sitemap({
      filter: (page) => {
        const pathname = new URL(page).pathname;
        return (
          !pathname.startsWith("/feed/") &&
          !pathname.startsWith("/quick/people/") &&
          !/^\/alerts\/.+/.test(pathname) &&
          pathname !== "/search/"
        );
      },
    }),
    buildHeaders(),
  ],
});
