const axios = require("axios");
const crypto = require("crypto");

const cheerio = require("cheerio");
const { isSignificantExtension } = require("./renewal");

const {
  EmbedBuilder
} = require("discord.js");

const CHANNEL_ID =
  process.env.BUNDLE_CHANNEL_ID || "1531609869327667210";

const ROLE_ID =
  "1371122206670852146";

const BUNDLE_BASE_URL =
  "https://www.greenmangamingbundles.com";

const LISTING_URLS = [
  "https://www.greenmangaming.com/bundles/",
  "https://www.greenmangaming.com/es/bundles/",
  "https://www.greenmangaming.com/en/bundles/",
  `${BUNDLE_BASE_URL}/bundles/`
];

const SITEMAP_FALLBACK_URLS = [
  `${BUNDLE_BASE_URL}/sitemap.xml`,
  `${BUNDLE_BASE_URL}/sitemap_index.xml`,
  `${BUNDLE_BASE_URL}/sitemap-index.xml`,
  "https://www.greenmangaming.com/sitemap.xml"
];

function normalizeBundleDetailUrl(rawUrl, baseUrl = BUNDLE_BASE_URL) {
  try {
    const parsed = new URL(rawUrl, baseUrl);
    const host = parsed.hostname.toLowerCase();
    const validHost = host === "greenmangaming.com" || host.endsWith(".greenmangaming.com") ||
      host === "greenmangamingbundles.com" || host.endsWith(".greenmangamingbundles.com");
    const pathSegments = parsed.pathname.split("/").filter(Boolean);
    const bundleIndex = pathSegments.findIndex(segment => segment.toLowerCase() === "bundles");
    const allowedPrefix = bundleIndex === 0 ||
      (bundleIndex === 1 && /^(?:[a-z]{2}|[a-z]{2}-[a-z]{2})$/i.test(pathSegments[0]));
    const segments = pathSegments.slice(bundleIndex);
    if (!validHost || !allowedPrefix || segments.length < 2 ||
        segments[1]?.toLowerCase() === "expired") return null;
    parsed.protocol = "https:";
    parsed.hostname = "www.greenmangamingbundles.com";
    parsed.port = "";
    parsed.pathname = `/${segments.join("/")}`;
    parsed.search = "";
    parsed.hash = "";
    return normalizeBundleUrl(parsed.toString());
  } catch {
    return null;
  }
}

function extractSitemapLocs(xml) {
  return [...String(xml || "").matchAll(/<loc\b[^>]*>([\s\S]*?)<\/loc>/gi)]
    .map(match => match[1].trim().replace(/&amp;/gi, "&"))
    .filter(Boolean);
}

