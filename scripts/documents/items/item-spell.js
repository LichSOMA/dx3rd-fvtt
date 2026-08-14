/* global CONFIG, Hooks, foundry */

/**
 * 술식 아이템(`type: "spell"`) — 상세·효과(마술 굴림·실행 타이밍·공격 술식 등)·대상(`targetApplied`)·액터 목록용 필드.
 */

const _SPELL_TYPE_DEFAULT = "normal";

/** 마술 굴림(`system.rollType`) — `Basic.Execute` / `DX3rd.Spells.AutoSuccess` */
const _SPELL_ROLL_KEYS = ["execute", "autoSuccess"];
/** 술식 실행 타이밍(`system.runTiming`) — `-` / `즉시` / `성공 시만` */
const _SPELL_RUN_TIMING_KEYS = ["", "immediate", "afterSuccess"];

/** 상세 탭 타이밍(`system.timing`) — 이펙트 등과 동일 키 중 메이저·마이너만 */
const _SPELL_TIMING_DEFAULT = "major";
const _SPELL_TIMING_KEYS = ["major", "minor"];

const _SPELL_TYPE_KEYS = [
  "normal",
  "normalKeep",
  "sign",
  "ritual",
  "ritualKeep",
  "curse",
  "curseRitual",
  "summon",
  "summonRitual",
  "evocation",
  "evocationRitual",
  "contact"
];

/**
 * @param {object} system
 * @param {foundry.documents.Item | null} [item]
 * @returns {object}
 */
function ensureSpellSystemDefaults(system, item) {
  const s = system ?? {};
  if (typeof s.description !== "string") s.description = "";

  {
    const st = String(s.spelltype ?? "").trim();
    s.spelltype = st && _SPELL_TYPE_KEYS.includes(st) ? st : _SPELL_TYPE_DEFAULT;
  }

  {
    const tim = String(s.timing ?? "").trim();
    s.timing = _SPELL_TIMING_KEYS.includes(tim) ? tim : _SPELL_TIMING_DEFAULT;
  }

  s.invoke ??= {};
  if (s.invoke.value === undefined || s.invoke.value === null) s.invoke.value = "0";
  else s.invoke.value = String(s.invoke.value);

  s.evocation ??= {};
  if (typeof s.evocation.check !== "boolean") s.evocation.check = false;
  if (!s.evocation.check) {
    s.evocation.value = "-";
  } else if (s.evocation.value === undefined || s.evocation.value === null) {
    s.evocation.value = "-";
  } else {
    s.evocation.value = String(s.evocation.value);
  }

  s.encroach ??= {};
  if (s.encroach.value === undefined || s.encroach.value === null) s.encroach.value = "0";
  else s.encroach.value = String(s.encroach.value);

  if (s.expCost === undefined || s.expCost === null) s.expCost = 0;
  else if (typeof s.expCost !== "number") s.expCost = Number(s.expCost) || 0;

  if (typeof s.temporary !== "boolean") s.temporary = false;

  if (typeof s.rollType !== "string") s.rollType = "";
  else s.rollType = String(s.rollType).trim();
  if (!_SPELL_ROLL_KEYS.includes(s.rollType)) s.rollType = "execute";
  if (typeof s.runTiming !== "string") s.runTiming = "";
  else s.runTiming = String(s.runTiming).trim();
  if (!_SPELL_RUN_TIMING_KEYS.includes(s.runTiming)) s.runTiming = "";
  if (typeof s.disable !== "string") s.disable = "";
  else s.disable = String(s.disable);
  if (typeof s.macro !== "string") s.macro = "";
  if (typeof s.attackSpell !== "boolean") s.attackSpell = false;
  if (typeof s.spellDamageFormula !== "string") s.spellDamageFormula = "";
  if (typeof s.spellDamageDice !== "string") s.spellDamageDice = "";
  else s.spellDamageDice = String(s.spellDamageDice);
  if (typeof s.spellDamageModify !== "string") s.spellDamageModify = "";
  else s.spellDamageModify = String(s.spellDamageModify);
  // 공격 제한 플래그(확장과 통일): 장갑 무시 / 경감 불가
  s.restriction ??= {};
  const r = s.restriction;
  if (typeof r.ignoreArmor !== "boolean") r.ignoreArmor = false;
  if (typeof r.ignoreReduce !== "boolean") r.ignoreReduce = false;
  if (typeof s.resistance !== "string") s.resistance = "";
  /** 레거시 단일 `spellDamageFormula`만 있으면 수정치 칸으로 이관(분리 입력 도입) */
  const legacy = String(s.spellDamageFormula ?? "").trim();
  if (legacy && !String(s.spellDamageDice).trim() && !String(s.spellDamageModify).trim()) {
    s.spellDamageModify = legacy;
  }

  s.active ??= {};
  if (typeof s.active.state !== "boolean") s.active.state = false;

  applySpellEffectTabRulesToSystem(s);

  s.attributes = window.DX3rdSharedItem.normalizeAttributeRows(s.attributes);

  s.targetApplied ??= {};
  window.DX3rdSharedItem.ensureTargetAppliedPrepared(s.targetApplied);

  // 소환(종별 summon/summonRitual) 설정
  s.summon ??= {};
  if (typeof s.summon.actorUuid !== "string") s.summon.actorUuid = "";
  else s.summon.actorUuid = String(s.summon.actorUuid).trim();
  if (typeof s.summon.haste !== "boolean") s.summon.haste = false;

  s.extension ??= {};

  return s;
}

