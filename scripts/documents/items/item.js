/* global CONFIG, Item, foundry, Hooks, Handlebars */

/**
 * 아이템 문서 코어 (`documents/items/item.js`) — `DX3rdItem` 단일 등록 클래스.
 *
 * 타입별 `system` 기본값·기본 아이콘은 `item-syndrome.js`, `item-works.js`, `item-record.js` 등에서
 * `window.DX3rdItemTypePrepare[type]` 과 `Hooks.once("init")`의 `CONFIG.DX3rd.defaultArtwork.Item` 으로 등록한다.
 * 타입 무관 공용 유틸은 `prepareSystemDefaultsForType` 만 `DX3rdItemUtils` 에 두고,
 * 여러 아이템 타입이 공유하는 `system` 조각(속성 보정 행, `targetApplied`, `preUpdate` 동기화)은 **`window.DX3rdSharedItem`** 에 둔다.
 * 옵션 탭 스키마를 쓰는 타입은 **`DX3rdItemOptionTabPreUpdateTypes`** + `preUpdateItem` 훅(효과 끔·`disable`/`targetApplied`·파괴/장착 동기화) — `DX3rdItemUtils.registerItemOptionTabPreUpdateType` 으로 타입 추가.
 */

class DX3rdItem extends Item {
  /**
   * @inheritdoc
   * @see dnd5e `Item5e.getDefaultArtwork` — 신규 아이템·임베디드 생성 시 코어가 호출
   */
  static getDefaultArtwork(itemData = {}) {
    const { type } = itemData;
    const { img } = super.getDefaultArtwork(itemData);
    const def = CONFIG.DX3rd?.defaultArtwork?.Item?.[type];
    return { img: def ?? img };
  }

  prepareBaseData() {
    super.prepareBaseData();
    const fn = window.DX3rdItemTypePrepare?.[this.type];
    if (typeof fn === "function") fn(this.system, this);
    window.DX3rdSharedItem?.normalizeExtensionFeaturesInSystem?.(this.system, this.type);
  }
}

window.DX3rdItem = DX3rdItem;
window.DX3rdItemTypePrepare = window.DX3rdItemTypePrepare || {};

/**
 * `system.attributes` 등 속성 보정 행 — 배열/숫자키 객체 → 정규 행(타입 무관).
 * @memberof DX3rdSharedItem
 * @param {unknown} raw
 * @returns {object[]}
 */
function dx3rdNormalizeAttributeRows(raw) {
  let rows = raw;
  if (rows == null) rows = [];
  if (!Array.isArray(rows) && typeof rows === "object") {
    const keys = Object.keys(rows)
      .filter((k) => /^\d+$/.test(k))
      .sort((a, b) => Number(a) - Number(b));
    rows = keys.map((k) => rows[k]);
  }
  if (!Array.isArray(rows)) rows = [];
  return rows.map((row) => {
    const r = row && typeof row === "object" ? row : {};
    return {
      attribute: typeof r.attribute === "string" ? r.attribute : "",
      timing: typeof r.timing === "string" ? r.timing : "",
      conditional: typeof r.conditional === "string" ? r.conditional : "",
      formula: typeof r.formula === "string" ? r.formula : ""
    };
  });
}

/**
 * `targetApplied` 객체에 check·disable 보정 후 `attributes` 행 정규화 (변형).
 * @memberof DX3rdSharedItem
 * @param {object} ta
 */
function dx3rdEnsureTargetAppliedPrepared(ta) {
  if (!ta || typeof ta !== "object") return;
  if (typeof ta.check !== "boolean") ta.check = false;
  if (typeof ta.runTiming !== "string") ta.runTiming = "";
  else ta.runTiming = String(ta.runTiming);
  if (typeof ta.disable !== "string") ta.disable = "";
  else ta.disable = String(ta.disable);
  ta.attributes = dx3rdNormalizeAttributeRows(ta.attributes);
}

/**
 * `preUpdateItem`: `targetApplied.disable` 공백 시 머지(옵션 탭 스키마 공통).
 * @memberof DX3rdSharedItem
 * @param {foundry.documents.Item} item
 * @param {object} changes
 */
