import { detectProfile, INCOGNITO_PROFILE, profileKeys } from "./profiles.js";
import { findTextRanges } from "./search.js";
import { extractUrls, findUrlRanges, normalizeUrl } from "./urls.js";

const SAVE_DEBOUNCE_MS = 300;
const CURSOR_SAVE_DEBOUNCE_MS = 150;
const SCROLL_SAVE_DEBOUNCE_MS = 150;

const notes = document.getElementById("notes");
const linkCount = document.getElementById("linkCount");
const profileBadge = document.getElementById("profile");
const currentTabBadge = document.getElementById("currentTab");
const openSelectedButton = document.getElementById("openSelected");
const addCurrentTabButton = document.getElementById("addCurrentTab");
const locateCurrentTabButton = document.getElementById("locateCurrentTab");
const findButton = document.getElementById("findLinks");
const searchBar = document.getElementById("searchBar");
const searchInput = document.getElementById("searchInput");
const searchCount = document.getElementById("searchCount");
const searchPrevButton = document.getElementById("searchPrev");
const searchNextButton = document.getElementById("searchNext");
const searchCloseButton = document.getElementById("searchClose");
const statusBar = document.getElementById("status");

let saveTimer = null;
let cursorSaveTimer = null;
let cursorDirty = false;
let lastCursor = null;
let scrollSaveTimer = null;
let scrollDirty = false;
let lastScroll = null;
let restoring = true;
let opening = false;

let currentTabUrl = null;
let currentTabLoaded = false;

let profile = detectProfile();
let keys = profileKeys(profile);
const defaultPlaceholder = notes.placeholder;

let searchMatches = [];
let searchIndex = -1;
let searchActive = false;
let selectionBeforeSearch = null;

function setStatus(message, tone = "muted") {
    statusBar.textContent = message;
    statusBar.dataset.tone = tone;
}

function getSelectedText() {
    return notes.value.slice(notes.selectionStart, notes.selectionEnd);
}

function getAllUrls() {
    return extractUrls(notes.value);
}

function refreshTotalCount() {
    const allCount = getAllUrls().length;

    linkCount.textContent = allCount === 1 ? "1 link" : `${allCount} links`;
}

function updateProfileIndicator() {
    const incognito = profile === INCOGNITO_PROFILE;

    profileBadge.hidden = !incognito;
    profileBadge.title = incognito ? "Private list — separate from normal windows" : "";
    notes.placeholder = incognito
        ? `Private list — separate from normal windows.\n\n${defaultPlaceholder}`
        : defaultPlaceholder;
}

function refreshCurrentTab() {
    if (!currentTabLoaded) return;

    if (!currentTabUrl) {
        currentTabBadge.hidden = true;
        addCurrentTabButton.hidden = false;
        locateCurrentTabButton.hidden = true;
        return;
    }

    const inList = getAllUrls().includes(currentTabUrl);

    currentTabBadge.hidden = false;
    currentTabBadge.textContent = inList ? "✓ In your list" : "Not in your list";
    currentTabBadge.dataset.tone = inList ? "ok" : "muted";

    addCurrentTabButton.hidden = inList;
    locateCurrentTabButton.hidden = !inList;
}

function refreshSelectedCount() {
    const selectedCount = extractUrls(getSelectedText()).length;

    openSelectedButton.textContent =
        selectedCount > 0 ? `Open ${selectedCount} selected` : "Open selected";
    openSelectedButton.disabled = selectedCount === 0;
}

function refreshCounts() {
    refreshTotalCount();
    refreshSelectedCount();
}

function refreshAll() {
    refreshCounts();
    refreshCurrentTab();
}

function saveNow() {
    clearTimeout(saveTimer);
    saveTimer = null;
    setStatus("Saving…");

    chrome.storage.local
        .set({ [keys.notes]: notes.value })
        .then(() => setStatus("Saved", "ok"))
        .catch((error) => setStatus(`Could not save: ${error.message}`, "error"));
}

function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, SAVE_DEBOUNCE_MS);
    setStatus("Saving…");
}

function saveCursorNow() {
    clearTimeout(cursorSaveTimer);
    cursorSaveTimer = null;
    if (restoring) return;

    const cursor = { start: notes.selectionStart, end: notes.selectionEnd };
    cursorDirty = false;

    if (lastCursor && lastCursor.start === cursor.start && lastCursor.end === cursor.end) {
        return;
    }

    lastCursor = cursor;
    chrome.storage.local.set({ [keys.cursor]: cursor }).catch(() => {});
}