/**
 * 술식 효과 탭 — 비활성(`disable` 공백)이면 실행 타이밍·적용 해제.
 * @param {object} system
 */
function applySpellEffectTabRulesToSystem(system) {
  if (!system) return;
  if (String(system.disable ?? "") === "") {
    system.active ??= {};
    system.active.state = false;
  }
  // 마술 공격이 아니면 장갑 무시/경감 불가 체크는 항상 해제
  if (!system.attackSpell) {
    system.restriction ??= {};
    system.restriction.ignoreArmor = false;
    system.restriction.ignoreReduce = false;
    system.spellDamageFormula = "";
    system.spellDamageDice = "";
    system.spellDamageModify = "";
    system.resistance = "";
  }
}

Hooks.once("init", () => {
  CONFIG.DX3rd = CONFIG.DX3rd || {};
  CONFIG.DX3rd.defaultArtwork = CONFIG.DX3rd.defaultArtwork || {};
  CONFIG.DX3rd.defaultArtwork.Item = foundry.utils.mergeObject(CONFIG.DX3rd.defaultArtwork.Item || {}, {
    spell: "icons/svg/mage-shield.svg"
  });
});

Hooks.on("preCreateItem", (document, data, options) => {
  if ((data?.type ?? document.type) !== "spell") return;
  if (options?.keepId || options?.fromCompendium) return;
  const patch = {
    system: {
      spelltype: _SPELL_TYPE_DEFAULT,
      timing: _SPELL_TIMING_DEFAULT,
      invoke: { value: "0" },
      evocation: { value: "-", check: false },
      encroach: { value: "0" },
      expCost: 0,
      temporary: false,
      rollType: "",
      runTiming: "",
      disable: "",
      macro: "",
      attackSpell: false,
      spellDamageFormula: "",
      spellDamageDice: "",
      spellDamageModify: "",
      restriction: { ignoreArmor: false, ignoreReduce: false },
      resistance: "",
      active: { state: false },
      description: "",
      attributes: [],
      targetApplied: {
        check: false,
        runTiming: "",
        disable: "",
        attributes: []
      },
      summon: {
        actorUuid: "",
        haste: false
      }
    }
  };
  const mergeDefaults = { inplace: true, insertKeys: true, insertValues: true, overwrite: false };
  foundry.utils.mergeObject(data, patch, mergeDefaults);
  document.updateSource(foundry.utils.mergeObject(foundry.utils.duplicate(document.toObject()), patch, mergeDefaults));
});

window.DX3rdItemTypePrepare = window.DX3rdItemTypePrepare || {};
window.DX3rdItemTypePrepare.spell = ensureSpellSystemDefaults;

window.DX3rdItemUtils = Object.assign(window.DX3rdItemUtils || {}, {
  ensureSpellSystemDefaults,
  applySpellEffectTabRulesToSystem,
  /** @internal 종별 값 목록 — 시트 셀렉트·액터 시트 라벨과 동기화 */
  SPELL_TYPE_VALUES: _SPELL_TYPE_KEYS,
  /** @internal 마술 굴림(`rollType`) 값 — `Execute` / `AutoSuccess` */
  SPELL_ROLL_VALUES: _SPELL_ROLL_KEYS,
  /** @internal 상세 탭 타이밍(`timing`) — `major` / `minor` */
  SPELL_TIMING_VALUES: _SPELL_TIMING_KEYS
});

window.DX3rdItemUtils?.registerItemOptionTabPreUpdateType?.("spell");
