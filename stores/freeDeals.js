const axios = require("axios");
const { EmbedBuilder } = require("discord.js");

const CHANNEL_ID = "1531601524109611008";
const ROLE_ID = "1371121790046437448";

function formatDate(dateString) {
  if (!dateString) return "brak daty";

  // GamerPower dates are provided as UTC-like timestamps without a timezone.
  const normalized = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(dateString)
    ? dateString
    : `${String(dateString).replace(" ", "T")}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return "brak daty";

  return new Intl.DateTimeFormat("pl-PL", {
    timeZone: "Europe/Warsaw",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  }).format(date);
}

function getHoursLeft(dateString) {
  if (!dateString) return null;

  const diff = new Date(dateString) - new Date();
  return Math.max(0, Math.floor(diff / (1000 * 60 * 60)));
}

function isBlockedOffer(game) {
  const text = `${game.title} ${game.description || ""}`.toLowerCase();

  const blocked = [
    "dlc",
    "starter pack",
    "starter bundle",
    "founder pack",
    "founder's pack",
    "cosmetic pack",
    "skin pack",
    "weapon pack",
    "bonus pack",
    "beta access",
    "closed beta",
    "open beta",
    "early access",
    "demo",
    "trial",
    "soundtrack",
    "artbook",
    "creator kit",
    "mod kit",
    "test server",
    "pts",
    "public test"
  ];

  return blocked.some(word => text.includes(word));
}

module.exports.check = async (client, savedData, saveData) => {
  try {
    console.log("🎁 FreeDeals: sprawdzam GOG freebies...");

    const res = await axios.get(
      "https://www.gamerpower.com/api/giveaways",
      {
        headers: {
          "User-Agent": "Mozilla/5.0"
        },
        timeout: 20000
      }
    );

    const items = res.data || [];

    savedData.freeDeals ??= [];

    const channel = await client.channels.fetch(CHANNEL_ID);

    for (const game of items) {
      if (game.status !== "Active") continue;
      if (game.type !== "Game") continue;

      const platforms = (game.platforms || "").toLowerCase();
      const isFanatical = platforms.includes("fanatical");
      const isGog = platforms.includes("gog");
      if (!isFanatical && !isGog) continue;

      // filtr śmieci
      if (isBlockedOffer(game)) {
        console.log("⛔ Pomijam:", game.title);
        continue;
      }

      const cleanTitle = game.title
        .replace(/\(.*?\)/g, "")
        .replace(/giveaway/gi, "")
        .replace(/\s+/g, " ")
        .trim();
      const fanaticalSlug = cleanTitle
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");

      const giveawayId = isFanatical
        ? `fanatical:${String(game.id)}`
        : String(game.id);

      // dedupe
      if (
        savedData.freeDeals.includes(giveawayId) ||
        (isFanatical && savedData.fanaticalFreeGames?.includes(fanaticalSlug))
      ) {
        continue;
      }

      const embed = new EmbedBuilder()
        .setTitle(cleanTitle)
        .setURL(
          isFanatical
            ? game.fanatical_url || game.open_giveaway_url || game.open_giveaway || game.gamerpower_url
            : game.open_giveaway || game.gamerpower_url
        )
        .setColor(0xB3278C)
        .setFooter({
          text: isFanatical ? "Fanatical" : "GOG • GamerPower"
        })
        .setDescription(isFanatical
          ? `💯 **Darmowa gra**\n⌛ **Do odebrania do:** ${formatDate(game.end_date)}`
          : (() => {
              const hoursLeft = getHoursLeft(game.end_date);
              return `🟣 **GOG**\n` +
                `🎁 **Wartość:** ${game.worth}\n` +
                `⌛ **Gratis do:** ${formatDate(game.end_date)}` +
                (hoursLeft !== null ? `\n⏳ **Zostało:** ${hoursLeft}h` : "") +
                `\n\n${(game.description || "Brak opisu").slice(0, 220).trim()}...`;
            })())
        .setTimestamp();

      if (game.image) {
        embed.setImage(game.image);
      }

      await channel.send({
        content: `🎁 **NOWA DARMÓWKA NA ${isFanatical ? "FANATICAL" : "GOG"}!** <@&${ROLE_ID}>`,
        embeds: [embed]
      });

      console.log(`✅ FreeDeals wysłano: ${cleanTitle}`);

      savedData.freeDeals.push(giveawayId);
      if (isFanatical) {
        savedData.fanaticalFreeGames ??= [];
        savedData.fanaticalFreeGames.push(fanaticalSlug);
      }
      saveData();
    }

    console.log("✅ FreeDeals sprawdzony");

  } catch (err) {
    console.log(
      "❌ FreeDeals error:",
      err.response?.status || err.message
    );
  }
};