function scheduleCursorSave() {
    if (restoring || searchActive) return;
    cursorDirty = true;
    clearTimeout(cursorSaveTimer);
    cursorSaveTimer = setTimeout(saveCursorNow, CURSOR_SAVE_DEBOUNCE_MS);
}

function saveScrollNow() {
    clearTimeout(scrollSaveTimer);
    scrollSaveTimer = null;
    if (restoring) return;

    const scroll = { top: notes.scrollTop, left: notes.scrollLeft };
    scrollDirty = false;

    if (
        lastScroll &&
        lastScroll.top === scroll.top &&
        lastScroll.left === scroll.left
    ) {
        return;
    }

    lastScroll = scroll;
    chrome.storage.local.set({ [keys.scroll]: scroll }).catch(() => {});
}

function scheduleScrollSave() {
    if (restoring) return;
    scrollDirty = true;
    clearTimeout(scrollSaveTimer);
    scrollSaveTimer = setTimeout(saveScrollNow, SCROLL_SAVE_DEBOUNCE_MS);
}

function insertAtCursor(text) {
    const { selectionStart, selectionEnd, value } = notes;
    let start = selectionStart;
    let end = selectionEnd;

    if (start === end) {
        // Appending in the middle of a link would split it in half. Add the new
        // link after the containing line instead so both stay intact.
        const link = findUrlRanges(value).find(
            ({ start: linkStart, end: linkEnd }) => start > linkStart && start < linkEnd,
        );

        if (link) {
            const lineEnd = value.indexOf("\n", link.end);
            start = end = lineEnd === -1 ? value.length : lineEnd;
        }
    }

    const needsLeadingNewline = start > 0 && !/\s$/.test(value.slice(0, start));
    const needsTrailingNewline = end < value.length && !/^\s/.test(value.slice(end));
    const insertion =
        `${needsLeadingNewline ? "\n" : ""}${text}` +
        `${needsTrailingNewline ? "\n" : ""}`;

    notes.value = value.slice(0, start) + insertion + value.slice(end);

    const caret = start + insertion.length;
    notes.setSelectionRange(caret, caret);
    notes.focus();
    refreshAll();
    if (searchActive) refreshSearchMatches();
    saveNow();
    saveCursorNow();
}

function revealOffset(start) {
    const lineHeight = parseFloat(getComputedStyle(notes).lineHeight) || 18;
    const line = notes.value.slice(0, start).split("\n").length - 1;
    const target = line * lineHeight - (notes.clientHeight - lineHeight) / 2;
    const max = Math.max(0, notes.scrollHeight - notes.clientHeight);

    notes.scrollTop = Math.min(Math.max(target, 0), max);
}

function revealCurrentTabInList() {
    if (!currentTabUrl) return;

    const range = findUrlRanges(notes.value).find(
        ({ start, end }) => normalizeUrl(notes.value.slice(start, end)) === currentTabUrl,
    );

    if (!range) {
        setStatus("Couldn't find this page in your list", "warn");
        refreshCurrentTab();
        return;
    }

    if (searchActive) closeSearch();

    notes.focus();
    notes.setSelectionRange(range.start, range.end);
    revealOffset(range.start);
    refreshSelectedCount();
    saveCursorNow();
}

function updateSearchCounter() {
    if (!searchInput.value) {
        searchCount.textContent = "";
        searchCount.dataset.tone = "";
        return;
    }

    if (searchMatches.length === 0) {
        searchCount.textContent = "No matches";
        searchCount.dataset.tone = "warn";
        return;
    }

    searchCount.textContent = `${searchIndex + 1} of ${searchMatches.length}`;
    searchCount.dataset.tone = "";
}

function showSearchMatch(index) {
    const match = searchMatches[index];
    if (!match) return;

    searchIndex = index;
    notes.setSelectionRange(match.start, match.end);
    revealOffset(match.start);
    updateSearchCounter();
}

function runSearch(reset) {
    searchMatches = findTextRanges(notes.value, searchInput.value);

    if (searchMatches.length === 0) {
        searchIndex = -1;
        updateSearchCounter();
        return;
    }

    if (reset || searchIndex < 0 || searchIndex >= searchMatches.length) {
        searchIndex = 0;
    }

    showSearchMatch(searchIndex);
}

