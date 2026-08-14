/* global CONFIG, Hooks, foundry */

/**
 * 신드롬 아이템 — `system` 기본값, 기본 아이콘, `DX3rdItemTypePrepare.syndrome`.
 * 워크스는 스키마가 같아 `ensureSyndromeSystemDefaults`를 공유하지만 등록·아이콘은 `item-works.js`에서 다룬다.
 * 능력치는 액터와 동일하게 `system.attributes.{body|sense|mind|social}.value`.
 */

const DX3RD_SYNDROME_ABILITY_IDS = ["body", "sense", "mind", "social"];

/**
 * 신드롬(및 워크스) 아이템 `system` 기본값 보장 — `attributes`·해설.
 * 워크스 전용 `attributes.skills.{기능키}.value`는 워크스 시트에서 편집한다.
 * @param {object} system
 * @returns {object}
 */
function ensureSyndromeSystemDefaults(system) {
  const s = system ?? {};
  s.attributes ??= {};
  const attr = s.attributes;

  for (const id of DX3RD_SYNDROME_ABILITY_IDS) {
    attr[id] ??= { value: 0 };
    const cell = attr[id];
    if (typeof cell.value !== "number" || Number.isNaN(cell.value)) cell.value = Number(cell.value) || 0;
  }

  attr.skills ??= {};
  if (typeof attr.skills === "object" && !Array.isArray(attr.skills)) {
    for (const k of Object.keys(attr.skills)) {
      const row = attr.skills[k];
      if (!row || typeof row !== "object") {
        delete attr.skills[k];
        continue;
      }
      const v = row.value;
      attr.skills[k] = { value: typeof v === "number" && !Number.isNaN(v) ? v : Number(v) || 0 };
    }
  } else {
    attr.skills = {};
  }

  if (typeof s.description !== "string") s.description = "";
  return s;
}

Hooks.once("init", () => {
  CONFIG.DX3rd = CONFIG.DX3rd || {};
  CONFIG.DX3rd.defaultArtwork = CONFIG.DX3rd.defaultArtwork || {};
  CONFIG.DX3rd.defaultArtwork.Item = foundry.utils.mergeObject(CONFIG.DX3rd.defaultArtwork.Item || {}, {
    syndrome: "icons/sundries/gaming/card-game-pink.webp"
  });
});

window.DX3rdItemTypePrepare = window.DX3rdItemTypePrepare || {};
window.DX3rdItemTypePrepare.syndrome = ensureSyndromeSystemDefaults;

window.DX3rdItemUtils = Object.assign(window.DX3rdItemUtils || {}, {
  ensureSyndromeSystemDefaults
});