function dx3rdApplyPreUpdateDisableAndTargetApplied(item, changes) {
  const sys = changes.system;
  if (!sys || typeof sys !== "object") return;

  const prevTa = item.system?.targetApplied ?? {};
  const patchTa = sys.targetApplied && typeof sys.targetApplied === "object" ? sys.targetApplied : {};
  const mergedTaDisable =
    "disable" in patchTa ? String(patchTa.disable ?? "") : String(prevTa.disable ?? "");
  if (mergedTaDisable === "") {
    sys.targetApplied = foundry.utils.mergeObject(foundry.utils.duplicate(prevTa), patchTa, {
      inplace: false,
      insertKeys: true,
      insertValues: true
    });
  }
}

/** 확장 탭 `features` 배열을 쓰는 아이템 타입(다른 타입에는 `extension` 객체를 만들지 않음). */
const _DX3RD_EXTENSION_FEATURE_ITEM_TYPES = new Set([
  "weapon",
  "vehicle",
  "protect",
  "combo",
  "power",
  "psionic",
  "spell",
  "expendable",
  "etc"
]);

/**
 * 확장 HP 데미지 — 실행 타이밍 허용 값(아이템 타입별).
 * 방어구·기타·일회용·무기·비클: 즉시만 / 술식: 즉시·성공 시 / 그 외(콤보·이펙트 등): 네 가지 전부.
 * @param {string} itemType
 * @returns {Set<string>}
 */
function dx3rdHpDamageTimingAllowedForItemType(itemType) {
  const t = String(itemType ?? "").trim();
  if (t === "protect" || t === "etc" || t === "expendable" || t === "weapon" || t === "vehicle") {
    return new Set(["immediate"]);
  }
  if (t === "spell") {
    return new Set(["immediate", "afterSuccess", "afterMainProcess"]);
  }
  return new Set(["immediate", "afterSuccess", "afterHit", "afterDamage", "afterMainProcess"]);
}

/**
 * 확장 HP 회복 — 실행 타이밍 허용 값(아이템 타입별). (HP 데미지와 동일)
 * @param {string} itemType
 * @returns {Set<string>}
 */
function dx3rdHpHealTimingAllowedForItemType(itemType) {
  const base = dx3rdHpDamageTimingAllowedForItemType(itemType);
  const out = new Set(base);
  out.delete("afterMainProcess");
  return out;
}

/**
 * 확장 컨디션 — 실행 타이밍 허용 값(아이템 타입별).
 * 기본: 즉시만 / 술식: 즉시·성공 시 / 콤보·이펙트·사이오닉: 네 가지 전부.
 * @param {string} itemType
 * @returns {Set<string>}
 */
function dx3rdConditionTimingAllowedForItemType(itemType) {
  const t = String(itemType ?? "").trim();
  if (t === "spell") {
    return new Set(["immediate", "afterSuccess"]);
  }
  if (t === "combo" || t === "power" || t === "psionic") {
    return new Set(["immediate", "afterSuccess", "afterHit", "afterDamage"]);
  }
  return new Set(["immediate"]);
}

/**
 * @param {unknown} timing
 * @param {string} itemType
 * @returns {string}
 */
function dx3rdClampHpDamageTimingForItemType(timing, itemType) {
  const allowed = dx3rdHpDamageTimingAllowedForItemType(itemType);
  const t = String(timing ?? "immediate").trim();
  if (allowed.has(t)) return t;
  return "immediate";
}

/**
 * @param {unknown} timing
 * @param {string} itemType
 * @returns {string}
 */
function dx3rdClampHpHealTimingForItemType(timing, itemType) {
  const allowed = dx3rdHpHealTimingAllowedForItemType(itemType);
  const t = String(timing ?? "immediate").trim();
  if (allowed.has(t)) return t;
  return "immediate";
}

/**
 * `system.extension.features` — HP 데미지/회복 등 추가 기능 행 정규화.
 * @param {object} system
 * @param {string} itemType
 */
