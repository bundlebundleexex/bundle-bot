const test = require("node:test");
const assert = require("node:assert/strict");
const cheerio = require("cheerio");
const {
  getCollectionEndDate,
  isExtendedEndDate,
  parsePolishDateTime,
  findPreviousCollectionEndDate
} = require("../stores/digiphile");

test("reads Digiphile's stated end date and requires a 20-hour renewal", () => {
  const html = "<div>This collection ends on Nov 26, 2026 at 2:00 AM</div>";
  const $ = cheerio.load(html);
  const date = getCollectionEndDate($, html);
  assert.ok(date);
  assert.equal(isExtendedEndDate("2026-11-25T00:00:00.000Z", date), true);
  assert.equal(isExtendedEndDate("2026-11-25T10:00:00.000Z", date), false);
  assert.equal(isExtendedEndDate(date, date), false);
});

test("parses the old Polish deadline recovered from a Digiphile Discord announcement", async () => {
  assert.equal(parsePolishDateTime("6 gru 2026, 07:00"), "2026-12-06T06:00:00.000Z");
  assert.equal(parsePolishDateTime("6 lip 2026, 07:00"), "2026-07-06T05:00:00.000Z");

  const message = {
    author: { id: "bot" },
    embeds: [{
      url: "https://www.digiphile.co/thankmas",
      fields: [{ name: "⏳ Dostępne do", value: "6 gru 2026, 07:00" }]
    }]
  };
  const channel = { messages: { fetch: async () => new Map([["1", message]]) } };
  const oldEnd = await findPreviousCollectionEndDate(channel, "bot", "https://www.digiphile.co/thankmas");
  assert.equal(oldEnd, "2026-12-06T06:00:00.000Z");
  assert.equal(isExtendedEndDate(oldEnd, "2026-12-12T07:00:00.000Z"), true);
});
