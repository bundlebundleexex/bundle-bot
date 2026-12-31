require("dotenv").config();

const { Client, GatewayIntentBits, PermissionFlagsBits } = require("discord.js");
const { execFileSync, fork } = require("child_process");

const fs = require("fs");
const path = require("path");

// Store modules are loaded lazily during scans. This keeps the idle process
// lighter, especially at night, because heavy modules like puppeteer are not
// kept in memory from startup.

// ==========================
// CLIENT
// ==========================

const client = new Client({
  intents: [GatewayIntentBits.Guilds]
});

const RESEARCH_FORWARD_CHANNEL_ID = "1577659900404957301";
const RESEARCH_FORWARD_BUTTON_ID = "research:forward";
const RESEARCH_DELETE_BUTTON_ID = "research:delete";

client.on("interactionCreate", async interaction => {
  if (!interaction.isButton()) return;
  if (![RESEARCH_FORWARD_BUTTON_ID, RESEARCH_DELETE_BUTTON_ID].includes(interaction.customId)) return;

  if (interaction.message.author.id !== client.user.id) {
    await interaction.reply({ content: "Ten przycisk nie należy do wiadomości InfoBota.", ephemeral: true });
    return;
  }
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages)) {
    await interaction.reply({ content: "Do użycia tych przycisków potrzebujesz uprawnienia Zarządzanie wiadomościami.", ephemeral: true });
    return;
  }

  if (interaction.customId === RESEARCH_DELETE_BUTTON_ID) {
    await interaction.deferUpdate();
    try {
      await interaction.message.delete();
    } catch (error) {
      console.error(`Research button: nie udało się usunąć wiadomości: ${error.message}`);
    }
    return;
  }

  await interaction.deferUpdate();
  try {
    const embeds = interaction.message.embeds.map(embed => embed.toJSON());
    const response = await fetch(`https://discord.com/api/v10/channels/${RESEARCH_FORWARD_CHANNEL_ID}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bot ${process.env.TOKEN}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
      ...(interaction.message.content ? { content: interaction.message.content } : {}),
      ...(embeds.length ? { embeds } : {}),
        allowed_mentions: { parse: [] }
      }),
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Discord HTTP ${response.status}: ${body.slice(0, 300)}`);
    }

    const components = interaction.message.components.map(row => ({
      type: 1,
      components: row.components.map(button => ({
        ...button.toJSON(),
        ...(button.customId === RESEARCH_FORWARD_BUTTON_ID ? { disabled: true } : {})
      }))
    }));
    interaction.message.edit({ components }).catch(error => {
      console.error(`Research button: kopia wysłana, ale nie udało się wyłączyć strzałki: ${error.message}`);
    });
    await interaction.followUp({ content: `Wysłano kopię na <#${RESEARCH_FORWARD_CHANNEL_ID}>.`, ephemeral: true });
  } catch (error) {
    console.error(`Research button: nie udało się przekazać wiadomości: ${error.message}`);
    await interaction.followUp({ content: `Nie udało się przekazać wpisu: ${error.message}`, ephemeral: true }).catch(() => {});
  }
});

// ==========================
// CONFIG
// ==========================

const TIME_ZONE = "Europe/Warsaw";

const SCAN_WORKER_MODE = process.env.SCAN_WORKER === "1";
const USE_SCAN_WORKER =
  process.env.USE_SCAN_WORKER !== "0" && !SCAN_WORKER_MODE;

const CHECK_INTERVAL = Number(process.env.CHECK_INTERVAL_MS || 15 * 60 * 1000);
const ONE_TIME_SCAN_AT = Date.parse(process.env.ONE_TIME_SCAN_AT || "");
const STORE_DELAY = Number(process.env.STORE_DELAY_MS || 1500);
const CLEANUP_INTERVAL = Number(process.env.CLEANUP_INTERVAL_MS || 70 * 60 * 1000);
const STORE_TIMEOUT = Number(process.env.STORE_TIMEOUT_MS || 90 * 1000);
const SCAN_WORKER_MAX_RUNTIME_MS = Number(
  process.env.SCAN_WORKER_MAX_RUNTIME_MS || 6 * 60 * 1000
);

// Post-scan flush:
// POST_SCAN_GC_RUNS=5          - how many forced GC passes after each full scan
// POST_SCAN_RESTART_MB=260     - restart after scan if RSS is still above this
// MEMORY_RESTART_MB=260        - accepted as an alias for POST_SCAN_RESTART_MB
// POST_SCAN_KILL_CHROME=0      - disable Linux Chromium cleanup
// PROCESS_RESTART_ENABLED=1    - allow process.exit restarts on Railway
// RESTART_AFTER_SCAN=1         - restart after every finished scan, needs PROCESS_RESTART_ENABLED=1
// RESTART_COOLDOWN_MS=1200000  - skip immediate scan after memory restart
const POST_SCAN_GC_RUNS = Math.max(
  1,
  Number(process.env.POST_SCAN_GC_RUNS || 5)
);
const POST_SCAN_RESTART_MB = Number(
  process.env.POST_SCAN_RESTART_MB || process.env.MEMORY_RESTART_MB || 230
);
const POST_SCAN_KILL_CHROME = process.env.POST_SCAN_KILL_CHROME !== "0";
const PROCESS_RESTART_ENABLED = process.env.PROCESS_RESTART_ENABLED === "1";
const RESTART_AFTER_SCAN =
  PROCESS_RESTART_ENABLED && process.env.RESTART_AFTER_SCAN === "1";
const RESTART_COOLDOWN_MS = Number(
  process.env.RESTART_COOLDOWN_MS || 20 * 60 * 1000
);
const SKIP_FIRST_RUN_AFTER_RESTART =
  process.env.SKIP_FIRST_RUN_AFTER_RESTART !== "0";
const DAILY_RESTART_ENABLED =
  PROCESS_RESTART_ENABLED && process.env.DAILY_RESTART_ENABLED === "1";
const DAILY_RESTART_HOUR = Number(process.env.DAILY_RESTART_HOUR || 3);
const DAILY_RESTART_MINUTE = Number(process.env.DAILY_RESTART_MINUTE || 5);

const EXIT_ON_STORE_TIMEOUT = process.env.EXIT_ON_STORE_TIMEOUT === "1";

const DATA_PATH = fs.existsSync("/data")
  ? "/data/data.json"
  : path.join(__dirname, "data.json");

// Suppress this already-reviewed Humble offer even when Railway loads an
// older data.json from its persistent /data volume.
const DEFAULT_HUMBLE_BUNDLE_URLS = [
  "https://www.humblebundle.com/games/seriously-unserious-collection",
  "https://www.humblebundle.com/games/better-with-friends-co-op-buddy-packs",
  "https://www.humblebundle.com/games/yuri-in-luck-waifus-for-laifus-holiday-encore-2026",
  "https://www.humblebundle.com/games/builders-blueprint-bundle",
  "https://www.humblebundle.com/games/deck-the-halls-with-deckbuilders",
  "https://www.humblebundle.com/games/covert-operations-stealth-bundle",
  "https://www.humblebundle.com/games/blades-kingdom-bundle",
  "https://www.humblebundle.com/games/arc-system-works-evo-collection-holiday-encore",
  "https://www.humblebundle.com/games/destiny-2-expansions-bundle-2026-holiday-encore",
  "https://www.humblebundle.com/games/survival-fittest",
  "https://www.humblebundle.com/games/crpg-pack-isometric-immersion-holiday-encore",
  "https://www.humblebundle.com/games/astragon-cyber-monday-simfest"
];

