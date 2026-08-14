/* global CONFIG, Hooks, foundry */

/**
 * 이펙트(`type: "power"`) 아이템 — `system` 기본값·기본 아이콘.
 * UI 라벨은 `DX3rd.Items.Power`(이펙트)를 사용한다.
 */

/**
 * 이펙트 레벨(`system.level.value`)은 파생값: `init` + (레벨 체크 시 액터 `encroachment.level`, 비소유·단독 아이템은 0).
 *
 * @param {object} system
 * @param {foundry.documents.Item | null} [item] 임베디드이면 소유 액터 참조, 월드·컴펜디엄 단독이면 생략
 * @returns {object}
 */
function ensurePowerSystemDefaults(system, item) {
  const s = system ?? {};
  if (typeof s.description !== "string") s.description = "";

  s.level ??= {};
  const lv = s.level;
  if (lv.check === undefined) lv.check = true;
  if (lv.init === undefined || lv.init === null) lv.init = 0;
  else if (typeof lv.init !== "number") lv.init = Number(lv.init) || 0;
  if (lv.max === undefined || lv.max === null) lv.max = 1;
  else if (typeof lv.max !== "number") lv.max = Number(lv.max) || 0;

  let encActorLv = 0;
  const actor = item?.actor;
  if (actor?.system?.attributes?.encroachment) {
    encActorLv = Number(actor.system.attributes.encroachment.level ?? 0) || 0;
  }

  const initNum = Number(lv.init) || 0;
  const addEnc = lv.check !== false;
  lv.value = initNum + (addEnc ? encActorLv : 0);
  if (typeof lv.value !== "number" || Number.isNaN(lv.value)) lv.value = 0;
  else lv.value = Math.trunc(lv.value);

  s.encroach ??= {};
  const enc = s.encroach;
  if (enc.cost === undefined || enc.cost === null) enc.cost = "0";
  else enc.cost = String(enc.cost);
  if (enc.init === undefined || enc.init === null) enc.init = 0;
  else if (typeof enc.init !== "number") enc.init = Number(enc.init) || 0;

  if (typeof s.skill !== "string") s.skill = "";
  if (typeof s.difficulty !== "string") s.difficulty = "";
  if (typeof s.limit !== "string") s.limit = "-";
  if (typeof s.timing !== "string") s.timing = "";
  if (typeof s.target !== "string") s.target = "";
  if (typeof s.range !== "string") s.range = "";

  if (s.powerType === undefined || s.powerType === null || String(s.powerType).trim() === "") {
    s.powerType = "normal";
  } else {
    s.powerType = String(s.powerType);
  }

  if (s.expCost === undefined || s.expCost === null) s.expCost = 0;
  else if (typeof s.expCost !== "number") s.expCost = Number(s.expCost) || 0;

  if (typeof s.rollType !== "string") s.rollType = "";
  if (s.rollType === "dice") s.rollType = "";
  if (typeof s.runTiming !== "string") s.runTiming = "";
  if (typeof s.attackType !== "string") s.attackType = "";
  if (typeof s.macro !== "string") s.macro = "";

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

  s.used ??= {};
  const used = s.used;
  if (used.state === undefined || used.state === null) used.state = 0;
  else used.state = Number(used.state) || 0;
  if (used.max === undefined || used.max === null) used.max = 0;
  else used.max = Number(used.max) || 0;
  if (used.reset === undefined || used.reset === null) used.reset = "";
  else used.reset = String(used.reset);
  if (typeof used.useLevel !== "boolean") used.useLevel = false;

  /** 옵션 탭 규칙: 판정이 `-`/닷지/효과 참조면 공격 `-`; 비활성 `-`면 활성 불가·실행 타이밍 `-`; 사용 초기화 `-`면 횟수 0/0·+레벨 불가 */
  const rollT = String(s.rollType ?? "");
  if (rollT === "" || rollT === "dodge" || rollT === "refer") s.attackType = "";
  if (String(s.disable ?? "") === "") {
    s.active.state = false;
    s.runTiming = "";
  }
  // 사용 횟수 증가는 `used.reset`이 실제 타이밍으로 설정된 경우에만(채팅·판정 롤 등 — `DX3rdItemUtils.itemUsedResetTracksUses`).

  const lvForUses = Number(s.level?.value ?? 0) || 0;
  used.displayMax = used.useLevel ? lvForUses + used.max : used.max;

  s.attributes = window.DX3rdSharedItem.normalizeAttributeRows(s.attributes);

  s.targetApplied ??= {};
  window.DX3rdSharedItem.ensureTargetAppliedPrepared(s.targetApplied);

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

  return s;
}

Hooks.once("init", () => {
  CONFIG.DX3rd = CONFIG.DX3rd || {};
  CONFIG.DX3rd.defaultArtwork = CONFIG.DX3rd.defaultArtwork || {};
  CONFIG.DX3rd.defaultArtwork.Item = foundry.utils.mergeObject(CONFIG.DX3rd.defaultArtwork.Item || {}, {
    power: "icons/svg/explosion.svg"
  });
});

window.DX3rdItemTypePrepare = window.DX3rdItemTypePrepare || {};
window.DX3rdItemTypePrepare.power = ensurePowerSystemDefaults;

window.DX3rdItemUtils = Object.assign(window.DX3rdItemUtils || {}, {
  ensurePowerSystemDefaults
});

/**
 * 해제(`disable`)가 `-`이면 실행 타이밍·적용을 DB에도 맞춤(API·부분 업데이트 포함).
 */
Hooks.on("preUpdateItem", (item, changes, _options, _userId) => {
  if (item.type !== "power") return;
  const sys = changes.system;
  if (!sys || typeof sys !== "object") return;
  window.DX3rdSharedItem?.applyPreUpdateDisableAndTargetApplied?.(item, changes);
});
