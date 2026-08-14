/* global CONFIG, Hooks, foundry */

/**
 * 기타(`type: "etc"`) — 상세: 종별(고정)·매입/상비화·경험점·매입·파괴(장착 없음, `equipment`는 항상 false).
 * 효과·대상 탭은 비클·방어구와 동일 스키마이나 **효과 사용(`option.state`)은 없음** — 커넥션처럼 항상 켜진 것으로 동작, 실행 타이밍은 항상 즉시.
 */

/**
 * @param {object} system
 * @param {foundry.documents.Item | null} [item]
 * @returns {object}
 */
function ensureEtcSystemDefaults(system, item) {
  const s = system ?? {};
  if (typeof s.description !== "string") s.description = "";

  if (item?.type === "etc") {
    const zStrSell = (v) => {
      if (v === undefined || v === null) return "0";
      const t = String(v).trim();
      return t === "" ? "0" : t;
    };

    s.sell ??= {};
    s.sell.value = zStrSell(s.sell?.value);

    s.stock ??= {};
    s.stock.value = zStrSell(s.stock?.value);

    if (s.expCost === undefined || s.expCost === null) s.expCost = 0;
    else if (typeof s.expCost !== "number") s.expCost = Number(s.expCost) || 0;

    if (typeof s.buy !== "boolean") s.buy = false;
    s.equipment = false;
    if (typeof s.broken !== "boolean") s.broken = false;

    s.runTiming = "immediate";
    if (typeof s.macro !== "string") s.macro = "";
    delete s.option;

    s.active ??= {};
    if (typeof s.active.state !== "boolean") s.active.state = false;

    if (s.broken === true) {
      s.active.state = false;
    }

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

    s.extension ??= {};
    const ext = s.extension;
    ext.actionCosts ??= {};
    const ac = ext.actionCosts;
    const encDefault = "0";
    if (typeof ac.useEncroach !== "string") ac.useEncroach = encDefault;
    else ac.useEncroach = String(ac.useEncroach);
    if (typeof ac.useHpCost !== "string") ac.useHpCost = encDefault;
    else ac.useHpCost = String(ac.useHpCost);

    window.DX3rdItemUtils?.applyWeaponOptionRulesToSystem?.(s);
    delete s.option;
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
    etc: "icons/svg/item-bag.svg"
  });
});

Hooks.on("preCreateItem", (document, data, options) => {
  if ((data?.type ?? document.type) !== "etc") return;
  if (options?.keepId || options?.fromCompendium) return;
  const patch = {
    system: {
      sell: { value: "0" },
      stock: { value: "0" },
      expCost: 0,
      buy: false,
      broken: false,
      active: { state: false }
    }
  };
  const mergeDefaults = { inplace: true, insertKeys: true, insertValues: true, overwrite: false };
  foundry.utils.mergeObject(data, patch, mergeDefaults);
  document.updateSource(foundry.utils.mergeObject(foundry.utils.duplicate(document.toObject()), patch, mergeDefaults));
});

window.DX3rdItemTypePrepare = window.DX3rdItemTypePrepare || {};
window.DX3rdItemTypePrepare.etc = ensureEtcSystemDefaults;

window.DX3rdItemUtils = Object.assign(window.DX3rdItemUtils || {}, {
  ensureEtcSystemDefaults
});