const DEFAULT_HUMBLE_BUNDLE_HISTORY = [
  { title: "Holiday Encore 2026: Yuri in Luck: Waifus for Laifus", url: "https://www.humblebundle.com/games/yuri-in-luck-waifus-for-laifus-holiday-encore-2026", firstSeenAt: "2026-11-30T13:34:45.040Z", lastSeenAt: "2026-11-30T13:34:45.040Z", expiresAt: "2026-12-02T17:00:00.000Z" },
  { title: "Builders Blueprint Bundle", url: "https://www.humblebundle.com/games/builders-blueprint-bundle", firstSeenAt: "2026-11-25T19:06:13.183Z", lastSeenAt: "2026-11-25T19:06:13.183Z", expiresAt: "2026-12-17T05:00:00.000Z" },
  { title: "Deck the Halls with Deckbuilders", url: "https://www.humblebundle.com/games/deck-the-halls-with-deckbuilders", firstSeenAt: "2026-11-30T13:34:40.721Z", lastSeenAt: "2026-11-30T13:34:40.721Z", expiresAt: "2026-12-12T05:00:00.000Z" },
  { title: "Covert Operations: Stealth Bundle", url: "https://www.humblebundle.com/games/covert-operations-stealth-bundle", firstSeenAt: "2026-11-18T22:10:37.526Z", lastSeenAt: "2026-11-18T22:10:37.526Z", expiresAt: "2026-12-18T05:00:00.000Z" },
  { title: "Blades & Kingdoms Bundle", url: "https://www.humblebundle.com/games/blades-kingdom-bundle", firstSeenAt: "2026-12-03T19:09:46.388Z", lastSeenAt: "2026-12-15T00:16:44.687Z", expiresAt: "2027-01-02T05:00:00.000Z" },
  { title: "Holiday Encore 2026: Arc System Works: Evo Collection", url: "https://www.humblebundle.com/games/arc-system-works-evo-collection-holiday-encore", firstSeenAt: "2026-11-27T19:06:01.849Z", lastSeenAt: "2026-11-27T19:06:01.849Z", expiresAt: "2026-11-30T17:00:00.000Z" },
  { title: "Holiday Encore 2026: Destiny 2: Expansions Bundle 2026", url: "https://www.humblebundle.com/games/destiny-2-expansions-bundle-2026-holiday-encore", firstSeenAt: "2026-11-28T17:14:25.549Z", lastSeenAt: "2026-11-28T17:14:25.549Z", expiresAt: "2026-12-01T17:00:00.000Z" },
  { title: "Humble 15th Anniversary - Survival of the Fittest", url: "https://www.humblebundle.com/games/survival-fittest", firstSeenAt: "2026-11-17T14:50:24.401Z", lastSeenAt: "2026-12-15T07:00:00.000Z", expiresAt: "2026-12-22T05:00:00.000Z" },
  { title: "Holiday Encore 2026: CRPG Pack: Isometric Immersion", url: "https://www.humblebundle.com/games/crpg-pack-isometric-immersion-holiday-encore", firstSeenAt: "2026-12-08T17:00:00.000Z", lastSeenAt: "2026-12-15T07:00:00.000Z", expiresAt: "2026-12-15T17:00:00.000Z" },
  { title: "Astragon: Cyber Monday SimFest", url: "https://www.humblebundle.com/games/astragon-cyber-monday-simfest", firstSeenAt: "2026-12-15T10:12:00.000Z", lastSeenAt: "2026-12-15T10:12:00.000Z", expiresAt: "2026-12-22T05:00:00.000Z" }
];

const DEFAULT_FANATICAL_BUNDLE_KEYS = [
  "capcom-collection-build-your-own-bundle:2026-11-19T14:00:00Z:2026-12-03T23:59:00Z",
  "build-your-own-boomer-shooter-bundle:2026-11-26T14:00:00Z:2026-12-31T08:00:00Z",
  "build-your-own-casual-bundle:2026-11-24T14:00:00Z:2026-12-29T08:00:00Z",
  "build-your-own-killer-bundle:2026-11-30T14:00:00Z:2027-01-09T08:00:00Z",
  "frightfest-ripper-bundle:2026-10-29T14:00:00Z:3001-01-01T00:00:00Z",
  "build-your-own-indie-legends-bundle:unknown-start:2027-01-18T08:00:00Z",
  "prestige-collection-build-your-own-bundle:unknown-start:2027-01-08T08:00:00Z",
  "platinum-collection-build-your-own-bundle:unknown-start:2027-01-07T08:00:00Z",
  "build-your-own-mega-bento-bundle:unknown-start:2027-01-06T08:00:00Z",
  "build-your-own-quest-and-conquer-bundle:unknown-start:2027-01-05T08:00:00Z",
  "build-your-own-collect-and-organize-bundle:unknown-start:2027-01-11T08:00:00Z"
];

const DEFAULT_EPIC_KEYS = [
  "epic:title:skull and bones deluxe edition:2026-12-17T16:00:00.000Z",
  "epic:title:bunnyhop:2026-12-31T23:59:00.000Z",
  "epic:title:pinlody midnight gold:2027-01-09T23:59:00.000Z",
  "epic:title:wondering heart:2027-01-09T23:59:00.000Z",
  "epic:title:another crab s treasure:2026-12-31T16:00:00.000Z",
  "epic:title:payday 3:2027-01-07T16:00:00.000Z",
  "epic:title:calico:2026-12-31T16:00:00.000Z",
  "epic:title:calico mobile giveaway:2026-12-31T23:59:00.000Z",
  "epic:id:gamerpower-3909:2026-12-31T23:59:00.000Z",
  "gamerpower-3909_null_2026-12-31T23:59:00.000Z",
  "epic:gamerpower:3909:2026-12-31T23:59:00.000Z"
];

const DEFAULT_EPIC_MOBILE_LINKS = {
  calico: {
    android: "https://store.epicgames.com/p/calico-android-83faf9?lang=en-US",
    ios: "https://store.epicgames.com/p/calico-ios-868e00?lang=en-US",
    image: "https://www.gamerpower.com/offers/1b/6b2d4400c38b7.jpg",
    endDateUtc: "2026-12-31T16:00:00.000Z"
  }
};

const DEFAULT_INDIEGALA_BUNDLE_URLS = [
  "https://www.indiegala.com/bundle/massive-music5-bundle",
  "https://www.indiegala.com/bundle/avenger-princess-bundle"
];

const DEFAULT_FREE_DEAL_IDS = ["3860"];

