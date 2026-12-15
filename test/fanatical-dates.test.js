const test = require("node:test");
const assert = require("node:assert/strict");
const {
  parseFanaticalDate,
  getEndDateKey,
  getQueueIdentity,
  getAnnouncementNonce
} = require("../stores/fanatical");

test("treats Fanatical year 3001 as an open-ended sentinel", () => {
  assert.equal(parseFanaticalDate("3001-01-01T00:00:00Z"), null);
  assert.equal(getEndDateKey({ valid_until: "3001-01-01T00:00:00Z" }), "unknown-end");
});

test("keeps valid Fanatical expiration dates", () => {
  assert.equal(
    getEndDateKey({ valid_until: "2026-11-19T08:00:00Z" }),
    "2026-11-19T08:00:00Z"
  );
});

test("deduplicates duplicate Fanatical API entries with the same slug and end date", () => {
  const first = {
    slug: "prestige-collection-build-your-own-bundle",
    available_valid_from: "2026-12-10T14:00:00Z",
    available_valid_to: "2027-01-08T08:00:00Z"
  };
  const duplicate = {
    ...first,
    available_valid_from: "2026-12-10T15:00:00Z"
  };

  assert.equal(getQueueIdentity(first), getQueueIdentity(duplicate));
  assert.equal(
    getAnnouncementNonce(getQueueIdentity(first), "new"),
    getAnnouncementNonce(getQueueIdentity(duplicate), "new")
  );
  assert.equal(getAnnouncementNonce(getQueueIdentity(first), "new").length, 25);
});