function dx3rdNormalizeExtensionFeaturesInSystem(system, itemType) {
  if (!_DX3RD_EXTENSION_FEATURE_ITEM_TYPES.has(itemType)) return;
  if (!system || typeof system !== "object") return;
  system.extension ??= {};
  const ext = system.extension;
  let rows = ext.features;
  if (rows == null) rows = [];
  if (!Array.isArray(rows) && typeof rows === "object") {
    const keys = Object.keys(rows)
      .filter((k) => /^\d+$/.test(k))
      .sort((a, b) => Number(a) - Number(b));
    rows = keys.map((k) => rows[k]);
  }
  if (!Array.isArray(rows)) rows = [];
  ext.features = rows.map((row) => {
    const r = row && typeof row === "object" ? row : {};
    const kindRaw = String(r.kind ?? "").trim();
    const id = typeof r.id === "string" && r.id.trim() ? r.id : foundry.utils.randomID();
    if (
      kindRaw &&
      kindRaw !== "hpDamage" &&
      kindRaw !== "hpHeal" &&
      kindRaw !== "condition" &&
      kindRaw !== "createWeapon" &&
      kindRaw !== "createProtect" &&
      kindRaw !== "createVehicle" &&
      kindRaw !== "updateWeapon" &&
      kindRaw !== "updateProtect" &&
      kindRaw !== "updateVehicle"
    )
      return { id, kind: kindRaw };

    if (kindRaw === "hpHeal") {
      const timing = dx3rdClampHpHealTimingForItemType(r.timing ?? "immediate", itemType);
      const reviveDefeated = r.reviveDefeated === true;
      const resurrectRaw = r.resurrect === true;
      const resurrect = itemType === "power" ? resurrectRaw : false;
      const isResurrect = resurrect === true;
      const targetRaw = String(r.target ?? "target").trim();
      const target =
        targetRaw === "self" ? "self" : targetRaw === "all" ? "all" : "target";
      const levelLabel = game.i18n.localize("DX3rd.CommonData.Level");
      return {
        id,
        kind: "hpHeal",
        timing: isResurrect ? "immediate" : timing,
        healDice: isResurrect ? `[${levelLabel}]` : (typeof r.healDice === "string" ? r.healDice : String(r.healDice ?? "")),
        healModify:
          isResurrect ? "" : (typeof r.healModify === "string" ? r.healModify : String(r.healModify ?? "")),
        reviveDefeated: isResurrect ? true : reviveDefeated,
        resurrect,
        target: isResurrect ? "self" : target
      };
    }

    if (kindRaw === "condition") {
      const allowed =
        window.DX3rdSharedItem?.conditionTimingAllowedForItemType?.(itemType) ??
        new Set(["immediate"]);
      const t = String(r.timing ?? "immediate").trim();
      const timing = allowed.has(t) ? t : "immediate";

      const keyRaw = String(r.conditionKey ?? r.key ?? "").trim();
      const conditionKey =
        keyRaw === "poisoned" ||
        keyRaw === "hatred" ||
        keyRaw === "fear" ||
        keyRaw === "berserk" ||
        keyRaw === "rigor" ||
        keyRaw === "pressure" ||
        keyRaw === "dazed" ||
        keyRaw === "stealth" ||
        keyRaw === "fly"
          ? keyRaw
          : "poisoned";

      const applyRaw = String(r.applyTo ?? "target").trim();
      const applyTo = applyRaw === "self" ? "self" : "target";

      const urgeEnabled = typeof game !== "undefined" && game.settings?.get?.("dx3rd-fvtt", "urgeOption") === true;
      const berserkTypeRaw = String(r.berserkType ?? "-").trim() || "-";
      // NOTE: urgeOption OFF → 저장값은 "-"만 허용(코어 preUpdateActor 규칙과 동일)
      const berserkType = conditionKey === "berserk" && urgeEnabled ? berserkTypeRaw : "-";
      const poisonedValueRaw = typeof r.poisonedValue === "string" ? r.poisonedValue : String(r.poisonedValue ?? "");
      const poisonedValue = conditionKey === "poisoned" ? poisonedValueRaw : "";

      return {
        id,
        kind: "condition",
        timing,
        conditionKey,
        applyTo,
        poisonedValue,
        berserkType
      };
    }

    if (kindRaw === "createWeapon") {
      return {
        id,
        kind: "createWeapon",
        timing: "immediate",
        name: typeof r.name === "string" ? r.name : String(r.name ?? ""),
        weaponType: String(r.weaponType ?? "").trim(),
        skill: String(r.skill ?? "").trim(),
        count: typeof r.count === "string" ? r.count : String(r.count ?? "1"),
        modify: typeof r.modify === "string" ? r.modify : String(r.modify ?? "0"),
        attack: typeof r.attack === "string" ? r.attack : String(r.attack ?? "0"),
        guard: typeof r.guard === "string" ? r.guard : String(r.guard ?? "0"),
        range: typeof r.range === "string" ? r.range : String(r.range ?? "")
      };
    }

    if (kindRaw === "createProtect") {
      return {
        id,
        kind: "createProtect",
        timing: "immediate",
        name: typeof r.name === "string" ? r.name : String(r.name ?? ""),
        dodge: typeof r.dodge === "string" ? r.dodge : String(r.dodge ?? "0"),
        init: typeof r.init === "string" ? r.init : String(r.init ?? "0"),
        armor: typeof r.armor === "string" ? r.armor : String(r.armor ?? "0")
      };
    }

    if (kindRaw === "createVehicle") {
      return {
        id,
        kind: "createVehicle",
        timing: "immediate",
        name: typeof r.name === "string" ? r.name : String(r.name ?? ""),
        skill: String(r.skill ?? "").trim(),
        attack: typeof r.attack === "string" ? r.attack : String(r.attack ?? "0"),
        initiative: typeof r.initiative === "string" ? r.initiative : String(r.initiative ?? "0"),
        armor: typeof r.armor === "string" ? r.armor : String(r.armor ?? "0"),
        move: typeof r.move === "string" ? r.move : String(r.move ?? "0")
      };
    }

    if (kindRaw === "updateWeapon") {
      return {
        id,
        kind: "updateWeapon",
        timing: "immediate",
        modify: typeof r.modify === "string" ? r.modify : String(r.modify ?? "0"),
        attack: typeof r.attack === "string" ? r.attack : String(r.attack ?? "0"),
        guard: typeof r.guard === "string" ? r.guard : String(r.guard ?? "0"),
        range: typeof r.range === "string" ? r.range : String(r.range ?? "")
      };
    }

    if (kindRaw === "updateProtect") {
      return {
        id,
        kind: "updateProtect",
        timing: "immediate",
        dodge: typeof r.dodge === "string" ? r.dodge : String(r.dodge ?? "0"),
        init: typeof r.init === "string" ? r.init : String(r.init ?? "0"),
        armor: typeof r.armor === "string" ? r.armor : String(r.armor ?? "0")
      };
    }

    if (kindRaw === "updateVehicle") {
      return {
        id,
        kind: "updateVehicle",
        timing: "immediate",
        attack: typeof r.attack === "string" ? r.attack : String(r.attack ?? "0"),
        initiative: typeof r.initiative === "string" ? r.initiative : String(r.initiative ?? "0"),
        armor: typeof r.armor === "string" ? r.armor : String(r.armor ?? "0"),
        move: typeof r.move === "string" ? r.move : String(r.move ?? "0")
      };
    }

    // default: hpDamage
    const timing = dx3rdClampHpDamageTimingForItemType(r.timing ?? "immediate", itemType);
    r.restriction ??= {};
    const rr = r.restriction;
    return {
      id,
      kind: "hpDamage",
      timing,
      damageDice: typeof r.damageDice === "string" ? r.damageDice : String(r.damageDice ?? ""),
      damageModify: typeof r.damageModify === "string" ? r.damageModify : String(r.damageModify ?? ""),
      restriction: {
        ignoreArmor: typeof rr.ignoreArmor === "boolean" ? rr.ignoreArmor : false,
        ignoreGuard: typeof rr.ignoreGuard === "boolean" ? rr.ignoreGuard : false,
        ignoreReduce: typeof rr.ignoreReduce === "boolean" ? rr.ignoreReduce : false
      }
    };
  });
}