const DEFAULT_KICK_DROP_IGNORED_REWARDS = [
  { campaignId: "01M6M59P444368ND3HPV9TZD97", name: "Kick Beanie", reason: "Przedmiot kosmetyczny do gry" },
  { campaignId: "01M6M59P444368ND3HPV9TZD97", name: "Kick eye patch", reason: "Przedmiot kosmetyczny do gry" },
  { campaignId: "01M6M59P444368ND3HPV9TZD97", name: "Kick Offroader", reason: "Przedmiot kosmetyczny do gry" },
  { campaignId: "01M6M59P444368ND3HPV9TZD97", name: "Kick X Rotk Helmet", reason: "Przedmiot kosmetyczny do gry" },
  { campaignId: "01M6S5C78Y1ZA0RN2VF6GHFECC", name: "Murkwolf, Shmurkwolf Emote", reason: "Emotka do Teamfight Tactics, nie emotka czatu Kick" }
];

const DEFAULT_KICK_DROP_REWARD_TYPE_OVERRIDES = [
  { campaignId: "01M4FJM2JJQJBYSYWN23TEYFBR", name: "Eddie VS Ethan", type: "EMOTE", reason: "Emotka czatu Kick: potwierdzona w weryfikacji nagrody" },
  { campaignId: "01M71B4D4VA0G9N3Q0QXH73Q78", name: "Chest Potion", type: "EMOTE", reason: "Emotka czatu Kick według weryfikacji użytkownika" },
  { campaignId: "01M71B4D4VA0G9N3Q0QXH73Q78", name: "Chest Bomb", type: "EMOTE", reason: "Emotka czatu Kick według weryfikacji użytkownika" },
  { campaignId: "01M71B4D4VA0G9N3Q0QXH73Q78", name: "Chest Golden K", type: "EMOTE", reason: "Emotka czatu Kick według weryfikacji użytkownika" }
];

const DEFAULT_KICK_DROP_RENEWAL_BASELINES = [
  {
    campaignId: "01M4FJM2JJQJBYSYWN23TEYFBR",
    currentEndAt: "2026-11-14T17:00:00.000Z",
    previousEndAt: "2026-11-07T17:00:00.000Z"
  }
];

// ==========================
// STATE
// ==========================

let savedData = {};

let isRunning = false;
let isShuttingDown = false;
let gcNoticeShown = false;
let checkTimer = null;
let cleanupTimer = null;
let maintenanceRestartTimer = null;
let parentScanTimer = null;
let scanWorkerProcess = null;
let parentSchedulerStarted = false;
let lastStoreTimeoutAt = 0;
let oneTimeScanTriggered = false;
let oneTimeScanPending = false;

const activeStoreTasks = new Set();

const STORE_STATE_KEYS = {
  Epic: ["epicGames"],
  Humble: ["humbleBundles", "humbleBundleHistory"],
  Steam: ["steamGames"],
  Fanatical: ["fanaticalBundles"],
  "Fanatical Free": ["fanaticalFreeGames"],
  IndieGala: ["indiegalaBundles"],
  Digiphile: ["digiphileCollections"],
  EpicDeals: ["epicDeals"],
  FreeDeals: ["freeDeals"],
  GOG: ["gogGames"],
  "Twitch Badges": ["twitchDropRewardStates"],
  "Kick Badges": ["kickDropRewardStates"],
  GMG: ["gmgBundles"]
};

// ==========================
// HELPERS
// ==========================

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function getOneTimeScanDelayMs() {
  if (!Number.isFinite(ONE_TIME_SCAN_AT) || oneTimeScanTriggered) return Infinity;
  return Math.max(ONE_TIME_SCAN_AT - Date.now(), 0);
}

function markOneTimeScanTriggered() {
  if (!Number.isFinite(ONE_TIME_SCAN_AT) || oneTimeScanTriggered) return false;
  if (Date.now() < ONE_TIME_SCAN_AT) return false;
  oneTimeScanTriggered = true;
  console.log(`One-time scan started - ${getTime()}`);
  return true;
}

function getWarsawTimeParts() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  }).formatToParts(new Date());

  const get = type =>
    Number(parts.find(part => part.type === type)?.value ?? 0);

  return {
    hour: get("hour") % 24,
    minute: get("minute"),
    second: get("second")
  };
}

// sleep mode 02:00 -> 08:00 Europe/Warsaw
function isSleepMode() {
  const { hour } = getWarsawTimeParts();

  return hour >= 2 && hour < 8;
}

function msUntilWakeModeEnds() {
  if (!isSleepMode()) {
    return CHECK_INTERVAL;
  }

  const { hour, minute, second } = getWarsawTimeParts();
  const wakeAtSeconds = 8 * 60 * 60;
  const currentSeconds = hour * 60 * 60 + minute * 60 + second;
  const secondsLeft = wakeAtSeconds - currentSeconds;

  return Math.max(secondsLeft * 1000, 1000);
}

function msUntilNextScanWindow() {
  if (isSleepMode()) return msUntilWakeModeEnds();

  const { hour, minute, second } = getWarsawTimeParts();
  const currentSeconds = hour * 60 * 60 + minute * 60 + second;
  let secondsUntilSleep = 2 * 60 * 60 - currentSeconds;
  if (secondsUntilSleep <= 0) secondsUntilSleep += 24 * 60 * 60;

  return Math.min(CHECK_INTERVAL, secondsUntilSleep * 1000);
}

function getTime() {
  return new Intl.DateTimeFormat("pl-PL", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  }).format(new Date());
}

function getMemoryMb() {
  const memory = process.memoryUsage();

  return {
    rss: Math.round(memory.rss / 1024 / 1024),
    heapUsed: Math.round(memory.heapUsed / 1024 / 1024),
    heapTotal: Math.round(memory.heapTotal / 1024 / 1024),
    external: Math.round(memory.external / 1024 / 1024),
    arrayBuffers: Math.round(memory.arrayBuffers / 1024 / 1024)
  };
}

function readMemoryFileMb(filePath) {
  try {
    if (!fs.existsSync(filePath)) {
      return null;
    }

    const raw = fs.readFileSync(filePath, "utf8").trim();

    if (!raw || raw === "max") {
      return null;
    }

    const bytes = Number(raw);

    if (!Number.isFinite(bytes) || bytes <= 0) {
      return null;
    }

    return Math.round(bytes / 1024 / 1024);
  } catch {
    return null;
  }
}

function getContainerMemoryMb() {
  return (
    readMemoryFileMb("/sys/fs/cgroup/memory.current") ??
    readMemoryFileMb("/sys/fs/cgroup/memory/memory.usage_in_bytes")
  );
}

function formatMemory(memory) {
  const container = getContainerMemoryMb();
  const containerText =
    container !== null ? ` | container=${container} MB` : "";

  return (
    `rss=${memory.rss} MB | ` +
    `heap=${memory.heapUsed}/${memory.heapTotal} MB | ` +
    `external=${memory.external} MB | ` +
    `buffers=${memory.arrayBuffers} MB` +
    containerText
  );
}

function logMemory(label) {
  console.log(`RAM ${label}: ${formatMemory(getMemoryMb())}`);
}

async function runGcPasses(passes) {
  if (!global.gc) {
    if (!gcNoticeShown) {
      console.log("GC unavailable. Start with: node --expose-gc index.js");
      gcNoticeShown = true;
    }

    return;
  }

  for (let i = 0; i < passes; i++) {
    global.gc();
    await sleep(150);
  }
}

