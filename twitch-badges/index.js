const axios = require("axios");
const crypto = require("node:crypto");
const { EmbedBuilder } = require("discord.js");

const API_URL = "https://ttvdrops.lovinator.space/api/v1/twitch/campaigns/";
const API_ORIGIN = "https://ttvdrops.lovinator.space";
const REWARD_CAMPAIGNS_URL = "https://drops.sunkwi.com/api/twitch/rewards";
const GLOBAL_BADGES_URL = "https://drops.sunkwi.com/api/twitch/badges";
// Sunkwi's anonymous API limit is one request per route per five minutes.
const REWARD_SOURCE_CACHE_MS = 5 * 60 * 1000 + 15 * 1000;
const CHANNEL_ID = "1545521319284838602";
// Twitch's public campaign feed omits the hosting channel for this short
// Capcom broadcast badge. Verified from Capcom's announcement: the stream is
// on Twitch.tv/CapcomUSA. Keep this narrowly scoped fallback so future scans
// can still render the real participant instead of an empty channel section.
const KNOWN_CAMPAIGN_CHANNELS = new Map([
  ["c90d291b-9da5-41fe-8d34-d847089a580c", [
    { name: "capcom_es", display_name: "Capcom_Es" },
    { name: "capcom_germany", display_name: "Capcom_Germany" },
    { name: "capcomusa", display_name: "CapcomUSA" },
    { name: "dechartgames", display_name: "DechartGames" },
    { name: "jessecox", display_name: "JesseCox" },
    { name: "karimcheese", display_name: "KarimCheese" },
    { name: "mcd00dle", display_name: "mcd00dle" },
    { name: "scott_falco", display_name: "Scott_Falco" },
    { name: "whoischelsea", display_name: "whoischelsea" }
  ]]
]);
// Mega Man: Dual Override runs across several Capcom Twitch categories.
// The badge source has sometimes exposed only its first category and omitted
// its channel list, so keep the verified campaign scope as a fallback.
const KNOWN_CAMPAIGN_CATEGORIES = new Map([
  ["4bec7bbe-d891-4fc2-b1e2-eb37ccb92e9a", [
    "Street Fighter 6",
    "Resident Evil: Requiem",
    "Onimusha: Way of the Sword",
    "PRAGMATA",
    "Mega Man Star Force: Legacy Collection",
    "Monster Hunter Wilds",
    "Monster Hunter Stories 3: Twisted Reflection",
    "Dragon's Dogma 2: Dark Arisen",
    "Mega Man 11"
  ]]
]);
const FREE_ROLE_ID = process.env.TWITCH_BADGE_FREE_ROLE_ID?.trim() || "1545400230504046602";
const PAID_ROLE_ID = process.env.TWITCH_BADGE_PAID_ROLE_ID?.trim() || "1545511812148236378";
const REWARD_MESSAGE_FORMAT_VERSION = 13;
const RENEWAL_MIN_EXTENSION_MS = 20 * 60 * 60 * 1000;
const PAGE_SIZE = 500;
const DETAIL_CONCURRENCY = 10;
const GAME_ITEM_TYPES = new Set(["DIRECT_ENTITLEMENT", "IN_GAME_ITEM", "GAME_ITEM", "SKIN", "LOOT"]);
const TWITCH_REWARD_SOURCE_CACHE_VERSION = 6;
const EXTRA_GAME_REWARD_TYPES = new Set([
  "SKIN",
  "IN_GAME_ITEM",
  "GAME_ITEM",
  "LOOT"
]);
const POKEMON_EVOLUTION_PARENTS = new Map([
  ["pikachu", "Pichu"],
  ["ivysaur", "Bulbasaur"], ["venusaur", "Ivysaur"],
  ["wartortle", "Squirtle"], ["blastoise", "Wartortle"],
  ["charmeleon", "Charmander"], ["charizard", "Charmeleon"],
  ["haunter", "Gastly"], ["gengar", "Haunter"],
  ["prinplup", "Piplup"], ["empoleon", "Prinplup"],
  ["golduck", "Psyduck"], ["slowbro", "Slowpoke"], ["snorlax", "Munchlax"]
]);
const POKEMON_EVOLUTION_ROOTS = new Map([
  ["pikachu", "Pichu"],
  ["ivysaur", "Bulbasaur"], ["venusaur", "Bulbasaur"],
  ["wartortle", "Squirtle"], ["blastoise", "Squirtle"],
  ["charmeleon", "Charmander"], ["charizard", "Charmander"],
  ["haunter", "Gastly"], ["gengar", "Gastly"],
  ["prinplup", "Piplup"], ["empoleon", "Piplup"],
  ["golduck", "Psyduck"], ["slowbro", "Slowpoke"], ["snorlax", "Munchlax"]
]);
const POKEMON_BASE_FALLBACKS = new Map([
  ["pichu", { paid: false, endAt: "2026-11-02T08:59:59+01:00" }],
  ["piplup", { paid: false, endAt: "2027-01-01T07:59:59+01:00" }],
  ["bulbasaur", { paid: true, endAt: "2026-10-02T08:59:59+02:00" }],
  ["charmander", { paid: true, endAt: "2026-10-02T08:59:59+02:00" }],
  ["squirtle", { paid: true, endAt: "2026-10-02T08:59:59+02:00" }],
  ["gastly", { paid: true, endAt: "2026-10-25T08:59:59+02:00", claimUntil: "23 lis 2026", progressRequired: true }],
  ["psyduck", { paid: true }], ["slowpoke", { paid: true }], ["munchlax", { paid: true }]
]);
const POKEMON_PAID_STARTER_BADGES = ["Bulbasaur", "Squirtle", "Charmander"];
const POKEMON_WINTER_PAID_BADGES = ["Psyduck", "Slowpoke", "Munchlax"];
// Winter Drops Fest windows. The paid Poké Ball offer ends before the
// already-earned balls expire, so both deadlines belong in the message.
const POKEMON_WINTER_BALL_EARN_UNTIL = "2027-01-01T06:00:00.000Z";
const POKEMON_WINTER_BALL_OPEN_UNTIL = "2027-01-31T06:00:00.000Z";
const POKEMON_WINTER_BADGE_TITLES = new Set([
  "piplup", "prinplup", "empoleon", "psyduck", "golduck", "slowpoke", "slowbro", "munchlax", "snorlax"
]);
const POKEMON_EVOLUTION_CATEGORIES = [
  "Pokémon FireRed/LeafGreen", "Pokémon Pokopia", "Pokémon UNITE", "Pokémon Champions",
  "Pokémon GO", "Pokémon Legends: Z-A", "Pokémon Scarlet/Violet",
  "Pokémon Trading Card Game Pocket", "Pokémon Trading Card Game", "Pokémon Trading Card Game Live",
  "Just Chatting", "DJs", "Art", "Special Events", "Sports", "Music",
  "Talk Shows & Podcasts", "Animals, Aquariums, and Zoos", "Co-working & Studying", "Makers & Crafting"
];

