/* global CONFIG, Hooks, foundry, game */

/**
 * 무기 아이템 (`type: "weapon"`) — `system` 기본값·기본 아이콘.
 * 효과(Option)·대상(TargetApplied)의 속성 보정 행은 이펙트(`item-power.js`)와 동일한 행 스키마를 쓴다.
 */

/**
 * 무기 효과 탭 — 판정은 항상 메이저, 공격 타입·+레벨 미사용(레벨 없음).
 * @param {object} system
 */
function applyWeaponOptionRulesToSystem(system) {
  if (!system) return;
  system.rollType = "major";
  system.attackType = "";
  system.used ??= {};
  system.active ??= {};
  system.used.useLevel = false;
  if (String(system.disable ?? "") === "") {
    system.active.state = false;
  }
  // 해제 타이밍/사용 초기화가 `-`여도 비용 처리가 성공하면 사용 카운트는 올라갈 수 있어야 한다.
  // 사용 횟수 추적/소진 판단은 `used.reset`/`used.max` 조합에서 결정되며, 여기서는 값을 강제로 0으로 만들지 않는다.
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
function ensureWeaponSystemDefaults(system, item) {
  const s = system ?? {};
  if (typeof s.description !== "string") s.description = "";

  /** 무기 전용 상세 필드 — `protect` 등 동일 `prepare`를 쓰는 타입에는 넣지 않는다. */
  if (item?.type === "weapon") {
    if (typeof s.weaponType !== "string") s.weaponType = "";
    if (typeof s.skill !== "string") s.skill = "";
    if (typeof s.modify !== "string") s.modify = "";
    if (typeof s.attack !== "string") s.attack = "";
    if (typeof s.guard !== "string") s.guard = "";
    if (typeof s.range !== "string") s.range = "";

    /** 매입 `system.sell.value` · 상비화 `system.stock.value` — UI 한 줄 `값 / 값` */
    s.sell ??= {};
    if (typeof s.sell.value !== "string") s.sell.value = "";

    s.stock ??= {};
    if (typeof s.stock.value !== "string") s.stock.value = "";

    if (s.expCost === undefined || s.expCost === null) s.expCost = 0;
    else if (typeof s.expCost !== "number") s.expCost = Number(s.expCost) || 0;

    if (typeof s.equipment !== "boolean") s.equipment = false;
    if (typeof s.broken !== "boolean") s.broken = false;
    if (typeof s.buy !== "boolean") s.buy = false;
    if (typeof s.created !== "boolean") s.created = false;

    /** 효과 탭 — 이펙트와 동일 필드(판정·공격 타입·+레벨 UI 없음) */
    if (typeof s.runTiming !== "string") s.runTiming = "";
    if (typeof s.macro !== "string") s.macro = "";

    // 확장(공격 제한 플래그): 장갑 무시 / 가드 불가 / 경감 불가
    s.restriction ??= {};
    const r = s.restriction;
    if (typeof r.ignoreArmor !== "boolean") r.ignoreArmor = false;
    if (typeof r.ignoreGuard !== "boolean") r.ignoreGuard = false;
    if (typeof r.ignoreReduce !== "boolean") r.ignoreReduce = false;

    // 확장(원본 데이터 초기화): afterScene 시 상세 수치를 원본값으로 되돌림
    s.extension ??= {};
    const ext = s.extension;
    ext.resetBase ??= {};
    const rb = ext.resetBase;
    if (typeof rb.enabled !== "boolean") rb.enabled = false;
    rb.values ??= {};
    const v = rb.values;
    if (typeof v.modify !== "string") v.modify = String(s.modify ?? "");
    if (typeof v.attack !== "string") v.attack = String(s.attack ?? "");
    if (typeof v.guard !== "string") v.guard = String(s.guard ?? "");
    if (typeof v.range !== "string") v.range = String(s.range ?? "");

    /** 확장 — 공격/가드/사용 시 침식·HP 비용(술식 `encroach.value`와 동일하게 문자열·다이스 공식) */
    ext.actionCosts ??= {};
    const ac = ext.actionCosts;
    const encDefault = "0";
    if (typeof ac.attackEncroach !== "string") ac.attackEncroach = encDefault;
    else ac.attackEncroach = String(ac.attackEncroach);
    if (typeof ac.guardEncroach !== "string") ac.guardEncroach = encDefault;
    else ac.guardEncroach = String(ac.guardEncroach);
    if (typeof ac.useEncroach !== "string") ac.useEncroach = encDefault;
    else ac.useEncroach = String(ac.useEncroach);
    if (typeof ac.attackHpCost !== "string") ac.attackHpCost = encDefault;
    else ac.attackHpCost = String(ac.attackHpCost);
    if (typeof ac.guardHpCost !== "string") ac.guardHpCost = encDefault;
    else ac.guardHpCost = String(ac.guardHpCost);
    if (typeof ac.useHpCost !== "string") ac.useHpCost = encDefault;
    else ac.useHpCost = String(ac.useHpCost);

    s.option ??= {};
    if (typeof s.option.state !== "boolean") s.option.state = false;
    s.active ??= {};
    if (typeof s.active.state !== "boolean") s.active.state = false;
    /** 파괴 시 활성·장착 해제 */
    if (s.broken === true) {
      s.active.state = false;
      s.equipment = false;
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

    /** 효과 미사용 시 실행 타이밍·해제·사용 초기화는 "-" · 적용 해제 */
    if (s.option?.state !== true) {
      s.runTiming = "";
      s.disable = "";
      s.used.reset = "";
      s.active ??= {};
      s.active.state = false;
    }

    applyWeaponOptionRulesToSystem(s);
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
    weapon: "icons/svg/sword.svg"
  });
});

/**
 * 새 무기 생성 시 상세 탭 수치·사정거리 기본값.
 * @see https://foundryvtt.com/api/v14/functions/hookEvents.preCreateDocument.html
 */
Hooks.on("preCreateItem", (document, data, options) => {
  if ((data?.type ?? document.type) !== "weapon") return;
  if (options?.keepId || options?.fromCompendium) return;
  const rangeLabel =
    typeof game !== "undefined" && game.i18n?.localize
      ? game.i18n.localize("DX3rd.Items.RangeClosed")
      : "DX3rd.Items.RangeClosed";
  const patch = {
    system: {
      modify: "0",
      attack: "0",
      guard: "0",
      range: rangeLabel,
      sell: { value: "0" },
      stock: { value: "0" },
      expCost: 0,
      equipment: false,
      broken: false,
      buy: false,
      created: false,
      option: { state: false }
    }
  };
  /** 월드·임베디드 복사 등 기존 `data`가 있을 때는 덮어쓰지 않고 빈 필드만 채운다. */
  const mergeDefaults = { inplace: true, insertKeys: true, insertValues: true, overwrite: false };
  foundry.utils.mergeObject(data, patch, mergeDefaults);
  document.updateSource(foundry.utils.mergeObject(foundry.utils.duplicate(document.toObject()), patch, mergeDefaults));
});

window.DX3rdItemTypePrepare = window.DX3rdItemTypePrepare || {};
window.DX3rdItemTypePrepare.weapon = ensureWeaponSystemDefaults;

window.DX3rdItemUtils = Object.assign(window.DX3rdItemUtils || {}, {
  ensureWeaponSystemDefaults,
  applyWeaponOptionRulesToSystem
});