function hardChromeCleanup() {
  if (!POST_SCAN_KILL_CHROME || process.platform === "win32") {
    return;
  }

  const names = [
    "chromium",
    "chromium-browser",
    "chrome",
    "chrome-linux",
    "google-chrome",
    "chrome_crashpad"
  ];

  for (const name of names) {
    try {
      execFileSync("pkill", ["-9", name], {
        stdio: "ignore"
      });
    } catch {}
  }

  const commandPatterns = [
    "chrome",
    "chromium",
    "chrome_crashpad_handler",
    "puppeteer"
  ];

  for (const pattern of commandPatterns) {
    try {
      execFileSync("pkill", ["-9", "-f", pattern], {
        stdio: "ignore"
      });
    } catch {}
  }
}

async function memoryFlush(reason, options = {}) {
  const before = getMemoryMb();

  if (options.killChrome) {
    hardChromeCleanup();
  }

  await runGcPasses(options.gcRuns || POST_SCAN_GC_RUNS);
  await sleep(250);

  const after = getMemoryMb();
  const diff = before.rss - after.rss;

  console.log(
    `Memory flush (${reason}): before ${formatMemory(before)} -> after ${formatMemory(
      after
    )} | rss_delta=${diff} MB`
  );

  return after;
}

async function memoryCleanup(reason = "interval") {
  try {
    const memoryAfterFlush = await memoryFlush(reason, {
      gcRuns: Math.max(2, POST_SCAN_GC_RUNS),
      killChrome: true
    });

    const containerAfterFlush = getContainerMemoryMb();
    const memoryForRestart = Math.max(
      memoryAfterFlush.rss,
      containerAfterFlush || 0
    );

    if (POST_SCAN_RESTART_MB > 0 && memoryForRestart >= POST_SCAN_RESTART_MB) {
      const message =
        `Idle memory still above ${POST_SCAN_RESTART_MB} MB after flush ` +
        `(rss=${memoryAfterFlush.rss} MB, container=${
          containerAfterFlush ?? "unknown"
        } MB)`;

      if (!PROCESS_RESTART_ENABLED) {
        console.log(`${message} - restart disabled, keeping bot online`);
        return;
      }

      console.log(`${message} - restarting process for Railway`);

      markMemoryRestart(`${reason} memory limit`, memoryAfterFlush);
      gracefulExit(1, `${reason} memory limit`);
    }
  } catch (err) {
    console.log("memoryCleanup error:", err.message);
  }
}

function markMemoryRestart(reason, memory) {
  savedData.runtime ??= {};
  savedData.runtime.lastMemoryRestartAt = Date.now();
  savedData.runtime.lastMemoryRestartReason = reason;
  savedData.runtime.lastMemoryRestartRss = memory?.rss || null;
  savedData.runtime.lastMemoryRestartContainer = getContainerMemoryMb();
  saveData();
}

function shouldSkipFirstRunAfterMemoryRestart() {
  if (!SKIP_FIRST_RUN_AFTER_RESTART) {
    return false;
  }

  return getMemoryRestartCooldownLeft() > 0;
}

function getMemoryRestartCooldownLeft() {
  const lastRestartAt = Number(savedData.runtime?.lastMemoryRestartAt || 0);

  if (!lastRestartAt) {
    return 0;
  }

  return Math.max(RESTART_COOLDOWN_MS - (Date.now() - lastRestartAt), 0);
}

function clearCheckTimer() {
  if (checkTimer) {
    clearTimeout(checkTimer);
    checkTimer = null;
  }
}

function scheduleNextRun(delayMs) {
  if (isShuttingDown) {
    return;
  }

  clearCheckTimer();

  const normalDelay = Math.max(delayMs, 1000);
  const oneTimeDelay = getOneTimeScanDelayMs();
  const safeDelay = Math.max(Math.min(normalDelay, oneTimeDelay), 0);
  const oneTimeTrigger = oneTimeDelay <= normalDelay;
  const minutes = Math.ceil(safeDelay / 1000 / 60);

  console.log(`Next scan in ${minutes} min`);

  checkTimer = setTimeout(async () => {
    checkTimer = null;

    if (oneTimeTrigger) markOneTimeScanTriggered();

    if (isSleepMode()) {
      scheduleNextRun(msUntilWakeModeEnds());
      return;
    }

    await runChecks();

    if (!isShuttingDown) {
      scheduleNextRun(msUntilNextScanWindow());
    }
  }, safeDelay);
}

function msUntilDailyRestart() {
  const { hour, minute, second } = getWarsawTimeParts();
  const currentSeconds = hour * 3600 + minute * 60 + second;
  const targetSeconds = DAILY_RESTART_HOUR * 3600 + DAILY_RESTART_MINUTE * 60;
  let secondsLeft = targetSeconds - currentSeconds;

  if (secondsLeft <= 0) {
    secondsLeft += 24 * 3600;
  }

  return secondsLeft * 1000;
}

function requestDailyRestart() {
  maintenanceRestartTimer = null;

  if (isRunning) {
    console.log("Daily restart waiting for current scan to finish");
    maintenanceRestartTimer = setTimeout(requestDailyRestart, 60 * 1000);
    return;
  }

  console.log("Daily maintenance restart starting");
  gracefulExit(1, "daily maintenance restart");
}

function scheduleDailyRestart() {
  if (!DAILY_RESTART_ENABLED || isShuttingDown) {
    return;
  }

  if (maintenanceRestartTimer) {
    clearTimeout(maintenanceRestartTimer);
  }

  const delay = msUntilDailyRestart();
  const hours = (delay / 3600000).toFixed(1);

  console.log(
    `Daily restart scheduled for ${String(DAILY_RESTART_HOUR).padStart(2, "0")}:${String(
      DAILY_RESTART_MINUTE
    ).padStart(2, "0")} Europe/Warsaw (in ${hours}h)`
  );

  maintenanceRestartTimer = setTimeout(requestDailyRestart, delay);
}

function gracefulExit(code, reason) {
  if (isShuttingDown) {
    return;
  }

  isShuttingDown = true;

  console.log(`Shutting down bot (${reason})`);

  clearCheckTimer();

  if (cleanupTimer) {
    clearInterval(cleanupTimer);
    cleanupTimer = null;
  }

  if (maintenanceRestartTimer) {
    clearTimeout(maintenanceRestartTimer);
    maintenanceRestartTimer = null;
  }

  clearParentScanTimer();

  if (scanWorkerProcess && !scanWorkerProcess.killed) {
    killScanWorkerProcess("parent shutdown");
    scanWorkerProcess = null;
  }

  // In parent-scheduler mode the scan worker owns and writes the shared data file.
  // Saving the parent's old in-memory snapshot here would erase the worker's updates.
  if (!USE_SCAN_WORKER || SCAN_WORKER_MODE) {
    try {
      saveData();
    } catch {}
  }

  try {
    client.destroy();
  } catch {}

  setTimeout(() => process.exit(code), 500);
}

// ==========================
// LOAD / SAVE
// ==========================

