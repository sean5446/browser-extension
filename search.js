function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function findTextRanges(text, query) {
    if (typeof text !== "string" || typeof query !== "string" || query.length === 0) {
        return [];
    }

    const pattern = new RegExp(escapeRegExp(query), "gi");
    const ranges = [];

    for (const match of text.matchAll(pattern)) {
        ranges.push({ start: match.index, end: match.index + match[0].length });
    }

    return ranges;
}