/**
 * 확장 탭 `HP 데미지` 행 중 `timing` 일치 여부(채팅 버튼 노출·`아이템 사용` 허용 등).
 * @param {foundry.documents.Item} item
 * @param {string} timing
 * @returns {boolean}
 */
function dx3rdItemHasExtensionHpDamageRowWithTiming(item, timing) {
  if (!item?.system || !item.type) return false;
  dx3rdNormalizeExtensionFeaturesInSystem(item.system, item.type);
  const feats = item.system.extension?.features;
  if (!Array.isArray(feats)) return false;
  const t = String(timing ?? "").trim();
  return feats.some(
    (r) =>
      r &&
      String(r.kind ?? "") === "hpDamage" &&
      String(r.timing ?? "").trim() === t
  );
}

/**
 * 확장 탭 `HP 회복` 행 중 `timing` 일치 여부.
 * @param {foundry.documents.Item} item
 * @param {string} timing
 * @returns {boolean}
 */
function dx3rdItemHasExtensionHpHealRowWithTiming(item, timing) {
  if (!item?.system || !item.type) return false;
  dx3rdNormalizeExtensionFeaturesInSystem(item.system, item.type);
  const feats = item.system.extension?.features;
  if (!Array.isArray(feats)) return false;
  const t = String(timing ?? "").trim();
  return feats.some(
    (r) =>
      r &&
      String(r.kind ?? "") === "hpHeal" &&
      String(r.timing ?? "").trim() === t
  );
}