function ensureDataShape() {
  let changed = false;

  const defaults = {
    humbleBundles: [],
    humbleBundleHistory: [],
    humbleBundleSitemapLastmod: {},
    humbleChoice: null,
    fanaticalBundles: [],
    fanaticalFreeGames: [],
    gmgBundles: [],
    indiegalaBundles: [],
    digiphileCollections: [],
    epicGames: [],
    epicMobileLinks: {},
    epicDeals: [],
    freeDeals: [],
    gogGames: [],
    steamGames: [],
    kickDropIgnoredRewards: DEFAULT_KICK_DROP_IGNORED_REWARDS,
    kickDropRewardTypeOverrides: DEFAULT_KICK_DROP_REWARD_TYPE_OVERRIDES,
    kickDropRenewalBaselines: DEFAULT_KICK_DROP_RENEWAL_BASELINES,
    kickDropRewardStates: {},
    kickPublishedRewardSuppressions: [],
    twitchPublishedRewardSuppressions: [],
    runtime: {}
  };

  for (const [key, value] of Object.entries(defaults)) {
    if (savedData[key] === undefined) {
      savedData[key] = Array.isArray(value) ? [] : value;
      changed = true;
    }
  }

  // Railway's /data volume survives deploys and can be behind the checked-in
  // state file. Merge the bundled snapshot additively so a deploy never
  // forgets Discord posts already recorded in data.json.
  const bundledStatePath = path.join(__dirname, "data.json");
  if (path.resolve(DATA_PATH) !== path.resolve(bundledStatePath)) {
    try {
      const bundledState = JSON.parse(fs.readFileSync(bundledStatePath, "utf8"));
      const arrayKeys = [
        "humbleBundles", "fanaticalBundles", "fanaticalFreeGames", "gmgBundles", "indiegalaBundles",
        "digiphileCollections", "epicGames", "epicDeals", "freeDeals", "gogGames",
        "steamGames", "digiphileEndedCollections",
        "digiphileInvalidCollections", "twitchDropRewardIds", "twitchDropImportedRewards",
        "kickDropIgnoredRewards", "kickDropRewardTypeOverrides", "kickDropRenewalBaselines",
        "kickPublishedRewardSuppressions", "twitchPublishedRewardSuppressions",
        "fanaticalAnnouncementRepairSlugs"
      ];
      const itemKey = item => {
        if (item === null || item === undefined) return String(item);
        if (typeof item !== "object") return String(item);
        return String(item.fingerprint || item.key || item.url ||
          (item.campaignId && item.name ? `${item.campaignId}:${item.name}` : JSON.stringify(item)));
      };

      for (const key of arrayKeys) {
        if (!Array.isArray(bundledState[key])) continue;
        if (!Array.isArray(savedData[key])) savedData[key] = [];
        const present = new Set(savedData[key].map(itemKey));
        for (const item of bundledState[key]) {
          const identity = itemKey(item);
          if (present.has(identity)) continue;
          savedData[key].push(item);
          present.add(identity);
          changed = true;
        }
      }

      const mapKeys = [
        "twitchDropRewardStates", "kickDropRewardStates", "twitchDropCampaignVersions",
        "indiegalaBundleExpiries", "digiphileCollectionExpiries", "gmgBundleExpiries",
        "twitchRewardCampaignCache", "humbleBundleSitemapLastmod"
      ];
      for (const key of mapKeys) {
        if (!bundledState[key] || typeof bundledState[key] !== "object") continue;
        if (!savedData[key] || typeof savedData[key] !== "object") savedData[key] = {};
        for (const [id, seedValue] of Object.entries(bundledState[key])) {
          const current = savedData[key][id];
          if (current === undefined) {
            savedData[key][id] = seedValue;
            changed = true;
            continue;
          }
          if ((key === "twitchDropRewardStates" || key === "kickDropRewardStates") && current && seedValue) {
            const ids = [...new Set([
              ...(Array.isArray(current.messageIds) ? current.messageIds : []),
              ...(Array.isArray(seedValue.messageIds) ? seedValue.messageIds : []),
              current.messageId,
              seedValue.messageId
            ].filter(Boolean))];
            const oldestId = ids.reduce((oldest, candidate) =>
              !oldest || BigInt(candidate) < BigInt(oldest) ? candidate : oldest, null);
            if (ids.length && (JSON.stringify(current.messageIds || []) !== JSON.stringify(ids) || current.messageId !== oldestId)) {
              current.messageIds = ids;
              current.messageId = oldestId;
              changed = true;
            }
          }
          if (["indiegalaBundleExpiries", "digiphileCollectionExpiries", "gmgBundleExpiries"].includes(key)) {
            const seedEnd = Date.parse(seedValue?.endAt || "");
            const currentEnd = Date.parse(current?.endAt || "");
            if (Number.isFinite(seedEnd) && (!Number.isFinite(currentEnd) || seedEnd > currentEnd)) {
              savedData[key][id] = { ...current, ...seedValue };
              changed = true;
            }
          }
        }
      }

      if (Array.isArray(bundledState.humbleBundleHistory)) {
        if (!Array.isArray(savedData.humbleBundleHistory)) savedData.humbleBundleHistory = [];
        for (const seedRecord of bundledState.humbleBundleHistory) {
          const current = savedData.humbleBundleHistory.find(item => item?.url === seedRecord.url);
          if (!current) {
            savedData.humbleBundleHistory.push(seedRecord);
            changed = true;
          } else if (seedRecord.expiresAt &&
            (!current.expiresAt || Date.parse(seedRecord.expiresAt) > Date.parse(current.expiresAt))) {
            current.expiresAt = seedRecord.expiresAt;
            changed = true;
          }
        }
      }
    } catch (error) {
      console.log("Bundled data.json state merge skipped:", error.message);
    }
  }

  if (!Array.isArray(savedData.kickDropIgnoredRewards)) {
    savedData.kickDropIgnoredRewards = [];
    changed = true;
  }

  if (!Array.isArray(savedData.humbleBundles)) {
    savedData.humbleBundles = [];
    changed = true;
  }
  const knownHumbleBundles = new Set(savedData.humbleBundles.map(String));
  for (const url of DEFAULT_HUMBLE_BUNDLE_URLS) {
    if (!knownHumbleBundles.has(url)) {
      savedData.humbleBundles.push(url);
      knownHumbleBundles.add(url);
      changed = true;
    }
  }

  if (!Array.isArray(savedData.humbleBundleHistory)) {
    savedData.humbleBundleHistory = [];
    changed = true;
  }
  for (const record of DEFAULT_HUMBLE_BUNDLE_HISTORY) {
    const existing = savedData.humbleBundleHistory.find(item => item?.url === record.url);
    if (!existing) {
      savedData.humbleBundleHistory.push({ ...record });
      changed = true;
    } else if (
      record.expiresAt &&
      (!existing.expiresAt || Date.parse(record.expiresAt) > Date.parse(existing.expiresAt))
    ) {
      existing.expiresAt = record.expiresAt;
      changed = true;
    }
  }

  if (!Array.isArray(savedData.fanaticalBundles)) {
    savedData.fanaticalBundles = [];
    changed = true;
  }
  const knownFanaticalBundles = new Set(savedData.fanaticalBundles.map(String));
  for (const key of DEFAULT_FANATICAL_BUNDLE_KEYS) {
    if (!knownFanaticalBundles.has(key)) {
      savedData.fanaticalBundles.push(key);
      knownFanaticalBundles.add(key);
      changed = true;
    }
  }

  for (const key of DEFAULT_EPIC_KEYS) {
    if (!savedData.epicGames.includes(key)) {
      savedData.epicGames.push(key);
      changed = true;
    }
  }

  if (!savedData.epicMobileLinks || typeof savedData.epicMobileLinks !== "object" || Array.isArray(savedData.epicMobileLinks)) {
    savedData.epicMobileLinks = {};
    changed = true;
  }
  for (const [key, links] of Object.entries(DEFAULT_EPIC_MOBILE_LINKS)) {
    if (!savedData.epicMobileLinks[key]) {
      savedData.epicMobileLinks[key] = { ...links };
      changed = true;
    }
  }

  if (!Array.isArray(savedData.indiegalaBundles)) {
    savedData.indiegalaBundles = [];
    changed = true;
  }
  for (const url of DEFAULT_INDIEGALA_BUNDLE_URLS) {
    if (!savedData.indiegalaBundles.includes(url)) {
      savedData.indiegalaBundles.push(url);
      changed = true;
    }
  }

  if (!Array.isArray(savedData.freeDeals)) {
    savedData.freeDeals = [];
    changed = true;
  }
  for (const id of DEFAULT_FREE_DEAL_IDS) {
    if (!savedData.freeDeals.includes(id)) {
      savedData.freeDeals.push(id);
      changed = true;
    }
  }

  const ignoredRewards = savedData.kickDropIgnoredRewards;
  const chatEmoteNames = new Set(DEFAULT_KICK_DROP_REWARD_TYPE_OVERRIDES.map(item =>
    `${item.campaignId}:${item.name.toLowerCase()}`
  ));
  const filteredIgnoredRewards = ignoredRewards.filter(item =>
    !chatEmoteNames.has(`${item?.campaignId || ""}:${String(item?.name || "").trim().toLowerCase()}`)
  );
  if (filteredIgnoredRewards.length !== ignoredRewards.length) {
    savedData.kickDropIgnoredRewards = filteredIgnoredRewards;
    changed = true;
  }
  const ignoredRewardsAfterMigration = savedData.kickDropIgnoredRewards;
  const ignoredKeys = new Set(ignoredRewardsAfterMigration.map(item =>
    `${item?.campaignId || ""}:${String(item?.name || "").trim().toLowerCase()}`
  ));
  for (const item of DEFAULT_KICK_DROP_IGNORED_REWARDS) {
    const key = `${item.campaignId}:${item.name.toLowerCase()}`;
    if (!ignoredKeys.has(key)) {
      ignoredRewardsAfterMigration.push(item);
      ignoredKeys.add(key);
      changed = true;
    }
  }

  if (!Array.isArray(savedData.kickDropRewardTypeOverrides)) {
    savedData.kickDropRewardTypeOverrides = [];
    changed = true;
  }
  const overrideKeys = new Set(savedData.kickDropRewardTypeOverrides.map(item =>
    `${item?.campaignId || ""}:${String(item?.name || "").trim().toLowerCase()}`
  ));
  for (const item of DEFAULT_KICK_DROP_REWARD_TYPE_OVERRIDES) {
    const key = `${item.campaignId}:${item.name.toLowerCase()}`;
    if (!overrideKeys.has(key)) {
      savedData.kickDropRewardTypeOverrides.push(item);
      overrideKeys.add(key);
      changed = true;
    }
  }

  if (!Array.isArray(savedData.kickDropRenewalBaselines)) {
    savedData.kickDropRenewalBaselines = [];
    changed = true;
  }
  const renewalBaselineKeys = new Set(savedData.kickDropRenewalBaselines.map(item =>
    `${item?.campaignId || ""}:${item?.currentEndAt || ""}`
  ));
  for (const item of DEFAULT_KICK_DROP_RENEWAL_BASELINES) {
    const key = `${item.campaignId}:${item.currentEndAt}`;
    if (!renewalBaselineKeys.has(key)) {
      savedData.kickDropRenewalBaselines.push(item);
      renewalBaselineKeys.add(key);
      changed = true;
    }
  }

  for (const state of Object.values(savedData.kickDropRewardStates || {})) {
    const reward = state?.reward;
    const baseline = savedData.kickDropRenewalBaselines.find(item =>
      item?.campaignId === reward?.campaignId && item?.currentEndAt === reward?.campaignEnd
    )?.previousEndAt;
    if (baseline && !state.renewalBaselineEndAt && !state.lastRenewalNotifiedEndAt) {
      state.renewalBaselineEndAt = baseline;
      changed = true;
    }
  }

  return changed;
}

