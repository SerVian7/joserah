'use strict';
// What counts as a secret on one line of text: the SPECIFIC patterns, minus placeholders.
// Shared by secret-scan.js and public-check.js.
const { SPECIFIC } = require('../../hooks/lib/redactions');

// A placeholder has the SHAPE of a secret slot, not of a secret: the vendor
// doc's `api_key=bbbbbb`, the wiki's `<SIFRE>`, the sample's `changeme`.
// Most hits are these — a scan nobody reads protects nobody.
function isPlaceholder(rawValue) {
  const v = String(rawValue).trim().replace(/^["']|["']$/g, '');
  if (!v) return true;
  if (/^(.)\1+$/.test(v)) return true;                       // bbbbbb, xxxx, ******
  if (/^[<[{].*[>\]}]$/.test(v)) return true;                // <SIFRE>, [api_key], {token}
  if (/^\$\{?[A-Za-z0-9_]+\}?$/.test(v)) return true;         // $VAR, ${VAR}
  if (/^(YOUR|MY|EXAMPLE|SAMPLE|DUMMY|TEST|CHANGE|REPLACE|INSERT|TODO|PLACEHOLDER)[_-]/i.test(v)) return true;
  // Exact-word list: every entry here must be a word that CANNOT be a live
  // credential, not merely a word that often ISN'T one. "changeme",
  // "change-me", "password" and "secret" were deliberately dropped from this
  // list (review, 2026-08-31): they are dictionary words at the top of every
  // published weak-password list, and `password: password` / `secret: secret`
  // / `passwd: changeme` are real, working credentials — reporting them
  // clean is the exact failure this tool exists to prevent. Do not re-add
  // them "for symmetry" with `admin`; the same reasoning that keeps `admin`
  // out keeps these out too. A false negative here costs more than a false
  // positive.
  if (/^(redacted|masked|placeholder|todo|tbd|none|null|empty)$/i.test(v)) return true;
  // A vault reference left by --extract: `$(node .joserah/tools/secret.js <name>)`.
  if (/^\$\(/.test(v)) return true;
  return false;
}

// Every secret on `line`: the pattern, its match and the value part.
function* secretsIn(line) {
  for (const [re] of SPECIFIC) {
    re.lastIndex = 0;
    let m;
    const hits = [];
    while ((m = re.exec(line)) !== null) {
      const value = m[3] !== undefined ? m[3] : m[0].replace(/^\S+\s+/, '');
      if (!isPlaceholder(value)) hits.push({ re, m, value });
      // A zero-length match would spin forever; none of SPECIFIC's
      // patterns can match empty, but advance defensively anyway.
      if (m[0].length === 0) re.lastIndex++;
    }
    // Yielded after the loop: the patterns are shared and global, so a caller must not find one mid-walk.
    yield* hits;
  }
}

module.exports = { isPlaceholder, secretsIn };