function refreshSearchMatches() {
    if (!searchActive) return;

    searchMatches = findTextRanges(notes.value, searchInput.value);

    if (searchMatches.length === 0) {
        searchIndex = -1;
    } else if (searchIndex < 0 || searchIndex >= searchMatches.length) {
        searchIndex = 0;
    }

    updateSearchCounter();
}

function stepSearch(delta) {
    if (searchMatches.length === 0) return;

    const next = (searchIndex + delta + searchMatches.length) % searchMatches.length;
    showSearchMatch(next);
}

function openSearch() {
    if (!searchActive) {
        selectionBeforeSearch = {
            start: notes.selectionStart,
            end: notes.selectionEnd,
        };
        searchActive = true;
        clearTimeout(cursorSaveTimer);
        cursorSaveTimer = null;
        cursorDirty = false;
    }

    searchBar.hidden = false;
    searchInput.focus();
    searchInput.select();
    runSearch(true);
}

function closeSearch() {
    if (!searchActive) return;

    searchBar.hidden = true;
    searchActive = false;

    const match = searchMatches[searchIndex];
    const target = match ?? selectionBeforeSearch;
    selectionBeforeSearch = null;

    if (target) {
        const max = notes.value.length;
        const start = Math.min(Math.max(target.start, 0), max);
        const end = Math.min(Math.max(target.end, start), max);

        notes.setSelectionRange(start, end);
    }

    notes.focus();
    refreshSelectedCount();
    saveCursorNow();
}

async function openUrls(urls) {
    if (urls.length === 0) {
        setStatus("No links in the selection", "warn");
        return;
    }

    if (opening) return;
    opening = true;

    try {
        const results = await Promise.allSettled(
            urls.map((url) => chrome.tabs.create({ url, active: false })),
        );

        const opened = results.filter((result) => result.status === "fulfilled").length;
        const failed = results.length - opened;

        if (failed === 0) {
            setStatus(opened === 1 ? "Opened 1 tab" : `Opened ${opened} tabs`, "ok");
        } else if (opened === 0) {
            setStatus(`Could not open any tabs: ${results[0].reason.message}`, "error");
        } else {
            setStatus(`Opened ${opened} of ${urls.length} tabs; ${failed} failed`, "warn");
        }
    } finally {
        opening = false;
    }
}

openSelectedButton.addEventListener("click", () => {
    openUrls(extractUrls(getSelectedText()));
});

locateCurrentTabButton.addEventListener("click", revealCurrentTabInList);

addCurrentTabButton.addEventListener("click", async () => {
    const warnNoAccess = "Can't read this tab's URL — paste it instead";

    try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab?.url || !/^https?:\/\//i.test(tab.url)) {
            setStatus(warnNoAccess, "warn");
            return;
        }
        const url = normalizeUrl(tab.url);
        if (!url) {
            setStatus(warnNoAccess, "warn");
            return;
        }
        if (getAllUrls().includes(url)) {
            setStatus("This link is already in your notes", "error");
            return;
        }
        insertAtCursor(url);
        setStatus("Added this tab", "ok");
    } catch {
        setStatus(warnNoAccess, "warn");
    }
});

notes.addEventListener("input", () => {
    refreshAll();
    refreshSearchMatches();
    scheduleSave();
});

for (const event of ["select", "click", "keyup", "mouseup", "focus"]) {
    notes.addEventListener(event, refreshSelectedCount);
}

for (const event of ["select", "click", "keyup", "mouseup", "focus", "input"]) {
    notes.addEventListener(event, scheduleCursorSave);
}

document.addEventListener("selectionchange", scheduleCursorSave);
notes.addEventListener("scroll", scheduleScrollSave, { passive: true });

window.addEventListener("blur", () => {
    if (cursorDirty) saveCursorNow();
    if (scrollDirty) saveScrollNow();
});

notes.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        openUrls(extractUrls(getSelectedText()));
    }
});

findButton.addEventListener("click", openSearch);

searchInput.addEventListener("input", () => runSearch(true));

searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
        event.preventDefault();
        stepSearch(event.shiftKey ? -1 : 1);
    } else if (event.key === "Escape") {
        event.preventDefault();
        closeSearch();
    }
});

searchPrevButton.addEventListener("click", () => {
    stepSearch(-1);
    searchInput.focus();
});