function slugifyGameCategory(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[’']/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function normalizePokemonBadgeTitle(value) {
  return String(value || "").trim().toLowerCase()
    .replace(/^pokémon\s+/i, "")
    .replace(/\s+(?:(?:chat\s+)?badge)$/i, "");
}

function extractEvolutionParent(description) {
  const text = String(description || "");
  const patterns = [
    /evolv\w*\s+(?:the\s+|your\s+)?([\p{L}\p{N}][\p{L}\p{N} .'’_-]{0,55}?)\s+(?:chat\s+)?badge\b/iu,
    /(?:evolves?\s+from|evolved\s+from)\s+(?:the\s+)?([\p{L}\p{N}][\p{L}\p{N} .'’_-]{0,55}?)(?:\s+badge)?(?:[.,;]|$)/iu
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) return match[1].trim().replace(/[.'’_-]+$/, "");
  }
  return null;
}

function formatDate(value) {
  if (!value) return "brak danych";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "brak danych";
  return new Intl.DateTimeFormat("pl-PL", {
    timeZone: "Europe/Warsaw",
    dateStyle: "medium",
    timeStyle: "short"
  }).format(date);
}

function validateCampaignSnapshot(summary, campaign, now = Date.now()) {
  if (!summary || !campaign || summary.twitch_id !== campaign.twitch_id) {
    return "campaign id mismatch";
  }
  if (!campaign.is_fully_imported) return "campaign details incomplete";

  if (campaign.source === "sunkwi-reward-campaigns") {
    const startAt = Date.parse(campaign.start_at || "");
    const endAt = Date.parse(campaign.end_at || "");
    if (![startAt, endAt].every(Number.isFinite)) return "reward campaign dates missing or invalid";
    if (startAt >= endAt) return "invalid reward campaign date range";
    if (!new Set(["active", "upcoming"]).has(String(campaign.status).toLowerCase())) {
      return "reward campaign is not active/upcoming";
    }
    return null;
  }
  if (campaign.source === "sunkwi-global-badges") {
    const startAt = Date.parse(campaign.start_at || "");
    const endAt = Date.parse(campaign.end_at || "");
    if (![startAt, endAt].every(Number.isFinite)) return "badge campaign dates missing or invalid";
    if (startAt >= endAt) return "invalid badge campaign date range";
    if (!new Set(["active", "upcoming"]).has(String(campaign.status).toLowerCase())) {
      return "badge campaign is not active/upcoming";
    }
    return null;
  }

  const operations = new Set(campaign.operation_names || []);
  if (!operations.has("ViewerDropsDashboard") || !operations.has("DropCampaignDetails")) {
    return "missing Twitch campaign operation provenance";
  }

  const startAt = Date.parse(campaign.start_at || "");
  const endAt = Date.parse(campaign.end_at || "");
  if (![startAt, endAt].every(Number.isFinite)) {
    return "campaign dates missing or invalid";
  }
  if (startAt >= endAt) return "invalid campaign date range";

  const status = String(campaign.status).toLowerCase();
  if (!new Set(["active", "upcoming"]).has(status)) return "campaign is not active/upcoming";

  const summaryGameId = summary.game?.twitch_id;
  const detailGameId = campaign.game?.twitch_id;
  // The detailed Twitch campaign response is the source of truth when list summaries lag.
  if (summaryGameId && detailGameId && summaryGameId !== detailGameId) {
    console.log(`Twitch Drops: rozbieżna kategoria dla ${campaign.name}; używam szczegółów kampanii`);
  }
  if (summary.name !== campaign.name || summary.status !== campaign.status ||
      Date.parse(summary.start_at || "") !== startAt || Date.parse(summary.end_at || "") !== endAt) {
    console.log(`Twitch Drops: lista i szczegóły ${campaign.name} się różnią; używam szczegółów kampanii`);
  }

  return null;
}

function collectCampaignChannels(...sources) {
  const channels = [];
  const seen = new Set();
  const add = value => {
    if (!value) return;
    for (const row of Array.isArray(value) ? value : [value]) {
      const channel = typeof row === "string" ? { name: row, display_name: row } : row;
      const name = String(channel?.name || channel?.login || channel?.username || channel?.channelLogin || "").trim();
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      channels.push({ ...channel, name, display_name: channel.display_name || channel.displayName || name });
    }
  };
  for (const source of sources) {
    if (!source || typeof source !== "object") continue;
    for (const key of ["allowed_channels", "allowedChannels", "channels", "participating_channels", "participatingChannels", "eligible_channels", "eligibleChannels", "streamers"]) add(source[key]);
    add(source.channel);
  }
  return channels;
}

function flattenCampaignBenefits(campaign) {
  const rewards = [];
  if (!campaign || typeof campaign !== "object") return rewards;

  for (const drop of campaign.drops || []) {
    const minutes = Number(drop.required_minutes_watched);
    const subs = Number(drop.required_subs);
    if (!Number.isFinite(minutes) || !Number.isFinite(subs)) continue;
    if (minutes < 0 || minutes > 900 || subs < 0 || subs > 5) continue;
    if (minutes <= 0 && subs <= 0) continue;

    const campaignStart = Date.parse(campaign.start_at);
    const campaignEnd = Date.parse(campaign.end_at);
    const dropStart = Date.parse(drop.start_at || campaign.start_at);
    const dropEnd = Date.parse(drop.end_at || campaign.end_at);
    if (
      ![campaignStart, campaignEnd, dropStart, dropEnd].every(Number.isFinite) ||
      dropStart < campaignStart ||
      dropEnd > campaignEnd ||
      dropStart >= dropEnd
    ) continue;

    for (const benefit of drop.benefits || []) {
      const type = String(benefit?.distribution_type || "OTHER").toUpperCase();
      if (!benefit?.twitch_id || !benefit?.name) continue;
      const knownChannels = KNOWN_CAMPAIGN_CHANNELS.get(String(campaign.twitch_id)) || [];
      const allowedChannels = collectCampaignChannels(benefit, drop, campaign, { channels: knownChannels });
      const eligibleCategories = Array.isArray(drop.eligible_categories) && drop.eligible_categories.length
        ? drop.eligible_categories
        : Array.isArray(drop.categories) && drop.categories.length
          ? drop.categories
          : [];
      rewards.push({
        key: `${campaign.twitch_id}:${drop.twitch_id}:${benefit.twitch_id}`,
        type,
        name: benefit.name,
        imageUrl: benefit.image_url
          ? new URL(benefit.image_url, API_ORIGIN).toString()
          : null,
        minutes,
        subs,
        specificDay: benefit.specific_day || drop.specificDay || null,
        randomSubCollectionSize: benefit.random_sub_collection_size || drop.randomSubCollectionSize || null,
        randomPoolInfo: benefit.random_pool_info || null,
        evolutionFrom: benefit.evolution_from || null,
        evolutionInfo: benefit.evolution_info || null,
        pokemonInfo: benefit.pokemon_info || null,
        noRolePing: Boolean(benefit.no_role_ping),
        collectionInfo: benefit.collection_info || drop.collectionInfo || null,
        dropName: drop.name,
        campaignName: campaign.name,
        campaignId: campaign.twitch_id,
        campaignStart: drop.start_at || campaign.start_at,
        campaignEnd: drop.end_at || campaign.end_at,
        campaignUrl: `https://dashboard.twitch.tv/viewer-rewards/drops?id=${campaign.twitch_id}`,
        gameName: drop.game?.display_name || drop.game?.name || campaign.game?.display_name || campaign.game?.name || "Twitch",
        gameSlug: slugifyGameCategory(
          drop.game?.slug || drop.game?.category_slug || campaign.game?.slug || campaign.game?.category_slug ||
          campaign.game?.name || campaign.game?.display_name
        ),
        channels: allowedChannels,
        channelCount: drop.channel_count == null
          ? allowedChannels.length
          : Math.max(Number(drop.channel_count) || 0, allowedChannels.length),
        eligibleCategories,
        isGlobalTwitchEmote: type === "EMOTE" && benefit.is_global_twitch_emote !== false &&
          !benefit.channel_id && !benefit.channelId && !benefit.channel,
        repeat: drop.repeat || benefit.repeat || null,
        description: campaign.description || ""
      });
    }
  }

  return rewards;
}

function imageUrlFromRewardImage(image) {
  if (typeof image === "string") return image;
  return image?.image1xURL || image?.url || null;
}

function normalizeRewardCampaign(campaign) {
  if (!campaign?.id || !campaign?.name) return null;
  const startsAt = campaign.startsAt || campaign.starts_at;
  const endsAt = campaign.endsAt || campaign.ends_at;
  const status = String(campaign.status || "").toLowerCase();
  if (!startsAt || !endsAt || !["active", "upcoming"].includes(status)) return null;

  const groupRows = Array.isArray(campaign.rewardGroups) && campaign.rewardGroups.length
    ? campaign.rewardGroups
    : [{ id: `${campaign.id}:all`, unlockRequirements: campaign.unlockRequirements, rewards: campaign.rewards }];
  const campaignGame = campaign.game || groupRows.flatMap(group => group.categories || [])[0] || null;
  const seenRewardIds = new Set();
  const drops = [];
  for (let groupIndex = 0; groupIndex < groupRows.length; groupIndex++) {
    const group = groupRows[groupIndex];
    const requirements = group.unlockRequirements || campaign.unlockRequirements || {};
    const minutes = Number(requirements.minuteWatchedGoal ?? requirements.requiredMinutesWatched ?? 0);
    const subs = Number(requirements.subsGoal ?? requirements.requiredSubs ?? 0);
    if (!Number.isFinite(minutes) || !Number.isFinite(subs) || minutes < 0 || subs < 0 ||
        minutes > 100000 || subs > 100) continue;

    const categories = Array.isArray(group.categories) ? group.categories : [];
    const game = categories[0] || campaign.game || null;
    const groupRewards = Array.isArray(group.rewards) ? group.rewards : [];
    const benefits = [];
    for (const reward of groupRewards) {
      const rewardName = String(reward?.name || "").trim();
      if (!reward?.id || !rewardName) continue;
      if (/\bchest\b/i.test(rewardName)) continue;
      const rewardId = String(reward.id);
      if (seenRewardIds.has(rewardId)) continue;
      const sourceType = String(reward.distributionType || reward.distribution_type || reward.type || "").toUpperCase();
      const isGameItem = GAME_ITEM_TYPES.has(sourceType);
      const hasChannelScope = Boolean(reward.channel_id || reward.channelId || reward.channel);
      const type = !isGameItem && !hasChannelScope &&
        (/EMOTE/.test(sourceType) || /emote/i.test(rewardName))
        ? "EMOTE"
        : null;
      // RewardCampaigns also include game rewards. This source supplements
      // global badges with explicitly identified emotes; badges come from the
      // dedicated Twitch global-badge requirements feed below.
      if (!type) continue;
      seenRewardIds.add(rewardId);
      benefits.push({
        twitch_id: rewardId,
        name: rewardName,
        distribution_type: type,
        allowed_channels: collectCampaignChannels(reward, group, campaign),
        is_global_twitch_emote: type === "EMOTE" && subs === 0 &&
          !reward.channel_id && !reward.channelId && !reward.channel,
        image_url: imageUrlFromRewardImage(reward.thumbnailImage) ||
          imageUrlFromRewardImage(reward.bannerImage) || reward.image_url || null
      });
    }
    if (!benefits.length) continue;
    drops.push({
      twitch_id: String(group.id || `${campaign.id}:${groupIndex}`),
      name: campaign.name,
      required_minutes_watched: minutes,
      required_subs: subs,
      start_at: startsAt,
      end_at: endsAt,
      benefits,
      allowed_channels: collectCampaignChannels(group, campaign),
      categories,
      game: game ? {
        twitch_id: String(game.id || game.twitch_id || ""),
        display_name: game.displayName || game.display_name || game.name || "Twitch",
        name: game.displayName || game.display_name || game.name || "Twitch",
        slug: game.slug || game.category_slug || ""
      } : null
    });
  }
  if (!drops.length) return null;

  const fingerprint = crypto.createHash("sha256").update(JSON.stringify({
    id: campaign.id, startsAt, endsAt, status, game: campaignGame, drops
  })).digest("hex");
  const normalized = {
    twitch_id: String(campaign.id),
    name: campaign.name,
    description: campaign.summary || campaign.instructions || "",
    status,
    start_at: startsAt,
    end_at: endsAt,
    updated_at: fingerprint,
    is_fully_imported: true,
    source: "sunkwi-reward-campaigns",
    game: campaignGame ? {
      twitch_id: String(campaignGame.id || campaignGame.twitch_id || ""),
      display_name: campaignGame.displayName || campaignGame.display_name || campaignGame.name || "Twitch",
      name: campaignGame.displayName || campaignGame.display_name || campaignGame.name || "Twitch",
      slug: campaignGame.slug || campaignGame.category_slug || ""
    } : null,
    drops
  };
  return normalized;
}

function normalizeGlobalBadgeCampaigns(badges, now = Date.now()) {
  const groups = new Map();
  const badgeByTitle = new Map((badges || []).map(badge => [
    normalizePokemonBadgeTitle(badge?.title || badge?.name), badge
  ]).filter(([title]) => title));
  for (const badge of badges || []) {
    const requirement = badge?.requirement;
    const campaignId = String(requirement?.campaignId || requirement?.campaign_id || "");
    if (!campaignId || String(requirement?.source || "").toUpperCase() !== "DROPS") continue;
    const startAt = requirement.startAt || requirement.start_at;
    const endAt = requirement.endAt || requirement.end_at;
    const startMs = Date.parse(startAt || "");
    const endMs = Date.parse(endAt || "");
    if (![startMs, endMs].every(Number.isFinite) || endMs <= now || startMs >= endMs) continue;
    const minutes = Number(requirement.requiredMinutes ?? requirement.required_minutes ?? 0);
    let subs = Number(requirement.requiredSubs ?? requirement.required_subs ?? 0);
    const title = String(badge.title || badge.name || "").trim();
    const isCollectionCompletion = Boolean(requirement.collection?.completeAll) ||
      /golden iguana/i.test(title);
    const collectionInfo = isCollectionCompletion ? {
      requiresFree: true,
      requiresPaid: true,
      freeBadgeCount: 6,
      paidBadgeCount: 6,
      paidEmoteCount: 6,
      paidSubscriptionCount: 3,
      watchMinutes: 60,
      watchDays: Number(requirement.repeat?.times) || 6
    } : null;
    const requiredMinutes = isCollectionCompletion ? (minutes || 60) : minutes;
    if (isCollectionCompletion && subs <= 0) subs = 3;
    if (!Number.isFinite(requiredMinutes) || !Number.isFinite(subs) ||
        requiredMinutes < 0 || requiredMinutes > 100000 || subs < 0 || subs > 100 ||
        (requiredMinutes <= 0 && subs <= 0)) continue;

    const badgeDescription = String(badge.description || "");
    const setId = String(badge.setId || badge.set_id || "");
    const versionId = String(badge.versionId || badge.version_id || badge.twitch_id || "");
    if (!title || !setId || !versionId) continue;
    const campaignName = requirement.campaignName || requirement.campaign_name || "Twitch Drops";
    const pokemonTitle = normalizePokemonBadgeTitle(title);
    const knownPokemonEvolution = POKEMON_EVOLUTION_PARENTS.has(pokemonTitle);
    const isPokemonCampaign = /pok[eé]mon/i.test(campaignName) ||
      knownPokemonEvolution || POKEMON_WINTER_BADGE_TITLES.has(pokemonTitle) ||
      POKEMON_BASE_FALLBACKS.has(pokemonTitle);
    const sourceCategories = Array.isArray(requirement.categories) ? requirement.categories : [];
    const fallbackCategoryNames = [
      ...(KNOWN_CAMPAIGN_CATEGORIES.get(campaignId) || []),
      ...(isPokemonCampaign ? POKEMON_EVOLUTION_CATEGORIES : [])
    ];
    const categoryRows = [...sourceCategories];
    const seenCategoryNames = new Set(sourceCategories
      .map(category => String(category?.name || category?.displayName || category?.display_name || "").toLowerCase())
      .filter(Boolean));
    for (const name of fallbackCategoryNames) {
      if (seenCategoryNames.has(name.toLowerCase())) continue;
      categoryRows.push({ name });
      seenCategoryNames.add(name.toLowerCase());
    }
    const categories = categoryRows.map(category => {
      const name = category?.name || category?.displayName || category?.display_name || "";
      if (!name) return null;
      return {
        id: String(category.id || category.twitch_id || ""),
        name,
        slug: category.slug || category.category_slug || slugifyGameCategory(name)
      };
    }).filter(Boolean);
    const category = categories[0] || null;
    const gameName = category?.name || category?.displayName || requirement.gameName || "Twitch";
    const game = category || (gameName !== "Twitch" ? { name: gameName } : null);
    const dayMatch = badgeDescription.match(/watching\s+(\d+)\s+day\b/i);
    const dayByName = new Map([
      ["purple chain", 1], ["bronze chain", 2], ["silver chain", 3],
      ["gold chain", 4], ["diamond chain", 5], ["miami chain", 6]
    ]).get(title.toLowerCase());
    const dayNumber = dayMatch ? Number(dayMatch[1]) : dayByName || null;
    const linkedEvolution = badge.evolvesFrom || badge.evolves_from || requirement.evolvesFrom || requirement.evolves_from;
    const linkedParent = typeof linkedEvolution === "string"
      ? linkedEvolution
      : linkedEvolution?.setId
        ? badgeByTitle.get(normalizePokemonBadgeTitle(linkedEvolution.setId))?.title || linkedEvolution.setId
        : null;
    const extractedEvolutionParent =
      badge.evolutionFrom || badge.evolution_from || requirement.evolutionFrom || requirement.evolution_from || linkedParent ||
      extractEvolutionParent(badgeDescription);
    const isEvolution = knownPokemonEvolution || Boolean(extractedEvolutionParent);
    const evolutionFrom = isEvolution
      ? POKEMON_EVOLUTION_PARENTS.get(pokemonTitle) || extractedEvolutionParent || null
      : null;
    const evolutionRoot = isEvolution ? POKEMON_EVOLUTION_ROOTS.get(pokemonTitle) || null : null;
    const rootBadge = evolutionRoot ? badgeByTitle.get(normalizePokemonBadgeTitle(evolutionRoot)) : null;
    const rootRequirement = rootBadge?.requirement || {};
    const fallbackRoot = evolutionRoot ? POKEMON_BASE_FALLBACKS.get(evolutionRoot.toLowerCase()) : null;
    const rootEndAt = rootRequirement.endAt || rootRequirement.end_at || fallbackRoot?.endAt || null;
    const rootCollection = rootRequirement.collection || {};
    const rootEarnUntil = rootRequirement.earnableUntil || rootRequirement.earnable_until ||
      rootRequirement.purchaseUntil || rootRequirement.purchase_until || rootCollection.earnableUntil ||
      rootCollection.earnable_until || rootCollection.purchaseUntil || rootCollection.purchase_until || null;
    const winterRootName = normalizePokemonBadgeTitle(evolutionRoot || "");
    const hasWinterBaseWindow = POKEMON_WINTER_BADGE_TITLES.has(winterRootName) &&
      POKEMON_WINTER_PAID_BADGES.some(name => name.toLowerCase() === winterRootName) || winterRootName === "piplup";
    const rootSubs = Number(rootRequirement.requiredSubs ?? rootRequirement.required_subs ?? (fallbackRoot?.paid ? 1 : 0));
    const genericParentBadge = evolutionFrom
      ? badgeByTitle.get(normalizePokemonBadgeTitle(evolutionFrom))
      : null;
    const genericParentRequirement = genericParentBadge?.requirement || {};
    const genericParentEndAt = genericParentRequirement.endAt || genericParentRequirement.end_at || null;
    const genericParentSubs = Number(genericParentRequirement.requiredSubs ?? genericParentRequirement.required_subs ?? 0);
    const evolutionInfo = isEvolution ? {
      parent: evolutionFrom,
      rootBadge: evolutionRoot,
      basePaid: rootSubs > 0 || Boolean(fallbackRoot?.paid) || genericParentSubs > 0,
      basePool: evolutionRoot?.toLowerCase() === "gastly"
        ? ["Gastly"]
        : POKEMON_WINTER_PAID_BADGES.some(name => name.toLowerCase() === evolutionRoot?.toLowerCase())
          ? POKEMON_WINTER_PAID_BADGES
          : POKEMON_PAID_STARTER_BADGES,
      baseBall: evolutionRoot?.toLowerCase() === "gastly"
        ? "Pokémon Night Out Themed Poké Ball"
        : POKEMON_WINTER_PAID_BADGES.some(name => name.toLowerCase() === evolutionRoot?.toLowerCase()) ||
          evolutionRoot?.toLowerCase() === "piplup"
          ? "Poké Ball"
          : "Great Ball",
      baseEndAt: rootEarnUntil || (hasWinterBaseWindow ? POKEMON_WINTER_BALL_EARN_UNTIL : rootEndAt || genericParentEndAt),
      baseOpenUntil: rootRequirement.openUntil || rootRequirement.open_until || rootCollection.openUntil ||
        rootCollection.open_until || (hasWinterBaseWindow ? POKEMON_WINTER_BALL_OPEN_UNTIL : null),
      baseEnded: (rootEarnUntil || (hasWinterBaseWindow ? POKEMON_WINTER_BALL_EARN_UNTIL : rootEndAt || genericParentEndAt))
        ? Date.parse(rootEarnUntil || (hasWinterBaseWindow ? POKEMON_WINTER_BALL_EARN_UNTIL : rootEndAt || genericParentEndAt)) <= now : null,
      claimUntil: fallbackRoot?.claimUntil || null,
      progressRequired: Boolean(fallbackRoot?.progressRequired),
      categories: knownPokemonEvolution ? POKEMON_EVOLUTION_CATEGORIES : [],
      evolveUntil: endAt,
      generic: !knownPokemonEvolution
    } : null;
    // Twitch's campaign feed has occasionally exposed the paid Pokémon base
    // rewards with zero subscription requirements. The official campaign
    // mechanics are one free watch-earned base badge (Pichu), paid base
    // Poké Balls for the other starter lines and Gastly, then free evolutions.
    const pokemonBaseFallback = POKEMON_BASE_FALLBACKS.get(pokemonTitle);
    if (pokemonBaseFallback) subs = pokemonBaseFallback.paid ? Math.max(subs, 1) : 0;
    if (knownPokemonEvolution) subs = 0;
    const isWinterBaseBadge = POKEMON_WINTER_BADGE_TITLES.has(pokemonTitle) &&
      (POKEMON_WINTER_PAID_BADGES.some(name => name.toLowerCase() === pokemonTitle) || pokemonTitle === "piplup");
    const pokemonCollection = requirement.collection || {};
    const pokemonEarnUntil = requirement.earnableUntil || requirement.earnable_until ||
      requirement.purchaseUntil || requirement.purchase_until || pokemonCollection.earnableUntil ||
      pokemonCollection.earnable_until || pokemonCollection.purchaseUntil || pokemonCollection.purchase_until || null;
    const pokemonOpenUntil = requirement.openUntil || requirement.open_until ||
      pokemonCollection.openUntil || pokemonCollection.open_until || pokemonCollection.claimUntil ||
      pokemonCollection.claim_until || null;
    const pokemonInfo = pokemonBaseFallback?.paid || isWinterBaseBadge ? {
      paidBase: Boolean(pokemonBaseFallback?.paid),
      pool: pokemonTitle === "gastly" ? ["Gastly"] :
        POKEMON_WINTER_PAID_BADGES.some(name => name.toLowerCase() === pokemonTitle)
          ? POKEMON_WINTER_PAID_BADGES
          : pokemonTitle === "piplup" ? ["Piplup"] : POKEMON_PAID_STARTER_BADGES,
      ball: pokemonTitle === "gastly" ? "Pokémon Night Out Themed Poké Ball" :
        POKEMON_WINTER_PAID_BADGES.some(name => name.toLowerCase() === pokemonTitle) || pokemonTitle === "piplup"
          ? "Poké Ball"
          : "Great Ball",
      maxRewards: pokemonTitle === "gastly" || pokemonTitle === "piplup" ? 1 : 3,
      watchMinutes: requiredMinutes || 20,
      watchDays: Number(requirement.repeat?.times) || 3,
      earnUntil: pokemonEarnUntil || (isWinterBaseBadge ? POKEMON_WINTER_BALL_EARN_UNTIL : null),
      openUntil: pokemonOpenUntil || (isWinterBaseBadge ? POKEMON_WINTER_BALL_OPEN_UNTIL : null)
    } : null;
    const collectionSize = Number(requirement.collection?.chestSize || 0);
    const isGtaSixSubCollection = !isCollectionCompletion && gameName.toLowerCase() === "grand theft auto vi" && subs === 3;
    const isRandomSubCollection = (subs > 1 && collectionSize === subs && collectionSize > 1) ||
      isGtaSixSubCollection;
    const randomSubCount = isGtaSixSubCollection ? 3 : collectionSize;
    const collection = requirement.collection || {};
    const poolMembers = [collection.members, collection.rewards, collection.badges, collection.items]
      .find(Array.isArray) || [];
    const randomPoolNames = poolMembers
      .map(member => typeof member === "string" ? member : member?.name || member?.title)
      .filter(Boolean);
    const randomPoolInfo = isRandomSubCollection ? {
      size: randomSubCount,
      names: randomPoolNames,
      subscriptionCount: randomSubCount
    } : null;
    const key = campaignId;
    if (!groups.has(key)) {
      groups.set(key, {
        twitch_id: campaignId,
        name: campaignName,
        description: "",
        status: startMs > now ? "upcoming" : "active",
        start_at: startAt,
        end_at: endAt,
        is_fully_imported: true,
        source: "sunkwi-global-badges",
        game: game ? {
          twitch_id: String(game.id || game.twitch_id || ""),
          display_name: game.displayName || game.display_name || game.name || gameName,
          name: game.displayName || game.display_name || game.name || gameName,
          slug: game.slug || game.category_slug || slugifyGameCategory(gameName)
        } : null,
        drops: []
      });
    }

    const campaign = groups.get(key);
    campaign.start_at = new Date(Math.min(Date.parse(campaign.start_at), startMs)).toISOString();
    campaign.end_at = new Date(Math.max(Date.parse(campaign.end_at), endMs)).toISOString();
    // Keep partial participant lists rather than throwing them away when a
    // source's total count is larger than the names it returned.
    let channels = collectCampaignChannels(badge, requirement);
    const channelCountValue = requirement.channelCount ?? requirement.channel_count;
    const channelCount = channelCountValue == null
      ? channels.length
      : Math.max(0, Number(channelCountValue) || 0);
    // Twitch uses channelCount=0 for an open campaign: any channel in the
    // eligible category qualifies. Do not list current live streams as if
    // they were campaign-specific participants.
    if (channelCount === 0) channels = [];
    const rewardId = `global-${crypto.createHash("sha256").update(`${setId}:${versionId}`).digest("hex").slice(0, 20)}`;
    campaign.drops.push({
      twitch_id: `global-badge:${rewardId}`,
      name: campaignName,
      required_minutes_watched: requiredMinutes,
      required_subs: isRandomSubCollection ? 1 : subs,
      repeat: requirement.repeat || null,
      specificDay: dayNumber,
      randomSubCollectionSize: isRandomSubCollection ? randomSubCount : null,
      collectionInfo,
      start_at: startAt,
      end_at: endAt,
      benefits: [{
        twitch_id: rewardId,
        name: title,
        distribution_type: "BADGE",
        description: badgeDescription,
        specific_day: dayNumber,
        random_sub_collection_size: isRandomSubCollection ? randomSubCount : null,
        random_pool_info: randomPoolInfo,
        evolution_from: evolutionFrom,
        evolution_info: evolutionInfo,
        pokemon_info: pokemonInfo,
        no_role_ping: POKEMON_WINTER_BADGE_TITLES.has(pokemonTitle),
        collection_info: collectionInfo,
        image_url: badge.imageUrl4x || badge.imageUrl2x || badge.imageUrl1x || null
      }],
      allowed_channels: channels,
      channel_count: channelCount,
      eligible_categories: categories,
      game: game ? {
        twitch_id: String(game.id || game.twitch_id || ""),
        display_name: game.displayName || game.display_name || game.name || gameName,
        name: game.displayName || game.display_name || game.name || gameName,
        slug: game.slug || game.category_slug || slugifyGameCategory(gameName)
      } : null
    });
  }

  for (const campaign of groups.values()) {
    campaign.status = Date.parse(campaign.start_at) > now ? "upcoming" : "active";
    campaign.updated_at = crypto.createHash("sha256").update(JSON.stringify(campaign.drops)).digest("hex");
  }
  return [...groups.values()];
}

async function getRewardCampaignSnapshots(savedData, saveData) {
  const previous = savedData.twitchRewardCampaignCache;
  if (Date.parse(previous?.retryAt || "") > Date.now()) {
    return {
      campaigns: Array.isArray(previous?.campaigns) ? previous.campaigns : [],
      badgeCampaigns: Array.isArray(previous?.badgeCampaigns) ? previous.badgeCampaigns : []
    };
  }
  const cacheIsFresh = previous?.version === TWITCH_REWARD_SOURCE_CACHE_VERSION &&
    Date.now() - Date.parse(previous.fetchedAt || "") < REWARD_SOURCE_CACHE_MS;
  if (cacheIsFresh) {
    return { campaigns: previous.campaigns || [], badgeCampaigns: previous.badgeCampaigns || [] };
  }

  const headers = process.env.TWITCH_DROPS_API_KEY
    ? { "X-API-Key": process.env.TWITCH_DROPS_API_KEY.trim() }
    : undefined;
  try {
    const [campaignResponse, badgeResponse] = await Promise.all([
      axios.get(REWARD_CAMPAIGNS_URL, { timeout: 20000, headers }),
      axios.get(GLOBAL_BADGES_URL, { timeout: 20000, headers })
    ]);
    const badgeRows = Array.isArray(badgeResponse.data?.badges) ? badgeResponse.data.badges : [];
    const badgeCampaigns = normalizeGlobalBadgeCampaigns(badgeRows);
    const campaignRows = Array.isArray(campaignResponse.data?.campaigns)
      ? campaignResponse.data.campaigns
      : [];
    const campaigns = campaignRows
      .map(item => normalizeRewardCampaign(item))
      .filter(Boolean);
    savedData.twitchRewardCampaignCache = {
      version: TWITCH_REWARD_SOURCE_CACHE_VERSION,
      fetchedAt: new Date().toISOString(),
      refreshedAt: campaignResponse.data?.refreshedAt || null,
      campaigns,
      badgeCampaigns
    };
    saveData();
    return { campaigns, badgeCampaigns };
  } catch (err) {
    console.log(`Twitch reward campaigns: źródło nagród chwilowo niedostępne (${err.response?.status || err.code || err.message})`);
    savedData.twitchRewardCampaignCache = {
      ...(previous || {}),
      retryAt: new Date(Date.now() + REWARD_SOURCE_CACHE_MS).toISOString()
    };
    saveData();
    return {
      campaigns: Array.isArray(previous?.campaigns) ? previous.campaigns : [],
      badgeCampaigns: Array.isArray(previous?.badgeCampaigns) ? previous.badgeCampaigns : []
    };
  }
}

function flattenCampaignRewards(campaign) {
  return flattenCampaignBenefits(campaign).filter(reward =>
    (reward.type === "BADGE" && !/\bchest\b/i.test(reward.name)) ||
    (reward.type === "EMOTE" && reward.subs === 0 && reward.isGlobalTwitchEmote)
  );
}

function getRewardTypeLabel(type) {
  const value = String(type || "OTHER").toUpperCase();
  const labels = {
    BADGE: "badge",
    EMOTE: "emotka",
    SKIN: "skin",
    IN_GAME_ITEM: "przedmiot do gry",
    GAME: "gra",
    GAME_ITEM: "przedmiot do gry",
    LOOT: "loot"
  };
  return labels[value] || value.toLowerCase().replace(/[_-]+/g, " ");
}

function getAccessDescription(reward) {
  const location = getWhereToWatch(reward);
  if (reward.pokemonInfo) {
    const info = reward.pokemonInfo;
    const dates = info.earnUntil && info.openUntil
      ? ` Poké Balle można zdobywać do ${formatDate(info.earnUntil)}; zdobyte kule otworzyć do ${formatDate(info.openUntil)}.`
      : "";
    if (info.paidBase) {
      const pool = info.pool.join(", ");
      const maximum = info.maxRewards > 1
        ? `Do ${info.maxRewards} giftów/subskrypcji pozwala zdobyć cały zestaw bez duplikatów.`
        : "To jedyny badge z tej kuli.";
      return `**Dostęp:** Płatny: nowa subskrypcja lub gift daje ${info.ball} z losowym badge’em: ${pool}. Oglądaj ${info.watchMinutes} min dziennie przez ${info.watchDays} dni, aby go odblokować. ${maximum}${dates} Suby Prime i odnowienia się nie liczą. ${location}`;
    }
    return `**Dostęp:** Darmowy: oglądaj ${info.watchMinutes} min dziennie przez ${info.watchDays} dni, aby zdobyć Poké Ball z badge’em ${reward.name}.${dates} ${location}`;
  }
  if (reward.evolutionFrom && reward.subs === 0) {
    return getPokemonEvolutionAccess(reward);
  }
  if (reward.subs > 0) {
    const subs = reward.subs === 1
      ? "zakup subskrypcji"
      : `zakup ${reward.subs} subskrypcji`;
    const extraWatch = reward.minutes > 0
      ? ` oraz oglądanie przez ${reward.minutes} min`
      : "";
    return `**Dostęp:** Płatny: za ${subs}${extraWatch} ${location}`;
  }

  return `**Dostęp:** Darmowy: za oglądanie przez ${reward.minutes} min ${location}`;
}

function getWhereToWatch(reward) {
  const categoryLinks = getEligibleCategoryLinks(reward);
  const channels = (Array.isArray(reward.channels) ? reward.channels : [])
    .filter(channel => channel?.name);
  if (channels.length) {
    return channels.length === 1 ? "na kanale wskazanym poniżej" : "na kanałach wskazanych poniżej";
  }

  if (categoryLinks.length > 1) {
    return "w jednej z kategorii podanych wyżej";
  }
  if (categoryLinks.length === 1) {
    return "w kategorii podanej wyżej";
  }

  return `w kategorii: ${reward.gameName}`;
}

function getTwitchCategoryDropsUrl(reward) {
  const slug = reward.gameSlug || slugifyGameCategory(reward.gameName);
  return slug
    ? `https://www.twitch.tv/directory/category/${encodeURIComponent(slug)}?filter=drops`
    : null;
}

function getEligibleCategoryLinks(reward) {
  const categories = Array.isArray(reward.eligibleCategories) ? reward.eligibleCategories : [];
  const rows = categories.length
    ? categories
    : reward.gameName && reward.gameName !== "Twitch"
      ? [{ name: reward.gameName, slug: reward.gameSlug }]
      : [];
  const seen = new Set();
  return rows.filter(category => category?.name).filter(category => {
    const key = String(category.slug || slugifyGameCategory(category.name)).toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).map(category => {
    const label = String(category.name).replace(/[\[\]]/g, "");
    const slug = category.slug || slugifyGameCategory(category.name);
    return `[${label}](https://www.twitch.tv/directory/category/${encodeURIComponent(slug)}?filter=drops)`;
  });
}

function getAllowedChannelNames(reward) {
  const seen = new Set();
  return (Array.isArray(reward.channels) ? reward.channels : [])
    .filter(channel => channel?.name)
    .filter(channel => {
      const key = String(channel.name).toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map(channel => String(channel.display_name || channel.name).replace(/[\r\n,]/g, " "));
}

function getPokemonEvolutionAccess(reward) {
  const info = reward.evolutionInfo || {};
  const rootName = info.rootBadge || reward.evolutionFrom;
  let baseStatus = "";
  if (info.baseEndAt && info.baseOpenUntil) {
    baseStatus = ` Poké Ball można zdobyć do ${formatDate(info.baseEndAt)}; zdobyty Poké Ball otworzyć do ${formatDate(info.baseOpenUntil)}.`;
  } else if (info.baseEnded && info.progressRequired && info.claimUntil) {
    baseStatus = ` Kampania subskrypcyjna zakończona; nagrodę można jeszcze odblokować do ${info.claimUntil}, jeśli rozpoczęto wymagany postęp w czasie kampanii.`;
  } else if (info.baseEnded && info.baseEndAt) {
    baseStatus = ` Kampania bazowego badge’a zakończona ${formatDate(info.baseEndAt)}; nowi odbiorcy nie mogą już rozpocząć zdobywania.`;
  } else if (info.baseEndAt) {
    baseStatus = ` Dostępny do ${formatDate(info.baseEndAt)}.`;
  }
  const base = info.basePaid
    ? `**Badge bazowy:** Płatny: nowa subskrypcja lub gift dawały ${info.baseBall || "specjalną Poké Ball"} z losowym badge’em: ${(info.basePool || [rootName]).join(", ")}. Prime i odnowienia się nie liczą.${baseStatus}`
    : `**Badge bazowy:** Darmowy: ${rootName} można było zdobyć za oglądanie.${baseStatus}`;
  const repeat = reward.repeat;
  const days = Number(repeat?.times) > 1 ? ` dziennie przez ${repeat.times} dni` : "";
  const evolution = `**Ewolucja:** Darmowa: załóż badge ${reward.evolutionFrom} i oglądaj przez ${reward.minutes} min${days}${info.categories?.length ? " w kwalifikującej się kategorii poniżej." : ` w kategorii ${reward.gameName}.`}`;
  const evolveUntil = info.evolveUntil ? `**Ewolucję ukończ do:** ${formatDate(info.evolveUntil)}` : null;
  return [base, evolution, evolveUntil].filter(Boolean).join("\n");
}

function getAccessLine(reward) {
  const categoryLinks = getEligibleCategoryLinks(reward);
  const channelCount = Math.max(getAllowedChannelNames(reward).length, Number(reward.channelCount) || 0);
  const location = channelCount
    ? `${channelCount === 1 ? "na kanale biorącym udział" : "na kanałach biorących udział"} (lista poniżej)`
    : categoryLinks.length > 1
      ? "w jednej z kategorii podanych wyżej"
    : categoryLinks.length === 1
      ? "w kategorii podanej wyżej"
      : `w kategorii: ${reward.gameName}`;
  if (reward.collectionInfo) {
    const info = reward.collectionInfo;
    const category = categoryUrl ? `[${reward.gameName}](${categoryUrl})` : reward.gameName;
    return [
      `**Część darmowa:** oglądaj ${info.watchMinutes} min dziennie przez ${info.watchDays} różnych dni, aby zdobyć ${info.freeBadgeCount} badge’y Bling.`,
      `**Część płatna:** ${info.paidSubscriptionCount} nowe subskrypcje w kategorii ${category} odblokowują ${info.paidBadgeCount} badge’y i ${info.paidEmoteCount} emotek Heist. Suby Prime się nie liczą.`,
      "**Golden Iguana:** odblokuje się po zdobyciu wszystkich badge’y i emotek z kolekcji GTAVI Launch Celebration."
    ].join("\n");
  }
  if (reward.pokemonInfo) {
    const info = reward.pokemonInfo;
    const dates = info.earnUntil && info.openUntil
      ? ` Poké Balle można zdobywać do ${formatDate(info.earnUntil)}; zdobyte kule otworzyć do ${formatDate(info.openUntil)}.`
      : "";
    if (info.paidBase) {
      const pool = info.pool.join(", ");
      const maximum = info.maxRewards > 1
        ? `Do ${info.maxRewards} giftów/subskrypcji pozwala zdobyć cały zestaw bez duplikatów.`
        : "To jedyny badge z tej kuli.";
      return `**Dostęp:** Płatny: nowa subskrypcja lub gift daje ${info.ball} z losowym badge’em: ${pool}. Oglądaj ${info.watchMinutes} min dziennie przez ${info.watchDays} dni, aby go odblokować. ${maximum}${dates} Suby Prime i odnowienia się nie liczą.`;
    }
    return `**Dostęp:** Darmowy: oglądaj ${info.watchMinutes} min dziennie przez ${info.watchDays} dni, aby zdobyć Poké Ball z badge’em ${reward.name}.${dates}`;
  }
  if (reward.subs > 0) {
    if (reward.randomSubCollectionSize > 1) {
      const count = reward.randomSubCollectionSize;
      const wholeCollection = count === 3
        ? "3 nowe subskrypcje odblokowują cały komplet"
        : `${count} nowych subskrypcji odblokowuje cały komplet`;
      const rewardDescription = reward.randomSubCollectionSize === 3 && reward.gameName.toLowerCase() === "grand theft auto vi"
        ? "losową parę badge + emotka"
        : "losową nagrodę z puli";
      const poolNames = reward.randomPoolInfo?.names || [];
      const poolDescription = poolNames.length
        ? ` Pula obejmuje: ${poolNames.join(", ")}.`
        : "";
      return `**Dostęp:** Płatny: 1 nowa subskrypcja ${location} daje ${rewardDescription}; ${wholeCollection}.${poolDescription} Suby Prime i odnowienia się nie liczą.`;
    }
    const subs = reward.subs === 1 ? "zakup subskrypcji" : `zakup ${reward.subs} subskrypcji`;
    const extraWatch = reward.minutes > 0 ? ` oraz oglądanie przez ${reward.minutes} min` : "";
    return `**Dostęp:** Płatny: za ${subs}${extraWatch} ${location}`;
  }
  const repeat = reward.repeat;
  if (reward.evolutionFrom) {
    return getPokemonEvolutionAccess(reward);
  }
  if (reward.specificDay > 0) {
    return `**Dostęp:** Darmowy: za oglądanie przez ${reward.minutes} min w ${reward.specificDay}. dniu kampanii ${location}`;
  }
  const viewing = repeat && Number(repeat.times) > 1
    ? Number(repeat.everyHours) === 24
      ? `oglądanie przez ${reward.minutes} min dziennie przez ${repeat.times} dni`
      : `oglądanie przez ${reward.minutes} min (${repeat.times} razy${repeat.everyHours ? ` co ${repeat.everyHours} godz.` : ""})`
    : `oglądanie przez ${reward.minutes} min`;
  return `**Dostęp:** Darmowy: za ${viewing} ${location}`;
}

function getAllowedChannelLinks(reward) {
  const seen = new Set();
  return (Array.isArray(reward.channels) ? reward.channels : [])
    .filter(channel => channel?.name)
    .filter(channel => {
      const key = String(channel.name).toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map(channel => {
      const label = String(channel.display_name || channel.name).replace(/[\[\]]/g, "");
      return `[${label}](https://twitch.tv/${encodeURIComponent(channel.name)})`;
    });
}

function getEmbedTextLength(embed) {
  const data = embed.toJSON();
  return (data.title || "").length + (data.description || "").length +
    (data.footer?.text || "").length + (data.author?.name || "").length +
    (data.fields || []).reduce((total, field) => total + field.name.length + field.value.length, 0);
}

function makeRewardEmbed(reward) {
  const embed = new EmbedBuilder()
    .setColor(0x9146ff)
    .setTitle(`${reward.type === "EMOTE" ? "😀" : "🎖️"} ${reward.name}`)
    .setURL(reward.campaignUrl)
    .setFooter({ text: "Twitch Badge" })
    .setTimestamp();

  if (reward.imageUrl) embed.setThumbnail(reward.imageUrl);
  const channelLinks = getAllowedChannelLinks(reward);
  const categoryLinks = getEligibleCategoryLinks(reward);
  const specificChannelCampaign = channelLinks.length > 0 || Number(reward.channelCount) > 0;
  const categoryLabel = categoryLinks.length > 1
    ? categoryLinks.join(", ")
    : categoryLinks[0] || reward.gameName;
  const details = [
    specificChannelCampaign ? null : `${categoryLinks.length > 1 ? "**Kategorie:**" : "**Kategoria:**"} ${categoryLabel}`,
    getAccessLine(reward),
    `**Start:** ${formatDate(reward.campaignStart)}`,
    `**Koniec:** ${formatDate(reward.campaignEnd)}`,
    (reward.subs > 0 || reward.evolutionInfo?.basePaid) && !reward.collectionInfo
      ? "**Sub z Prime się nie liczy.**"
      : null
  ].filter(Boolean);

  const extraDrops = (reward.relatedDrops || [])
    .filter(item => item.key !== reward.key && EXTRA_GAME_REWARD_TYPES.has(item.type));
  const related = extraDrops.slice(0, 5).map(item => {
    const timing = Date.parse(item.campaignStart) > Date.now()
      ? `zaplanowane od ${formatDate(item.campaignStart)}, `
      : "";
    const requirement = item.subs > 0
      ? `sub${item.subs > 1 ? ` x${item.subs}` : ""}${item.minutes > 0 ? ` + ${item.minutes} min oglądania` : ""}`
      : `${item.minutes} min oglądania`;
    return `• **${item.name}** (${getRewardTypeLabel(item.type)}): ${timing}${requirement}`;
  });
  if (related.length) {
    details.push(`**Dodatkowo dla tej kategorii:**\n${related.join("\n")}${extraDrops.length > 5 ? `\n…i jeszcze ${extraDrops.length - 5}` : ""}`);
  }

  if (channelLinks.length > 0 && channelLinks.length <= 9) {
    details.push(`**Kanały biorące udział:** ${channelLinks.join(", ")}`);
    if (Number(reward.channelCount) > channelLinks.length) {
      details.push(`Lista z API obejmuje ${channelLinks.length} z ${reward.channelCount} kanałów.`);
    }
  } else if (channelLinks.length > 9) {
    const header = "**Kanały biorące udział:** ";
    const baseDescription = details.join("\n");
    const visibleLinks = [];

    for (const link of channelLinks) {
      const candidateLinks = [...visibleLinks, link];
      const totalKnown = Math.max(channelLinks.length, Number(reward.channelCount) || 0);
      const remaining = Math.max(0, totalKnown - candidateLinks.length);
      const suffix = [
        remaining > 0 ? `… i jeszcze ${remaining} kanałów.` : null
      ].filter(Boolean).join("\n");
      const candidateDescription = [
        baseDescription,
        `${header}${candidateLinks.join(", ")}`,
        suffix
      ].filter(Boolean).join("\n");

      if (candidateDescription.length > 4096) break;
      visibleLinks.push(link);
    }

    const totalKnown = Math.max(channelLinks.length, Number(reward.channelCount) || 0);
    const remaining = Math.max(0, totalKnown - visibleLinks.length);
    details.push(`${header}${visibleLinks.join(", ")}`);
    if (remaining > 0) details.push(`… i jeszcze ${remaining} kanałów.`);
  } else if (specificChannelCampaign) {
    details.push("**Kanały biorące udział:** Twitch nie udostępnił ich nazw.");
  }
  embed.setDescription(details.join("\n"));
  const evolutionCategories = reward.evolutionInfo?.categories || [];
  if (evolutionCategories.length) {
    const links = evolutionCategories.map(name =>
      `[${name}](https://www.twitch.tv/directory/category/${encodeURIComponent(slugifyGameCategory(name))}?filter=drops)`
    );
    const fields = [];
    let value = "";
    for (const link of links) {
      const next = value ? `${value}, ${link}` : link;
      if (next.length > 1024 && value) {
        fields.push(value);
        value = link;
      } else {
        value = next;
      }
    }
    if (value) fields.push(value);
    embed.addFields(fields.map((fieldValue, index) => ({
      name: index === 0 ? "Kategorie do ewolucji" : `Kategorie do ewolucji (${index + 1})`,
      value: fieldValue
    })));
  }
  return embed;
}

function makeRewardContent(reward, phase) {
  const isScheduled = phase === "scheduled";
  const roleIds = getRewardRoleIds(reward);
  const scheduledHeadline = reward.type === "EMOTE"
    ? "NADCHODZĄCA EMOTKA TWITCH"
    : "NADCHODZĄCY BADGE TWITCH";
  const liveHeadline = reward.type === "EMOTE"
    ? "EMOTKA TWITCH DOSTĘPNA DO ZDOBYCIA!"
    : "BADGE TWITCH DOSTĘPNY DO ZDOBYCIA!";
  const mentions = reward.noRolePing ? "" : ` ${roleIds.map(id => `<@&${id}>`).join(" ")}`;
  const headline = isScheduled
    ? `🕒 **${scheduledHeadline}**`
    : `${reward.type === "EMOTE" ? "😀" : "🎖️"} **${liveHeadline}**${mentions}`;
  const content = headline;

  const embed = makeRewardEmbed(reward);
  if (content.length > 2000 || getEmbedTextLength(embed) > 6000) {
    throw new Error(`wiadomość kampanii ${reward.name} przekracza limity pojedynczej wiadomości Discorda`);
  }
  return { content, embed };
}

function getRewardRoleIds(reward) {
  const roleIds = [];
  if (reward.collectionInfo?.requiresPaid) roleIds.push(PAID_ROLE_ID);
  if (reward.subs > 0 || reward.evolutionInfo?.basePaid) roleIds.push(PAID_ROLE_ID);
  if (reward.collectionInfo?.requiresFree) roleIds.push(FREE_ROLE_ID);
  if (reward.subs === 0 || reward.evolutionInfo) roleIds.push(FREE_ROLE_ID);
  return [...new Set(roleIds)];
}

async function sendReward(channel, reward, phase) {
  const isScheduled = phase === "scheduled";
  const roleIds = getRewardRoleIds(reward);
  const nonce = crypto
    .createHash("sha256")
    .update(`${reward.key}:${phase}`)
    .digest("hex")
    .slice(0, 25);
  const { content, embed } = makeRewardContent(reward, phase);
  if (getEmbedTextLength(embed) > 6000) {
    throw new Error(`lista kanałów kampanii ${reward.name} przekracza limit pojedynczej wiadomości Discorda`);
  }
  return channel.send({
    content,
    embeds: [embed],
    nonce,
    enforceNonce: true,
    allowedMentions: {
      parse: [],
      roles: !isScheduled && !reward.noRolePing ? roleIds : []
    }
  });
}

async function sendTwitchRenewalNotice(channel, reward) {
  const isEmote = reward.type === "EMOTE";
  const kind = isEmote ? "EMOTKA" : "BADGE";
  const nonce = crypto.createHash("sha256")
    .update(`twitch-renewal:${reward.key}:${reward.campaignEnd}`)
    .digest("hex")
    .slice(0, 25);
  return channel.send({
    content: `🔁 **${kind} TWITCH PRZEDŁUŻON${isEmote ? "A" : "Y"}**\n[${isEmote ? "😀" : "🎖️"} ${reward.name}](${reward.campaignUrl})`,
    nonce,
    enforceNonce: true,
    allowedMentions: { parse: [] }
  });
}

async function refreshRewardMessage(channel, state, reward) {
  if (!state?.messageId || !channel?.messages?.fetch) return false;
  try {
    const message = await channel.messages.fetch(state.messageId);
    const { content, embed } = makeRewardContent(reward, state.status);
    await message.edit({ content, embeds: [embed], allowedMentions: { parse: [] } });
    for (const id of new Set(state.previewMessageIds || [])) {
      try {
        const preview = await channel.messages.fetch(id);
        await preview.edit({ content, embeds: [embed], allowedMentions: { parse: [] } });
      } catch (err) {
        if (Number(err.code) !== 10008 && !/unknown message/i.test(err.message || "")) {
          console.log(`Twitch Drops: nie udało się odświeżyć podglądu ${id}: ${err.message}`);
        }
      }
    }
    for (const id of new Set(state.messageIds || [])) {
      if (!id || id === state.messageId) continue;
      try {
        const continuation = await channel.messages.fetch(id);
        await continuation.delete();
      } catch (err) {
        if (err.code !== 10008) console.log(`Twitch Drops: nie udało się usunąć starej kontynuacji ${id}: ${err.message}`);
      }
    }
    state.reward = reward;
    state.messageIds = [state.messageId];
    state.messageFormatVersion = REWARD_MESSAGE_FORMAT_VERSION;
    return true;
  } catch (err) {
    if (Number(err.code) === 10008 || /unknown message/i.test(err.message || "")) {
      state.messageId = null;
      state.messageIds = [];
      state.messageMissing = true;
      state.messageFormatVersion = REWARD_MESSAGE_FORMAT_VERSION;
      return true;
    }
    console.log(`Twitch Drops: nie udało się skrócić wiadomości ${reward.name}: ${err.message}`);
    return false;
  }
}

async function editExpiredReward(channel, state, platform = "TWITCH") {
  const messageIds = [...new Set([...(state?.messageIds || []), ...(state?.previewMessageIds || []), state?.messageId].filter(Boolean))];
  if (!messageIds.length || !channel?.messages?.fetch) return false;
  try {
    const messages = await Promise.all(messageIds.map(id => channel.messages.fetch(id)));
    const label = state.reward?.type === "EMOTE" ? "EMOTKA" : "BADGE";
    await Promise.all(messages.map((message, index) => message.edit({
      content: index === 0 ? `🏁 **${label} ${platform} - ZAKOŃCZONE**` : "🏁 **Kampania zakończona**",
      allowedMentions: { parse: [] }
    })));
    return true;
  } catch (err) {
    if (Number(err.code) === 10008 || /unknown message/i.test(err.message || "")) {
      state.messageId = null;
      state.messageIds = [];
      state.messageMissing = true;
      return true;
    }
    console.log(`${platform} Drops: nie udało się oznaczyć zakończonej wiadomości: ${err.message}`);
    return false;
  }
}

function parsePolishDateTime(value) {
  const match = String(value || "").match(/^(\d{1,2})\s+([a-ząćęłńóśźż]+)\s+(\d{4}),\s*(\d{1,2}):(\d{2})$/i);
  if (!match) return NaN;
  const months = { sty: 0, lut: 1, mar: 2, kwi: 3, maj: 4, cze: 5, lip: 6, sie: 7, wrz: 8, paź: 9, paz: 9, lis: 10, gru: 11 };
  const [, dayText, monthText, yearText, hourText, minuteText] = match;
  const month = months[monthText.toLowerCase()];
  if (month === undefined) return NaN;
  const day = Number(dayText), year = Number(yearText), hour = Number(hourText), minute = Number(minuteText);
  const lastSunday = monthIndex => {
    const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
    return lastDay - new Date(Date.UTC(year, monthIndex, lastDay)).getUTCDay();
  };
  const localDay = Date.UTC(year, month, day);
  const offsetHours = localDay >= Date.UTC(year, 2, lastSunday(2)) && localDay < Date.UTC(year, 9, lastSunday(9)) ? 2 : 1;
  return Date.UTC(year, month, day, hour, minute) - offsetHours * 60 * 60 * 1000;
}

async function sweepExpiredRewardMessages(channel, platform = "TWITCH", botUserId = null, options = {}) {
  const cutoff = Date.now() - (options.lookbackMs || 45 * 24 * 60 * 60 * 1000);
  const maxPages = options.maxPages || 25;
  let before;
  let scanned = 0;
  let edited = 0;
  if (!channel?.messages?.fetch || !botUserId) return { scanned, edited };
  for (let page = 0; page < maxPages; page++) {
    let batch;
    try {
      batch = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
    } catch (err) {
      console.log(`${platform} Drops: nie udało się przejrzeć historii wiadomości: ${err.message}`);
      break;
    }
    const messages = [...batch.values()];
    if (!messages.length) break;
    for (const message of messages) {
      if (message.author?.id !== botUserId || message.createdTimestamp < cutoff) continue;
      const embed = message.embeds?.[0];
      const footer = embed?.footer?.text || "";
      const isTarget = platform === "TWITCH"
        ? /Twitch Badge/i.test(footer)
        : /Kick (?:Badge|Emotka)/i.test(footer);
      if (!isTarget) continue;
      scanned++;
      if (/ZAKOŃCZONE/i.test(message.content || "")) continue;
      const endText = embed?.description?.match(/^\*\*Koniec:\*\*\s*(.+)$/mi)?.[1]?.trim();
      const endAt = parsePolishDateTime(endText);
      if (!Number.isFinite(endAt) || endAt > Date.now()) continue;
      const type = /Emotka/i.test(footer) || /^😀|^🎭/u.test(embed?.title || "") ? "EMOTE" : "BADGE";
      try {
        await message.edit({
          content: `🏁 **${type === "EMOTE" ? "EMOTKA" : "BADGE"} ${platform} - ZAKOŃCZONE**`,
          allowedMentions: { parse: [] }
        });
        edited++;
      } catch (err) {
        console.log(`${platform} Drops: nie udało się oznaczyć ${embed?.title || message.id} jako zakończone: ${err.message}`);
      }
    }
    const oldest = messages[messages.length - 1];
    if (!oldest?.id || oldest.createdTimestamp < cutoff || messages.length < 100) break;
    before = oldest.id;
  }
  return { scanned, edited };
}

async function mapWithConcurrency(items, concurrency, mapper) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      results[index] = await mapper(items[index]);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, () => worker())
  );
  return results;
}

async function getCampaignSummaries() {
  const statuses = ["active", "upcoming"];
  const pages = await Promise.all(statuses.map(async status => {
    const response = await axios.get(API_URL, {
      params: { status, page: 1, page_size: PAGE_SIZE },
      timeout: 20000
    });
    return Array.isArray(response.data?.items) ? response.data.items : [];
  }));

  return [...new Map(pages.flat().map(campaign => [campaign.twitch_id, campaign])).values()];
}

function mergeTwitchCampaignSources(primary, rewardCampaign, badgeCampaign) {
  const canonicalBadges = badgeCampaign?.drops || [];
  const emoteSources = [primary, rewardCampaign].filter(Boolean);
  const emoteDrops = [];
  const seenEmotes = new Set();
  for (const source of emoteSources) {
    for (const drop of source.drops || []) {
      if (Number(drop.required_subs || 0) > 0) continue;
      const emoteBenefits = (drop.benefits || []).filter(benefit => {
        const type = String(benefit?.distribution_type || "").toUpperCase();
        const channelScope = benefit?.channel_id || benefit?.channelId || benefit?.channel;
        return type === "EMOTE" && !GAME_ITEM_TYPES.has(type) && !channelScope;
      });
      if (!emoteBenefits.length) continue;
      const uniqueBenefits = emoteBenefits.filter(benefit => {
        const id = String(benefit.twitch_id || benefit.name || "").toLowerCase();
        if (seenEmotes.has(id)) return false;
        seenEmotes.add(id);
        return true;
      });
      if (uniqueBenefits.length) emoteDrops.push({ ...drop, benefits: uniqueBenefits });
    }
  }

  const sources = [primary, rewardCampaign, badgeCampaign].filter(Boolean);
  if (!sources.length) return null;
  const drops = [...canonicalBadges, ...emoteDrops];
  const allStarts = drops.map(drop => Date.parse(drop.start_at || "")).filter(Number.isFinite);
  const allEnds = drops.map(drop => Date.parse(drop.end_at || "")).filter(Number.isFinite);
  const startAt = allStarts.length ? new Date(Math.min(...allStarts)).toISOString() : sources[0].start_at;
  const endAt = allEnds.length ? new Date(Math.max(...allEnds)).toISOString() : sources[0].end_at;
  const preferred = primary || badgeCampaign || rewardCampaign;
  const merged = {
    ...preferred,
    twitch_id: preferred.twitch_id,
    name: preferred.name || sources.find(item => item.name)?.name || "Twitch Drops",
    description: primary?.description || rewardCampaign?.description || "",
    start_at: startAt,
    end_at: endAt,
    game: primary?.game || rewardCampaign?.game || badgeCampaign?.game || null,
    drops
  };
  if (!primary) merged.source = badgeCampaign ? "sunkwi-global-badges" : "sunkwi-reward-campaigns";
  merged.updated_at = crypto.createHash("sha256").update(JSON.stringify({
    primary: primary?.updated_at,
    rewards: rewardCampaign?.updated_at,
    badges: badgeCampaign?.updated_at,
    drops
  })).digest("hex");
  return merged;
}

module.exports.check = async (client, savedData, saveData) => {
  try {
    let primarySourceSummaries = [];
    try {
      primarySourceSummaries = await getCampaignSummaries();
    } catch (err) {
      console.log(`Twitch Drops: główne źródło kampanii niedostępne (${err.response?.status || err.code || err.message}); sprawdzam źródło kampanii nagród`);
    }
    const { campaigns: rewardCampaigns, badgeCampaigns } = await getRewardCampaignSnapshots(savedData, saveData);
    const rewardById = new Map(rewardCampaigns.map(item => [item.twitch_id, item]));
    const badgesById = new Map(badgeCampaigns.map(item => [item.twitch_id, item]));
    const primaryIds = new Set(primarySourceSummaries.map(campaign => campaign.twitch_id));
    const primarySummaries = primarySourceSummaries.map(summary => {
      const rewardDetails = rewardById.get(summary.twitch_id);
      const badgeDetails = badgesById.get(summary.twitch_id);
      if (!rewardDetails && !badgeDetails) return summary;
      const combinedVersion = crypto.createHash("sha256").update(JSON.stringify({
        primary: summary.updated_at,
        reward: rewardDetails?.updated_at,
        badge: badgeDetails?.updated_at
      })).digest("hex");
      return {
        ...summary,
        updated_at: combinedVersion,
        _rewardCampaignDetails: rewardDetails || null,
        _badgeCampaignDetails: badgeDetails || null
      };
    });
    const fallbackIds = new Set([...rewardById.keys(), ...badgesById.keys()]);
    const fallbackSummaries = [...fallbackIds]
      .filter(id => !primaryIds.has(id))
      .map(id => {
        const campaign = mergeTwitchCampaignSources(null, rewardById.get(id), badgesById.get(id));
        return {
          twitch_id: campaign.twitch_id,
          name: campaign.name,
          status: campaign.status,
          start_at: campaign.start_at,
          end_at: campaign.end_at,
          updated_at: campaign.updated_at,
          is_fully_imported: true,
          source: campaign.source,
          _campaignDetails: campaign,
          game: campaign.game
        };
      });
    const summaries = [...primarySummaries, ...fallbackSummaries];
    if (!summaries.length) {
      console.log("Twitch Drops: brak aktywnych/nadchodzących kampanii — sprawdzam zapisane kampanie");
    }

    if (!Array.isArray(savedData.twitchDropRewardIds)) savedData.twitchDropRewardIds = [];
    if (!savedData.twitchDropRewardStates || typeof savedData.twitchDropRewardStates !== "object") {
      savedData.twitchDropRewardStates = {};
    }
    if (!savedData.twitchDropCampaignVersions || typeof savedData.twitchDropCampaignVersions !== "object") {
      savedData.twitchDropCampaignVersions = {};
    }

    const rewardStates = savedData.twitchDropRewardStates;
    for (const key of savedData.twitchDropRewardIds) {
      if (!rewardStates[key]) rewardStates[key] = { status: "started" };
    }
    const oldVersions = savedData.twitchDropCampaignVersions;
    const changed = summaries.filter(campaign =>
      !campaign.is_fully_imported || oldVersions[campaign.twitch_id] !== campaign.updated_at
    );

    const details = await mapWithConcurrency(changed, DETAIL_CONCURRENCY, async summary => {
      if (summary._campaignDetails) return summary._campaignDetails;
      try {
        const response = await axios.get(
          `${API_URL}${encodeURIComponent(summary.twitch_id)}/`,
          { timeout: 20000 }
        );
        return response.data;
      } catch (err) {
        console.log(`Twitch Drops: błąd kampanii ${summary.name}: ${err.response?.status || err.message}`);
        return null;
      }
    });

    const detailsById = new Map(changed.map((summary, index) => [summary.twitch_id, details[index]]));
    const getDetails = async summary => {
      if (summary._campaignDetails) return summary._campaignDetails;
      if (detailsById.has(summary.twitch_id)) return detailsById.get(summary.twitch_id);
      try {
        const response = await axios.get(
          `${API_URL}${encodeURIComponent(summary.twitch_id)}/`,
          { timeout: 20000 }
        );
        detailsById.set(summary.twitch_id, response.data);
        return response.data;
      } catch (err) {
        console.log(`Twitch Drops: nie udało się pobrać ciekawostki ${summary.name}: ${err.response?.status || err.message}`);
        detailsById.set(summary.twitch_id, null);
        return null;
      }
    };

    // Load peer campaigns needed for the optional "other rewards" section in
    // one concurrent pass. Fetching them while processing each campaign made
    // the scan pause unevenly between announcements.
    const changedGameIds = new Set(changed.map(item => item.game?.twitch_id).filter(Boolean));
    const peerPrefetch = summaries.filter(item =>
      !detailsById.has(item.twitch_id) && changedGameIds.has(item.game?.twitch_id)
    );
    await mapWithConcurrency(peerPrefetch, DETAIL_CONCURRENCY, getDetails);

    const channel = await client.channels.fetch(CHANNEL_ID);
    let sentCount = 0;
    let rewardCount = 0;
    let alreadyAnnouncedCount = 0;
    let recentMessages = null;

    for (let index = 0; index < changed.length; index++) {
      let campaign = details[index] || changed[index]._campaignDetails;
      if (!campaign) continue;
      if (changed[index]._rewardCampaignDetails || changed[index]._badgeCampaignDetails) {
        campaign = mergeTwitchCampaignSources(
          campaign,
          changed[index]._rewardCampaignDetails,
          changed[index]._badgeCampaignDetails
        );
      }
      const validationError = validateCampaignSnapshot(changed[index], campaign);
      if (validationError) {
        console.log(`Twitch Drops: pomijam ${campaign.name || changed[index].name}: ${validationError}`);
        continue;
      }

      const rewards = flattenCampaignRewards(campaign);
      rewardCount += rewards.length;
      const gameId = campaign.game?.twitch_id;
      const peerSummaries = gameId
        ? summaries.filter(item => item.twitch_id !== campaign.twitch_id && item.game?.twitch_id === gameId)
        : [];
      const peerDetails = peerSummaries.map(item => detailsById.get(item.twitch_id) || null);
      const relatedDrops = flattenCampaignBenefits(campaign);
      for (let peerIndex = 0; peerIndex < peerSummaries.length; peerIndex++) {
        const peer = peerDetails[peerIndex];
        if (peer && !validateCampaignSnapshot(peerSummaries[peerIndex], peer)) {
          relatedDrops.push(...flattenCampaignBenefits(peer));
        }
      }
      const now = Date.now();
      for (const reward of rewards) {
        reward.relatedDrops = relatedDrops.filter(item => {
          if (item.key === reward.key) return false;
          if (!EXTRA_GAME_REWARD_TYPES.has(item.type)) return false;
          const start = Date.parse(item.campaignStart || "");
          const end = Date.parse(item.campaignEnd || "");
          return Number.isFinite(start) && Number.isFinite(end) && end > now;
        });
        const startAt = Date.parse(reward.campaignStart || "");
        const endAt = Date.parse(reward.campaignEnd || "");
        const startsLater = Number.isFinite(startAt) && startAt > Date.now();
        const isExpired = Number.isFinite(endAt) && endAt <= Date.now();
        let existing = rewardStates[reward.key];
        if (!existing) {
          const normalizedName = String(reward.name || "").trim().toLocaleLowerCase();
          existing = Object.values(rewardStates).find(state =>
            ["started", "scheduled"].includes(state?.status) &&
            state.reward?.campaignId === reward.campaignId &&
            String(state.reward?.name || "").trim().toLocaleLowerCase() === normalizedName
          );
        }

        const benefitId = reward.key.split(":").at(-1);
        const importedFingerprint = `${reward.campaignId}:${benefitId}`;
        const importedRewards = Array.isArray(savedData.twitchDropImportedRewards)
          ? savedData.twitchDropImportedRewards
          : [];
        const wasImportedAsAnnounced = importedRewards
          .some(item => item.fingerprint === importedFingerprint);
        if (wasImportedAsAnnounced && !existing) {
          existing = rewardStates[reward.key] = {
            status: startsLater ? "scheduled" : "started",
            startAt: reward.campaignStart,
            endAt: reward.campaignEnd,
            reward,
            messageId: null,
            messageIds: [],
            messageFormatVersion: REWARD_MESSAGE_FORMAT_VERSION,
            announcementImported: true
          };
          if (!savedData.twitchDropRewardIds.includes(reward.key)) {
            savedData.twitchDropRewardIds.push(reward.key);
          }
          saveData();
          alreadyAnnouncedCount++;
          continue;
        }

        if (isExpired) {
          continue;
        }

        if (startsLater) {
          // Upcoming campaigns are not announced. Keep any earlier scheduled
          // state so the active announcement can be sent when the campaign starts.
          if (existing?.status === "scheduled") {
            existing.startAt = reward.campaignStart;
            existing.endAt = reward.campaignEnd;
            existing.reward = reward;
            saveData();
          }
          continue;
        }

        // The persisted scan state can be restored from Discord history even
        // when Railway replaced its writable data volume. These records are
        // seeded from messages already published by this bot.
        const publishedSuppressions = Array.isArray(savedData.twitchPublishedRewardSuppressions)
          ? savedData.twitchPublishedRewardSuppressions
          : [];
        const normalizedRewardName = String(reward.name || "").trim().toLowerCase();
        const published = publishedSuppressions.find(item =>
          String(item?.campaignId || "") === String(reward.campaignId || "") &&
          String(item?.name || "").trim().toLowerCase() === normalizedRewardName
        );
        if (!existing && published) {
          const messageIds = [...new Set([...(published.messageIds || []), published.messageId].filter(Boolean))];
          const recoveredState = {
            status: "started",
            startAt: reward.campaignStart,
            endAt: reward.campaignEnd,
            reward,
            messageId: published.messageId || messageIds.at(-1) || null,
            messageIds,
            // Rebuild an existing post in place after restoring state from
            // Discord history. This repairs old category/channel details
            // without sending a duplicate or pinging roles again.
            messageFormatVersion: 0,
            adoptedFromDiscordHistory: true
          };
          await refreshRewardMessage(channel, recoveredState, reward);
          rewardStates[reward.key] = recoveredState;
          if (!savedData.twitchDropRewardIds.includes(reward.key)) {
            savedData.twitchDropRewardIds.push(reward.key);
          }
          saveData();
          alreadyAnnouncedCount++;
          continue;
        }

        // Adopt existing bot posts if Railway's persisted state was replaced
        // or a reward was published outside the normal scan.
        if (!existing && !isExpired && reward.campaignUrl && channel.messages?.fetch) {
          if (recentMessages === null) {
            try {
              recentMessages = await channel.messages.fetch({ limit: 100 });
            } catch {
              recentMessages = [];
            }
          }
          const found = recentMessages.find(message =>
            message.author?.id === client.user?.id &&
            message.embeds?.some(embed =>
              embed.url === reward.campaignUrl && embed.title?.endsWith(reward.name)
            )
          );
          if (found) {
            rewardStates[reward.key] = {
              status: "started",
              startAt: reward.campaignStart,
              endAt: reward.campaignEnd,
              reward,
              messageId: found.id,
              messageIds: [found.id],
              messageFormatVersion: REWARD_MESSAGE_FORMAT_VERSION,
              adoptedFromDiscord: true
            };
            if (!savedData.twitchDropRewardIds.includes(reward.key)) {
              savedData.twitchDropRewardIds.push(reward.key);
            }
            saveData();
            alreadyAnnouncedCount++;
            continue;
          }
        }

        if (existing?.status === "started") {
          const previousEndAt = Date.parse(existing.renewalBaselineEndAt || existing.reward?.campaignEnd || existing.endAt || "");
          const nextEndAt = Date.parse(reward.campaignEnd || "");
          if (!existing.renewalBaselineEndAt && Number.isFinite(previousEndAt)) {
            existing.renewalBaselineEndAt = new Date(previousEndAt).toISOString();
          }
          const renewalBaseline = Date.parse(existing.renewalBaselineEndAt || "");
          if (Number.isFinite(renewalBaseline) && Number.isFinite(nextEndAt) &&
              nextEndAt - renewalBaseline >= RENEWAL_MIN_EXTENSION_MS &&
              existing.lastRenewalNotifiedEndAt !== reward.campaignEnd) {
            try {
              await sendTwitchRenewalNotice(channel, reward);
              existing.lastRenewalNotifiedEndAt = reward.campaignEnd;
              existing.renewalBaselineEndAt = reward.campaignEnd;
              saveData();
            } catch (err) {
              console.log(`Twitch Drops: nie udało się wysłać informacji o przedłużeniu ${reward.name}: ${err.message}`);
            }
          }
          if (existing.messageFormatVersion !== REWARD_MESSAGE_FORMAT_VERSION ||
              JSON.stringify(existing.reward || {}) !== JSON.stringify(reward)) {
            await refreshRewardMessage(channel, existing, reward);
            saveData();
          }
          alreadyAnnouncedCount++;
          continue;
        }

        if (!existing || existing.status === "scheduled") {
          const message = await sendReward(channel, reward, "started");
          rewardStates[reward.key] = {
            status: "started",
            startAt: reward.campaignStart,
            endAt: reward.campaignEnd,
            reward,
            messageId: message?.id || null,
            messageIds: message?.id ? [message.id] : [],
            messageFormatVersion: REWARD_MESSAGE_FORMAT_VERSION
          };
          if (!savedData.twitchDropRewardIds.includes(reward.key)) {
            savedData.twitchDropRewardIds.push(reward.key);
          }
          saveData();
          sentCount++;
        }
      }

      oldVersions[campaign.twitch_id] = changed[index].updated_at;
    }

    for (const state of Object.values(rewardStates)) {
      if (!["started", "scheduled"].includes(state.status) || !state.reward ||
          state.messageFormatVersion === REWARD_MESSAGE_FORMAT_VERSION) continue;
      if (await refreshRewardMessage(channel, state, state.reward)) saveData();
    }

    for (const [key, state] of Object.entries(rewardStates)) {
      if (state.status !== "scheduled" || !state.reward) continue;
      const startAt = Date.parse(state.startAt || state.reward.campaignStart || "");
      const endAt = Date.parse(state.endAt || state.reward.campaignEnd || "");
      if (Number.isFinite(endAt) && endAt <= Date.now()) {
        continue;
      }
      if (!Number.isFinite(startAt) || startAt > Date.now()) continue;

      const message = await sendReward(channel, state.reward, "started");
      state.status = "started";
      state.messageId = message?.id || null;
      state.messageIds = message?.id ? [message.id] : [];
      state.messageFormatVersion = REWARD_MESSAGE_FORMAT_VERSION;
      if (!savedData.twitchDropRewardIds.includes(key)) {
        savedData.twitchDropRewardIds.push(key);
      }
      saveData();
      sentCount++;
    }

    for (const state of Object.values(rewardStates)) {
      if (!["started", "scheduled"].includes(state.status)) continue;
      const endAt = Date.parse(state.endAt || state.reward?.campaignEnd || "");
      if (!Number.isFinite(endAt) || endAt > Date.now()) continue;
      if (!state.messageId && !state.messageIds?.length && state.reward?.campaignUrl && channel.messages?.fetch) {
        if (recentMessages === null) {
          try {
            recentMessages = await channel.messages.fetch({ limit: 100 });
          } catch {
            recentMessages = [];
          }
        }
        const found = recentMessages.find(message =>
          message.author?.id === client.user?.id &&
          message.embeds?.some(embed =>
            embed.url === state.reward.campaignUrl && embed.title?.endsWith(state.reward.name)
          )
        );
        if (found) state.messageId = found.id;
      }
      const edited = await editExpiredReward(channel, state);
      if (edited) {
        state.status = "expired";
        saveData();
      }
    }

    const lastExpirySweep = Date.parse(savedData.twitchDropExpirySweepAt || "");
    if (!Number.isFinite(lastExpirySweep) || Date.now() - lastExpirySweep >= 6 * 60 * 60 * 1000) {
      const expirySweep = await sweepExpiredRewardMessages(channel, "TWITCH", client.user?.id);
      savedData.twitchDropExpirySweepAt = new Date().toISOString();
      saveData();
      if (expirySweep.edited) console.log(`Twitch Drops: historia: oznaczono jako zakończone ${expirySweep.edited} wiadomości`);
    }

    const currentIds = new Set(summaries.map(campaign => campaign.twitch_id));
    for (const id of Object.keys(oldVersions)) {
      if (!currentIds.has(id)) delete oldVersions[id];
    }

    savedData.twitchDropRewardIds = [...new Set(savedData.twitchDropRewardIds)].slice(-4000);
    saveData();
    console.log(
      `Twitch Drops: ${summaries.length} kampanii, ${rewardCount} badge/emote nagród, wysłano ${sentCount}, pominięto już ogłoszone ${alreadyAnnouncedCount}`
    );
  } catch (err) {
    console.log("Twitch Drops error:", err.response?.status || err.message);
  }
};

module.exports.flattenCampaignRewards = flattenCampaignRewards;
module.exports.flattenCampaignBenefits = flattenCampaignBenefits;
module.exports.normalizeRewardCampaign = normalizeRewardCampaign;
module.exports.normalizeGlobalBadgeCampaigns = normalizeGlobalBadgeCampaigns;
module.exports.mergeTwitchCampaignSources = mergeTwitchCampaignSources;
module.exports.getAccessDescription = getAccessDescription;
module.exports.getWhereToWatch = getWhereToWatch;
module.exports.makeRewardContent = makeRewardContent;
module.exports.validateCampaignSnapshot = validateCampaignSnapshot;
module.exports.makeRewardEmbed = makeRewardEmbed;
module.exports.mapWithConcurrency = mapWithConcurrency;
module.exports.sendReward = sendReward;
module.exports.refreshRewardMessage = refreshRewardMessage;
module.exports.editExpiredReward = editExpiredReward;
module.exports.sweepExpiredRewardMessages = sweepExpiredRewardMessages;
