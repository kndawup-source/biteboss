Exact copies of the pinned npm distributions (package-lock.json), served by the web build from /vendor and bundled into the native app (www/vendor).
Regenerate with `npm ci && npm run vendor`; the script refuses files whose SHA-384 differs from the SRI hashes in bootstrap.js.