searchNextButton.addEventListener("click", () => {
    stepSearch(1);
    searchInput.focus();
});

searchCloseButton.addEventListener("click", closeSearch);

document.addEventListener("keydown", (event) => {
    const modifier = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();

    if (modifier && key === "f") {
        event.preventDefault();
        openSearch();
        return;
    }

    if (key === "f3") {
        event.preventDefault();
        if (searchActive) {
            stepSearch(event.shiftKey ? -1 : 1);
        } else {
            openSearch();
        }
        return;
    }

    if (key === "escape" && searchActive) {
        event.preventDefault();
        closeSearch();
    }
});

window.addEventListener("pagehide", () => {
    if (saveTimer) saveNow();
    if (cursorDirty) saveCursorNow();
    if (scrollDirty) saveScrollNow();
});

function restoreCursor(saved, length) {
    if (!saved || !Number.isFinite(saved.start) || !Number.isFinite(saved.end)) {
        return { start: length, end: length };
    }

    const start = Math.min(Math.max(Math.trunc(saved.start), 0), length);
    const end = Math.min(Math.max(Math.trunc(saved.end), start), length);

    return { start, end };
}

function restoreScroll(saved) {
    if (!saved || !Number.isFinite(saved.top) || !Number.isFinite(saved.left)) {
        return null;
    }

    const maxTop = Math.max(0, notes.scrollHeight - notes.clientHeight);
    const maxLeft = Math.max(0, notes.scrollWidth - notes.clientWidth);

    return {
        top: Math.min(Math.max(Math.trunc(saved.top), 0), maxTop),
        left: Math.min(Math.max(Math.trunc(saved.left), 0), maxLeft),
    };
}

function getInIncognitoContext() {
    return (
        chrome.extension?.inIncognitoContext === true ||
        globalThis.browser?.extension?.inIncognitoContext === true
    );
}

async function getActiveTab() {
    try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        return tab ?? null;
    } catch {
        return null;
    }
}

async function getCurrentWindow() {
    try {
        if (globalThis.browser?.windows?.getCurrent) {
            return await browser.windows.getCurrent();
        }
        return await chrome.windows.getCurrent();
    } catch {
        return null;
    }
}

async function init() {
    const tab = await getActiveTab();
    const needsWindowSignal = !tab || typeof tab.incognito !== "boolean";
    const browserWindow = needsWindowSignal ? await getCurrentWindow() : null;

    profile = detectProfile({
        tab,
        window: browserWindow,
        inIncognitoContext: getInIncognitoContext(),
    });
    keys = profileKeys(profile);
    currentTabUrl = tab?.url ? normalizeUrl(tab.url) : null;
    currentTabLoaded = true;

    updateProfileIndicator();

    let loaded = false;
    let savedCursor = null;
    let savedScroll = null;

    try {
        const stored = await chrome.storage.local.get([
            keys.notes,
            keys.cursor,
            keys.scroll,
        ]);
        const value = stored[keys.notes];
        if (typeof value === "string") notes.value = value;
        savedCursor = stored[keys.cursor];
        savedScroll = stored[keys.scroll];
        loaded = true;
    } catch (error) {
        setStatus(`Could not read your saved notes: ${error.message}`, "error");
    }

    const { start, end } = restoreCursor(savedCursor, notes.value.length);
    const scrollTarget = restoreScroll(savedScroll);
    let restored = false;

    function applyScroll() {
        if (!scrollTarget) return;

        notes.scrollTop = scrollTarget.top;
        notes.scrollLeft = scrollTarget.left;
        lastScroll = { top: notes.scrollTop, left: notes.scrollLeft };
    }

    function finishRestore() {
        if (restored) return;
        restored = true;

        try {
            notes.setSelectionRange(start, end);
            lastCursor = { start, end };
            refreshAll();
            notes.focus();
            applyScroll();
            if (loaded) setStatus("Saved");
        } finally {
            restoring = false;
        }

        // Focusing a textarea scrolls its caret into view, and in some browsers
        // that can happen after the first restore. Put the viewport back once
        // the frame has settled.
        requestAnimationFrame(applyScroll);
    }

    // Prefer to restore after the first paint, but don't depend on a frame
    // being produced (a hidden or background popup may not get one).
    requestAnimationFrame(finishRestore);
    setTimeout(finishRestore, 0);
}

init();
