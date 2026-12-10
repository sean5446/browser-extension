export const NORMAL_PROFILE = "normal";
export const INCOGNITO_PROFILE = "incognito";

const NORMAL_KEYS = Object.freeze({
    notes: "notes",
    cursor: "cursor",
    scroll: "scroll",
});
const INCOGNITO_KEYS = Object.freeze({
    notes: "notes:incognito",
    cursor: "cursor:incognito",
    scroll: "scroll:incognito",
});

export function detectProfile({ tab, window: browserWindow, inIncognitoContext } = {}) {
    if (
        tab?.incognito === true ||
        browserWindow?.incognito === true ||
        inIncognitoContext === true
    ) {
        return INCOGNITO_PROFILE;
    }

    return NORMAL_PROFILE;
}

export function profileKeys(profile) {
    return profile === INCOGNITO_PROFILE ? INCOGNITO_KEYS : NORMAL_KEYS;
}
