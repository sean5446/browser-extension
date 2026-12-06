import { extractUrls, findUrlRanges, normalizeUrl } from "./urls.js";

const NOTES_KEY = "notes";
const CURSOR_KEY = "cursor";
const SAVE_DEBOUNCE_MS = 300;
const CURSOR_SAVE_DEBOUNCE_MS = 150;

const notes = document.getElementById("notes");
const linkCount = document.getElementById("linkCount");
const openSelectedButton = document.getElementById("openSelected");
const openAllButton = document.getElementById("openAll");
const addCurrentTabButton = document.getElementById("addCurrentTab");
const statusBar = document.getElementById("status");

let saveTimer = null;
let cursorSaveTimer = null;
let cursorDirty = false;
let lastCursor = null;
let restoring = true;
let opening = false;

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
    openAllButton.textContent = allCount > 0 ? `Open all ${allCount}` : "Open all";
    openAllButton.disabled = allCount === 0;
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

function saveNow() {
    clearTimeout(saveTimer);
    saveTimer = null;
    setStatus("Saving…");

    chrome.storage.local
        .set({ [NOTES_KEY]: notes.value })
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
    chrome.storage.local.set({ [CURSOR_KEY]: cursor }).catch(() => {});
}

function scheduleCursorSave() {
    if (restoring) return;
    cursorDirty = true;
    clearTimeout(cursorSaveTimer);
    cursorSaveTimer = setTimeout(saveCursorNow, CURSOR_SAVE_DEBOUNCE_MS);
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
    refreshCounts();
    saveNow();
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

openAllButton.addEventListener("click", () => {
    openUrls(getAllUrls());
});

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
    refreshCounts();
    scheduleSave();
});

for (const event of ["select", "click", "keyup", "mouseup", "focus"]) {
    notes.addEventListener(event, refreshSelectedCount);
}

for (const event of ["select", "click", "keyup", "mouseup", "focus", "input"]) {
    notes.addEventListener(event, scheduleCursorSave);
}

document.addEventListener("selectionchange", scheduleCursorSave);

window.addEventListener("blur", () => {
    if (cursorDirty) saveCursorNow();
});

notes.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        openUrls(extractUrls(getSelectedText()));
    }
});

window.addEventListener("pagehide", () => {
    if (saveTimer) saveNow();
    if (cursorDirty) saveCursorNow();
});

function restoreCursor(saved, length) {
    if (!saved || !Number.isFinite(saved.start) || !Number.isFinite(saved.end)) {
        return { start: length, end: length };
    }

    const start = Math.min(Math.max(Math.trunc(saved.start), 0), length);
    const end = Math.min(Math.max(Math.trunc(saved.end), start), length);

    return { start, end };
}

async function restore() {
    let loaded = false;
    let savedCursor = null;

    try {
        const stored = await chrome.storage.local.get([NOTES_KEY, CURSOR_KEY]);
        const value = stored[NOTES_KEY];
        if (typeof value === "string") notes.value = value;
        savedCursor = stored[CURSOR_KEY];
        loaded = true;
    } catch (error) {
        setStatus(`Could not read your saved notes: ${error.message}`, "error");
    }

    const { start, end } = restoreCursor(savedCursor, notes.value.length);

    requestAnimationFrame(() => {
        try {
            notes.setSelectionRange(start, end);
            lastCursor = { start, end };
            refreshCounts();
            notes.focus();
            if (loaded) setStatus("Saved");
        } finally {
            restoring = false;
        }
    });
}

restore();
