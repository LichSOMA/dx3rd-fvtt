/* global CONFIG, Hooks, foundry */

/**
 * 사이오닉(`type: "psionic"`) — 이펙트(`power`)와 동일한 옵션·대상 탭 스키마.
 * 차이: 레벨은 침식률 가산 없음(`level.value` = `init`만), 상세는 `hp.cost`(문자열)로 HP 비용.
 */

/**
 * @param {object} system
 * @param {foundry.documents.Item | null} [item]
 * @returns {object}
 */
function ensurePsionicSystemDefaults(system, item) {
  window.DX3rdItemUtils.ensurePowerSystemDefaults(system, item);
  const s = system ?? {};
  // 사이오닉은 이펙트 분류(powerType)를 쓰지 않는다.
  if ("powerType" in s) delete s.powerType;
  const lv = s.level ?? {};
  lv.check = false;
  const initNum = Number(lv.init) || 0;
  lv.value = Math.trunc(initNum);

  s.hp ??= {};
  if (s.hp.cost === undefined || s.hp.cost === null) {
    const legacy = s.encroach?.cost;
    s.hp.cost = legacy !== undefined && legacy !== null ? String(legacy) : "0";
  } else {
    s.hp.cost = String(s.hp.cost);
  }

  return s;
}

Hooks.once("init", () => {
  CONFIG.DX3rd = CONFIG.DX3rd || {};
  CONFIG.DX3rd.defaultArtwork = CONFIG.DX3rd.defaultArtwork || {};
  CONFIG.DX3rd.defaultArtwork.Item = foundry.utils.mergeObject(CONFIG.DX3rd.defaultArtwork.Item || {}, {
    psionic: "icons/svg/lightning.svg"
  });
});

window.DX3rdItemTypePrepare = window.DX3rdItemTypePrepare || {};
window.DX3rdItemTypePrepare.psionic = ensurePsionicSystemDefaults;

window.DX3rdItemUtils = Object.assign(window.DX3rdItemUtils || {}, {
  ensurePsionicSystemDefaults
});

Hooks.on("preUpdateItem", (item, changes, _options, _userId) => {
  if (item.type !== "psionic") return;
  const sys = changes.system;
  if (!sys || typeof sys !== "object") return;
  window.DX3rdSharedItem?.applyPreUpdateDisableAndTargetApplied?.(item, changes);
});
