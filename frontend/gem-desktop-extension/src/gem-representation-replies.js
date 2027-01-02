// Representation Replies: GeM publishes the department's replies on the public
// All Bids page (View Representation), where they are visible without a login.
// Only the bids we made a representation on are searched by bid number, so the
// thousands of All Bids pages are never walked. This only reads; it submits
// nothing on GeM.
(() => {
  const STATE_KEY = "gemRepresentationReplySync";
  const STOP_KEY = "gemRepresentationReplyStop";
  const MODAL_SELECTOR = ".modal, [role=dialog], .modal-content, .ngdialog-content, .ui-dialog";
  const CONTROL_SELECTOR = "a, button, [role=button], [onclick], [ng-click]";
  const CLOSE_SELECTOR = '.close, [data-dismiss="modal"], [data-bs-dismiss="modal"], [aria-label="Close" i]';

  const clean = (value) => String(value || "").replace(/\s+/g, " ").trim();

  // cellRows: the table's rows as arrays of cell text, header row included.
  // Section spans several rows, so a shorter row belongs to the section above.
  function parseReplyRows(cellRows) {
    const headerIndex = cellRows.findIndex((cells) => (
      cells.some((cell) => /^query/i.test(clean(cell))) && cells.some((cell) => /^reply/i.test(clean(cell)))
    ));
    if (headerIndex < 0) return [];
    const header = cellRows[headerIndex].map(clean);
    const queryColumn = header.findIndex((cell) => /^query/i.test(cell));
    const replyColumn = header.findIndex((cell) => /^reply/i.test(cell));
    const rows = [];
    let section = "";
    for (const cells of cellRows.slice(headerIndex + 1)) {
      const offset = header.length - cells.length;
      if (offset < 0 || offset > queryColumn) continue;
      if (!offset && queryColumn > 0) section = clean(cells[0]) || section;
      const query = String(cells[queryColumn - offset] || "").trim();
      const reply = String(cells[replyColumn - offset] || "").trim();
      // Every reply is kept, even one whose query cell is empty.
      if (reply) rows.push({ section, query, reply });
    }
    return rows;
  }

  const publishedOn = (value) => (
    clean(value).match(/response\s+publication\s+date\s*:?\s*(\d{1,2}-\d{1,2}-\d{4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?)?)/i)?.[1] || ""
  );

  // The card's current End Date (GeM shows IST), as an ISO date. A corrigendum
  // that extends a bid changes it here; the bid PDF keeps the original date.
  function cardEndDate(value) {
    const parts = clean(value).match(/End\s+Date(?:\s*\/?\s*Time)?\s*:?\s*(\d{1,2})[-/](\d{1,2})[-/](\d{4})\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*([AP]M)?/i);
    if (!parts) return "";
    const [, day, month, year, rawHour, minute, half = ""] = parts;
    const hour = /pm/i.test(half) ? (Number(rawHour) % 12) + 12 : /am/i.test(half) ? Number(rawHour) % 12 : Number(rawHour);
    if (Number(month) < 1 || Number(month) > 12 || Number(day) < 1 || Number(day) > 31 || hour > 23 || Number(minute) > 59) return "";
    const two = (number) => String(number).padStart(2, "0");
    return `${year}-${two(month)}-${two(day)}T${two(hour)}:${minute}:00+05:30`;
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { parseReplyRows, publishedOn, cardEndDate };
  }
  if (typeof chrome === "undefined" || !chrome.runtime?.onMessage) return;

  let running = false;
  const FRAMED = (() => { try { return window.top !== window; } catch { return true; } })();
  const nodeText = (node) => clean(node?.textContent);
  const visible = (node) => {
    const box = node?.getBoundingClientRect?.();
    if (!box || box.width <= 0 || box.height <= 0) return false;
    const style = getComputedStyle(node);
    return style.visibility !== "hidden" && style.display !== "none";
  };
  // Hidden tabs throttle timers, so the service worker does the waiting.
  const sleep = async (ms) => {
    try {
      await chrome.runtime.sendMessage({ type: "GEM_SYNC_WAKE", ms });
    } catch {
      await new Promise((resolve) => setTimeout(resolve, ms));
    }
  };
  async function waitFor(read, ms) {
    const end = Date.now() + ms;
    for (;;) {
      const value = read();
      if (value || Date.now() >= end) return value;
      await sleep(250);
    }
  }
  const hasBidNo = (value, bidNo) => {
    const at = value.toUpperCase().indexOf(bidNo.toUpperCase());
    return at >= 0 && !/\d/.test(value[at + bidNo.length] || "");
  };

  // A box whose form goes to another address (the header's Marketplace search
  // posts to mkp.gem.gov.in/search) would take the tab away from All Bids.
  const leavesAllBids = (input) => {
    const action = input.form?.getAttribute("action");
    if (!action || /^(?:#|javascript:)/i.test(action)) return false;
    try {
      const target = new URL(action, location.href);
      return target.origin !== location.origin || !target.pathname.startsWith("/all-bids");
    } catch {
      return true;
    }
  };

  // All Bids' own bid search, never the site header's Marketplace search.
  function searchBox() {
    const candidates = [...document.querySelectorAll('input[type="search"], input[type="text"], input:not([type])')]
      .filter((input) => {
        const label = `${input.placeholder} ${input.id} ${input.name} ${input.getAttribute("aria-label") || ""}`;
        return visible(input) && !input.readOnly
          && /search|keyword|bid/i.test(label) && !/date/i.test(label)
          && !input.closest("header, nav, .navbar, .header, #header, .top-header, .main-header")
          && !leavesAllBids(input);
      });
    const bidLabel = (input) => /bid|ra\s*no/i.test(`${input.placeholder} ${input.id} ${input.name} ${input.getAttribute("aria-label") || ""}`);
    return candidates.find(bidLabel) || candidates[0] || null;
  }

  const describe = (node) => clean(`${node.tagName.toLowerCase()}${node.id ? `#${node.id}` : ""}${typeof node.className === "string" && node.className.trim() ? `.${node.className.trim().split(/\s+/).slice(0, 2).join(".")}` : ""} ${nodeText(node) || node.value || ""}`).slice(0, 80);

  // Only a control that says "search" next to the box is clicked (never a plain
  // link that could leave All Bids); otherwise Enter is pressed in the box.
  // Returns what was done, for the status line.
  // Controls next to the box (up to three levels up), never a dropdown toggle
  // such as the "Contains" search-type selector.
  function searchControls(input) {
    let scope = input.parentElement;
    for (let level = 0; level < 3 && scope?.parentElement && scope.parentElement !== document.body; level += 1) {
      if (scope.querySelector('button, input[type="submit"], [class*="fa-search" i], [id*="search" i]:not(input)')) break;
      scope = scope.parentElement;
    }
    return [...(scope?.querySelectorAll('button, input[type="submit"], input[type="button"], a, span, i, [role=button]') || [])]
      .filter((node) => node !== input && !node.contains(input) && visible(node)
        && !node.matches('.dropdown-toggle, [data-toggle="dropdown"], [data-bs-toggle="dropdown"], [aria-haspopup]')
        && !node.closest(".dropdown-menu")
        && !(node.matches("a[href]") && !/^(?:#|javascript:)/i.test(node.getAttribute("href"))));
  }

  // The magnifier / Search control: its own id, class, title or text says
  // search, or it holds a search icon. The icon itself is lifted to its button.
  function searchButton(input) {
    const score = (node) => {
      const own = `${node.id} ${node.className} ${node.title || ""} ${node.getAttribute("aria-label") || ""} ${node.value || ""}`;
      if (/fa-search|glyphicon-search|search-?icon/i.test(own)) return 3;
      if (/^search$/i.test(nodeText(node)) || /search(?:bid|btn|button|ra)|btn-?search/i.test(own)) return 3;
      if (node.querySelector?.('[class*="fa-search" i], [class*="glyphicon-search" i]')) return 2;
      if (/search/i.test(own)) return 1;
      return 0;
    };
    const best = searchControls(input)
      .map((node) => ({ node, value: score(node) }))
      .filter((item) => item.value > 0)
      .sort((a, b) => b.value - a.value)[0]?.node;
    if (!best) return null;
    return best.matches("i, span") ? best.closest('button, a, [role=button], [onclick]') || best : best;
  }

  // For the status line when the search does not work.
  const controlsNear = (input) => searchControls(input).filter((node) => node.matches("button, a, [role=button], input"))
    .slice(0, 6).map(describe).join(" | ");

  // GeM's search listens through jQuery and checks event.which === 13, which a
  // KeyboardEvent dispatched from here never has. The page bridge (MAIN world)
  // runs the search with jQuery's own events; the native events stay as the
  // fallback when the bridge does not answer.
  let searchCount = 0;
  async function searchBid(bidNo) {
    const input = searchBox();
    if (!input) throw new Error("The search box of the GeM All Bids page was not found.");
    const button = searchButton(input);
    input.focus();
    input.value = bidNo;
    const searchId = `reply-search-${Date.now()}-${searchCount += 1}`;
    input.setAttribute("data-acxxel-search-id", searchId);
    if (button) button.setAttribute("data-acxxel-search-button-id", searchId);
    const answered = new Promise((resolve) => {
      const onDone = (event) => {
        if (event.detail?.searchId !== searchId) return;
        document.removeEventListener("acxxel-gem-searched", onDone);
        resolve(event.detail.done || "searched");
      };
      document.addEventListener("acxxel-gem-searched", onDone);
      setTimeout(() => {
        document.removeEventListener("acxxel-gem-searched", onDone);
        resolve("");
      }, 1500);
    });
    document.dispatchEvent(new CustomEvent("acxxel-gem-search", {
      detail: { searchId, buttonId: button ? searchId : "", value: bidNo },
    }));
    const bridged = await answered;
    const target = `${describe(input)}${button ? `, button ${describe(button)}` : ""}`;
    if (bridged) return `${bridged} in ${target}`;
    for (const type of ["input", "change", "keyup"]) input.dispatchEvent(new Event(type, { bubbles: true }));
    if (button) {
      button.click();
      return `native click in ${target}`;
    }
    for (const type of ["keydown", "keypress", "keyup"]) {
      input.dispatchEvent(new KeyboardEvent(type, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
    }
    return `native Enter in ${target}`;
  }

  // What the page showed when a searched bid was not found, for the status.
  function pageSummary(bidNo, searched) {
    const box = searchBox();
    const shown = [...new Set((document.body.innerText.match(/GEM\/\d{4}\/[BR]\/\d+/gi) || []).map((value) => value.toUpperCase()))];
    return [
      searched ? `search: ${searched}` : "",
      `box value "${box?.value ?? "no box"}"`,
      shown.length ? `page shows ${shown.length} bid(s), e.g. ${shown.slice(0, 2).join(", ")}` : "page shows no bid numbers",
      shown.includes(bidNo.toUpperCase()) ? "the bid IS on the page" : "",
      box ? `controls near box: ${controlsNear(box) || "none"}` : "",
    ].filter(Boolean).join("; ");
  }

  // The bid's card: the largest block around its number holding one bid only.
  // The label is the bid number itself (or "Bid No: ..."), never a longer line
  // such as "results for GEM/..." or the search box area, which would make the
  // whole page look like the card before the results have loaded.
  function bidCard(bidNo) {
    const box = searchBox();
    const label = [...document.querySelectorAll("a, strong, b, span, p, h1, h2, h3, h4, h5, h6, td")]
      .find((node) => visible(node) && !node.closest(MODAL_SELECTOR)
        && !(box && (node.contains(box) || node.closest(".input-group, form")?.contains(box)))
        && nodeText(node).length <= bidNo.length + 20
        && hasBidNo(nodeText(node), bidNo));
    if (!label) return null;
    let card = label;
    while (card.parentElement && card.parentElement !== document.body
      && (nodeText(card.parentElement).match(/bid\s*no\b/gi) || []).length <= 1) {
      card = card.parentElement;
    }
    return card;
  }

  const controlIn = (root, pattern) => [...(root?.querySelectorAll(CONTROL_SELECTOR) || [])]
    .find((node) => visible(node) && pattern.test(nodeText(node))) || null;
  // "View Representation(s)", also with a count or icon text around it. GeM
  // binds some of these links with jQuery on a plain span/div, so any short
  // element with that text counts, lifted to its clickable parent if any.
  const REPRESENTATION_LINK = /^(?:view\s+)?(?:published?\s+)?representations?(?:\s*\(\d+\))?$/i;
  const openModals = () => [...document.querySelectorAll(MODAL_SELECTOR)].filter(visible);
  // The innermost element whose own text is the label is clicked (the click
  // bubbles like a real one). Lifting it to an outer [onclick] block was wrong:
  // on All Bids that block is "View Corrigendum/Representation"'s toggle
  // (getOtherDetails), so clicking it closed the section again. Only a link
  // or button directly around the label is used instead.
  function textControlIn(root, pattern) {
    const matches = [...(root?.querySelectorAll("*") || [])]
      .filter((item) => visible(item) && nodeText(item).length < 60 && pattern.test(nodeText(item)));
    const node = matches.find((item) => !matches.some((other) => other !== item && item.contains(other)));
    if (!node) return null;
    const wrapper = node.closest("a, button, [role=button]");
    return wrapper && nodeText(wrapper).length < 60 ? wrapper : node;
  }
  const representationLink = (card) => textControlIn(card, REPRESENTATION_LINK)
    || openModals().map((modal) => textControlIn(modal, REPRESENTATION_LINK)).find(Boolean) || null;

  // For the status line when the link is not found: what the card offers.
  const cardSummary = (card) => {
    const controls = [...(card?.querySelectorAll("a, button, [role=button], [onclick], [data-toggle]") || [])]
      .filter(visible).map((node) => nodeText(node) || node.title || node.className).filter(Boolean);
    return `card ${describe(card).slice(0, 40)}; controls: ${[...new Set(controls)].slice(0, 8).join(" | ") || "none"}`;
  };

  // The page and any same-origin frame (the replies popup can load in one).
  const documents = () => [document, ...[...document.querySelectorAll("iframe")].map((frame) => {
    try { return frame.contentDocument; } catch { return null; }
  }).filter(Boolean)];
  const isReplyHeader = (row) => {
    const cells = [...row.querySelectorAll(":scope > td, :scope > th")].map(nodeText);
    return cells.some((cell) => /^query/i.test(cell)) && cells.some((cell) => /^reply/i.test(cell));
  };

  // The table holding the Query / Reply header (in any row). A header kept in
  // its own table (rows in the next one) is returned with those rows too.
  function replyTable(bidNo) {
    for (const doc of documents()) {
      const tables = [...doc.querySelectorAll("table")];
      for (const [index, table] of tables.entries()) {
        if (!visible(table) || ![...table.querySelectorAll("tr")].some(isReplyHeader)) continue;
        const scope = table.closest(MODAL_SELECTOR) || doc.body;
        if (doc === document && !hasBidNo(nodeText(scope), bidNo)) continue;
        const rows = [...table.querySelectorAll("tr")];
        if (rows.length <= 1) {
          const next = tables.slice(index + 1).find((item) => visible(item) && scope.contains(item));
          if (next) rows.push(...next.querySelectorAll("tr"));
        }
        return { table, rows, scope };
      }
    }
    return null;
  }

  // Arms the page bridge to catch the next window.open; resolves with
  // { url } or { html } (empty object when nothing was opened in 20 s).
  let captureCount = 0;
  function captureWindowOpen() {
    const captureId = `reply-open-${Date.now()}-${captureCount += 1}`;
    return new Promise((resolve) => {
      const onCaptured = (event) => {
        if (event.detail?.captureId !== captureId) return;
        document.removeEventListener("acxxel-gem-open-captured", onCaptured);
        resolve(event.detail);
      };
      document.addEventListener("acxxel-gem-open-captured", onCaptured);
      setTimeout(() => {
        document.removeEventListener("acxxel-gem-open-captured", onCaptured);
        resolve({});
      }, 21000);
      document.dispatchEvent(new CustomEvent("acxxel-gem-capture-open", { detail: { captureId } }));
    });
  }

  const linkSummary = (link) => clean(`${link.tagName?.toLowerCase()} href="${link.getAttribute?.("href") || ""}" target="${link.getAttribute?.("target") || ""}" onclick="${(link.getAttribute?.("onclick") || "").slice(0, 80)}"`);

  // A cell's text when the page was fetched (no layout): GeM keeps a short and
  // a full copy for "Read more", so the longest single inner block wins.
  function fetchedCellText(cell) {
    const strip = (value) => clean(value).replace(/\s*(?:\.\.\.|…)?\s*read\s+(?:more|less)\s*$/i, "").trim();
    const inner = [...cell.querySelectorAll("span, div, p")].map((node) => strip(node.textContent)).filter(Boolean);
    const longest = inner.sort((a, b) => b.length - a.length)[0] || "";
    const whole = strip(cell.textContent);
    return longest && longest.length >= whole.length * 0.5 ? longest : whole;
  }

  // Reads the replies from the window GeM would have opened.
  async function repliesFromWindow({ url = "", html = "" }, bidNo) {
    let source = html;
    if (!source && url) {
      try {
        const response = await fetch(url, { credentials: "include" });
        source = await response.text();
      } catch (error) {
        return { outcome: "no_table", detail: `replies window ${url} could not be read: ${error.message}` };
      }
    }
    const doc = new DOMParser().parseFromString(source || "", "text/html");
    const text = clean(doc.body?.textContent);
    if (NOTHING_PUBLISHED.test(text) && !/query/i.test(text)) return { outcome: "no_reply" };
    const tables = [...doc.querySelectorAll("table")];
    const isHeaderTable = (table) => [...table.querySelectorAll("tr")].some((row) => {
      const cells = [...row.querySelectorAll(":scope > td, :scope > th")].map((cell) => clean(cell.textContent));
      return cells.some((cell) => /^query/i.test(cell)) && cells.some((cell) => /^reply/i.test(cell));
    });
    if (!tables.some(isHeaderTable)) {
      return { outcome: "no_table", detail: `replies window ${url || "(written by GeM)"} has no Query/Reply table; text: ${text.slice(0, 120)}` };
    }
    // Every Query/Reply table on the page (GeM can publish replies more than
    // once); a header-only table takes its rows from the table after it.
    const parsed = [];
    let cellRowsSeen = 0;
    tables.forEach((table, index) => {
      if (!isHeaderTable(table)) return;
      const rows = [...table.querySelectorAll("tr")];
      if (rows.length <= 1 && tables[index + 1] && !isHeaderTable(tables[index + 1])) rows.push(...tables[index + 1].querySelectorAll("tr"));
      const cellRows = rows.map((row) => [...row.querySelectorAll(":scope > td, :scope > th")].map(fetchedCellText));
      cellRowsSeen += cellRows.length;
      for (const row of parseReplyRows(cellRows)) {
        if (!parsed.some((item) => item.section === row.section && item.query === row.query && item.reply === row.reply)) parsed.push(row);
      }
    });
    if (!parsed.length) return { outcome: "no_reply", detail: `replies window table had ${cellRowsSeen} row(s)` };
    if (/GEM\/\d{4}\/[BR]\/\d+/i.test(text) && !hasBidNo(text, bidNo)) {
      return { outcome: "no_table", detail: `replies window ${url} is for another bid` };
    }
    return { outcome: "read", rows: parsed, published: publishedOn(text) };
  }
  const NOTHING_PUBLISHED = /no\s+(?:details|data|records?|representations?)\s+(?:available|found)/i;

  // GeM's link runs view_representation_modal(<id>), which loads
  // /publish-representations/<id> into the popup. For some bids GeM's page
  // fails to put the loaded replies into the popup (it stays empty); the
  // replies are then read from that address directly.
  function publishedRepresentationsUrl(link) {
    for (let node = link, level = 0; node?.getAttribute && level < 4; node = node.parentElement, level += 1) {
      const match = String(node.getAttribute("onclick") || "").match(/view_representation_modal\(\s*['"]?(\d+)/);
      if (match) return new URL(`/publish-representations/${match[1]}`, location.href).href;
    }
    return "";
  }

  // For the status line when the replies table is not found.
  function popupSummary() {
    const modals = openModals();
    const frames = document.querySelectorAll("iframe").length;
    const tables = documents().reduce((sum, doc) => sum + [...doc.querySelectorAll("table")].filter(visible).length, 0);
    const texts = modals.map((modal) => nodeText(modal).slice(0, 90)).join(" | ");
    return `${modals.length} popup(s), ${tables} visible table(s), ${frames} frame(s)${texts ? `; popup text: ${texts}` : ""}`;
  }

  async function closeModals() {
    for (const modal of openModals()) {
      const close = [...modal.querySelectorAll(`${CLOSE_SELECTOR}, button, a`)]
        .find((node) => visible(node) && (node.matches(CLOSE_SELECTOR) || /^(?:close|×)$/i.test(nodeText(node))));
      close?.click();
    }
    if (await waitFor(() => !openModals().length, 2500)) return;
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 27, which: 27, bubbles: true }));
    await waitFor(() => !openModals().length, 1500);
  }

  // GeM's own "No data found" box: the search ran and has no such bid (it was
  // cancelled, or has ended and left the list).
  const noDataBox = () => [...document.querySelectorAll("div, p, span, h3, h4, h5")]
    .filter((node) => !node.children.length && visible(node) && !node.closest(MODAL_SELECTOR))
    .find((node) => /^no\s+data\s+found\.?$/i.test(nodeText(node))) || null;

  // After many searches GeM can stop answering: the list stays empty, with no
  // bid and no "No data found" box. That says nothing about the bid.
  const pageSilent = () => !noDataBox() && !/GEM\/\d{4}\/[BR]\/\d+/i.test(document.body.innerText);

  // The public All Bids page's status filters (Ongoing Bids/RA, Bid/RA Status,
  // Cancelled Bids/RA); the logged-in view has no Cancelled one.
  function statusFilter(pattern) {
    for (const box of document.querySelectorAll('input[type="checkbox"], input[type="radio"]')) {
      const label = box.closest("label") || (box.id && document.querySelector(`label[for="${CSS.escape(box.id)}"]`))
        || box.nextElementSibling || box.parentElement;
      if (pattern.test(nodeText(label))) return box;
    }
    return null;
  }

  // Of the bids Ongoing has "No data found" for, the ones GeM lists under
  // "Cancelled Bids/RA": certain, also after the End Date. Run as soon as
  // a bid is missing; the filter is back on Ongoing before the next bid.
  // checked(bidNo, isCancelled) is called after each bid, so a page reload
  // loses none. Returns { note: why it could not run, silent: GeM stopped
  // answering, restored: the filter is back on Ongoing }.
  async function cancelledOnGem(bidNumbers, step, stopped, checked) {
    const CANCELLED = /^cancelled\s+bids?\s*\/\s*ras?$/i;
    const ONGOING = /^ongoing\s+bids?\s*\/\s*ras?$/i;
    const setFilter = async (pattern, on) => {
      const box = statusFilter(pattern);
      if (box && box.checked !== on) { box.click(); await sleep(2000); }
      return statusFilter(pattern)?.checked === on;
    };
    if (!(await waitFor(() => statusFilter(CANCELLED), 10000))) return { note: "GeM's Cancelled Bids/RA filter was not on the page", restored: true };
    if (!(await setFilter(CANCELLED, true))) return { note: "GeM's Cancelled Bids/RA filter could not be selected" };
    await setFilter(ONGOING, false);
    for (const bidNo of bidNumbers) {
      if (await stopped()) break;
      if (!statusFilter(CANCELLED)?.checked && !(await setFilter(CANCELLED, true))) return { note: "GeM's Cancelled Bids/RA filter was lost" };
      await step(bidNo);
      await closeModals();
      if (!bidCard(bidNo)) {
        if (!(await waitFor(searchBox, 10000))) return { silent: true };
        await searchBid(bidNo);
        const from = Date.now();
        // "No data found" may be the previous bid's for a moment.
        await waitFor(() => bidCard(bidNo) || (Date.now() - from > 6000 && noDataBox()), 12000);
        if (pageSilent()) return { silent: true };
      }
      // The card itself says "Status: Bid Cancelled".
      const isCancelled = () => {
        const card = bidCard(bidNo);
        return Boolean(card) && /status\s*:?\s*bid\s+cancell?ed/i.test(card.innerText || card.textContent);
      };
      await checked(bidNo, Boolean(await waitFor(isCancelled, 2000) && statusFilter(CANCELLED)?.checked));
    }
    const ongoing = await setFilter(ONGOING, true);
    return { restored: await setFilter(CANCELLED, false) && ongoing };
  }

  async function readReplies(bidNo, step, seen) {
    await closeModals();
    let searched = "";
    if (!bidCard(bidNo)) {
      // GeM can answer with a page that has no search at all.
      if (!(await waitFor(searchBox, 10000))) return { outcome: "silent" };
      await step("searching GeM");
      searched = await searchBid(bidNo);
      await step(`searching GeM (${searched})`);
    }
    const card = await waitFor(() => bidCard(bidNo), 12000);
    if (!card) {
      // Read only after the full wait: right after a search the box can still
      // be the previous bid's.
      if (noDataBox() && clean(searchBox()?.value).toUpperCase() === bidNo.toUpperCase()) {
        return { outcome: "not_on_gem" };
      }
      if (pageSilent()) return { outcome: "silent" };
      return { outcome: "not_found", detail: pageSummary(bidNo, searched) };
    }
    seen.found = true;
    // innerText keeps the lines apart; textContent can glue "AM" to "End Date".
    const endDate = () => { const now = bidCard(bidNo) || card; return cardEndDate(now.innerText || now.textContent); };
    seen.endDate = await waitFor(endDate, 3000);
    // GeM's card has "View Corrigendum/Representation"; its popup holds the
    // "View Representation" link that opens the replies. The results can
    // finish rendering a moment after the bid number shows.
    const CORRIGENDUM_LINK = /^view\s+corrigendum(?:\s*\/\s*representations?)?$/i;
    const opener = () => {
      const current = bidCard(bidNo) || card;
      return representationLink(current) || textControlIn(current, CORRIGENDUM_LINK);
    };
    // A popup saying "No details available" means nothing is published yet:
    // the scan moves to the next bid at once instead of waiting it out.
    const NOTHING = /no\s+(?:details|data|records?|representations?)\s+(?:available|found)/i;
    const nothingShown = () => openModals().some((modal) => NOTHING.test(nodeText(modal)));
    let link = await waitFor(opener, 4000);
    if (link && CORRIGENDUM_LINK.test(nodeText(link))) {
      await step("opening View Corrigendum/Representation");
      link.click();
      link = await waitFor(() => representationLink(bidCard(bidNo)) || (nothingShown() ? "nothing" : null), 8000);
      // A popup can say it about the corrigendum part while the representation
      // link is still rendering, so it gets one short last look.
      if (link === "nothing") link = await waitFor(() => representationLink(bidCard(bidNo)), 800);
      if (!link) {
        await closeModals();
        return { outcome: "no_reply" };
      }
    }
    if (!link) {
      const detail = cardSummary(bidCard(bidNo) || card);
      await closeModals();
      return { outcome: "no_link", detail };
    }
    // GeM's reply page holds every published reply; it is read directly when
    // the link names it (the popup can stay empty on GeM's side).
    const replyPage = publishedRepresentationsUrl(link);
    if (replyPage) {
      await step("reading the published replies");
      const direct = await repliesFromWindow({ url: replyPage }, bidNo);
      if (direct.outcome !== "no_table") {
        await closeModals();
        return direct;
      }
    }
    await step("opening View Representation");
    // The corrigendum popup still open behind can itself say "No details
    // available" (about the corrigendum); only a popup opened by this click
    // counts for that.
    const before = new Set(openModals());
    const newNothing = () => openModals().some((modal) => !before.has(modal) && NOTHING.test(nodeText(modal)));
    // GeM opens the replies in a new window: a link's own address is read
    // directly, otherwise the page bridge catches the window GeM opens.
    const href = link.getAttribute?.("href") || "";
    const directUrl = href && !/^(?:#|javascript:)/i.test(href) ? new URL(href, location.href).href : "";
    const opened = directUrl ? Promise.resolve({ url: directUrl }) : captureWindowOpen();
    if (!directUrl) link.click();
    let windowResult = null;
    opened.then((value) => { windowResult = value || {}; });
    let found = await waitFor(() => replyTable(bidNo) || (newNothing() ? "nothing" : null)
      || (windowResult && (windowResult.url || windowResult.html) ? "window" : null), 15000);
    if (found === "window") {
      const fromWindow = await repliesFromWindow(windowResult, bidNo);
      await closeModals();
      return fromWindow;
    }
    if (found === "nothing") found = await waitFor(() => replyTable(bidNo), 1000);
    if (!found) {
      const detail = `${popupSummary()}; link: ${linkSummary(link)}`;
      const nothing = newNothing();
      await closeModals();
      const url = !nothing && publishedRepresentationsUrl(link);
      if (url) {
        const direct = await repliesFromWindow({ url }, bidNo);
        if (direct.outcome !== "no_table") return direct;
        return { outcome: "no_table", detail: `${detail}; ${direct.detail}` };
      }
      return { outcome: nothing ? "no_reply" : "no_table", detail };
    }
    for (const more of [...found.scope.querySelectorAll("a, span, button")]) {
      if (visible(more) && /^read\s+more$/i.test(nodeText(more))) more.click();
    }
    await sleep(300);
    const fresh = replyTable(bidNo) || found;
    const cellRows = fresh.rows.map((row) => (
      [...row.querySelectorAll(":scope > td, :scope > th")]
        .map((cell) => String(cell.innerText || cell.textContent || "").replace(/\s*(?:\.\.\.|…)?\s*read\s+(?:more|less)\s*$/i, "").trim())
    ));
    const rows = parseReplyRows(cellRows);
    const published = publishedOn(nodeText(fresh.scope));
    await closeModals();
    // An empty result from a table that is there says what it looked like.
    const detail = rows.length ? "" : `table had ${cellRows.length} row(s); header: ${(cellRows.find((cells) => cells.some((cell) => /^query/i.test(cell))) || []).join(" / ")}`;
    return { outcome: rows.length ? "read" : "no_reply", rows, published, detail };
  }

  const OUTCOME_NOTES = {
    not_found: "not found in All Bids search",
    not_on_gem: "GeM says No data found: cancelled, or ended",
    no_link: "no View Representation link on the bid",
    no_table: "representation popup did not load",
    no_reply: "no reply published yet",
    no_match: "replies published, but none could be saved",
    not_tracked: "reply read, but this bid is no longer waiting on a representation in the connected Acxxel (local or server)",
    timeout: "GeM did not answer within a minute; skipped",
  };
  // One bid never holds the scan for more than this.
  const BID_TIMEOUT_MS = 60000;
  // GeM's search can reload the page, which ends this script: the tab keeps
  // the run in sessionStorage and the reloaded page carries on from storage.
  const RUN_MARK = "acxxelReplyRun";
  const RESUME_WITHIN_MS = 180000;
  // GeM stopped answering: wait, open the page again and repeat the same bid.
  // Still silent after these waits, the scan ends and is tried again later.
  const SILENT_WAITS_MS = [20000, 60000, 180000, 300000, 600000];
  // This many bids without View Representation: GeM shows its logged-in view.
  const LOGGED_IN_AFTER = 5;

  async function run(bidNumbers, resume = null, separate = false) {
    // separate: the hidden page already has its own logged-out GeM session.
    const counts = { checked: 0, saved: 0, linked: 0, found: 0, extended: 0, cancelled: 0, separate, silent: 0, cancelNote: "", statusError: "", ...(resume?.counts || {}) };
    // Whether a bid is on GeM and its End Date. Never stops the reply scan; a
    // server that refuses it is named at the end.
    const saveStatus = async (bids) => {
      const response = await chrome.runtime.sendMessage({ type: "SAVE_GEM_BID_STATUS", bids }).catch((error) => ({ error: error.message }));
      if (!response?.ok) counts.statusError = response?.error || "no response";
      counts.extended += response?.extended?.length || 0;
      counts.cancelled += response?.cancelled?.length || 0;
    };
    // Stop in the popup.
    const stopRequested = async () => Boolean((await chrome.storage.local.get(STOP_KEY))[STOP_KEY]);
    const problems = resume?.problems || [];
    const total = resume?.total || bidNumbers.length;
    let pending = [...bidNumbers];
    // The missing bid to look up under Cancelled Bids/RA before the next bid.
    let cancelPending = resume?.cancelPending || [];
    const currentBid = () => cancelPending[0] || pending[0] || "";
    const startedAt = Date.now();
    let checkedNow = 0;
    // Reloads met on the current bid; one that keeps reloading the page is skipped.
    let resumes = resume && resume.resumeBid === currentBid() ? Number(resume.resumes || 0) + 1 : resume ? 1 : 0;
    const report = (status, message) => chrome.storage.local.set({ [STATE_KEY]: {
      status, message, total, ...counts, counts, problems, pending, cancelPending,
      resumeBid: currentBid(), resumes, updatedAt: Date.now(),
    } });
    if (resumes > 2 && cancelPending.length) {
      problems.push({ bidNo: cancelPending[0], reason: "GeM page kept reloading in Cancelled Bids; skipped" });
      cancelPending = cancelPending.slice(1);
      resumes = 0;
    } else if (resumes > 2 && pending.length) {
      problems.push({ bidNo: pending[0], reason: "GeM page kept reloading on this bid; skipped" });
      counts.checked += 1;
      pending = pending.slice(1);
      resumes = 0;
    }
    // failed: the scan did not get through, so the server may hand it to
    // another computer.
    const finish = (failed = false, openSeparate = false) => {
      try { sessionStorage.removeItem(RUN_MARK); } catch { /* storage blocked */ }
      chrome.runtime.sendMessage({ type: "GEM_REPRESENTATION_REPLIES_DONE", failed, openSeparate, left: [...new Set([...cancelPending, ...pending])] }).catch(() => {});
    };
    try { sessionStorage.setItem(RUN_MARK, "1"); } catch { /* storage blocked */ }
    const endNotes = () => [
      counts.cancelNote && ` Cancelled bids not checked: ${counts.cancelNote}.`,
      counts.statusError && ` Acxxel did not save the bid status: ${counts.statusError}.`,
    ].filter(Boolean).join("");
    const totals = () => `${counts.saved} replies saved; ${counts.extended} extended, ${counts.cancelled} cancelled on GeM.${endNotes()}`;
    // The reloaded page carries on from the saved state (only the hidden page:
    // a reload of a tab is the user's and stops the scan).
    const reopen = async () => {
      if (location.pathname.startsWith("/all-bids")) location.reload(); else location.href = "/all-bids";
      await sleep(30000);
    };
    const leftCount = () => new Set([...pending, ...cancelPending]).size;
    const stopScan = async () => {
      await report("stopped", `Stopped after ${counts.checked} of ${total} bids (${leftCount()} left). ${totals()}`);
      finish();
    };
    const silentPage = async () => {
      const wait = SILENT_WAITS_MS[counts.silent];
      if (FRAMED && wait) {
        counts.silent += 1;
        let reported = 0;
        for (const end = Date.now() + wait; Date.now() < end;) {
          // Saved again and again, so a long wait is not taken for a dead scan.
          if (Date.now() - reported > 30000) {
            reported = Date.now();
            await report("running", `GeM stopped answering at ${currentBid()} (${counts.checked} of ${total} bids done); trying again in ${Math.ceil((end - Date.now()) / 1000)}s...`);
          }
          await sleep(1000);
          if (await stopRequested()) { await stopScan(); return; }
        }
        // Our own reload: it never counts towards skipping the bid.
        resumes = -1;
        await report("running", `Opening GeM All Bids again for ${currentBid()}...`);
        await reopen();
        return;
      }
      await report("stopped", `GeM stopped answering after ${counts.checked} of ${total} bids; it is tried again by itself in 15 minutes. ${totals()}`);
      finish(true);
    };
    // True when the scan must leave this page (GeM silent, filter not back).
    const checkCancelled = async () => {
      const result = await cancelledOnGem(
        [...cancelPending],
        (bidNo) => report("running", `Checking ${bidNo} in GeM's Cancelled Bids (${counts.checked} of ${total} bids done)...`),
        stopRequested,
        async (bidNo, isCancelled) => {
          await saveStatus([{ bid_no: bidNo, found: false, cancelled: isCancelled }]);
          const note = problems.findLast((item) => item.bidNo === bidNo);
          if (note) note.reason = isCancelled ? "CANCELLED on GeM" : "not in Ongoing Bids nor in Cancelled Bids: ended";
          cancelPending = cancelPending.filter((item) => item !== bidNo);
          resumes = 0;
          counts.silent = 0;
          await report("running", `Checked ${bidNo} in GeM's Cancelled Bids.`);
        },
      ).catch((error) => ({ note: error.message || "it stopped" }));
      if (result.silent) { await silentPage(); return true; }
      if (result.note) { counts.cancelNote = result.note; cancelPending = []; }
      if (result.restored) return false;
      // Another filter would make the next bids look missing or still live.
      if (!FRAMED) throw new Error("GeM's Ongoing Bids filter could not be put back.");
      await report("running", "Opening GeM All Bids again...");
      await reopen();
      return true;
    };
    try {
      // Saved first, so a reload by GeM's bot check carries on from storage.
      if (!resume) await report("running", "Waiting for GeM All Bids...");
      await waitFor(searchBox, 15000);
      while (pending.length || cancelPending.length) {
        if (await stopRequested()) { await stopScan(); return; }
        if (cancelPending.length) {
          if (await checkCancelled()) return;
          continue;
        }
        const bidNo = pending[0];
        const speed = checkedNow ? `, about ${Math.round((Date.now() - startedAt) / checkedNow / 1000)}s per bid` : "";
        const label = `Checking ${bidNo} (${counts.checked + 1} of ${total}${speed})`;
        await report("running", `${label}...`);
        const step = (text) => report("running", `${label}: ${text}...`);
        let timer = null;
        const seen = {};
        const result = await Promise.race([
          readReplies(bidNo, step, seen),
          new Promise((resolve) => { timer = setTimeout(() => resolve({ outcome: "timeout" }), BID_TIMEOUT_MS); }),
        ]).finally(() => clearTimeout(timer));
        if (result.outcome === "timeout") await closeModals();
        let outcome = result.outcome;
        if (outcome === "silent") { await silentPage(); return; }
        counts.silent = 0;
        if (seen.found) await saveStatus([{ bid_no: bidNo, found: true, end_date: seen.endDate || "" }]);
        if (!["not_found", "not_on_gem"].includes(outcome)) counts.found += 1;
        if (!["not_found", "not_on_gem", "no_link"].includes(outcome)) counts.linked += 1;
        if (FRAMED && !counts.separate && !counts.linked && counts.found >= LOGGED_IN_AFTER) {
          await report("stopped", "GeM is logged in on this Chrome; opening All Bids separately, logged out...");
          finish(false, true);
          return;
        }
        if (outcome === "read") {
          const response = await chrome.runtime.sendMessage({
            type: "SAVE_GEM_REPRESENTATION_REPLIES",
            results: [{ bid_no: bidNo, published_on: result.published, rows: result.rows }],
          });
          if (!response?.ok) throw new Error(`${bidNo}: reply could not be saved (${response?.error || "no response"}).`);
          counts.saved += Number(response.replies || 0);
          // unchanged: every reply read was saved on an earlier scan.
          if (!response.replies && !(response.unchanged || []).includes(bidNo)) {
            outcome = (response.missing || []).includes(bidNo) ? "not_tracked" : "no_match";
          }
        }
        if (OUTCOME_NOTES[outcome]) {
          problems.push({ bidNo, reason: `${OUTCOME_NOTES[outcome]}${result.detail ? ` (${result.detail})` : ""}` });
        }
        counts.checked += 1;
        pending = pending.slice(1);
        if (["not_on_gem", "not_found"].includes(outcome)) cancelPending = [bidNo];
        resumes = 0;
        checkedNow += 1;
        const perBid = Math.round((Date.now() - startedAt) / checkedNow / 1000);
        await report("running", `Checked ${bidNo} (${counts.checked} of ${total}, about ${perBid}s per bid).`);
        await sleep(300);
      }
      // Every found bid without the link usually means GeM is showing the
      // logged-in view of All Bids.
      const hint = counts.found && !counts.linked
        ? " No bid showed View Representation: log out of GeM, or run this from a Chrome profile not logged in to GeM."
        : "";
      await report("complete", `Done. Checked ${counts.checked} bids; ${totals()}${hint}`);
      finish(Boolean(hint));
    } catch (error) {
      // A tab stays open so the page can be looked at; the hidden page closes.
      try { sessionStorage.removeItem(RUN_MARK); } catch { /* storage blocked */ }
      await report("failed", `${error.message || "Representation Replies failed."} Replies already read are saved.`);
      if (FRAMED) finish(true);
    } finally {
      running = false;
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== "RUN_GEM_REPRESENTATION_REPLIES") return undefined;
    if (running) {
      sendResponse({ ok: false, error: "Representation Replies is already running." });
      return undefined;
    }
    running = true;
    run(message.bidNumbers || []);
    sendResponse({ ok: true });
    return undefined;
  });

  // This tab's run was cut off by a page reload: carry on with the bids left.
  (async () => {
    let marked = false;
    try { marked = sessionStorage.getItem(RUN_MARK) === "1"; } catch { /* storage blocked */ }
    if (!marked || running) return;
    // A refresh by the user (not GeM's search, which is a normal navigation)
    // stops the scan; gem-bid-sync.js tells the background, which clears it.
    // Nobody can refresh the hidden page: a reload there is GeM's bot check.
    if (!FRAMED && performance.getEntriesByType?.("navigation")?.[0]?.type === "reload") {
      try { sessionStorage.removeItem(RUN_MARK); } catch { /* storage blocked */ }
      return;
    }
    const { [STATE_KEY]: state } = await chrome.storage.local.get(STATE_KEY);
    const fresh = state?.status === "running" && Date.now() - Number(state.updatedAt || 0) < RESUME_WITHIN_MS;
    if (!fresh || !Array.isArray(state.pending) || !(state.pending.length || state.cancelPending?.length || state.counts?.checked)) {
      try { sessionStorage.removeItem(RUN_MARK); } catch { /* storage blocked */ }
      return;
    }
    running = true;
    run(state.pending, state);
  })();

  // The hidden page of the hourly auto scan (an offscreen document, so the
  // page is in a frame): once All Bids has really loaded (not GeM's bot
  // check, which reloads the page), it asks the background for its bids.
  (async () => {
    if (!FRAMED) return;
    try { if (sessionStorage.getItem(RUN_MARK) === "1") return; } catch { /* storage blocked */ }
    if (!(await waitFor(searchBox, 30000)) || running) return;
    const response = await chrome.runtime.sendMessage({ type: "CLAIM_REPLY_JOB" }).catch(() => null);
    const bidNumbers = response?.bidNumbers || [];
    if (!bidNumbers.length || running) return;
    running = true;
    run(bidNumbers, null, Boolean(response.separate));
  })();
})();