/**
 * **문서** 공용 — 속성 보정 행·`targetApplied`·`preUpdate` 동기화(여러 아이템 타입에서 재사용).
 * (시트 공용은 `window.DX3rdSharedItemSheet`.)
 * @type {{
 *   normalizeAttributeRows: typeof dx3rdNormalizeAttributeRows,
 *   ensureTargetAppliedPrepared: typeof dx3rdEnsureTargetAppliedPrepared,
 *   applyPreUpdateDisableAndTargetApplied: typeof dx3rdApplyPreUpdateDisableAndTargetApplied,
 *   normalizeExtensionFeaturesInSystem: typeof dx3rdNormalizeExtensionFeaturesInSystem,
 *   hpDamageTimingAllowedForItemType: typeof dx3rdHpDamageTimingAllowedForItemType,
 *   clampHpDamageTimingForItemType: typeof dx3rdClampHpDamageTimingForItemType,
 *   itemHasExtensionHpDamageRowWithTiming: typeof dx3rdItemHasExtensionHpDamageRowWithTiming,
 *   hpHealTimingAllowedForItemType: typeof dx3rdHpHealTimingAllowedForItemType,
 *   clampHpHealTimingForItemType: typeof dx3rdClampHpHealTimingForItemType,
 *   itemHasExtensionHpHealRowWithTiming: typeof dx3rdItemHasExtensionHpHealRowWithTiming
 * }}
 */
window.DX3rdSharedItem = {
  normalizeAttributeRows: dx3rdNormalizeAttributeRows,
  ensureTargetAppliedPrepared: dx3rdEnsureTargetAppliedPrepared,
  applyPreUpdateDisableAndTargetApplied: dx3rdApplyPreUpdateDisableAndTargetApplied,
  normalizeExtensionFeaturesInSystem: dx3rdNormalizeExtensionFeaturesInSystem,
  hpDamageTimingAllowedForItemType: dx3rdHpDamageTimingAllowedForItemType,
  clampHpDamageTimingForItemType: dx3rdClampHpDamageTimingForItemType,
  itemHasExtensionHpDamageRowWithTiming: dx3rdItemHasExtensionHpDamageRowWithTiming,
  hpHealTimingAllowedForItemType: dx3rdHpHealTimingAllowedForItemType,
  clampHpHealTimingForItemType: dx3rdClampHpHealTimingForItemType,
  itemHasExtensionHpHealRowWithTiming: dx3rdItemHasExtensionHpHealRowWithTiming,
  conditionTimingAllowedForItemType: dx3rdConditionTimingAllowedForItemType
};

/**
 * 옵션 탭 공통 스키마(`option`·`used`·`targetApplied`·`equipment`·`broken` 등)를 쓰는 아이템 타입 — `preUpdateItem` 보정 대상.
 * 기본: 무기·비클. 콤보 등은 `registerItemOptionTabPreUpdateType("combo")` 로 등록.
 * @type {Set<string>}
 */
window.DX3rdItemOptionTabPreUpdateTypes =
  window.DX3rdItemOptionTabPreUpdateTypes ?? new Set(["weapon", "vehicle", "protect", "connection", "etc", "expendable"]);

/**
 * 옵션 탭「효과 사용」이 없는 타입(커넥션·일회용·기타)은 항상 켜짐. 기타는 `system.option`이 없을 수 있음.
 * @param {{ type?: string, system?: object } | null | undefined} item
 * @returns {boolean}
 */
