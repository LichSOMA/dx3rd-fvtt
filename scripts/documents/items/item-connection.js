/* global CONFIG, Hooks, foundry */

/**
 * 커넥션(`type: "connection"`) — 상세: 종별(고정)·기능·매입/상비화·경험점.
 * 효과 탭은 무기·비클과 동일 스키마이나 **효과 사용(`option.state`) 체크 없음** → `option.state`는 항상 true 로 두고 시트에서 체크박스를 렌더하지 않는다.
 */

/**
 * @param {object} system
 * @param {foundry.documents.Item | null} [item]
 * @returns {object}
 */
function ensureConnectionSystemDefaults(system, item) {
  const s = system ?? {};
  if (typeof s.description !== "string") s.description = "";

  if (item?.type === "connection") {
    const zStrSell = (v) => {
      if (v === undefined || v === null) return "0";
      const t = String(v).trim();
      return t === "" ? "0" : t;
    };

    if (typeof s.skill !== "string") s.skill = "";

    s.sell ??= {};
    s.sell.value = zStrSell(s.sell?.value);

    s.stock ??= {};
    s.stock.value = zStrSell(s.stock?.value);

    if (typeof s.buy !== "boolean") s.buy = false;

    if (s.expCost === undefined || s.expCost === null) s.expCost = 0;
    else if (typeof s.expCost !== "number") s.expCost = Number(s.expCost) || 0;

    if (typeof s.macro !== "string") s.macro = "";
    s.option ??= {};
    s.option.state = true;
    s.runTiming = "immediate";

    s.active ??= {};
    if (typeof s.active.state !== "boolean") s.active.state = false;

    if (typeof s.disable !== "string") s.disable = "";
    else s.disable = String(s.disable);
    s.used ??= {};
    const wu = s.used;
    if (wu.state === undefined || wu.state === null) wu.state = 0;
    else wu.state = Number(wu.state) || 0;
    if (wu.max === undefined || wu.max === null) wu.max = 0;
    else wu.max = Number(wu.max) || 0;
    if (wu.reset === undefined || wu.reset === null) wu.reset = "";
    else wu.reset = String(wu.reset);
    wu.useLevel = false;
    if (wu.attackState === undefined || wu.attackState === null) wu.attackState = 0;
    else wu.attackState = Number(wu.attackState) || 0;
    if (wu.attackMax === undefined || wu.attackMax === null) wu.attackMax = 0;
    else wu.attackMax = Number(wu.attackMax) || 0;
    if (wu.attackReset === undefined || wu.attackReset === null) wu.attackReset = "";
    else wu.attackReset = String(wu.attackReset);

    window.DX3rdItemUtils?.applyWeaponOptionRulesToSystem?.(s);
  }

  s.attributes = window.DX3rdSharedItem.normalizeAttributeRows(s.attributes);

  return s;
}

Hooks.once("init", () => {
  CONFIG.DX3rd = CONFIG.DX3rd || {};
  CONFIG.DX3rd.defaultArtwork = CONFIG.DX3rd.defaultArtwork || {};
  CONFIG.DX3rd.defaultArtwork.Item = foundry.utils.mergeObject(CONFIG.DX3rd.defaultArtwork.Item || {}, {
    connection: "icons/svg/cowled.svg"
  });
});

Hooks.on("preCreateItem", (document, data, options) => {
  if ((data?.type ?? document.type) !== "connection") return;
  if (options?.keepId || options?.fromCompendium) return;
  const patch = {
    system: {
      skill: "",
      sell: { value: "0" },
      stock: { value: "0" },
      buy: false,
      expCost: 0,
      option: { state: true }
    }
  };
  const mergeDefaults = { inplace: true, insertKeys: true, insertValues: true, overwrite: false };
  foundry.utils.mergeObject(data, patch, mergeDefaults);
  document.updateSource(foundry.utils.mergeObject(foundry.utils.duplicate(document.toObject()), patch, mergeDefaults));
});

window.DX3rdItemTypePrepare = window.DX3rdItemTypePrepare || {};
window.DX3rdItemTypePrepare.connection = ensureConnectionSystemDefaults;

window.DX3rdItemUtils = Object.assign(window.DX3rdItemUtils || {}, {
  ensureConnectionSystemDefaults
});
