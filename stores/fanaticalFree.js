const axios = require("axios");
const crypto = require("crypto");
const cheerio = require("cheerio");
const { EmbedBuilder } = require("discord.js");

const CHANNEL_ID = process.env.FANATICAL_FREE_CHANNEL_ID || "1531601524109611008";
const ROLE_ID = process.env.FANATICAL_FREE_ROLE_ID || "1371121790046437448";
const GIVEAWAYS_URL = "https://www.gamerpower.com/api/giveaways?type=game";

const http = axios.create({
  timeout: 18000,
  headers: {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36",
    "Accept-Language": "en-GB,en;q=0.9"
  }
});

function getFanaticalUrl(value) {
  try {
    const url = new URL(value);
    if (!/(^|\.)fanatical\.com$/i.test(url.hostname)) return null;
    if (!/^\/(?:[a-z]{2}\/)?game\//i.test(url.pathname)) return null;
    url.search = "";
    url.hash = "";
    return url.toString().replace(/\/$/, "");
  } catch {
    return null;
  }
}

function isGiveawayRedirect(value) {
  try {
    const url = new URL(value);
    return /(^|\.)gamerpower\.com$/i.test(url.hostname) && /^\/open\//i.test(url.pathname);
  } catch {
    return false;
  }
}

async function resolveFanaticalUrl(value, signal) {
  const directUrl = getFanaticalUrl(value);
  if (directUrl) return directUrl;
  if (!isGiveawayRedirect(value)) return null;

  const response = await http.get(value, { signal, maxRedirects: 6 });
  const finalUrl = response.request?.res?.responseUrl ||
    response.request?._redirectable?._currentUrl ||
    response.config?.url;
  return getFanaticalUrl(finalUrl);
}

function parseEndDate(text) {
  const match = String(text || "").match(/(?:deal\s+ends|ends?)\s+(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})\s*UTC/i);
  if (!match) return null;
  const [, day, month, year, hour, minute] = match;
  const date = new Date(Date.UTC(+year, +month - 1, +day, +hour, +minute));
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatWarsawDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("pl-PL", {
    timeZone: "Europe/Warsaw",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).format(date);
}

function makeNonce(id) {
  return crypto.createHash("sha256")
    .update(`fanatical-free:${id}`)
    .digest("hex")
    .slice(0, 25);
}

function cleanText(value, maxLength = 280) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text) return "Darmowa gra do odebrania na Fanatical.";
  return text.length > maxLength ? `${text.slice(0, maxLength - 1).trimEnd()}…` : text;
}

async function verifyOfficialOffer(url, signal) {
  const { data: html } = await http.get(url, { signal });
  const $ = cheerio.load(html);
  const bodyText = $("body").text().replace(/\s+/g, " ").trim();

  // Require both a zero price and an explicit 100% discount on Fanatical's
  // own product page; third-party giveaway data is discovery only.
  const hasZeroPrice = /(?:£|€|\$)\s*0[.,]00\b/.test(bodyText);
  const hasFullDiscount = /-\s*100\s*%|100\s*%\s*off/i.test(bodyText);
  if (!hasZeroPrice || !hasFullDiscount) return null;

  const title = $("meta[property='og:title']").attr("content") ||
    $("h1").first().text().trim();
  if (!title) return null;

  const image = $("meta[property='og:image']").attr("content") || null;
  const description = $("meta[name='description']").attr("content") || "";
  const endDate = parseEndDate(bodyText);
  if (endDate && endDate.getTime() <= Date.now()) return null;

  return { title: title.replace(/\s*\|\s*Fanatical.*$/i, "").trim(), image, description, endDate };
}

module.exports.check = async (client, savedData, saveData, options = {}) => {
  try {
    savedData.fanaticalFreeGames ??= [];

    const { data } = await http.get(GIVEAWAYS_URL, { signal: options.signal });
    if (!Array.isArray(data)) {
      console.log("Fanatical free: invalid giveaway feed");
      return;
    }

    const candidates = data.filter(item => {
      const active = String(item.status || "").toLowerCase() === "active";
      const game = String(item.type || "").toLowerCase() === "game";
      return active && game && (getFanaticalUrl(item.open_giveaway) || isGiveawayRedirect(item.open_giveaway));
    });

    let known = 0;
    let eligible = 0;
    let sent = 0;
    let failed = 0;
    let channel = null;

    for (const item of candidates) {
      const id = String(item.id || "");
      if (!id) continue;
      if (savedData.fanaticalFreeGames.includes(id)) {
        known++;
        continue;
      }

      let url;
      let offer;
      try {
        url = await resolveFanaticalUrl(item.open_giveaway, options.signal);
        if (!url) continue;
        offer = await verifyOfficialOffer(url, options.signal);
      } catch (error) {
        if (error.name === "CanceledError" || error.code === "ERR_CANCELED") throw error;
        failed++;
        continue;
      }
      if (!offer) continue;
      eligible++;

      try {
        channel ||= await client.channels.fetch(CHANNEL_ID);
        const embed = new EmbedBuilder()
          .setTitle(offer.title)
          .setURL(url)
          .setColor(0x2ecc71)
          .setDescription(cleanText(item.description || offer.description))
          .setFooter({ text: "Fanatical • Darmowa gra" })
          .setTimestamp();

        const endDate = offer.endDate || (item.end_date ? new Date(item.end_date) : null);
        const formattedEnd = endDate && !Number.isNaN(endDate.getTime())
          ? formatWarsawDate(endDate)
          : null;
        if (formattedEnd) embed.addFields({ name: "Dostępna do", value: formattedEnd, inline: true });
        if (offer.image || item.image || item.thumbnail) embed.setImage(offer.image || item.image || item.thumbnail);

        await channel.send({
          content: `🎁 **NOWA DARMOWA GRA NA FANATICAL!** <@&${ROLE_ID}>`,
          embeds: [embed],
          allowedMentions: { parse: [], roles: [ROLE_ID] },
          nonce: makeNonce(id),
          enforceNonce: true
        });

        savedData.fanaticalFreeGames.push(id);
        savedData.fanaticalFreeGames = [...new Set(savedData.fanaticalFreeGames)].slice(-1000);
        saveData();
        sent++;
      } catch (error) {
        failed++;
        console.log("Fanatical free: send failed", error.message);
      }
    }

    console.log(`Fanatical free: feed=${candidates.length} verified=${eligible} known=${known} sent=${sent} failed=${failed}`);
  } catch (error) {
    if (error.name === "CanceledError" || error.code === "ERR_CANCELED") throw error;
    console.log("Fanatical free: scan failed", error.response?.status || error.message);
  }
};

module.exports.getFanaticalUrl = getFanaticalUrl;
module.exports.isGiveawayRedirect = isGiveawayRedirect;
module.exports.resolveFanaticalUrl = resolveFanaticalUrl;
module.exports.parseEndDate = parseEndDate;
module.exports.formatWarsawDate = formatWarsawDate;
module.exports.verifyOfficialOffer = verifyOfficialOffer;
