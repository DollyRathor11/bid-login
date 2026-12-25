(() => {
  const BID_PATTERN = /GEM\s*\/\s*\d{4}\s*\/\s*[A-Z]+\s*\/\s*\d+/i;
  let syncing = false;
  let stopRequested = false;
  let pauseRequested = false;
  let activeScanType = "";
  let disqualifiedPending = [];
  // The disqualified scan's walk over the seller list also serves the
  // Clarification scan ("clarification"), which reads Clarification History,
  // and the Counter Offer scan ("counteroffer"), which reads Online Price Match.
  // "combined" reads both the disqualification and the Clarification History
  // of every bid in one walk over the list.
  let disqualifiedScanMode = "disqualified";
  const LIST_SCAN_MODES = new Set(["disqualified", "clarification", "counteroffer", "combined"]);
  const listScanMode = (value) => (LIST_SCAN_MODES.has(value) ? value : "disqualified");
  const LIST_SCAN_PREFIX = { clarification: "[Clarification]", counteroffer: "[Counter Offer]", combined: "[Disqualified + Clarification]" };
  // In a combined scan, the halves ("d:<bid>", "c:<bid>") already saved, so a
  // retry or an automatic reload does not read or save them again.
  let listScanPartsDone = new Set();
  // Where a running Bid To Be Participated scan would continue; reported with
  // every progress update so Retry Scan can restart from that page.
  let opportunityRetryState = null;
  let lastGemRemoteActionAt = 0;
  let gemBackoffMs = 0;

  const text = (node) => String(node?.innerText || node?.textContent || "").replace(/\s+/g, " ").trim();
  const sleep = (ms) => new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    setTimeout(finish, ms);
    // The scan runs in a background tab, where Chrome throttles chained timers
    // to roughly one wake-up per minute. Every Date.now()-based wait loop then
    // gets one or two polls before its deadline and falsely reports that GeM
    // stopped rendering. Let the (unthrottled) service worker wake us instead.
    if (document.visibilityState !== "hidden" || ms < 100) return;
    try {
      chrome.runtime.sendMessage({ type: "GEM_SYNC_WAKE", ms }, () => {
        void chrome.runtime.lastError;
        finish();
      });
    } catch {
      // Extension was reloaded; the plain timer above still resolves.
    }
  });
  const normalizeBidNo = (value) => String(value || "").replace(/\s+/g, "").toUpperCase();
  const isOriginalBidNo = (value) => /\/B\//.test(normalizeBidNo(value));
  const originalBidNumbers = (value) => [...new Set(
    (String(value || "").match(new RegExp(BID_PATTERN.source, "gi")) || [])
      .map(normalizeBidNo)
      .filter(isOriginalBidNo),
  )];
  const GEM_REMOTE_ACTION_INTERVAL_MS = 2500;
  const GEM_BACKOFF_START_MS = 4000;
  const GEM_BACKOFF_MAX_MS = 30000;
  const GEM_TRANSIENT_ERROR_PATTERN = /something\s+went\s+wrong\s*,?\s*please\s+try\s+again\s+after\s+some\s+time|internal\s+server\s+error|service\s+temporarily\s+unavailable/i;

  function stopIfRequested() {
    if (!stopRequested) return;
    const error = new Error("GeM bid sync stopped by user.");
    error.code = "GEM_SYNC_STOPPED";
    throw error;
  }

  function gemTransientErrorMessage() {
    const pageText = searchableDocuments()
      .map((root) => String(root.body?.innerText || root.body?.textContent || root.textContent || ""))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    return pageText.match(GEM_TRANSIENT_ERROR_PATTERN)?.[0] || "";
  }

  function throwIfGemTransientError() {
    // A GeM result/history request can briefly render this banner while the
    // seller list remains recoverable. It is a page-level retry signal, not a
    // reason to terminate the complete scan.
    return gemTransientErrorMessage();
  }

  async function waitForGemRemoteActionSlot(minimumInterval = GEM_REMOTE_ACTION_INTERVAL_MS) {
    stopIfRequested();
    // GeM's "something went wrong" banner is a rate-limit signal, not just a
    // one-off glitch. Hitting it again at the same fixed cadence just keeps
    // drawing more rejections, so back off exponentially while it persists
    // and reset to the normal cadence the moment it clears.
    if (gemTransientErrorMessage()) {
      gemBackoffMs = Math.min(gemBackoffMs ? gemBackoffMs * 2 : GEM_BACKOFF_START_MS, GEM_BACKOFF_MAX_MS);
      await sleep(gemBackoffMs);
      stopIfRequested();
    } else {
      gemBackoffMs = 0;
    }
    const remaining = minimumInterval - (Date.now() - lastGemRemoteActionAt);
    if (remaining > 0) await sleep(remaining);
    stopIfRequested();
    lastGemRemoteActionAt = Date.now();
  }

  async function waitWhilePaused(context) {
    if (!pauseRequested) return;
    await progress("paused", "GeM bid sync paused by user.", context);
    while (pauseRequested) {
      stopIfRequested();
      await sleep(500);
    }
    stopIfRequested();
    await progress("running", "GeM bid sync resumed.", context);
  }

  function runtimeMessage(message) {
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
          else if (!response?.ok) reject(new Error(response?.error || "Extension request failed."));
          else resolve(response);
        });
      } catch (error) {
        reject(error);
      }
    });
  }

  async function progress(status, message, extra = {}) {
    // The scan only stops at the next bid boundary; until then the current
    // bid's "running" updates must not overwrite the user's pause in the popup.
    if (pauseRequested && status === "running") {
      status = "paused";
      message = `Pausing after the current bid... ${message}`;
    }
    if (activeScanType === "disqualified") {
      if (extra.pending) disqualifiedPending = extra.pending;
      extra = { ...extra, pending: disqualifiedPending, mode: disqualifiedScanMode };
      const prefix = LIST_SCAN_PREFIX[disqualifiedScanMode];
      if (prefix && !message.startsWith(prefix)) message = `${prefix} ${message}`;
    }
    if (activeScanType === "opportunity" && opportunityRetryState) {
      extra = { ...extra, retry: opportunityRetryState() };
    }
    await runtimeMessage({ type: "GEM_BID_SYNC_PROGRESS", scanType: activeScanType, status, message, ...extra });
  }

  function visible(element) {
    if (!element || element.nodeType !== 1) return false;
    const view = element.ownerDocument?.defaultView || window;
    const style = view.getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0;
  }

  function bidCardFor(element) {
    let current = element;
    let best = null;
    while (current?.parentElement) {
      const value = text(current);
      // A GeM result card commonly contains both its original Bid No. (/B/)
      // and its generated RA No. (/R/). They belong to the same card. Counting
      // the RA as another bid made us stop at the tiny Bid/RA label instead of
      // reaching the complete card that contains status and result controls.
      const bidNumbers = originalBidNumbers(value);
      if (bidNumbers.length === 1) {
        let score = 0;
        if (current.matches("tr, article, [role=row], [class*=card], [class*=result], [class*=list-item]")) score += 25;
        if (/technical\s+status|view\s+bid\s+result|disqualified|qualified/i.test(value)) score += 80;
        if (/department|quantity|start\s+date|end\s+date|items?/i.test(value)) score += 30;
        if (current.querySelector("button, [role=button], [ng-click], [data-ng-click]")) score += 15;
        score += Math.min(value.length, 1500) / 100;
        if (!best || score > best.score) best = { node: current, score };
      }
      if (bidNumbers.length > 1) break;
      current = current.parentElement;
    }
    return best?.node || null;
  }

  function searchableDocuments() {
    const roots = [];
    const seen = new Set();
    const addRoot = (root) => {
      if (!root || seen.has(root)) return;
      seen.add(root);
      roots.push(root);
      for (const element of root.querySelectorAll?.("*") || []) {
        if (element.shadowRoot) addRoot(element.shadowRoot);
      }
    };
    addRoot(document);
    for (const frame of document.querySelectorAll("iframe, frame")) {
      try {
        if (frame.contentDocument?.body) addRoot(frame.contentDocument);
      } catch {
        // Cross-origin frames are scanned by their own declared content script.
      }
    }
    return roots;
  }

  function queryAllSearchableRoots(selector) {
    return searchableDocuments().flatMap((root) => [...(root.querySelectorAll?.(selector) || [])]);
  }

  function currentCards() {
    const cards = new Map();
    for (const root of searchableDocuments()) {
      const container = root.body || root;
      const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node) {
        const match = String(node.nodeValue || "").match(BID_PATTERN);
        if (match) {
          const bidNo = normalizeBidNo(match[0]);
          if (!isOriginalBidNo(bidNo)) {
            node = walker.nextNode();
            continue;
          }
          const card = bidCardFor(node.parentElement);
          if (card && visible(card) && !cards.has(bidNo)) cards.set(bidNo, card);
        }
        node = walker.nextNode();
      }

      if (!cards.size && BID_PATTERN.test(text(container))) {
        for (const element of root.querySelectorAll("a, p, span, strong, td, th, li, section, article, div")) {
          const bidNumbers = originalBidNumbers(text(element));
          if (bidNumbers.length !== 1) continue;
          const bidNo = bidNumbers[0];
          if (cards.has(bidNo)) continue;
          const card = bidCardFor(element) || element.closest("tr, article, section, div") || element;
          if (visible(card)) cards.set(bidNo, card);
        }
      }
    }
    return [...cards.entries()].map(([bidNo, card]) => ({ bidNo, card }));
  }

  function bidPageDiagnostics() {
    const roots = searchableDocuments();
    const bodyText = roots.map((root) => text(root.body || root)).join(" ");
    const matches = bodyText.match(new RegExp(BID_PATTERN.source, "gi")) || [];
    return `URL: ${location.href}; rendered bid numbers: ${matches.length}; frames: ${document.querySelectorAll("iframe, frame").length}; DOM roots: ${roots.length}`;
  }

  function valueAfterLabel(raw, labels) {
    for (const label of labels) {
      const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const match = raw.match(new RegExp(`\\b${escaped}\\b\\s*:?\\s*(.+?)(?=\\s{2,}|Bid\/RA|Start Date|End Date|Quantity|Status|$)`, "i"));
      if (match?.[1]) return match[1].trim();
    }
    return "";
  }

  function dateFrom(value) {
    const match = String(value || "").match(/\d{4}[-/]\d{2}[-/]\d{2}(?:\s+\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)?)?|\d{2}[-/]\d{2}[-/]\d{4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)?)?/i);
    if (!match) return "";
    const parts = match[0].match(/^(\d{2,4})[-/](\d{2})[-/](\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?$/i);
    if (!parts) return "";
    const yearFirst = parts[1].length === 4;
    const year = Number(yearFirst ? parts[1] : parts[3]);
    const month = Number(parts[2]);
    const day = Number(yearFirst ? parts[3] : parts[1]);
    let hour = Number(parts[4] || 0);
    const minute = Number(parts[5] || 0);
    const second = Number(parts[6] || 0);
    const meridiem = String(parts[7] || "").toUpperCase();
    if (meridiem === "PM" && hour < 12) hour += 12;
    if (meridiem === "AM" && hour === 12) hour = 0;
    const parsed = new Date(year, month - 1, day, hour, minute, second);
    return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString();
  }

  function isValidDisqualificationDate(value, reference = new Date()) {
    if (!value) return false;
    const parsed = new Date(value);
    return !Number.isNaN(parsed.getTime())
      && parsed.getFullYear() === reference.getFullYear()
      && parsed <= reference;
  }

  function disqualifiedSaveSummary(saved, created, updated, rejected) {
    return `${saved} valid in dashboard (${created} new, ${updated} refreshed); ${rejected} invalid not saved`;
  }

  // apiReasons: { reason: [bid numbers] } from the API's rejections, so the
  // status says why a bid was not saved (e.g. deleted_by_user, already_assigned).
  function opportunitySaveSummary(saved, created, updated, apiRejected, apiReasons = {}) {
    const reasons = Object.entries(apiReasons)
      .map(([reason, bids]) => `${reason} ${bids.length} (${bids.slice(-3).join(", ")})`)
      .join("; ");
    return `${saved} frontend-valid (${created} new, ${updated} refreshed); ${apiRejected} rejected by API${reasons ? ` [${reasons}]` : ""}`;
  }

  // Bid numbers read by the last completed opportunity scan, including bids
  // that were rejected, so a later scan can tell where the new bids end.
  // Renamed when bunch bids started being received, and again for
  // schedule-wise bunches, so bunch bids rejected by earlier scans are read
  // again once. V4: schedule bids first read while the live server still ran
  // the old rules were rejected there; reading them again saves them to it.
  // V5: Scanners (V3) and Wide Format CAD/GIS Plotter Printer bids rejected
  // before they became our products are read again once.
  // V6: GeM renamed High End Desktop Computer to "Advanced Desktops"; bids
  // rejected under the new name before it was matched are read again once.
  // V7: bids rejected for a reason that later changed (end date over 120
  // days, unreadable date or quantity) had become known for good; they are
  // read again once, and such bids are no longer made known.
  const OPPORTUNITY_KNOWN_BIDS_KEY = "gemOpportunityKnownBidsV7";
  // Bids read by the scan in progress. They only become "known" once that
  // scan completes; an interrupted run must not hide the pages it never read.
  const OPPORTUNITY_RUN_BIDS_KEY = "gemOpportunityRunBids";
  // Every bid the current Bid To Be Participated scan did not save, with the
  // reason, for the popup's Copy status. Cleared when a new scan starts.
  const OPPORTUNITY_REJECTED_LOG_KEY = "gemOpportunityRejectedBids";
  const OPPORTUNITY_KNOWN_PAGES_TO_STOP = 2;
  // Scans that stopped before the end, per category set: the page where each
  // stopped and the bids it read. The next scan of those categories reads the
  // new bids at the top, then jumps to that page instead of re-reading.
  const OPPORTUNITY_UNFINISHED_KEY = "gemOpportunityUnfinished";
  const OPPORTUNITY_UNFINISHED_TTL_MS = 7 * 86400000;
  const OPPORTUNITY_KNOWN_BID_TTL_MS = 150 * 86400000;

  async function storedBidMap(key) {
    try {
      const value = (await chrome.storage.local.get(key))[key];
      return value && typeof value === "object" ? value : {};
    } catch {
      return {};
    }
  }

  async function storeBidMap(key, value) {
    try {
      await chrome.storage.local.set({ [key]: value });
    } catch {
      // Losing this only means the next scan reads a few extra pages.
    }
  }

  function isKnownOpportunityPage(cards, knownBids) {
    return cards.length > 0 && cards.every(({ bidNo }) => knownBids[bidNo]);
  }

  // Rejections that can change before the bid ends: the end date comes
  // within 120 days, a corrigendum fixes the dates, a value that could not be
  // read is read next time, the software accepts a renamed product. Such a
  // bid is never added to the known list, so every scan reads it again; it
  // was once missed for good after one such rejection.
  const OPPORTUNITY_RECHECK_REASONS = new Set([
    "date", "over120", "quantity_unread", "detail",
    "invalid_date", "invalid_offer_validity", "unsupported_product",
  ]);

  function mergeKnownBids(knownBids, runBids, now = Date.now(), rejectedLog = {}) {
    const merged = {};
    for (const [bidNo, seenAt] of Object.entries({ ...knownBids, ...runBids })) {
      if (OPPORTUNITY_RECHECK_REASONS.has(rejectedLog[bidNo]?.reason)) continue;
      if (now - Number(seenAt || 0) < OPPORTUNITY_KNOWN_BID_TTL_MS) merged[bidNo] = seenAt;
    }
    return merged;
  }

  // Once a day a scan of each category set reads every page, not stopping at
  // already-read pages: a bid GeM lists below them (published late, or with
  // an older start date) is found within a day. Read bids are still skipped
  // without opening, so only page turns are added.
  const OPPORTUNITY_FULL_SCAN_KEY = "gemOpportunityFullScanAt";
  const OPPORTUNITY_FULL_SCAN_EVERY_MS = 24 * 3600000;

  function fullScanDue(fullScans, key, now = Date.now()) {
    return now - Number(fullScans?.[key] || 0) >= OPPORTUNITY_FULL_SCAN_EVERY_MS;
  }

  // Bids of a rejected log ruled out from a card whose item list was cut
  // short: earlier versions decided those from the card.
  function cardRejectsToReadAgain(rejectedLog) {
    return Object.entries(rejectedLog || {})
      .filter(([, entry]) => entry?.from === "card" && /(?:\.\.\.|…)\s*$/.test(String(entry.items || "")))
      .map(([bidNo]) => bidNo);
  }

  // Full GeM item names, for matching the shortened names on a seller-list
  // card ("Entry and Mid Level Desktop Co...").
  const OPPORTUNITY_CARD_ITEM_NAMES = [
    ["desktop", "entry and mid level desktop computer"],
    ["desktop", "high end desktop computer"],
    ["desktop", "advanced desktops"],
    ["aio", "all in one personal computers"],
    ["workstation", "fixed computer workstation"],
    ["toner", "toner cartridges / ink cartridges"],
    ["printer", "a4 and legal size multifunction printer (mfp)"],
  ];
  const A3_CARD_ITEM_NAMES = [
    ["a3_mfp", "a3 size multifunction printer (mfp)"],
    ["scanner", "scanners (v3)"],
    ["plotter", "wide format cad/gis plotter printer"],
  ];
  const BUNCH_ONLY_CARD_ITEM_NAMES = [
    ["ups", "line interactive ups with avr (v2)"],
    ["ups", "online ups (≤10 kva) with battery conforming to is 16242 (part 1)"],
    ["ups", "online ups (≤10 kva) without battery conforming to is 16242 (part 1)"],
  ];

  // A reject the seller-list card alone already proves, so the bid's detail
  // and PDF are not downloaded: an item that is none of our products (or,
  // inside a bunch, not a UPS either), or a single item below its minimum
  // quantity. Anything unclear returns "" and is decided from the detail.
  function opportunityCardReject(card) {
    const itemsText = text(card).match(/\bItems?\s*:\s*(.+?)\s*\bQuantity\s*:/i)?.[1] || "";
    const items = itemsText.split(/\s*,\s*/)
      .map((item) => item.replace(/\s*\(Q\d+\)\s*/gi, " ").replace(/\s*(?:\.\.\.|…)\s*$/, "").replace(/\s+/g, " ").trim())
      .filter(Boolean);
    if (!items.length || /\bPAC\b/i.test(itemsText)) return "";
    // GeM cuts a long item list short ("All in One Personal Computers,...",
    // "Entry and Mid Level Desktop Co..."): more items may be hidden, so the
    // bid may be a bunch, which has no quantity rule and may hold one of our
    // products. GEM/2026/B/8396655, a bunch, was rejected as "quantity below
    // 5" from such a card. Only a card showing the whole list decides here.
    if (/(?:\.\.\.|…)\s*$/.test(itemsText)) return "";
    const isBunch = items.length > 1;
    const productOf = (item) => {
      const lower = item.toLowerCase();
      const patterns = [...OPPORTUNITY_PRODUCTS, ...A3_PRODUCTS, ...(isBunch ? BUNCH_ONLY_PRODUCTS : [])];
      const byPattern = patterns.find(([, pattern]) => pattern.test(item))?.[0];
      if (byPattern) return byPattern;
      const names = [...OPPORTUNITY_CARD_ITEM_NAMES, ...A3_CARD_ITEM_NAMES, ...(isBunch ? BUNCH_ONLY_CARD_ITEM_NAMES : [])];
      return names.find(([, name]) => name.startsWith(lower) || lower.startsWith(name))?.[0] || null;
    };
    // A very short visible name could still be one of ours; leave it alone.
    if (items.some((item) => item.length < 8)) return "";
    const products = items.map(productOf);
    // A bunch with one of our products may be schedule-wise (item wise
    // evaluation), where its other items do not matter; only the bid's PDF
    // tells, so it is decided from the detail. A bunch with none of our
    // products (UPS alone is not one) is rejected here.
    if (isBunch) return products.some((product) => product && product !== "ups") ? "" : "product";
    if (products.some((product) => !product)) return "product";
    const quantity = opportunityCardQuantity(card);
    if (quantity > 0 && quantity < 5 && !NO_MINIMUM_QUANTITY_PRODUCTS.has(products[0])) return "quantity";
    return "";
  }

  function opportunityCardQuantity(card) {
    return Number(text(card).match(/\bQuantity\s*:?\s*(\d+)\b/i)?.[1] || 0);
  }

  function opportunityCardStartDate(card) {
    const raw = text(card);
    const value = raw.match(
      /\b(?:Bid(?:\s*\/\s*RA)?\s+)?Start\s+Date(?:\/Time)?\s*:?\s*(\d{2,4}[-/]\d{2}[-/]\d{2,4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)?)?)/i
    )?.[1];
    return dateFrom(value || "");
  }

  // Current End Date shown on the seller-list card. A corrigendum that extends
  // a bid changes this, while the bid PDF keeps the original date.
  function opportunityCardEndDate(card) {
    const raw = text(card);
    const value = raw.match(
      /\b(?:Bid(?:\s*\/\s*RA)?\s+)?End\s+Date(?:\/Time)?\s*:?\s*(\d{2,4}[-/]\d{2}[-/]\d{2,4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)?)?)/i
    )?.[1];
    return dateFrom(value || "");
  }

  function productType(raw, itemName) {
    const value = `${itemName || ""} ${raw || ""}`.toLowerCase();
    if (/multifunction|printer|printing|laserjet|inkjet|mfp\b/.test(value)) return "printer";
    if (/workstation/.test(value)) return "workstation";
    if (/all[ -]?in[ -]?one|\baio\b/.test(value)) return "aio";
    if (/desktop|computer/.test(value)) return "desktop";
    return "other";
  }

  function disqualifiedControls(card) {
    const marker = [...card.querySelectorAll("a, button, [role=button], [ng-click], span, div")]
      .filter(visible)
      .find((node) => /^(technical status\s*:\s*)?disqualified$/i.test(text(node)));
    if (!marker) return [];
    const direct = marker.closest("a, button, [role=button], [ng-click]");
    const markerRect = marker.getBoundingClientRect();
    const candidates = [];
    for (const node of card.querySelectorAll(
      "a.view_reason, button.view_reason, [class~=view_reason], [ng-click*=reason i], [data-ng-click*=reason i]"
    )) {
      if (visible(node)) candidates.push({ node, score: 500 });
    }
    if (direct && !BID_PATTERN.test(text(direct))) candidates.push({ node: direct, score: 120 });

    for (const icon of card.querySelectorAll("i, svg, img, [class*=eye]")) {
      if (!visible(icon)) continue;
      const iconRect = icon.getBoundingClientRect();
      const distance = Math.abs(iconRect.left - markerRect.right) + Math.abs(iconRect.top - markerRect.top);
      if (distance > 180) continue;
      const action = icon.closest("a, button, [role=button], [ng-click]") || icon;
      const attrs = `${action.getAttribute("ng-click") || ""} ${action.getAttribute("title") || ""} ${action.getAttribute("aria-label") || ""} ${action.className || ""} ${icon.className?.baseVal || icon.className || ""}`;
      let score = 140 - distance;
      if (/eye|view|reason|technical|evaluat|history/i.test(attrs)) score += 100;
      candidates.push({ node: action, score });
    }
    let parent = marker.parentElement;
    for (let depth = 0; parent && depth < 4; depth += 1, parent = parent.parentElement) {
      for (const node of parent.querySelectorAll("a, button, [role=button], [ng-click], [data-ng-click]")) {
        if (!visible(node) || BID_PATTERN.test(text(node))) continue;
        const href = node.getAttribute("href") || "";
        if (href && href !== "#" && !/^javascript:/i.test(href) && !node.hasAttribute("ng-click")) continue;
        const attrs = `${node.getAttribute("ng-click") || ""} ${node.getAttribute("title") || ""} ${node.getAttribute("aria-label") || ""} ${node.className || ""}`;
        const nodeRect = node.getBoundingClientRect();
        const distance = Math.abs(nodeRect.left - markerRect.right) + Math.abs(nodeRect.top - markerRect.top);
        let score = Math.max(0, 20 - distance / 10) - depth;
        if (/reason|technical|evaluat|history|status/i.test(attrs)) score += 50;
        if (/eye/i.test(attrs) || node.querySelector("[class*=eye], .fa-eye, .glyphicon-eye-open")) score += 70;
        if (/disqualified/i.test(text(node))) score += 25;
        candidates.push({ node, score });
      }
      if (candidates.some((item) => item.score >= 60)) break;
    }
    candidates.push({ node: marker, score: 5 });
    candidates.sort((a, b) => b.score - a.score);
    return [...new Map(candidates.map((item) => [item.node, item])).values()]
      .slice(0, 8)
      .map((item) => item.node);
  }

  function disqualifiedControl(card) {
    return disqualifiedControls(card)[0] || null;
  }

  // GeM binds some card links through jQuery; the MAIN-world bridge then
  // triggers them through jQuery instead of Angular.
  function activateJqueryControl(control) {
    control.setAttribute("data-acxxel-jquery-click", "1");
    try {
      return activateControl(control);
    } finally {
      control.removeAttribute("data-acxxel-jquery-click");
    }
  }

  function activateControl(control) {
    control.scrollIntoView({ block: "center", inline: "center" });
    const clickId = `bid-history-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const ownerDocument = control.ownerDocument || document;
    let clicked = false;
    const acknowledge = (event) => {
      if (event.detail?.clickId === clickId) clicked = Boolean(event.detail.clicked);
    };
    control.setAttribute("data-acxxel-click-id", clickId);
    ownerDocument.addEventListener("acxxel-gem-control-clicked", acknowledge);
    try {
      ownerDocument.dispatchEvent(new CustomEvent("acxxel-gem-click-control", {
        detail: { clickId },
      }));
    } finally {
      ownerDocument.removeEventListener("acxxel-gem-control-clicked", acknowledge);
      control.removeAttribute("data-acxxel-click-id");
    }
    // Reloading/reinstalling an unpacked extension does not retroactively run
    // its MAIN-world bridge in an already-open GeM document. In that case the
    // bridge emits no acknowledgement; a native click still reaches GeM's
    // Angular/jQuery handler and prevents every modal/pagination action from
    // silently becoming stuck. Never fire this after an acknowledged bridge
    // click, because that would submit the control twice.
    if (!clicked) control.click();
    return clicked;
  }

  function describeControl(control) {
    const attrs = [
      ["id", control.id],
      ["class", typeof control.className === "string" ? control.className : control.className?.baseVal],
      ["ng-click", control.getAttribute?.("ng-click") || control.getAttribute?.("data-ng-click")],
      ["href", control.getAttribute?.("href")],
      ["title", control.getAttribute?.("title")],
      ["aria-label", control.getAttribute?.("aria-label")],
      ["onclick", control.getAttribute?.("onclick")],
    ].filter(([, value]) => value).map(([key, value]) => `${key}=${String(value).slice(0, 100)}`);
    return `<${control.tagName?.toLowerCase() || "node"} ${attrs.join(" ")}> text=${text(control).slice(0, 80)}`;
  }

  async function waitForHistoryModal(timeout = 15000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      stopIfRequested();
      throwIfGemTransientError();
      const title = [...document.querySelectorAll("h1,h2,h3,h4,h5,h6,p,div,span")]
        .find((node) => visible(node) && /^reason for technical evaluation$/i.test(text(node)));
      if (title) {
        let modal = title.closest("[role=dialog], .modal, .modal-content, .ngdialog-content, .modal-dialog");
        if (!modal) modal = bidCardFor(title) || title.parentElement?.parentElement;
        if (modal) return modal;
      }
      const modal = [...document.querySelectorAll("[role=dialog], .modal.show, .modal.in, .ngdialog-content")]
        .find((node) => visible(node) && /reason for technical evaluation/i.test(text(node)));
      if (modal) return modal;
      await sleep(200);
    }
    return null;
  }

  function historyRows(modal) {
    const rows = [];
    const rowCandidates = modal.querySelectorAll(
      "table tr, [role=row], .table-row, .row, tbody > *, [class*=history] > *"
    );
    for (const row of rowCandidates) {
      let cellNodes = [...row.querySelectorAll(":scope > td, :scope > th, :scope > [role=cell], :scope > [class*=col-], :scope > .column")];
      if (cellNodes.length < 3) {
        cellNodes = [...row.querySelectorAll("td, th, [role=cell], [class*=col-], .column")]
          .filter((node) => visible(node));
      }
      // Preserve column positions: empty or repeated reason/comment values
      // must not shift the date and status columns.
      const cells = cellNodes.map(text);
      if (cells.length < 2) continue;
      if (!/\d{4}[-/]\d{2}[-/]\d{2}|\d{2}[-/]\d{2}[-/]\d{4}/.test(cells[0])) continue;
      rows.push({
        date_time: dateFrom(cells[0]) || cells[0],
        status: cells[1] || "",
        reason: cells[2] || "",
        comment: cells.slice(3).join(" ") || "",
      });
    }
    if (rows.length) return rows;

    const legacyValues = {};
    for (const block of modal.querySelectorAll(".well, .modal-body > div")) {
      const label = text(block.querySelector(".phead1, strong, b"));
      if (!/^(reason|comment)$/i.test(label)) continue;
      const valueNode = [...block.querySelectorAll("p, div, span")]
        .find((node) => node !== block.querySelector(".phead1") && text(node) && text(node) !== label);
      legacyValues[label.toLowerCase()] = text(valueNode);
    }
    if (legacyValues.reason || legacyValues.comment) {
      return [{
        date_time: "",
        status: "Disqualified",
        reason: legacyValues.reason || "",
        comment: legacyValues.comment || "",
      }];
    }

    const datedNodes = [...modal.querySelectorAll("td, div, span, p, li")]
      .filter((node) => visible(node))
      .filter((node) => {
        const value = text(node);
        return value.length < 1200
          && /\d{4}[-/]\d{2}[-/]\d{2}\s+\d{2}:\d{2}/.test(value)
          && /disqualified/i.test(value);
      })
      .sort((a, b) => text(a).length - text(b).length);
    for (const node of datedNodes) {
      const value = text(node);
      const dateMatch = value.match(/\d{4}[-/]\d{2}[-/]\d{2}\s+\d{2}:\d{2}(?::\d{2})?/);
      const statusMatch = value.match(/\b(disqualified|qualified|evaluated|pending)\b/i);
      if (!dateMatch || !statusMatch) continue;
      const afterStatus = value.slice((statusMatch.index || 0) + statusMatch[0].length).trim();
      rows.push({
        date_time: dateFrom(dateMatch[0]) || dateMatch[0],
        status: statusMatch[0],
        reason: afterStatus,
        comment: "",
      });
      break;
    }
    return rows;
  }

  async function waitForHistoryRows(modal, timeout = 15000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      stopIfRequested();
      throwIfGemTransientError();
      const rows = historyRows(modal);
      if (rows.some((row) => row.date_time && /disqualified/i.test(row.status))) return rows;
      await sleep(250);
    }
    return [];
  }

  async function closeModal(modal) {
    const close = [...modal.querySelectorAll(
      "[data-dismiss=modal], [data-bs-dismiss=modal], .close, button, a, [role=button], [ng-click], [data-ng-click]"
    )].find((node) => {
      if (!visible(node)) return false;
      const label = [text(node), node.getAttribute("aria-label"), node.getAttribute("title"),
        node.getAttribute("ng-click"), node.getAttribute("data-ng-click")].filter(Boolean).join(" ");
      return /^(?:close|x|×)$/i.test(text(node)) || /\b(?:close|dismiss|cancel)\b/i.test(label);
    });
    if (close) activateControl(close);
    const end = Date.now() + 5000;
    while (Date.now() < end) {
      if (!document.contains(modal) || !visible(modal)) return true;
      await sleep(150);
    }
    return false;
  }

  async function historyFor(card) {
    // A previous close failure can leave an overlay intercepting all retries.
    // Never read a still-open popup as though it belonged to the next bid.
    const existingModal = [...document.querySelectorAll("[role=dialog], .modal, .ngdialog-content")]
      .find((node) => visible(node) && /reason for technical evaluation/i.test(text(node)));
    if (existingModal && !await closeModal(existingModal)) {
      return { rows: [], error: "previous technical evaluation popup is still open" };
    }
    const controls = disqualifiedControls(card);
    if (!controls.length) return { rows: [], error: "history control not found" };
    if (gemTransientErrorMessage()) {
      return { rows: [], error: "GeM temporarily rejected the evaluation-history request" };
    }
    let modalOpened = false;
    let modalSample = "";
    for (const control of controls) {
      if (gemTransientErrorMessage()) {
        return { rows: [], error: "GeM temporarily rejected the evaluation-history request" };
      }
      await waitForGemRemoteActionSlot();
      if (gemTransientErrorMessage()) {
        return { rows: [], error: "GeM temporarily rejected the evaluation-history request" };
      }
      activateControl(control);
      const modal = await waitForHistoryModal(3000);
      if (!modal) continue;
      modalOpened = true;
      modalSample = String(modal.innerHTML || modal.outerHTML || "")
        .replace(/\s+/g, " ")
        .slice(0, 1800);
      const rows = await waitForHistoryRows(modal);
      const closed = await closeModal(modal);
      if (!closed) return { rows: [], error: "technical evaluation popup could not be closed" };
      await sleep(350);
      if (rows.length) return { rows, error: "" };
    }
    return {
      rows: [],
      error: modalOpened
        ? `history popup opened but its table was empty; modal HTML: ${modalSample}`
        : `history popup did not open; controls tried: ${controls.slice(0, 4).map(describeControl).join(" | ")}`,
    };
  }

  function bidResultControl(card) {
    return [...card.querySelectorAll("button, a, [role=button], [ng-click], [data-ng-click]")]
      .filter(visible)
      .find((node) => {
        const label = [
          text(node), node.getAttribute("title"), node.getAttribute("aria-label"),
          node.getAttribute("ng-click"), node.getAttribute("data-ng-click"),
        ].filter(Boolean).join(" ");
        return /view.*bid.*results?|bid.*results?|technical.*results?|show.*results?/i.test(label);
      }) || null;
  }

  function visibleTechnicalStatus(card) {
    const raw = text(card);
    const labelled = raw.match(/technical\s+status\s*:?\s*(disqualified|qualified|not\s+evaluated|under\s+evaluation|evaluation\s+pending|pending|evaluated)\b/i);
    if (labelled) return labelled[1];

    // GeM's table layout renders the status and its heading in separate cells, so
    // the flattened card text does not always contain "Technical Status:".
    const marker = [...card.querySelectorAll("td, [role=cell], a, button, span, strong, b, div")]
      .filter(visible)
      .find((node) => /^(disqualified|qualified)$/i.test(text(node)));
    return marker ? text(marker).match(/^(disqualified|qualified)$/i)?.[1] || "" : "";
  }

  async function revealBidResult(bidNo, card, timeout = 15000) {
    const existingStatus = visibleTechnicalStatus(card);
    if (existingStatus) return { card, status: existingStatus, read: true };

    const control = bidResultControl(card);
    if (!control) {
      // GeM only renders View Bid Results once the technical result is
      // published. A bid still in Technical Evaluation cannot be disqualified
      // yet, so it is checked (not pending) and a later scan picks it up.
      if (/\bStatus\s*:?\s*Technical\s+Evaluation\b/i.test(text(card))) {
        return { card, status: "Under Evaluation", read: true };
      }
      return { card, status: "", read: false, error: `No View Bid Results control found. Card: ${text(card).slice(0, 900)}` };
    }
    if (gemTransientErrorMessage()) {
      return { card, status: "", read: false, error: "GeM temporarily rejected the Bid Result request" };
    }
    await waitForGemRemoteActionSlot();
    if (gemTransientErrorMessage()) {
      return { card, status: "", read: false, error: "GeM temporarily rejected the Bid Result request" };
    }
    activateControl(control);

    const end = Date.now() + timeout;
    while (Date.now() < end) {
      stopIfRequested();
      throwIfGemTransientError();
      await sleep(250);
      const liveCard = currentCards().find((item) => item.bidNo === bidNo)?.card || card;
      const status = visibleTechnicalStatus(liveCard);
      if (status) return { card: liveCard, status, read: true };
    }
    const latestCard = currentCards().find((item) => item.bidNo === bidNo)?.card || card;
    return { card: latestCard, status: "", read: false, error: `View Bid Results did not reveal a recognized technical status. Card: ${text(latestCard).slice(0, 900)}` };
  }

  // Opening and closing a GeM popup can make Angular replace every row.
  // Always reacquire the current card instead of using a detached snapshot.
  function liveCardFor(bidNo, card) {
    return currentCards().find((item) => item.bidNo === bidNo)?.card || card;
  }

  async function extractPage(onRecord, processed = new Set()) {
    const cards = currentCards();
    const results = [];
    for (const { bidNo, card } of cards) {
      stopIfRequested();
      if (processed.has(bidNo)) continue;
      const result = await readDisqualifiedCard(bidNo, liveCardFor(bidNo, card));
      results.push(result);
      if (onRecord) await onRecord(result, results.length, cards.length);
    }
    return results;
  }

  async function readDisqualifiedCard(bidNo, currentCard) {
    // Disqualified tracking follows the status printed on the seller-list
    // card. Do not open View Bid Results for Evaluated, Qualified, Pending,
    // or status-less cards: those requests add load to GeM and this scan is
    // only meant to persist explicitly disqualified bids.
    const listedStatus = visibleTechnicalStatus(currentCard);
    const evaluation = {
      card: currentCard,
      status: listedStatus,
      read: true,
      error: "",
    };
    const liveCard = evaluation.card;
    const raw = text(liveCard);
    const isDisqualified = evaluation.read && /disqualified/i.test(evaluation.status);
    const historyResult = isDisqualified ? await historyFor(liveCard) : { rows: [], error: "" };
    const history = historyResult.rows;
    const disqualifiedEvent = history.find((row) => /disqualified/i.test(row.status));
    const disqualifiedDate = disqualifiedEvent?.date_time
      || dateFrom(valueAfterLabel(raw, ["Disqualified Date", "Disqualification Date"]));
    const quantityText = valueAfterLabel(raw, ["Quantity"]);
    const itemName = valueAfterLabel(raw, ["Items", "Item", "Product Name", "Product"])
      .replace(/^s\s*:\s*/i, "");
    const result = {
      bid_no: bidNo,
      product_type: productType(raw, itemName),
      item_name: itemName,
      quantity: Number((quantityText.match(/\d+/) || [])[0]) || null,
      department: valueAfterLabel(raw, ["Department Name And Address", "Department Name & Address", "Department"]),
      start_date: dateFrom(valueAfterLabel(raw, ["Start Date", "Bid Start Date"])),
      end_date: dateFrom(valueAfterLabel(raw, ["End Date", "Bid End Date"])),
      status: valueAfterLabel(raw, ["Bid/RA Status", "Status"]),
      technical_status: evaluation.read ? evaluation.status : valueAfterLabel(raw, ["Technical Status"]),
      evaluation_read: evaluation.read,
      evaluation_error: evaluation.error || "",
      is_disqualified: isDisqualified,
      disqualified_at: disqualifiedDate || "",
      history,
      history_sync_error: historyResult.error || "",
    };
    return result;
  }

  const CLARIFICATION_STATUS_PATTERN = /pending\s+clarification|clarification\s+(?:sought|pending|requested|submitted|responded|replied|received|closed)/i;

  // The "View" link beside the card's "Clarification History:" label.
  function clarificationControl(card) {
    const label = [...card.querySelectorAll("*")]
      .filter((node) => visible(node) && /^clarification\s+history\s*:?\s*(?:view)?$/i.test(text(node)))
      .sort((a, b) => text(a).length - text(b).length)[0];
    if (label) {
      let scope = label;
      for (let depth = 0; scope && depth < 3; depth += 1, scope = scope.parentElement) {
        const control = [...scope.querySelectorAll("a, button, [role=button], [ng-click], [data-ng-click]")]
          .filter((node) => visible(node) && !BID_PATTERN.test(text(node)))
          .find((node) => /^view$/i.test(text(node)) || /clarif/i.test(describeControl(node)));
        if (control) return control;
        if (scope.matches?.("a, button, [role=button], [ng-click]") && /view/i.test(text(scope))) return scope;
      }
    }
    return [...card.querySelectorAll("a, button, [role=button], [ng-click], [data-ng-click]")]
      .find((node) => visible(node) && /clarif/i.test(`${node.getAttribute("ng-click") || ""} ${node.getAttribute("data-ng-click") || ""} ${node.getAttribute("title") || ""} ${node.getAttribute("onclick") || ""}`)) || null;
  }

  const CLARIFICATION_HISTORY_TITLE = /clarification\s+history/i;
  const CLARIFICATION_DETAILS_TITLE = /clarification\s+request\s+details/i;

  function openClarificationModal(titlePattern = /clarification/i) {
    return [...document.querySelectorAll("[role=dialog], .modal, .modal-content, .ngdialog-content")]
      .find((node) => visible(node) && titlePattern.test(text(node))) || null;
  }

  // The link that opens "Clarification Request Details" (buyer query, last
  // date for seller response) on a card whose clarification is still pending.
  function clarificationRequestControl(card, historyControl) {
    return [...card.querySelectorAll("a, button, [role=button], [ng-click], [data-ng-click]")]
      .filter((node) => visible(node) && node !== historyControl && !node.matches(".clarification_history"))
      .filter((node) => !BID_PATTERN.test(text(node)) && !/^view$/i.test(text(node)))
      .find((node) => /clarif|respond|reply/i.test(`${text(node)} ${describeControl(node)}`)) || null;
  }

  // Text of the nearest "Request No: 1 ... Request Initiated At: ..." heading
  // above a history table.
  function requestHeadingFor(table, modal) {
    for (let node = table; node && node !== modal; node = node.parentElement) {
      for (let sibling = node.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
        if (/request\s+no/i.test(text(sibling))) return text(sibling);
      }
    }
    return "";
  }

  // GeM shows two layouts: the history popup has one label | value table per
  // request (Type, Clarification Description, Clarification File, Status) under
  // a "Request No / Request Initiated At" heading; the request-details popup is
  // a normal table with a heading row. Both become one object per clarification.
  function clarificationRows(modal) {
    const rows = [];
    for (const table of modal.querySelectorAll("table")) {
      if (table.querySelector("table")) continue;
      const allRows = [...table.querySelectorAll("tr")]
        .map((row) => [...row.querySelectorAll(":scope > th, :scope > td")]);
      const pairs = allRows.filter((cells) => cells.length);
      if (pairs.length && pairs.every((cells) => cells.length === 2)) {
        const entry = {};
        const heading = requestHeadingFor(table, modal);
        const requestNo = (heading.match(/request\s+no\.?\s*:?\s*(\d+)/i) || [])[1];
        const initiated = (heading.match(/initiated\s+at\s*:?\s*([\d/-]+\s+[\d:]+)/i) || [])[1];
        if (requestNo) entry["Request No"] = requestNo;
        if (initiated) entry["Request Initiated At"] = initiated;
        for (const [label, value] of pairs) {
          const key = text(label).replace(/\s*:\s*$/, "");
          if (key) entry[key] = text(value);
        }
        if (Object.keys(entry).length > 1) rows.push(entry);
        continue;
      }
      const headerIndex = allRows.findIndex((cells) => cells.length && cells.every((cell) => cell.tagName === "TH"));
      const headers = headerIndex >= 0 ? allRows[headerIndex].map(text) : [];
      allRows.forEach((cells, rowIndex) => {
        if (rowIndex === headerIndex) return;
        const values = cells.map(text);
        if (!values.length || values.every((value) => !value)) return;
        if (values.length === 1 && /no\s+(?:record|data|clarification)/i.test(values[0])) return;
        const entry = {};
        values.forEach((value, index) => {
          const key = headers[index] || `Column ${index + 1}`;
          if (value) entry[key] = entry[key] ? `${entry[key]} ${value}` : value;
        });
        rows.push(entry);
      });
    }
    return rows;
  }

  async function clarificationPopupRows(control, titlePattern, label) {
    const stale = openClarificationModal();
    if (stale && !await closeModal(stale)) {
      return { rows: [], error: `previous clarification popup is still open` };
    }
    if (gemTransientErrorMessage()) return { rows: [], error: `GeM temporarily rejected the ${label} request` };
    await waitForGemRemoteActionSlot();
    activateControl(control);
    let modal = null;
    const openEnd = Date.now() + 8000;
    while (!modal && Date.now() < openEnd) {
      stopIfRequested();
      throwIfGemTransientError();
      await sleep(250);
      modal = openClarificationModal(titlePattern);
    }
    if (!modal) return { rows: [], error: `${label} popup did not open; control: ${describeControl(control)}` };
    let rows = [];
    let empty = false;
    const rowsEnd = Date.now() + 15000;
    while (Date.now() < rowsEnd) {
      stopIfRequested();
      throwIfGemTransientError();
      rows = clarificationRows(modal);
      empty = /no\s+(?:record|data|clarification)s?\s+(?:found|available)/i.test(text(modal));
      if (rows.length || empty) break;
      await sleep(250);
    }
    const sample = String(modal.innerHTML || "").replace(/\s+/g, " ").slice(0, 1800);
    if (!await closeModal(modal)) return { rows: [], error: `${label} popup could not be closed` };
    await sleep(350);
    if (rows.length || empty) return { rows, error: "" };
    return { rows: [], error: `${label} popup opened but no rows were read; modal HTML: ${sample}` };
  }

  async function clarificationHistoryFor(card) {
    const control = clarificationControl(card);
    if (!control) return { rows: [], error: "Clarification History View link not found" };
    return clarificationPopupRows(control, CLARIFICATION_HISTORY_TITLE, "clarification history");
  }

  async function clarificationDetailsFor(card) {
    const control = clarificationRequestControl(card, clarificationControl(card));
    if (!control) return { rows: [], error: "Clarification Request Details link not found on the bid card" };
    return clarificationPopupRows(control, CLARIFICATION_DETAILS_TITLE, "clarification request details");
  }

  // "My Representations" on an Ongoing Bids card opens the "Publish
  // Representations" popup: a Create Representation form, then the
  // My Representations table (Bid Section | Query/Representation | Submitted On).
  const REPRESENTATION_MODAL_TITLE = /publish\s+representations?/i;

  function representationControl(card) {
    return [...card.querySelectorAll("a, button, [role=button], [ng-click], [data-ng-click]")]
      .find((node) => visible(node) && /^my\s+representations?$/i.test(text(node))) || null;
  }

  const representationCellText = (cell) => text(cell)
    .replace(/\s*(?:\.\.\.|…)?\s*read\s+(?:more|less)\s*$/i, "")
    .trim();

  function representationTable(modal) {
    return [...modal.querySelectorAll("table")]
      .find((table) => !table.querySelector("table, textarea, select") && /submitted\s+on/i.test(text(table))) || null;
  }

  // One row per representation. Bid Section spans the rows of its section,
  // so a row with fewer cells belongs to the section above it. fullText holds
  // the text of cells whose "Read more" opened a popup of its own.
  function representationRows(table, fullText = new Map()) {
    const allRows = [...table.querySelectorAll("tr")];
    const headerIndex = allRows.findIndex((row) => /submitted\s+on/i.test(text(row)));
    const rows = [];
    let section = "";
    for (const row of allRows.slice(headerIndex + 1)) {
      const cells = [...row.querySelectorAll(":scope > td, :scope > th")];
      const values = cells.map(representationCellText);
      if (cells.length < 2 || values.every((value) => !value)) continue;
      if (cells.length >= 3) section = values[0] || section;
      const representation = fullText.get(cells[cells.length - 2]) || values[values.length - 2];
      if (representation) rows.push({ bid_section: section, representation, submitted_on: values[values.length - 1] });
    }
    return rows;
  }

  // GeM cuts long representations off at "...Read more". Click each one so the
  // full text is read: it either expands in place or opens its own popup,
  // whose text then replaces the cut-off cell.
  async function expandRepresentations(modal, table) {
    const fullText = new Map();
    const links = [...table.querySelectorAll("a, span, button")]
      .filter((node) => visible(node) && /^read\s+more$/i.test(text(node)));
    for (const link of links) {
      stopIfRequested();
      const cell = link.closest("td");
      const others = new Set(document.querySelectorAll("[role=dialog], .modal, .modal-content, .ngdialog-content"));
      activateControl(link);
      await sleep(600);
      const popup = [...document.querySelectorAll("[role=dialog], .modal, .modal-content, .ngdialog-content")]
        .find((node) => !others.has(node) && visible(node) && !node.contains(modal) && !modal.contains(node));
      if (popup) {
        if (cell) fullText.set(cell, text(popup).replace(/\s*(?:close|×)\s*$/i, "").trim());
        await closeModal(popup);
        await sleep(300);
      }
    }
    return fullText;
  }

  // The popup is fetched from GeM when clicked and can take many seconds when
  // GeM is busy, so wait for it, then click once more before giving up. The
  // action slot backs off while GeM shows its "try again later" banner.
  async function openRepresentationModal(control) {
    const waitForModal = async (ms) => {
      const end = Date.now() + ms;
      let modal = openClarificationModal(REPRESENTATION_MODAL_TITLE);
      while (!modal && Date.now() < end) {
        stopIfRequested();
        await sleep(250);
        modal = openClarificationModal(REPRESENTATION_MODAL_TITLE);
      }
      return modal;
    };
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      await waitForGemRemoteActionSlot();
      if (gemTransientErrorMessage()) continue;
      activateControl(control);
      const modal = await waitForModal(15000) || await waitForModal(3000);
      if (modal) return modal;
    }
    return null;
  }

  async function representationsFor(card) {
    const control = representationControl(card);
    if (!control) return { rows: [], error: "" };
    const stale = openClarificationModal(REPRESENTATION_MODAL_TITLE);
    if (stale && !await closeModal(stale)) return { rows: [], error: "previous representation popup is still open" };
    const modal = await openRepresentationModal(control);
    if (!modal) {
      return { rows: [], error: gemTransientErrorMessage()
        ? "GeM temporarily rejected the representation request"
        : `representation popup did not open; control: ${describeControl(control)}` };
    }
    // The table loads after the popup opens; a popup with none after a few
    // seconds has no representations.
    let table = null;
    const tableEnd = Date.now() + 4000;
    while (!table && Date.now() < tableEnd) {
      stopIfRequested();
      throwIfGemTransientError();
      await sleep(250);
      table = representationTable(modal);
    }
    let rows = [];
    if (table) {
      const fullText = await expandRepresentations(modal, table);
      rows = representationRows(representationTable(modal) || table, fullText);
    }
    if (!await closeModal(modal)) return { rows: [], error: "representation popup could not be closed" };
    await sleep(350);
    return { rows, error: "" };
  }

  // "Counter Offer Confirmation: Accepted" on a card is already decided; any
  // other value (a link to answer GeM's L1 price) is a pending counter offer.
  const COUNTER_OFFER_LABEL = /counter\s*offer\s*confirmation\s*:?\s*/i;
  const COUNTER_OFFER_CLOSED = /^(?:accepted|not\s+accepted|rejected|declined|expired|closed|duration\s+ended|time\s+(?:over|ended|expired)|l1\s+price\s+(?:not\s+)?accepted)/i;

  function counterOfferValue(raw) {
    const match = String(raw || "").match(/counter\s*offer\s*confirmation\s*:?\s*([A-Za-z0-9 ]{0,40})/i);
    if (!match) return null;
    return match[1].replace(/\b(?:Bid|RA|Start|End|Department|Status|Technical)\b[\s\S]*$/, "").trim();
  }

  // The clickable right after the "Counter Offer Confirmation:" label. Card
  // links before it (bid number, Items) and GeM's own document links (Bid Doc
  // Hash "View", BID/RA/Participation Document) are never taken.
  function counterOfferControl(card) {
    const label = [...card.querySelectorAll("*")]
      .filter((node) => visible(node) && COUNTER_OFFER_LABEL.test(text(node)))
      .sort((a, b) => text(a).length - text(b).length)[0];
    if (!label) return null;
    if (label.matches?.("a, button, [role=button], [ng-click], [data-ng-click], [onclick]")) return label;
    const clickables = "a, button, [role=button], [ng-click], [data-ng-click], [onclick]";
    const usable = (node) => visible(node)
      && !BID_PATTERN.test(text(node))
      && !/^(?:view|bid document|ra document|participation document|check ra eligibility|view bid results|view ra results)$/i.test(text(node));
    const inside = [...label.querySelectorAll(clickables)].find(usable);
    if (inside) return inside;
    let scope = label.parentElement;
    for (let depth = 0; scope && scope !== card && depth < 2; depth += 1, scope = scope.parentElement) {
      const after = [...scope.querySelectorAll(clickables)]
        .filter((node) => !label.contains(node) && (label.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING))
        .find(usable);
      if (after) return after;
    }
    return null;
  }

  function openPriceMatchModal() {
    return [...document.querySelectorAll("[role=dialog], .modal, .modal-content, .ngdialog-content")]
      .find((node) => visible(node) && /online\s+price\s+match|l1\s+price\s+for/i.test(text(node))) || null;
  }

  // Closes the Online Price Match popup with its x / Cancel only. Accept L1
  // price and L1 price not accepted are never clicked, whatever their markup.
  async function closePriceMatchModal(modal) {
    const close = [...modal.querySelectorAll("[data-dismiss=modal], [data-bs-dismiss=modal], .close, button, a, [role=button]")]
      .filter((node) => visible(node) && !/accept|price|submit|confirm|agree/i.test(text(node)))
      .find((node) => /^(?:×|x|close|cancel)$/i.test(text(node)) || node.matches(".close"));
    if (!close) return false;
    activateControl(close);
    const end = Date.now() + 5000;
    while (Date.now() < end) {
      if (!document.contains(modal) || !visible(modal)) return true;
      await sleep(150);
    }
    return false;
  }

  function rupees(value) {
    const number = Number(String(value || "").replace(/[^\d.]/g, ""));
    return Number.isFinite(number) && /\d/.test(String(value || "")) ? number : null;
  }

  function priceMatchRows(rows) {
    const keyOf = (row, pattern) => Object.keys(row).find((key) => pattern.test(key));
    return rows.map((row) => {
      const productKey = keyOf(row, /product|item/i);
      const offerKey = keyOf(row, /your\s+offer/i);
      const l1Key = keyOf(row, /l1/i);
      return {
        product: productKey ? row[productKey] : "",
        our_offer: offerKey ? rupees(row[offerKey]) : null,
        l1_price: l1Key ? rupees(row[l1Key]) : null,
      };
    }).filter((row) => row.our_offer !== null || row.l1_price !== null);
  }

  async function priceMatchFor(card) {
    const stale = openPriceMatchModal();
    if (stale && !await closePriceMatchModal(stale)) return { rows: [], error: "a previous Online Price Match popup is still open" };
    const control = counterOfferControl(card);
    if (!control) {
      const sample = String(card.innerHTML || "").replace(/\s+/g, " ").match(/.{0,300}counter\s*offer.{0,500}/i)?.[0] || "";
      return { rows: [], error: `Counter Offer Confirmation link not found on the card; card HTML: ${sample}` };
    }
    if (gemTransientErrorMessage()) return { rows: [], error: "GeM temporarily rejected the price match request" };
    await waitForGemRemoteActionSlot();
    activateJqueryControl(control);
    let modal = null;
    const openEnd = Date.now() + 8000;
    while (!modal && Date.now() < openEnd) {
      stopIfRequested();
      throwIfGemTransientError();
      await sleep(250);
      modal = openPriceMatchModal();
    }
    if (!modal) return { rows: [], error: `Online Price Match popup did not open; control: ${describeControl(control)}` };
    let rows = [];
    const rowsEnd = Date.now() + 15000;
    while (Date.now() < rowsEnd) {
      stopIfRequested();
      throwIfGemTransientError();
      rows = priceMatchRows(clarificationRows(modal));
      if (rows.some((row) => row.l1_price !== null)) break;
      await sleep(250);
    }
    const sample = String(modal.innerHTML || "").replace(/\s+/g, " ").slice(0, 1800);
    if (!await closePriceMatchModal(modal)) return { rows: [], error: "Online Price Match popup could not be closed with x / Cancel" };
    await sleep(350);
    if (rows.length) return { rows, error: "" };
    return { rows: [], error: `Online Price Match popup opened but its prices were not read; modal HTML: ${sample}` };
  }

  async function extractCounterOfferPage(onRecord, processed = new Set()) {
    const cards = currentCards();
    const results = [];
    for (const { bidNo, card } of cards) {
      stopIfRequested();
      if (processed.has(bidNo)) continue;
      const liveCard = currentCards().find((item) => item.bidNo === bidNo)?.card || card;
      const raw = text(liveCard);
      const value = counterOfferValue(raw);
      const hasCounterOffer = value !== null;
      const isPending = hasCounterOffer && !COUNTER_OFFER_CLOSED.test(value);
      const offer = isPending ? await priceMatchFor(liveCard) : { rows: [], error: "" };
      const itemName = valueAfterLabel(raw, ["Items", "Item", "Product Name", "Product"]).replace(/^s\s*:\s*/i, "");
      const quantityText = valueAfterLabel(raw, ["Quantity"]);
      const raNo = (raw.match(/RA\s*NO\.?\s*:?\s*(GEM\s*\/\s*\d{4}\s*\/\s*R\s*\/\s*\d+)/i) || [])[1] || "";
      const first = offer.rows[0] || {};
      const result = {
        bid_no: bidNo,
        ra_no: raNo.replace(/\s+/g, ""),
        product_type: productType(raw, itemName),
        item_name: itemName,
        quantity: Number((quantityText.match(/\d+/) || [])[0]) || null,
        department: valueAfterLabel(raw, ["Department Name And Address", "Department Name & Address", "Department"]),
        start_date: dateFrom(valueAfterLabel(raw, ["Start Date", "Bid Start Date"])),
        end_date: dateFrom(valueAfterLabel(raw, ["End Date", "Bid End Date"])),
        status: valueAfterLabel(raw, ["Status"]),
        technical_status: visibleTechnicalStatus(liveCard),
        has_counter_offer: hasCounterOffer,
        is_pending: isPending,
        counter_offer_status: value || "",
        counter_offer_error: offer.error,
        our_offer: first.our_offer ?? null,
        l1_price: first.l1_price ?? null,
        items: offer.rows,
      };
      results.push(result);
      if (onRecord) await onRecord(result, results.length, cards.length);
    }
    return results;
  }

  function clarificationSummary(rows, cardStatus) {
    const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))];
    const responseKey = keys.find((key) => /response|reply|answer|seller.*(?:remark|comment)/i.test(key));
    const statusKey = keys.find((key) => /status/i.test(key));
    const rowsPending = rows.some((row) => (
      (statusKey && /pending|open|sought|awaiting/i.test(row[statusKey] || ""))
      || (responseKey && !String(row[responseKey] || "").replace(/^-+$/, "").trim())
    ));
    const isPending = /pending|sought|requested|awaiting/i.test(cardStatus) || rowsPending;
    const dates = rows
      .flatMap((row) => Object.values(row).map(dateFrom))
      .filter(Boolean)
      .sort();
    return {
      clarification_status: cardStatus
        || (isPending ? "Pending Clarification" : responseKey ? "Clarification Submitted" : "Clarification"),
      is_pending: isPending,
      clarification_at: dates[dates.length - 1] || "",
    };
  }

  async function extractClarificationPage(onRecord, processed = new Set()) {
    const cards = currentCards();
    const results = [];
    for (const { bidNo, card } of cards) {
      stopIfRequested();
      if (processed.has(bidNo)) continue;
      const result = await readClarificationCard(bidNo, liveCardFor(bidNo, card));
      results.push(result);
      if (onRecord) await onRecord(result, results.length, cards.length);
    }
    return results;
  }

  // One walk for both scans: each card's disqualification and its
  // Clarification History are read before moving to the next card. A half
  // already saved (after a retry or reload) is not read again.
  async function extractCombinedPage(onRecord, processed = new Set()) {
    const cards = currentCards();
    const results = [];
    for (const { bidNo, card } of cards) {
      stopIfRequested();
      if (processed.has(bidNo)) continue;
      const disqualified = listScanPartsDone.has(`d:${bidNo}`)
        ? null : await readDisqualifiedCard(bidNo, liveCardFor(bidNo, card));
      stopIfRequested();
      const clarification = listScanPartsDone.has(`c:${bidNo}`)
        ? null : await readClarificationCard(bidNo, liveCardFor(bidNo, card));
      const result = { bid_no: bidNo, disqualified, clarification };
      results.push(result);
      if (onRecord) await onRecord(result, results.length, cards.length);
    }
    return results;
  }

  async function readClarificationCard(bidNo, liveCard) {
    const raw = text(liveCard);
    const cardStatus = (raw.match(CLARIFICATION_STATUS_PATTERN) || [""])[0];
    const hasClarification = /clarification\s+history/i.test(raw) || Boolean(cardStatus);
    // Only pending clarifications are tracked. A card that already says the
    // clarification was submitted/closed is not opened at all.
    const cardClosed = Boolean(cardStatus) && !/pending|sought|requested|awaiting/i.test(cardStatus);
    const historyResult = hasClarification && !cardClosed
      ? await clarificationHistoryFor(liveCard)
      : { rows: [], error: "" };
    const summary = clarificationSummary(historyResult.rows, cardStatus);
    // A pending clarification also has a "Clarification Request Details"
    // popup with the last date for the seller's response. It is extra
    // detail: failing to read it never blocks saving the history.
    const detailsResult = summary.is_pending && !historyResult.error
      ? await clarificationDetailsFor(liveCard)
      : { rows: [], error: "" };
    const lastDateKey = (row) => Object.keys(row).find((key) => /last\s+date/i.test(key));
    const lastResponseDate = detailsResult.rows
      .map((row) => dateFrom(row[lastDateKey(row)] || ""))
      .filter(Boolean)
      .sort()
      .pop() || "";
    const itemName = valueAfterLabel(raw, ["Items", "Item", "Product Name", "Product"]).replace(/^s\s*:\s*/i, "");
    const quantityText = valueAfterLabel(raw, ["Quantity"]);
    const result = {
      bid_no: bidNo,
      product_type: productType(raw, itemName),
      item_name: itemName,
      quantity: Number((quantityText.match(/\d+/) || [])[0]) || null,
      department: valueAfterLabel(raw, ["Department Name And Address", "Department Name & Address", "Department"]),
      start_date: dateFrom(valueAfterLabel(raw, ["Start Date", "Bid Start Date"])),
      end_date: dateFrom(valueAfterLabel(raw, ["End Date", "Bid End Date"])),
      status: valueAfterLabel(raw, ["Bid/RA Status", "Status"]),
      technical_status: visibleTechnicalStatus(liveCard),
      has_clarification: hasClarification && (historyResult.rows.length > 0 || Boolean(cardStatus)),
      history: historyResult.rows,
      history_sync_error: historyResult.error,
      request_details: detailsResult.rows,
      request_details_error: detailsResult.error,
      last_response_date: lastResponseDate,
      ...summary,
    };
    return result;
  }

  function enabled(node) {
    return Boolean(node)
      && !node.disabled
      && node.getAttribute("aria-disabled") !== "true"
      && !/(^|\s)disabled(\s|$)/i.test(node.className || "");
  }

  function paginationNextLegacy() {
    const controls = queryAllSearchableRoots("button, a, [role=button], li")
      .filter((node) => visible(node) && /^next\s*(›|»|>)?$/i.test(text(node)) && enabled(node));
    const scored = controls.map((node) => {
      let parent = node.parentElement;
      let score = 0;
      for (let depth = 0; parent && depth < 5; depth += 1, parent = parent.parentElement) {
        const parentText = text(parent);
        if (/\bprev\b/i.test(parentText)) score += 5;
        if (/\b\d+\b/.test(parentText)) score += 2;
        if (/pagination|pager/i.test(parent.className || "")) score += 8;
      }
      return { node, score };
    }).sort((a, b) => b.score - a.score);
    if (scored[0]?.node) return scored[0].node;

    const activePage = queryAllSearchableRoots(".active, [aria-current=page]")
      .find((node) => visible(node) && /^\d+$/.test(text(node)));
    const page = Number(text(activePage));
    if (!page) return null;
    return queryAllSearchableRoots("button, a, [role=button], li")
      .find((node) => visible(node) && enabled(node) && text(node) === String(page + 1)) || null;
  }

  function paginationNext() {
    const controls = queryAllSearchableRoots("button, a, [role=button], li")
      .filter((node) => {
        if (!visible(node) || !enabled(node)) return false;
        const disabledParent = node.closest(".disabled, [aria-disabled=true]");
        if (disabledParent && disabledParent !== node) return false;
        const label = [
          text(node),
          node.getAttribute("aria-label"),
          node.getAttribute("title"),
          node.getAttribute("rel"),
          node.getAttribute("data-original-title"),
          typeof node.className === "string" ? node.className : "",
        ].filter(Boolean).join(" ");
        return /\bnext\b/i.test(label) || /(?:^|\s)(?:›|»|>)(?:\s|$)/.test(label);
      });

    const scored = controls.map((node) => {
      let parent = node.parentElement;
      let score = /\bnext\b/i.test(node.getAttribute("rel") || "") ? 20 : 0;
      for (let depth = 0; parent && depth < 6; depth += 1, parent = parent.parentElement) {
        const parentLabel = `${parent.id || ""} ${typeof parent.className === "string" ? parent.className : ""}`;
        if (/pagination|pager|paging/i.test(parentLabel)) score += 12;
        if (/\bprev(?:ious)?\b/i.test(text(parent))) score += 4;
        if (/\b\d+\b/.test(text(parent))) score += 2;
      }
      return { node, score };
    }).sort((a, b) => b.score - a.score);

    if (scored[0]?.node) {
      const node = scored[0].node;
      return node.matches("li") ? node.querySelector("a, button, [role=button]") || node : node;
    }

    const activePage = queryAllSearchableRoots(".active, [aria-current=page]")
      .find((node) => visible(node) && /^\d+$/.test(text(node)));
    const page = Number(text(activePage));
    if (!page) return null;
    const numericNext = queryAllSearchableRoots("button, a, [role=button], li")
      .find((node) => visible(node) && enabled(node) && text(node) === String(page + 1));
    if (!numericNext) return null;
    return numericNext.matches("li")
      ? numericNext.querySelector("a, button, [role=button]") || numericNext
      : numericNext;
  }

  function paginationNextRobust() {
    const selector = [
      "button", "a", "[role=button]", "li",
      "[ng-click*=page]", "[data-ng-click*=page]",
      "[class*=pagination-next]", "[class~=next]",
      "i[class*=angle-right]", "i[class*=chevron-right]",
      "svg[class*=angle-right]", "svg[class*=chevron-right]",
    ].join(",");
    const candidates = queryAllSearchableRoots(selector)
      .filter((node) => {
        if (node.closest("[role=dialog], .modal, .modal-dialog, .modal-content, .ngdialog-content")) return false;
        if (!visible(node) || !enabled(node) || node.closest(".disabled, [aria-disabled=true]")) return false;
        const label = [
          text(node), node.getAttribute("aria-label"), node.getAttribute("title"),
          node.getAttribute("rel"), node.getAttribute("ng-click"),
          node.getAttribute("data-ng-click"),
          typeof node.className === "string" ? node.className : "",
          node.querySelector?.("i, svg")?.getAttribute?.("class"),
        ].filter(Boolean).join(" ");
        const paginationParent = node.closest("[class*=pagination], [class*=pager], [class*=paging], nav");
        return /\bnext(?:\s+page)?\b/i.test(label)
          || /(?:select|set|goTo|change)Page\s*\(\s*(?:page|currentPage)\s*\+\s*1/i.test(label)
          || (Boolean(paginationParent) && /(?:angle|chevron)-right/i.test(label))
          || /^(?:\u203a|\u00bb|>)$/.test(text(node));
      });

    if (candidates.length) {
      candidates.sort((a, b) => {
        const score = (node) => (/pagination|pager|paging/i.test(
          `${node.id || ""} ${typeof node.className === "string" ? node.className : ""} ${node.parentElement?.className || ""}`
        ) ? 20 : 0) + (/\bnext\b/i.test(node.getAttribute("rel") || "") ? 20 : 0);
        return score(b) - score(a);
      });
      const node = candidates[0];
      const clickable = node.closest("a, button, [role=button], li") || node;
      return clickable.matches("li")
        ? clickable.querySelector("a, button, [role=button]") || clickable
        : clickable;
    }

    const activePage = queryAllSearchableRoots(".active, [aria-current=page], [class*=current-page]")
      .find((node) => visible(node) && /^\d+$/.test(text(node)));
    const page = Number(text(activePage));
    if (!page) return null;
    const numericNext = queryAllSearchableRoots(selector)
      .find((node) => visible(node) && enabled(node) && text(node) === String(page + 1));
    return numericNext?.matches("li")
      ? numericNext.querySelector("a, button, [role=button]") || numericNext
      : numericNext || null;
  }

  function mainPaginationNextState() {
    const candidates = queryAllSearchableRoots("button, a, [role=button], li")
      .filter((node) => {
        if (!visible(node)) return false;
        if (node.closest("[role=dialog], .modal, .modal-dialog, .modal-content, .ngdialog-content")) return false;
        const label = [text(node), node.getAttribute("aria-label"), node.getAttribute("title"),
          node.getAttribute("rel")].filter(Boolean).join(" ");
        return /^next\s*(?:page)?\s*$/i.test(text(node)) || /\bnext\s+page\b/i.test(label);
      })
      .map((node) => {
        const clickable = node.matches("li")
          ? node.querySelector("a, button, [role=button]") || node
          : node.closest("a, button, [role=button], li") || node;
        const parent = clickable.closest("[class*=pagination], [class*=pager], [class*=paging], nav");
        const score = (parent ? 100 : 0) + Math.max(0, clickable.getBoundingClientRect().top);
        return { node: clickable, score };
      })
      .sort((a, b) => b.score - a.score);
    if (!candidates.length) {
      const fallback = paginationNextRobust() || paginationNext() || paginationNextLegacy();
      if (!fallback) return { found: false, disabled: false, node: null };
      return {
        found: true,
        disabled: !enabled(fallback) || Boolean(fallback.closest?.(".disabled, [aria-disabled=true]")),
        node: fallback,
      };
    }
    const node = candidates[0].node;
    const disabled = !enabled(node) || Boolean(node.closest(".disabled, [aria-disabled=true]"));
    return { found: true, disabled, node };
  }

  function paginationTotalPages() {
    const paginationNodes = queryAllSearchableRoots(
      "[class*=pagination] a, [class*=pagination] button, [class*=pagination] li, "
      + "[class*=pager] a, [class*=pager] button, [class*=pager] li, [aria-label*=page i]"
    ).filter((node) => !node.closest(
      "[role=dialog], .modal, .modal-dialog, .modal-content, .ngdialog-content"
    ));
    const pages = paginationNodes
      .map((node) => Number(text(node)))
      .filter((value) => Number.isInteger(value) && value > 0 && value <= 500);
    if (!pages.length) {
      const next = queryAllSearchableRoots("a, button, li, [role=button]")
        .find((node) => visible(node) && /^next$/i.test(text(node)));
      let parent = next?.parentElement;
      for (let depth = 0; parent && depth < 4; depth += 1, parent = parent.parentElement) {
        const nearbyPages = [...parent.querySelectorAll("a, button, li, span")]
          .map((node) => /^\d+$/.test(text(node)) ? Number(text(node)) : 0)
          .filter((value) => value > 0 && value <= 500);
        if (nearbyPages.length) pages.push(...nearbyPages);
      }
    }
    return pages.length ? Math.max(...pages) : 0;
  }

  const PAGINATION_SCOPE = "[class*=pagination], [class*=pager], [class*=paging]";
  const MODAL_SCOPE = "[role=dialog], .modal, .modal-dialog, .modal-content, .ngdialog-content";

  function activePageNumber() {
    const node = queryAllSearchableRoots(
      "[class*=pagination] .active, [class*=pagination] .current, [class*=pagination] [aria-current=page], "
      + "[class*=pager] .active, [class*=pager] .current, [class*=pager] [aria-current=page]"
    ).find((item) => !item.closest(MODAL_SCOPE) && visible(item) && /^\d+$/.test(text(item)));
    return node ? Number(text(node)) : 0;
  }

  function paginationPageLinks() {
    return queryAllSearchableRoots("a, button, [role=button]")
      .filter((node) => (node.closest(PAGINATION_SCOPE) || /^#page-\d+$/i.test(node.getAttribute("href") || ""))
        && !node.closest(MODAL_SCOPE)
        && visible(node) && enabled(node)
        && !node.closest(".disabled, .active, [aria-current=page]"))
      .map((node) => ({ node, page: /^\d+$/.test(text(node)) ? Number(text(node)) : 0 }))
      .filter((item) => item.page > 0 && item.page <= 500);
  }

  // Ask GeM's own pager (in the page's MAIN world) to select a page directly.
  function requestBridgePageSelect(page) {
    const requestId = `page-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    let selected = false;
    const acknowledge = (event) => {
      if (event.detail?.requestId === requestId) selected = Boolean(event.detail.selected);
    };
    document.addEventListener("acxxel-gem-page-selected", acknowledge);
    try {
      document.dispatchEvent(new CustomEvent("acxxel-gem-select-page", { detail: { requestId, page } }));
    } finally {
      document.removeEventListener("acxxel-gem-page-selected", acknowledge);
    }
    return selected;
  }

  // Jump from the current list page to a saved page without stepping through
  // every page with Next: first GeM's pager API, then the numbered page link
  // nearest to the target (1 -> 5 -> 6 instead of 1 -> 2 -> ... -> 6).
  async function jumpToSavedPage(page, startSignature, onStep = null) {
    let signature = startSignature;
    let current = activePageNumber() || 1;
    const settle = async (expectedPage) => {
      const cards = await waitForBidCards(60000);
      const nextSignature = cards.map((item) => item.bidNo).join("|");
      if (nextSignature) signature = nextSignature;
      current = activePageNumber() || expectedPage;
    };
    if (current === page) return { restored: true, signature, current };

    await onStep?.(current, page);
    await waitForGemRemoteActionSlot(5000);
    if (requestBridgePageSelect(page) && await waitForPageChange(signature, 20000)) {
      await settle(page);
      if (current === page) return { restored: true, signature, current, method: "pager" };
    }

    for (let hop = 0; hop < 80 && current !== page; hop += 1) {
      stopIfRequested();
      if (gemTransientErrorMessage()) break;
      const best = paginationPageLinks()
        .filter((item) => item.page !== current)
        .sort((a, b) => Math.abs(a.page - page) - Math.abs(b.page - page))[0];
      if (!best || Math.abs(best.page - page) >= Math.abs(current - page)) break;
      await onStep?.(current, best.page);
      await waitForGemRemoteActionSlot(5000);
      activateControl(best.node);
      if (!await waitForPageChange(signature, 20000)) break;
      await settle(best.page);
    }
    return { restored: current === page, signature, current, method: "page-links" };
  }

  async function waitForPageChange(signature, timeout = 12000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      stopIfRequested();
      if (gemTransientErrorMessage()) return false;
      await sleep(350);
      const nextSignature = currentCards().map((item) => item.bidNo).join("|");
      if (nextSignature && nextSignature !== signature) return true;
    }
    return false;
  }

  async function advancePage(signature, page) {
    // Only the real seller-list Next control decides when scanning ends. A
    // missing control or repeated page is an error, never a successful finish.
    // Never steal focus from the user's current tab. Chrome keeps the GeM DOM
    // available in a background tab, so pagination should remain unobtrusive.
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
    await sleep(500);
    if (gemTransientErrorMessage()) return { advanced: false, reason: "gem-server-error" };
    let lastReason = "missing";
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      let state = mainPaginationNextState();
      if (!state.found) {
        lastReason = "missing";
        const renderDeadline = Date.now() + (attempt === 1 ? 10000 : 3000);
        while (!state.found && Date.now() < renderDeadline) {
          stopIfRequested();
          if (gemTransientErrorMessage()) return { advanced: false, reason: "gem-server-error" };
          await sleep(500);
          state = mainPaginationNextState();
        }
        if (!state.found) continue;
      }
      if (state.disabled) {
        await sleep(1500);
        const confirmed = mainPaginationNextState();
        if (confirmed.found && confirmed.disabled && paginationTotalPages() <= page) {
          return { advanced: false, reason: "end" };
        }
        lastReason = "temporarily disabled";
        continue;
      }
      lastReason = "stuck";
      const next = state.node;
      next.scrollIntoView({ block: "center", inline: "center" });
      await waitForGemRemoteActionSlot(5000);
      if (gemTransientErrorMessage()) return { advanced: false, reason: "gem-server-error" };
      activateControl(next);
      if (await waitForPageChange(signature, 15000)) return { advanced: true };
    }
    // A short result list (for example a single small category such as A3
    // MFP) fits on one page and GeM draws no pager at all. Cards that are
    // rendered on page 1, fewer than a full page of 10, with no pager, are the
    // end. On a later page a missing pager is only GeM still loading.
    if (lastReason === "missing" && !gemTransientErrorMessage()) {
      const cards = currentCards();
      if (page === 1 && cards.length > 0 && cards.length < 10 && paginationTotalPages() <= page) {
        return { advanced: false, reason: "end" };
      }
    }
    // GeM occasionally leaves the Next control visually enabled while its
    // Angular click handler stops responding. Its seller list also supports a
    // page hash, so use that as a final navigation fallback and still verify
    // that the bid-card signature actually changed.
    const currentHash = `#page-${page}`;
    const targetHash = `#page-${page + 1}`;
    for (let routeAttempt = 1; routeAttempt <= 1; routeAttempt += 1) {
      // A failed Angular request can leave the address at the target page while
      // the old cards remain rendered. Reset the URL without dispatching an
      // extra hashchange, then emit exactly one verified target-page request.
      if (location.hash.toLowerCase() === targetHash) {
        history.replaceState(history.state, "", `${location.pathname}${location.search}${currentHash}`);
        await sleep(250);
      }
      await waitForGemRemoteActionSlot(5000);
      location.hash = targetHash;
      if (await waitForPageChange(signature, 20000)) return { advanced: true };
    }
    return { advanced: false, reason: lastReason };
  }

  // After a reload GeM is back on page 1. Bring back the saved page without
  // rescanning the pages before it. Used by both scans' recovery.
  async function restoreSavedPage(page, firstPageSignature, report) {
    // Jump straight to the saved page (pager API / numbered page links)
    // instead of walking 1 -> 2 -> ... -> N with Next.
    const jump = await jumpToSavedPage(page, firstPageSignature, async (fromPage, toPage) => {
      await report(`Jumping directly to saved page ${page} (page ${fromPage} -> ${toPage})...`);
    });
    let restored = jump.restored;
    let failure = "direct page jump did not render the saved page";
    const jumpPage = jump.current || 1;
    const jumpSignature = jump.signature || firstPageSignature;
    if (!restored && !gemTransientErrorMessage()) {
      const targetHash = `#page-${page}`;
      if (location.hash.toLowerCase() === targetHash) {
        history.replaceState(history.state, "", `${location.pathname}${location.search}#page-${jumpPage}`);
      }
      await waitForGemRemoteActionSlot(5000);
      location.hash = targetHash;
      restored = await waitForPageChange(jumpSignature, 20000);
      if (!restored) failure = "direct page route did not render new cards";
    }
    // Some GeM sessions update #page-N without asking Angular to replace
    // the cards. Fall back to the real Next control and fast-forward from
    // wherever the jump stopped, without processing intermediate pages.
    if (!restored && !gemTransientErrorMessage()) {
      history.replaceState(history.state, "", `${location.pathname}${location.search}#page-${jumpPage}`);
      let cursorPage = jumpPage;
      let cursorSignature = jumpSignature;
      try {
        while (cursorPage < page) {
          stopIfRequested();
          await report(`Restoring saved page ${page}: moving through GeM pagination (${cursorPage} of ${page}) without rescanning earlier pages...`);
          const advance = await advancePageWithRecovery(cursorSignature, cursorPage);
          if (!advance.advanced) {
            failure = `GeM pagination ended at page ${cursorPage} before saved page ${page}`;
            break;
          }
          cursorPage += 1;
          const restoredCards = await waitForBidCards(60000);
          const nextSignature = restoredCards.map((item) => item.bidNo).join("|");
          if (!nextSignature || nextSignature === cursorSignature) {
            failure = `GeM did not render cards for recovery page ${cursorPage}`;
            break;
          }
          cursorSignature = nextSignature;
        }
        restored = cursorPage === page && Boolean(cursorSignature);
      } catch (error) {
        if (error.code === "GEM_SYNC_STOPPED") throw error;
        failure = error.message || "pagination fast-forward failed";
      }
    }
    return { restored, failure };
  }

  // GeM's "Something went wrong, please try again after some time" banner can
  // also appear while a page's bid cards are still rendering, not just while
  // clicking Next. Reload the tab and resume at the same page, mirroring the
  // pagination recovery below, instead of spinning until an unrecoverable
  // timeout ends the whole scan.
  async function reloadAndResumeDisqualifiedScan(state, message) {
    sessionStorage.setItem("acxxelDisqualifiedResume", JSON.stringify({
      ...state, mode: disqualifiedScanMode, paused: pauseRequested, savedAt: Date.now(),
      partsDone: [...listScanPartsDone],
    }));
    await progress("recovering", message, {
      page: state.page, saved: state.saved, rejected: state.rejected, checked: state.checked, pending: state.pending,
    });
    // Give GeM a short cooldown before rebuilding the same filtered page. An
    // immediate reload after its generic error tends to reproduce the error.
    await sleep(Math.min(8000 + Number(state.serverRecoveryAttempts || 0) * 5000, 30000));
    location.reload();
    await new Promise(() => {});
  }

  const MAX_PAGINATION_RECOVERY_ATTEMPTS = 4;
  const MAX_SERVER_RECOVERY_ATTEMPTS = 8;

  async function advancePageWithRecovery(signature, page, onRetry) {
    let recoveryAttempt = 0;
    while (recoveryAttempt < MAX_PAGINATION_RECOVERY_ATTEMPTS) {
      stopIfRequested();
      const advance = await advancePage(signature, page);
      if (advance.advanced || advance.reason === "end") return advance;
      // The banner prevents advancePage from issuing any request. Repeating
      // that guard cannot recover the tab; let the caller rebuild the list.
      if (advance.reason === "gem-server-error") {
        const error = new Error(`GeM server error blocked pagination on page ${page}.`);
        error.reason = advance.reason;
        throw error;
      }
      // A pager that stays missing means GeM is stuck on "Searching..."; that
      // tab does not recover by itself, so after one same-tab retry let the
      // caller reload instead of waiting several minutes.
      if (advance.reason === "missing" && recoveryAttempt >= 1) {
        const error = new Error(`GeM pagination stayed missing on page ${page} (GeM list still searching).`);
        error.reason = advance.reason;
        throw error;
      }
      recoveryAttempt += 1;
      await onRetry?.(recoveryAttempt, advance.reason);

      // A GeM response may arrive after the click timeout. Check for that late
      // response before clicking Next again, otherwise a second click could
      // accidentally skip a page.
      if (await waitForPageChange(signature, 30000)) {
        return { advanced: true, recovered: true };
      }
      await sleep(Math.min(5000 + recoveryAttempt * 2000, 30000));
    }
    throw new Error(
      `GeM pagination could not recover after page ${page} after ${MAX_PAGINATION_RECOVERY_ATTEMPTS} attempts. `
        + "The scan is incomplete; already saved bids are retained. Refresh the GeM Bid List and start the scan again.",
    );
  }

  async function scanAllPages(resume = null) {
    if (syncing) throw new Error("A GeM bid sync is already running in this tab.");
    syncing = true;
    activeScanType = "disqualified";
    // The START message sets the mode; a reload-resume carries its own.
    if (resume?.mode) disqualifiedScanMode = listScanMode(resume.mode);
    const clarificationScan = disqualifiedScanMode === "clarification";
    const counterOfferScan = disqualifiedScanMode === "counteroffer";
    const combinedScan = disqualifiedScanMode === "combined";
    listScanPartsDone = new Set(combinedScan ? resume?.partsDone || [] : []);
    disqualifiedPending = [];
    stopRequested = false;
    // A GeM recovery reload must not silently undo the user's pause.
    pauseRequested = Boolean(resume?.paused);
    let page = Number(resume?.page || 1);
    let saved = Number(resume?.saved || 0);
    let created = Number(resume?.created || 0);
    let updated = Number(resume?.updated || 0);
    let rejected = Number(resume?.rejected || 0);
    let checked = Number(resume?.checked || 0);
    let totalPages = Number(resume?.totalPages || 0);
    let serverRecoveryAttempts = Number(resume?.serverRecoveryAttempts || 0);
    const pending = new Map((resume?.pending || []).map((item) => [item.bidNo, item]));
    const processed = new Set(resume?.processedBidNos || []);
    const seen = new Set(resume?.seenBidNos || []);
    const visited = new Set();
    try {
      await progress("running", resume
        ? `Restoring the disqualified-bid scan at page ${page} after GeM stopped rendering pagination...`
        : "Preparing the complete GeM bid list...", { page, saved, rejected, checked, pending: [...pending.values()] });
      // Always start from the complete evaluated-bid listing and page 1. Leaving
      // this to the user's current UI state silently syncs only a filtered subset.
      // The Counter Offer scan reads the same list as the Awarded Bid/RA
      // Ranking scan (Bid/RA Awarded); the others read Technical Evaluated.
      // GeM's stage filters act like radio buttons, so selecting one replaces
      // whichever was selected before.
      await applyCompleteBidListFilter({ stage: counterOfferScan ? "awarded" : "technical" });
      await sleep(1500);
      if (page > 1) {
        // A forced location.reload() cold-boots GeM's whole Angular app, which is
        // slower than a normal hash-based page change, so give it a longer window
        // than the routine per-page wait. Page 1 failing to render here is not
        // always accompanied by GeM's "something went wrong" banner text (it can
        // just be a slow/incomplete boot), so retry regardless of that match.
        const firstPageCards = await waitForBidCards(60000, async (seconds) => {
          await progress("running", `Restoring page ${page}: waiting for GeM page 1 to load (${seconds}s)...`, {
            page, saved, rejected, checked,
          });
        });
        const firstPageSignature = firstPageCards.map((item) => item.bidNo).join("|");
        if (!firstPageSignature) {
          if (serverRecoveryAttempts < MAX_SERVER_RECOVERY_ATTEMPTS) {
            const transientError = gemTransientErrorMessage();
            await reloadAndResumeDisqualifiedScan({
              page, saved, created, updated, rejected, checked, totalPages,
              serverRecoveryAttempts: serverRecoveryAttempts + 1,
              processedBidNos: [...processed], seenBidNos: [...seen], pending: [...pending.values()],
            }, transientError
              ? `GeM showed "${transientError}" while restoring page ${page}. Reapplying the required filters and retrying the same page automatically (${serverRecoveryAttempts + 1}/${MAX_SERVER_RECOVERY_ATTEMPTS})...`
              : `GeM's filtered bid list did not finish loading while restoring page ${page}. Reapplying the required filters and retrying the same page automatically (${serverRecoveryAttempts + 1}/${MAX_SERVER_RECOVERY_ATTEMPTS})...`);
          }
          throw new Error("GeM page 1 did not load while restoring the interrupted scan.");
        }
        const { restored, failure: restoreFailure } = await restoreSavedPage(page, firstPageSignature, (message) => (
          progress("running", message, { page, saved, rejected, checked, pending: [...pending.values()] })
        ));
        if (!restored) {
          if (serverRecoveryAttempts < MAX_SERVER_RECOVERY_ATTEMPTS) {
            await reloadAndResumeDisqualifiedScan({
              page, saved, created, updated, rejected, checked, totalPages,
              serverRecoveryAttempts: serverRecoveryAttempts + 1,
              processedBidNos: [...processed], seenBidNos: [...seen], pending: [...pending.values()],
            }, `GeM did not render saved page ${page} (${restoreFailure}). Reapplying the required filters and retrying page ${page} automatically (${serverRecoveryAttempts + 1}/${MAX_SERVER_RECOVERY_ATTEMPTS})...`);
          }
          throw new Error(`GeM did not restore seller-list page ${page} after an automatic reload.`);
        }
        await sleep(1500);
      }
      // Saves one bid's clarification; returns when nothing more is needed,
      // throws when it must be retried.
      const saveClarification = async (result, recordNumber, totalRecords) => {
        if (result.history_sync_error) {
          throw new Error(`Could not read Clarification History for ${result.bid_no}: ${result.history_sync_error}`);
        }
        if (!result.has_clarification) {
          await progress("running", `Checked ${result.bid_no}: no clarification (${recordNumber}/${totalRecords} on page ${page}).`, { page, saved, rejected, checked });
          return;
        }
        // Only pending clarifications are kept; a submitted or closed one
        // is removed from the dashboard if it was there (best effort).
        if (!result.is_pending) {
          await runtimeMessage({ type: "SAVE_GEM_CLARIFICATIONS", results: [result] }).catch(() => {});
          await progress("running", `Checked ${result.bid_no}: ${result.clarification_status || "clarification"} is not pending, not saved (${recordNumber}/${totalRecords} on page ${page}).`, { page, saved, rejected, checked });
          return;
        }
        await progress("running", `Saving clarification bid ${result.bid_no}.`, { page, saved, rejected, checked });
        let response = null;
        for (let saveAttempt = 1; saveAttempt <= 3; saveAttempt += 1) {
          response = await runtimeMessage({ type: "SAVE_GEM_CLARIFICATIONS", results: [result] });
          if (response.saved === 1) break;
          if ((response.rejections || []).some((item) => ["expired_only", "not_pending"].includes(item.reason))) break;
          if (saveAttempt < 3) await sleep(saveAttempt * 2000);
        }
        const skipReason = (response.rejections || []).find((item) => ["expired_only", "not_pending"].includes(item.reason))?.reason;
        if (skipReason) {
          await progress("running", `Checked ${result.bid_no}: ${skipReason === "expired_only" ? "only expired clarification" : "clarification not pending"}, not saved (${recordNumber}/${totalRecords} on page ${page}).`, { page, saved, rejected, checked });
          return;
        }
        if (response.saved !== 1) {
          const reason = (response.rejections || []).map((item) => item.reason).join(", ");
          throw new Error(`${result.bid_no}: clarification save not confirmed by dashboard API${reason ? ` (${reason})` : ""}.`);
        }
        saved += 1;
        created += response.created || 0;
        updated += response.updated || 0;
        await progress("running", `Completed ${result.bid_no}: ${result.clarification_status} (${recordNumber}/${totalRecords} on page ${page}).${result.request_details_error ? ` Request details not read: ${result.request_details_error}` : ""}`, { page, saved, rejected, checked });
        return;
      };
      // Saves one disqualified bid, under the same rule.
      const saveDisqualified = async (result, recordNumber, totalRecords) => {
        if (!result.evaluation_read) {
          throw new Error(result.evaluation_error || "Technical status could not be read; bid has not been classified as qualified or skipped.");
        }
        if (!result.is_disqualified) {
          await progress(
            "running",
            `Checked ${result.bid_no} (${recordNumber}/${totalRecords} on page ${page}).`,
            { page, saved, rejected, checked },
          );
          return;
        }
        if (result.history_sync_error || !result.disqualified_at) {
          throw new Error(`Could not confirm evaluation history for ${result.bid_no}: ${result.history_sync_error || "disqualification date was not read"}. This bid has NOT been classified as old. Reopen the GeM tab and retry the scan.`);
        }
        // Only this calendar year is synced; there is no monthly cutoff.
        if (!isValidDisqualificationDate(result.disqualified_at)) {
          rejected += 1;
          await progress(
            "running",
            `Not saving ${result.bid_no}: disqualification date is outside the current year, invalid, or in the future.`,
            { page, saved, rejected, checked },
          );
          return;
        }
        await progress(
          "running",
          `Saving disqualified bid ${result.bid_no}.`,
          { page, saved, rejected, checked },
        );
        let response = null;
        for (let saveAttempt = 1; saveAttempt <= 3; saveAttempt += 1) {
          response = await runtimeMessage({
            type: "SAVE_GEM_BID_RESULTS",
            results: [result],
          });
          if (response.saved === 1 && response.frontendVisible) break;
          if (saveAttempt < 3) await sleep(saveAttempt * 2000);
        }
        if (response.saved !== 1 || !response.frontendVisible) {
          const reason = (response.rejections || []).map((item) => item.reason).join(", ");
          throw new Error(`${result.bid_no}: save not confirmed by dashboard API${reason ? ` (${reason})` : ""}.`);
        }
        saved += response.saved || 0;
        created += response.created || 0;
        updated += response.updated || 0;
        rejected += response.rejected || 0;
        await progress(
          "running",
          `Completed ${result.bid_no} (${recordNumber}/${totalRecords} on page ${page}).`,
          { page, saved, rejected, checked },
        );
      };
      while (true) {
        stopIfRequested();
        await waitWhilePaused({ page, saved, rejected, checked });
        await progress("running", `Waiting for bid cards from the complete GeM list... ${disqualifiedSaveSummary(saved, created, updated, rejected)}.`, { page, saved, rejected, checked });
        const cards = await waitForBidCards(180000, async (seconds) => {
          await progress(
            "running",
            `Waiting for GeM bid cards to load (${seconds}s)...`,
            { page, saved, checked },
          );
        });
        if (!cards.length) {
          const transientError = gemTransientErrorMessage();
          if (serverRecoveryAttempts < MAX_SERVER_RECOVERY_ATTEMPTS) {
            await reloadAndResumeDisqualifiedScan({
              page, saved, created, updated, rejected, checked, totalPages,
              serverRecoveryAttempts: serverRecoveryAttempts + 1,
              processedBidNos: [...processed], seenBidNos: [...seen], pending: [...pending.values()],
            }, transientError
              ? `GeM showed "${transientError}" while loading page ${page}. Reapplying the required filters and retrying page ${page} automatically (${serverRecoveryAttempts + 1}/${MAX_SERVER_RECOVERY_ATTEMPTS})...`
              : `GeM stopped rendering filtered cards on page ${page}. Reapplying the required filters and retrying page ${page} automatically (${serverRecoveryAttempts + 1}/${MAX_SERVER_RECOVERY_ATTEMPTS})...`);
          }
          throw new Error(
            `GeM Bid List opened, but its bid cards did not load within 180 seconds. ${bidPageDiagnostics()}`,
          );
        }
        // Rendering old cards is not recovery: keep the budget until Next
        // actually succeeds, otherwise a persistent banner loops forever.
        const signature = cards.map((item) => item.bidNo).join("|");
        totalPages = Math.max(totalPages, paginationTotalPages());
        if (visited.has(signature)) {
          throw new Error(`GeM returned an already-scanned bid page at page ${page}; refusing to mark a partial scan complete.`);
        }
        visited.add(signature);
        // Resolve every card on this page before allowing pagination. Retries
        // reacquire live cards because GeM replaces them when modals close.
        // Read each GeM card only once per pass. Reopening the same result/history
        // three times in quick succession was throttling GeM and removing the
        // seller-list pagination. API confirmation still has its own retries.
        for (let attempt = 1; attempt <= 1; attempt += 1) {
          await (counterOfferScan ? extractCounterOfferPage : combinedScan ? extractCombinedPage : clarificationScan ? extractClarificationPage : extractPage)(async (result, recordNumber, totalRecords) => {
            if (processed.has(result.bid_no)) return;
            if (!seen.has(result.bid_no)) { seen.add(result.bid_no); checked += 1; }
            pending.set(result.bid_no, { bidNo: result.bid_no, page, attempts: attempt, reason: "Awaiting save confirmation" });
            try {
              stopIfRequested();
              await waitWhilePaused({ page, saved, rejected, checked });
              if (counterOfferScan) {
                if (result.counter_offer_error) {
                  throw new Error(`Could not read the Online Price Match for ${result.bid_no}: ${result.counter_offer_error}`);
                }
                if (!result.has_counter_offer) {
                  processed.add(result.bid_no);
                  pending.delete(result.bid_no);
                  await progress("running", `Checked ${result.bid_no}: no counter offer (${recordNumber}/${totalRecords} on page ${page}).`, { page, saved, rejected, checked });
                  return;
                }
                // Only pending counter offers are kept; an accepted, declined or
                // ended one is removed from the dashboard if it was there. That
                // clean-up is best effort and never holds the bid for retry.
                if (!result.is_pending) {
                  await progress("running", `Checked ${result.bid_no}: counter offer ${result.counter_offer_status || "closed"} (${recordNumber}/${totalRecords} on page ${page}).`, { page, saved, rejected, checked });
                  await runtimeMessage({ type: "SAVE_GEM_COUNTER_OFFERS", results: [result] }).catch(() => {});
                  processed.add(result.bid_no);
                  pending.delete(result.bid_no);
                  return;
                }
                await progress("running", `Saving counter offer ${result.bid_no}.`, { page, saved, rejected, checked });
                let response = null;
                for (let saveAttempt = 1; saveAttempt <= 3; saveAttempt += 1) {
                  response = await runtimeMessage({ type: "SAVE_GEM_COUNTER_OFFERS", results: [result] });
                  if (response.saved === 1) break;
                  if (saveAttempt < 3) await sleep(saveAttempt * 2000);
                }
                if (response.saved !== 1) {
                  const reason = (response.rejections || []).map((item) => item.reason).join(", ");
                  throw new Error(`${result.bid_no}: counter offer save not confirmed by dashboard API${reason ? ` (${reason})` : ""}.`);
                }
                processed.add(result.bid_no);
                pending.delete(result.bid_no);
                saved += 1;
                created += response.created || 0;
                updated += response.updated || 0;
                await progress("running", `Completed ${result.bid_no}: your offer ${result.our_offer ?? "-"}, L1 ${result.l1_price ?? "-"} (${recordNumber}/${totalRecords} on page ${page}).`, { page, saved, rejected, checked });
                return;
              }
              if (combinedScan) {
                // Both halves are tried; the bid is done once both are saved
                // (or need no saving). A failed half is retried on its own.
                const failures = [];
                for (const [part, label, half, save] of [
                  ["d", "Disqualified", result.disqualified, saveDisqualified],
                  ["c", "Clarification", result.clarification, saveClarification],
                ]) {
                  if (!half || listScanPartsDone.has(`${part}:${result.bid_no}`)) continue;
                  try {
                    await save(half, recordNumber, totalRecords);
                    listScanPartsDone.add(`${part}:${result.bid_no}`);
                  } catch (error) {
                    if (error.code === "GEM_SYNC_STOPPED") throw error;
                    failures.push(`${label}: ${error.message}`);
                  }
                }
                if (failures.length) throw new Error(failures.join(" | "));
              } else if (clarificationScan) {
                await saveClarification(result, recordNumber, totalRecords);
              } else {
                await saveDisqualified(result, recordNumber, totalRecords);
              }
              processed.add(result.bid_no);
              pending.delete(result.bid_no);
            } catch (error) {
              if (error.code === "GEM_SYNC_STOPPED") throw error;
              pending.set(result.bid_no, { bidNo: result.bid_no, page, attempts: attempt, reason: error.message });
              await progress("running", `Retry required for ${result.bid_no}: ${error.message}`, { page, saved, rejected, checked, pending: [...pending.values()] });
            }
          }, processed);
          // A card disappearing during a GeM refresh must not silently disappear
          // from the page's accounting either.
          for (const card of cards) {
            if (!processed.has(card.bidNo) && !pending.has(card.bidNo)) {
              pending.set(card.bidNo, { bidNo: card.bidNo, page, attempts: attempt, reason: "Card disappeared during page refresh" });
            }
          }
          const pagePending = [...pending.values()].filter((item) => item.page === page);
          if (!pagePending.length) break;
          if (attempt < 1) await sleep(1500 * attempt);
        }
        const pagePending = [...pending.values()].filter((item) => item.page === page);
        const firstPending = pagePending[0];
        const pendingDetail = firstPending
          ? ` First unresolved: ${firstPending.bidNo}: ${String(firstPending.reason || "unknown reason").slice(0, 240)}.`
          : "";
        await progress("running", `Scanned page ${page}. Checked ${checked}; ${disqualifiedSaveSummary(saved, created, updated, rejected)}. ${pending.size} unresolved bids retained for retry; continuing remaining pages.${pendingDetail}`, { page, saved, rejected, checked, pending: [...pending.values()] });
        let advance;
        // GeM rate-limits rapid page changes with its generic server-error
        // banner. Pause 3-5s (with jitter) before each Next click.
        await sleep(3000 + Math.floor(Math.random() * 2000));
        stopIfRequested();
        try {
          advance = await advancePageWithRecovery(signature, page, async (attempt, reason) => {
            await progress(
              "running",
              `GeM pagination on page ${page} is ${reason}; retrying in the same tab before any reload (${attempt}/${MAX_PAGINATION_RECOVERY_ATTEMPTS})...`,
              { page, saved, rejected, checked, pending: [...pending.values()] },
            );
          });
        } catch (paginationError) {
          if (paginationError.code === "GEM_SYNC_STOPPED") throw paginationError;
          const retryCurrentPage = paginationError.reason === "gem-server-error" && pagePending.length > 0;
          const resumePage = retryCurrentPage ? page : page + 1;
          const nextServerRecoveryAttempts = serverRecoveryAttempts + 1;
          if (nextServerRecoveryAttempts <= MAX_SERVER_RECOVERY_ATTEMPTS) {
            await reloadAndResumeDisqualifiedScan({
              page: resumePage,
              saved,
              created,
              updated,
              rejected,
              checked,
              totalPages,
              serverRecoveryAttempts: nextServerRecoveryAttempts,
              processedBidNos: [...processed],
              seenBidNos: [...seen],
              pending: [...pending.values()],
            }, `GeM pagination failed on page ${page}. Cooling down, reloading the list and resuming at page ${resumePage} (${nextServerRecoveryAttempts}/${MAX_SERVER_RECOVERY_ATTEMPTS})...`);
          }
          throw paginationError;
        }
        if (!advance.advanced) {
          if (totalPages > page) throw new Error(`Scan incomplete: stopped at page ${page}, but pagination showed at least ${totalPages} pages.`);
          break;
        }
        page += 1;
        serverRecoveryAttempts = 0;
      }
      if (pending.size) {
        throw new Error(`All available pages scanned, but ${pending.size} bids still need retry: ${[...pending.values()].map((item) => `${item.bidNo} (page ${item.page}): ${item.reason}`).join(" | ")}. Saved bids are retained; scan is not complete.`);
      }
      await progress(
        "complete",
        `Full GeM scan complete. Checked ${checked} bids; ${disqualifiedSaveSummary(saved, created, updated, rejected)}.`,
        { page, saved, rejected, checked },
      );
      sessionStorage.removeItem("acxxelDisqualifiedResume");
    } catch (error) {
      if (error.code === "GEM_SYNC_STOPPED") {
        await progress("stopped", `GeM bid sync stopped by user. ${disqualifiedSaveSummary(saved, created, updated, rejected)}.`, { page, saved, rejected, checked, pending: [...pending.values()] });
        sessionStorage.removeItem("acxxelDisqualifiedResume");
        return;
      }
      sessionStorage.removeItem("acxxelDisqualifiedResume");
      await progress("failed", error.message || "GeM bid sync failed.", { page, saved, rejected, checked, pending: [...pending.values()] });
      error.syncProgressReported = true;
      throw error;
    } finally {
      syncing = false;
      activeScanType = "";
      disqualifiedScanMode = "disqualified";
    }
  }

  const OPPORTUNITY_PRODUCTS = [
    ["desktop", /^entry\s+and\s+mid\s+level\s+deskto(?:p(?:\s+com(?:p(?:uter)?)?)?)?$/i],
    ["desktop", /^high\s+end\s+deskto(?:p(?:\s+com(?:p(?:uter)?)?)?)?$/i],
    ["desktop", /^advanced\s+deskto(?:ps?)?$/i],
    ["aio", /^all\s+in\s+one\s+personal\s+computers$/i],
    ["workstation", /^fixed\s+computer\s+workstation(?:\s*\(v\d+\))?$/i],
    // GeM now adds "/ Consumables for Printers" to the category name.
    ["toner", /^toner\s+cartridges?\s*(?:\/|and)\s*ink\s+cartridges?(?:\s*\/\s*consum[a-z]*(?:\s+for(?:\s+p[a-z]*)?)?)?$/i],
    ["printer", /^a4\b(?=[\s\S]*(?:multifunction|\bmfp\b))(?=[\s\S]*(?:printer|\bp\b))[\s\S]*$/i],
  ];
  // UP-only products (A3 MFP, Scanners (V3), Wide Format CAD/GIS Plotter
  // Printer): alone they follow no rule but delivery in Uttar Pradesh; inside
  // a bunch the bunch keeps its usual rules and must also be delivered in UP.
  const A3_PRODUCTS = [
    ["a3_mfp", /^a3\b(?=[\s\S]*(?:multifunction|\bmfp\b))(?=[\s\S]*(?:printer|\bp\b))[\s\S]*$/i],
    ["scanner", /^scanners?(?:\s*\(?\s*v3\s*\)?)?$/i],
    ["plotter", /^wide\s+format\s+cad\s*(?:\/|and)?\s*gis\s+plotter(?:\s+p[a-z]*)?(?:\s*\(\s*v\d+\s*\))?$/i],
  ];
  const UP_ONLY_PRODUCTS = new Set(A3_PRODUCTS.map(([product]) => product));
  // UPS categories are received only inside a bunch bid, never on their own,
  // and only under these exact GeM names.
  const BUNCH_ONLY_PRODUCTS = [
    ["ups", /^line\s+interactive\s+ups\s+with\s+avr\s*\(v2\)$/i],
    ["ups", /^online\s+ups\s*\(\s*(?:≤|<=|&le;|<|\?|�)\s*10\s*kva\s*\)\s+with(?:out)?\s+battery\s+conforming\s+to\s+is\s+16242\s*\(\s*part\s+1\s*\)$/i],
  ];
  const AIO_PERSONAL_COMPUTERS = "All In One Personal Computers";
  const OPPORTUNITY_CATEGORIES = [
    ["Entry/Mid Desktop", "Entry and Mid Level Desktop", /entry\s+and\s+mid.*desktop/i],
    ["High-End Desktop", "High End Desktop", /high\s+end.*desktop/i],
    ["Advanced Desktops", "Advanced Desktops", /advanced\s+desktops?/i],
    ["Workstation", "Fixed Computer Workstation", /fixed\s+computer\s+workstation/i],
    ["Printer", "A4 and Legal Size Multifunction Printer", /a4\s+and\s+legal\s+size\s+multifunction\s+printer/i],
    ["Toner", "Toner Cartridges / Ink Cartridges", /toner\s+cartridges?\s*(?:\/|and)\s*ink\s+cartridges?/i],
    ["AIO", AIO_PERSONAL_COMPUTERS, /^all\s+in\s+one\s+personal\s+computers$/i],
    ["A3 MFP", "A3 Size Multifunction Printer", /a3\s+size\s+multifunction\s+printer/i],
    ["Scanner", "Scanners", /^scanners?\s*\(?\s*v3\b/i],
    ["Plotter", "Wide Format CAD", /wide\s+format\s+cad\s*\/?\s*gis\s+plotter/i],
  ];

  // Printer bids are received at any quantity and however far off they end;
  // Workstation bids at any quantity. Every other rule still applies.
  // UP-only products have neither rule (their only rule is delivery in UP).
  const NO_MINIMUM_QUANTITY_PRODUCTS = new Set(["printer", "workstation", ...UP_ONLY_PRODUCTS]);
  const NO_DAY_LIMIT_PRODUCTS = new Set(["printer", ...UP_ONLY_PRODUCTS]);

  // Uttar Pradesh PIN codes: 201xxx-285xxx, less the Uttarakhand ranges
  // inside them (246, 248, 249, 263 and parts of 244, 247 and 262).
  function upDeliveryPin(pin) {
    const value = Number(pin);
    const prefix = Math.floor(value / 1000);
    if (prefix < 201 || prefix > 285) return false;
    if ([246, 248, 249, 263].includes(prefix)) return false;
    if (value >= 244712 && value <= 244717) return false;
    if (value >= 247656 && value <= 247699) return false;
    if ((value >= 262308 && value <= 262311) || (value >= 262401 && value <= 262406) || (value >= 262501 && value <= 262599)) return false;
    return true;
  }

  // A Printer bid in which any printer's Printer Technology is only Inkjet is
  // not received, even when another printer in it is Laser. A printer whose
  // own row also allows Electrophotography/Xerography (Laser/LED) is fine,
  // and so is a bid whose technology could not be read.
  function inkjetOnlyPrinter(flat) {
    return [...flat.matchAll(/Print(?:er|ing)?\s+Technology\s*:?\s*((?:(?!Print(?:er|ing)?\s+Technology).){0,120})/gi)]
      .map((match) => match[1].split(/Type\s+of\s+Printing/i, 1)[0])
      .some((value) => /ink\s*-?\s*jet/i.test(value) && !/laser|\bled\b|electro\s*-?\s*photo|xerograph/i.test(value));
  }

  // Our items as GeM names them in a schedule-wise bid's "Evaluation
  // Schedules" table (Schedule N, Estimated Value, Item/Category, Quantity).
  const SCHEDULE_ITEM_NAMES = [
    ["desktop", /^entry\s+and\s+mid\s+level\s+desktop\s+computer/i],
    ["desktop", /^high\s+end\s+desktop\s+computer/i],
    ["desktop", /^advanced\s+desktops?/i],
    ["aio", /^all\s+in\s+one\s+personal\s+computers\b/i],
    ["workstation", /^fixed\s+computer\s+workstation/i],
    ["toner", /^toner\s+cartridges?\s*(?:\/|and)\s*ink\s+cartridges?/i],
    ["printer", /^a4\s+and\s+legal\s+size\s+multifunction\s+printer\s*\(\s*mfp\s*\)/i],
    ["a3_mfp", /^a3\s+size\s+multifunction\s+printer\s*\(\s*mfp\s*\)/i],
    ["scanner", /^scanners?\s*\(\s*v3\s*\)/i],
    ["plotter", /^wide\s+format\s+cad\s*\/?\s*gis\s+plotter(?:\s+printers?)?/i],
  ];

  // Our schedules of a schedule-wise bid, each with its own quantity.
  function ourSchedules(flat) {
    const start = flat.search(/Evaluation\s+Schedules/i);
    if (start < 0) return [];
    const table = flat.slice(start).split(/Technical\s+Specifications|Consignees?\s*\/\s*Reporting/i, 1)[0];
    return table.split(/\bSchedule\s+\d+\s+/i).slice(1).map((row) => {
      const item = row.replace(/^\d+(?:\.\d+)?\s+/, "");
      const named = SCHEDULE_ITEM_NAMES.map(([product, pattern]) => [product, item.match(pattern)]).find(([, match]) => match);
      if (!named) return null;
      const quantity = Number(item.slice(named[1][0].length).match(/^\s*(?:\(\s*v\d+\s*\)\s*)?(\d+)\b/i)?.[1] || 0);
      return { product: named[0], quantity };
    }).filter(Boolean);
  }

  function opportunityFromText(bidNo, raw, cardStartDate = "", cardQuantity = 0) {
    const flat = String(raw || "").replace(/[\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim();
    const bounded = (start, end) => flat.match(new RegExp(`${start}\\s*:?\\s*(.+?)(?=${end})`, "i"))?.[1]?.trim() || "";
    const quantity = Number(flat.match(/\bTotal\s+Quantity\s*:?\s*(\d+)\b/i)?.[1]
      || cardQuantity
      || flat.match(/\bQuantity\s*:?\s*(\d+)\b/i)?.[1] || 0);
    const itemName = bounded(
      "Item\\s+Category",
      "(?:Minimum\\s+Average|Years?\\s+of\\s+Past|MSE\\s+Relaxation|Startup\\s+Relaxation|Bidder\\s+Turnover|$)"
    ) || bounded("Items?", "(?:Quantity|Department|Start\\s+Date|End\\s+Date|$)");
    const englishItemName = itemName.split(/[\u0900-\u097f]/, 1)[0];
    const qMarkers = [...englishItemName.matchAll(/\(Q\d+\)/gi)];
    const cleanItemName = (qMarkers.length ? englishItemName.slice(0, qMarkers.at(-1).index + qMarkers.at(-1)[0].length) : englishItemName)
      .replace(/\s*\(Q\d+\)\s*/gi, "")
      .replace(/\s*,\s*/g, ", ")
      .trim().replace(/^,|,$/g, "").trim();
    const categories = cleanItemName.split(/\s*,\s*/).map((value) => value.trim()).filter(Boolean);
    const isBunch = categories.length > 1;
    // A3 MFP alone follows no rule except delivery in Uttar Pradesh: no PAC,
    // quantity, blocked-location or 120-day rule.
    const isA3 = !isBunch && A3_PRODUCTS.some(([, pattern]) => pattern.test(categories[0] || ""));
    if (
      !isA3 && (
        /(?:\(\s*PAC\s*Only\s*\)|\bPAC\s*Only\b)/i.test(englishItemName)
        || /\bIs\s+PAC\s*:?\s*(?:Yes|True)\b/i.test(flat)
      )
    ) return { reject: "pac" };
    const matchedProducts = categories.map((category) => (
      OPPORTUNITY_PRODUCTS.find(([, pattern]) => pattern.test(category))
      || A3_PRODUCTS.find(([, pattern]) => pattern.test(category))
      || (isBunch ? BUNCH_ONLY_PRODUCTS.find(([, pattern]) => pattern.test(category)) : null)
      || null
    ));
    const hasA3 = matchedProducts.some((match) => UP_ONLY_PRODUCTS.has(match?.[0]));
    // GeM "Evaluation Method: Item wise evaluation": every item is its own
    // schedule and a seller quotes only its own items, so the bunch's other
    // categories do not matter. GeM writes it as "Evaluation Method Item wise
    // evaluation" or "Evaluation Method ( Item Wise Evaluation Method )".
    // ("Contract will be awarded schedulewise" is printed for group wise
    // evaluation too, so it does not tell.)
    const scheduleWise = isBunch
      && /Evaluation\s+Method\s*:?\s*\(?\s*Item\s*-?\s*wise\s+evaluation/i.test(flat);
    // Every category must be one of ours; inside a bunch bid (several item
    // categories) a UPS category is allowed too, and in a schedule-wise bunch
    // any category. A bunch needs at least one of our products and is filed
    // under the first one.
    const product = matchedProducts.find((match) => match && match[0] !== "ups");
    if (!categories.length || (!scheduleWise && matchedProducts.some((match) => !match)) || !product) return { reject: "product" };
    // A schedule-wise bid with only one item of ours follows the single-item
    // quantity rule on that item's schedule: 5 units, unless it is a product
    // with no minimum; its table unread, it is rejected like an unread
    // quantity. With two or more of our items (a UPS counts as one), like any
    // bunch, no quantity rule applies.
    const schedules = scheduleWise ? ourSchedules(flat) : [];
    const ourItemCount = matchedProducts.filter(Boolean).length;
    if (scheduleWise && ourItemCount === 1 && !NO_MINIMUM_QUANTITY_PRODUCTS.has(product[0])) {
      const ownQuantity = schedules.find((schedule) => schedule.product === product[0])?.quantity || 0;
      if (!ownQuantity) return { reject: "quantity_unread" };
      if (ownQuantity < 5) return { reject: "quantity" };
    }
    // No quantity rule applies to a bunch, which lists a quantity per item
    // (often 1 each). A single item whose quantity could not be read is
    // rejected rather than risk saving a small one; bids below 5 units are
    // not received, except Printer and Workstation.
    if (!isBunch && !isA3 && !quantity) return { reject: "quantity_unread" };
    if (!isBunch && quantity < 5 && !NO_MINIMUM_QUANTITY_PRODUCTS.has(product[0])) return { reject: "quantity" };
    // Bunch bids too: a printer anywhere in the bid is checked.
    if (matchedProducts.some((match) => match?.[0] === "printer") && inkjetOnlyPrinter(flat)) return { reject: "inkjet" };
    const deliveryText = bounded(
      "Consignees?/Reporting\\s+Officer\\s+and\\s+Quantity",
      "(?:Special\\s+terms|Buyer\\s+Added|Technical\\s+Specifications|$)"
    ) || bounded("(?:Consignee|Delivery)\\s+Address", "(?:Quantity|Delivery\\s+Days|$)");
    const pins = deliveryText.match(/\b[1-9]\d{5}\b/g) || [];
    const normalizedDelivery = deliveryText.toLowerCase();
    if (hasA3) {
      // Any bid with an A3 MFP (alone or in a bunch): every consignee must be
      // in Uttar Pradesh; an unreadable address is not received.
      const inUp = pins.length
        ? pins.every(upDeliveryPin)
        : /uttar\s*pradesh/i.test(deliveryText) && !/uttara?khand/i.test(deliveryText);
      if (!inUp) return { reject: "location" };
    } else if (pins.length) {
      if (pins.some((pin) => ACXXEL_BLOCKED_DELIVERY_PINS.has(pin))) return { reject: "location" };
    } else {
      const blockedDistrict = [...ACXXEL_BLOCKED_DELIVERY_DISTRICTS].some((district) => normalizedDelivery.includes(district));
      if (blockedDistrict) return { reject: "location" };
      const blockedState = [...ACXXEL_BLOCKED_DELIVERY_STATES].some((state) => normalizedDelivery.includes(state));
      if (blockedState) return { reject: "location" };
    }
    const indianDateTime = "(\\d{2}[-/]\\d{2}[-/]\\d{4}(?:\\s+\\d{1,2}:\\d{2}(?::\\d{2})?\\s*(?:AM|PM)?)?)";
    let endDate = dateFrom(flat.match(new RegExp(`Bid\\s+End\\s+Date(?:/Time)?\\s*:?\\s*${indianDateTime}`, "i"))?.[1])
      || dateFrom(flat.match(new RegExp(`(?:Bid\\s+End|End\\s+Date)[^\\d]{0,60}${indianDateTime}`, "i"))?.[1]);
    const validityDays = Number(flat.match(/Bid\s+Offer\s+Validity\s*\(From\s+End\s+Date\)\s*:?\s*(\d+)\s*\(?Days?/i)?.[1] || 0);
    if (!endDate) {
      const futureDates = [...flat.matchAll(/\b\d{2}[-/]\d{2}[-/]\d{4}(?:\s+\d{2}:\d{2}(?::\d{2})?)?/g)]
        .map((match) => dateFrom(match[0]))
        .filter(Boolean)
        .sort((a, b) => Date.parse(a) - Date.parse(b));
      endDate = futureDates.find((value) => Date.parse(value) > Date.now()) || "";
    }
    const endTime = Date.parse(endDate || "");
    if (endTime && endTime <= Date.now()) return { reject: "expired" };
    if (!endTime && !validityDays) return { reject: "date" };
    // A bunch is free of the day limit only when every product in it is.
    if (
      matchedProducts.some((match) => match && match[0] !== "ups" && !NO_DAY_LIMIT_PRODUCTS.has(match[0]))
      && (validityDays > 120 || (endTime && endTime - Date.now() > 120 * 86400000))
    ) return { reject: "over120" };
    // The seller-list card is the authoritative current Start Date, including
    // corrigendum changes. Several valid GeM PDFs render their Dated value as
    // glyphs that PyMuPDF cannot extract, so use the PDF value only as a
    // fallback when the card itself did not expose a date.
    const bidDate = cardStartDate
      || dateFrom(flat.match(new RegExp(`(?:Dated|Bid\\s+Start\\s+Date(?:/Time)?)\\s*:?\\s*${indianDateTime}`, "i"))?.[1]);
    if (!bidDate) return { reject: "date" };
    const now = new Date();
    const lastAllowedDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    if (Date.parse(bidDate) >= lastAllowedDate.getTime()) {
      return { reject: "date" };
    }
    return {
      eligible: true,
      bid_no: bidNo,
      bid_date: bidDate,
      end_date: endDate,
      product_name: cleanItemName.slice(0, 500),
      product_type: product[0],
      is_bunch: isBunch,
      schedule_wise: scheduleWise,
      // A schedule-wise bid counts only our own schedules, when its table was read.
      quantity: scheduleWise && schedules.length ? schedules.reduce((sum, schedule) => sum + schedule.quantity, 0) : quantity,
      offer_validity_days: validityDays || null,
      department: bounded("Department\\s+Name", "(?:Organisation|Office|Contact|Buyer|Item\\s+Category|$)"),
      delivery_pincode: pins[0] || "",
    };
  }

  function bidDetailUrl(bidNo, card) {
    const link = [...card.querySelectorAll("a[href]")].find((node) => (
      normalizeBidNo(text(node)) === bidNo || text(node).includes(bidNo)
    ));
    if (!link) return "";
    try { return new URL(link.getAttribute("href"), location.href).href; } catch { return ""; }
  }

  async function opportunityFromBidDetail(bidNo, card) {
    const url = bidDetailUrl(bidNo, card);
    if (!url || !/^https:\/\/[^/]*gem\.gov\.in\//i.test(url)) return { reject: "detail" };
    const cardStartDate = opportunityCardStartDate(card);
    let response;
    try {
      await waitForGemRemoteActionSlot();
      response = await runtimeMessage({ type: "READ_GEM_BID_DETAIL", url, bidNo });
    } catch (error) {
      const message = String(error?.message || error);
      if (/HTTP\s+(?:401|403)\b/i.test(message)) {
        throw new Error("GeM session expired or access was denied. Please log in to GeM again.");
      }
      // One unreadable or non-PDF document skips only that bid; it is not
      // marked as read, so the next scan tries it again.
      if (/no tab with id|tab.*(?:closed|not found)|invalid tab id|GeM bid document (?:returned HTTP|could not be read|is not a PDF|is larger than)|failed to fetch|networkerror/i.test(message)) {
        return { reject: "detail" };
      }
      throw error;
    }
    if (!response.detailText) return { reject: "detail" };
    const opportunity = opportunityFromText(bidNo, response.detailText, cardStartDate, opportunityCardQuantity(card));
    if (opportunity?.eligible) {
      opportunity.pdf_url = url;
      // Prefer the card's End Date: after a corrigendum it is the current one.
      const cardEndDate = opportunityCardEndDate(card);
      if (cardEndDate) {
        if (Date.parse(cardEndDate) <= Date.now()) return { reject: "expired" };
        opportunity.end_date = cardEndDate;
      }
    }
    return opportunity;
  }

  function corrigendumControl(card) {
    return [...card.querySelectorAll("a, button, [role=button], [ng-click], [data-ng-click]")]
      .filter(visible)
      .find((node) => /^view\s+corrigendum$/i.test(text(node))) || null;
  }

  function openCorrigendumModal() {
    return [...document.querySelectorAll("[role=dialog], .modal.show, .modal.in, .bootbox, .ngdialog-content, .modal-dialog")]
      .filter(visible)
      .find((node) => text(node) && !/reason for technical evaluation/i.test(text(node))) || null;
  }

  async function closeCorrigendumModal(modal) {
    const close = [...modal.querySelectorAll("button, a, [role=button], .close, [data-dismiss], [data-bs-dismiss]")]
      .filter(visible)
      .find((node) => /^(?:ok|close|x|×)$/i.test(text(node))
        || node.hasAttribute("data-dismiss") || node.hasAttribute("data-bs-dismiss")
        || /\bclose\b/i.test(node.getAttribute("aria-label") || ""));
    if (close) activateControl(close);
    const end = Date.now() + 5000;
    while (Date.now() < end) {
      if (!openCorrigendumModal()) return true;
      await sleep(150);
    }
    return false;
  }

  // Clicks the card's View Corrigendum link. GeM answers either with "No
  // corrigendum found for this bid" or with the corrigendum details. Returns
  // has_corrigendum: null when the popup could not be read, so a flaky read
  // never changes what the dashboard already shows.
  async function corrigendumFor(bidNo, card) {
    const unknown = { has_corrigendum: null };
    const liveCard = currentCards().find((item) => item.bidNo === bidNo)?.card || card;
    const control = corrigendumControl(liveCard);
    if (!control) return unknown;
    const stale = openCorrigendumModal();
    if (stale && !await closeCorrigendumModal(stale)) return unknown;
    await waitForGemRemoteActionSlot();
    if (gemTransientErrorMessage()) return unknown;
    activateControl(control);
    let lastBody = "";
    let stableChecks = 0;
    const end = Date.now() + 10000;
    while (Date.now() < end) {
      stopIfRequested();
      await sleep(250);
      if (gemTransientErrorMessage()) break;
      const modal = openCorrigendumModal();
      if (!modal) continue;
      const body = text(modal);
      if (/no\s+corrigendum\s+found/i.test(body)) {
        await closeCorrigendumModal(modal);
        return { has_corrigendum: false };
      }
      // The details are loaded after the popup opens; read them only once
      // the popup text has stopped changing.
      stableChecks = body === lastBody && !/loading|please\s+wait/i.test(body) ? stableChecks + 1 : 0;
      lastBody = body;
      if (stableChecks >= 3) {
        await closeCorrigendumModal(modal);
        return { has_corrigendum: true };
      }
    }
    const leftOpen = openCorrigendumModal();
    if (leftOpen) await closeCorrigendumModal(leftOpen);
    return unknown;
  }

  function bidSearchInput() {
    return queryAllSearchableRoots('input[type="text"], input[type="search"], input:not([type])')
      .filter((input) => visible(input) && !input.disabled && !input.readOnly)
      .filter((input) => !input.closest(
        "[role=dialog], .modal, .ui-select-container, .multiSelect, .dropdown-menu, [class*=multiselect]"
      ))
      .find((input) => /search|bid\s*(?:no|number)|keyword/i.test([
        input.placeholder, input.name, input.id,
        input.getAttribute("aria-label"), input.getAttribute("ng-model"),
      ].filter(Boolean).join(" "))) || null;
  }

  async function submitBidSearch(input, value) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (setter) setter.call(input, value); else input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await waitForGemRemoteActionSlot();
    const group = input.closest("form, .input-group, [class*=search]") || input.parentElement;
    const button = [...(group?.querySelectorAll("button, [role=button], a, i, span") || [])]
      .filter(visible)
      .find((node) => /search/i.test([
        text(node), node.getAttribute("title"), node.getAttribute("aria-label"),
        typeof node.className === "string" ? node.className : node.className?.baseVal,
      ].filter(Boolean).join(" ")));
    if (button) {
      activateControl(button.closest("button, [role=button], a") || button);
      return;
    }
    for (const type of ["keydown", "keypress", "keyup"]) {
      input.dispatchEvent(new KeyboardEvent(type, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
    }
  }

  async function findBidBySearch(bidNo, input) {
    await submitBidSearch(input, bidNo);
    const end = Date.now() + 20000;
    while (Date.now() < end) {
      stopIfRequested();
      await sleep(500);
      if (gemTransientErrorMessage()) return null;
      const match = currentCards().find((item) => item.bidNo === bidNo);
      if (match) return match.card;
    }
    return null;
  }

  // A corrigendum can be issued days after a bid was received, and later scans
  // skip already-read bids. Search each active dashboard bid that has no
  // corrigendum yet and click only its View Corrigendum link (no PDF download).
  async function recheckSavedCorrigenda(skipBids, context) {
    const summary = { checked: 0, found: 0, notFound: 0, error: "" };
    const pending = (await runtimeMessage({ type: "GET_CORRIGENDUM_PENDING" })).bidNos || [];
    const bids = pending.filter((bidNo) => !skipBids[bidNo]);
    if (!bids.length) return summary;
    const input = bidSearchInput();
    if (!input) {
      summary.notFound = bids.length;
      summary.error = "GeM bid search box was not found";
      return summary;
    }
    try {
      for (const [index, bidNo] of bids.entries()) {
        stopIfRequested();
        await waitWhilePaused(context);
        await progress("running", `Checking saved bid ${bidNo} for a new corrigendum (${index + 1}/${bids.length})...`, context);
        const card = await findBidBySearch(bidNo, bidSearchInput() || input);
        // A bid outside the selected category is checked when its category is scanned.
        if (!card) { summary.notFound += 1; continue; }
        const result = await corrigendumFor(bidNo, card);
        summary.checked += 1;
        if (result.has_corrigendum) {
          // Send the card's current dates too: a corrigendum usually moves
          // the End Date, and the dashboard must show the new one.
          const liveCard = currentCards().find((item) => item.bidNo === bidNo)?.card || card;
          await runtimeMessage({
            type: "MARK_GEM_CORRIGENDUM",
            bidNos: [bidNo],
            bids: [{
              bid_no: bidNo,
              bid_date: opportunityCardStartDate(liveCard),
              end_date: opportunityCardEndDate(liveCard),
            }],
          });
          summary.found += 1;
        }
      }
    } finally {
      // Leaving a bid number in the search box would filter the next scan.
      const current = bidSearchInput();
      if (current?.value) await submitBidSearch(current, "").catch(() => {});
    }
    return summary;
  }

  async function selectLatestBidSort() {
    const selects = [...document.querySelectorAll("select")].filter(visible);
    for (const select of selects) {
      const options = [...select.options];
      const latest = options.find((option) => /bid\s+start\s+date\s*:\s*latest\s+first/i.test(text(option)))
        || options.find((option) => /bid.*latest\s+first/i.test(text(option)));
      if (!latest) continue;
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
      if (setter) setter.call(select, latest.value); else select.value = latest.value;
      await waitForGemRemoteActionSlot();
      select.dispatchEvent(new Event("input", { bubbles: true }));
      select.dispatchEvent(new Event("change", { bubbles: true }));
      await sleep(3000);
      if (!/latest\s+first/i.test(text(select.selectedOptions?.[0]))) {
        throw new Error("GeM Sort by could not be changed to Latest First.");
      }
      return true;
    }
    // GeM renders Sort by as an Angular/Bootstrap custom dropdown rather than
    // a native select (button label + menu items).
    const exact = (pattern) => searchableDocuments().flatMap((root) => [...root.querySelectorAll(
      "button, a, [role=button], li, span, div, [class*=dropdown]"
    )]).filter(visible).filter((node) => pattern.test(text(node)))
      .sort((a, b) => text(a).length - text(b).length);
    let current = exact(/Bid\s+(?:Start|End)\s+Date\s*:\s*(?:Latest|Oldest)\s+First/i)[0];
    if (!current) {
      const sortLabel = exact(/Sort\s+by\s*:/i)[0];
      current = sortLabel?.parentElement?.querySelector("button, [role=button], a") || null;
    }
    if (!current) return false;
    activateControl(current);
    await sleep(500);
    const latestOption = exact(/Bid\s+Start\s+Date\s*:\s*Latest\s+First/i)
      .find((node) => node !== current);
    if (!latestOption) return false;
    await waitForGemRemoteActionSlot();
    activateControl(latestOption);
    const end = Date.now() + 10000;
    while (Date.now() < end) {
      await sleep(250);
      const selected = exact(/Bid\s+Start\s+Date\s*:\s*Latest\s+First/i)
        .find((node) => !node.closest(".dropdown-menu, [role=menu]"));
      if (selected) return true;
    }
    return false;
  }

  async function applyOpportunityFilters() {
    const inputFor = (pattern) => [...document.querySelectorAll('input[type="checkbox"], input[type="radio"]')]
      .find((input) => {
        const label = input.id ? document.querySelector(`label[for="${CSS.escape(input.id)}"]`) : input.closest("label");
        return pattern.test(text(label || input.parentElement));
      });
    const ongoing = inputFor(/^ongoing\s+bids?\s+available\s+for\s+participation$/i);
    if (ongoing && !ongoing.checked) { await waitForGemRemoteActionSlot(); ongoing.click(); await sleep(2500); }
    const ongoingRa = inputFor(/^ongoing\s+ras?\s+available\s+for\s+participation$/i);
    if (ongoingRa?.checked && ongoingRa.type === "checkbox") { await waitForGemRemoteActionSlot(); ongoingRa.click(); await sleep(2000); }
    const submitted = inputFor(/already\s+submitted|participated/i);
    if (submitted?.checked && submitted.type === "checkbox") { await waitForGemRemoteActionSlot(); submitted.click(); await sleep(2000); }
    const evaluated = inputFor(/^technical\s+evaluated$/i);
    if (evaluated?.checked && evaluated.type === "checkbox") { await waitForGemRemoteActionSlot(); evaluated.click(); await sleep(2000); }
    const all = inputFor(/^all\s+bids?\/ras?$/i);
    if (all && !all.checked) { await waitForGemRemoteActionSlot(); all.click(); await sleep(2500); }
    const sortedAutomatically = await selectLatestBidSort();
    if (!sortedAutomatically) {
      await progress(
        "running",
        "Using the current GeM sort. Keep Bid Start Date: Latest First selected manually.",
        { page: 1, saved: 0 },
      );
    }
    await waitForGemRemoteActionSlot(5000);
    location.hash = "page-1";
    await sleep(2500);
    return sortedAutomatically;
  }

  function categorySelectContainer() {
    const heading = [...document.querySelectorAll("div, span, label, p")]
      .filter(visible).find((node) => /^by\s+category\s*:?$/i.test(text(node)));
    if (!heading) return null;
    const candidates = [...document.querySelectorAll(
      ".ui-select-container, .multiSelect, .dropdown-multiselect, [class*=multiselect]"
    )].filter(visible);
    const noneSelected = [...document.querySelectorAll("button, [role=button], a")]
      .filter(visible).find((node) => /^none\s+selected$/i.test(text(node)));
    if (noneSelected) {
      return noneSelected.closest(
        ".ui-select-container, .multiSelect, .dropdown-multiselect, [class*=multiselect]"
      ) || noneSelected.parentElement;
    }
    const below = candidates.filter((node) => node.getBoundingClientRect().top >= heading.getBoundingClientRect().bottom - 4);
    return (below.length ? below : candidates).sort((a, b) => (
      Math.abs(a.getBoundingClientRect().top - heading.getBoundingClientRect().bottom)
      - Math.abs(b.getBoundingClientRect().top - heading.getBoundingClientRect().bottom)
    ))[0] || null;
  }

  async function clearOpportunityCategory() {
    const container = categorySelectContainer();
    if (!container) throw new Error("GeM By Category search control was not found.");
    for (const close of [...container.querySelectorAll(
      ".ui-select-match-close, .close, [aria-label*=remove i], [title*=remove i]"
    )].filter(visible)) activateControl(close);
    const toggle = [...container.querySelectorAll(
      ".ui-select-toggle, .ui-select-match, [role=combobox], button, a"
    )].find(visible);
    const hasVisibleMenu = Boolean([...container.querySelectorAll(
      ".ui-select-choices, .checkBoxContainer, .dropdown-menu"
    )].find(visible));
    if (toggle && !hasVisibleMenu) { activateControl(toggle); await sleep(500); }
    for (const checked of container.querySelectorAll('input[type="checkbox"]:checked')) {
      const option = checked.closest(".multiSelectItem, li, label, [role=option]");
      if (option && visible(option)) activateControl(option);
    }
    await sleep(1200);
    return container;
  }

  // Approved categories ticked in GeM's By Category dropdown (one or many),
  // as OPPORTUNITY_CATEGORIES search queries. With several ticked the button
  // only says "5 selected", so the ticked options are read instead. With one
  // ticked GeM cuts the button text short ("Entry and Mid Lev..."), so a
  // shortened name is matched by its start.
  function selectedOpportunityCategories() {
    const container = categorySelectContainer();
    const labels = [...(container?.querySelectorAll('input[type="checkbox"]:checked') || [])]
      .map((input) => text(input.closest(".multiSelectItem, li, label, [role=option]") || input.parentElement));
    const toggle = [...(container?.querySelectorAll(".dropdown-toggle, .ui-select-toggle, [role=combobox], button") || [])]
      .find(visible);
    const personalName = AIO_PERSONAL_COMPUTERS.toLowerCase();
    const isPersonalComputers = (label) => {
      const normalized = label.toLowerCase();
      const shortened = normalized.replace(/\s*(?:\.\.\.|\u2026)$/, "");
      return normalized === personalName
        || (shortened !== normalized && shortened.startsWith("all in one pers") && personalName.startsWith(shortened));
    };
    const heading = [...document.querySelectorAll("div, span, label, p, h3, h4, h5, h6")]
      .find((node) => /^by\s+category\s*:?$/i.test(text(node)) && visible(node));
    const headingBounds = heading?.getBoundingClientRect();
    const personalToggle = headingBounds && [...document.querySelectorAll("button, [role=button], .dropdown-toggle, [role=combobox]")]
      .some((node) => {
        if (!isPersonalComputers(text(node)) || !visible(node)) return false;
        const bounds = node.getBoundingClientRect();
        return bounds.top >= headingBounds.bottom - 4 && bounds.top <= headingBounds.bottom + 70
          && Math.abs(bounds.left - headingBounds.left) <= 40;
      });
    const includePersonalComputers = personalToggle || [...labels, text(toggle)].some(isPersonalComputers);
    if (!container) return includePersonalComputers ? [AIO_PERSONAL_COMPUTERS] : [];
    labels.push(text(container));
    for (const node of [container, ...container.querySelectorAll("[title]")]) {
      if (node.getAttribute("title")) labels.push(node.getAttribute("title"));
    }
    const shortened = labels
      .map((label) => label.match(/^(.{8,}?)\s*(?:\.\.\.|…)/)?.[1].toLowerCase())
      .filter(Boolean);
    return OPPORTUNITY_CATEGORIES
      .filter((entry) => entry[1] === AIO_PERSONAL_COMPUTERS
        ? includePersonalComputers
        : labels.some((label) => entry[2].test(label)) || shortened.some((start) => entry[1].toLowerCase().startsWith(start)))
      .map((entry) => entry[1]);
  }

  async function selectOpportunityCategories(queries) {
    const categories = queries.map((query) => OPPORTUNITY_CATEGORIES.find((entry) => entry[1] === query));
    if (!categories.length || categories.some((category) => !category)) {
      throw new Error("Saved GeM category could not be restored.");
    }
    for (const [index, category] of categories.entries()) {
      await selectOpportunityCategory(category[1], category[2], index === 0);
    }
  }

  async function selectOpportunityCategory(query, pattern, clearFirst = true) {
    const container = clearFirst ? await clearOpportunityCategory() : categorySelectContainer();
    if (!container) throw new Error("GeM By Category search control was not found.");
    const toggle = [...container.querySelectorAll(
      ".ui-select-toggle, .ui-select-match, [role=combobox], button, a"
    )].find(visible);
    if (!toggle) throw new Error("GeM By Category dropdown could not be opened.");
    let input = [...container.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"])')].find(visible)
      || [...document.querySelectorAll(
        '.ui-select-container.open input:not([type="hidden"]), .multiSelect input[type=text], .dropdown-menu input[type=text]'
      )].find(visible);
    if (!input) {
      activateControl(toggle);
      await sleep(400);
      input = [...container.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"])')].find(visible)
        || [...document.querySelectorAll('.multiSelect input[type=text], .dropdown-menu input[type=text]')].find(visible);
    }
    if (!input) throw new Error("GeM By Category search box did not open.");
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (setter) setter.call(input, query); else input.value = query;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    const end = Date.now() + 12000;
    while (Date.now() < end) {
      await sleep(300);
      const choice = [...document.querySelectorAll(
        ".ui-select-choices-row, .ui-select-choices li, [role=option], .multiSelectItem, .dropdown-menu li, .dropdown-menu a"
      )].filter(visible).find((node) => pattern.test(text(node)));
      if (!choice) continue;
      const clickable = choice.querySelector("button, a, [role=option], label") || choice;
      await waitForGemRemoteActionSlot();
      activateControl(clickable);
      await sleep(3000);
      const selectedText = text(container);
      if (!pattern.test(selectedText)) {
        const checked = choice.querySelector('input[type="checkbox"]')?.checked;
        if (!checked) throw new Error(`GeM category "${query}" did not become selected.`);
      }
      await waitForGemRemoteActionSlot(5000);
      location.hash = "page-1";
      await sleep(2500);
      return;
    }
    throw new Error(`GeM category matching "${query}" was not found.`);
  }

  async function scanOpportunityPages(resume = null) {
    if (syncing) throw new Error("A GeM bid sync is already running in this tab.");
    syncing = true;
    activeScanType = "opportunity";
    stopRequested = false;
    pauseRequested = Boolean(resume?.paused);
    let page = Number(resume?.page || 1);
    let saved = Number(resume?.saved || 0);
    let created = Number(resume?.created || 0);
    let updated = Number(resume?.updated || 0);
    let checked = Number(resume?.checked || 0);
    let stoppedAtKnownBids = false;
    let knownPages = Number(resume?.knownPages || 0);
    let corrigendaFound = 0;
    let cardRejected = Number(resume?.cardRejected || 0);
    let serverRecoveryAttempts = Number(resume?.serverRecoveryAttempts || 0);
    // Older saved states carry a single categoryQuery.
    let categoryQueries = resume?.categoryQueries || (resume?.categoryQuery ? [resume.categoryQuery] : []);
    const rejected = {
      product: 0, bunch: 0, quantity: 0, quantity_unread: 0, pac: 0, location: 0, date: 0, expired: 0, over120: 0, inkjet: 0, detail: 0, api: 0,
      ...(resume?.rejected || {}),
    };
    const apiReasons = {};
    // Read from the page until found, then kept: a reload clears GeM's
    // selection, so the saved list is what gets ticked again.
    const currentCategoryQueries = () => {
      if (!categoryQueries.length) categoryQueries = selectedOpportunityCategories();
      return categoryQueries;
    };
    const resumeState = (resumePage = page, attempts = 0) => ({
      page: resumePage, saved, created, updated, checked, rejected: { ...rejected }, knownPages, cardRejected,
      categoryQueries: currentCategoryQueries(), serverRecoveryAttempts: attempts,
    });
    // Same recovery as the disqualified scan: cool down, reload, reapply the
    // filters and category, and continue at the given page (at most
    // MAX_SERVER_RECOVERY_ATTEMPTS times in a row before failing).
    const reloadOrFail = async (resumePage, reason, failure) => {
      // A reload clears GeM's category selection; without knowing which
      // categories to tick again it would only show an empty list.
      if (!currentCategoryQueries().length) {
        throw new Error(`${failure} GeM categories could not be read, so the page was not reloaded. Select the categories again and click Retry Scan.`);
      }
      if (serverRecoveryAttempts < MAX_SERVER_RECOVERY_ATTEMPTS) {
        await reloadAndResumeOpportunityScan(
          resumeState(resumePage, serverRecoveryAttempts + 1),
          `${reason} Reloading GeM and continuing at page ${resumePage} automatically (${serverRecoveryAttempts + 1}/${MAX_SERVER_RECOVERY_ATTEMPTS})...`,
        );
      }
      throw new Error(failure);
    };
    opportunityRetryState = () => resumeState();
    try {
      await progress("running", resume
        ? `Restoring the selected category scan at page ${page}...`
        : "Preparing the manually selected GeM category...", { page, saved, checked });
      // An earlier scan of the same categories that never finished keeps its
      // read bids; this scan jumps to where it stopped (see below).
      const categories = currentCategoryQueries();
      const includePersonalComputers = categories.includes(AIO_PERSONAL_COMPUTERS);
      // Toner: GeM renamed the category ("/ Consumables for Printers"), and
      // bids under the new name were rejected before, so a Toner scan reads
      // every bid again once.
      const includeToner = categories.includes("Toner Cartridges / Ink Cartridges");
      const knownBidsKey = (includePersonalComputers ? OPPORTUNITY_KNOWN_BIDS_KEY + ":aio-personal-v2" : OPPORTUNITY_KNOWN_BIDS_KEY)
        + (includeToner ? ":toner-consumables" : "");
      const categoryKey = [...categories].sort().join("|") + (includePersonalComputers ? ":v2" : "");
      const knownBids = await storedBidMap(knownBidsKey);
      const fullScanKey = categoryKey || knownBidsKey;
      const fullScan = fullScanDue(await storedBidMap(OPPORTUNITY_FULL_SCAN_KEY), fullScanKey);
      const unfinishedScans = await storedBidMap(OPPORTUNITY_UNFINISHED_KEY);
      const unfinished = !resume && categoryKey && unfinishedScans[categoryKey]
        && Date.now() - Number(unfinishedScans[categoryKey].savedAt || 0) < OPPORTUNITY_UNFINISHED_TTL_MS
        ? unfinishedScans[categoryKey] : null;
      const runBids = resume ? await storedBidMap(OPPORTUNITY_RUN_BIDS_KEY) : { ...(unfinished?.bids || {}) };
      if (!resume) await storeBidMap(OPPORTUNITY_RUN_BIDS_KEY, runBids);
      if (!resume) {
        // A bid the last scan ruled out from a card whose item list GeM cut
        // short ("All in One Personal Computers,...") may be a bunch the card
        // could not show; it is read again from its detail.
        // Saved at once: the log is cleared below, so a scan stopped early must
        // not leave them known.
        const readAgain = cardRejectsToReadAgain(await storedBidMap(OPPORTUNITY_REJECTED_LOG_KEY));
        for (const bidNo of readAgain) {
          delete knownBids[bidNo];
          delete runBids[bidNo];
        }
        if (readAgain.length) {
          await storeBidMap(knownBidsKey, knownBids);
          await storeBidMap(OPPORTUNITY_RUN_BIDS_KEY, runBids);
        }
      }
      const rejectedLog = resume ? await storedBidMap(OPPORTUNITY_REJECTED_LOG_KEY) : {};
      if (!resume) await storeBidMap(OPPORTUNITY_REJECTED_LOG_KEY, rejectedLog);
      const logRejected = async (bidNo, card, reason, from) => {
        const items = text(card).match(/\bItems?\s*:\s*(.+?)\s*\bQuantity\s*:/i)?.[1] || "";
        rejectedLog[bidNo] = { reason, from, items: items.slice(0, 160), page, at: Date.now() };
        await storeBidMap(OPPORTUNITY_REJECTED_LOG_KEY, rejectedLog);
      };
      let jumpTarget = Number(unfinished?.page || 0);
      let readBeforePages = 0;
      const saveUnfinished = async (remove = false) => {
        if (!categoryKey) return;
        const now = Date.now();
        const scans = Object.fromEntries(Object.entries(await storedBidMap(OPPORTUNITY_UNFINISHED_KEY))
          .filter(([key, scan]) => key !== categoryKey && now - Number(scan?.savedAt || 0) < OPPORTUNITY_UNFINISHED_TTL_MS));
        // Until the jump is made, the earlier scan's page is still the frontier.
        if (!remove) scans[categoryKey] = { page: Math.max(page + 1, jumpTarget), bids: runBids, savedAt: now };
        await storeBidMap(OPPORTUNITY_UNFINISHED_KEY, scans);
      };
      const latestFirst = await applyOpportunityFilters();
      if (resume && categoryQueries.length) {
        await progress("running", `Selecting GeM categories again: ${categoryQueries.join(", ")}...`, { page, saved, checked });
        await selectOpportunityCategories(categoryQueries);
      }
      if (page > 1) {
        const firstPageCards = await waitForBidCards(60000, async (seconds) => {
          await progress("running", `Restoring page ${page}: waiting for GeM page 1 to load (${seconds}s)...`, { page, saved, checked });
        });
        const firstPageSignature = firstPageCards.map((item) => item.bidNo).join("|");
        if (!firstPageSignature) {
          const transientError = gemTransientErrorMessage();
          await reloadOrFail(
            page,
            transientError ? `GeM showed "${transientError}" while restoring page ${page}.` : `GeM page 1 did not load while restoring page ${page}.`,
            "GeM page 1 did not load while restoring the interrupted scan.",
          );
        }
        const restore = await restoreSavedPage(page, firstPageSignature, (message) => (
          progress("running", message, { page, saved, checked })
        ));
        if (!restore.restored) {
          await reloadOrFail(
            page,
            `GeM did not render saved page ${page} (${restore.failure}).`,
            `GeM did not restore page ${page} of the selected category after an automatic reload.`,
          );
        }
        await sleep(1500);
      }
      const visited = new Set();
      while (true) {
        stopIfRequested();
        const cards = await waitForBidCards(180000, async (seconds) => {
          await progress("running", `Waiting for GeM bid cards on page ${page} to load (${seconds}s)...`, { page, saved, checked });
        });
        const signature = cards.map((item) => item.bidNo).join("|");
        if (!signature) {
          const transientError = gemTransientErrorMessage();
          await reloadOrFail(
            page,
            transientError ? `GeM showed "${transientError}" while loading page ${page}.` : `GeM stopped rendering bid cards on page ${page}.`,
            `Selected category scan stalled at page ${page}: GeM bid cards did not load.`,
          );
        }
        if (visited.has(signature)) throw new Error(`Selected category scan repeated page ${page}.`);
        visited.add(signature);
        // With Latest First sorting, new bids come first. Once whole pages
        // contain only bids the previous completed scan already read, every
        // later page is older still, so stop instead of re-reading them.
        // The day's full scan reads on to the last page.
        if (latestFirst && !fullScan && isKnownOpportunityPage(cards, knownBids)) {
          knownPages += 1;
          if (knownPages >= OPPORTUNITY_KNOWN_PAGES_TO_STOP) {
            stoppedAtKnownBids = true;
            break;
          }
        } else {
          knownPages = 0;
        }
        // Back at bids the unfinished earlier scan already read: every page
        // from here to where it stopped is read too, so jump straight there.
        if (jumpTarget && latestFirst) {
          const readBefore = cards.every(({ bidNo }) => knownBids[bidNo] || runBids[bidNo])
            && cards.some(({ bidNo }) => runBids[bidNo]);
          readBeforePages = readBefore ? readBeforePages + 1 : 0;
          if (readBeforePages >= OPPORTUNITY_KNOWN_PAGES_TO_STOP) {
            const target = jumpTarget;
            jumpTarget = 0;
            if (target > page + 1) {
              await progress("running", `New bids done; pages after ${page} were read by the earlier unfinished scan. Jumping to page ${target}, where it stopped...`, { page, saved, checked });
              const restore = await restoreSavedPage(target, signature, (message) => (
                progress("running", message, { page, saved, checked })
              ));
              if (!restore.restored) {
                await reloadOrFail(
                  target,
                  `GeM did not open page ${target} (${restore.failure}).`,
                  `GeM did not open page ${target}, where the earlier scan stopped.`,
                );
              }
              page = target;
              serverRecoveryAttempts = 0;
              await sleep(1500);
              continue;
            }
          }
        }
        for (const { bidNo, card } of cards) {
          stopIfRequested();
          await waitWhilePaused({ page, saved, checked });
          if (knownBids[bidNo] || runBids[bidNo]) continue;
          checked += 1;
          // The card alone already rules the bid out: skip its detail download.
          const cardReject = opportunityCardReject(card);
          let row;
          if (cardReject) {
            row = { reject: cardReject };
            cardRejected += 1;
          } else {
            await progress("running", `Opening ${bidNo} to verify full bid details...`, { page, saved, checked });
            row = await opportunityFromBidDetail(bidNo, card);
          }
          if (row?.eligible) {
            const corrigendum = await corrigendumFor(bidNo, card);
            if (corrigendum.has_corrigendum !== null) Object.assign(row, corrigendum);
            if (corrigendum.has_corrigendum) {
              corrigendaFound += 1;
              await progress("running", `Corrigendum found for ${bidNo}.`, { page, saved, checked });
            }
            // Save immediately instead of holding a whole page in memory. A
            // Pause/Stop after this point cannot discard already-read bids.
            const response = await runtimeMessage({ type: "SAVE_GEM_BID_OPPORTUNITIES", results: [row] });
            if (response.saved > 0 && !response.frontendVisible) {
              throw new Error(`${bidNo} was saved but the API did not confirm frontend visibility.`);
            }
            saved += response.saved || 0;
            created += response.created || 0;
            updated += response.updated || 0;
            rejected.api += response.rejected || 0;
            for (const item of response.rejections || []) {
              (apiReasons[item.reason] ||= []).push(item.bid_no || bidNo);
              await logRejected(item.bid_no || bidNo, card, item.reason, "api");
            }
          } else if (row?.reject) {
            rejected[row.reject] += 1;
            await logRejected(bidNo, card, row.reject, cardReject ? "card" : "pdf");
          }
          // A failed detail download is retried by the next scan. Stored after
          // every bid so a retry of this page skips the bids already read.
          if (row?.reject !== "detail") {
            runBids[bidNo] = Date.now();
            await storeBidMap(OPPORTUNITY_RUN_BIDS_KEY, runBids);
          }
        }
        await progress("running", `Selected category page ${page}: checked ${checked}; ${opportunitySaveSummary(saved, created, updated, rejected.api, apiReasons)}. Rejected before API: detail ${rejected.detail}, product ${rejected.product}, bunch ${rejected.bunch || 0}, qty<5 ${rejected.quantity}, qty unread ${rejected.quantity_unread}, PAC ${rejected.pac}, location ${rejected.location}, date ${rejected.date}, expired ${rejected.expired}, >120d ${rejected.over120}, inkjet-only ${rejected.inkjet}. ${cardRejected} ruled out from the card without opening.`, { page, saved, checked });
        await saveUnfinished();
        let advance;
        // GeM rate-limits rapid page changes with its generic server-error
        // banner. Pause 3-5s (with jitter) before each Next click.
        await sleep(3000 + Math.floor(Math.random() * 2000));
        stopIfRequested();
        try {
          advance = await advancePageWithRecovery(signature, page, async (attempt, reason) => {
            await progress(
              "running",
              `GeM pagination on page ${page} is ${reason}; retrying in the same tab before any reload (${attempt}/${MAX_PAGINATION_RECOVERY_ATTEMPTS})...`,
              { page, saved, checked },
            );
          });
        } catch (paginationError) {
          if (paginationError.code === "GEM_SYNC_STOPPED") throw paginationError;
          // Every bid on this page is already read, so continue at the next one.
          await reloadOrFail(page + 1, `GeM pagination failed on page ${page}.`, paginationError.message);
        }
        if (!advance.advanced) {
          break;
        }
        page += 1;
        serverRecoveryAttempts = 0;
      }
      await storeBidMap(knownBidsKey, mergeKnownBids(knownBids, runBids, Date.now(), rejectedLog));
      if (fullScan && !stoppedAtKnownBids) {
        await storeBidMap(OPPORTUNITY_FULL_SCAN_KEY, { ...(await storedBidMap(OPPORTUNITY_FULL_SCAN_KEY)), [fullScanKey]: Date.now() });
      }
      await storeBidMap(OPPORTUNITY_RUN_BIDS_KEY, {});
      await saveUnfinished(true);
      let recheck;
      try {
        recheck = await recheckSavedCorrigenda(runBids, { page, saved, checked });
      } catch (error) {
        if (error.code === "GEM_SYNC_STOPPED") throw error;
        recheck = { checked: 0, found: 0, notFound: 0, error: error.message || "failed" };
      }
      const recheckSummary = ` Corrigendum re-check of saved bids: ${recheck.checked} checked, ${recheck.found} new corrigendum, ${recheck.notFound} not in this category/list${recheck.error ? ` (${recheck.error})` : ""}.`;
      await progress(
        "complete",
        `${stoppedAtKnownBids ? `Reached already-read bids on page ${page}; older pages were skipped` : fullScan ? `Daily full scan complete: all ${page} pages read` : "Selected category scan complete"}. Checked ${checked} bids; ${opportunitySaveSummary(saved, created, updated, rejected.api, apiReasons)}; ${corrigendaFound} with a corrigendum.${recheckSummary} Select the next category manually and scan again.`,
        { page, saved, checked },
      );
      sessionStorage.removeItem("acxxelOpportunityResume");
    } catch (error) {
      if (error.code === "GEM_SYNC_STOPPED") {
        await progress(
          "stopped",
          `Opportunity scan stopped after ${checked} bids; ${opportunitySaveSummary(saved, created, updated, rejected.api, apiReasons)}. Rejected before API: detail ${rejected.detail}, product ${rejected.product}, bunch ${rejected.bunch || 0}, qty<5 ${rejected.quantity}, qty unread ${rejected.quantity_unread}, PAC ${rejected.pac}, location ${rejected.location}, date ${rejected.date}, expired ${rejected.expired}, >120d ${rejected.over120}, inkjet-only ${rejected.inkjet}.`,
          { page, saved, checked },
        );
        sessionStorage.removeItem("acxxelOpportunityResume");
        return;
      }
      sessionStorage.removeItem("acxxelOpportunityResume");
      await progress("failed", `${error.message || "GeM opportunity scan failed."} Already saved bids are retained; click Retry Scan to continue from page ${page}.`, { page, saved, checked });
      error.syncProgressReported = true;
      throw error;
    } finally {
      syncing = false;
      activeScanType = "";
      opportunityRetryState = null;
    }
  }

  // My Representation scan: reads only the bids users marked "For
  // Representation" (still open on GeM). Each one is searched by its bid
  // number on Ongoing Bids, its My Representations popup is opened and the
  // rows are saved. The background starts it only under the "Representation"
  // GeM login, the one GeM shows them to. It recovers by reloading GeM and
  // continuing at the same bid, and Retry Scan continues from there
  // (`page` in the resume state is the 1-based position in the marked list).
  async function scanRepresentationPages(resume = null) {
    if (syncing) throw new Error("A GeM bid sync is already running in this tab.");
    syncing = true;
    activeScanType = "opportunity";
    stopRequested = false;
    pauseRequested = Boolean(resume?.paused);
    let page = Number(resume?.page || 1);
    let saved = Number(resume?.saved || 0);
    let checked = Number(resume?.checked || 0);
    let failed = Number(resume?.failed || 0);
    const notFound = Array.isArray(resume?.notFound) ? [...resume.notFound] : [];
    let failedInARow = 0;
    let serverRecoveryAttempts = Number(resume?.serverRecoveryAttempts || 0);
    let bids = Array.isArray(resume?.bids) ? resume.bids : null;
    const say = (status, message) => progress(status, `[My Representation] ${message}`, { page, saved, checked, mode: "representation" });
    const resumeState = (resumePage = page, attempts = 0) => ({
      mode: "representation",
      page: resumePage,
      saved,
      checked,
      failed,
      notFound,
      bids,
      categoryQueries: [],
      serverRecoveryAttempts: attempts,
    });
    const reloadOrFail = async (resumePage, reason, failure) => {
      if (serverRecoveryAttempts < MAX_SERVER_RECOVERY_ATTEMPTS) {
        await reloadAndResumeOpportunityScan(
          resumeState(resumePage, serverRecoveryAttempts + 1),
          `[My Representation] ${reason} Reloading GeM and continuing at bid ${resumePage} automatically (${serverRecoveryAttempts + 1}/${MAX_SERVER_RECOVERY_ATTEMPTS})...`,
        );
      }
      throw new Error(failure);
    };
    opportunityRetryState = () => resumeState();
    try {
      if (!bids) {
        await say("running", "Reading the bids marked For Representation...");
        bids = (await runtimeMessage({ type: "GET_MARKED_REPRESENTATION_BIDS" })).bidNos || [];
      }
      if (!bids.length) {
        opportunityRetryState = null;
        sessionStorage.removeItem("acxxelOpportunityResume");
        await say("complete", "No open bid is marked For Representation. Nothing to scan.");
        return;
      }
      await say("running", resume ? `Restoring at bid ${page} of ${bids.length}...` : `Preparing GeM Ongoing Bids for ${bids.length} marked bid(s)...`);
      await applyOpportunityFilters();
      // A marked bid can be in any category: a ticked category would hide it
      // from the bid number search.
      if (selectedOpportunityCategories().length) {
        await say("running", "Clearing the GeM category filter so every marked bid can be searched...");
        await clearOpportunityCategory().catch(() => {});
      }
      const input = bidSearchInput();
      if (!input) throw new Error("GeM bid search box was not found.");
      try {
        for (; page <= bids.length; page += 1) {
          const bidNo = bids[page - 1];
          stopIfRequested();
          await waitWhilePaused({ page, saved, checked });
          await say("running", `Checking ${bidNo} (${page}/${bids.length})...`);
          const card = await findBidBySearch(bidNo, bidSearchInput() || input);
          if (!card) {
            if (gemTransientErrorMessage()) {
              await reloadOrFail(page, `GeM showed an error while searching ${bidNo}.`, `GeM did not answer the search for ${bidNo}.`);
            }
            notFound.push(bidNo);
            await say("running", `${bidNo} was not found on GeM Ongoing Bids; skipped.`);
            continue;
          }
          checked += 1;
          const result = await representationsFor(card);
          if (result.error) {
            failed += 1;
            failedInARow += 1;
            if (failedInARow >= 3) {
              const failure = `My Representations could not be read for ${bidNo}: ${result.error}.`;
              await reloadOrFail(page, failure, failure);
            }
            await say("running", `Skipped ${bidNo}: ${result.error}.`);
            continue;
          }
          failedInARow = 0;
          serverRecoveryAttempts = 0;
          if (!result.rows.length) {
            await say("running", `${bidNo}: no representation on GeM yet.`);
            continue;
          }
          const liveCard = currentCards().find((item) => item.bidNo === bidNo)?.card || card;
          const raw = text(liveCard);
          const itemName = valueAfterLabel(raw, ["Items", "Item", "Product Name", "Product"]).replace(/^s\s*:\s*/i, "");
          const quantityText = valueAfterLabel(raw, ["Quantity"]);
          const record = {
            bid_no: bidNo,
            product_type: productType(raw, itemName),
            item_name: itemName,
            quantity: Number((quantityText.match(/\d+/) || [])[0]) || null,
            department: valueAfterLabel(raw, ["Department Name And Address", "Department Name & Address", "Department"]),
            start_date: dateFrom(valueAfterLabel(raw, ["Start Date", "Bid Start Date"])),
            end_date: dateFrom(valueAfterLabel(raw, ["End Date", "Bid End Date"])),
            representations: result.rows,
            submitted_at: result.rows.map((row) => dateFrom(row.submitted_on)).filter(Boolean).sort().pop() || "",
          };
          const response = await runtimeMessage({ type: "SAVE_GEM_REPRESENTATIONS", results: [record] });
          if (!response.saved) {
            const reason = (response.rejections || []).map((item) => item.reason).join(", ");
            throw new Error(`${bidNo}: representation save not confirmed by dashboard API${reason ? ` (${reason})` : ""}.`);
          }
          saved += response.saved;
          await say("running", `Saved ${bidNo}: ${result.rows.length} representation(s).`);
          // GeM rate-limits rapid searches.
          await sleep(1500 + Math.floor(Math.random() * 1500));
        }
      } finally {
        // Leaving a bid number in the search box would filter the next scan.
        const current = bidSearchInput();
        if (current?.value) await submitBidSearch(current, "").catch(() => {});
      }
      page = bids.length;
      opportunityRetryState = null;
      sessionStorage.removeItem("acxxelOpportunityResume");
      await say("complete", `Scan complete. Checked ${checked} of ${bids.length} marked bids; ${saved} with representations saved`
        + `${failed ? `; ${failed} could not be read` : ""}`
        + `${notFound.length ? `; not found on GeM: ${notFound.join(", ")}` : ""}.`);
    } catch (error) {
      sessionStorage.removeItem("acxxelOpportunityResume");
      if (error.code === "GEM_SYNC_STOPPED") {
        await say("stopped", `Scan stopped after ${checked} bids; ${saved} with representations saved. Retry Scan continues from bid ${page}.`);
        return;
      }
      await say("failed", `${error.message || "My Representation scan failed."} Already saved bids are kept; click Retry Scan to continue from bid ${page}.`);
      error.syncProgressReported = true;
      throw error;
    } finally {
      syncing = false;
      activeScanType = "";
      opportunityRetryState = null;
    }
  }

  async function reloadAndResumeOpportunityScan(state, message) {
    sessionStorage.setItem("acxxelOpportunityResume", JSON.stringify({ ...state, paused: pauseRequested, savedAt: Date.now() }));
    await progress("recovering", message, {
      page: state.page, saved: state.saved, checked: state.checked, ...(state.mode ? { mode: state.mode } : {}),
    });
    // An immediate reload after GeM's generic error tends to reproduce it.
    await sleep(Math.min(8000 + Number(state.serverRecoveryAttempts || 0) * 5000, 30000));
    location.reload();
    await new Promise(() => {});
  }

  async function waitForBidCards(timeout = 60000, onWait = null) {
    const end = Date.now() + timeout;
    const startedAt = Date.now();
    let lastNotice = 0;
    let lastSignature = "";
    let stableChecks = 0;
    while (Date.now() < end) {
      stopIfRequested();
      // Don't wait out the full timeout behind GeM's transient error banner;
      // let the caller reload and resume right away.
      if (gemTransientErrorMessage()) return [];
      const cards = currentCards();
      const signature = cards.map((item) => item.bidNo).join("|");
      if (signature && signature === lastSignature) stableChecks += 1;
      else stableChecks = 0;
      if (cards.length && stableChecks >= 3) return cards;
      lastSignature = signature;
      const elapsedSeconds = Math.floor((Date.now() - startedAt) / 1000);
      if (onWait && elapsedSeconds >= lastNotice + 5) {
        lastNotice = elapsedSeconds;
        await onWait(elapsedSeconds);
      }
      await sleep(500);
    }
    return [];
  }

  async function applyTechnicalEvaluatedFilter() {
    const ensureChecked = (pattern) => {
      const checkbox = [...document.querySelectorAll('input[type="checkbox"], input[type="radio"]')]
        .find((input) => {
        const label = input.id
          ? document.querySelector(`label[for="${CSS.escape(input.id)}"]`)
          : input.closest("label");
        const nearbyText = text(label || input.parentElement);
          return pattern.test(nearbyText);
        });
      if (!checkbox) return false;
      if (!checkbox.checked) checkbox.click();
      return true;
    };

    const allBidsReady = ensureChecked(/^all\s+bids?\s*\/\s*ras?$/i);
    if (allBidsReady) await sleep(1200);
    const technicalCheckboxReady = ensureChecked(/^technical\s+evaluated$/i);
    if (technicalCheckboxReady) {
      await sleep(1200);
      return true;
    }

    const nativeSelect = [...document.querySelectorAll("select")].find((select) => (
      visible(select) && [...select.options].some((option) => /technical\s+evaluated/i.test(text(option)))
    ));
    if (nativeSelect) {
      const option = [...nativeSelect.options].find((item) => /technical\s+evaluated/i.test(text(item)));
      if (nativeSelect.value === option.value) return true;
      nativeSelect.value = option.value;
      nativeSelect.dispatchEvent(new Event("input", { bubbles: true }));
      nativeSelect.dispatchEvent(new Event("change", { bubbles: true }));
      await sleep(1200);
      return true;
    }

    const exactControl = [...document.querySelectorAll("button, a, [role=button], label, li")]
      .filter(visible)
      .find((node) => /^technical\s+evaluated$/i.test(text(node)));
    if (exactControl) {
      if (exactControl.getAttribute("aria-checked") === "true" || exactControl.getAttribute("aria-pressed") === "true") {
        return true;
      }
      exactControl.click();
      await sleep(1200);
      return true;
    }
    return false;
  }

  async function applyCompleteBidListFilter({ stage = "technical" } = {}) {
    const technical = stage === "technical";
    const labelledInput = (pattern) => [...document.querySelectorAll('input[type="checkbox"], input[type="radio"]')]
      .find((input) => {
        const label = input.id
          ? document.querySelector(`label[for="${CSS.escape(input.id)}"]`)
          : input.closest("label");
        return pattern.test(text(label || input.parentElement));
      });

    const waitForInput = async (pattern, timeout = 30000) => {
      const end = Date.now() + timeout;
      while (Date.now() < end) {
        stopIfRequested();
        const input = labelledInput(pattern);
        if (input) return input;
        await sleep(500);
      }
      return null;
    };

    const desiredFilters = [
      ["Bids/RAs Already Submitted/Participated", /^bids?\s*\/\s*ras?\s+already\s+submitted\s*\/\s*participated$/i, true, true],
      ["All Bid/RAs", /^all\s+bids?\s*\/\s*ras?$/i, true, true],
      ["Technical Evaluated", /^technical\s+evaluated$/i, technical, technical],
      ["Ongoing Bids Available For Participation", /^ongoing\s+bids?\s+available\s+for\s+participation$/i, false, false],
      ["Ongoing RAs Available For Participation", /^ongoing\s+ras?\s+available\s+for\s+participation$/i, false, false],
      ["Product Bid/RAs", /^product\s+bids?\s*\/\s*ras?$/i, false, false],
      ["Service Bid/RAs", /^service\s+bids?\s*\/\s*ras?$/i, false, false],
      ["Bid To RAs", /^bid\s+to\s+ras?$/i, false, false],
      ["Product Custom Bid/RAs", /^product\s+custom\s+bids?\s*\/\s*ras?$/i, false, false],
      ["BOQ Bids", /^boq\s+bids?$/i, false, false],
      ["Rate Contract Bids", /^rate\s+contract\s+bids?$/i, false, false],
      ["Global Tender", /^global\s+tender$/i, false, false],
      ["Financial Evaluated", /^financial\s+evaluated$/i, false, false],
      ["Bid/RA Awarded", /^bid\s*\/\s*ra\s+awarded$/i, !technical, !technical],
    ].map(([label, pattern, checked, required]) => ({ label, pattern, checked, required }));

    // Apply the three positive filters first; GeM normally clears conflicting
    // choices in each group automatically.
    for (const filter of desiredFilters.filter((item) => item.checked)) {
      let input = await waitForInput(filter.pattern);
      if (!input) throw new Error(`Required GeM filter was not found: ${filter.label}.`);
      if (!input.checked) {
        await waitForGemRemoteActionSlot(4000);
        input.click();
        await sleep(2500);
        input = await waitForInput(filter.pattern, 10000);
      }
      if (!input?.checked) throw new Error(`GeM did not enable required filter: ${filter.label}.`);
    }

    // Angular replaces this panel after a filter request, so reacquire every
    // conflicting checkbox immediately before reading or clearing it.
    for (const filter of desiredFilters.filter((item) => !item.checked)) {
      let input = labelledInput(filter.pattern);
      if (!input?.checked) continue;
      await waitForGemRemoteActionSlot(4000);
      input.click();
      await sleep(2500);
      input = await waitForInput(filter.pattern, 10000);
      if (input?.checked) throw new Error(`GeM did not clear conflicting filter: ${filter.label}.`);
    }

    for (const filter of desiredFilters.filter((item) => item.required)) {
      if (!labelledInput(filter.pattern)?.checked) {
        throw new Error(`Required GeM filter changed while loading results: ${filter.label}.`);
      }
    }

    const firstPageControl = [...document.querySelectorAll(
      "[class*=pagination] a, [class*=pagination] button, [class*=pager] a, [class*=pager] button, [aria-label]"
    )].find((node) => visible(node) && enabled(node) && (
      text(node) === "1" || /^(?:first|page\s*1)$/i.test(node.getAttribute("aria-label") || "")
    ));
    if (firstPageControl) {
      await waitForGemRemoteActionSlot(5000);
      firstPageControl.click();
      await sleep(1500);
    } else if (/^#page-\d+$/i.test(location.hash) && location.hash.toLowerCase() !== "#page-1") {
      await waitForGemRemoteActionSlot(5000);
      location.hash = "page-1";
      await sleep(2000);
    }
    return true;
  }

  async function autoStartAfterLogin() {
    if (document.visibilityState !== "visible") return;
    if (document.querySelector("input[type=password], input[name*=captcha i], input[id*=captcha i]")) return;
    if (/admin-mkp|catalog|offering|product/i.test(location.href)) return;
    const onSellerBidList = /^https:\/\/bidplus\.gem\.gov\.in\/seller-bids(?:[/?#]|$)/i.test(location.href);
    if (!onSellerBidList) {
      await runtimeMessage({ type: "GEM_LOGIN_READY" });
      return;
    }
    const syncMarker = `started:${chrome.runtime.getManifest().version}`;
    if (sessionStorage.getItem("acxxelAutoBidSync") === syncMarker) return;
    sessionStorage.setItem("acxxelAutoBidSync", syncMarker);
    await progress("starting", "Starting automatic full GeM bid-list sync...", { page: 0, saved: 0 });
    await sleep(3000);
    // The background worker may already have started this tab after navigation.
    if (syncing) return;
    try {
      await scanAllPages();
    } catch (error) {
      sessionStorage.removeItem("acxxelAutoBidSync");
      throw error;
    }
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === "PROBE_GEM_BID_SYNC") {
      sendResponse({
        ok: true,
        cardCount: currentCards().length,
        visible: document.visibilityState === "visible",
        syncing,
        scanType: activeScanType,
        url: location.href,
      });
      return true;
    }
    if (["STOP_GEM_BID_SYNC", "STOP_GEM_OPPORTUNITY_SYNC"].includes(message.type)) {
      const requestedType = message.type === "STOP_GEM_OPPORTUNITY_SYNC" ? "opportunity" : "disqualified";
      if (!syncing || activeScanType !== requestedType) {
        sendResponse({ ok: false, error: `No running ${requestedType} scan was found in this tab.` });
        return true;
      }
      stopRequested = true;
      pauseRequested = false;
      sessionStorage.removeItem(requestedType === "disqualified" ? "acxxelDisqualifiedResume" : "acxxelOpportunityResume");
      sendResponse({ ok: true, stopping: syncing });
      return true;
    }
    if (["PAUSE_GEM_BID_SYNC", "PAUSE_GEM_OPPORTUNITY_SYNC"].includes(message.type)) {
      const requestedType = message.type === "PAUSE_GEM_OPPORTUNITY_SYNC" ? "opportunity" : "disqualified";
      if (!syncing || activeScanType !== requestedType) {
        sendResponse({ ok: false, error: "No GeM bid sync is currently running in this tab." });
        return true;
      }
      pauseRequested = true;
      sendResponse({ ok: true, pausing: true });
      return true;
    }
    if (["RESUME_GEM_BID_SYNC", "RESUME_GEM_OPPORTUNITY_SYNC"].includes(message.type)) {
      const requestedType = message.type === "RESUME_GEM_OPPORTUNITY_SYNC" ? "opportunity" : "disqualified";
      if (!syncing || activeScanType !== requestedType) {
        sendResponse({ ok: false, error: `No paused ${requestedType} scan was found in this tab.` });
        return true;
      }
      pauseRequested = false;
      sendResponse({ ok: true, resuming: syncing });
      return true;
    }
    if (!["START_GEM_BID_SYNC", "START_GEM_OPPORTUNITY_SYNC"].includes(message.type)) return undefined;
    if (syncing) {
      sendResponse({ ok: false, error: "A GeM bid sync is already running in this tab." });
      return true;
    }
    const cardCount = currentCards().length;
    sendResponse({ ok: true, started: true, cardCount });
    window.setTimeout(() => {
      const runner = message.type === "START_GEM_OPPORTUNITY_SYNC"
        ? message.mode === "representation" || message.resume?.mode === "representation"
          ? scanRepresentationPages : scanOpportunityPages
        : scanAllPages;
      if (message.type === "START_GEM_BID_SYNC") {
        disqualifiedScanMode = listScanMode(message.mode);
      }
      runner(message.resume || null).catch(async (error) => {
        if (error.code === "GEM_SYNC_STOPPED") return;
        console.error("Acxxel GeM bid sync failed:", error);
        if (error.syncProgressReported) return;
        try {
          await progress("failed", error.message || "GeM bid scanner stopped before processing the page.", { page: 0, saved: 0 });
        } catch {
          // The extension was reloaded while this page was still running.
        }
      });
    }, 0);
    return true;
  });

  // A page the user refreshed (F5 / reload button) stops the scan that was
  // running in this tab. The scanner's own reloads leave a resume marker
  // first, so those carry on as before.
  try {
    const reloaded = performance.getEntriesByType?.("navigation")?.[0]?.type === "reload";
    const scannerReload = ["acxxelDisqualifiedResume", "acxxelOpportunityResume"]
      .some((key) => sessionStorage.getItem(key));
    if (reloaded && !scannerReload) {
      chrome.runtime.sendMessage({ type: "GEM_TAB_USER_RELOADED" }).catch(() => {});
    }
  } catch {
    // Storage blocked or the extension was reloaded: nothing to stop.
  }

  try {
    const disqualifiedResume = JSON.parse(sessionStorage.getItem("acxxelDisqualifiedResume") || "null");
    if (disqualifiedResume && Date.now() - Number(disqualifiedResume.savedAt || 0) < 30 * 60 * 1000) {
      sessionStorage.removeItem("acxxelDisqualifiedResume");
      window.setTimeout(() => {
        scanAllPages(disqualifiedResume).catch(async (error) => {
          console.error("Acxxel GeM disqualified scan resume failed:", error);
          if (error.syncProgressReported) return;
          await progress("failed", error.message || "GeM disqualified scan could not resume.", {
            page: disqualifiedResume.page,
            saved: disqualifiedResume.saved,
            checked: disqualifiedResume.checked,
            pending: disqualifiedResume.pending || [],
          }).catch(() => {});
        });
      }, 3000);
    }
  } catch {
    sessionStorage.removeItem("acxxelDisqualifiedResume");
  }

  try {
    const resume = JSON.parse(sessionStorage.getItem("acxxelOpportunityResume") || "null");
    if (resume && Date.now() - Number(resume.savedAt || 0) < 30 * 60 * 1000) {
      sessionStorage.removeItem("acxxelOpportunityResume");
      window.setTimeout(() => {
        (resume.mode === "representation" ? scanRepresentationPages : scanOpportunityPages)(resume).catch(async (error) => {
          console.error("Acxxel GeM opportunity resume failed:", error);
          if (error.syncProgressReported) return;
          await progress("failed", error.message || "GeM opportunity scan could not resume.", {
            page: resume.page,
            saved: resume.saved,
            checked: resume.checked,
          }).catch(() => {});
        });
      }, 3000);
    }
  } catch {
    sessionStorage.removeItem("acxxelOpportunityResume");
  }

})();