function dx3rdItemOptionEffectivelyEnabled(item) {
  const t = String(item?.type ?? "").trim();
  if (t === "connection" || t === "expendable" || t === "etc" || t === "spell") return true;
  return item?.system?.option?.state === true;
}

/**
 * 효과 탭 실행 타이밍 — 채팅/소켓 분기용. 커넥션·일회용·기타는 항상 즉시, 무기·비클·방어구는 효과 사용+빈 값이면 즉시로 간주.
 * @param {{ type?: string, system?: object } | null | undefined} item
 * @returns {string}
 */
function dx3rdItemEffectRunTimingForRules(item) {
  const t = String(item?.type ?? "").trim();
  let rt = String(item?.system?.runTiming ?? "").trim();
  if (t === "connection" || t === "expendable" || t === "etc") return "immediate";
  if (
    (t === "weapon" || t === "vehicle" || t === "protect") &&
    item?.system?.option?.state === true &&
    rt === ""
  ) {
    return "immediate";
  }
  return rt;
}

/**
 * 대상 Applied 실행 타이밍 허용 값.
 * - 무기/비클/방어구/기타/일회용: 수동 사용 시 즉시만
 * - 술식: 즉시/성공 시
 * - 콤보/이펙트/사이오닉: 판정→명중→데미지 적용 lifecycle 네 단계
 * `afterMainProcess`는 현재 대상 snapshot lifecycle이 없으므로 대상 Applied에서는 허용하지 않는다.
 * @param {string} itemType
 * @returns {Set<string>}
 */
function dx3rdTargetAppliedTimingAllowedForItemType(itemType) {
  const t = String(itemType ?? "").trim();
  if (t === "weapon" || t === "vehicle" || t === "protect" || t === "etc" || t === "expendable" || t === "connection") {
    return new Set(["immediate"]);
  }
  if (t === "spell") return new Set(["immediate", "afterSuccess"]);
  return new Set(["immediate", "afterSuccess", "afterHit", "afterDamage"]);
}

/**
 * 대상 Applied 실행 타이밍 SSOT. 오직 `system.targetApplied.runTiming`만 사용한다.
 * 빈 값 또는 허용되지 않는 값은 실행하지 않는다. 본체 `system.runTiming`은 상속하지 않는다.
 * @param {{ type?: string, system?: object } | null | undefined} item
 * @returns {string}
 */
function dx3rdTargetAppliedRunTimingForRules(item) {
  const allowed = dx3rdTargetAppliedTimingAllowedForItemType(item?.type);
  const own = String(item?.system?.targetApplied?.runTiming ?? "").trim();
  return allowed.has(own) ? own : "";
}

/**
 * 사용 초기화(`used.reset`)·공격 초기화(`used.attackReset`) 등 — `-`/공백이면 추적 안 함(횟수 증가·소진 판정 제외).
 * @param {unknown} resetRaw
 * @returns {boolean}
 */
function dx3rdItemUsedResetTracksUses(resetRaw) {
  const r = String(resetRaw ?? "").trim();
  return r !== "" && r !== "-";
}

window.DX3rdItemUtils = Object.assign(window.DX3rdItemUtils || {}, {
  /**
   * 타입별 `ensure*` 를 직접 부를 때 사용 (시트 등).
   * @param {string} type
   * @param {object} system
   */
  prepareSystemDefaultsForType(type, system) {
    const fn = window.DX3rdItemTypePrepare?.[type];
    if (typeof fn === "function") fn(system, null);
  },

  /**
   * `preUpdateItem` 옵션 탭 동기화 대상 타입 등록(콤보·기타 확장용).
   * @param {string} type
   */
  registerItemOptionTabPreUpdateType(type) {
    if (typeof type === "string" && type.trim()) window.DX3rdItemOptionTabPreUpdateTypes.add(type.trim());
  },

  itemOptionEffectivelyEnabled: dx3rdItemOptionEffectivelyEnabled,
  itemEffectRunTimingForRules: dx3rdItemEffectRunTimingForRules,
  targetAppliedTimingAllowedForItemType: dx3rdTargetAppliedTimingAllowedForItemType,
  targetAppliedRunTimingForRules: dx3rdTargetAppliedRunTimingForRules,
  itemUsedResetTracksUses: dx3rdItemUsedResetTracksUses
});

