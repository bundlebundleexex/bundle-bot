const test = require("node:test");
const assert = require("node:assert/strict");
const {
  getOfferRemainingMs,
  normalizeBundleDetailUrl,
  extractSitemapLocs,
  extractBundleUrls,
  buildClassificationText,
  isGmgRenewal
} = require("../stores/gmg");
const cheerio = require("cheerio");

test("reads the Green Man Gaming countdown into a remaining duration", () => {
  assert.equal(getOfferRemainingMs("Offer ends 11 d 01 h 54 m 00 s"), (((11 * 24 + 1) * 60 + 54) * 60) * 1000);
  assert.equal(getOfferRemainingMs("Offer ends 00 d 00 h 00 m 00 s"), 0);
  assert.equal(getOfferRemainingMs("no end date shown"), null);
});

test("normalizes discovered Green Man Gaming bundle pages across official domains", () => {
  assert.equal(
    normalizeBundleDetailUrl("https://www.greenmangaming.com/bundles/mountains-of-mad-deals-bundle/?utm_source=test"),
    "https://www.greenmangamingbundles.com/bundles/mountains-of-mad-deals-bundle"
  );
  assert.equal(
    normalizeBundleDetailUrl("https://www.greenmangamingbundles.com/bundles/expired/old-bundle"),
    null
  );
  assert.equal(
    normalizeBundleDetailUrl("https://www.greenmangaming.com/es/bundles/mountains-of-mad-deals-bundle/"),
    "https://www.greenmangamingbundles.com/bundles/mountains-of-mad-deals-bundle"
  );
  assert.equal(normalizeBundleDetailUrl("https://example.com/bundles/not-gmg"), null);
});

test("extracts escaped bundle URLs from Green Man Gaming sitemap XML", () => {
  const locs = extractSitemapLocs(`<?xml version="1.0"?><urlset>
    <url><loc>https://www.greenmangamingbundles.com/bundles/mountains-of-mad-deals-bundle/</loc></url>
    <url><loc>https://www.greenmangamingbundles.com/bundles/foo?a=1&amp;b=2</loc></url>
  </urlset>`);
  assert.deepEqual(locs, [
    "https://www.greenmangamingbundles.com/bundles/mountains-of-mad-deals-bundle/",
    "https://www.greenmangamingbundles.com/bundles/foo?a=1&b=2"
  ]);
});

test("scans the full Green Man Gaming description beyond the previous 2000-character cutoff", () => {
  const body = `${"details ".repeat(300)} Steam Keys`;
  assert.match(buildClassificationText("Bundle", "", body), /steam keys/i);
});

test("does not mislabel a never-announced Green Man Gaming bundle as a renewal", () => {
  assert.equal(isGmgRenewal(false, "2026-12-08T18:00:00Z", "2026-12-15T18:00:00Z"), false);
  assert.equal(isGmgRenewal(true, "2026-12-08T18:00:00Z", "2026-12-15T18:00:00Z"), true);
});

test("finds all active Green Man Gaming bundle cards and skips ended ones", () => {
  const $ = cheerio.load(`
    <div class="product-card"><a href="/bundles/current-one">Current one</a><p>ENDS IN 2 DAYS</p></div>
    <div class="product-card"><a href="/bundles/ended-one">Ended one</a><p>ENDED 08 DEC 2026</p></div>
    <div class="product-card"><a href="/bundles/current-two">Current two</a><p>ENDS IN 5 HOURS</p></div>
  `);
  assert.deepEqual(
    extractBundleUrls($, "https://www.greenmangaming.com/bundles/"),
    [
      "https://www.greenmangamingbundles.com/bundles/current-one",
      "https://www.greenmangamingbundles.com/bundles/current-two"
    ]
  );
});