async function discoverBundleUrlsFromSitemaps() {
  const headers = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
    Accept: "text/plain,application/xml,text/xml,*/*"
  };
  const sitemapQueue = [...SITEMAP_FALLBACK_URLS];
  try {
    const { data } = await axios.get(`${BUNDLE_BASE_URL}/robots.txt`, { headers, timeout: 12000 });
    const robotsSitemaps = [...String(data || "").matchAll(/^\s*Sitemap:\s*(\S+)/gim)]
      .map(match => match[1])
      .filter(url => /^https?:\/\/(?:[^/]+\.)?greenmangaming(?:bundles)?\.com\//i.test(url))
      .sort((a, b) => Number(/bundle/i.test(b)) - Number(/bundle/i.test(a)));
    sitemapQueue.unshift(...robotsSitemaps);
  } catch {
    // The known sitemap paths below remain as fallbacks when robots.txt is blocked.
  }

  const visited = new Set();
  const bundleUrls = new Set();
  while (sitemapQueue.length && visited.size < 30) {
    const sitemapUrl = sitemapQueue.shift();
    if (!sitemapUrl || visited.has(sitemapUrl)) continue;
    visited.add(sitemapUrl);
    try {
      const { data } = await axios.get(sitemapUrl, { headers, timeout: 15000, responseType: "text" });
      for (const loc of extractSitemapLocs(data)) {
        const bundleUrl = normalizeBundleDetailUrl(loc, sitemapUrl);
        if (bundleUrl) {
          bundleUrls.add(bundleUrl);
        } else if (/\.xml(?:[?#]|$)/i.test(loc) && !visited.has(loc) && sitemapQueue.length < 50) {
          try {
            const childHost = new URL(loc).hostname.toLowerCase();
            const isGMGHost = childHost === "greenmangaming.com" || childHost.endsWith(".greenmangaming.com") ||
              childHost === "greenmangamingbundles.com" || childHost.endsWith(".greenmangamingbundles.com");
            if (isGMGHost) sitemapQueue.push(loc);
          } catch {
            // Ignore malformed sitemap references.
          }
        }
      }
    } catch (error) {
      // Try the remaining sitemap candidates; one inaccessible URL should not
      // prevent discovery through the other official entry points.
    }
  }
  return [...bundleUrls];
}

function normalizeBundleUrl(rawUrl) {
  try {
    const url =
      new URL(
        rawUrl,
        BUNDLE_BASE_URL
      );

    url.search =
      "";

    url.hash =
      "";

    if (
      url.hostname === "greenmangamingbundles.com" ||
      url.hostname.endsWith(".greenmangamingbundles.com")
    ) {
      url.hostname = "www.greenmangamingbundles.com";
    }

    url.pathname =
      url.pathname.replace(
        /\/+$/,
        ""
      );

    return url
      .toString()
      .replace(
        /\/$/,
        ""
      );
  } catch {
    return String(rawUrl || "")
      .split("#")[0]
      .split("?")[0]
      .replace(
        /\/+$/,
        ""
      );
  }
}

function extractBundleUrls($, baseUrl) {
  const urls = new Set();

  const addUrl = raw => {
    if (!raw) return;
    try {
      const normalized = normalizeBundleDetailUrl(raw, baseUrl);
      if (normalized && normalized !== `${BUNDLE_BASE_URL}/bundles`) urls.add(normalized);
    } catch {
      // Ignore malformed or unrelated URLs.
    }
  };

  $("a[href]").each((_, element) => {
    const raw = $(element).attr("href");
    if (!raw) return;

    // GMG has changed the card class between listing releases. Check nearby
    // card-like parents instead of relying on one class name.
    const cardText = $(element).parents().addBack().toArray()
      .map(parent => $(parent).text().replace(/\s+/g, " ").trim())
      .filter(text => text.length > 0 && text.length < 1800 && /\b(?:ENDS|ENDED)\b/i.test(text))
      .sort((a, b) => a.length - b.length)[0] || "";
    if (/\bENDED\s*\d{1,2}\s+[A-Z]{3}\s+\d{4}\b/i.test(cardText)) return;

    addUrl(raw);
  });

  // Some listing versions render bundle cards from embedded JSON, where the
  // target URL is not exposed as an anchor in the initial document. Read only
  // GMG bundle-shaped URLs from the page source and pass them through the same
  // host/path validation as ordinary links.
  const source = $.html().replace(/\\\//g, "/").replace(/\\u002[fF]/g, "/");
  const urlPattern = /(?:https?:)?\/\/(?:[a-z0-9-]+\.)*greenmangaming(?:bundles)?\.com(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/bundles\/[a-z0-9][a-z0-9-]*/gi;
  for (const match of source.matchAll(urlPattern)) addUrl(match[0].startsWith("//") ? `https:${match[0]}` : match[0]);

  const relativePattern = /(?:["'])(\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?bundles\/[a-z0-9][a-z0-9-]*)(?:["'])/gi;
  for (const match of source.matchAll(relativePattern)) addUrl(match[1]);

  return [...urls];
}

function getKnownBundleUrls(
  savedData,
  saveData
) {
  savedData.gmgBundles ??=
    [];

  const normalized =
    [
      ...new Set(
        savedData.gmgBundles
          .map(normalizeBundleUrl)
          .filter(Boolean)
      )
    ].slice(-500);

  const changed =
    normalized.length !== savedData.gmgBundles.length ||
    normalized.some(
      (url, index) =>
        url !== savedData.gmgBundles[index]
    );

  if (changed) {
    savedData.gmgBundles =
      normalized;

    saveData();
  }

  return new Set(
    normalized
  );
}

function pruneInactiveBundleUrls(
  savedData,
  currentUrls,
  saveData
) {
  if (!currentUrls.length) {
    return;
  }

  savedData.gmgBundles ??=
    [];

  const current =
    new Set(
      currentUrls
    );

  const previous =
    [
      ...new Set(
        savedData.gmgBundles
          .map(normalizeBundleUrl)
          .filter(Boolean)
      )
    ];

  const next =
    previous.filter(
      url =>
        current.has(
          url
        )
    );

  if (
    previous.length !== next.length ||
    previous.some(
      (url, index) =>
        url !== next[index]
    )
  ) {
    savedData.gmgBundles =
      next;

    saveData();

    console.log(
      `🧹 GMG: wyczyszczono nieaktywne bundle=${previous.length - next.length}`
    );
  }
}

const NON_GAME_TITLE_PATTERN =
  /\b(software|audio|sound|music|producer|assets?|books?|e-?books?|epub|pdf|packt|career|data\s*(?:&|and)\s*ai|course|courses|training|certification|machine learning|artificial intelligence|python|unreal engine|unity|cad|3d model|texture|sample packs?|plugins?)\b/i;

const NON_GAME_PATTERNS =
  [
    /\bsoftware (bundle|collection|pack|suite)\b/,
    /\bplugins?\b/,
    /\binstrument bundle\b/,
    /\bstudio bundle\b/,
    /\bbook (bundle|collection|pack)\b/,
    /\be-?books?\b/,
    /\bepub\b/,
    /\bpdf formats?\b/,
    /\bpackt\b/,
    /\bcareer accelerator\b/,
    /\bdata\s*(?:&|and)\s*ai\b/,
    /\bdata science\b/,
    /\bmachine learning\b/,
    /\bartificial intelligence\b/,
    /\broyalty-free\b/,
    /\bsound effects?\b/,
    /\bsound packs?\b/,
    /\bsound lab\b/,
    /\bsfx\b/,
    /\baudio (pack|packs|engineering|creator|creators|library)\b/,
    /\bmusic (production|producer|makers|pack|bundle)\b/,
    /\bsample packs?\b/,
    /\bsound (library|design)\b/,
    /\bmega ?pack\b/,
    /\bassets?\b/,
    /\b3d models?\b/,
    /\b2d assets?\b/,
    /\bsprites?\b/,
    /\btextures?\b/,
    /\btexture pack\b/,
    /\bvfx\b/,
    /\benvironment pack\b/,
    /\bcharacter pack\b/,
    /\banimation pack\b/,
    /\bshaders?\b/,
    /\bmaterials?\b/,
    /\bicons?\b/,
    /\btilesets?\b/,
    /\bgui pack\b/
  ];

const EDUCATION_PATTERNS =
  [
    /\bcourses?\b/,
    /\blearn(?:ing)?\b/,
    /\btraining\b/,
    /\btutorials?\b/,
    /\bacademy\b/,
    /\bmasterclass\b/,
    /\blessons?\b/,
    /\bcertification\b/,
    /\bcareer\b/,
    /\bpython\b/
  ];

const DEV_PATTERNS =
  [
    /\bunreal engine\b/,
    /\bunity\b/,
    /\bblender\b/,
    /\bgodot\b/,
    /\bgame dev(?:elopment)?\b/
  ];

const GAME_SIGNAL_PATTERNS =
  [
    /\bgame bundle\b/,
    /\bgames bundle\b/,
    /\bsteam keys?\b/,
    /\bactivate on steam\b/,
    /\bredeem on steam\b/,
    /\bpc games?\b/,
    /\bvideo games?\b/,
    /\bgame keys?\b/
  ];

function matchesAny(
  text,
  patterns
) {
  return patterns.some(
    pattern =>
      pattern.test(text)
  );
}

function buildClassificationText(
  title,
  description,
  bodyText
) {
  const heroText =
    bodyText
      .split(/offer ends\b/i)[0];

  return (
    title +
    " " +
    description +
    " " +
    heroText
  ).toLowerCase();
}

function isGmgRenewal(wasAnnounced, previousEndAt, observedEndAt) {
  return Boolean(
    wasAnnounced &&
    isSignificantExtension(previousEndAt, observedEndAt)
  );
}

function getNonGameReason(
  titleText,
  classificationText
) {
  if (NON_GAME_TITLE_PATTERN.test(titleText)) {
    return "title";
  }

  if (matchesAny(classificationText, NON_GAME_PATTERNS)) {
    return "non-game keywords";
  }

  if (
    matchesAny(classificationText, DEV_PATTERNS) &&
    matchesAny(classificationText, EDUCATION_PATTERNS)
  ) {
    return "game-dev learning";
  }

  if (matchesAny(classificationText, EDUCATION_PATTERNS)) {
    return "education";
  }

  return null;
}

function hasGameSignal(
  classificationText
) {
  return matchesAny(
    classificationText,
    GAME_SIGNAL_PATTERNS
  );
}

function isExpiredBundle(
  bodyText
) {
  return /\b(bundle expired|offer ended|offer has ended|deal expired|this bundle has expired)\b/.test(
    bodyText
  );
}

function getOfferRemainingMs(bodyText) {
  const endTimestamp = String(bodyText || "").match(
    /offer ends\s+(\d{10,13})\b/i
  )?.[1];
  if (endTimestamp) {
    const numeric = Number(endTimestamp);
    const endAt = endTimestamp.length === 10 ? numeric * 1000 : numeric;
    const remaining = endAt - Date.now();
    if (Number.isFinite(remaining) && remaining > 0) return remaining;
  }

  const match = String(bodyText || "").match(
    /offer ends\s*(?:(\d+)\s*d)?\s*(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?\s*(?:(\d+)\s*s)?/i
  );
  if (!match || !match.slice(1).some(Boolean)) return null;
  const [, days = 0, hours = 0, minutes = 0, seconds = 0] = match;
  return ((Number(days) * 24 + Number(hours)) * 60 + Number(minutes)) * 60000 + Number(seconds) * 1000;
}

function formatGMGDate(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return new Intl.DateTimeFormat("pl-PL", {
    timeZone: "Europe/Warsaw",
    dateStyle: "medium",
    timeStyle: "short"
  }).format(date);
}

const CURRENCY_PRICE_PATTERN =
  /(?:[€£$]\s*\d+(?:[.,]\d{1,2})?)|(?:\b(?:USD|EUR|GBP|AUD|CAD|PLN)\b\s*\d+(?:[.,]\d{1,2})?)|(?:\d+(?:[.,]\d{1,2})?\s*\b(?:USD|EUR|GBP|AUD|CAD|PLN)\b)/gi;

function parsePriceCandidate(
  rawPrice
) {
  const text =
    String(rawPrice || "")
      .replace(
        /\s+/g,
        " "
      )
      .trim();

  const amountMatch =
    text.match(
      /\d+(?:[.,]\d{1,2})?/
    );

  if (!amountMatch) {
    return null;
  }

  const value =
    Number(
      amountMatch[0].replace(
        ",",
        "."
      )
    );

  if (!Number.isFinite(value)) {
    return null;
  }

  const code =
    text
      .toUpperCase()
      .match(
        /\b(USD|EUR|GBP|AUD|CAD|PLN)\b/
      )?.[1] || "";

  const symbol =
    text.match(
      /[€£$]/
    )?.[0] || "";

  const currency =
    code || symbol;

  const hasDecimals =
    /[.,]\d{1,2}/.test(
      amountMatch[0]
    );

  const amount =
    hasDecimals || !Number.isInteger(value)
      ? value.toFixed(2)
      : String(value);

  const display =
    currency.length === 3
      ? `${currency} ${amount}`
      : `${currency}${amount}`;

  return {
    value,
    display
  };
}

function getLowestPriceFromText(
  text
) {
  const prices =
    [
      ...String(text || "").matchAll(
        CURRENCY_PRICE_PATTERN
      )
    ]
      .map(match =>
        parsePriceCandidate(
          match[0]
        )
      )
      .filter(Boolean);

  if (!prices.length) {
    return null;
  }

  prices.sort(
    (a, b) =>
      a.value - b.value
  );

  return prices[0].display;
}

function getPriceAfterFrom(
  text
) {
  const match =
    String(text || "").match(
      /\bFROM\s+((?:[€£$]\s*\d+(?:[.,]\d{1,2})?)|(?:\b(?:USD|EUR|GBP|AUD|CAD|PLN)\b\s*\d+(?:[.,]\d{1,2})?)|(?:\d+(?:[.,]\d{1,2})?\s*\b(?:USD|EUR|GBP|AUD|CAD|PLN)\b))/i
    );

  return match
    ? parsePriceCandidate(
      match[1]
    )?.display || null
    : null;
}

function getListingPrices(
  $
) {
  const prices =
    new Map();

  $(".product-card").each(
    (_, card) => {
      const cardText =
        $(card)
          .text()
          .replace(
            /\s+/g,
            " "
          )
          .trim();

      const price =
        getPriceAfterFrom(
          cardText
        );

      if (!price) {
        return;
      }

      $(card)
        .find(
          "a[href*='greenmangamingbundles.com/bundles']"
        )
        .each(
          (_, link) => {
            const url =
              normalizeBundleUrl(
                $(link).attr(
                  "href"
                )
              );

            if (url) {
              prices.set(
                url,
                price
              );
            }
          }
        );
    }
  );

  return prices;
}

function getBundlePrice(
  $,
  fallbackPrice
) {
  const bodyText =
    $("body")
      .text()
      .replace(
        /\s+/g,
        " "
      )
      .trim();

  const checkoutIndex =
    bodyText.indexOf(
      "CHECKOUT"
    );

  if (checkoutIndex !== -1) {
    const startIndex =
      Math.max(
        bodyText.lastIndexOf(
          "Pay what you want",
          checkoutIndex
        ),
        bodyText.lastIndexOf(
          "Suggested",
          checkoutIndex
        )
      );

    if (startIndex !== -1) {
      const tierText =
        bodyText.slice(
          startIndex,
          checkoutIndex
        );

      const tierPrice =
        getLowestPriceFromText(
          tierText
        );

      if (tierPrice) {
        return tierPrice;
      }
    }
  }

  return fallbackPrice || null;
}

module.exports.check =
  async (
    client,
    savedData,
    saveData
  ) => {
    try {
      const stats = { checked: 0, sent: 0, renewed: 0, skipped: 0, failed: 0 };

      const listingPages = await Promise.all(
        LISTING_URLS.map(async (listingUrl) => {
          try {
            const { data: html } = await axios.get(listingUrl, {
              headers: {
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
                Accept: "text/html,application/xhtml+xml"
              },
              timeout: 20000
            });
            const $ = cheerio.load(html);
            const text = $("body").text().replace(/\s+/g, " ").toLowerCase();
            const urls = extractBundleUrls($, listingUrl);
            const challenge = /client challenge|just a moment|verify you are human/.test(text);
            return { listingUrl, $, urls, challenge };
          } catch (error) {
            return { listingUrl, $: cheerio.load(""), urls: [], challenge: true };
          }
        })
      );

      const usableListings = listingPages.filter(page => !page.challenge && page.urls.length);
      const listedBundleUrls = [...new Set(usableListings.flatMap(page => page.urls))];
      // The public listing is authoritative for current offers. Use the sitemap
      // only when the listing is blocked or unavailable; it also contains old
      // pages and would otherwise waste the scan budget on expired bundles.
      const sitemapUrls = listedBundleUrls.length ? [] : await discoverBundleUrlsFromSitemaps();
      const links = listedBundleUrls.length ? listedBundleUrls : sitemapUrls;
      const listingPrices = new Map();
      for (const page of usableListings) {
        for (const [url, price] of getListingPrices(page.$)) listingPrices.set(url, price);
      }

      const channel =
        await client.channels.fetch(
          CHANNEL_ID
        );

      const known =
        getKnownBundleUrls(
          savedData,
          saveData
        );
      savedData.gmgBundleExpiries ??= {};
      const listedUrls = [...new Set([
        ...links,
        ...Object.keys(savedData.gmgBundleExpiries).map(normalizeBundleUrl)
      ])];
      const newUrls = listedUrls.filter(url => !known.has(url));
      const previouslyKnown = listedUrls.length - newUrls.length;
      // Rotate through the saved URLs even if every listing URL is challenged.
      const knownUrls = [...known];
      const renewalLimit = Math.max(1, Number(process.env.GMG_RENEWAL_CHECK_LIMIT || 5));
      const renewalCursor = Number(savedData.gmgBundleRenewalCursor || 0) % Math.max(knownUrls.length, 1);
      const checkedKnown = knownUrls.length
        ? Array.from({ length: Math.min(renewalLimit, knownUrls.length) }, (_, index) => knownUrls[(renewalCursor + index) % knownUrls.length])
        : [];
      savedData.gmgBundleRenewalCursor = knownUrls.length
        ? (renewalCursor + checkedKnown.length) % knownUrls.length
        : 0;
      saveData();
      const urlsToCheck = [...newUrls, ...checkedKnown];
      const queuedUrls = new Set(urlsToCheck);

      for (let queueIndex = 0; queueIndex < urlsToCheck.length; queueIndex += 1) {
        const url = urlsToCheck[queueIndex];
        try {
          stats.checked += 1;
          const {
            data: bundleHtml
          } =
            await axios.get(
              url,

              {
                headers: {
                  "User-Agent":
                    "Mozilla/5.0"
                },

                timeout: 15000
              }
            );

          const $$ =
            cheerio.load(
              bundleHtml
            );

          // Detail pages link to other live bundles. Use those official links as
          // a fallback discovery graph when GMG's main listing is incomplete.
          for (const discoveredUrl of extractBundleUrls($$, url)) {
            if (!queuedUrls.has(discoveredUrl)) {
              queuedUrls.add(discoveredUrl);
              urlsToCheck.push(discoveredUrl);
            }
          }

          const bodyText =
            $$("body")
              .text()
              .replace(
                /\s+/g,
                " "
              )
              .toLowerCase();
          const remainingMs = getOfferRemainingMs(bodyText);
          const observedEndAt = remainingMs === null
            ? null
            : new Date(Date.now() + remainingMs).toISOString();

          // =========================
          // EXPIRED
          // =========================

          if (isExpiredBundle(bodyText)) {
            stats.skipped += 1;
            continue;
          }

          const title =
            $$(
              "meta[property='og:title']"
            ).attr(
              "content"
            ) ||
            $$("h1")
              .first()
              .text()
              .trim();

          const description =
            $$(
              "meta[property='og:description']"
            ).attr(
              "content"
            ) ||
            "Sprawdź bundle.";

          const image =
            $$(
              "meta[property='og:image']"
            ).attr(
              "content"
            ) || null;

          const price =
            getBundlePrice(
              $$,
              listingPrices.get(
                url
              )
            );

          const classificationText =
            buildClassificationText(
              title,
              description,
              bodyText
            );

          const fullText =
            classificationText;

          const titleText =
            title.toLowerCase();

          // =========================
          // BLOCKLISTS
          // =========================

          const HARD_BLOCK =
            [
              // software / tools
              "software bundle",
              "software collection",
              "software pack",
              "software suite",
              "plugin",
              "plugins",
              "instrument bundle",
              "studio bundle",

              // books / learning
              "book bundle",
              "book collection",
              "book pack",
              "ebook",
              "ebooks",
              "epub",
              "pdf format",
              "pdf formats",
              "packt",
              "career accelerator",
              "data & ai",
              "data and ai",
              "data science",
              "machine learning",
              "artificial intelligence",

              // audio
              "royalty-free",
              "sound effects",
              "sound effect",
              "sound pack",
              "sound packs",
              "sfx",
              "audio pack",
              "audio packs",
              "audio engineering",
              "audio creator",
              "audio creators",
              "music production",
              "music producer",
              "music makers",
              "sample pack",
              "sample packs",
              "music pack",
              "audio library",
              "sound library",
              "sound design",

              // assets
              "megapack",
              "mega pack",
              "asset",
              "assets",
              "3d model",
              "3d models",
              "sprites",
              "textures",
              "texture pack",
              "vfx",
              "environment pack",
              "character pack",
              "animation pack",
              "shader",
              "materials",
              "icons",
              "tileset",
              "gui pack"
            ];

          const SOFT_BLOCK =
            [
              "creator",
              "studio",
              "tool",
              "tools",
              "editor",
              "editing",
              "resource"
            ];

          const EDUCATION_BLOCK =
            [
              "course",
              "courses",
              "learn",
              "learning",
              "training",
              "tutorial",
              "academy",
              "masterclass",
              "lessons",
              "book",
              "books",
              "ebook",
              "ebooks",
              "certification",
              "career",
              "data science",
              "machine learning",
              "artificial intelligence",
              "python"
            ];

          const DEV_KEYWORDS =
            [
              "unity",
              "unreal",
              "blender",
              "godot",
              "game dev",
              "game development"
            ];

          const GAME_HINTS =
            [
              "steam key",
              "steam keys",
              "activate on steam",
              "redeem on steam",
              "pc game",
              "pc games",
              "game bundle",
              "games bundle",
              "dlc pack",
              "game keys"
            ];

          // =========================
          // DETECT
          // =========================

          const hasGame =
            hasGameSignal(
              classificationText
            );

          const hasHard =
            matchesAny(
              classificationText,
              NON_GAME_PATTERNS
            );

          const hasSoft =
            SOFT_BLOCK.some(
              w =>
                fullText.includes(
                  w
                )
            );

          const hasEdu =
            matchesAny(
              classificationText,
              EDUCATION_PATTERNS
            );

          const hasDev =
            matchesAny(
              classificationText,
              DEV_PATTERNS
            );

          const looksLikeAsset =
            fullText.includes(
              "3d"
            ) ||
            fullText.includes(
              "2d"
            ) ||
            fullText.includes(
              "asset"
            ) ||
            fullText.includes(
              "environment"
            ) ||
            fullText.includes(
              "textures"
            );

          // =========================
          // FILTERS
          // =========================

          const nonGameReason =
            getNonGameReason(
              titleText,
              classificationText
            );

          if (nonGameReason) {
            stats.skipped += 1;
            continue;
          }

          if (!hasGameSignal(classificationText)) {
            stats.skipped += 1;
            continue;
          }

          if (
            NON_GAME_TITLE_PATTERN.test(
              titleText
            )
          ) {
            stats.skipped += 1;
            continue;
          }

          if (hasHard) {
            stats.skipped += 1;
            continue;
          }

          if (
            looksLikeAsset &&
            !hasGame
          ) {
            stats.skipped += 1;
            continue;
          }

          if (
            (
              fullText.includes(
                "music"
              ) ||
              fullText.includes(
                "audio"
              ) ||
              fullText.includes(
                "sound"
              )
            ) &&
            !hasGame
          ) {
            stats.skipped += 1;
            continue;
          }

          if (
            hasEdu &&
            !hasGame
          ) {
            stats.skipped += 1;
            continue;
          }

          if (
            hasDev &&
            hasEdu
          ) {
            stats.skipped += 1;
            continue;
          }

          if (
            hasSoft &&
            !hasGame
          ) {
            stats.skipped += 1;
            continue;
          }

          if (!hasGame) {
            stats.skipped += 1;
            continue;
          }

          // =========================
          // VALID GAME BUNDLE
          // =========================

          const wasAnnounced = known.has(url);
          const previousEndAt = savedData.gmgBundleExpiries[url]?.endAt || null;
          const extension = isGmgRenewal(wasAnnounced, previousEndAt, observedEndAt);

          if (wasAnnounced && !previousEndAt) {
            if (observedEndAt) {
              savedData.gmgBundleExpiries[url] = { endAt: observedEndAt, updatedAt: new Date().toISOString() };
            }
            saveData();
            stats.skipped += 1;
            continue;
          }

          if (wasAnnounced && previousEndAt && !extension) {
            saveData();
            stats.skipped += 1;
            continue;
          }

          const embed =
            new EmbedBuilder()
              .setTitle(
                `🟢 ${title}`
              )

              .setURL(
                url
              )

              .setColor(
                extension ? 0x2ecc71 : 0x3498db
              )

              .setDescription(
                (
                  price
                    ? `💰 Cena od: **${price}**\n\n`
                    : ""
                ) +
                (extension
                  ? "Termin dostępności tej oferty został przedłużony.\n\n"
                  : "") +
                description.substring(
                  0,
                  400
                )
              )

              .setFooter({
                text:
                  "Green Man Gaming Bundle 🎮"
              })

              .setTimestamp();

          if (extension) {
            embed.addFields(
              { name: "Poprzednio do", value: formatGMGDate(previousEndAt), inline: true },
              { name: "Nowy termin", value: formatGMGDate(observedEndAt), inline: true }
            );
          } else if (observedEndAt) {
            embed.addFields({ name: "⏳ Dostępne do", value: formatGMGDate(observedEndAt), inline: false });
          }

          if (image) {
            embed.setImage(
              image
            );
          }

          if (extension) {
            const renewalEmbed = new EmbedBuilder()
              .setTitle(`🎮 ${title}`)
              .setURL(url)
              .setColor(0x75B900)
              .addFields(
                { name: "Poprzednio do", value: formatGMGDate(previousEndAt), inline: true },
                { name: "Nowy termin", value: formatGMGDate(observedEndAt), inline: true }
              );
            if (image) renewalEmbed.setImage(image);
            await channel.send({
              content: "🔁 **PAKIET PRZEDŁUŻONY - GREEN MAN GAMING**",
              embeds: [renewalEmbed],
              allowedMentions: { parse: [] },
              nonce: crypto.createHash("sha256").update(`gmg:${url}:${observedEndAt}:renewal`).digest("hex").slice(0, 25),
              enforceNonce: true
            });
          } else {
            await channel.send({
              content: `🟢 **NOWY GREEN MAN GAMING BUNDLE!** <@&${ROLE_ID}>`,
              allowedMentions: { parse: [], roles: [ROLE_ID] },
              embeds: [embed],
              nonce: crypto.createHash("sha256").update(`gmg:${url}:${observedEndAt || "no-end"}:new`).digest("hex").slice(0, 25),
              enforceNonce: true
            });
          }

          if (!wasAnnounced) savedData.gmgBundles.push(url);
          savedData.gmgBundles = [...new Set(savedData.gmgBundles.map(normalizeBundleUrl).filter(Boolean))].slice(-500);
          known.add(url);
          if (observedEndAt) {
            savedData.gmgBundleExpiries[url] = { endAt: observedEndAt, updatedAt: new Date().toISOString() };
          }
          saveData();
          stats.sent += 1;
          if (extension) stats.renewed += 1;
        } catch (e) {
          stats.failed += 1;
        }
      }

      console.log(
        `GMG: found=${listedUrls.length} known=${previouslyKnown} checked=${stats.checked} sent=${stats.sent} renewed=${stats.renewed} skipped=${stats.skipped} failed=${stats.failed}`
      );
    } catch (err) {
      console.log(`GMG: scan failed (${err.response?.status || err.message})`);
    }
  };
module.exports.getOfferRemainingMs = getOfferRemainingMs;
module.exports.formatGMGDate = formatGMGDate;
module.exports.extractBundleUrls = extractBundleUrls;
module.exports.normalizeBundleDetailUrl = normalizeBundleDetailUrl;
module.exports.extractSitemapLocs = extractSitemapLocs;
module.exports.buildClassificationText = buildClassificationText;
module.exports.isGmgRenewal = isGmgRenewal;
