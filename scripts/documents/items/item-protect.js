/* global CONFIG, Hooks, foundry */

/**
 * 방어구(`type: "protect"`) — 상세: 종별(`protectType`: 일반/보조)·닷지·행동치·장갑·매입/상비화·경험점.
 * 효과·대상 탭 스키마는 비클·무기와 동일(`attributes`·`targetApplied`·`option`·`used` 등).
 */

/**
 * @param {object} system
 * @param {foundry.documents.Item | null} [item]
 * @returns {object}
 */
function ensureProtectSystemDefaults(system, item) {
  const s = system ?? {};
  if (typeof s.description !== "string") s.description = "";

  if (item?.type === "protect") {
    const zStr = (v) => (typeof v === "string" ? v : v === undefined || v === null ? "" : String(v));
    const zNumStr = (v) => {
      const t = zStr(v);
      return t === "" ? "0" : t;
    };
    const zStrSell = (v) => {
      if (v === undefined || v === null) return "0";
      const t = String(v).trim();
      return t === "" ? "0" : t;
    };

    const pk = String(s.protectType ?? "normal");
    s.protectType = pk === "aid" ? "aid" : "normal";

    s.dodge = zNumStr(s.dodge);
    s.init = zNumStr(s.init);
    s.armor = zNumStr(s.armor);

    s.sell ??= {};
    s.sell.value = zStrSell(s.sell?.value);

    s.stock ??= {};
    s.stock.value = zStrSell(s.stock?.value);

    if (s.expCost === undefined || s.expCost === null) s.expCost = 0;
    else if (typeof s.expCost !== "number") s.expCost = Number(s.expCost) || 0;

    if (typeof s.equipment !== "boolean") s.equipment = false;
    if (typeof s.broken !== "boolean") s.broken = false;
    if (typeof s.buy !== "boolean") s.buy = false;
    if (typeof s.created !== "boolean") s.created = false;

    if (typeof s.runTiming !== "string") s.runTiming = "";
    if (typeof s.macro !== "string") s.macro = "";

    // 확장(원본 데이터 초기화): afterScene 시 상세 수치를 원본값으로 되돌림
    s.extension ??= {};
    const ext = s.extension;
    ext.resetBase ??= {};
    const rb = ext.resetBase;
    if (typeof rb.enabled !== "boolean") rb.enabled = false;
    rb.values ??= {};
    const v = rb.values;
    if (typeof v.dodge !== "string") v.dodge = String(s.dodge ?? "");
    if (typeof v.init !== "string") v.init = String(s.init ?? "");
    if (typeof v.armor !== "string") v.armor = String(s.armor ?? "");

    /** 확장 — 아이템 사용 시 침식·HP 비용만 */
    ext.actionCosts ??= {};
    const ac = ext.actionCosts;
    const encDefault = "0";
    if (typeof ac.useEncroach !== "string") ac.useEncroach = encDefault;
    else ac.useEncroach = String(ac.useEncroach);
    if (typeof ac.useHpCost !== "string") ac.useHpCost = encDefault;
    else ac.useHpCost = String(ac.useHpCost);

    s.option ??= {};
    if (typeof s.option.state !== "boolean") s.option.state = false;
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

    if (s.broken === true) {
      s.active.state = false;
      s.equipment = false;
    }

    if (s.option?.state !== true) {
      s.runTiming = "";
      s.disable = "";
      s.used.reset = "";
      s.active ??= {};
      s.active.state = false;
    } else {
      s.runTiming = "immediate";
    }

    window.DX3rdItemUtils?.applyWeaponOptionRulesToSystem?.(s);
  }

  s.attributes = window.DX3rdSharedItem.normalizeAttributeRows(s.attributes);

  s.targetApplied ??= {};
  window.DX3rdSharedItem.ensureTargetAppliedPrepared(s.targetApplied);

  return s;
}

Hooks.once("init", () => {
  CONFIG.DX3rd = CONFIG.DX3rd || {};
  CONFIG.DX3rd.defaultArtwork = CONFIG.DX3rd.defaultArtwork || {};
  CONFIG.DX3rd.defaultArtwork.Item = foundry.utils.mergeObject(CONFIG.DX3rd.defaultArtwork.Item || {}, {
    protect: "icons/svg/shield.svg"
  });
});

Hooks.on("preCreateItem", (document, data, options) => {
  if ((data?.type ?? document.type) !== "protect") return;
  if (options?.keepId || options?.fromCompendium) return;
  const patch = {
    system: {
      protectType: "normal",
      dodge: "0",
      init: "0",
      armor: "0",
      sell: { value: "0" },
      stock: { value: "0" },
      expCost: 0,
      equipment: false,
      broken: false,
      buy: false,
      created: false,
      active: { state: false },
      option: { state: false }
    }
  };
  const mergeDefaults = { inplace: true, insertKeys: true, insertValues: true, overwrite: false };
  foundry.utils.mergeObject(data, patch, mergeDefaults);
  document.updateSource(foundry.utils.mergeObject(foundry.utils.duplicate(document.toObject()), patch, mergeDefaults));
});

window.DX3rdItemTypePrepare = window.DX3rdItemTypePrepare || {};
window.DX3rdItemTypePrepare.protect = ensureProtectSystemDefaults;

window.DX3rdItemUtils = Object.assign(window.DX3rdItemUtils || {}, {
  ensureProtectSystemDefaults
});