function loadData() {
  if (fs.existsSync(DATA_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(DATA_PATH, "utf8"));

      savedData =
        parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? parsed
          : {};
    } catch {
      console.log("data.json is damaged - resetting state");

      savedData = {};
    }
  }

  if (ensureDataShape()) {
    saveData();
  }
}

function saveData() {
  try {
    const dir = path.dirname(DATA_PATH);

    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, {
        recursive: true
      });
    }

    const tempPath = `${DATA_PATH}.tmp`;
    const json = JSON.stringify(savedData, null, 2);

    fs.writeFileSync(tempPath, json);
    fs.renameSync(tempPath, DATA_PATH);
  } catch (err) {
    console.log("saveData error:", err.message);
  }
}

// ==========================
// STORES
// ==========================

const STORES = [
  {
    // Run the official Epic promotions feed first. The Railway scan worker
    // has a runtime watchdog, so time-sensitive giveaways must not sit behind
    // slower bundle scrapers and risk being skipped on a long scan.
    name: "Epic",
    modulePath: "./stores/epic"
  },
  {
    name: "Humble",
    modulePath: "./stores/humble"
  },
  {
    name: "Fanatical",
    modulePath: "./stores/fanatical"
  },
  {
    name: "Fanatical Free",
    modulePath: "./stores/fanaticalFree"
  },
  {
    name: "IndieGala",
    modulePath: "./stores/indiegala"
  },
  {
    name: "Digiphile",
    modulePath: "./stores/digiphile"
  },
  {
    name: "GMG",
    modulePath: "./stores/gmg"
  },
  {
    name: "FreeDeals",
    modulePath: "./stores/freeDeals"
  },
  {
    name: "GOG",
    modulePath: "./stores/gog"
  },
  {
    // Steam is a slower HTML-based check; keep bundle and giveaway sources
    // ahead of it so they are reached early in a bounded Railway scan.
    name: "Steam",
    modulePath: "./stores/steam"
  },
  {
    name: "Twitch Badges",
    modulePath: "./twitch-badges"
  },
  {
    name: "Kick Badges",
    modulePath: "./kick-badges"
  },
];

// ==========================
// RUN CHECKS
// ==========================

const loadedStores = new Map();

function loadStoreCheck(store) {
  if (loadedStores.has(store.modulePath)) {
    return loadedStores.get(store.modulePath);
  }

  const resolved = require.resolve(store.modulePath);
  const storeModule = require(resolved);
  const check = storeModule.check || storeModule;

  if (typeof check !== "function") {
    throw new Error(`${store.name} does not export check()`);
  }

  const loaded = { check, resolved };
  loadedStores.set(store.modulePath, loaded);

  return loaded;
}

