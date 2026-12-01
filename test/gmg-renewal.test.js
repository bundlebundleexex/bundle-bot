const test = require("node:test");
const assert = require("node:assert/strict");
const {
  getOfferRemainingMs,
  normalizeBundleDetailUrl,
  extractSitemapLocs
} = require("../stores/gmg");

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
