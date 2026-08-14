/* global CONFIG, Hooks, foundry */

/**
 * 콤보(`type: "combo"`) 아이템 — 탭 UI(상세/파워/효과/확장/대상/무기)를 위한 최소 `system` 기본값.
 *
 * 효과/대상 탭은 `DX3rdSharedItemSheet.optionTab` 공용 스키마(rollType/runTiming/attackType/active/disable/macro/attributes/targetApplied)를 사용한다.
 * 콤보는 이펙트(`power`)와 달리 시트에서 `used.*`(사용 횟수/레벨/사용 초기화)를 노출하지 않는다.
 */

/**
 * @param {object} system
 * @param {foundry.documents.Item | null} [item]
 * @returns {object}
 */
function ensureComboSystemDefaults(system, item) {
  const s = system ?? {};
  if (typeof s.description !== "string") s.description = "";
  if (typeof s.skill !== "string") s.skill = "";
  if (typeof s.ability !== "string") s.ability = "";
  if (typeof s.timing !== "string") s.timing = "";
  if (typeof s.difficulty !== "string") s.difficulty = "";
  if (typeof s.target !== "string") s.target = "";
  if (typeof s.range !== "string") s.range = "";
  if (typeof s.limit !== "string") s.limit = "-";

  s.encroach ??= {};
  const enc = s.encroach;
  if (enc.cost === undefined || enc.cost === null) enc.cost = "0";
  else enc.cost = String(enc.cost);
  // 콤보는 encroach.init이 없다(레거시 값이 있으면 제거).
  if ("init" in enc) delete enc.init;

  // 옵션 탭 공통 스키마 기본값(일부 훅/공용 로직이 option.state를 참고할 수 있어 기본 ON).
  s.option ??= {};
  if (typeof s.option.state !== "boolean") s.option.state = true;

  if (typeof s.rollType !== "string") s.rollType = "";
  if (s.rollType === "dice") s.rollType = "";
  if (typeof s.runTiming !== "string") s.runTiming = "";
  if (typeof s.attackType !== "string") s.attackType = "";
  if (typeof s.macro !== "string") s.macro = "";
  if (typeof s.fixedHit !== "boolean") s.fixedHit = false;
  if (s.fixedHitAchievement === undefined || s.fixedHitAchievement === null) s.fixedHitAchievement = 0;
  else s.fixedHitAchievement = Math.max(0, Math.trunc(Number(s.fixedHitAchievement)) || 0);

  // 확장(공격 제한 플래그): 장갑 무시 / 가드 불가 / 경감 불가
  s.restriction ??= {};
  const r = s.restriction;
  if (typeof r.ignoreArmor !== "boolean") r.ignoreArmor = false;
  if (typeof r.ignoreGuard !== "boolean") r.ignoreGuard = false;
  if (typeof r.ignoreReduce !== "boolean") r.ignoreReduce = false;

  s.active ??= {};
  if (typeof s.active.state !== "boolean") s.active.state = false;

  if (typeof s.disable !== "string") s.disable = "";
  else s.disable = String(s.disable);

  // 옵션 탭 규칙(used.* 없음): 판정이 `-`/닷지/효과 참조면 공격 `-`; 비활성 `-`면 활성 불가·실행 타이밍 `-`.
  const rollT = String(s.rollType ?? "");
  if (rollT === "" || rollT === "dodge" || rollT === "refer") s.attackType = "";
  const atkForFixed = String(s.attackType ?? "").trim();
  if (atkForFixed !== "melee" && atkForFixed !== "ranged") s.fixedHit = false;
  if (String(s.disable ?? "") === "") {
    s.active.state = false;
    s.runTiming = "";
  }

  s.attributes = window.DX3rdSharedItem?.normalizeAttributeRows?.(s.attributes) ?? [];

  s.targetApplied ??= {};
  window.DX3rdSharedItem?.ensureTargetAppliedPrepared?.(s.targetApplied);

  s.extension ??= {};
  s.extension.actionCosts ??= {};
  const extAc = s.extension.actionCosts;
  if (extAc.useHpCost === undefined || extAc.useHpCost === null) extAc.useHpCost = "0";
  else extAc.useHpCost = String(extAc.useHpCost);

  s.weaponSlot ??= {};
  const ws = s.weaponSlot;
  if (typeof ws.enabled !== "boolean") ws.enabled = false;
  if (!Array.isArray(ws.weaponItemIds)) ws.weaponItemIds = [];
  else ws.weaponItemIds = ws.weaponItemIds.filter((id) => typeof id === "string" && id.trim() !== "");

  /** 멤버 이펙트(`power`) id — 중복 제거(순서 유지) */
  s.comboPowers ??= {};
  const cp = s.comboPowers;
  if (!Array.isArray(cp.powerItemIds)) cp.powerItemIds = [];
  else {
    const seen = new Set();
    cp.powerItemIds = cp.powerItemIds
      .map((id) => String(id ?? "").trim())
      .filter((id) => {
        if (!id || seen.has(id)) return false;
        seen.add(id);
        return true;
      });
  }

  return s;
}

Hooks.once("init", () => {
  // 기본 아이콘: 이펙트(power)와 동일
  CONFIG.DX3rd = CONFIG.DX3rd || {};
  CONFIG.DX3rd.defaultArtwork = CONFIG.DX3rd.defaultArtwork || {};
  CONFIG.DX3rd.defaultArtwork.Item = foundry.utils.mergeObject(CONFIG.DX3rd.defaultArtwork.Item || {}, {
    combo: "icons/svg/explosion.svg"
  });

  // 옵션 탭 스키마 preUpdate 보정 대상으로 등록(예: disable/targetApplied 정리).
  window.DX3rdItemUtils?.registerItemOptionTabPreUpdateType?.("combo");
});

window.DX3rdItemTypePrepare = window.DX3rdItemTypePrepare || {};
window.DX3rdItemTypePrepare.combo = ensureComboSystemDefaults;

window.DX3rdItemUtils = Object.assign(window.DX3rdItemUtils || {}, {
  ensureComboSystemDefaults
});

Hooks.on("preUpdateItem", (item, changes, _options, _userId) => {
  if (item.type !== "combo") return;
  const sys = changes.system;
  if (!sys || typeof sys !== "object") return;
  window.DX3rdSharedItem?.applyPreUpdateDisableAndTargetApplied?.(item, changes);
});