/**
 * 옵션 탭 스키마 공통: 효과 미사용 시 필드 정리, `disable`/`targetApplied` 동기화, 파괴 ↔ 활성 ↔ 장착·탑승.
 * @see https://foundryvtt.com/api/v14/functions/hookEvents.preUpdateDocument.html
 */
Hooks.on("preUpdateItem", (item, changes, _options, _userId) => {
  if (!window.DX3rdItemOptionTabPreUpdateTypes?.has(item.type)) return;
  const sys = changes.system;
  if (!sys || typeof sys !== "object") return;

  /** 커넥션·일회용·기타·방어구 — 효과 사용 체크 없음. 스펠은 별도 규칙으로 항상 true 취급. */
  const mergedOption =
    item.type === "connection" || item.type === "expendable" || item.type === "etc" || item.type === "protect" || item.type === "spell"
      ? true
      : sys.option && typeof sys.option === "object" && "state" in sys.option
        ? Boolean(sys.option.state)
        : Boolean(item.system?.option?.state);

  // 실행 타이밍 강제:
  // - 커넥션/일회용/기타: 항상 즉시
  // - 방어구: 항상 즉시
  if (item.type === "connection" || item.type === "expendable" || item.type === "etc" || item.type === "protect") {
    sys.runTiming = "immediate";
  }
  if (!mergedOption) {
    sys.runTiming = "";
    sys.disable = "";
    const prevOption = foundry.utils.duplicate(item.system?.option ?? {});
    const patchOption = sys.option && typeof sys.option === "object" ? sys.option : {};
    sys.option = { ...prevOption, ...patchOption, select: false };
    const prevUsed = foundry.utils.duplicate(item.system?.used ?? {});
    const patchUsed = sys.used && typeof sys.used === "object" ? sys.used : {};
    sys.used = { ...prevUsed, ...patchUsed, reset: "" };
    const prevActive = foundry.utils.duplicate(item.system?.active ?? {});
    const patchActive = sys.active && typeof sys.active === "object" ? sys.active : {};
    sys.active = { ...prevActive, ...patchActive, state: false };
  } else if (item.type === "weapon" || item.type === "vehicle") {
    // 무기/비클: 선택 체크는 명중 시/데미지 적용 시에만 유지
    const nextRunTiming = sys.runTiming !== undefined ? String(sys.runTiming ?? "") : String(item.system?.runTiming ?? "");
    if (nextRunTiming !== "afterHit" && nextRunTiming !== "afterDamage") {
      const prevOption = foundry.utils.duplicate(item.system?.option ?? {});
      const patchOption = sys.option && typeof sys.option === "object" ? sys.option : {};
      sys.option = { ...prevOption, ...patchOption, select: false };
    }
  }

  window.DX3rdSharedItem?.applyPreUpdateDisableAndTargetApplied?.(item, changes);

  const nextBroken = sys.broken !== undefined ? Boolean(sys.broken) : Boolean(item.system?.broken);
  const nextActive =
    sys.active && typeof sys.active === "object" && "state" in sys.active
      ? Boolean(sys.active.state)
      : Boolean(item.system?.active?.state);
  const nextEquipment = sys.equipment !== undefined ? Boolean(sys.equipment) : Boolean(item.system?.equipment);

  if (item.type === "expendable") {
    sys.broken = false;
    if (sys.amount === undefined && sys.used === undefined) return;
    const prev = item.system ?? {};
    const prevUsed = foundry.utils.duplicate(prev.used ?? {});
    const patchUsed = sys.used && typeof sys.used === "object" ? sys.used : {};
    const mergedAmount =
      sys.amount !== undefined && sys.amount !== null
        ? Math.max(0, Math.floor(Number(sys.amount) || 0))
        : Math.max(0, Math.floor(Number(prev.amount) || 0));
    if (sys.amount !== undefined && sys.amount !== null) sys.amount = mergedAmount;
    sys.used = { ...prevUsed, ...patchUsed, max: mergedAmount };
    const nextState =
      patchUsed.state !== undefined ? Number(patchUsed.state) : Number(prevUsed.state ?? 0);
    sys.used.state = Math.min(Math.max(0, Number.isFinite(nextState) ? nextState : 0), mergedAmount);
    return;
  }

  if (nextBroken) {
    const prevActive = item.system?.active ?? {};
    const patchActive = sys.active && typeof sys.active === "object" ? sys.active : {};
    sys.active = { ...prevActive, ...patchActive, state: false };
    sys.equipment = false;
  } else   if (nextActive || nextEquipment) {
    sys.broken = false;
  }
});