function getStoreIntervalLeft(store) {
  if (!store.minIntervalMs || store.minIntervalMs <= 0) {
    return 0;
  }

  const lastRuns = savedData.runtime?.lastStoreRunAt || {};
  const lastRunAt = Number(lastRuns[store.name] || 0);

  if (!lastRunAt) {
    return 0;
  }

  return Math.max(store.minIntervalMs - (Date.now() - lastRunAt), 0);
}

function markStoreRun(store) {
  if (!store.minIntervalMs || store.minIntervalMs <= 0) {
    return;
  }

  savedData.runtime ??= {};
  savedData.runtime.lastStoreRunAt ??= {};
  savedData.runtime.lastStoreRunAt[store.name] = Date.now();

  saveData();
}

function getStoreScanOrder() {
  const [priorityStore, ...remainingStores] = STORES;
  if (!priorityStore || !remainingStores.length) return STORES;

  const savedCursor = Number(savedData.runtime?.storeScanCursor || 0);
  const cursor = Number.isInteger(savedCursor)
    ? ((savedCursor % remainingStores.length) + remainingStores.length) % remainingStores.length
    : 0;

  return [
    priorityStore,
    ...remainingStores.slice(cursor),
    ...remainingStores.slice(0, cursor)
  ];
}

function getStoreStateCounts(storeName) {
  const keys = STORE_STATE_KEYS[storeName] || [];
  return Object.fromEntries(keys.map(key => {
    const value = savedData[key];
    const count = Array.isArray(value)
      ? value.length
      : value && typeof value === "object"
        ? Object.keys(value).length
        : Number.isFinite(Number(value))
          ? Number(value)
          : 0;
    return [key, count];
  }));
}

function recordStoreScan(store, startedAt, status) {
  savedData.runtime ??= {};
  const history = Array.isArray(savedData.runtime.storeScanHistory)
    ? savedData.runtime.storeScanHistory
    : [];
  const stateCounts = getStoreStateCounts(store.name);
  const previous = [...history].reverse().find(entry => entry.store === store.name);
  const delta = Object.fromEntries(Object.entries(stateCounts).map(([key, count]) => [
    key,
    count - Number(previous?.stateCounts?.[key] || 0)
  ]));
  const entry = {
    store: store.name,
    startedAt: new Date(startedAt).toISOString(),
    durationMs: Date.now() - startedAt,
    status,
    stateCounts
  };
  history.push(entry);
  savedData.runtime.storeScanHistory = history.slice(-100);
  saveData();
}

async function runStoreWithTimeout(store) {
  const controller =
    typeof AbortController !== "undefined" ? new AbortController() : null;

  let timeoutId = null;
  let timedOut = false;
  let resolved = null;

  const task = Promise.resolve().then(() => {
    const loaded = loadStoreCheck(store);
    resolved = loaded.resolved;

    return loaded.check(
      client,
      savedData,
      saveData,
      controller ? { signal: controller.signal } : undefined
    );
  });

  activeStoreTasks.add(task);

  task.then(
    () => {
      if (timedOut) {
        console.log(`${store.name}: late task finished`);
      }
    },
    err => {
      if (timedOut) {
        console.log(`${store.name}: late error after timeout: ${err.message}`);
      }
    }
  ).finally(() => {
    activeStoreTasks.delete(task);
  });

  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      timedOut = true;
      lastStoreTimeoutAt = Date.now();

      if (controller) {
        controller.abort();
      }

      reject(new Error(`Store timeout after ${STORE_TIMEOUT / 1000}s`));
    }, STORE_TIMEOUT);
  });

  try {
    await Promise.race([task, timeout]);
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }

    if (!timedOut) {
      activeStoreTasks.delete(task);
    }
  }

  return {
    resolved,
    timedOut
  };
}

async function runChecks() {
  if (isShuttingDown) {
    return;
  }

  if (isSleepMode()) {
    console.log(`Sleep mode (${getTime()})`);
    await memoryCleanup("sleep mode");
    return;
  }

  if (isRunning) {
    console.log("Previous scan is still running");
    return;
  }

  if (activeStoreTasks.size > 0) {
    console.log(`Waiting for late store tasks: ${activeStoreTasks.size}`);

    if (
      EXIT_ON_STORE_TIMEOUT &&
      lastStoreTimeoutAt > 0 &&
      Date.now() - lastStoreTimeoutAt > STORE_TIMEOUT
    ) {
      gracefulExit(1, "stuck store task");
    }

    return;
  }

  isRunning = true;

  const startedAt = Date.now();

  try {
    console.log(`\nSTART scan - ${getTime()}`);
    logMemory("start");

    const scanOrder = getStoreScanOrder();
    console.log(`Store order: ${scanOrder.map(store => store.name).join(" → ")}`);

    for (const store of scanOrder) {
      const originalIndex = STORES.indexOf(store);
      if (originalIndex > 0) {
        // If Railway's six-minute worker watchdog stops this scan, resume
        // after the last attempted source next cycle instead of repeatedly
        // starting at the same slow source and starving everything after it.
        savedData.runtime ??= {};
        savedData.runtime.storeScanCursor = originalIndex % (STORES.length - 1);
        saveData();
      }

      const intervalLeft = getStoreIntervalLeft(store);

      if (intervalLeft > 0) {
        console.log(
          `${store.name}: skipped, next run in ${Math.ceil(
            intervalLeft / 60000
          )} min`
        );

        continue;
      }

      const storeStart = Date.now();
      let storeTimedOut = false;
      let storeStatus = "completed";

      try {
        await runStoreWithTimeout(store);
        markStoreRun(store);
      } catch (err) {
        storeTimedOut = err.message.startsWith("Store timeout");
        storeStatus = storeTimedOut ? "timeout" : "error";

        console.log(`${store.name}: ${err.message}`);
      }

      const duration = ((Date.now() - storeStart) / 1000).toFixed(1);

      console.log(`${store.name}: ${duration}s`);
      recordStoreScan(store, storeStart, storeStatus);

      await runGcPasses(1);

      if (storeTimedOut) {
        console.log(
          `${store.name}: stopping this scan to avoid stacking background tasks`
        );

        if (EXIT_ON_STORE_TIMEOUT) {
          gracefulExit(1, `${store.name} timeout`);
        }

        break;
      }

      await sleep(STORE_DELAY);
    }

    const total = ((Date.now() - startedAt) / 1000).toFixed(1);
    const ramBeforeFlush = getMemoryMb();

    console.log(`Scan finished (${total}s | ${ramBeforeFlush.rss} MB before flush)`);

    const ramAfterFlush = await memoryFlush("post-scan", {
      gcRuns: POST_SCAN_GC_RUNS,
      killChrome: true
    });
    const containerAfterFlush = getContainerMemoryMb();
    const memoryForRestart = Math.max(
      ramAfterFlush.rss,
      containerAfterFlush || 0
    );

    if (RESTART_AFTER_SCAN) {
      console.log("Restart after scan enabled - restarting process for Railway");

      markMemoryRestart("restart after scan", ramAfterFlush);
      gracefulExit(1, "restart after scan");

      return;
    }

    if (POST_SCAN_RESTART_MB > 0 && memoryForRestart >= POST_SCAN_RESTART_MB) {
      const message =
        `Memory still above ${POST_SCAN_RESTART_MB} MB after flush ` +
        `(rss=${ramAfterFlush.rss} MB, container=${
          containerAfterFlush ?? "unknown"
        } MB)`;

      if (!PROCESS_RESTART_ENABLED) {
        console.log(`${message} - restart disabled, keeping bot online`);
        return;
      }

      console.log(`${message} - restarting process for Railway`);

      markMemoryRestart("post-scan memory limit", ramAfterFlush);
      gracefulExit(1, "post-scan memory limit");
    }
  } finally {
    isRunning = false;
  }
}

