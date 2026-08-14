/* global CONFIG, Hooks, foundry */

/**
 * 레코드 아이템 — 경험점·침식 증가·해설 등 `system` 기본값, 기본 아이콘.
 */

/**
 * 레코드 아이템 `system` 기본값 보장.
 * @param {object} system
 * @returns {object}
 */
function ensureRecordSystemDefaults(system) {
  const s = system ?? {};
  if (typeof s.description !== "string") s.description = "";
  const exp = s.exp;
  if (exp === undefined || exp === null) s.exp = 0;
  else if (typeof exp !== "number") s.exp = Number(exp) || 0;

  s.encroach ??= {};
  if (s.encroach.init === undefined || s.encroach.init === null) s.encroach.init = 0;
  else if (typeof s.encroach.init !== "number") s.encroach.init = Number(s.encroach.init) || 0;

  return s;
}

Hooks.once("init", () => {
  CONFIG.DX3rd = CONFIG.DX3rd || {};
  CONFIG.DX3rd.defaultArtwork = CONFIG.DX3rd.defaultArtwork || {};
  CONFIG.DX3rd.defaultArtwork.Item = foundry.utils.mergeObject(CONFIG.DX3rd.defaultArtwork.Item || {}, {
    record: "icons/sundries/documents/notepad-clipboard.webp"
  });
});

window.DX3rdItemTypePrepare = window.DX3rdItemTypePrepare || {};
window.DX3rdItemTypePrepare.record = ensureRecordSystemDefaults;

window.DX3rdItemUtils = Object.assign(window.DX3rdItemUtils || {}, {
  ensureRecordSystemDefaults
});
