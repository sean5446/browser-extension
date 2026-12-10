import test from "node:test";
import assert from "node:assert/strict";

import {
  INCOGNITO_PROFILE,
  NORMAL_PROFILE,
  detectProfile,
  profileKeys,
} from "./profiles.js";

test("detects an incognito tab", () => {
  assert.equal(detectProfile({ tab: { incognito: true } }), INCOGNITO_PROFILE);
});

test("detects an incognito extension context", () => {
  assert.equal(detectProfile({ inIncognitoContext: true }), INCOGNITO_PROFILE);
});

test("detects an incognito window", () => {
  assert.equal(detectProfile({ window: { incognito: true } }), INCOGNITO_PROFILE);
});

test("defaults to the normal profile", () => {
  assert.equal(detectProfile({ tab: { incognito: false } }), NORMAL_PROFILE);
  assert.equal(detectProfile({ tab: {} }), NORMAL_PROFILE);
  assert.equal(detectProfile({}), NORMAL_PROFILE);
  assert.equal(detectProfile(), NORMAL_PROFILE);
});

test("keeps the existing storage keys for the normal profile", () => {
  assert.deepEqual(profileKeys(NORMAL_PROFILE), {
    notes: "notes",
    cursor: "cursor",
    scroll: "scroll",
  });
});

test("uses separate storage keys for the incognito profile", () => {
  assert.deepEqual(profileKeys(INCOGNITO_PROFILE), {
    notes: "notes:incognito",
    cursor: "cursor:incognito",
    scroll: "scroll:incognito",
  });
});
