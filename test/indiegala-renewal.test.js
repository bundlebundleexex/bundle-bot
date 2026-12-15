const test = require("node:test");
const assert = require("node:assert/strict");
const { getCountdownRemainingMs, isNonGameAssetBundle } = require("../stores/indiegala");

test("reads IndieGala countdown units whether the number or label appears first", () => {
  const expected = ((15 * 24 + 23) * 60 + 15) * 60000 + 50 * 1000;
  assert.equal(getCountdownRemainingMs("15 days 23 hours 15 mins 50 secs"), expected);
  assert.equal(getCountdownRemainingMs("days 15 hours 23 mins 15 secs 50"), expected);
  assert.equal(getCountdownRemainingMs("bundle without a countdown"), null);
});

test("filters royalty-free music asset packs instead of announcing them as game bundles", () => {
  assert.equal(
    isNonGameAssetBundle(
      "Massive Music 5 Bundle",
      "A collection of 12 premium, royalty-free music packs for game developers."
    ),
    true
  );
  assert.equal(
    isNonGameAssetBundle("Avenger Princess bundle", "A collection of visual novels and RPGs."),
    false
  );
});