Hooks.once("init", () => {
  window.DX3rdItemPartialsReady = (async () => {
  try {
    const url = "systems/dx3rd-fvtt/templates/items/partial-extension-hp-damage-rows.hbs";
    const res = await fetch(url, { cache: "no-cache" });
    if (res.ok) Handlebars.registerPartial("dx3rdItemExtensionHpDamageRows", await res.text());
  } catch (_e) {
    /* ignore */
  }
  try {
    const url = "systems/dx3rd-fvtt/templates/items/partial-extension-hp-heal-rows.hbs";
    const res = await fetch(url, { cache: "no-cache" });
    if (res.ok) Handlebars.registerPartial("dx3rdItemExtensionHpHealRows", await res.text());
  } catch (_e) {
    /* ignore */
  }
  try {
    const url = "systems/dx3rd-fvtt/templates/items/partial-extension-condition-rows.hbs";
    const res = await fetch(url, { cache: "no-cache" });
    if (res.ok) Handlebars.registerPartial("dx3rdItemExtensionConditionRows", await res.text());
  } catch (_e) {
    /* ignore */
  }
  try {
    const url = "systems/dx3rd-fvtt/templates/items/partial-extension-create-weapon-rows.hbs";
    const res = await fetch(url, { cache: "no-cache" });
    if (res.ok) Handlebars.registerPartial("dx3rdItemExtensionCreateWeaponRows", await res.text());
  } catch (_e) {
    /* ignore */
  }
  try {
    const url = "systems/dx3rd-fvtt/templates/items/partial-extension-create-protect-rows.hbs";
    const res = await fetch(url, { cache: "no-cache" });
    if (res.ok) Handlebars.registerPartial("dx3rdItemExtensionCreateProtectRows", await res.text());
  } catch (_e) {
    /* ignore */
  }
  try {
    const url = "systems/dx3rd-fvtt/templates/items/partial-extension-create-vehicle-rows.hbs";
    const res = await fetch(url, { cache: "no-cache" });
    if (res.ok) Handlebars.registerPartial("dx3rdItemExtensionCreateVehicleRows", await res.text());
  } catch (_e) {
    /* ignore */
  }
  try {
    const url = "systems/dx3rd-fvtt/templates/items/partial-extension-update-weapon-rows.hbs";
    const res = await fetch(url, { cache: "no-cache" });
    if (res.ok) Handlebars.registerPartial("dx3rdItemExtensionUpdateWeaponRows", await res.text());
  } catch (_e) {
    /* ignore */
  }
  try {
    const url = "systems/dx3rd-fvtt/templates/items/partial-extension-update-protect-rows.hbs";
    const res = await fetch(url, { cache: "no-cache" });
    if (res.ok) Handlebars.registerPartial("dx3rdItemExtensionUpdateProtectRows", await res.text());
  } catch (_e) {
    /* ignore */
  }
  try {
    const url = "systems/dx3rd-fvtt/templates/items/partial-extension-update-vehicle-rows.hbs";
    const res = await fetch(url, { cache: "no-cache" });
    if (res.ok) Handlebars.registerPartial("dx3rdItemExtensionUpdateVehicleRows", await res.text());
  } catch (_e) {
    /* ignore */
  }
  try {
    const url = "systems/dx3rd-fvtt/templates/items/partial-weapon-slot-tab.hbs";
    const res = await fetch(url, { cache: "no-cache" });
    if (res.ok) Handlebars.registerPartial("dx3rdItemWeaponSlotTab", await res.text());
  } catch (_e) {
    /* ignore */
  }
  try {
    const url2 = "systems/dx3rd-fvtt/templates/items/partial-combo-powers-tab.hbs";
    const res2 = await fetch(url2, { cache: "no-cache" });
    if (res2.ok) Handlebars.registerPartial("dx3rdItemComboPowersTab", await res2.text());
  } catch (_e) {
    /* ignore */
  }
  })();
});
