const URL_PATTERN = /\b(?:https?:\/\/|www\.)[^\s<>"'`]+/gi;

const TRAILING_PUNCTUATION = /[.,;:!?'"…]+$/;

const CLOSING_BRACKETS = { ")": "(", "]": "[", "}": "{" };

const BARE_HOST_PREFIX = /^www\./i;

function countOccurrences(text, character) {
    let count = 0;
    for (const candidate of text) {
        if (candidate === character) count += 1;
    }
    return count;
}

function stripUnbalancedBrackets(url) {
    let result = url;
    let last = result.at(-1);

    while (CLOSING_BRACKETS[last] && countOccurrences(result, last) > countOccurrences(result, CLOSING_BRACKETS[last])) {
        result = result.slice(0, -1);
        last = result.at(-1);
    }

    return result;
}

function trimUrl(raw) {
    const trimmed = raw.trim().replace(TRAILING_PUNCTUATION, "");
    return stripUnbalancedBrackets(trimmed);
}

export function normalizeUrl(raw) {
    let candidate = trimUrl(raw);

    if (BARE_HOST_PREFIX.test(candidate)) candidate = `https://${candidate}`;

    try {
        const { protocol, href } = new URL(candidate);
        if (protocol !== "http:" && protocol !== "https:") return null;
        return href;
    } catch {
        return null;
    }
}

export function findUrlRanges(text) {
    const ranges = [];

    for (const match of text.matchAll(URL_PATTERN)) {
        if (!normalizeUrl(match[0])) continue;

        const trimmed = trimUrl(match[0]);
        ranges.push({ start: match.index, end: match.index + trimmed.length });
    }

    return ranges;
}

export function extractUrls(text) {
    const seen = new Set();

    for (const match of text.match(URL_PATTERN) ?? []) {
        const url = normalizeUrl(match);
        if (url) seen.add(url);
    }

    return [...seen];
}
