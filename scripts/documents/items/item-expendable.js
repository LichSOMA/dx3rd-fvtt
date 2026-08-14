/* global CONFIG, Hooks, foundry */

/**
 * 일회용(`type: "expendable"`) — 기타와 유사하나 `amount`(소지 개수)가 있고 파괴 없음.
 * 효과 탭은 커넥션과 같이 **효과 사용(`option.state`) 체크 없음** → 항상 true.
 * `used.max`는 항상 `amount`와 동일. `used.reset`은 해제(`disable`)와 무관하게 항상 `afterScenario`(시나리오 종료 시).
 */

/**
 * 효과 탭 — 무기 규칙과 달리 `used.max`는 `amount`와 동기화(리셋 공백 시에도 max를 0으로 두지 않음).
 * @param {object} system
 */
function applyExpendableOptionRulesToSystem(system) {
  if (!system) return;
  system.rollType = "major";
  system.attackType = "";
  system.used ??= {};
  system.active ??= {};
  system.used.useLevel = false;

  const amt = Math.max(0, Math.floor(Number(system.amount) || 0));
  system.amount = amt;
  // 일회용은 기본값으로 소지 개수(`amount`)를 상한으로 쓰되,
  // 플레이 중에는 다른 아이템과 동일하게 `used.max`를 별도로 조정할 수 있어야 한다.
  if (system.used.max === undefined || system.used.max === null) system.used.max = amt;
  else system.used.max = Math.max(0, Math.floor(Number(system.used.max) || 0));

  if (String(system.disable ?? "") === "") {
    system.active.state = false;
    // 일회용은 "적용(해제 타이밍)"이 꺼져 있어도 사용 횟수 추적은 유지한다.
    // 사용 여부(`used.state`)는 소비/사용 기록이고, 적용(`active.state`)과는 분리.
    const st = Number(system.used.state) || 0;
    const mx = Math.max(0, Math.floor(Number(system.used.max) || 0));
    system.used.state = Math.min(Math.max(0, st), mx);
  } else {
    const st = Number(system.used.state) || 0;
    const mx = Math.max(0, Math.floor(Number(system.used.max) || 0));
    system.used.state = Math.min(Math.max(0, st), mx);
  }
  system.used.displayMax = Number(system.used.max) || 0;

  if (String(system.used.attackReset ?? "") === "") {
    system.used.attackState = 0;
    system.used.attackMax = 0;
  }
  system.used.attackDisplayMax = Number(system.used.attackMax) || 0;

  system.targetApplied ??= {};
}

/**
 * @param {object} system
 * @param {foundry.documents.Item | null} [item]
 * @returns {object}
 */
function ensureExpendableSystemDefaults(system, item) {
  const s = system ?? {};
  if (typeof s.description !== "string") s.description = "";

  if (item?.type === "expendable") {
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
    s.broken = false;

    if (s.amount === undefined || s.amount === null) s.amount = 0;
    else s.amount = Math.max(0, Math.floor(Number(s.amount) || 0));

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
    if (wu.max === undefined || wu.max === null) wu.max = s.amount;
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

    if (wu.max === undefined || wu.max === null) wu.max = s.amount;

    s.used.reset = "afterScenario";

    s.extension ??= {};
    const ext = s.extension;
    ext.actionCosts ??= {};
    const ac = ext.actionCosts;
    const encDefault = "0";
    if (typeof ac.useEncroach !== "string") ac.useEncroach = encDefault;
    else ac.useEncroach = String(ac.useEncroach);
    if (typeof ac.useHpCost !== "string") ac.useHpCost = encDefault;
    else ac.useHpCost = String(ac.useHpCost);

    applyExpendableOptionRulesToSystem(s);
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
    expendable: "icons/svg/pill.svg"
  });
  window.DX3rdItemUtils?.registerItemOptionTabPreUpdateType?.("expendable");
});

Hooks.on("preCreateItem", (document, data, options) => {
  if ((data?.type ?? document.type) !== "expendable") return;
  if (options?.keepId || options?.fromCompendium) return;
  const patch = {
    system: {
      sell: { value: "0" },
      stock: { value: "0" },
      expCost: 0,
      amount: 1,
      buy: false,
      broken: false,
      active: { state: false },
      option: { state: true },
      used: { reset: "afterScenario" }
    }
  };
  const mergeDefaults = { inplace: true, insertKeys: true, insertValues: true, overwrite: false };
  foundry.utils.mergeObject(data, patch, mergeDefaults);
  document.updateSource(foundry.utils.mergeObject(foundry.utils.duplicate(document.toObject()), patch, mergeDefaults));
});

window.DX3rdItemTypePrepare = window.DX3rdItemTypePrepare || {};
window.DX3rdItemTypePrepare.expendable = ensureExpendableSystemDefaults;

window.DX3rdItemUtils = Object.assign(window.DX3rdItemUtils || {}, {
  ensureExpendableSystemDefaults,
  applyExpendableOptionRulesToSystem
});
