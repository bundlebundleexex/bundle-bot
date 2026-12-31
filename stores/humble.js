const axios = require("axios");
const { EmbedBuilder } = require("discord.js");
const cheerio = require("cheerio");
const { isSignificantExtension } = require("./renewal");

const CHANNEL_ID = process.env.BUNDLE_CHANNEL_ID || "1531609869327667210";
const ROLE_ID = "1371122206670852146";

function trim(text, max = 220) {
  if (!text) return "Brak opisu.";
  const clean = String(text)
    .replace(/\$?undefined\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "Brak opisu.";
  return clean.length > max ? clean.substring(0, max) + "..." : clean;
}

function formatDate(dateString) {
  if (!dateString) return "Brak danych";

  const date = new Date(dateString);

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

function findChoiceImage(data, html) {
  const candidates = [];
  const walk = (value, path = "", depth = 0) => {
    if (depth > 14 || value == null) return;
    if (typeof value === "string") {
      const url = value.replace(/&amp;/g, "&").replace(/\\\//g, "/");
      if (/^(https?:)?\/\//i.test(url) && /(?:imgix|humblebundle|\.png(?:\?|$)|\.jpe?g(?:\?|$)|\.webp(?:\?|$))/i.test(url)) {
        const keyPath = path.toLowerCase();
        if (!/(logo|avatar|profile|badge|icon)/i.test(keyPath)) {
          let score = 0;
          if (/high.?res|hero|header|cover|featured/i.test(keyPath)) score += 60;
          if (/tile|image|artwork|background/i.test(keyPath)) score += 30;
          if (/hb\.imgix\.net|humblebundle/i.test(url)) score += 20;
          if (/\/offers\/|\/item\/|\/game\//i.test(path)) score += 5;
          candidates.push({ url: url.startsWith("//") ? `https:${url}` : url, score });
        }
      }
      return;
    }
    if (Array.isArray(value)) {
      for (const entry of value) walk(entry, path, depth + 1);
      return;
    }
    if (typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        walk(child, path ? `${path}.${key}` : key, depth + 1);
      }
    }
  };

  walk(data);
  candidates.sort((a, b) => b.score - a.score);
  if (candidates[0]?.url) return candidates[0].url;

  const $ = cheerio.load(html || "");
  const metaImage = $("meta[property='og:image']").attr("content") ||
    $("meta[name='twitter:image']").attr("content");
  return metaImage?.replace(/&amp;/g, "&") || null;
}

function extractLowestPrice(product) {
  const prices = [];

  const highlights = [
    ...(product.hero_highlights || []),
    ...(product.hover_highlights || [])
  ];

  for (const h of highlights) {
    if (!h.heading) continue;

    for (const match of h.heading.matchAll(/([$€£])\s?(\d+(?:[.,]\d+)?)/g)) {
      const numeric = Number(match[2].replace(",", "."));
      if (!Number.isFinite(numeric)) continue;
      prices.push({ raw: `${match[1]}${match[2]}`, currency: match[1], value: numeric });
    }
  }

  for (const tier of product.tiers || []) {
    const amount = Number(tier?.price?.amount);
    const currency = String(tier?.price?.currencyCode || "");
    if (Number.isFinite(amount) && currency) {
      prices.push({ raw: `${currency === "EUR" ? "€" : currency === "USD" ? "$" : currency === "GBP" ? "£" : `${currency} `}${amount}`, currency, value: amount });
    }
  }

  if (!prices.length) return "Brak danych";

  // Humble can include several regional prices in the same tile. Choose the
  // euro amount for our Polish audience instead of comparing unlike currencies.
  const euroPrices = prices.filter(price => price.currency === "€" || price.currency === "EUR");
  const relevantPrices = euroPrices.length ? euroPrices : prices;
  relevantPrices.sort((a, b) => a.value - b.value);
  return relevantPrices[0].raw;
}

function getGameBundleLink(product) {
  const bundleType = String(product?.bundleType || "").trim().toLowerCase();
  if (bundleType && bundleType !== "games") return null;

  const rawUrl = product?.product_url || product?.url || product?.human_url ||
    (product?.slug && bundleType === "games"
      ? `/games/${product.slug}`
      : null);
  if (!rawUrl) return null;
  try {
    const url = new URL(rawUrl, "https://www.humblebundle.com");
    if (!/(^|\.)humblebundle\.com$/i.test(url.hostname) || !url.pathname.startsWith("/games/")) return null;
    url.search = "";
    url.hash = "";
    return url.toString().replace(/\/$/, "");
  } catch {
    return null;
  }
}

function getProductTitle(product) {
  return product?.tile_name || product?.human_name || product?.name || product?.title || null;
}

function getJsonScripts(html) {
  const $ = cheerio.load(html || "");
  const scripts = [];
  $("script").each((_, element) => {
    const node = $(element);
    const type = String(node.attr("type") || "").toLowerCase();
    const id = String(node.attr("id") || "").toLowerCase();
    const content = node.html()?.trim();
    if (!content) return;
    if (type.includes("json") || /landingpage-json-data|webpack-bundle-page-data/.test(id) || /^[{[]/.test(content)) {
      scripts.push(content);
    }
  });
  return [...new Set(scripts)];
}

function parseJsonScripts(html) {
  const payloads = [];
  for (const script of getJsonScripts(html)) {
    try { payloads.push(JSON.parse(script)); } catch {}
  }
  payloads.push(...extractNextFlightBundlePages(html));
  return payloads;
}

function parseBalancedJsonAt(text, start) {
  let index = start;
  while (/\s/.test(text[index] || "")) index++;
  if (text[index] !== "{" && text[index] !== "[") return null;
  const stack = [];
  let quoted = false;
  let escaped = false;
  for (let cursor = index; cursor < text.length; cursor++) {
    const char = text[cursor];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') quoted = false;
      continue;
    }
    if (char === '"') { quoted = true; continue; }
    if (char === "{" || char === "[") stack.push(char);
    else if (char === "}" || char === "]") {
      const open = stack.pop();
      if ((open === "{" && char !== "}") || (open === "[" && char !== "]")) return null;
      if (!stack.length) {
        try { return JSON.parse(text.slice(index, cursor + 1)); } catch { return null; }
      }
    }
  }
  return null;
}

function extractNextFlightBundlePages(html) {
  const $ = cheerio.load(html || "");
  const bundles = [];
  const prefix = "self.__next_f.push(";
  $("script").each((_, element) => {
    const script = $(element).html() || "";
    if (!script.startsWith(prefix)) return;
    let chunks;
    try { chunks = JSON.parse(script.slice(prefix.length, script.lastIndexOf(")"))); } catch { return; }
    const flight = typeof chunks?.[1] === "string" ? chunks[1] : "";
    let position = 0;
    while ((position = flight.indexOf('"bundlePage":', position)) !== -1) {
      const bundle = parseBalancedJsonAt(flight, position + '"bundlePage":'.length);
      if (bundle && typeof bundle === "object" && !Array.isArray(bundle) && bundle.slug && bundle.bundleType) {
        bundles.push(bundle);
      }
      position += '"bundlePage":'.length;
    }
  });
  return bundles;
}

function extractGameBundles(html) {
  const bundles = new Map();
  const visit = (value, depth = 0) => {
    if (!value || typeof value !== "object" || depth > 24) return;
    if (Array.isArray(value)) {
      for (const child of value) visit(child, depth + 1);
      return;
    }
    const link = getGameBundleLink(value);
    if (link) {
      const title = getProductTitle(value);
      if (title) bundles.set(normalizeBundleLink(link), { ...value, tile_name: title, product_url: link });
    }
    for (const child of Object.values(value)) visit(child, depth + 1);
  };
  if (html && typeof html === "object") {
    visit(html);
  } else if (typeof html === "string") {
    const trimmed = html.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try { visit(JSON.parse(trimmed)); } catch {}
    }
    for (const payload of parseJsonScripts(html)) visit(payload);
  }

  // The redesigned landing page may render the listing as regular links
  // before it exposes bundle metadata in its embedded JSON.
  const $ = cheerio.load(typeof html === "string" ? html : "");
  $("a[href]").each((_, element) => {
    const anchor = $(element);
    const link = getGameBundleLink({ product_url: anchor.attr("href") });
    if (!link || bundles.has(normalizeBundleLink(link))) return;
    const slug = new URL(link).pathname.split("/").filter(Boolean).pop() || "Humble Bundle";
    const card = anchor.closest('[data-testid="product-card"]');
    const title = card.find('[data-testid="product-card-footer"] [data-testid="product-link"]').first().text().replace(/\s+/g, " ").trim() ||
      anchor.attr("title") || anchor.attr("aria-label") || anchor.text().replace(/\s+/g, " ").trim() ||
      slug.replace(/[-_]+/g, " ").replace(/\b\w/g, char => char.toUpperCase());
    const hoverDescription = card.find('[data-testid="bundle-hover-titles"]').first().text().replace(/\s+/g, " ").trim();
    const image = card.find('[data-testid="product-thumbnail"] img').first().attr("src") ||
      card.find("img").first().attr("data-src") || null;
    bundles.set(normalizeBundleLink(link), {
      category: "bundle",
      product_url: link,
      tile_name: title,
      short_marketing_blurb: hoverDescription,
      tile_image: image
    });
  });
  return [...bundles.values()];
}

function extractGameBundleSitemapEntries(xml) {
  const entries = new Map();
  const pattern = /<url>\s*<loc>([^<]+)<\/loc>\s*<lastmod>([^<]+)<\/lastmod>\s*<\/url>/g;
  for (const match of String(xml || "").matchAll(pattern)) {
    const link = getGameBundleLink({ product_url: match[1].trim() });
    const lastmod = new Date(match[2].trim());
    if (!link || Number.isNaN(lastmod.getTime())) continue;
    entries.set(normalizeBundleLink(link), {
      url: link,
      lastmod: lastmod.toISOString()
    });
  }
  return [...entries.values()];
}

function findNestedValue(payloads, predicate) {
  const seen = new Set();
  const visit = (value, depth = 0) => {
    if (!value || typeof value !== "object" || depth > 24 || seen.has(value)) return null;
    seen.add(value);
    if (!Array.isArray(value) && predicate(value)) return value;
    for (const child of Array.isArray(value) ? value : Object.values(value)) {
      const match = visit(child, depth + 1);
      if (match) return match;
    }
    return null;
  };
  for (const payload of payloads) {
    const match = visit(payload);
    if (match) return match;
  }
  return null;
}

function getChoicePageInfo(html) {
  const $ = cheerio.load(html || "");
  const description = $("meta[name='description']").attr("content") || $("meta[property='og:description']").attr("content") || "";
  const pageText = `${description} ${$("body").text().replace(/\s+/g, " ")}`;
  const match = pageText.match(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(20\d{2})\s+Humble Choice\b/i);
  if (!match) return null;
  const month = match[1][0].toUpperCase() + match[1].slice(1).toLowerCase();
  const year = match[2];
  const priceMatch = pageText.match(/for only\s*([€$£])\s*(\d+(?:[.,]\d+)?)/i);
  const price = priceMatch
    ? { amount: Number(priceMatch[2].replace(",", ".")), currency: priceMatch[1] === "€" ? "EUR" : priceMatch[1] === "$" ? "USD" : "GBP" }
    : null;
  return {
    machineName: `${month.toLowerCase()}_${year}_choice`,
    humanName: `${month} ${year} Humble Choice`,
    price,
    endDate: null
  };
}

function normalizeBundleName(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\b(bundle|collection|edition|games?)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function findSimilarBundle(history, title) {
  const normalized = normalizeBundleName(title);
  if (!normalized) return null;

  const words = new Set(normalized.split(" ").filter(word => word.length > 2));
  let best = null;
  let bestScore = 0;

  for (const entry of history) {
    const previous = normalizeBundleName(entry.title);
    if (!previous) continue;
    if (previous === normalized) return entry;

    const previousWords = new Set(previous.split(" ").filter(word => word.length > 2));
    const intersection = [...words].filter(word => previousWords.has(word)).length;
    const score = intersection / Math.max(words.size, previousWords.size, 1);
    if (score > bestScore) {
      best = entry;
      bestScore = score;
    }
  }

  return bestScore >= 0.7 ? best : null;
}

function normalizeBundleLink(link) {
  try {
    const url = new URL(link);
    url.search = "";
    url.hash = "";
    return url.toString().replace(/\/$/, "");
  } catch {
    return String(link || "").replace(/\/$/, "");
  }
}

function getBundleEndDate(product) {
  const knownKeys = [
    "end_date", "enddate", "end_date|datetime", "expiration_date",
    "expirationdate", "expires_at", "expiresat", "sale_end_date",
    "saleenddate", "available_valid_to", "available_valid_until",
    "valid_to", "valid_until", "ends_at", "expiry_date"
  ];
  const normalizedKnownKeys = new Set(knownKeys.map(key => key.toLowerCase().replace(/[^a-z]/g, "")));
  const candidates = [];
  const visit = value => {
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
      const normalizedKey = key.toLowerCase().replace(/[^a-z]/g, "");
      if (normalizedKnownKeys.has(normalizedKey) && child != null && child !== "") {
        candidates.push(child);
      }
      if (child && typeof child === "object") visit(child);
    }
  };
  visit(product);

  const value = candidates[0] ||
    product.end_date ||
    product.endDate ||
    product.expiration_date ||
    product.expires_at ||
    product.sale_end_date ||
    product.saleEndDate ||
    null;
  if (!value) return null;
  const numeric = Number(value);
  const timestamp = Number.isFinite(numeric)
    ? (numeric < 100000000000 ? numeric * 1000 : numeric)
    : Date.parse(value);
  const date = new Date(timestamp);
  return Number.isFinite(timestamp) && !Number.isNaN(date.getTime()) && date.getUTCFullYear() <= 2100
    ? date.toISOString()
    : null;
}

async function getBundleDetailsFromPage(url) {
  try {
    const { data: html } = await axios.get(url, {
      timeout: 12000,
      headers: { "User-Agent": "Mozilla/5.0" }
    });
    const $ = cheerio.load(html || "");
    const slug = new URL(url).pathname.split("/").filter(Boolean).pop();
    const bundlePage = parseJsonScripts(html).find(value =>
      value?.slug === slug && String(value?.bundleType || "").toLowerCase() === "games"
    );
    const pageTitle = $("meta[property='og:title']").attr("content")?.replace(/\s*\|\s*Humble Bundle\s*$/i, "") || $("h1").first().text().trim();
    const image = $("meta[property='og:image']").attr("content") || null;
    return bundlePage
      ? {
          ...bundlePage,
          tile_name: bundlePage.title || pageTitle,
          product_url: url,
          short_marketing_blurb: bundlePage.headline || $("meta[property='og:description']").attr("content") || "",
          tile_image: bundlePage.thumbnailImageUrl || image,
          end_date: bundlePage.endDate,
          start_date: bundlePage.startDate
        }
      : pageTitle
        ? { tile_name: pageTitle, product_url: url, tile_image: image }
        : null;
  } catch (error) {
    console.log("Humble: nie udało się pobrać szczegółów bundle:", error.message);
    return null;
  }
}

async function getBundleEndDateFromPage(url) {
  const details = await getBundleDetailsFromPage(url);
  return getBundleEndDate(details);
}

function normalizeHumbleImage(value) {
  if (!value) return null;
  try {
    const url = new URL(value, "https://www.humblebundle.com");
    if (url.pathname === "/_next/image") {
      const original = url.searchParams.get("url");
      if (original) return original;
    }
    return url.toString();
  } catch {
    return value;
  }
}

function isBundleExtension(previousEndDate, currentEndDate) {
  return isSignificantExtension(previousEndDate, currentEndDate);
}

function parseHumblePostedDate(value) {
  const match = String(value || "").match(/(\d{1,2})\.(\d{1,2})\.(\d{4}),?\s*(\d{1,2}):(\d{2})/);
  if (!match) return null;

  const [, day, month, year, hour, minute] = match;
  const localAsUtc = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
  const offsetLabel = new Intl.DateTimeFormat("en", {
    timeZone: "Europe/Warsaw",
    timeZoneName: "shortOffset"
  }).formatToParts(new Date(localAsUtc)).find(part => part.type === "timeZoneName")?.value || "GMT+0";
  const offset = offsetLabel.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
  const offsetMinutes = offset
    ? (offset[1] === "+" ? 1 : -1) * (Number(offset[2]) * 60 + Number(offset[3] || 0))
    : 0;
  const timestamp = localAsUtc - offsetMinutes * 60 * 1000;
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

async function getRecentHumbleAnnouncements(channel) {
  const announcements = new Map();
  if (!channel.messages?.fetch) return announcements;

  try {
    const messages = await channel.messages.fetch({ limit: 100 });
    for (const message of messages.values()) {
      for (const embed of message.embeds || []) {
        const footer = String(embed.footer?.text || "");
        if (!footer.startsWith("Humble Game Bundle")) continue;
        const link = getGameBundleLink({ product_url: embed.url });
        if (!link) continue;

        const key = normalizeBundleLink(link);
        const current = announcements.get(key);
        if (current && current.createdAt >= message.createdAt.toISOString()) continue;

        const endField = (embed.fields || []).find(field =>
          /^(?:⏳\s*)?Dostępne do$|^Nowy termin$/i.test(String(field.name || "").trim())
        );
        announcements.set(key, {
          title: String(embed.title || "Humble Game Bundle").replace(/^🔥\s*/, ""),
          url: link,
          firstSeenAt: message.createdAt.toISOString(),
          lastSeenAt: message.createdAt.toISOString(),
          expiresAt: parseHumblePostedDate(endField?.value),
          createdAt: message.createdAt.toISOString()
        });
      }
    }
  } catch (error) {
    console.log("Humble: nie udało się sprawdzić wcześniejszych postów:", error.message);
  }

  return announcements;
}

function pruneInactiveHumbleBundles(savedData, currentLinks, saveData) {
  if (!currentLinks.length) return;

  const current = new Set(currentLinks);
  const previous = savedData.humbleBundles || [];
  const next = [...new Set(previous)].filter(link => current.has(link));

  if (
    previous.length !== next.length ||
    previous.some((link, index) => link !== next[index])
  ) {
    savedData.humbleBundles = next;
    saveData();

    console.log(
      `🧹 Humble: wyczyszczono nieaktywne bundle=${previous.length - next.length}`
    );
  }
}

module.exports.check = async (client, savedData, saveData) => {
  try {
    console.log("🔎 Humble: start sprawdzania");

    const channel = await client.channels.fetch(CHANNEL_ID);

    /* =========================
       🎮 HUMBLE GAMES
    ========================= */

    if (!savedData.humbleBundles) savedData.humbleBundles = [];
    if (!Array.isArray(savedData.humbleBundleHistory)) savedData.humbleBundleHistory = [];
    if (
      !savedData.humbleBundleSitemapLastmod ||
      typeof savedData.humbleBundleSitemapLastmod !== "object" ||
      Array.isArray(savedData.humbleBundleSitemapLastmod)
    ) savedData.humbleBundleSitemapLastmod = {};
    const pendingSitemapLastmods = new Map();
    const saveSitemapLastmod = key => {
      const lastmod = pendingSitemapLastmods.get(key);
      if (!lastmod) return;
      savedData.humbleBundleSitemapLastmod[key] = lastmod;
      pendingSitemapLastmods.delete(key);
      saveData();
    };
    const recentAnnouncements = await getRecentHumbleAnnouncements(channel);

    // Humble has been showing active game bundles on both catalog routes.
    // Fetch both pages together, then verify only the discovered candidates
    // against their own bundle metadata. This catches offers missing from one
    // route without serially opening every link on the site.
    const listingResults = await Promise.allSettled([
      axios.get("https://www.humblebundle.com/bundles", {
        headers: { "User-Agent": "Mozilla/5.0" },
        timeout: 15000
      }),
      axios.get("https://www.humblebundle.com/games", {
        headers: { "User-Agent": "Mozilla/5.0" },
        timeout: 15000
      })
    ]);
    const listingPages = [];
    for (let index = 0; index < listingResults.length; index++) {
      const result = listingResults[index];
      if (result.status === "fulfilled") {
        listingPages.push(result.value.data);
      } else {
        const route = index === 0 ? "/bundles" : "/games";
        console.log(`Humble: katalog ${route} niedostępny:`, result.reason?.message);
      }
    }

    const listingBundles = [...new Map(
      listingPages
        .flatMap(page => extractGameBundles(page))
        .map(bundle => [normalizeBundleLink(getGameBundleLink(bundle)), bundle])
        .filter(([link]) => Boolean(link))
    ).values()];
    const discoveredBundles = new Map(
      listingBundles
        .map(bundle => [getGameBundleLink(bundle), bundle])
        .filter(([link]) => Boolean(link))
        .map(([link, bundle]) => [normalizeBundleLink(link), bundle])
    );

    // Some active game bundles are missing from /bundles while their detail
    // pages and sitemap are live. Use recent/new sitemap entries as a fallback.
    // Only inspect /games/ pages, and only announce pages confirmed as active
    // Humble game bundles by their own detail payload.
    let sitemapChanged = false;
    try {
      const { data: sitemapXml } = await axios.get(
        "https://www.humblebundle.com/sitemap.xml",
        { headers: { "User-Agent": "Mozilla/5.0" }, timeout: 15000 }
      );
      const sitemapEntries = extractGameBundleSitemapEntries(sitemapXml);
      const recentCutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
      const sitemapCandidates = [];

      for (const entry of sitemapEntries) {
        const key = normalizeBundleLink(entry.url);
        const previousLastmod = savedData.humbleBundleSitemapLastmod[key];
        if (discoveredBundles.has(key)) {
          if (previousLastmod !== entry.lastmod) {
            savedData.humbleBundleSitemapLastmod[key] = entry.lastmod;
            sitemapChanged = true;
          }
          continue;
        }

        const changedSinceLastScan = Boolean(previousLastmod && previousLastmod !== entry.lastmod);
        const recentlyAdded = !previousLastmod && Date.parse(entry.lastmod) >= recentCutoff;
        if (changedSinceLastScan || recentlyAdded) {
          sitemapCandidates.push(entry);
        } else if (!previousLastmod) {
          // Establish a baseline for old sitemap entries without backfilling
          // years of already-ended bundles on the first scan.
          savedData.humbleBundleSitemapLastmod[key] = entry.lastmod;
          sitemapChanged = true;
        }
      }

      for (let index = 0; index < sitemapCandidates.length; index += 4) {
        const batch = sitemapCandidates.slice(index, index + 4);
        const results = await Promise.all(batch.map(async entry => ({
          entry,
          details: await getBundleDetailsFromPage(entry.url)
        })));

        for (const { entry, details } of results) {
          if (!details) continue;
          const key = normalizeBundleLink(entry.url);
          const endDate = getBundleEndDate(details);
          if (String(details.bundleType || "").toLowerCase() !== "games") {
            savedData.humbleBundleSitemapLastmod[key] = entry.lastmod;
            sitemapChanged = true;
            continue;
          }
          if (!endDate || Date.parse(endDate) <= Date.now()) {
            savedData.humbleBundleSitemapLastmod[key] = entry.lastmod;
            sitemapChanged = true;
            continue;
          }

          discoveredBundles.set(key, details);
          pendingSitemapLastmods.set(key, entry.lastmod);
          console.log("Humble: znaleziono aktywny pakiet z mapy strony:", getProductTitle(details));
        }
      }
      console.log(`Humble: mapa strony=${sitemapEntries.length} pakietów /games, sprawdzono nowych lub zmienionych=${sitemapCandidates.length}`);
    } catch (error) {
      console.log("Humble: mapa strony niedostępna:", error.message);
    }

    if (sitemapChanged) saveData();

    // /bundles is the actual bundle catalog. /games is the game storefront,
    // so it mostly contains individual store products rather than bundles.
    // getGameBundleLink keeps only /games/ bundle pages and excludes /books/
    // and /software/ entries from the mixed catalog.

    const gameBundles = [...discoveredBundles.values()];
    console.log(`Humble: katalogi=${listingPages.length}/2, kandydatów=${listingBundles.length}, aktywne pakiety gier=${gameBundles.length}`);
    if (gameBundles.length) {
      const currentLinks = gameBundles.map(getGameBundleLink).filter(Boolean);

      pruneInactiveHumbleBundles(savedData, currentLinks, saveData);

      for (const product of gameBundles) {
          const link = getGameBundleLink(product);

          const title = getProductTitle(product);
          const normalizedLink = normalizeBundleLink(link);
          const wasActive = savedData.humbleBundles.some(
            existing => normalizeBundleLink(existing) === normalizedLink
          );
          const similarBundle = findSimilarBundle(savedData.humbleBundleHistory, title);
          let previousRecord = [...savedData.humbleBundleHistory]
            .reverse()
            .find(entry => normalizeBundleLink(entry.url) === normalizedLink);
          let recoveredFromDiscord = false;
          if (!previousRecord) {
            const postedRecord = recentAnnouncements.get(normalizedLink);
            if (postedRecord) {
              previousRecord = { ...postedRecord };
              delete previousRecord.createdAt;
              savedData.humbleBundleHistory.push(previousRecord);
              savedData.humbleBundleHistory = savedData.humbleBundleHistory.slice(-500);
              recoveredFromDiscord = true;
              console.log("Humble: odtworzono historię z wcześniejszego posta:", title);
            }
          }
          if (recentAnnouncements.has(normalizedLink) && !wasActive) {
            savedData.humbleBundles.push(link);
            savedData.humbleBundles = [...new Set(savedData.humbleBundles)].slice(-100);
            recoveredFromDiscord = true;
          }
          if (recoveredFromDiscord) saveData();
          // A renewal must be the same listing; a similar title can be a new bundle.
          const renewalRecord = previousRecord;
          let endDate = getBundleEndDate(product);
          let pageDetails = null;
          const listedPrice = extractLowestPrice(product);
          const hasBrokenDisplayData = /\$?undefined\b/i.test(
            `${product.headline || ""} ${product.short_marketing_blurb || ""} ${product.marketing_blurb || ""}`
          );
          if (!endDate || listedPrice === "Brak danych" || hasBrokenDisplayData) {
            pageDetails = await getBundleDetailsFromPage(link);
            endDate ||= getBundleEndDate(pageDetails);
          }
          const extension = isBundleExtension(renewalRecord?.expiresAt, endDate);
          if ((wasActive || previousRecord) && !extension) {
            saveSitemapLastmod(normalizedLink);
            continue;
          }

          const description =
            pageDetails?.short_marketing_blurb ||
            product.short_marketing_blurb ||
            product.marketing_blurb ||
            "";

          const image =
            product.high_res_tile_image ||
            product.tile_image ||
            pageDetails?.tile_image ||
            null;

          const price = extractLowestPrice(pageDetails ? { ...product, ...pageDetails } : product);

          const embed = new EmbedBuilder()
            .setTitle(`🔥 ${title}`)
            .setURL(link)
            .setColor(0xC62828)
            .setFooter({ text: "Humble Game Bundle 🎮" })
            .setTimestamp();

          // Keep the full discovery copy out of renewal notices. Renewals only
          // carry the title, old/new end dates, and artwork.
          if (!extension) {
            embed
              .setDescription(
                `────────────────\n${trim(description)}${similarBundle ? `\n\nPodobny bundle był już wcześniej: **${similarBundle.title}** (${formatDate(similarBundle.firstSeenAt)}).` : ""}\n────────────────`
              )
              .addFields({ name: "💰 Cena minimalna", value: price, inline: false });
          }

          if (extension) {
            embed.addFields(
              { name: "Poprzednio do", value: formatDate(renewalRecord.expiresAt), inline: true },
              { name: "Nowy termin", value: formatDate(endDate), inline: true }
            );
          } else {
            embed.addFields({
              name: "⏳ Dostępne do",
              value: endDate ? formatDate(endDate) : "Sklep nie podał daty końca",
              inline: false
            });
          }

          if (image) embed.setImage(normalizeHumbleImage(image));

          if (extension) {
            const renewalEmbed = new EmbedBuilder()
              .setTitle(`🎮 ${title}`)
              .setURL(link)
              .setColor(0xC62828)
              .addFields(
                { name: "Poprzednio do", value: formatDate(renewalRecord.expiresAt), inline: true },
                { name: "Nowy termin", value: formatDate(endDate), inline: true }
              );
            if (image) renewalEmbed.setImage(normalizeHumbleImage(image));
            await channel.send({
              content: "🔁 **PAKIET PRZEDŁUŻONY - HUMBLE BUNDLE**",
              embeds: [renewalEmbed],
              allowedMentions: { parse: [] }
            });
          } else {
            await channel.send({
              content: `🔥 **NOWY HUMBLE GAME BUNDLE!** <@&${ROLE_ID}>`,
              allowedMentions: { parse: [], roles: [ROLE_ID] },
              embeds: [embed]
            });
          }

          if (!wasActive && !recentAnnouncements.has(normalizedLink)) savedData.humbleBundles.push(link);
          savedData.humbleBundles =
            [...new Set(savedData.humbleBundles)].slice(-100);

          const seenAt = new Date().toISOString();
          if (previousRecord) {
            previousRecord.lastSeenAt = seenAt;
            if (endDate) previousRecord.expiresAt = endDate;
          } else {
            savedData.humbleBundleHistory.push({
              title,
              url: link,
              firstSeenAt: seenAt,
              lastSeenAt: seenAt,
              expiresAt: endDate
            });
          }
          savedData.humbleBundleHistory = savedData.humbleBundleHistory.slice(-500);
          saveData();
          saveSitemapLastmod(normalizedLink);

          console.log("🚀 Humble GAME wysłany:", title);
      }
    } else {
      console.log("❌ Humble Games: nie znaleziono bundle w danych strony ani w linkach HTML");
    }

    /* =========================
       🎮 HUMBLE CHOICE
    ========================= */

    const { data: membershipHtml } = await axios.get(
      "https://www.humblebundle.com/membership",
      { headers: { "User-Agent": "Mozilla/5.0" } }
    );

    const membershipJson = findNestedValue(parseJsonScripts(membershipHtml), value =>
      Boolean(value.activeContentMachineName || value.navbarOptions?.productHumanName)
    );
    const choicePageInfo = getChoicePageInfo(membershipHtml);
    if (!membershipJson && !choicePageInfo) {
      console.log("❌ Humble Choice: nie znaleziono nazwy edycji w danych strony");
      return;
    }

    const machineName = membershipJson?.activeContentMachineName || choicePageInfo.machineName;
    const humanName = membershipJson?.navbarOptions?.productHumanName || choicePageInfo.humanName;
    const endDateRaw =
      membershipJson?.navbarOptions?.["activeContentEndDate|datetime"] || choicePageInfo?.endDate;
    const priceObj = membershipJson?.["baseSubscriptionPrice|money"] || choicePageInfo?.price;
    const choiceImage = findChoiceImage(membershipJson || {}, membershipHtml);

    if (!machineName) {
      console.log("❌ Humble Choice: brak machineName");
      return;
    }

    if (savedData.humbleChoice === machineName) {
      console.log("⏸ Humble Choice: bez zmian");
      return;
    }

    savedData.humbleChoice = machineName;
    saveData();

    const price = priceObj
      ? `${priceObj.amount} ${priceObj.currency}`
      : "Brak danych";

    const endDate = formatDate(endDateRaw);

    const embed = new EmbedBuilder()
      .setTitle(`🔥 ${humanName}`)
      .setURL("https://www.humblebundle.com/membership")
      .setColor(0xF1C40F)
      .setDescription(
        `────────────────\nNowa edycja Humble Choice jest już dostępna!\n────────────────`
      )
      .addFields(
        { name: "💰 Cena", value: price, inline: true },
        { name: "⏳ Dostępne do", value: endDate, inline: true }
      )
      .setFooter({ text: "Humble Choice 🎮" })
      .setTimestamp();

    if (choiceImage) embed.setImage(choiceImage);

    await channel.send({
      content: `🔥 **NOWY HUMBLE CHOICE!** <@&${ROLE_ID}>`,
      embeds: [embed]
    });

    console.log("🚀 Humble Choice wysłany:", humanName);

  } catch (err) {
    console.log("🔥 Humble error:", err.message);
  }
};

module.exports.isBundleExtension = isBundleExtension;
module.exports.extractLowestPrice = extractLowestPrice;
module.exports.getBundleEndDate = getBundleEndDate;
module.exports.formatDate = formatDate;
module.exports.getGameBundleLink = getGameBundleLink;
module.exports.getJsonScripts = getJsonScripts;
module.exports.parseJsonScripts = parseJsonScripts;
module.exports.extractGameBundles = extractGameBundles;
module.exports.extractNextFlightBundlePages = extractNextFlightBundlePages;
module.exports.getBundleDetailsFromPage = getBundleDetailsFromPage;
module.exports.getBundleEndDateFromPage = getBundleEndDateFromPage;
module.exports.getChoicePageInfo = getChoicePageInfo;
module.exports.getBundleEndDateFromPage = getBundleEndDateFromPage;
