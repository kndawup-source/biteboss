import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const canonical = [
  "index.html", "core-utils.js", "runtime-api.js", "auth-session.js", "store-discovery.js", "store-maps.js", "game-capture.js", "wait-game.js", "sheriff.js", "store-passes.js", "hero-banners.js", "location-consent.js", "ranking.js", "ads.js", "app.js", "styles.css", "error-report.js", "dialog.js", "store-promo.js", "store-profile.js", "map-engine.js", "store-map-view.js", "font-ui-1.woff2", "font-more-1.woff2", "bootstrap.js", "app-config.js",
  "supabase.js", "service-worker.js", "manifest.webmanifest",
  "privacy-policy.html", "support.html", "terms.html", "location-terms.html", "partners.html", "partners.css", "partner-page.js", "legal-page.js"
];

for (const rel of canonical) {
  const src = resolve(root, rel);
  const dst = resolve(root, "www", rel);
  if (!existsSync(src)) throw new Error(`Missing canonical web asset: ${rel}`);
  mkdirSync(dirname(dst), { recursive: true });
  copyFileSync(src, dst);
}
console.log(`Synced ${canonical.length} canonical web assets to www/.`);
