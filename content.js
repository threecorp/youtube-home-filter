"use strict";

(() => {
  // Default settings
  const DEFAULT_SETTINGS = {
    globalEnabled: true,
    viewCountEnabled: false,
    viewCountMin: 0,
    viewCountMax: 0, // 0 = unlimited
    publishDateEnabled: false,
    publishDateMaxDays: 0, // 0 = unlimited
    filterMode: "or", // "or" = must pass ALL, "and" = pass ANY
  };

  let settings = { ...DEFAULT_SETTINGS };

  // ─── DOM Lookup ───────────────────────────────────────────────────
  // YouTube renames its classes and reshuffles the markup regularly, so a
  // video's metadata is located by a name compared without its naming
  // convention, and then read by what the text says, not by which class or
  // row holds it.

  const VIDEO_CARD = "ytd-rich-item-renderer";

  // Names of the element that wraps channel, view count and publish date.
  const METADATA_CONTAINERS = [
    "yt-content-metadata-view-model", // home page, sidebar
    "metadata-line", // legacy layout
  ].map(normalizeName);

  /**
   * Drop separators and case, so every naming convention compares equal:
   * "foo-bar__baz", "fooBarBaz", "FooBarBaz", "foo_bar_baz", "FOO_BAR_BAZ",
   * "Foo-Bar-Baz" ... → "foobarbaz"
   */
  function normalizeName(name) {
    return name.replace(/[^a-z0-9]/gi, "").toLowerCase();
  }

  /**
   * Find the metadata container by tag name, id or class, in any naming
   * convention and with any prefix or suffix (modifier, CSS Modules hash).
   */
  function findMetadataContainer(card) {
    for (const el of card.querySelectorAll("*")) {
      const names = [el.localName, el.id, ...el.classList].map(normalizeName);
      if (names.some((n) => METADATA_CONTAINERS.some((c) => n.includes(c)))) {
        return el;
      }
    }
    return null;
  }

  /**
   * List the texts under root in document order as { text, label }.
   * label is the aria-label that spells the text out, e.g. "4,910回視聴"
   * for "4910", or the text itself when there is none.
   */
  function collectTexts(root) {
    const parts = [];
    for (const el of root.querySelectorAll("*")) {
      const text = [...el.childNodes]
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.data)
        .join("")
        .trim();
      if (!/[\p{L}\p{N}]/u.test(text)) continue; // blank or delimiter

      // The label may sit on a wrapper, as long as it wraps only this text
      let labelled = el;
      while (
        !labelled.hasAttribute("aria-label") &&
        labelled.parentElement !== root &&
        labelled.parentElement.textContent.trim() === text
      ) {
        labelled = labelled.parentElement;
      }
      parts.push({ text, label: labelled.getAttribute("aria-label") || text });
    }
    return parts;
  }

  // ─── Home Page Detection ──────────────────────────────────────────

  function isHomePage() {
    return location.pathname === "/";
  }

  function activateFilter() {
    document.documentElement.classList.add("yt-filter-active");
  }

  function deactivateFilter() {
    document.documentElement.classList.remove("yt-filter-active");
    // Remove all filter marks so videos display normally
    document.querySelectorAll("[data-yt-filtered]").forEach((el) => {
      el.removeAttribute("data-yt-filtered");
    });
  }

  // ─── View Count Parsing ───────────────────────────────────────────

  const VIEW_COUNT_MULTIPLIERS = {
    k: 1_000,
    thousand: 1_000,
    m: 1_000_000,
    million: 1_000_000,
    b: 1_000_000_000,
    billion: 1_000_000_000,
    "\u4E07": 10_000, // 万
    "\u5104": 100_000_000, // 億
  };

  const VIEW_COUNT_NUMBER =
    "^([\\d,.]+)\\s*(thousand|million|billion|[KMB]|[\u4E07\u5104])?\\s*";

  // "1.2M views", "1.2 million views", "123 views", "100万 回視聴", "123回視聴"
  const VIEW_COUNT_WITH_UNIT = new RegExp(VIEW_COUNT_NUMBER + "(?:views?\\b|回)", "i");

  // "4910", "6.5万", "1.2M": the unit is an icon or is left out
  const VIEW_COUNT_BARE = new RegExp(VIEW_COUNT_NUMBER + "$", "i");

  /**
   * Parse view count string to a number, or null if it is not a view count.
   */
  function parseViewCount(text) {
    if (!text) return null;
    const trimmed = text.trim();
    const match =
      trimmed.match(VIEW_COUNT_WITH_UNIT) || trimmed.match(VIEW_COUNT_BARE);
    if (!match) return null;

    const num = parseFloat(match[1].replace(/,/g, ""));
    if (Number.isNaN(num)) return null;
    const multiplier = match[2]
      ? VIEW_COUNT_MULTIPLIERS[match[2].toLowerCase()]
      : 1;
    return Math.round(num * multiplier);
  }

  // ─── Publish Date Parsing ─────────────────────────────────────────

  const TIME_UNITS_EN = {
    second: 1 / 86400,
    minute: 1 / 1440,
    hour: 1 / 24,
    day: 1,
    week: 7,
    month: 30,
    year: 365,
  };

  const TIME_UNITS_JP = {
    "\u79D2": 1 / 86400, // 秒
    "\u5206": 1 / 1440, // 分
    "\u6642\u9593": 1 / 24, // 時間
    "\u65E5": 1, // 日
    "\u9031\u9593": 7, // 週間
    "\u304B\u6708": 30, // か月
    "\u30F6\u6708": 30, // ヶ月
    "\u5E74": 365, // 年
  };

  /**
   * Parse relative date string to number of days ago.
   * Supports: "6 years ago", "3 months ago", "2 days ago",
   *           "6年前", "3か月前", "2日前"
   */
  function parsePublishDate(text) {
    if (!text) return null;
    const trimmed = text.trim();

    // English: "6 years ago", "3 months ago", "Streamed 1 year ago"
    const enMatch = trimmed.match(
      /(\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago/i
    );
    if (enMatch) {
      const num = parseInt(enMatch[1], 10);
      const unit = enMatch[2].toLowerCase();
      return Math.round(num * (TIME_UNITS_EN[unit] || 1));
    }

    // Japanese: "6年前", "3か月前", "2日前", "5時間前"
    const jpMatch = trimmed.match(
      /(\d+)\s*(秒|分|時間|日|週間|か月|ヶ月|年)\s*前/
    );
    if (jpMatch) {
      const num = parseInt(jpMatch[1], 10);
      const unit = jpMatch[2];
      return Math.round(num * (TIME_UNITS_JP[unit] || 1));
    }

    return null;
  }

  // ─── Metadata Extraction ──────────────────────────────────────────

  const isPublishDate = (text) => parsePublishDate(text) !== null;
  const isViewCountWithUnit = (text) => VIEW_COUNT_WITH_UNIT.test(text);
  const isBareViewCount = (text) => VIEW_COUNT_BARE.test(text);

  /**
   * Return the label or else the visible text, whichever matches, or null.
   */
  function matchPart({ text, label }, matches) {
    return [label, text].find(matches) ?? null;
  }

  /**
   * Read the view count and the publish date from the texts under root.
   * Either one is null when it is not there.
   */
  function readMetadata(root) {
    const parts = collectTexts(root);

    // The date comes last; a title or channel name may also look like one
    const dateIndex = parts.findLastIndex((part) => matchPart(part, isPublishDate));
    if (dateIndex === -1) return { viewCountText: null, publishDateText: null };

    // The view count is the closest one before the date
    let viewCountText = null;
    for (let i = dateIndex - 1; i >= 0 && viewCountText === null; i--) {
      viewCountText = matchPart(parts[i], isViewCountWithUnit);
      // A bare number counts only right before the date, and never in first
      // place: that is the channel name, which can be a number too
      if (viewCountText === null && i === dateIndex - 1 && i > 0) {
        viewCountText = matchPart(parts[i], isBareViewCount);
      }
    }
    return {
      viewCountText,
      publishDateText: matchPart(parts[dateIndex], isPublishDate),
    };
  }

  /**
   * Extract view count and publish date text from a video element.
   * Returns { viewCountText, publishDateText }, or null when there is nothing
   * to evaluate (playlist, live stream, Short, ad, not rendered yet).
   */
  function extractMetadata(element) {
    const container = findMetadataContainer(element);
    if (container) {
      const metadata = readMetadata(container);
      if (metadata.publishDateText) return metadata;
    }

    // No usable container: read the whole card, but ask for both values, since
    // a title alone can look like a date ("10年前の話")
    const metadata = readMetadata(element);
    return metadata.viewCountText ? metadata : null;
  }

  // ─── Filtering Logic ──────────────────────────────────────────────

  /**
   * Check if video passes the view count filter.
   * Returns null if filter is disabled or can't be evaluated.
   */
  function passesViewCountFilter(metadata) {
    if (!settings.viewCountEnabled) return null;
    // No thresholds set = filter not meaningful
    if (settings.viewCountMin <= 0 && settings.viewCountMax <= 0) return null;
    const viewCount = parseViewCount(metadata.viewCountText);
    if (viewCount === null) return null;
    if (settings.viewCountMin > 0 && viewCount < settings.viewCountMin) return false;
    if (settings.viewCountMax > 0 && viewCount > settings.viewCountMax) return false;
    return true;
  }

  /**
   * Check if video passes the publish date filter.
   * Returns null if filter is disabled or can't be evaluated.
   */
  function passesPublishDateFilter(metadata) {
    if (!settings.publishDateEnabled) return null;
    // No threshold set = filter not meaningful
    if (settings.publishDateMaxDays <= 0) return null;
    const daysAgo = parsePublishDate(metadata.publishDateText);
    if (daysAgo === null) return null;
    if (daysAgo > settings.publishDateMaxDays) return false;
    return true;
  }

  /**
   * Determine if a video should be shown based on current settings.
   * OR mode: show if ANY enabled filter passes (e.g. high views OR recent).
   * AND mode: show only if ALL enabled filters pass (e.g. high views AND recent).
   */
  function shouldShowVideo(metadata) {
    if (!settings.globalEnabled) return true; // Global off -> show all
    if (!metadata) return true; // Can't parse -> show

    const results = [
      passesViewCountFilter(metadata),
      passesPublishDateFilter(metadata),
    ];

    // Only consider filters that returned a boolean (not null)
    const active = results.filter((r) => r !== null);
    if (active.length === 0) return true; // No active filters -> show

    if (settings.filterMode === "or") {
      // OR: hide if ANY filter fails (= must pass ALL to show)
      return active.every((r) => r === true);
    }
    // AND: hide only if ALL filters fail (= pass ANY to show)
    return active.some((r) => r === true);
  }

  /**
   * Filter a single video element.
   */
  function filterElement(element) {
    const metadata = extractMetadata(element);
    const show = shouldShowVideo(metadata);
    element.setAttribute("data-yt-filtered", show ? "show" : "hide");
  }

  /**
   * Filter all video elements on the page.
   */
  function filterAllVideos() {
    if (!isHomePage()) return;
    const elements = document.querySelectorAll(VIDEO_CARD);
    elements.forEach(filterElement);
  }

  /**
   * Re-filter: remove existing marks and re-apply.
   */
  function refilterAll() {
    if (!isHomePage()) {
      deactivateFilter();
      return;
    }
    activateFilter();
    const elements = document.querySelectorAll(VIDEO_CARD);
    elements.forEach((el) => {
      el.removeAttribute("data-yt-filtered");
      filterElement(el);
    });
  }

  // ─── MutationObserver ─────────────────────────────────────────────

  function handleMutations(mutations) {
    if (!isHomePage()) return;
    const cards = new Set();
    for (const { target, addedNodes } of mutations) {
      // Content rendered late into a card, or a card reused for another video
      const parent =
        target.nodeType === Node.ELEMENT_NODE ? target : target.parentElement;
      const card = parent?.closest(VIDEO_CARD);
      if (card) cards.add(card);

      for (const node of addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        if (node.matches(VIDEO_CARD)) cards.add(node);
        node.querySelectorAll(VIDEO_CARD).forEach((el) => cards.add(el));
      }
    }
    cards.forEach(filterElement);
  }

  const observer = new MutationObserver(handleMutations);

  function startObserver() {
    observer.observe(document.body, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  }

  // ─── SPA Navigation Handling ──────────────────────────────────────

  document.addEventListener("yt-navigate-finish", () => {
    refilterAll();
  });

  document.addEventListener("yt-page-data-updated", () => {
    refilterAll();
  });

  // ─── Settings Management ──────────────────────────────────────────

  function loadSettings() {
    return new Promise((resolve) => {
      chrome.storage.sync.get(DEFAULT_SETTINGS, (result) => {
        settings = { ...DEFAULT_SETTINGS, ...result };
        resolve(settings);
      });
    });
  }

  // Listen for settings changes from popup
  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === "settingsUpdated") {
      settings = { ...DEFAULT_SETTINGS, ...message.settings };
      refilterAll();
    }
  });

  // Also listen for storage changes (covers cross-tab sync)
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync") return;
    for (const [key, { newValue }] of Object.entries(changes)) {
      if (key in settings) {
        settings[key] = newValue;
      }
    }
    refilterAll();
  });

  // ─── Initialization ───────────────────────────────────────────────

  async function init() {
    await loadSettings();
    if (isHomePage()) {
      activateFilter();
      filterAllVideos();
    }
    startObserver();
  }

  if (document.body) {
    init();
  } else {
    document.addEventListener("DOMContentLoaded", init);
  }
})();