// ==========================
// WORKER SCHEDULER
// ==========================

function clearParentScanTimer() {
  if (parentScanTimer) {
    clearTimeout(parentScanTimer);
    parentScanTimer = null;
  }
}

function killScanWorkerProcess(reason) {
  if (!scanWorkerProcess || scanWorkerProcess.killed) {
    return;
  }

  console.log(`Parent: killing scan worker (${reason})`);

  if (process.platform !== "win32" && scanWorkerProcess.pid) {
    try {
      process.kill(-scanWorkerProcess.pid, "SIGKILL");
      return;
    } catch {}
  }

  try {
    scanWorkerProcess.kill("SIGKILL");
  } catch {}
}

function scheduleNextParentScan(delayMs) {
  if (isShuttingDown) {
    return;
  }

  clearParentScanTimer();

  const normalDelay = Math.max(delayMs, 1000);
  const oneTimeDelay = getOneTimeScanDelayMs();
  const safeDelay = Math.max(Math.min(normalDelay, oneTimeDelay), 0);
  const oneTimeTrigger = oneTimeDelay <= normalDelay;
  const minutes = Math.ceil(safeDelay / 1000 / 60);

  console.log(`Parent: next worker scan in ${minutes} min`);

  parentScanTimer = setTimeout(() => {
    parentScanTimer = null;
    if (oneTimeTrigger && markOneTimeScanTriggered()) oneTimeScanPending = true;
    runParentScanCycle();
  }, safeDelay);
}

function runParentScanCycle() {
  if (isShuttingDown) {
    return;
  }

  if (isSleepMode()) {
    console.log(`Parent: sleep mode (${getTime()})`);

    memoryCleanup("parent sleep mode").finally(() => {
      scheduleNextParentScan(msUntilWakeModeEnds());
    });

    return;
  }

  if (scanWorkerProcess) {
    console.log("Parent: previous scan worker is still running");
    scheduleNextParentScan(oneTimeScanPending ? 1000 : Math.min(CHECK_INTERVAL, 5 * 60 * 1000));
    return;
  }

  console.log(`\nParent: starting scan worker - ${getTime()}`);
  oneTimeScanPending = false;
  logMemory("parent before worker");

  const child = fork(__filename, [], {
    env: {
      ...process.env,
      SCAN_WORKER: "1"
    },
    execArgv: process.execArgv,
    detached: process.platform !== "win32",
    stdio: ["ignore", "inherit", "inherit", "ipc"]
  });

  scanWorkerProcess = child;

  const workerWatchdog = setTimeout(() => {
    killScanWorkerProcess(
      `runtime exceeded ${Math.round(SCAN_WORKER_MAX_RUNTIME_MS / 1000)}s`
    );
  }, SCAN_WORKER_MAX_RUNTIME_MS);

  child.on("error", err => {
    console.log("Parent: scan worker error:", err.message);
  });

  child.on("exit", (code, signal) => {
    clearTimeout(workerWatchdog);
    scanWorkerProcess = null;

    console.log(
      `Parent: scan worker finished (code=${code ?? "null"}, signal=${
        signal ?? "null"
      })`
    );

    memoryCleanup("parent post-worker").finally(() => {
      logMemory("parent after worker");
      scheduleNextParentScan(msUntilNextScanWindow());
    });
  });
}

function startParentScheduler() {
  if (parentSchedulerStarted) {
    console.log("Parent scheduler already running");
    return;
  }

  parentSchedulerStarted = true;

  console.log("Parent scheduler mode enabled");
  console.log(`Data path will be used by scan workers: ${DATA_PATH}`);

  if (!global.gc) {
    console.log("GC unavailable. For Railway use start: node --expose-gc index.js");
    gcNoticeShown = true;
  }

  runParentScanCycle();

  cleanupTimer = setInterval(() => {
    memoryCleanup("parent interval");
  }, CLEANUP_INTERVAL);

  console.log("Parent scheduler started");
}

// ==========================
// READY
// ==========================

client.once("clientReady", async () => {
  console.log(`Logged in as ${client.user.tag}`);
  console.log(`Build commit: ${process.env.RAILWAY_GIT_COMMIT_SHA || "unknown"}`);

  loadData();

  console.log(`Data path: ${DATA_PATH}`);

  if (SCAN_WORKER_MODE) {
    console.log("Scan worker mode enabled");

    if (!global.gc) {
      console.log("GC unavailable. For Railway use start: node --expose-gc index.js");
      gcNoticeShown = true;
    }

    try {
      await runChecks();
      await memoryFlush("worker final", {
        gcRuns: POST_SCAN_GC_RUNS,
        killChrome: true
      });
    } finally {
      gracefulExit(0, "scan worker finished");
    }

    return;
  }

  if (USE_SCAN_WORKER) {
    startParentScheduler();
    return;
  }

  scheduleDailyRestart();

  if (!global.gc) {
    console.log("GC unavailable. For Railway use start: node --expose-gc index.js");
    gcNoticeShown = true;
  }

  let firstDelay = msUntilNextScanWindow();
  const restartCooldownLeft = getMemoryRestartCooldownLeft();

  if (isSleepMode()) {
    firstDelay = msUntilWakeModeEnds();
  } else if (shouldSkipFirstRunAfterMemoryRestart()) {
    firstDelay = isSleepMode()
      ? msUntilWakeModeEnds()
      : Math.max(restartCooldownLeft, CHECK_INTERVAL);

    console.log(
      `Recent memory restart detected - skipping immediate first scan for ${Math.ceil(
        firstDelay / 60000
      )} min cooldown`
    );
  } else {
    await runChecks();
  }

  scheduleNextRun(firstDelay);

  cleanupTimer = setInterval(() => {
    if (!isRunning) {
      memoryCleanup("interval");
    }
  }, CLEANUP_INTERVAL);

  console.log("Scan interval set");
});

// ==========================
// ERROR HANDLING
// ==========================

process.on("unhandledRejection", err => {
  console.error("Unhandled promise rejection:", err);
});

process.on("uncaughtException", err => {
  console.error("Uncaught exception:", err);
  gracefulExit(1, "uncaught exception");
});

process.on("SIGINT", () => {
  gracefulExit(0, "SIGINT");
});

process.on("SIGTERM", () => {
  gracefulExit(0, "SIGTERM");
});

// ==========================
// LOGIN
// ==========================

client.login(process.env.TOKEN);
