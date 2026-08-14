/* global CONFIG, Hooks, foundry */

/**
 * 워크스 아이템 — 기본 아이콘, `DX3rdItemTypePrepare.works`.
 * `system` 스키마는 신드롬과 같아 `item-syndrome.js`의 `ensureSyndromeSystemDefaults`를 그대로 사용한다.
 * (`item-syndrome.js`가 먼저 로드되어야 한다.)
 */

Hooks.once("init", () => {
  CONFIG.DX3rd = CONFIG.DX3rd || {};
  CONFIG.DX3rd.defaultArtwork = CONFIG.DX3rd.defaultArtwork || {};
  CONFIG.DX3rd.defaultArtwork.Item = foundry.utils.mergeObject(CONFIG.DX3rd.defaultArtwork.Item || {}, {
    works: "icons/sundries/gaming/card-astronomy-pink.webp"
  });
});

window.DX3rdItemTypePrepare = window.DX3rdItemTypePrepare || {};
window.DX3rdItemTypePrepare.works = window.DX3rdItemUtils.ensureSyndromeSystemDefaults;

window.DX3rdItemUtils = Object.assign(window.DX3rdItemUtils || {}, {
  /** 워크스 전용 이름으로 같은 보정 함수 노출 (시트·매크로용) */
  ensureWorksSystemDefaults: window.DX3rdItemUtils.ensureSyndromeSystemDefaults
});
