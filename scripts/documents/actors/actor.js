/* global Actor, ChatMessage, CONST, Hooks, Roll, foundry, game, ui */

/**
 * 공통 액터 문서 (`documents/actors/actor.js`) — `DX3rdActor` 및 유틸.
 * 타입별 확장: `actors/actor-character.js`, `actors/actor-npc.js` (`prepareDerivedData` 후킹).
 * Foundry는 `CONFIG.Actor.documentClass`를 하나만 쓰므로 서브클래스를 타입별로 등록하지 않는다.
 *
 * ---------------------------------------------------------------------------
 * 문서 구조 가이드 (큰 블록 순서 — 줄 번호는 수정 시 갱신할 것)
 * ---------------------------------------------------------------------------
 * 약 1–260      스킬 키·기능 라벨·셀렉트 옵션(시트·아이템·다이얼로그 공용)
 * 약 260–990    침식·성장 비용, 속성 보정식·`[]` 토큰, 스냅샷, applied 수식, 자기참조 검사
 * 약 990–1385   임베디드 신드롬/워크스 합산, 방어구·회피·NPC 보정 등 전투 관련 파생
 * 약 2320–2450  조건 키 마이그레이션·extraAction 등 전투 조건 블록 정규화
 * 약 2450–2630  `ensureActorSystemDefaults`·프레젠테이션 기본값·시트용 임베디드 리스트
 * 약 2630–2770  방어 합계·무기 가드 행·최종 피해·술식 합
 * 약 2770–3240  아이템 사용 표기·인포 채팅 헬퍼·침식 공식 평가
 * 약 3240–3290  아이템 침식/HP 비용 적용(`dx3rdApplyItemCost` 등)
 * 약 3290–3850  확장 탭·무기 행동 비용·술식 효과·소환 토큰 등
 * 약 3850–4580  채팅 기반 술식 실행(`dx3rdSpellCastRollForChat` 분기)
 * 약 4582–4758 `DX3rdActor` (`prepareBaseData` / `prepareDerivedData`)
 * 약 4759–끝    `window.DX3rdActor` · `window.DX3rdActorUtils` export
 * ---------------------------------------------------------------------------
 */

const DX3RD_ABILITY_SKILLS = Object.freeze({
  body: ["melee", "evade"],
  sense: ["shot", "perception"],
  mind: ["rc", "will"],
  social: ["negotiation", "procure"]
});

/**
 * 능력치별 스킬 키 순서 (기본 + CRC cthulhu + 커스텀 스킬).
 * @param {string} abilityId
 * @returns {string[]}
 */
function getSkillKeysForAbility(abilityId) {
  const id = String(abilityId ?? "");
  const baseOrder = DX3RD_ABILITY_SKILLS[id];
  if (!baseOrder) return [];
  const keys = [...baseOrder];
  try {
    const crc = typeof game !== "undefined" && game.settings?.get?.("dx3rd-fvtt", "crcMode");
    if (id === "mind" && crc && !keys.includes("cthulhu")) {
      const wi = keys.indexOf("will");
      if (wi >= 0) keys.splice(wi + 1, 0, "cthulhu");
      else keys.push("cthulhu");
    }
    const customSkills = game.settings?.get?.("dx3rd-fvtt", "customSkills") || {};
    for (const [k, data] of Object.entries(customSkills)) {
      if (keys.includes(k)) continue;
      const b = typeof data === "object" ? data.base : "body";
      if (b === id) keys.push(k);
    }
  } catch (_e) {
    /* settings 미준비 */
  }
  return keys;
}

/** 능력치 키 → 로컬라이즈 키 — 이펙트·콤보·사이오닉 기능 셀렉트 등 */
const DX3RD_ABILITY_LABEL_KEYS = Object.freeze({
  body: "DX3rd.Body",
  sense: "DX3rd.Sense",
  mind: "DX3rd.Mind",
  social: "DX3rd.Social"
});

/** 기본 기능 키 → `DX3rd.{key}` (워크스 `_getWorksSkillLabel`·스킬 다이얼로그와 동일 소스) */
const DX3RD_BUILTIN_SKILL_NAME_KEYS = Object.freeze({
  melee: "DX3rd.melee",
  evade: "DX3rd.evade",
  shot: "DX3rd.shot",
  perception: "DX3rd.perception",
  rc: "DX3rd.rc",
  will: "DX3rd.will",
  negotiation: "DX3rd.negotiation",
  procure: "DX3rd.procure",
  cthulhu: "DX3rd.cthulhu"
});

/**
 * 이펙트·콤보·사이오닉 등 — 저장 키 한 줄 표시 (능력치·효과참조·기능).
 * 월드 설정 `customSkills`(기능 설정) 표시명이 있으면 내장 기능(rc 등)도 그걸 우선한다.
 * 액터 시트 `skillByKey`는 별도로 `resolveSkillDisplayName`을 쓴다.
 * @param {string} key
 * @returns {string}
 */
function formatItemSkillKeyLabel(key) {
  const k = String(key ?? "").trim();
  if (!k) return "-";
  if (k === "refer") return game.i18n.localize("DX3rd.CommonData.Refer");
  if (k === "syndrome") return game.i18n.localize("DX3rd.Items.Syndrome");
  if (k === "Drive") return game.i18n.localize("DX3rd.drive");
  if (k === "Ars") return game.i18n.localize("DX3rd.ars");
  if (k === "Know") return game.i18n.localize("DX3rd.know");
  if (k === "Info") return game.i18n.localize("DX3rd.info");
  if (DX3RD_ABILITY_LABEL_KEYS[k]) return game.i18n.localize(DX3RD_ABILITY_LABEL_KEYS[k]);

  const defs = DX3RD_BUILTIN_SKILL_NAME_KEYS;
  const customSkills = game.settings.get("dx3rd-fvtt", "customSkills") || {};
  const cs = customSkills[k];
  let nameField;
  // 내장 기능(rc 등)도 월드「기능 설정」customSkills 표시명이 있으면 우선 (기존엔 defs만 써서 덮어씀)
  if (typeof cs === "object" && cs?.name != null && String(cs.name).trim() !== "") {
    nameField = String(cs.name).trim();
  } else if (typeof cs === "string" && cs.trim() !== "") {
    nameField = cs.trim();
  } else if (defs[k]) {
    nameField = defs[k];
  } else {
    nameField = k;
  }

  if (String(nameField).startsWith("DX3rd.")) {
    const loc = game.i18n.localize(nameField);
    return loc !== nameField ? loc : nameField;
  }
  return nameField;
}

/**
 * 아이템 옵션 탭(이펙트·콤보·사이오닉 등) — 기능 셀렉트 옵션: 육체→하위, 감각→하위, …, 신드롬·효과참조.
 * (워크스는 `getSkillKeysForAbility`만 쓰고 능력치 행은 넣지 않음.)
 * @returns {{ value: string, label: string }[]}
 */
function getSkillSelectOptions() {
  const out = [{ value: "", label: "-" }];
  for (const aid of ["body", "sense", "mind", "social"]) {
    out.push({
      value: aid,
      label: game.i18n.localize(DX3RD_ABILITY_LABEL_KEYS[aid])
    });
    for (const sk of getSkillKeysForAbility(aid)) {
      out.push({ value: sk, label: formatItemSkillKeyLabel(sk) });
    }
  }
  out.push({
    value: "syndrome",
    label: game.i18n.localize("DX3rd.Items.Syndrome")
  });
  out.push({
    value: "refer",
    label: game.i18n.localize("DX3rd.CommonData.Refer")
  });
  return out;
}

/**
 * 콤보·사이오닉 등 — 기능 셀렉트 옵션(신드롬 제외, 효과참조 포함).
 * @returns {{ value: string, label: string }[]}
 */
function getSkillSelectOptionsWithoutSyndrome() {
  return getSkillSelectOptions().filter((o) => String(o?.value ?? "") !== "syndrome");
}

/**
 * 무기 — 기능 셀렉트: 기능 행만(육체·감각 등 능력치 헤더·신드롬·효과참조 없음).
 * @returns {{ value: string, label: string }[]}
 */
function getWeaponSkillSelectOptions() {
  const out = [{ value: "", label: "-" }];
  for (const aid of ["body", "sense", "mind", "social"]) {
    for (const sk of getSkillKeysForAbility(aid)) {
      out.push({ value: sk, label: formatItemSkillKeyLabel(sk) });
    }
  }
  return out;
}

/** 능력치별 조건부 판정 접두( Drive / Ars / Know / Info ) — 해당 문자열로 시작하는 기능 판정에 공통 적용 */
const DX3RD_ABILITY_CONDITIONAL_PREFIX = Object.freeze({
  body: "Drive",
  sense: "Ars",
  mind: "Know",
  social: "Info"
});

const DX3RD_ABILITY_CONDITIONAL_PREFIX_LABEL_KEYS = Object.freeze({
  body: "DX3rd.drive",
  sense: "DX3rd.ars",
  mind: "DX3rd.know",
  social: "DX3rd.info"
});

/**
 * 커넥션 상세 — 기능 셀렉트: 능력치별로 주요 기능 → 접두(Drive/Ars/Know/Info) → (정신·CRC 시 크툴루) → 나머지(접두로 시작하는 커스텀 우선).
 * 속성 보정 조건부 목록과 동일한 블록 내 순서(능력치 헤더 행만 없음).
 * @returns {{ value: string, label: string }[]}
 */
function getConnectionSkillSelectOptions() {
  const out = [{ value: "", label: "-" }];
  for (const aid of ["body", "sense", "mind", "social"]) {
    const baseOrder = DX3RD_ABILITY_SKILLS[aid] || [];
    for (const sk of baseOrder) {
      out.push({ value: sk, label: formatItemSkillKeyLabel(sk) });
    }
    const prefix = DX3RD_ABILITY_CONDITIONAL_PREFIX[aid];
    const pk = DX3RD_ABILITY_CONDITIONAL_PREFIX_LABEL_KEYS[aid];
    if (prefix && pk && !out.some((o) => o.value === prefix)) {
      out.push({
        value: prefix,
        label: game.i18n.localize(pk)
      });
    }
    const allKeys = getSkillKeysForAbility(aid);
    let rest = allKeys.filter((k) => !baseOrder.includes(k));
    if (aid === "mind") {
      try {
        const crc = typeof game !== "undefined" && game.settings?.get?.("dx3rd-fvtt", "crcMode");
        if (crc && rest.includes("cthulhu")) {
          out.push({ value: "cthulhu", label: formatItemSkillKeyLabel("cthulhu") });
          rest = rest.filter((k) => k !== "cthulhu");
        }
      } catch (_e) {
        /* settings 미준비 */
      }
    }
    const pfx = prefix ? String(prefix) : "";
    const pLower = pfx.toLowerCase();
    const starters = rest.filter((k) => String(k).toLowerCase().startsWith(pLower));
    const others = rest.filter((k) => !String(k).toLowerCase().startsWith(pLower));
    starters.sort((a, b) => String(a).localeCompare(String(b)));
    others.sort((a, b) => String(a).localeCompare(String(b)));
    for (const sk of [...starters, ...others]) {
      out.push({ value: sk, label: formatItemSkillKeyLabel(sk) });
    }
  }
  if (!out.some((o) => o.value === "refer")) {
    out.push({
      value: "refer",
      label: game.i18n.localize("DX3rd.CommonData.Refer")
    });
  }
  return out;
}

/**
 * 아이템 속성 보정 — 조건부(능력치·기능) 셀렉트: 능력치 → 주요 2기능 → 접두 → 나머지(접두 커스텀 우선). 효과참조(`refer`)는 제외.
 * @returns {{ value: string, label: string }[]}
 */
function getPowerConditionalSkillSelectOptions() {
  const out = [{ value: "", label: "-" }];
  for (const aid of ["body", "sense", "mind", "social"]) {
    out.push({
      value: aid,
      label: game.i18n.localize(DX3RD_ABILITY_LABEL_KEYS[aid])
    });
    const baseOrder = DX3RD_ABILITY_SKILLS[aid] || [];
    for (const sk of baseOrder) {
      out.push({ value: sk, label: formatItemSkillKeyLabel(sk) });
    }
    const prefix = DX3RD_ABILITY_CONDITIONAL_PREFIX[aid];
    const pk = DX3RD_ABILITY_CONDITIONAL_PREFIX_LABEL_KEYS[aid];
    if (prefix && pk) {
      out.push({
        value: prefix,
        label: game.i18n.localize(pk)
      });
    }
    const allKeys = getSkillKeysForAbility(aid);
    const rest = allKeys.filter((k) => !baseOrder.includes(k));
    const pfx = prefix ? String(prefix) : "";
    const pLower = pfx.toLowerCase();
    const starters = rest.filter((k) => String(k).toLowerCase().startsWith(pLower));
    const others = rest.filter((k) => !String(k).toLowerCase().startsWith(pLower));
    starters.sort((a, b) => String(a).localeCompare(String(b)));
    others.sort((a, b) => String(a).localeCompare(String(b)));
    for (const sk of [...starters, ...others]) {
      out.push({ value: sk, label: formatItemSkillKeyLabel(sk) });
    }
  }
  return out;
}

/**
 * 침식률 값·종류에 따른 주사위·레벨 파생값 계산.
 * @param {{ type?: string, value?: number, dice?: number, level?: number }} enc
 */
function applyEncroachmentDerived(enc) {
  if (!enc) return;
  const type = String(enc.type ?? "-");
  const value = Number(enc.value ?? 0) || 0;

  if (type === "origin") {
    // Origin: dice는 유지, level만 침식률에 따라 변화.
    // 단, 기존 데이터가 빈 값("")인 경우 시트 표시가 어색하므로 0으로 정규화한다.
    enc.dice = Number(enc.dice ?? 0) || 0;
    if (value >= 150) enc.level = 3;
    else if (value >= 100) enc.level = 2;
    else if (value >= 80) enc.level = 1;
    else enc.level = 0;
    return;
  }

  // 공통: dice는 임계값을 몇 개 넘겼는지에 따라 증가.
  /** @type {number[]} */
  let diceThresholds;
  /** @type {number[]} */
  let levelThresholds;

  if (type === "ea") {
    // EA: 60, 80, 100, 130, 190, 260, 300 이상마다 +1
    diceThresholds = [60, 80, 100, 130, 190, 260, 300];
    // level: 100 이상 1, 160 이상 2, 220 이상 3
    levelThresholds = [100, 160, 220];
  } else {
    // Core(또는 "-"): 60, 80, 100, 130, 160, 200, 240, 300 이상마다 +1
    diceThresholds = [60, 80, 100, 130, 160, 200, 240, 300];
    // level: 100 이상 1, 160 이상 2
    levelThresholds = [100, 160];
  }

  let dice = 0;
  for (const th of diceThresholds) {
    if (value >= th) dice += 1;
  }
  enc.dice = dice;

  let level = 0;
  for (let i = 0; i < levelThresholds.length; i++) {
    if (value >= levelThresholds[i]) level = i + 1;
  }
  enc.level = level;
}

/**
 * 상세 탭 기본 침식률 입력(`init.input`) — 텍스트 필드에서 숫자만 파생 합산에 사용.
 * @param {unknown} raw
 * @returns {number}
 */
function parseEncroachmentInitInput(raw) {
  if (raw === undefined || raw === null) return 0;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : 0;
  const t = String(raw).trim();
  if (t === "") return 0;
  const n = Number(t);
  return Number.isFinite(n) ? n : 0;
}

const DX3RD_ACTOR_ABILITY_IDS = ["body", "sense", "mind", "social"];

/**
 * 능력치 성장(`point`)에 필요한 경험점 합.
 * 워크스+신드롬 합은 비용 0으로 보고, 성장만큼만 `base + step`이 도달하는 합계에 따라 단계별 차감:
 * 합계 1~11: 10점, 12~21: 20점, 22~: 30점(성장 1단계당).
 * `add`·아이템 효과(`item`)는 합산하지 않는다.
 * @param {number} worksSyndromeBase
 * @param {number} growthPoints
 * @returns {number}
 */
function dx3rdAbilityGrowthExpCost(worksSyndromeBase, growthPoints) {
  const base = Math.max(0, Math.trunc(Number(worksSyndromeBase) || 0));
  const g = Math.max(0, Math.trunc(Number(growthPoints) || 0));
  let sum = 0;
  for (let step = 1; step <= g; step++) {
    const newTotal = base + step;
    if (newTotal <= 11) sum += 10;
    else if (newTotal <= 21) sum += 20;
    else sum += 30;
  }
  return sum;
}

/** 백병·회피·사격·지각·RC·의지·교섭·조달 — 성장 구간 1~6의 1점당 비용이 커스텀과 다름 */
const DX3RD_SKILL_BUILTIN_GROWTH_EXP_KEYS = new Set([
  "melee",
  "evade",
  "shot",
  "perception",
  "rc",
  "will",
  "negotiation",
  "procure"
]);

/**
 * 기능 성장(`point`)에 필요한 경험점 합. 워크스 합만 기준(`add`·`item` 무관).
 * 성장 1단계마다 `새 합계 = works + step`에 따라:
 * - 내장 8기능: 합계 1~6 → 2, 7~11 → 3, 12~21 → 5, 22~ → 10
 * - 그 외(크툴루·커스텀): 합계 1~6 → 1, 7~11 → 3, 12~21 → 5, 22~ → 10
 * @param {number} worksBase
 * @param {number} growthPoints
 * @param {boolean} isBuiltin
 * @returns {number}
 */
function dx3rdSkillGrowthExpCost(worksBase, growthPoints, isBuiltin) {
  const base = Math.max(0, Math.trunc(Number(worksBase) || 0));
  const g = Math.max(0, Math.trunc(Number(growthPoints) || 0));
  let sum = 0;
  for (let step = 1; step <= g; step++) {
    const newTotal = base + step;
    let per;
    if (newTotal <= 6) per = isBuiltin ? 2 : 1;
    else if (newTotal <= 11) per = 3;
    else if (newTotal <= 21) per = 5;
    else per = 10;
    sum += per;
  }
  return sum;
}

/**
 * 속성 보정 `formula` 내 `[…]` 토큰 안쪽 문자열 목록.
 * @param {unknown} formula
 * @returns {string[]}
 */
function dx3rdExtractBracketContents(formula) {
  const s = String(formula ?? "");
  const out = [];
  const re = /\[([^\]]+)\]/g;
  let m;
  while ((m = re.exec(s)) !== null) out.push(m[1]);
  return out;
}

/**
 * `[내용]` 한 개를 능력·기능·접두( Drive 등 ) 참조로 해석한다. (`formatItemSkillKeyLabel`·접두 라벨과 동일 문자열 기준)
 * @param {string} inner
 * @returns {{ kind: "ability", id: string } | { kind: "skill", key: string } | { kind: "prefixRow", prefix: string } | null}
 */
function dx3rdNormalizeFormulaAlias(value) {
  const raw = String(value ?? "");
  const normalized = typeof raw.normalize === "function" ? raw.normalize("NFKC") : raw;
  return normalized
    .trim()
    .replace(/\s*[:\uFF1A]\s*/g, ":")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

const DX3RD_FORMULA_LEVEL_ALIASES = new Set(
  ["level", "lv", "\uB808\uBCA8", "\u30EC\u30D9\u30EB"].map(dx3rdNormalizeFormulaAlias)
);

const DX3RD_FORMULA_STATIC_ALIAS_REFS = new Map();

function dx3rdRegisterFormulaAliases(ref, aliases) {
  for (const alias of aliases) {
    const key = dx3rdNormalizeFormulaAlias(alias);
    if (key) DX3RD_FORMULA_STATIC_ALIAS_REFS.set(key, ref);
  }
}

dx3rdRegisterFormulaAliases({ kind: "ability", id: "body" }, ["body", "\uC721\uCCB4", "\u8089\u4F53"]);
dx3rdRegisterFormulaAliases({ kind: "ability", id: "sense" }, ["sense", "\uAC10\uAC01", "\u611F\u899A"]);
dx3rdRegisterFormulaAliases({ kind: "ability", id: "mind" }, ["mind", "\uC815\uC2E0", "\u7CBE\u795E"]);
dx3rdRegisterFormulaAliases({ kind: "ability", id: "social" }, ["social", "\uC0AC\uD68C", "\u793E\u4F1A"]);

dx3rdRegisterFormulaAliases({ kind: "skill", key: "melee" }, ["melee", "\uBC31\uBCD1", "\u767D\u5175"]);
dx3rdRegisterFormulaAliases({ kind: "skill", key: "evade" }, ["evade", "dodge", "\uD68C\uD53C", "\u56DE\u907F"]);
dx3rdRegisterFormulaAliases({ kind: "skill", key: "shot" }, ["shot", "shooting", "ranged", "\uC0AC\uACA9", "\u5C04\u6483"]);
dx3rdRegisterFormulaAliases({ kind: "skill", key: "perception" }, ["perception", "\uC9C0\uAC01", "\u77E5\u899A"]);
dx3rdRegisterFormulaAliases({ kind: "skill", key: "rc" }, ["rc"]);
dx3rdRegisterFormulaAliases({ kind: "skill", key: "will" }, ["will", "\uC758\uC9C0", "\u610F\u5FD7"]);
dx3rdRegisterFormulaAliases({ kind: "skill", key: "negotiation" }, ["negotiation", "\uAD50\uC12D", "\u4EA4\u6E09"]);
dx3rdRegisterFormulaAliases({ kind: "skill", key: "procure" }, ["procure", "procurement", "\uC870\uB2EC", "\u8ABF\u9054"]);
dx3rdRegisterFormulaAliases(
  { kind: "skill", key: "cthulhu" },
  [
    "cthulhu",
    "know:cthulhu",
    "know cthulhu",
    // 이전 영문 로컬라이징으로 저장된 수식도 계속 읽되, 실제 기능 key/name보다 우선하지 않는다.
    "knowledge:cthulhu",
    "knowledge cthulhu",
    "\uC9C0\uC2DD:\uD06C\uD234\uB8E8",
    "\u77E5\u8B58:\u30AF\u30C8\u30A5\u30EB\u30D5"
  ]
);

// 기능군의 정식 영문 표기는 Drive / Ars / Know / Info로 고정한다.
// 기존 영문 별칭은 저장된 수식 호환용으로만 유지하며 실제 기능 key/name보다 뒤에서 판정한다.
dx3rdRegisterFormulaAliases({ kind: "prefixRow", prefix: "Drive" }, ["drive", "driving", "\uC6B4\uC804", "\u904B\u8EE2"]);
dx3rdRegisterFormulaAliases({ kind: "prefixRow", prefix: "Ars" }, ["ars", "art", "arts", "\uC608\uC220", "\u82B8\u8853"]);
dx3rdRegisterFormulaAliases({ kind: "prefixRow", prefix: "Know" }, ["know", "knowledge", "\uC9C0\uC2DD", "\u77E5\u8B58"]);
dx3rdRegisterFormulaAliases({ kind: "prefixRow", prefix: "Info" }, ["info", "information", "\uC815\uBCF4", "\u60C5\u5831"]);

function dx3rdIsFormulaLevelAlias(value) {
  const normalized = dx3rdNormalizeFormulaAlias(value);
  if (!normalized) return false;
  if (DX3RD_FORMULA_LEVEL_ALIASES.has(normalized)) return true;
  const currentLabel = game.i18n.localize("DX3rd.CommonData.Level");
  return normalized === dx3rdNormalizeFormulaAlias(currentLabel);
}

/**
 * 술식의 마술 굴림 결과를 참조하는 대괄호 토큰 별칭.
 * 지원 범위는 고정한다: 내부 키, 한국어, 일본어, 영어(대소문자 무시).
 */
const DX3RD_FORMULA_SPELL_ROLL_RESULT_ALIASES = new Set(
  [
    "DX3rd.Spells.Roll",
    "spell roll",
    "마술 굴림",
    "魔術ロール"
  ].map(dx3rdNormalizeFormulaAlias)
);

function dx3rdIsSpellRollResultFormulaAlias(value) {
  const normalized = dx3rdNormalizeFormulaAlias(value);
  if (!normalized) return false;
  return DX3RD_FORMULA_SPELL_ROLL_RESULT_ALIASES.has(normalized);
}

/**
 * 수식의 `[마술 굴림]` 계열 토큰을 지정한 결과값으로 치환한다.
 * 호출 위치에 따라 value는 전체 달성치 또는 피해 주사위용 floor(달성치/10)가 될 수 있다.
 * @param {unknown} formula
 * @param {unknown} value
 * @returns {string}
 */
function dx3rdReplaceSpellRollResultFormulaToken(formula, value) {
  const replacement = String(value ?? "");
  return String(formula ?? "").replace(/\[([^\]]+)\]/g, (full, innerRaw) =>
    dx3rdIsSpellRollResultFormulaAlias(innerRaw) ? replacement : full
  );
}

function dx3rdResolveBracketInnerToRef(inner) {
  const t = String(inner ?? "").trim();
  if (!t) return null;
  const normalized = dx3rdNormalizeFormulaAlias(t);

  /**
   * 레거시 우선순위를 보존한다.
   * 1) 능력치 내부 id / 현재 언어 라벨
   * 2) 실제 기능 key / 기능 설정의 현재 표시 이름
   * 3) 다국어 고정 별칭
   * 4) 현재 언어의 기능군 접두 라벨
   *
   * 다국어 별칭을 실제 기능보다 먼저 보면 `Art`, `Knowledge` 같은 커스텀 기능명이
   * 기능군 별칭으로 삼켜지는 회귀가 발생하므로 반드시 실제 기능을 먼저 판정한다.
   */
  for (const id of DX3RD_ACTOR_ABILITY_IDS) {
    if (normalized === dx3rdNormalizeFormulaAlias(id)) return { kind: "ability", id };
    const lab = game.i18n.localize(DX3RD_ABILITY_LABEL_KEYS[id]);
    if (normalized === dx3rdNormalizeFormulaAlias(lab)) return { kind: "ability", id };
  }

  /** @type {string[]} */
  const skillKeys = [];
  for (const aid of DX3RD_ACTOR_ABILITY_IDS) {
    for (const sk of getSkillKeysForAbility(aid)) {
      if (!skillKeys.includes(sk)) skillKeys.push(sk);
    }
  }
  for (const sk of skillKeys) {
    if (normalized === dx3rdNormalizeFormulaAlias(sk)) return { kind: "skill", key: sk };
    if (normalized === dx3rdNormalizeFormulaAlias(formatItemSkillKeyLabel(sk))) return { kind: "skill", key: sk };
  }

  const staticRef = DX3RD_FORMULA_STATIC_ALIAS_REFS.get(normalized);
  if (staticRef) return { ...staticRef };

  for (const aid of DX3RD_ACTOR_ABILITY_IDS) {
    const prefix = DX3RD_ABILITY_CONDITIONAL_PREFIX[aid];
    const labelKey = DX3RD_ABILITY_CONDITIONAL_PREFIX_LABEL_KEYS[aid];
    if (!prefix || !labelKey) continue;
    if (normalized === dx3rdNormalizeFormulaAlias(prefix)) return { kind: "prefixRow", prefix };
    if (normalized === dx3rdNormalizeFormulaAlias(game.i18n.localize(labelKey))) return { kind: "prefixRow", prefix };
  }

  return null;
}
/**
 * 「가산 조건부」와 토큰이 가리키는 대상이 동일하면 순환(무효).
 * @param {string} conditional
 * @param {{ kind: string, id?: string, key?: string, prefix?: string }} ref
 * @returns {boolean}
 */
function dx3rdAddConditionalConflictsWithResolvedRef(conditional, ref) {
  const c = String(conditional ?? "").trim();
  if (!c || !ref) return false;

  if (ref.kind === "ability") return c === ref.id;

  const prefixVals = Object.values(DX3RD_ABILITY_CONDITIONAL_PREFIX);
  if (prefixVals.includes(c)) {
    if (ref.kind === "prefixRow") return c === ref.prefix;
    if (ref.kind === "skill") {
      const k = ref.key;
      if (k.toLowerCase().startsWith(c.toLowerCase())) return true;
      if (c === "Know" && k === "cthulhu") return true;
    }
    return false;
  }

  if (ref.kind === "skill") return c === ref.key;
  if (ref.kind === "prefixRow") return c === ref.prefix;

  return false;
}

/**
 * `attribute==="add"` 이고 조건부가 능력/기능/접두일 때, 식이 같은 대상을 `[…]`로 참조하면 순환으로 본다.
 * @param {string} conditional
 * @param {unknown} formula
 * @returns {boolean}
 */
function dx3rdIsAddFormulaSelfReferential(conditional, formula) {
  const cond = String(conditional ?? "").trim();
  if (!cond) return false;
  for (const inner of dx3rdExtractBracketContents(formula)) {
    const ref = dx3rdResolveBracketInnerToRef(inner);
    if (ref && dx3rdAddConditionalConflictsWithResolvedRef(cond, ref)) return true;
  }
  return false;
}

/**
 * 이펙트/사이오닉 등 — 속성 보정식의 `[레벨]`에 넣을 유효 레벨 (`prepareBaseData`에서 파생된 `system.level.value`).
 * 그 외 타입은 0.
 * @param {foundry.documents.Item | null | undefined} item
 * @returns {number}
 */
function dx3rdGetEffectiveItemLevelForFormula(item) {
  if (!item) return 0;
  const t = item.type;
  if (t !== "power" && t !== "psionic") return 0;
  const lv = item.system?.level;
  if (!lv || typeof lv !== "object") return 0;
  return Math.trunc(Number(lv.value) || 0);
}

/**
 * 액터 파생 완료 후(`value` 확정) 또는 스냅샷 없을 때 [능력치] 치환용.
 * @param {foundry.documents.Actor | null | undefined} actor
 * @param {string} abilityId
 * @returns {number}
 */
function dx3rdGetActorAbilityValueFallback(actor, abilityId) {
  const id = String(abilityId ?? "").trim();
  const ab = actor?.system?.attributes?.[id];
  if (!ab || typeof ab !== "object") return 0;
  return Math.trunc(Number(ab.value) || 0);
}

/**
 * @param {foundry.documents.Actor | null | undefined} actor
 * @param {string} skillKey
 * @returns {number}
 */
function dx3rdGetActorSkillValueFallback(actor, skillKey) {
  const k = String(skillKey ?? "").trim();
  const sk = actor?.system?.attributes?.skills?.[k];
  if (!sk || typeof sk !== "object") return 0;
  return Math.trunc(Number(sk.value) || 0);
}

/**
 * `applyEmbeddedSyndromeWorksToActorAttributes` 한 바퀴 안에서 [육체]/[백병] 등이 **현재 합산 진행**을 반영하도록 하는 스냅샷.
 * @param {object} attrs `actor.system.attributes`
 * @param {Record<string, number>} synSum
 * @param {Record<string, number>} workAbSum
 * @param {Record<string, number>} itemAbSum
 * @param {Record<string, number>} skillWorkSum
 * @param {Record<string, number>} skillItemSum
 * @param {Record<string, number>} skillPrefixSum
 * @param {string[]} prefixValues
 * @returns {{ ability: (id: string) => number, skill: (key: string) => number }}
 */
function dx3rdCreateApplyEmbeddedFormulaSnapshot(
  attrs,
  synSum,
  workAbSum,
  itemAbSum,
  skillWorkSum,
  skillItemSum,
  skillPrefixSum,
  prefixValues
) {
  return {
    ability(abilityId) {
      const id = String(abilityId ?? "").trim();
      if (!DX3RD_ACTOR_ABILITY_IDS.includes(id)) return 0;
      const base =
        (Number(synSum[id]) || 0) +
        (Number(workAbSum[id]) || 0) +
        (Number(attrs[id]?.point) || 0) +
        (Number(attrs[id]?.add) || 0) +
        (Number(itemAbSum[id]) || 0);
      return Math.trunc(base);
    },
    skill(skillKey) {
      const k = String(skillKey ?? "").trim();
      if (!k) return 0;
      const sk = attrs.skills?.[k];
      if (!sk || typeof sk !== "object") return 0;
      const works = Number(skillWorkSum[k]) || 0;
      const direct = Number(skillItemSum[k]) || 0;
      let pref = 0;
      const keyLower = k.toLowerCase();
      for (const p of prefixValues) {
        const v = Number(skillPrefixSum[p]) || 0;
        if (!v) continue;
        const pLower = String(p).toLowerCase();
        if (keyLower.startsWith(pLower)) {
          pref += v;
          continue;
        }
        if (keyLower === "cthulhu" && pLower === "know") pref += v;
      }
      return Math.trunc(works + direct + pref + (Number(sk.point) || 0) + (Number(sk.add) || 0));
    }
  };
}

/**
 * `[레벨]`·능력·기능 표시명을 숫자로 치환한다. 입력 문자열은 저장 데이터에 그대로 두고 평가 시에만 사용.
 * @param {unknown} formula
 * @param {{ item?: foundry.documents.Item | null, actor?: foundry.documents.Actor | null, formulaSnap?: { ability: (id: string) => number, skill: (key: string) => number } | null }} ctx
 * @returns {string}
 */
function dx3rdSubstituteItemFormulaBracketTokens(formula, ctx) {
  const item = ctx?.item ?? null;
  const actor = ctx?.actor ?? null;
  const formulaSnap = ctx?.formulaSnap ?? null;
  const currentLevelLabel = dx3rdNormalizeFormulaAlias(game.i18n.localize("DX3rd.CommonData.Level"));
  return String(formula ?? "").replace(/\[([^\]]+)\]/g, (full, innerRaw) => {
    const normalizedInner = dx3rdNormalizeFormulaAlias(innerRaw);
    // 현재 언어의 기존 레벨 라벨은 레거시와 동일하게 가장 먼저 처리한다.
    if (normalizedInner === currentLevelLabel) return String(dx3rdGetEffectiveItemLevelForFormula(item));

    // 새로 추가된 다국어 레벨 별칭은 실제 커스텀 기능 key/name보다 뒤에서 처리해 충돌 회귀를 막는다.
    const ref = dx3rdResolveBracketInnerToRef(innerRaw);
    if (!ref && dx3rdIsFormulaLevelAlias(innerRaw)) return String(dx3rdGetEffectiveItemLevelForFormula(item));
    if (!ref) return full;
    if (ref.kind === "ability") {
      const v = formulaSnap ? formulaSnap.ability(ref.id) : dx3rdGetActorAbilityValueFallback(actor, ref.id);
      return String(v);
    }
    if (ref.kind === "skill") {
      const v = formulaSnap ? formulaSnap.skill(ref.key) : dx3rdGetActorSkillValueFallback(actor, ref.key);
      return String(v);
    }
    return full;
  });
}

/**
 * 산술 식 앞에만 붙은 `+`를 제거한다. Foundry `Roll`이 `+22+2` 형태를 실패하는 경우가 있어 `22+2`로 맞춘다.
 * @param {string} s
 * @returns {string}
 */
function dx3rdNormalizeLeadingPlusForArithmetic(s) {
  let t = String(s ?? "").trim();
  while (t.startsWith("+")) t = t.slice(1).trim();
  return t;
}

/**
 * Roll이 숫자·연산자만 있는 식을 기대 형태로 못 받을 때 평가한다(예: `22+2`, `-5+11`).
 * 허용 문자만 통과 — dice(`d`) 등은 여기서 걸러 Roll 경로로 보낸다.
 * @param {string} expr
 * @returns {number}
 */
function dx3rdEvalStrictArithmetic(expr) {
  const t = String(expr ?? "").replace(/\s+/g, "");
  if (!t) return NaN;
  if (!/^[-+*/().\d]+$/.test(t)) return NaN;
  try {
    return Function(`"use strict"; return (${t})`)();
  } catch {
    return NaN;
  }
}

/**
 * 본문 뒤쪽 `<= N` / `>= N` 만 분리(사후 클램프). ATTRIBUTE-FORMULA-RULES.md §5.
 * @param {string} s 토큰 치환까지 끝낸 문자열
 * @returns {{ main: string, clamp: null | { op: "<=" | ">=", bound: number } }}
 */
function dx3rdSplitItemFormulaTrailingInequality(s) {
  const t = String(s ?? "").trim();
  const m = t.match(/^(.*?)(<=|>=)\s*([-+]?\d+(?:\.\d+)?)\s*$/);
  if (!m) return { main: t, clamp: null };
  const main = m[1].trim();
  const op = m[2];
  const bound = Number(m[3]);
  if (main === "" || !Number.isFinite(bound)) return { main: t, clamp: null };
  return { main, clamp: { op, bound } };
}

/**
 * @param {number} v
 * @param {null | { op: string, bound: number }} clamp
 * @returns {number}
 */
function dx3rdApplyInequalityClamp(v, clamp) {
  if (clamp == null || !Number.isFinite(v)) return v;
  const b = clamp.bound;
  if (!Number.isFinite(b)) return v;
  if (clamp.op === "<=") return Math.min(v, b);
  if (clamp.op === ">=") return Math.max(v, b);
  return v;
}

/**
 * `[…]` 치환이 끝난 문자열을 하나의 수로 평가한다(선행 `+`·끝부등호·Roll).
 * @param {Actor | null | undefined} actor
 * @param {foundry.documents.Item | null | undefined} item
 * @param {string} substituted
 * @returns {number}
 */
function dx3rdEvaluateSubstitutedItemFormula(actor, item, substituted) {
  const raw = String(substituted ?? "").trim();
  if (!raw) return 0;
  const { main, clamp } = dx3rdSplitItemFormulaTrailingInequality(raw);
  const work = dx3rdNormalizeLeadingPlusForArithmetic(main);
  if (!work) return 0;
  let v;
  const n = Number(work);
  if (Number.isFinite(n)) v = n;
  else {
    const rollData =
      typeof actor?.getRollData === "function"
        ? actor.getRollData()
        : {
            actor: actor?.system ?? {},
            system: actor?.system ?? {},
            item: item?.system ?? {}
          };
    rollData.actor ??= actor?.system ?? {};
    rollData.system ??= actor?.system ?? {};
    rollData.item ??= item?.system ?? {};
    let rolled = NaN;
    try {
      const r = Roll.create(work, rollData);
      const evaluated = typeof r.evaluateSync === "function" ? r.evaluateSync() : r.evaluate();
      rolled = Number(evaluated?.total);
    } catch (_e) {
      rolled = NaN;
    }
    if (Number.isFinite(rolled)) v = rolled;
    else {
      const ar = dx3rdEvalStrictArithmetic(work);
      v = Number.isFinite(ar) ? ar : NaN;
    }
    if (!Number.isFinite(v)) return 0;
  }
  if (!Number.isFinite(v)) return 0;
  v = dx3rdApplyInequalityClamp(v, clamp);
  if (!Number.isFinite(v)) return 0;
  return Math.trunc(v);
}

/**
 * 아이템 속성 보정 행(`system.attributes`) 중 `attribute==="add"` 수식을 평가한다.
 * - 숫자만 있으면 그대로 사용
 * - 그 외는 Roll 평가를 시도하고 실패 시 0
 * @param {Actor} actor
 * @param {foundry.documents.Item} item
 * @param {string} formula
 * @param {{ attribute?: string, conditional?: string, formulaSnap?: { ability: (id: string) => number, skill: (key: string) => number } }} [rowCtx] `add` 행이면 조건부·자기 참조 검사에 사용
 * @returns {number}
 */
function evalItemAddFormula(actor, item, formula, rowCtx) {
  if (rowCtx && String(rowCtx.attribute ?? "").trim() === "add") {
    const cond = String(rowCtx.conditional ?? "").trim();
    if (cond && dx3rdIsAddFormulaSelfReferential(cond, formula)) return 0;
  }
  let f = String(formula ?? "").trim();
  if (!f) return 0;
  f = dx3rdSubstituteItemFormulaBracketTokens(f, {
    actor,
    item,
    formulaSnap: rowCtx?.formulaSnap ?? null
  }).trim();
  if (!f) return 0;
  return dx3rdEvaluateSubstitutedItemFormula(actor, item, f);
}

/** Applied 생성 시 1회 굴려 고정할 자기 효과 수치. */
const DX3RD_SELF_ROLL_SNAPSHOT_ATTRIBUTES = new Set([
  "modify",
  "hpMax",
  "initiative",
  "battleMove",
  "fullMove",
  "saving",
  "stock",
  "spellModify",
  "penetrate",
  "armor",
  "guard",
  "reduce"
]);

const DX3RD_SELF_ROLL_SNAPSHOT_LABEL_KEYS = Object.freeze({
  modify: "DX3rd.Attributes.Modify",
  hpMax: "DX3rd.Attributes.HpMax",
  initiative: "DX3rd.Attributes.Initiative",
  battleMove: "DX3rd.BattleMove",
  fullMove: "DX3rd.FullMove",
  saving: "DX3rd.Attributes.Saving",
  stock: "DX3rd.Attributes.Stock",
  spellModify: "DX3rd.Attributes.SpellModify",
  penetrate: "DX3rd.Attributes.Penetrate",
  armor: "DX3rd.Attributes.Armor",
  guard: "DX3rd.Attributes.Guard",
  reduce: "DX3rd.Attributes.Reduce"
});

const DX3RD_SELF_ROLL_SNAPSHOT_SUFFIX = "::dx3rd-self-roll";
const DX3RD_COMBO_SELF_ROLL_SNAPSHOT_SUFFIX = "::dx3rd-combo-self-roll";
const DX3RD_SELF_ROLL_SNAPSHOT_INFLIGHT = new Map();
const DX3RD_COMBO_SELF_ROLL_SNAPSHOT_BATCHES = new Map();
const DX3RD_TRANSIENT_STATE_TTL_MS = 180_000;

function dx3rdMainCombatScopeForActor(actor) {
  const combat = game.combat ?? null;
  if (!combat?.started || !actor) return { combatId: "", initiativeEpoch: null, round: null };
  if (String(combat.getFlag?.("dx3rd-fvtt", "phase") ?? "") !== "main") {
    return { combatId: "", initiativeEpoch: null, round: null };
  }
  const actorUuid = String(actor?.uuid ?? "").trim();
  const actorId = String(actor?.id ?? "").trim();
  const represented = (combat.combatants ?? []).some((c) => {
    const a = c?.actor;
    if (!a) return false;
    if (actorUuid && String(a.uuid ?? "") === actorUuid) return true;
    return !!actorId && String(a.id ?? "") === actorId;
  });
  if (!represented) return { combatId: "", initiativeEpoch: null, round: null };
  return {
    combatId: String(combat.id ?? ""),
    initiativeEpoch: Math.max(0, Math.trunc(Number(combat.getFlag?.("dx3rd-fvtt", "initiativeEpoch") ?? 0) || 0)),
    round: Math.max(0, Math.trunc(Number(combat.round) || 0))
  };
}

function dx3rdIsComboSelfBatchScopeCurrent(batch) {
  const combatId = String(batch?.combatId ?? "").trim();
  if (!combatId) return true;
  const combat = game.combats?.get?.(combatId) ?? null;
  if (!combat?.started) return false;
  if (String(combat.getFlag?.("dx3rd-fvtt", "phase") ?? "") !== "main") return false;
  const currentEpoch = Math.max(0, Math.trunc(Number(combat.getFlag?.("dx3rd-fvtt", "initiativeEpoch") ?? 0) || 0));
  return currentEpoch === Math.trunc(Number(batch?.initiativeEpoch) || 0);
}

function dx3rdTouchComboSelfBatch(key, batch) {
  if (!batch) return;
  if (batch.expiryTimer) clearTimeout(batch.expiryTimer);
  batch.lastActivityAt = Date.now();
  batch.expiryTimer = setTimeout(() => {
    const current = DX3RD_COMBO_SELF_ROLL_SNAPSHOT_BATCHES.get(key);
    if (current !== batch) return;
    const elapsed = Date.now() - Number(batch.lastActivityAt ?? 0);
    if (elapsed < DX3RD_TRANSIENT_STATE_TTL_MS) {
      dx3rdTouchComboSelfBatch(key, batch);
      return;
    }
    DX3RD_COMBO_SELF_ROLL_SNAPSHOT_BATCHES.delete(key);
  }, DX3RD_TRANSIENT_STATE_TTL_MS);
}

function dx3rdDeleteComboSelfBatch(key) {
  const batch = DX3RD_COMBO_SELF_ROLL_SNAPSHOT_BATCHES.get(key) ?? null;
  if (batch?.expiryTimer) clearTimeout(batch.expiryTimer);
  return DX3RD_COMBO_SELF_ROLL_SNAPSHOT_BATCHES.delete(key);
}

function dx3rdClearComboSelfRollSnapshotBatchesForCombat(combatOrId) {
  const combatId = String(combatOrId?.id ?? combatOrId ?? "").trim();
  if (!combatId) return;
  for (const [key, batch] of DX3RD_COMBO_SELF_ROLL_SNAPSHOT_BATCHES) {
    if (String(batch?.combatId ?? "") === combatId) dx3rdDeleteComboSelfBatch(key);
  }
}

/** @param {foundry.documents.Item} item */
function dx3rdSelfRollSnapshotSourceId(item) {
  const id = String(item?.id ?? "").trim();
  return id ? `${id}${DX3RD_SELF_ROLL_SNAPSHOT_SUFFIX}` : "";
}

/** 콤보 사용 중 자기 Roll-on-Apply 스냅샷을 한 Applied로 묶기 위한 배치. */
function dx3rdBeginComboSelfRollSnapshotBatch(comboItem, runTiming = "") {
  if (!comboItem || comboItem.type !== "combo" || !comboItem.actor?.id) return "";
  const now = Date.now();
  const scope = dx3rdMainCombatScopeForActor(comboItem.actor);
  const sourceIds = new Set([String(comboItem.id)]);
  const C = window.DX3rdComboUtils;
  if (typeof C?.getComboMemberPowerIds === "function") {
    for (const id of C.getComboMemberPowerIds(comboItem) ?? []) {
      if (id) sourceIds.add(String(id));
    }
  }
  const token = foundry.utils.randomID();
  DX3RD_COMBO_SELF_ROLL_SNAPSHOT_BATCHES.set(token, {
    token,
    comboItem,
    actorId: String(comboItem.actor.id),
    runTiming: String(runTiming ?? "").trim(),
    sourceIds,
    entries: new Map(),
    combatId: scope.combatId,
    initiativeEpoch: scope.initiativeEpoch,
    round: scope.round,
    createdAt: now,
    lastActivityAt: now,
    expiryTimer: null
  });
  dx3rdTouchComboSelfBatch(token, DX3RD_COMBO_SELF_ROLL_SNAPSHOT_BATCHES.get(token));
  return token;
}

function dx3rdGetComboSelfRollSnapshotBatch(item, token = "") {
  const key = String(token ?? "").trim();
  if (!key) return null;
  const batch = DX3RD_COMBO_SELF_ROLL_SNAPSHOT_BATCHES.get(key) ?? null;
  if (!batch) return null;
  const itemId = String(item?.id ?? "").trim();
  const actorId = String(item?.actor?.id ?? "").trim();
  if (!itemId || !actorId) return null;
  if (batch.actorId !== actorId || !batch.sourceIds.has(itemId)) return null;
  if (!dx3rdIsComboSelfBatchScopeCurrent(batch)) {
    dx3rdDeleteComboSelfBatch(key);
    return null;
  }
  dx3rdTouchComboSelfBatch(key, batch);
  return batch;
}

/** 예외/취소 시 아직 flush하지 않은 콤보 자기 스냅샷 배치를 즉시 폐기한다. */
function dx3rdCancelComboSelfRollSnapshotBatch(token) {
  const key = String(token ?? "").trim();
  if (!key) return false;
  return dx3rdDeleteComboSelfBatch(key);
}

/** 같은 콤보·같은 해제 타이밍의 자기 Roll-on-Apply를 Applied 하나로 만든다. */
async function dx3rdFlushComboSelfRollSnapshotBatch(token) {
  const key = String(token ?? "").trim();
  const batch = key ? DX3RD_COMBO_SELF_ROLL_SNAPSHOT_BATCHES.get(key) : null;
  if (!batch) return false;
  if (!dx3rdIsComboSelfBatchScopeCurrent(batch)) {
    dx3rdDeleteComboSelfBatch(key);
    return false;
  }
  dx3rdDeleteComboSelfBatch(key);

  const comboItem = batch.comboItem?.actor?.items?.get?.(batch.comboItem.id) ?? batch.comboItem;
  const actor = comboItem?.actor ?? null;
  if (!comboItem || comboItem.type !== "combo" || !actor) return false;

  const groups = new Map();
  const oldIds = new Set();
  const comboPrefix = `${comboItem.id}${DX3RD_COMBO_SELF_ROLL_SNAPSHOT_SUFFIX}::${batch.runTiming || "any"}::`;
  for (const it of actor.items ?? []) {
    if (it.type !== "applied") continue;
    const sid = String(it.system?.sourceItemId ?? "").trim();
    if (sid.startsWith(comboPrefix)) oldIds.add(it.id);
  }

  for (const entry of batch.entries.values()) {
    const source = actor.items?.get?.(entry.itemId) ?? entry.item;
    if (!source || source.system?.active?.state !== true) continue;
    const disable = String(source.system?.disable ?? "").trim();
    if (!disable) continue;
    const rt =
      typeof window.DX3rdItemUtils?.itemEffectRunTimingForRules === "function"
        ? window.DX3rdItemUtils.itemEffectRunTimingForRules(source)
        : String(source.system?.runTiming ?? "").trim();
    if (batch.runTiming && rt !== batch.runTiming) continue;

    const resolved = await dx3rdResolveSelfRollSnapshotRows(actor, source);
    if (!resolved.rows.length) continue;
    for (const id of dx3rdFindSelfRollSnapshotAppliedIds(actor, source)) oldIds.add(id);

    let group = groups.get(disable);
    if (!group) {
      group = { disable, attributes: [], notices: [], descriptions: [], sourceIds: [] };
      groups.set(disable, group);
    }
    group.attributes.push(...resolved.rows);
    group.notices.push(...resolved.notices);
    group.sourceIds.push(String(source.id));
    const desc = typeof source.system?.description === "string" ? source.system.description.trim() : "";
    if (desc && !group.descriptions.includes(desc)) group.descriptions.push(desc);
  }

  if (!groups.size) {
    if (oldIds.size) {
      const requestRemove = window.DX3rdTargetApplied?.requestRemoveAppliedItemsFromActor;
      if (typeof requestRemove === "function") await requestRemove(actor, [...oldIds]);
      else if (actor.canUserModify?.(game.user, "update") === true) await actor.deleteEmbeddedDocuments("Item", [...oldIds]);
    }
    return false;
  }

  const created = [];
  for (const group of groups.values()) {
    const merged = dx3rdMergeComboSelfRollSnapshotGroup(group.attributes, group.notices);
    const data = {
      type: "applied",
      name: String(comboItem.name ?? "").trim(),
      img: String(comboItem.img ?? "").trim() || "icons/svg/aura.svg",
      flags: {
        "dx3rd-fvtt": {
          comboSelfRollSnapshot: true,
          comboItemId: String(comboItem.id),
          sourceItemIds: group.sourceIds
        }
      },
      system: {
        description: group.descriptions.join("\n<hr>\n"),
        count: "-",
        active: { state: true },
        targetApplied: { disable: group.disable },
        attributes: merged.attributes,
        sourceItemId: `${comboPrefix}${group.disable}`,
        sourceActorId: actor.id ?? null
      }
    };
    created.push({ data, notices: merged.notices });
  }

  try {
    const requestApply = window.DX3rdTargetApplied?.requestApplyAppliedItemToTargetActor;
    let anyApplied = false;
    for (let i = 0; i < created.length; i += 1) {
      const row = created[i];
      let applied = false;
      if (typeof requestApply === "function") {
        applied = await requestApply(actor, row.data, { deleteItemIds: i === 0 ? [...oldIds] : [] });
      } else if (actor.canUserModify?.(game.user, "update") === true) {
        if (i === 0 && oldIds.size) await actor.deleteEmbeddedDocuments("Item", [...oldIds]);
        await actor.createEmbeddedDocuments("Item", [row.data]);
        applied = true;
      }
      if (!applied) continue;
      anyApplied = true;
      await dx3rdPostSelfRollSnapshotChat(actor, row.notices, { groupName: comboItem.name });
    }
    return anyApplied;
  } catch (e) {
    console.warn("dx3rd-fvtt | combo self roll snapshot merge failed", e);
    return false;
  }
}

/** 일반 D10 표기를 Foundry Roll이 안정적으로 해석하는 소문자 `d` 표기로 맞춘다. */
function dx3rdNormalizeItemDiceNotation(formula) {
  return String(formula ?? "")
    .normalize("NFKC")
    .replace(/([0-9)])\s*[dD]\s*(\d+)/g, "$1d$2");
}

function dx3rdCombineResolvedDiceFormulaDisplay(formulas) {
  const list = (Array.isArray(formulas) ? formulas : [])
    .map((x) => String(x ?? "").trim().replace(/^\+\s*/, ""))
    .filter(Boolean);
  if (!list.length) return "";

  const dice = new Map();
  let constant = 0;
  let simple = true;
  for (const formula of list) {
    const work = dx3rdNormalizeItemDiceNotation(formula).replace(/\s+/g, "");
    if (!work) continue;
    let pos = 0;
    const re = /([+-]?)(?:(\d*)d(\d+)|(\d+))/gi;
    for (const match of work.matchAll(re)) {
      if (match.index !== pos) {
        simple = false;
        break;
      }
      pos = match.index + match[0].length;
      const sign = match[1] === "-" ? -1 : 1;
      if (match[3]) {
        const count = match[2] ? Number(match[2]) : 1;
        const faces = Number(match[3]);
        if (!Number.isFinite(count) || !Number.isFinite(faces)) {
          simple = false;
          break;
        }
        dice.set(faces, (dice.get(faces) || 0) + sign * count);
      } else {
        const n = Number(match[4]);
        if (!Number.isFinite(n)) {
          simple = false;
          break;
        }
        constant += sign * n;
      }
    }
    if (!simple || pos !== work.length) {
      simple = false;
      break;
    }
  }

  if (!simple) return list.map((x) => `(${x})`).join("+");
  const parts = [];
  for (const [faces, count] of dice.entries()) {
    if (!count) continue;
    const abs = Math.abs(count);
    const term = `${abs}d${faces}`;
    if (!parts.length) parts.push(count < 0 ? `-${term}` : term);
    else parts.push(count < 0 ? `-${term}` : `+${term}`);
  }
  if (constant || !parts.length) {
    if (!parts.length) parts.push(String(constant));
    else parts.push(constant < 0 ? String(constant) : `+${constant}`);
  }
  return parts.join("");
}

function dx3rdMergeComboSelfRollSnapshotGroup(attributes, notices) {
  const attrs = Array.isArray(attributes) ? attributes : [];
  const notes = Array.isArray(notices) ? notices : [];
  const merged = new Map();

  for (let i = 0; i < attrs.length; i += 1) {
    const row = attrs[i];
    const notice = notes[i] ?? {};
    const attr = String(row?.attribute ?? notice?.attribute ?? "").trim();
    const timing = String(row?.timing ?? "").trim();
    const conditional = String(row?.conditional ?? "").trim();
    const key = `${attr}\u0000${timing}\u0000${conditional}`;
    let entry = merged.get(key);
    if (!entry) {
      entry = {
        row: foundry.utils.duplicate(row),
        attribute: attr,
        value: 0,
        formulas: []
      };
      merged.set(key, entry);
    }
    entry.value += Math.trunc(Number(notice?.value ?? row?.formula) || 0);
    const formula = String(notice?.resolvedFormula ?? notice?.formula ?? "").trim();
    if (formula) entry.formulas.push(formula);
  }

  const outAttributes = [];
  const outNotices = [];
  for (const entry of merged.values()) {
    entry.row.formula = String(entry.value);
    outAttributes.push(entry.row);
    outNotices.push({
      attribute: entry.attribute,
      value: entry.value,
      resolvedFormula: dx3rdCombineResolvedDiceFormulaDisplay(entry.formulas)
    });
  }
  return { attributes: outAttributes, notices: outNotices };
}

/** 기존 [] 토큰 치환 뒤 실제 DiceTerm이 포함된 수식인지 확인한다. Roll은 생성만 하고 굴리지는 않는다. */
function dx3rdItemFormulaHasDiceTerm(actor, item, formula, formulaSnap = null) {
  let f = String(formula ?? "").trim();
  if (!f) return false;
  f = dx3rdSubstituteItemFormulaBracketTokens(f, { actor, item, formulaSnap }).trim();
  if (!f) return false;
  const { main } = dx3rdSplitItemFormulaTrailingInequality(f);
  const work = dx3rdNormalizeItemDiceNotation(dx3rdNormalizeLeadingPlusForArithmetic(main));
  if (!work) return false;
  const rollData =
    typeof actor?.getRollData === "function"
      ? actor.getRollData()
      : { actor: actor?.system ?? {}, system: actor?.system ?? {}, item: item?.system ?? {} };
  rollData.actor ??= actor?.system ?? {};
  rollData.system ??= actor?.system ?? {};
  rollData.item ??= item?.system ?? {};
  try {
    const r = Roll.create(work, rollData);
    return Array.isArray(r?.dice) && r.dice.length > 0;
  } catch (_e) {
    return false;
  }
}

/** Roll-on-Apply 주사위식을 비동기로 1회 평가한다. 실패를 0으로 위장하지 않는다. */
async function dx3rdEvaluateItemDiceFormulaOnce(actor, item, formula, formulaSnap = null) {
  let f = String(formula ?? "").trim();
  if (!f) return null;
  f = dx3rdSubstituteItemFormulaBracketTokens(f, { actor, item, formulaSnap }).trim();
  if (!f) return null;
  const { main, clamp } = dx3rdSplitItemFormulaTrailingInequality(f);
  const work = dx3rdNormalizeItemDiceNotation(dx3rdNormalizeLeadingPlusForArithmetic(main));
  if (!work) return null;

  const rollData =
    typeof actor?.getRollData === "function"
      ? actor.getRollData()
      : { actor: actor?.system ?? {}, system: actor?.system ?? {}, item: item?.system ?? {} };
  rollData.actor ??= actor?.system ?? {};
  rollData.system ??= actor?.system ?? {};
  rollData.item ??= item?.system ?? {};

  try {
    const roll = Roll.create(work, rollData);
    const evaluated = await roll.evaluate({ allowInteractive: false });
    let value = Number(evaluated?.total);
    if (!Number.isFinite(value)) return null;
    value = dx3rdApplyInequalityClamp(value, clamp);
    return Number.isFinite(value) ? Math.trunc(value) : null;
  } catch (e) {
    console.warn("dx3rd-fvtt | roll-on-apply formula evaluation failed", {
      item: item?.name ?? item?.id ?? "",
      formula: String(formula ?? ""),
      resolvedFormula: work,
      error: e
    });
    return null;
  }
}

/** 자기 효과 행 중 Roll-on-Apply 대상 수치의 실제 주사위식만 1회 굴려 숫자 행으로 만든다. */
async function dx3rdResolveSelfRollSnapshotRows(actor, item) {
  const rows = Array.isArray(item?.system?.attributes) ? item.system.attributes : [];
  if (!actor || !item || !rows.length) return { rows: [], notices: [] };
  const snap = dx3rdBuildFormulaSnapshotFromActorDocument(actor);
  const out = [];
  const notices = [];
  for (const row of rows) {
    const attr = String(row?.attribute ?? "").trim();
    if (!DX3RD_SELF_ROLL_SNAPSHOT_ATTRIBUTES.has(attr)) continue;
    if (!dx3rdItemFormulaHasDiceTerm(actor, item, row?.formula, snap)) continue;
    const r = foundry.utils.duplicate(row);
    const sourceFormula = String(r.formula ?? "").trim();
    const substitutedFormula = dx3rdSubstituteItemFormulaBracketTokens(sourceFormula, {
      actor,
      item,
      formulaSnap: snap
    }).trim();
    const { main: displayMain } = dx3rdSplitItemFormulaTrailingInequality(substitutedFormula);
    const resolvedFormula = dx3rdNormalizeItemDiceNotation(
      dx3rdNormalizeLeadingPlusForArithmetic(displayMain)
    ).trim();
    const n = await dx3rdEvaluateItemDiceFormulaOnce(actor, item, sourceFormula, snap);
    if (!Number.isFinite(n)) continue;
    const value = Math.trunc(n);
    r.formula = String(value);
    out.push(r);
    const sourceType = String(item.type ?? "").trim();
    const sourceLevel =
      sourceType === "power" || sourceType === "psionic"
        ? dx3rdGetEffectiveItemLevelForFormula(item)
        : null;
    notices.push({
      attribute: attr,
      value,
      formula: sourceFormula,
      resolvedFormula,
      sourceItemName: String(item.name ?? "").trim(),
      sourceItemLevel: sourceLevel
    });
  }
  return { rows: out, notices };
}

/** Roll-on-Apply 확정값을 HP 수정 알림과 같은 시스템 채팅 형식으로 출력한다. */
async function dx3rdPostSelfRollSnapshotChat(actor, notices, options = {}) {
  if (!actor || !Array.isArray(notices) || !notices.length) return;
  if (typeof window.DX3rdSystemChat?.post !== "function") return;
  const esc = (value) => foundry.utils.escapeHTML(String(value ?? ""));
  const groupName = String(options?.groupName ?? "").trim();
  const sourceNames = [...new Set(
    notices
      .map((notice) => String(notice?.sourceItemName ?? "").trim())
      .filter(Boolean)
  )];
  const headingItemName = groupName || (sourceNames.length === 1 ? sourceNames[0] : "");
  const heading = headingItemName
    ? `${esc(actor.name ?? "")} 《${esc(headingItemName)}》`
    : esc(actor.name ?? "");
  const lines = [heading];
  for (const notice of notices) {
    const attr = String(notice?.attribute ?? "").trim();
    const labelKey = DX3RD_SELF_ROLL_SNAPSHOT_LABEL_KEYS[attr];
    const label = labelKey ? game.i18n.localize(labelKey) : attr;
    const value = Math.trunc(Number(notice?.value) || 0);
    const signed = value >= 0 ? `+${value}` : String(value);
    const formula = String(notice?.resolvedFormula ?? notice?.formula ?? "")
      .trim()
      .replace(/^\+\s*/, "");
    const formulaSuffix = formula ? `(${esc(formula)})` : "";
    const sourceName = String(notice?.sourceItemName ?? "").trim();
    const sourcePrefix = !headingItemName && sourceName ? `《${esc(sourceName)}》: ` : "";
    lines.push(`・${sourcePrefix}${esc(label)} ${esc(signed)}${formulaSuffix}`);
  }
  try {
    await window.DX3rdSystemChat.post(lines.join("\n"), { actor });
  } catch (e) {
    console.warn("dx3rd-fvtt | roll-on-apply system chat failed", e);
  }
}

/** @returns {string[]} */
function dx3rdFindSelfRollSnapshotAppliedIds(actor, item) {
  const sid = dx3rdSelfRollSnapshotSourceId(item);
  if (!actor || !sid) return [];
  const ids = [];
  for (const it of actor.items ?? []) {
    if (it.type !== "applied") continue;
    if (String(it.system?.sourceItemId ?? "").trim() === sid) {
      ids.push(it.id);
      continue;
    }
    const sourceIds = it.flags?.["dx3rd-fvtt"]?.sourceItemIds;
    if (Array.isArray(sourceIds) && sourceIds.map(String).includes(String(item.id))) ids.push(it.id);
  }
  return ids;
}

function dx3rdHasSelfRollSnapshotApplied(actor, item) {
  return dx3rdFindSelfRollSnapshotAppliedIds(actor, item).length > 0;
}

/** 원본 아이템이 활성 중일 때는 스냅샷으로 옮긴 주사위 행을 원본에서 중복 합산하지 않는다. */
function dx3rdShouldSkipSourceRollSnapshotRow(actor, item, row) {
  if (!actor || !item || item.type === "applied") return false;
  const attr = String(row?.attribute ?? "").trim();
  if (!DX3RD_SELF_ROLL_SNAPSHOT_ATTRIBUTES.has(attr)) return false;
  if (!dx3rdHasSelfRollSnapshotApplied(actor, item)) return false;
  const snap = dx3rdBuildFormulaSnapshotFromActorDocument(actor);
  return dx3rdItemFormulaHasDiceTerm(actor, item, row?.formula, snap);
}

async function dx3rdRemoveSelfRollSnapshotApplied(item) {
  const actor = item?.actor;
  if (!actor) return false;
  const ids = dx3rdFindSelfRollSnapshotAppliedIds(actor, item);
  if (!ids.length) return false;
  try {
    const requestRemove = window.DX3rdTargetApplied?.requestRemoveAppliedItemsFromActor;
    if (typeof requestRemove === "function") return await requestRemove(actor, ids);
    if (actor.canUserModify?.(game.user, "update") !== true) return false;
    await actor.deleteEmbeddedDocuments("Item", ids);
    return true;
  } catch (e) {
    console.warn("dx3rd-fvtt | self roll snapshot remove failed", e);
    return false;
  }
}

/**
 * 활성화된 아이템의 자기 효과 중 Roll-on-Apply 대상 수치의 주사위식을 Applied로 스냅샷한다.
 * Applied 해제 타이밍은 원본 아이템의 system.disable을 그대로 사용한다.
 */
async function dx3rdRefreshSelfRollSnapshotApplied(item, options = {}) {
  const actor = item?.actor;
  if (item?.type === "applied") return false;
  if (!actor || !item?.id) return false;
  const comboBatch = dx3rdGetComboSelfRollSnapshotBatch(item, options.comboBatchToken);
  if (comboBatch) {
    comboBatch.entries.set(String(item.id), { itemId: String(item.id), item });
    dx3rdTouchComboSelfBatch(comboBatch.token, comboBatch);
    return true;
  }
  const key = String(item.uuid ?? `${actor.id}:${item.id}`);
  const pending = DX3RD_SELF_ROLL_SNAPSHOT_INFLIGHT.get(key);
  if (pending) return pending;

  const task = (async () => {
    const oldIds = dx3rdFindSelfRollSnapshotAppliedIds(actor, item);
    const disable = String(item.system?.disable ?? "").trim();
    const resolved = disable
      ? await dx3rdResolveSelfRollSnapshotRows(actor, item)
      : { rows: [], notices: [] };
    const rows = resolved.rows;
    const notices = resolved.notices;
    if (!disable || !rows.length || item.system?.active?.state !== true) {
      if (oldIds.length) {
        const requestRemove = window.DX3rdTargetApplied?.requestRemoveAppliedItemsFromActor;
        if (typeof requestRemove === "function") await requestRemove(actor, oldIds);
        else if (actor.canUserModify?.(game.user, "update") === true) await actor.deleteEmbeddedDocuments("Item", oldIds);
      }
      return false;
    }

    const data = {
      type: "applied",
      name: String(item.name ?? "").trim(),
      img: String(item.img ?? "").trim() || "icons/svg/aura.svg",
      system: {
        description: typeof item.system?.description === "string" ? item.system.description : "",
        count: "-",
        active: { state: true },
        targetApplied: { disable },
        attributes: rows,
        sourceItemId: dx3rdSelfRollSnapshotSourceId(item),
        sourceActorId: actor.id ?? null
      }
    };
    try {
      const requestApply = window.DX3rdTargetApplied?.requestApplyAppliedItemToTargetActor;
      let applied = false;
      if (typeof requestApply === "function") {
        applied = await requestApply(actor, data, { deleteItemIds: oldIds });
      } else if (actor.canUserModify?.(game.user, "update") === true) {
        if (oldIds.length) await actor.deleteEmbeddedDocuments("Item", oldIds);
        await actor.createEmbeddedDocuments("Item", [data]);
        applied = true;
      }
      if (!applied) return false;
      await dx3rdPostSelfRollSnapshotChat(actor, notices);
      return true;
    } catch (e) {
      console.warn("dx3rd-fvtt | self roll snapshot create failed", e);
      return false;
    }
  })().finally(() => DX3RD_SELF_ROLL_SNAPSHOT_INFLIGHT.delete(key));

  DX3RD_SELF_ROLL_SNAPSHOT_INFLIGHT.set(key, task);
  return task;
}

/**
 * 액터 문서(`system.attributes`)만으로 [능력]/[기능] 치환 값을 구한다. `value`가 있으면 우선, 없으면 구성 합.
 * 대상 applied 전달 등 `prepareDerivedData` 직전 호출에 대비.
 * @param {foundry.documents.Actor | null | undefined} actor
 * @returns {{ ability: (id: string) => number, skill: (key: string) => number } | null}
 */
function dx3rdBuildFormulaSnapshotFromActorDocument(actor) {
  const attrs = actor?.system?.attributes;
  if (!attrs || typeof attrs !== "object") return null;
  return {
    ability(abilityId) {
      const id = String(abilityId ?? "").trim();
      if (!DX3RD_ACTOR_ABILITY_IDS.includes(id)) return 0;
      const ab = attrs[id];
      if (!ab || typeof ab !== "object") return 0;
      if (ab.value !== undefined && ab.value !== null && String(ab.value).trim() !== "") {
        const v0 = Number(ab.value);
        if (Number.isFinite(v0)) return Math.trunc(v0);
      }
      return Math.trunc(
        (Number(ab.syndrome) || 0) +
          (Number(ab.works) || 0) +
          (Number(ab.item) || 0) +
          (Number(ab.point) || 0) +
          (Number(ab.add) || 0)
      );
    },
    skill(skillKey) {
      const k = String(skillKey ?? "").trim();
      const sk = attrs.skills?.[k];
      if (!sk || typeof sk !== "object") return 0;
      if (sk.value !== undefined && sk.value !== null && String(sk.value).trim() !== "") {
        const v0 = Number(sk.value);
        if (Number.isFinite(v0)) return Math.trunc(v0);
      }
      return Math.trunc(
        (Number(sk.works) || 0) +
          (Number(sk.item) || 0) +
          (Number(sk.point) || 0) +
          (Number(sk.add) || 0)
      );
    }
  };
}

/**
 * 대상에게 `applied` 임베디드 생성 시 — `targetApplied.attributes` 행의 `formula`를 수치 문자열로 바꾼다.
 * `[레벨]`은 **소스 아이템** 유효 레벨, `[육체]`·`[사격]` 등 **대괄호 토큰은 아이템 소유(사용) 액터** 기준(공격자의 기능값 등). 소스 액터가 없을 때만 대상 액터로 폴백.
 * @param {foundry.documents.Actor} targetActor 소스 액터가 없을 때 치환용 폴백
 * @param {foundry.documents.Item} sourceItem
 * @param {object[]} rows
 * @returns {object[]}
 */
function dx3rdResolveTargetAppliedAttributeFormulas(targetActor, sourceItem, rows) {
  const raw = Array.isArray(rows) ? rows : [];
  const sourceActor = sourceItem?.actor ?? null;
  const actorForTokens = sourceActor ?? targetActor;
  const snap = dx3rdBuildFormulaSnapshotFromActorDocument(actorForTokens);
  const out = [];
  for (const row of raw) {
    const r = foundry.utils.duplicate(row);
    const formulaRaw = String(r.formula ?? "").trim();
    if (!formulaRaw) {
      out.push(r);
      continue;
    }
    const attr = String(r.attribute ?? "").trim();
    const cond = String(r.conditional ?? "").trim();
    const n = evalItemAddFormula(actorForTokens, sourceItem, formulaRaw, {
      attribute: attr,
      conditional: cond,
      formulaSnap: snap
    });
    r.formula = String(Math.trunc(Number(n) || 0));
    out.push(r);
  }
  return out;
}

/**
 * 신드롬 아이템들의 능력치 `value`를 `synSum`에 누적한다.
 * @param {object[]} items
 * @param {Record<string, number>} synSum
 */
function addSyndromeItemAbilityValuesToSum(items, synSum) {
  for (const item of items) {
    const ia = item.system?.attributes;
    if (!ia || typeof ia !== "object") continue;
    for (const id of DX3RD_ACTOR_ABILITY_IDS) {
      synSum[id] += Number(ia[id]?.value) || 0;
    }
  }
}

/**
 * 액터의 임베디드 신드롬만, 브리드 규칙에 따라 능력치 합을 구한다.
 * 퓨어(1개): 합산 후 2배 · 크로스(2개): 합산 · 트라이(3개): 정렬상 1·2번째만 합산(3번째 열 제외).
 * @param {Actor} actor
 * @returns {Record<string, number>}
 */
function getSyndromeAbilitySumByBreed(actor) {
  const synSum = Object.fromEntries(DX3RD_ACTOR_ABILITY_IDS.map((id) => [id, 0]));
  const syndromes = actor.items
    .filter((i) => i.type === "syndrome")
    .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
  const n = syndromes.length;
  if (n === 0) return synSum;
  if (n === 1) {
    addSyndromeItemAbilityValuesToSum(syndromes, synSum);
    for (const id of DX3RD_ACTOR_ABILITY_IDS) synSum[id] *= 2;
    return synSum;
  }
  if (n === 2) {
    addSyndromeItemAbilityValuesToSum(syndromes, synSum);
    return synSum;
  }
  // 트라이 브리드: 3번째(정렬 기준 인덱스 2) 신드롬은 능력치에 반영하지 않음
  addSyndromeItemAbilityValuesToSum(syndromes.slice(0, 2), synSum);
  return synSum;
}

/**
 * 캐릭터가 탑승(장착) 중인 비클 아이템 하나. `system.equipment`·미파괴·정렬 순.
 * @param {Actor} actor
 * @returns {foundry.documents.Item | null}
 */
function getActorEquippedVehicle(actor) {
  if (actor.type !== "character") return null;
  const list = actor.items.filter(
    (i) =>
      i.type === "vehicle" &&
      i.system?.equipment === true &&
      i.system?.broken !== true
  );
  if (!list.length) return null;
  list.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
  return list[0];
}

/**
 * 장착 비클 1대(정렬 순 첫 번째). 캐릭터/NPC 공통 — 장갑 합산 등에서 사용.
 * @param {Actor} actor
 * @returns {foundry.documents.Item | null}
 */
function getActorEquippedVehicleAny(actor) {
  if (!actor?.items) return null;
  const list = actor.items.filter(
    (i) =>
      i.type === "vehicle" &&
      i.system?.equipment === true &&
      i.system?.broken !== true
  );
  if (!list.length) return null;
  list.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
  return list[0];
}


/**
 * 무기/방어구/비클 등 상세 수치 필드(`system.attack` 등)의 "숫자 수식" 평가.
 * - `[레벨]`/`[능력]`/`[기능]` 토큰 치환
 * - `<=`/`>=` 사후 클램프
 * - 단순 산술식 폴백
 * @param {foundry.documents.Actor} actor
 * @param {foundry.documents.Item} item
 * @param {unknown} raw
 * @returns {number}
 */
function dx3rdEvalItemDetailNumericFormula(actor, item, raw) {
  let f = String(raw ?? "").trim();
  if (!f) return 0;
  const snap = dx3rdBuildFormulaSnapshotFromActorDocument(actor);
  f = dx3rdSubstituteItemFormulaBracketTokens(f, { actor, item, formulaSnap: snap }).trim();
  return dx3rdEvaluateSubstitutedItemFormula(actor, item, f);
}

/**
 * 장갑 합산: 장착 방어구(armor) + 탑승 비클 armor + 적용 아이템 속성 행 `armor`.
 * @param {Actor} actor
 * @returns {number}
 */
function dx3rdSumArmorFromItems(actor) {
  let armorEquippedProtect = 0;
  for (const item of actor.items) {
    if (item.type !== "protect") continue;
    if (item.system?.broken === true) continue;
    if (item.system?.equipment !== true) continue;
    armorEquippedProtect += dx3rdEvalItemDetailNumericFormula(actor, item, item.system?.armor);
  }
  const vForArmor = getActorEquippedVehicleAny(actor);
  const armorVehicle = vForArmor ? dx3rdEvalItemDetailNumericFormula(actor, vForArmor, vForArmor.system?.armor) : 0;

  let armorActiveAttrs = 0;
  for (const item of actor.items) {
    if (!Boolean(item.system?.active?.state)) continue;
    const fxRows = Array.isArray(item.system?.attributes) ? item.system.attributes : [];
    for (const row of fxRows) {
      const attrId = String(row?.attribute ?? "").trim();
      if (attrId !== "armor") continue;
      if (dx3rdShouldSkipSourceRollSnapshotRow(actor, item, row)) continue;
      const n = evalItemAddFormula(actor, item, row?.formula);
      if (!Number.isFinite(n)) continue;
      armorActiveAttrs += n;
    }
  }
  return Math.max(0, Math.trunc(armorEquippedProtect + armorVehicle + armorActiveAttrs));
}

/**
 * NPC 회피치용 — 적용 아이템 중 조건부 `-`(빈 값)인 `modify` / `dice` 합.
 * 타이밍은 판정 보정 집계의 닷지 범위와 동일(무타이밍·메이저·리액션·메이저/리액션·닷지).
 * 효과 타이밍을 Untimed/Major/Reaction/Dodge로 분류하는 방식과 대응.
 * @param {Actor} actor
 * @returns {{ modify: number, dice: number }}
 */
function dx3rdSumNpcGlobalDodgeModifyAndDice(actor) {
  /** @type {Set<string>} */
  const timingsForDodgeColumn = new Set(["", "major", "reaction", "majorReaction", "dodge"]);
  let modify = 0;
  let dice = 0;
  for (const item of actor.items) {
    if (!Boolean(item.system?.active?.state)) continue;
    const fxRows = Array.isArray(item.system?.attributes) ? item.system.attributes : [];
    for (const row of fxRows) {
      const attrId = String(row?.attribute ?? "").trim();
      if (attrId !== "modify" && attrId !== "dice") continue;
      if (attrId === "modify" && dx3rdShouldSkipSourceRollSnapshotRow(actor, item, row)) continue;
      if (!dx3rdIsGlobalEffectConditional(row?.conditional)) continue;
      const timing = dx3rdNormalizeEffectTiming(String(row?.timing ?? "").trim());
      if (!timingsForDodgeColumn.has(timing)) continue;
      const n = evalItemAddFormula(actor, item, row?.formula);
      if (!Number.isFinite(n)) continue;
      if (attrId === "modify") modify += n;
      else dice += n;
    }
  }
  return { modify, dice };
}

/**
 * 임베디드 신드롬·워크스 아이템 `system.attributes`를 액터 능력치·기능에 합산하고 `value`를 갱신한다.
 * `value`(능력) = syndrome + works + point + add · `value`(기능) = works + point + add (works는 워크스 아이템 합산).
 * 신드롬 합(syndrome)은 브리드(신드롬 개수·슬롯 순서)에 따라 산출한다.
 * @param {Actor} actor
 */
function applyEmbeddedSyndromeWorksToActorAttributes(actor) {
  const attrs = actor.system?.attributes;
  if (!attrs) return;

  const synSum = getSyndromeAbilitySumByBreed(actor);
  const workAbSum = Object.fromEntries(DX3RD_ACTOR_ABILITY_IDS.map((id) => [id, 0]));
  const itemAbSum = Object.fromEntries(DX3RD_ACTOR_ABILITY_IDS.map((id) => [id, 0]));
  const itemAbDiceSum = Object.fromEntries(DX3RD_ACTOR_ABILITY_IDS.map((id) => [id, 0]));
  let itemHpMaxSum = 0;
  let itemInitiativeSum = 0;
  let itemBattleMoveSum = 0;
  let itemFullMoveSum = 0;
  let itemStockSum = 0;
  let itemSavingSum = 0;
  let itemSpellDiceSum = 0;
  let itemSpellModifySum = 0;
  /** @type {Record<string, number>} */
  const skillWorkSum = {};
  /** @type {Record<string, number>} */
  const skillItemSum = {};
  /** @type {Record<string, number>} */
  const skillPrefixSum = {};
  const prefixValues = Object.values(DX3RD_ABILITY_CONDITIONAL_PREFIX).filter(Boolean).map(String);

  for (const item of actor.items) {
    const ia = item.system?.attributes;
    if (!ia || typeof ia !== "object") continue;

    if (item.type === "works") {
      for (const id of DX3RD_ACTOR_ABILITY_IDS) {
        workAbSum[id] += Number(ia[id]?.value) || 0;
      }
      const sk = ia.skills;
      if (sk && typeof sk === "object" && !Array.isArray(sk)) {
        for (const [skKey, row] of Object.entries(sk)) {
          if (!skKey) continue;
          skillWorkSum[skKey] = (skillWorkSum[skKey] || 0) + (Number(row?.value) || 0);
        }
      }
    }

    // 적용(Active)된 아이템의 속성 보정(add/dice) 중, conditional에 따라 능력치/기능에 합산
    const isActive = Boolean(item.system?.active?.state);
    if (!isActive) continue;
    const fxRows = Array.isArray(item.system?.attributes) ? item.system.attributes : [];
    if (!fxRows.length) continue;
    const formulaSnap = dx3rdCreateApplyEmbeddedFormulaSnapshot(
      attrs,
      synSum,
      workAbSum,
      itemAbSum,
      skillWorkSum,
      skillItemSum,
      skillPrefixSum,
      prefixValues
    );
    for (const row of fxRows) {
      const attrId = String(row?.attribute ?? "").trim();
      if (dx3rdShouldSkipSourceRollSnapshotRow(actor, item, row)) continue;
      const rowEvalCtx = { formulaSnap };
      if (attrId === "hpMax") {
        itemHpMaxSum += evalItemAddFormula(actor, item, row?.formula, rowEvalCtx);
        continue;
      }
      if (attrId === "initiative") {
        itemInitiativeSum += evalItemAddFormula(actor, item, row?.formula, rowEvalCtx);
        continue;
      }
      if (attrId === "battleMove") {
        itemBattleMoveSum += evalItemAddFormula(actor, item, row?.formula, rowEvalCtx);
        continue;
      }
      if (attrId === "fullMove") {
        itemFullMoveSum += evalItemAddFormula(actor, item, row?.formula, rowEvalCtx);
        continue;
      }
      if (attrId === "stock") {
        itemStockSum += evalItemAddFormula(actor, item, row?.formula, rowEvalCtx);
        continue;
      }
      if (attrId === "saving") {
        itemSavingSum += evalItemAddFormula(actor, item, row?.formula, rowEvalCtx);
        continue;
      }
      if (attrId === "spellDice") {
        itemSpellDiceSum += evalItemAddFormula(actor, item, row?.formula, rowEvalCtx);
        continue;
      }
      if (attrId === "spellModify") {
        itemSpellModifySum += evalItemAddFormula(actor, item, row?.formula, rowEvalCtx);
        continue;
      }
      if (attrId !== "add" && attrId !== "dice") continue;
      const cond = String(row?.conditional ?? "").trim();
      const n = evalItemAddFormula(actor, item, row?.formula, {
        attribute: attrId,
        conditional: cond,
        formulaSnap
      });
      if (!n) continue;

      // 능력치 dice 전역 보정: 무타이밍 + 조건부 `-`/빈 값이면 모든 능력치 dice에 합산
      if (attrId === "dice") {
        const timing = String(row?.timing ?? "").trim();
        if (timing === "" && dx3rdIsGlobalEffectConditional(cond)) {
          for (const id of DX3RD_ACTOR_ABILITY_IDS) itemAbDiceSum[id] += n;
          continue;
        }
      }

      // 능력치: add는 item 합산, dice는 타이밍 "-"(빈 값) + conditional이 능력치일 때만 주사위에 합산
      if (DX3RD_ACTOR_ABILITY_IDS.includes(cond)) {
        if (attrId === "add") {
          itemAbSum[cond] += n;
        } else if (attrId === "dice") {
          const timing = String(row?.timing ?? "").trim();
          if (timing === "") itemAbDiceSum[cond] += n;
        }
        continue;
      }

      // 스킬/프리픽스는 add만 취급 (dice는 별도 스킬 판정 계산에서 처리)
      if (attrId !== "add") continue;

      // 기능(스킬) 키가 직접 지정된 경우
      if (cond) {
        skillItemSum[cond] = (skillItemSum[cond] || 0) + n;
      }

      // 프리픽스(Drive/Ars/Know/Info) 조건부: 해당 접두로 시작하는 모든 기능에 합산
      const condLower = cond.toLowerCase();
      const matchedPrefix = prefixValues.find((p) => p.toLowerCase() === condLower);
      if (matchedPrefix) {
        skillPrefixSum[matchedPrefix] = (skillPrefixSum[matchedPrefix] || 0) + n;
      }
    }
  }

  const encDice = actor.type === "character" ? Number(attrs.encroachment?.dice ?? 0) || 0 : 0;
  for (const id of DX3RD_ACTOR_ABILITY_IDS) {
    const ab = attrs[id];
    if (!ab || typeof ab !== "object") continue;
    ab.syndrome = synSum[id];
    ab.works = workAbSum[id];
    ab.item = itemAbSum[id];
    ab.value =
      (Number(ab.syndrome) || 0) +
      (Number(ab.works) || 0) +
      (Number(ab.item) || 0) +
      (Number(ab.point) || 0) +
      (Number(ab.add) || 0);
    const rawDice = (Number(ab.value) || 0) + (Number(itemAbDiceSum[id]) || 0) + encDice;
    // 음수면 0으로 보정한다.
    ab.dice = Math.max(0, Math.trunc(Number(rawDice) || 0));
  }

  // 최대 HP(파생): 캐릭터 — 육체×2+정신+20+아이템 hpMax / NPC — npcMaxBase(기본 10)+아이템 hpMax
  if (attrs.hp && typeof attrs.hp === "object") {
    const itemHp = Number(itemHpMaxSum) || 0;
    if (actor.type === "npc") {
      const baseRaw = attrs.hp.npcMaxBase;
      const base = baseRaw === undefined || baseRaw === null ? 10 : Math.trunc(Number(baseRaw) || 0);
      const max = Math.trunc(base + itemHp);
      attrs.hp.max = Number.isFinite(max) ? max : 0;
    } else {
      const bodyV = Number(attrs.body?.value ?? 0) || 0;
      const mindV = Number(attrs.mind?.value ?? 0) || 0;
      const max = Math.trunc(bodyV * 2 + mindV + 20 + itemHp);
      attrs.hp.max = Number.isFinite(max) ? max : 0;
    }
  }

  // 행동치(파생): 캐릭터 — 감각×2+정신+아이템 initiative+장착 방어구 init+탑승 비클 initiative / NPC — npcBase+아이템 initiative+동일
  let equipInitiativeExtra = 0;
  for (const item of actor.items) {
    if (item.type === "protect" && item.system?.equipment === true && item.system?.broken !== true) {
      equipInitiativeExtra += dx3rdEvalItemDetailNumericFormula(actor, item, item.system?.init);
    }
  }
  const vInit = getActorEquippedVehicleAny(actor);
  if (vInit) {
    equipInitiativeExtra += dx3rdEvalItemDetailNumericFormula(actor, vInit, vInit.system?.initiative);
  }

  if (attrs.init && typeof attrs.init === "object") {
    const conds = actor.system?.conditions ?? {};

    let rawTotal;
    if (actor.type === "npc") {
      const baseRaw = attrs.init.npcBase;
      const base = baseRaw === undefined || baseRaw === null ? 0 : Math.trunc(Number(baseRaw) || 0);
      rawTotal = Math.trunc(base + itemInitiativeSum + equipInitiativeExtra);
    } else {
      const senseV = Number(attrs.sense?.value ?? 0) || 0;
      const mindV  = Number(attrs.mind?.value ?? 0) || 0;
      rawTotal = Math.trunc(senseV * 2 + mindV + itemInitiativeSum + equipInitiativeExtra);
    }

    // 공통 후처리: 음수 방지 + 소수점 버림
    let initVal = Math.max(0, Number.isFinite(rawTotal) ? rawTotal : 0);

    // 여분 행동(extraAction) 패널티
    const extraActive = conds.extraAction?.active === true;
    const extraValue  = conds.extraAction?.value;
    if (extraActive && extraValue === 1) initVal = Math.ceil(initVal / 2);
    else if (extraActive && extraValue === 2) initVal = 0;

    attrs.init.value = initVal;
  }

  // 전투이동(파생): 캐릭터 — (행동치+5 또는 간소화) + 아이템 battleMove / VehicleOption+탑승 시 max(그 기본값, 비클이동/5 버림)+아이템 battleMove / NPC — npcBattleBase+아이템 battleMove
  if (attrs.move && typeof attrs.move === "object") {
    const itemBm = Number(itemBattleMoveSum) || 0;
    if (actor.type === "npc") {
      const baseRaw = attrs.move.npcBattleBase;
      const base = baseRaw === undefined || baseRaw === null ? 0 : Math.trunc(Number(baseRaw) || 0);
      const battle = Math.trunc(base + itemBm);
      attrs.move.battle = Math.max(0, Number.isFinite(battle) ? battle : 0);
    } else {
      const initV = Number(attrs.init?.value ?? 0) || 0;
      let baseNoItems;
      try {
        if (game.settings?.get?.("dx3rd-fvtt", "simplifiedDistance") === true) {
          baseNoItems = Math.trunc(Math.floor(initV / 2) + 2);
        } else {
          baseNoItems = Math.trunc(initV + 5);
        }
      } catch (_e) {
        baseNoItems = Math.trunc(initV + 5);
      }
      let battle;
      // 마술 대폭주 #1: 전투이동 합산값(base+item)을 절반(올림)으로 보정
      let baseBattleWithItems = Math.trunc(baseNoItems + itemBm);
      try {
        const calamityOneName = `${game.i18n.localize("DX3rd.Spells.Calamity")} #1`;
        const hasCalamityOneApplied = (actor.items ?? []).some((it) => {
          if (String(it?.type ?? "") !== "applied") return false;
          if (it?.system?.active?.state !== true) return false;
          return String(it?.name ?? "").trim() === calamityOneName;
        });
        if (hasCalamityOneApplied) {
          baseBattleWithItems = Math.trunc(Math.ceil(baseBattleWithItems / 2));
        }
      } catch (_e) {
        /* ignore */
      }
      try {
        if (game.settings?.get?.("dx3rd-fvtt", "vehicleOption") === true) {
          const vehicle = getActorEquippedVehicle(actor);
          if (vehicle) {
            const vm = evalItemAddFormula(actor, vehicle, String(vehicle.system?.move ?? ""));
            const vn = Number(vm);
            const vehicleSpot = Number.isFinite(vn) ? Math.floor(vn / 5) : 0;
            battle = Math.trunc(Math.max(baseBattleWithItems, vehicleSpot));
          } else {
            battle = Math.trunc(baseBattleWithItems);
          }
        } else {
          battle = Math.trunc(baseBattleWithItems);
        }
      } catch (_e) {
        battle = Math.trunc(baseBattleWithItems);
      }
      attrs.move.battle = Math.max(0, Number.isFinite(battle) ? battle : 0);
    }
  }

  // 전력이동(파생): 캐릭터·NPC — 전투이동*2+액터 적용 아이템 fullMove / 캐릭터 탑승 시 비클 상세 전력이동+동일 fullMove 합(모든 적용 아이템)
  if (attrs.move && typeof attrs.move === "object") {
    const itemFm = Number(itemFullMoveSum) || 0;
    const battle = Number(attrs.move.battle) || 0;
    if (actor.type === "character") {
      const vehicle = getActorEquippedVehicle(actor);
      if (vehicle) {
        const vehicleBase = evalItemAddFormula(actor, vehicle, String(vehicle.system?.move ?? ""));
        const full = Math.trunc(vehicleBase + itemFm);
        attrs.move.full = Math.max(0, Number.isFinite(full) ? full : 0);
      } else {
        const full = Math.trunc(battle * 2 + itemFm);
        attrs.move.full = Math.max(0, Number.isFinite(full) ? full : 0);
      }
    } else {
      const full = Math.trunc(battle * 2 + itemFm);
      attrs.move.full = Math.max(0, Number.isFinite(full) ? full : 0);
    }
  }

  const skills = attrs.skills;
  if (skills && typeof skills === "object") {
    for (const [key, sk] of Object.entries(skills)) {
      if (!sk || typeof sk !== "object") continue;
      sk.works = Number(skillWorkSum[key]) || 0;
      const direct = Number(skillItemSum[key]) || 0;
      let pref = 0;
      const keyLower = String(key).toLowerCase();
      for (const p of prefixValues) {
        const v = Number(skillPrefixSum[p]) || 0;
        if (!v) continue;
        const pLower = String(p).toLowerCase();
        if (keyLower.startsWith(pLower)) {
          pref += v;
          continue;
        }
        // 예외: 지식(Know) 프리픽스는 CRC의 `cthulhu`에도 합산
        if (keyLower === "cthulhu" && pLower === "know") pref += v;
      }
      sk.item = direct + pref;
      sk.value =
        (Number(sk.works) || 0) +
        (Number(sk.item) || 0) +
        (Number(sk.point) || 0) +
        (Number(sk.add) || 0);
    }
  }

  // 상비점(파생): 사회(값)×2 + 조달(값)×2 + 아이템 stock 합산
  // 기능 value 갱신(위 skills 루프) 이후에 계산해야 최신 조달 값이 반영된다.
  if (attrs.stock && typeof attrs.stock === "object") {
    const socialV = Number(attrs.social?.value ?? 0) || 0;
    const procureV = Number(attrs.skills?.procure?.value ?? 0) || 0;
    const maxRaw = socialV * 2 + procureV * 2 + (Number(itemStockSum) || 0);
    const max = Math.max(0, Math.trunc(Number(maxRaw) || 0));
    attrs.stock.max = max;

    // 남은 상비점(파생): buy(매입) 체크가 **되지 않은** 아이템들의 상비화 비용을 max에서 차감
    // - `system.buy` 필드가 있는 아이템만 대상으로 한다.
    // - `system.stock.value`는 문자열이므로 숫자로 변환 가능한 값만 취급한다.
    // - 일회용 아이템은 개당 상비화 비용 × 소지 개수(`system.amount`)를 차감한다.
    let notBoughtStockSum = 0;
    for (const item of actor.items) {
      const sys = item.system;
      if (!sys || typeof sys !== "object") continue;
      if (typeof sys.buy !== "boolean") continue;
      if (sys.buy) continue;
      const raw = sys.stock?.value;
      const t = String(raw ?? "").trim();
      if (!t) continue;
      const n = Number(t);
      if (!Number.isFinite(n)) continue;

      const quantity =
        item.type === "expendable"
          ? Math.max(0, Math.floor(Number(sys.amount) || 0))
          : 1;
      notBoughtStockSum += n * quantity;
    }
    // 음수 허용(미매입 상비화 합이 max를 초과하면 마이너스로 표시)
    attrs.stock.remain = Math.trunc(max - notBoughtStockSum);
  }

  // 재산점 상한(파생): 남은 상비점 + 적용 아이템의 재산점(saving) 속성 합(최소 0)
  if (attrs.saving && typeof attrs.saving === "object") {
    const remain = Number(attrs.stock?.remain ?? 0) || 0;
    const maxRaw = remain + (Number(itemSavingSum) || 0);
    attrs.saving.max = Math.max(0, Math.trunc(Number(maxRaw) || 0));
  }

  // 마술 주사위·달성치·에이본 (기능값 갱신 후) — CRC 마술 속성 행 + 정신/의지/크툴루
  if (attrs.cast && typeof attrs.cast === "object") {
    const mindV = Number(attrs.mind?.value ?? 0) || 0;
    const willV = Number(attrs.skills?.will?.value ?? 0) || 0;
    const baseSpellDice = Math.ceil((mindV + willV) / 2);
    const spellDiceItems = Number(itemSpellDiceSum) || 0;
    attrs.cast.dice = Math.max(0, Math.trunc(baseSpellDice + spellDiceItems));

    attrs.cast.add = Math.trunc(Number(itemSpellModifySum) || 0);

    const cthulhuV = Number(attrs.skills?.cthulhu?.value ?? 0) || 0;
    const eibonRaw = Math.round(cthulhuV / 4);
    attrs.cast.eibon = Math.max(1, Math.trunc(Number.isFinite(eibonRaw) ? eibonRaw : 0));
  }

  // 장갑(파생): 방어구·비클·적용 아이템 장갑 합 + NPC는 시트에서 편집하는 기본값(npcBase)
  if (attrs.armor && typeof attrs.armor === "object") {
    const itemArmor = dx3rdSumArmorFromItems(actor);
    if (actor.type === "npc") {
      const baseRaw = attrs.armor.npcBase;
      const base = baseRaw === undefined || baseRaw === null ? 0 : Math.trunc(Number(baseRaw) || 0);
      attrs.armor.value = Math.max(0, Math.trunc(base + itemArmor));
    } else {
      attrs.armor.value = Math.max(0, Math.trunc(itemArmor));
    }
  }

  // NPC 회피치(파생): 기본(npcBase) + 글로벌 닷지 modify + 글로벌 닷지 dice×2
  if (actor.type === "npc" && attrs.evasion && typeof attrs.evasion === "object") {
    const { modify: dMod, dice: dDice } = dx3rdSumNpcGlobalDodgeModifyAndDice(actor);
    const baseRaw = attrs.evasion.npcBase;
    const base = baseRaw === undefined || baseRaw === null ? 0 : Math.trunc(Number(baseRaw) || 0);
    const md = Math.trunc(Number(dMod) || 0);
    const dc = Math.trunc(Number(dDice) || 0);
    attrs.evasion.value = Math.max(0, Math.trunc(base + md + dc * 2));
  }
}

/**
 * 적용 아이템 효과 `dice`/`modify`/`critical`/`criticalMin`을 타이밍별로 능력치·기능에 집계한다.
 * `criticalMin`은 행마다 **절대 하한 후보**로 보고, 조건이 맞는 행들의 값 중 **가장 낮은 수(가장 강한 하한)**만 취한다(합산하지 않음).
 */
function dx3rdEmptyEffectBuckets() {
  return {
    diceUntimed: 0,
    diceMajor: 0,
    diceReaction: 0,
    diceDodge: 0,
    /** 공격(명중) 판정일 때만 합산되는 보너스 버킷 */
    diceHit: 0,
    modifyUntimed: 0,
    modifyMajor: 0,
    modifyReaction: 0,
    modifyDodge: 0,
    /** 공격(명중) 판정일 때만 합산되는 보너스 버킷 */
    modifyHit: 0,
    criticalUntimed: 0,
    criticalMajor: 0,
    criticalReaction: 0,
    criticalDodge: 0,
    /** 공격(명중) 판정일 때만 합산되는 보너스 버킷 */
    criticalHit: 0,
    criticalMinUntimed: [],
    criticalMinMajor: [],
    criticalMinReaction: [],
    criticalMinDodge: []
    ,
    /** 공격(명중) 판정일 때만 합산되는 하한 후보(합산 아님) */
    criticalMinHit: []
  };
}

/**
 * 효과 집계 — UI `-`와 저장값 빈 문자열을 동일(무타이밍·기본 주사위/수정)으로 본다.
 * @param {unknown} raw
 * @returns {string}
 */
function dx3rdNormalizeEffectTiming(raw) {
  const t = String(raw ?? "").trim();
  if (t === "" || t === "-") return "";
  return t;
}

/**
 * 조건부 `-` / 빈 값 = 모든 능력치·모든 기능에 적용.
 * @param {unknown} raw
 * @returns {boolean}
 */
function dx3rdIsGlobalEffectConditional(raw) {
  const c = String(raw ?? "").trim();
  return c === "" || c === "-";
}

/** @param {ReturnType<typeof dx3rdEmptyEffectBuckets>} b @param {string} timing @param {number} n */
function dx3rdPushCriticalMinToBucket(b, timing, n) {
  const t = dx3rdNormalizeEffectTiming(timing);
  const push = (key) => {
    const arr = b[key];
    if (Array.isArray(arr)) arr.push(n);
  };
  if (t === "") {
    push("criticalMinUntimed");
    return;
  }
  if (t === "major") {
    push("criticalMinMajor");
    return;
  }
  if (t === "majorReaction") {
    push("criticalMinMajor");
    push("criticalMinReaction");
    return;
  }
  if (t === "reaction") {
    push("criticalMinReaction");
    return;
  }
  if (t === "dodge") {
    push("criticalMinDodge");
    return;
  }
  if (t === "hit") {
    push("criticalMinHit");
    return;
  }
  push("criticalMinUntimed");
}

/**
 * @param {ReturnType<typeof dx3rdEmptyEffectBuckets>} b
 * @param {string} timing
 * @param {"dice"|"modify"|"critical"|"criticalMin"} attrPrefix
 * @param {number} n
 */
function dx3rdAddToEffectBuckets(b, timing, attrPrefix, n) {
  const t = dx3rdNormalizeEffectTiming(timing);
  const prefix = String(attrPrefix ?? "").trim();
  if (!prefix) return;
  if (prefix === "criticalMin") {
    dx3rdPushCriticalMinToBucket(b, t, n);
    return;
  }
  if (t === "") {
    b[`${prefix}Untimed`] += n;
    return;
  }
  if (t === "major") {
    b[`${prefix}Major`] += n;
    return;
  }
  if (t === "majorReaction") {
    b[`${prefix}Major`] += n;
    b[`${prefix}Reaction`] += n;
    return;
  }
  if (t === "reaction") {
    b[`${prefix}Reaction`] += n;
    return;
  }
  /* `dodge` 버킷은 타이밍 `dodge`만 — 닷지 열 표시 누적은 누적 함수에서 메이저·리액션과 합산 */
  if (t === "dodge") {
    b[`${prefix}Dodge`] += n;
    return;
  }
  /** `hit`(명중) 버킷은 공격 판정일 때만 별도 합산 */
  if (t === "hit") {
    b[`${prefix}Hit`] += n;
    return;
  }
  b[`${prefix}Untimed`] += n;
}

/**
 * @param {ReturnType<typeof dx3rdEmptyEffectBuckets>} a
 * @param {ReturnType<typeof dx3rdEmptyEffectBuckets>} b
 * @returns {ReturnType<typeof dx3rdEmptyEffectBuckets>}
 */
function dx3rdMergeEffectBuckets(a, b) {
  const out = dx3rdEmptyEffectBuckets();
  for (const k of Object.keys(out)) {
    if (k.startsWith("criticalMin")) {
      const aa = Array.isArray(a[k]) ? a[k] : [];
      const bb = Array.isArray(b[k]) ? b[k] : [];
      out[k] = aa.concat(bb);
    } else {
      out[k] = (Number(a[k]) || 0) + (Number(b[k]) || 0);
    }
  }
  return out;
}

/**
 * 판정용 주사위 누적(값+침식+무타이밍 → 타이밍별 가산).
 * @param {number} value
 * @param {number} encDice
 * @param {ReturnType<typeof dx3rdEmptyEffectBuckets>} b
 */
function dx3rdRollDiceCumulative(value, encDice, b) {
  const v = Number(value) || 0;
  const e = Number(encDice) || 0;
  const u = Number(b.diceUntimed) || 0;
  const diceBase = Math.max(0, Math.trunc(v + e + u));
  const m = Number(b.diceMajor) || 0;
  const r = Number(b.diceReaction) || 0;
  const d = Number(b.diceDodge) || 0;
  const h = Number(b.diceHit) || 0;
  return {
    diceBase,
    diceMajorTotal: Math.max(0, Math.trunc(diceBase + m)),
    diceReactionTotal: Math.max(0, Math.trunc(diceBase + r)),
    diceDodgeTotal: Math.max(0, Math.trunc(diceBase + m + r + d)),
    /** 공격 판정(명중)일 때만 hit 보너스를 추가한 총합 */
    diceMajorHitTotal: Math.max(0, Math.trunc(diceBase + m + h)),
    diceReactionHitTotal: Math.max(0, Math.trunc(diceBase + r + h))
  };
}

/**
 * 기능 판정 — 기본 D는 소속 **능력치 행의 기본 D**와 동일(능력 값+침식+해당 능력 무타이밍만).
 * 기능 값·침식은 기본 D에 넣지 않고(기본 M이 기능 값), 타이밍 열은 `기본 D + 기능 전용 무타이밍 주사위` 뒤에 병합 타이밍 합산.
 * @param {string} baseAbilityId
 * @param {number} encDice
 * @param {object} attrs `system.attributes`
 * @param {ReturnType<typeof dx3rdEmptyEffectBuckets>} abBucket 소속 능력치 버킷만
 * @param {ReturnType<typeof dx3rdEmptyEffectBuckets>} merged 능력+기능 병합
 * @param {ReturnType<typeof dx3rdEmptyEffectBuckets>} sb 기능 버킷만
 */
function dx3rdRollDiceCumulativeForSkill(baseAbilityId, encDice, attrs, abBucket, merged, sb) {
  const baseVal = Number(attrs[baseAbilityId]?.value) || 0;
  const abilityDiceBase = dx3rdRollDiceCumulative(baseVal, encDice, abBucket).diceBase;
  const uSkill = Number(sb.diceUntimed) || 0;
  const preTiming = Math.max(0, Math.trunc(abilityDiceBase + uSkill));
  const m = Number(merged.diceMajor) || 0;
  const r = Number(merged.diceReaction) || 0;
  const d = Number(merged.diceDodge) || 0;
  const h = Number(merged.diceHit) || 0;
  return {
    diceBase: abilityDiceBase,
    diceMajorTotal: Math.max(0, Math.trunc(preTiming + m)),
    diceReactionTotal: Math.max(0, Math.trunc(preTiming + r)),
    diceDodgeTotal: Math.max(0, Math.trunc(preTiming + m + r + d)),
    diceMajorHitTotal: Math.max(0, Math.trunc(preTiming + m + h)),
    diceReactionHitTotal: Math.max(0, Math.trunc(preTiming + r + h))
  };
}

/**
 * 판정용 수정 누적(무타이밍 → 타이밍별 가산).
 * 기능은 기본 M이 `기능 값`으로 정해지므로, 두 번째 인자가 있으면 기본 수정치 = 기능 값 + 무타이밍 수정(아이템).
 * @param {ReturnType<typeof dx3rdEmptyEffectBuckets>} b
 * @param {number} [skillValueForBaseM] 기능 `value`만 넘김(능력치 행은 생략)
 */
function dx3rdRollModifyCumulative(b, skillValueForBaseM) {
  const untimed = Number(b.modifyUntimed) || 0;
  const base =
    skillValueForBaseM === undefined
      ? untimed
      : (Number(skillValueForBaseM) || 0) + untimed;
  const major = Number(b.modifyMajor) || 0;
  const react = Number(b.modifyReaction) || 0;
  const dodge = Number(b.modifyDodge) || 0;
  const hit = Number(b.modifyHit) || 0;
  return {
    modifyBase: base,
    modifyMajorTotal: base + major,
    modifyReactionTotal: base + react,
    modifyDodgeTotal: base + major + react + dodge,
    modifyMajorHitTotal: base + major + hit,
    modifyReactionHitTotal: base + react + hit
  };
}

/**
 * 월드 설정「기본 크리티컬값」(`defaultCritical`).
 * @returns {number}
 */
function dx3rdDefaultCriticalForEffectAggregation() {
  try {
    const v = game.settings?.get?.("dx3rd-fvtt", "defaultCritical");
    const n = Number(v);
    return Number.isFinite(n) ? n : 10;
  } catch (_e) {
    return 10;
  }
}

/**
 * 판정용 크리티컬(C) 누적. 기본 C = 월드 기본 크리티컬값 + 무타이밍 C(아이템).
 * 능력치는 해당 능력 버킷만, 기능은 병합 버킷(소속 능력+기능).
 * @param {ReturnType<typeof dx3rdEmptyEffectBuckets>} b
 */
function dx3rdRollCriticalCumulative(b) {
  const defaultC = dx3rdDefaultCriticalForEffectAggregation();
  const untimed = Number(b.criticalUntimed) || 0;
  const base = defaultC + untimed;
  const major = Number(b.criticalMajor) || 0;
  const react = Number(b.criticalReaction) || 0;
  const dodge = Number(b.criticalDodge) || 0;
  const hit = Number(b.criticalHit) || 0;
  return {
    criticalBase: base,
    criticalMajorTotal: base + major,
    criticalReactionTotal: base + react,
    criticalDodgeTotal: base + major + react + dodge,
    criticalMajorHitTotal: base + major + hit,
    criticalReactionHitTotal: base + react + hit
  };
}

/**
 * 판정용 크리티컬 하한(L). 월드 기본값과 조건에 맞는 각 행의 하한 후보 중 **최소값** 하나(합산 아님).
 * 타이밍 열 구성은 `dx3rdRollCriticalCumulative`와 동일(메이저/리액션/닷지에 어떤 버킷이 들어가는지).
 * @param {ReturnType<typeof dx3rdEmptyEffectBuckets>} b
 */
function dx3rdRollCriticalMinCumulative(b) {
  const defaultL = dx3rdDefaultCriticalForEffectAggregation();
  const nU = (Array.isArray(b.criticalMinUntimed) ? b.criticalMinUntimed : [])
    .map(Number)
    .filter(Number.isFinite);
  const nM = (Array.isArray(b.criticalMinMajor) ? b.criticalMinMajor : [])
    .map(Number)
    .filter(Number.isFinite);
  const nR = (Array.isArray(b.criticalMinReaction) ? b.criticalMinReaction : [])
    .map(Number)
    .filter(Number.isFinite);
  const nD = (Array.isArray(b.criticalMinDodge) ? b.criticalMinDodge : [])
    .map(Number)
    .filter(Number.isFinite);
  const nH = (Array.isArray(b.criticalMinHit) ? b.criticalMinHit : [])
    .map(Number)
    .filter(Number.isFinite);
  const minPool = (...vals) => Math.min(defaultL, ...vals);
  return {
    criticalMinBase: minPool(...nU),
    criticalMinMajorTotal: minPool(...nU, ...nM),
    criticalMinReactionTotal: minPool(...nU, ...nR),
    criticalMinDodgeTotal: minPool(...nU, ...nM, ...nR, ...nD),
    criticalMinMajorHitTotal: minPool(...nU, ...nM, ...nH),
    criticalMinReactionHitTotal: minPool(...nU, ...nR, ...nH)
  };
}

/**
 * 크리티컬(C)이 해당 열의 하한(L)보다 낮아지지 않게 한다. (이론상 4여도 L=5면 표시·집계 5)
 * @param {ReturnType<typeof dx3rdRollCriticalCumulative>} critC
 * @param {ReturnType<typeof dx3rdRollCriticalMinCumulative>} critMinC
 */
function dx3rdClampCriticalTotalsToCriticalMinFloors(critC, critMinC) {
  critC.criticalBase = Math.max(Number(critC.criticalBase) || 0, Number(critMinC.criticalMinBase) || 0);
  critC.criticalMajorTotal = Math.max(
    Number(critC.criticalMajorTotal) || 0,
    Number(critMinC.criticalMinMajorTotal) || 0
  );
  critC.criticalReactionTotal = Math.max(
    Number(critC.criticalReactionTotal) || 0,
    Number(critMinC.criticalMinReactionTotal) || 0
  );
  critC.criticalDodgeTotal = Math.max(
    Number(critC.criticalDodgeTotal) || 0,
    Number(critMinC.criticalMinDodgeTotal) || 0
  );
  if ("criticalMajorHitTotal" in critC || "criticalMinMajorHitTotal" in critMinC) {
    critC.criticalMajorHitTotal = Math.max(
      Number(critC.criticalMajorHitTotal) || 0,
      Number(critMinC.criticalMinMajorHitTotal) || 0
    );
    critC.criticalReactionHitTotal = Math.max(
      Number(critC.criticalReactionHitTotal) || 0,
      Number(critMinC.criticalMinReactionHitTotal) || 0
    );
  }
  return critC;
}

/**
 * 시트/다이얼로그 롤 계산용 — `dice-info`와 동일한 값 묶음이지만, 공격(명중) 판정일 경우에만
 * `timing: "hit"` 버킷을 포함한 총합을 선택할 수 있다.
 * @param {Record<string, unknown>|null|undefined} row `sheetRollBreakdown` 능력치/기능 행
 * @param {string} [view] `major`|`reaction`|`dodge`
 * @param {{ includeHit?: boolean }} [options]
 * @returns {{ dice: number|string, critical: number|string, add: number|string, critMin: number|string }}
 */
function dx3rdDiceInfoValuesForViewWithOptions(row, view, options = {}) {
  const empty = { dice: "", critical: "", add: "", critMin: "" };
  if (!row || typeof row !== "object") return empty;
  const v = String(view ?? "major").trim();
  const includeHit = options?.includeHit === true;
  if (v === "reaction") {
    return {
      dice: includeHit ? row.diceReactionHitTotal : row.diceReactionTotal,
      critical: includeHit ? row.criticalReactionHitTotal : row.criticalReactionTotal,
      add: includeHit ? row.modifyReactionHitTotal : row.modifyReactionTotal,
      critMin: includeHit ? row.criticalMinReactionHitTotal : row.criticalMinReactionTotal
    };
  }
  if (v === "dodge") {
    // 닷지는 공격(명중) 개념이 없으므로 includeHit 무시
    return {
      dice: row.diceDodgeTotal,
      critical: row.criticalDodgeTotal,
      add: row.modifyDodgeTotal,
      critMin: row.criticalMinDodgeTotal
    };
  }
  return {
    dice: includeHit ? row.diceMajorHitTotal : row.diceMajorTotal,
    critical: includeHit ? row.criticalMajorHitTotal : row.criticalMajorTotal,
    add: includeHit ? row.modifyMajorHitTotal : row.modifyMajorTotal,
    critMin: includeHit ? row.criticalMinMajorHitTotal : row.criticalMinMajorTotal
  };
}

/**
 * 시트 상단 `dice-info` 표시용 — `system.attributes.dice.view`에 따라 한 행에서 D/C/M/L 추출.
 * @param {Record<string, unknown>|null|undefined} row `sheetRollBreakdown` 능력치/기능 행
 * @param {string} [view] `major`|`reaction`|`dodge`
 * @returns {{ dice: number|string, critical: number|string, add: number|string, critMin: number|string }}
 */
function dx3rdDiceInfoValuesForView(row, view) {
  const empty = { dice: "", critical: "", add: "", critMin: "" };
  if (!row || typeof row !== "object") return empty;
  const v = String(view ?? "major").trim();
  if (v === "reaction") {
    return {
      dice: row.diceReactionTotal,
      critical: row.criticalReactionTotal,
      add: row.modifyReactionTotal,
      critMin: row.criticalMinReactionTotal
    };
  }
  if (v === "dodge") {
    return {
      dice: row.diceDodgeTotal,
      critical: row.criticalDodgeTotal,
      add: row.modifyDodgeTotal,
      critMin: row.criticalMinDodgeTotal
    };
  }
  return {
    dice: row.diceMajorTotal,
    critical: row.criticalMajorTotal,
    add: row.modifyMajorTotal,
    critMin: row.criticalMinMajorTotal
  };
}

/**
 * 활성 아이템 속성에서 능력/기능 분배 버킷만 구축(판정 롤의 기능+능력치 조합 덮어쓰기용).
 * @param {Actor} actor
 * @returns {null | {
 *   attrs: object,
 *   abilityBuckets: Record<string, ReturnType<typeof dx3rdEmptyEffectBuckets>>,
 *   skillBuckets: Record<string, ReturnType<typeof dx3rdEmptyEffectBuckets>>,
 *   encDice: number,
 *   attackGlobal: { value: number },
 *   attackKind: Record<string, number>,
 *   attackCond: Record<string, number>,
 *   damageGlobal: { value: number },
 *   damageKind: Record<string, number>,
 *   damageCond: Record<string, number>,
 *   penetrateGlobal: { value: number },
 *   penetrateKind: Record<string, number>,
 *   penetrateCond: Record<string, number>
 * }}
 */
function dx3rdBuildRollBucketsForSheet(actor) {
  const attrs = actor.system?.attributes;
  if (!attrs || typeof attrs !== "object") return null;

  /** @type {Record<string, ReturnType<typeof dx3rdEmptyEffectBuckets>>} */
  const abilityBuckets = {};
  for (const id of DX3RD_ACTOR_ABILITY_IDS) {
    abilityBuckets[id] = dx3rdEmptyEffectBuckets();
  }
  /** @type {Record<string, ReturnType<typeof dx3rdEmptyEffectBuckets>>} */
  const skillBuckets = {};
  const attackGlobal = { value: 0 };
  /** @type {Record<"attackClosed"|"attackRanged", number>} */
  const attackKind = { attackClosed: 0, attackRanged: 0 };
  /** @type {Record<string, number>} */
  const attackCond = {};
  const damageGlobal = { value: 0 };
  /** @type {Record<"damageRollClosed"|"damageRollRanged", number>} */
  const damageKind = { damageRollClosed: 0, damageRollRanged: 0 };
  /** @type {Record<string, number>} */
  const damageCond = {};
  const penetrateGlobal = { value: 0 };
  /** @type {Record<"penetrateClosed"|"penetrateRanged", number>} */
  const penetrateKind = { penetrateClosed: 0, penetrateRanged: 0 };
  /** @type {Record<string, number>} */
  const penetrateCond = {};

  for (const item of actor.items) {
    if (!Boolean(item.system?.active?.state)) continue;
    const fxRows = Array.isArray(item.system?.attributes) ? item.system.attributes : [];
    for (const row of fxRows) {
      const attrId = String(row?.attribute ?? "").trim();
      if (attrId === "attack") {
        const rawCond = String(row?.conditional ?? "").trim();
        const cond = rawCond === "-" ? "" : rawCond;
        const n = evalItemAddFormula(actor, item, row?.formula);
        if (!Number.isFinite(n) || n === 0) continue;
        if (cond === "") {
          attackGlobal.value += n;
        } else if (cond === "attackClosed" || cond === "attackRanged") {
          attackKind[cond] += n;
        } else {
          attackCond[cond] = (Number(attackCond[cond]) || 0) + n;
        }
        continue;
      }
      if (attrId === "damageRoll") {
        const rawCond = String(row?.conditional ?? "").trim();
        const cond = rawCond === "-" ? "" : rawCond;
        const n = evalItemAddFormula(actor, item, row?.formula);
        if (!Number.isFinite(n) || n === 0) continue;
        if (cond === "") {
          damageGlobal.value += n;
        } else if (cond === "damageRollClosed" || cond === "damageRollRanged") {
          damageKind[cond] += n;
        } else {
          damageCond[cond] = (Number(damageCond[cond]) || 0) + n;
        }
        continue;
      }
      if (attrId === "penetrate") {
        if (dx3rdShouldSkipSourceRollSnapshotRow(actor, item, row)) continue;
        const rawCond = String(row?.conditional ?? "").trim();
        const cond = rawCond === "-" ? "" : rawCond;
        const n = evalItemAddFormula(actor, item, row?.formula);
        if (!Number.isFinite(n) || n === 0) continue;
        if (cond === "") {
          penetrateGlobal.value += n;
        } else if (cond === "penetrateClosed" || cond === "penetrateRanged") {
          penetrateKind[cond] += n;
        } else {
          penetrateCond[cond] = (Number(penetrateCond[cond]) || 0) + n;
        }
        continue;
      }
      if (
        attrId !== "dice" &&
        attrId !== "modify" &&
        attrId !== "critical" &&
        attrId !== "criticalMin"
      ) {
        continue;
      }
      if (attrId === "modify" && dx3rdShouldSkipSourceRollSnapshotRow(actor, item, row)) continue;
      const cond = String(row?.conditional ?? "").trim();
      const n = evalItemAddFormula(actor, item, row?.formula);
      if (!n) continue;
      const timing = String(row?.timing ?? "").trim();

      if (dx3rdIsGlobalEffectConditional(cond)) {
        for (const id of DX3RD_ACTOR_ABILITY_IDS) {
          dx3rdAddToEffectBuckets(abilityBuckets[id], timing, attrId, n);
        }
        continue;
      }

      if (DX3RD_ACTOR_ABILITY_IDS.includes(cond)) {
        dx3rdAddToEffectBuckets(abilityBuckets[cond], timing, attrId, n);
        continue;
      }

      if (attrs.skills?.[cond]) {
        if (!skillBuckets[cond]) skillBuckets[cond] = dx3rdEmptyEffectBuckets();
        dx3rdAddToEffectBuckets(skillBuckets[cond], timing, attrId, n);
      }
    }
  }

  let protectDodgeSum = 0;
  for (const item of actor.items) {
    if (item.type !== "protect") continue;
    if (item.system?.broken === true) continue;
    if (item.system?.equipment !== true) continue;
    protectDodgeSum += dx3rdEvalItemDetailNumericFormula(actor, item, item.system?.dodge);
  }
  if (protectDodgeSum !== 0) {
    for (const id of DX3RD_ACTOR_ABILITY_IDS) {
      abilityBuckets[id].modifyDodge += protectDodgeSum;
    }
  }

  const encDice = actor.type === "character" ? Number(attrs.encroachment?.dice ?? 0) || 0 : 0;

  return {
    attrs,
    abilityBuckets,
    skillBuckets,
    encDice,
    attackGlobal,
    attackKind,
    attackCond,
    damageGlobal,
    damageKind,
    damageCond,
    penetrateGlobal,
    penetrateKind,
    penetrateCond
  };
}

/**
 * 판정 가능한 기능의 정의상 기반 능력치를 반환한다.
 * 기본 기능은 시스템 정의, 커스텀 기능은 월드 `customSkills` 정의를 사용한다.
 * 정의되지 않은 키는 빈 문자열을 반환한다.
 * @param {string} skillKey
 * @returns {string}
 */
function dx3rdDefinedSkillBaseForRoll(skillKey) {
  const k = String(skillKey ?? "").trim();
  if (!k) return "";
  for (const [abilityId, keys] of Object.entries(DX3RD_ABILITY_SKILLS)) {
    if (keys.includes(k)) return abilityId;
  }
  try {
    if (k === "cthulhu" && game.settings?.get?.("dx3rd-fvtt", "crcMode")) return "mind";
    const customSkills = game.settings?.get?.("dx3rd-fvtt", "customSkills") || {};
    if (!Object.prototype.hasOwnProperty.call(customSkills, k)) return "";
    const data = customSkills[k];
    if (data && typeof data === "object") {
      const base = String(data.base ?? "").trim();
      return DX3RD_ACTOR_ABILITY_IDS.includes(base) ? base : "body";
    }
    // 구형 문자열형 커스텀 기능은 기존 규칙과 동일하게 육체 기반으로 취급한다.
    return "body";
  } catch (_e) {
    return "";
  }
}

/**
 * 판정용 기능 데이터 resolver.
 * Actor에 기능 행이 있으면 실제 값을 사용하고, 월드/시스템에 정의된 기능이지만
 * Actor에 행이 없으면 기능값 0의 가상 행으로 처리한다. Actor 저장 데이터는 변경하지 않는다.
 * @param {Actor} actor
 * @param {string} skillKey
 * @returns {object | null}
 */
function dx3rdResolveSkillForRoll(actor, skillKey) {
  const k = String(skillKey ?? "").trim();
  if (!k) return null;
  const attrs = actor?.system?.attributes;
  if (!attrs || typeof attrs !== "object") return null;

  const actual = attrs.skills?.[k];
  const definedBase = dx3rdDefinedSkillBaseForRoll(k);
  if (actual && typeof actual === "object") {
    const storedBase = String(actual.base ?? "").trim();
    const base = DX3RD_ACTOR_ABILITY_IDS.includes(storedBase)
      ? storedBase
      : definedBase || "body";
    return { ...actual, key: k, base, value: Number(actual.value) || 0 };
  }

  if (!definedBase) return null;
  return {
    key: k,
    name: DX3RD_BUILTIN_SKILL_NAME_KEYS[k] ?? k,
    base: definedBase,
    value: 0,
    works: 0,
    item: 0,
    point: 0,
    add: 0
  };
}

/**
 * 기능 판정 행을 시트에 저장된 기능의 능력 대신 지정 능력치 베이스로 재계산(콤보 능력치 효과참조).
 * @param {Actor} actor
 * @param {string} skillKey
 * @param {string} abilityBaseId `body`|`sense`|`mind`|`social`
 * @returns {object | null}
 */
function dx3rdSkillRollRowForAbilityBase(actor, skillKey, abilityBaseId) {
  const k = String(skillKey ?? "").trim();
  const baseId = String(abilityBaseId ?? "").trim();
  if (!k || !DX3RD_ACTOR_ABILITY_IDS.includes(baseId)) return null;
  const built = dx3rdBuildRollBucketsForSheet(actor);
  if (!built) return null;
  const { attrs, abilityBuckets, skillBuckets, encDice } = built;
  const sk = dx3rdResolveSkillForRoll(actor, k);
  if (!sk) return null;
  const ab = abilityBuckets[baseId] ?? dx3rdEmptyEffectBuckets();
  const sb = skillBuckets[k] ?? dx3rdEmptyEffectBuckets();
  const merged = dx3rdMergeEffectBuckets(ab, sb);
  const sv = Number(sk.value) || 0;
  const diceC = dx3rdRollDiceCumulativeForSkill(baseId, encDice, attrs, ab, merged, sb);
  const modC = dx3rdRollModifyCumulative(merged, sv);
  const critC = dx3rdRollCriticalCumulative(merged);
  const critMinC = dx3rdRollCriticalMinCumulative(merged);
  dx3rdClampCriticalTotalsToCriticalMinFloors(critC, critMinC);
  return {
    key: k,
    labelKey: DX3RD_BUILTIN_SKILL_NAME_KEYS[k] ?? null,
    label: formatItemSkillKeyLabel(k),
    base: baseId,
    baseLabelKey: DX3RD_ABILITY_LABEL_KEYS[baseId] ?? "DX3rd.Body",
    value: sv,
    ...diceC,
    ...modC,
    ...critC,
    ...critMinC
  };
}

/**
 * 적용 아이템 효과 집계 → 능력치/기능별 메이저·리액션·닷지 D/M/C/L.
 * 시트 상단 dice-info 및 실제 판정 계산에서 공유한다.
 * @param {Actor} actor
 * @returns {null | {
 *   abilities: object[],
 *   skills: object[],
 *   abilitiesById: Record<string, object>,
 *   skillsByKey: Record<string, object>,
 *   attackGlobal: { value: number },
 *   attackKind: Record<string, number>,
 *   attackCond: Record<string, number>,
 *   damageGlobal: { value: number },
 *   damageKind: Record<string, number>,
 *   damageCond: Record<string, number>,
 *   penetrateGlobal: { value: number },
 *   penetrateKind: Record<string, number>,
 *   penetrateCond: Record<string, number>
 * }}
 */
function dx3rdAggregateRollBreakdownForSheet(actor) {
  const built = dx3rdBuildRollBucketsForSheet(actor);
  if (!built) return null;
  const {
    attrs,
    abilityBuckets,
    skillBuckets,
    encDice,
    attackGlobal,
    attackKind,
    attackCond,
    damageGlobal,
    damageKind,
    damageCond,
    penetrateGlobal,
    penetrateKind,
    penetrateCond
  } = built;

  const abilities = [];
  for (const id of DX3RD_ACTOR_ABILITY_IDS) {
    const ab = attrs[id];
    const b = abilityBuckets[id];
    const dv = Number(ab?.value) || 0;
    const diceC = dx3rdRollDiceCumulative(dv, encDice, b);
    const modC = dx3rdRollModifyCumulative(b);
    const critC = dx3rdRollCriticalCumulative(b);
    const critMinC = dx3rdRollCriticalMinCumulative(b);
    dx3rdClampCriticalTotalsToCriticalMinFloors(critC, critMinC);
    const entry = {
      id,
      labelKey: DX3RD_ABILITY_LABEL_KEYS[id] ?? `DX3rd.${id}`,
      value: dv,
      encDice,
      ...diceC,
      ...modC,
      ...critC,
      ...critMinC
    };
    abilities.push(entry);
  }

  /** @type {string[]} */
  const skillOrder = [];
  const skObj = attrs.skills && typeof attrs.skills === "object" ? attrs.skills : {};
  const seen = new Set();
  // 시스템/월드에 정의된 기능은 Actor 보유 행이 없어도 판정값 0으로 사용할 수 있다.
  for (const aid of DX3RD_ACTOR_ABILITY_IDS) {
    for (const k of getSkillKeysForAbility(aid)) {
      if (seen.has(k)) continue;
      seen.add(k);
      skillOrder.push(k);
    }
  }
  // 월드 정의에서 사라졌더라도 Actor가 실제로 보유한 구/개별 기능은 계속 판정 가능하다.
  for (const k of Object.keys(skObj)) {
    if (seen.has(k)) continue;
    seen.add(k);
    skillOrder.push(k);
  }

  const skills = [];
  for (const key of skillOrder) {
    const sk = dx3rdResolveSkillForRoll(actor, key);
    if (!sk) continue;
    const base = String(sk.base ?? "body").trim() || "body";
    const ab = abilityBuckets[base] ?? dx3rdEmptyEffectBuckets();
    const sb = skillBuckets[key] ?? dx3rdEmptyEffectBuckets();
    const merged = dx3rdMergeEffectBuckets(ab, sb);
    const sv = Number(sk.value) || 0;
    const diceC = dx3rdRollDiceCumulativeForSkill(base, encDice, attrs, ab, merged, sb);
    const modC = dx3rdRollModifyCumulative(merged, sv);
    const critC = dx3rdRollCriticalCumulative(merged);
    const critMinC = dx3rdRollCriticalMinCumulative(merged);
    dx3rdClampCriticalTotalsToCriticalMinFloors(critC, critMinC);
    const entry = {
      key,
      labelKey: DX3RD_BUILTIN_SKILL_NAME_KEYS[key] ?? null,
      label: formatItemSkillKeyLabel(key),
      base,
      baseLabelKey: DX3RD_ABILITY_LABEL_KEYS[base] ?? "DX3rd.Body",
      value: sv,
      ...diceC,
      ...modC,
      ...critC,
      ...critMinC
    };
    skills.push(entry);
  }

  const abilitiesById = Object.fromEntries(abilities.map((a) => [a.id, a]));
  const skillsByKey = Object.fromEntries(skills.map((s) => [s.key, s]));

  return {
    abilities,
    skills,
    abilitiesById,
    skillsByKey,
    attackGlobal,
    attackKind,
    attackCond,
    damageGlobal,
    damageKind,
    damageCond,
    penetrateGlobal,
    penetrateKind,
    penetrateCond
  };
}

/**
 * 장갑 무시 합산 — 데미지 롤 방어 합계와 같이 0 미만은 0, 정수로 맞춤.
 * @param {number} n
 * @returns {number}
 */
function dx3rdClampPenetrateTotal(n) {
  return Math.max(0, Math.trunc(Number(n) || 0));
}

/**
 * 무기 공격 — `system.modify` 는 공격 판정 DX 가산(수정), `system.attack` 은 데미지 롤의 **공격력**(Nd10 뒤 가산)에 더함.
 * 수식은 `evalItemAddFormula` 와 동일(숫자 또는 롤 문자열).
 * @param {Actor} actor
 * @param {foundry.documents.Item} weaponItem
 * @returns {{ modifyToHit: number, attackPowerBonus: number }}
 */
function dx3rdWeaponAttackBonusesForRoll(actor, weaponItem) {
  if (!actor || !weaponItem || weaponItem.type !== "weapon") {
    return { modifyToHit: 0, attackPowerBonus: 0 };
  }
  const modifyToHit = evalItemAddFormula(actor, weaponItem, weaponItem.system?.modify);
  const attackPowerBonus = evalItemAddFormula(actor, weaponItem, weaponItem.system?.attack);
  return {
    modifyToHit: Math.trunc(Number(modifyToHit) || 0),
    attackPowerBonus: Math.trunc(Number(attackPowerBonus) || 0)
  };
}

/**
 * 공격 판정에 적용할 무기/비클 명중 수정 합계.
 * - 실제 사용 아이템의 기존 수정은 그대로 적용한다.
 * - 실제 사용 아이템 중 weapon이 하나라도 있을 때만, 공격 종별에 맞는 장비 중 weapon의 수정도 추가한다.
 * - 실제 사용 weapon은 미장비이거나 공격 종별과 다른 weaponType이어도 포함한다(특수 이펙트 대응).
 * - 같은 weapon은 한 번만 합산한다.
 * @param {Actor} actor
 * @param {string[]} effectiveItemIds 실제 공격에 사용된 무기/비클 id
 * @param {""|"melee"|"ranged"} attackKind
 * @returns {number}
 */
function dx3rdWeaponHitModifyBonusForAttack(actor, effectiveItemIds = [], attackKind = "") {
  if (!actor) return 0;
  const ids = [...new Set(
    (Array.isArray(effectiveItemIds) ? effectiveItemIds : [])
      .map((id) => String(id ?? "").trim())
      .filter(Boolean)
  )];
  const actualItems = ids.map((id) => actor.items?.get?.(id)).filter(Boolean);
  const hasActualWeapon = actualItems.some((item) => item?.type === "weapon");
  const counted = new Set();
  let total = 0;

  const addActualItem = (item) => {
    if (!item?.id || counted.has(item.id)) return;
    if (item.type === "weapon") {
      total += dx3rdWeaponAttackBonusesForRoll(actor, item).modifyToHit;
      counted.add(item.id);
      return;
    }
    if (item.type === "vehicle") {
      total += Math.trunc(Number(evalItemAddFormula(actor, item, item.system?.modify)) || 0);
      counted.add(item.id);
    }
  };

  // 기존 동작 보존: 실제 사용한 무기/비클의 수정은 항상 포함한다.
  for (const item of actualItems) addActualItem(item);

  // 무기를 사용하지 않는 공격에는 장비 무기의 명중 수정이 개입하지 않는다.
  const kind = String(attackKind ?? "").trim();
  if (!hasActualWeapon || (kind !== "melee" && kind !== "ranged")) return Math.trunc(total);

  const matchingWeaponType = kind === "melee" ? "closed" : "ranged";
  for (const item of actor.items ?? []) {
    if (item?.type !== "weapon") continue;
    if (item.system?.equipment !== true) continue;
    if (String(item.system?.weaponType ?? "").trim() !== matchingWeaponType) continue;
    if (counted.has(item.id)) continue;
    total += dx3rdWeaponAttackBonusesForRoll(actor, item).modifyToHit;
    counted.add(item.id);
  }
  return Math.trunc(total);
}

/**
 * 공격력/데미지롤/관통 열 정의(능력·기능 순서).
 * @param {Actor} actor
 * @returns {{ type: "ability"|"skill", key: string, label: string, baseAbility?: string }[]}
 */
function dx3rdBuildAttackColumns(actor) {
  const attrs = actor.system?.attributes;
  if (!attrs || typeof attrs !== "object") return [];
  /** @type {{ type: "ability"|"skill", key: string, label: string, baseAbility?: string }[]} */
  const attackColumns = [];
  const skObj2 = attrs.skills;
  const seenSkillKeys = new Set();
  for (const aid of DX3RD_ACTOR_ABILITY_IDS) {
    attackColumns.push({
      type: "ability",
      key: aid,
      label: game.i18n.localize(DX3RD_ABILITY_LABEL_KEYS[aid] ?? `DX3rd.${aid}`)
    });
    for (const k of getSkillKeysForAbility(aid)) {
      const sk = skObj2?.[k];
      if (!sk || typeof sk !== "object") continue;
      if (seenSkillKeys.has(k)) continue;
      seenSkillKeys.add(k);
      attackColumns.push({
        type: "skill",
        key: k,
        label: formatItemSkillKeyLabel(k),
        baseAbility: String(sk.base ?? aid).trim() || aid
      });
    }
  }
  if (skObj2 && typeof skObj2 === "object") {
    for (const k of Object.keys(skObj2)) {
      if (seenSkillKeys.has(k)) continue;
      const sk = skObj2[k];
      if (!sk || typeof sk !== "object") continue;
      seenSkillKeys.add(k);
      const base = String(sk.base ?? "body").trim() || "body";
      attackColumns.push({
        type: "skill",
        key: k,
        label: formatItemSkillKeyLabel(k),
        baseAbility: base
      });
    }
  }
  return attackColumns;
}

/**
 * 공격 판정에 대응하는 적용 공격력·데미지 주사위 보너스·장갑 무시(한 열·백병/사격 행).
 * @param {Actor} actor
 * @param {{ rollKind: "ability"|"skill", rollId: string, attackKind: "melee"|"ranged" }} opts
 * @returns {{ attackPower: number, damageDiceBonus: number, penetrate: number } | null}
 */
function dx3rdCombatSnapshotForDamageRoll(actor, opts) {
  const agg = dx3rdAggregateRollBreakdownForSheet(actor);
  if (!agg) return null;
  const rk = String(opts.rollKind ?? "").trim();
  const rid = String(opts.rollId ?? "").trim();
  const ak = String(opts.attackKind ?? "").trim();
  if ((rk !== "ability" && rk !== "skill") || !rid || (ak !== "melee" && ak !== "ranged")) {
    return null;
  }
  const attackColumns = dx3rdBuildAttackColumns(actor);
  const colIndex = attackColumns.findIndex((c) => c.type === rk && c.key === rid);
  if (colIndex < 0) return null;

  const {
    attackGlobal,
    attackKind,
    attackCond,
    damageGlobal,
    damageKind,
    damageCond,
    penetrateGlobal,
    penetrateKind,
    penetrateCond
  } = agg;

  const attackAbilityBonus = Object.fromEntries(
    DX3RD_ACTOR_ABILITY_IDS.map((id) => [id, Number(attackCond[id]) || 0])
  );
  const damageAbilityBonus = Object.fromEntries(
    DX3RD_ACTOR_ABILITY_IDS.map((id) => [id, Number(damageCond[id]) || 0])
  );
  const penetrateAbilityBonus = Object.fromEntries(
    DX3RD_ACTOR_ABILITY_IDS.map((id) => [id, Number(penetrateCond[id]) || 0])
  );

  const attackRowKey = ak === "melee" ? "attackClosed" : "attackRanged";
  const damageRowKey = ak === "melee" ? "damageRollClosed" : "damageRollRanged";
  const penetrateRowKey = ak === "melee" ? "penetrateClosed" : "penetrateRanged";

  const col = attackColumns[colIndex];

  const cellAttack = () => {
    const base =
      (Number(attackGlobal.value) || 0) +
      (attackRowKey === "attackClosed" ? Number(attackKind.attackClosed) || 0 : 0) +
      (attackRowKey === "attackRanged" ? Number(attackKind.attackRanged) || 0 : 0);
    if (col.type === "ability") {
      return base + (Number(attackAbilityBonus[col.key]) || 0);
    }
    const baseAbilityId = String(col.baseAbility ?? "body").trim() || "body";
    const ab = Number(attackAbilityBonus[baseAbilityId]) || 0;
    const sk = Number(attackCond[col.key]) || 0;
    return base + ab + sk;
  };

  const cellDamage = () => {
    const base =
      (Number(damageGlobal.value) || 0) +
      (damageRowKey === "damageRollClosed" ? Number(damageKind.damageRollClosed) || 0 : 0) +
      (damageRowKey === "damageRollRanged" ? Number(damageKind.damageRollRanged) || 0 : 0);
    if (col.type === "ability") {
      return base + (Number(damageAbilityBonus[col.key]) || 0);
    }
    const baseAbilityId = String(col.baseAbility ?? "body").trim() || "body";
    const ab = Number(damageAbilityBonus[baseAbilityId]) || 0;
    const sk = Number(damageCond[col.key]) || 0;
    return base + ab + sk;
  };

  const cellPenetrate = () => {
    const base =
      (Number(penetrateGlobal.value) || 0) +
      (penetrateRowKey === "penetrateClosed" ? Number(penetrateKind.penetrateClosed) || 0 : 0) +
      (penetrateRowKey === "penetrateRanged" ? Number(penetrateKind.penetrateRanged) || 0 : 0);
    let v;
    if (col.type === "ability") {
      v = base + (Number(penetrateAbilityBonus[col.key]) || 0);
    } else {
      const baseAbilityId = String(col.baseAbility ?? "body").trim() || "body";
      const ab = Number(penetrateAbilityBonus[baseAbilityId]) || 0;
      const sk = Number(penetrateCond[col.key]) || 0;
      v = base + ab + sk;
    }
    return dx3rdClampPenetrateTotal(v);
  };

  return {
    attackPower: cellAttack(),
    damageDiceBonus: cellDamage(),
    penetrate: cellPenetrate()
  };
}

/**
 * 임베디드 워크스 아이템만 합산한 기능 키별 보너스 (`applyEmbeddedSyndromeWorksToActorAttributes`의 skillWorkSum과 동일 소스).
 * 액터에 해당 기능 행이 없어도 워크스에 기입된 값은 합산된다(기능 생성 다이얼로그 미리보기 등).
 * @param {Actor} actor
 * @param {string} skillKey
 * @returns {number}
 */
function getEmbeddedWorksSkillBonusForKey(actor, skillKey) {
  const k = String(skillKey ?? "").trim();
  if (!k) return 0;
  let sum = 0;
  for (const item of actor.items) {
    if (item.type !== "works") continue;
    const ia = item.system?.attributes;
    if (!ia || typeof ia !== "object") continue;
    const sk = ia.skills;
    if (!sk || typeof sk !== "object" || Array.isArray(sk)) continue;
    sum += Number(sk[k]?.value) || 0;
  }
  return sum;
}

/**
 * 레거시 `action_end` / `action_delay` / `extra-turn` 키를 camelCase(`actionEnd` 등)로 옮긴다.
 * @param {Record<string, unknown>} c `system.conditions`
 */
function migrateLegacyConditionKeysInPlace(c) {
  if (!c || typeof c !== "object") return;
  if (Object.prototype.hasOwnProperty.call(c, "extra-turn")) {
    const leg = c["extra-turn"];
    if (c.extraAction == null && leg != null) {
      c.extraAction = normalizeExtraActionFromLegacy(leg);
    }
    delete c["extra-turn"];
  }
  if (Object.prototype.hasOwnProperty.call(c, "action_end")) {
    if (c.actionEnd == null && c.action_end != null) {
      c.actionEnd = { active: !!c.action_end.active };
    }
    delete c.action_end;
  }
  if (Object.prototype.hasOwnProperty.call(c, "action_delay")) {
    if (c.actionDelay == null && c.action_delay != null) {
      const ad = c.action_delay;
      c.actionDelay = { active: !!ad.active, value: ad.value ?? "" };
    }
    delete c.action_delay;
  }
}

/**
 * @param {object} leg 레거시 `extra-turn` 블록
 * @returns {{ active: boolean, value: number, max: number }}
 */
function normalizeExtraActionFromLegacy(leg) {
  const active = !!leg?.active;
  const maxN = Number(leg?.max) === 2 ? 2 : 1;
  let value = Number(leg?.value);
  if (!Number.isFinite(value)) value = 0;
  value = Math.trunc(value);
  if (!active) return { active: false, value: 0, max: 1 };
  value = Math.min(Math.max(0, value), maxN);
  return { active: true, value, max: maxN };
}

/**
 * @param {unknown} ea
 * @returns {{ active: boolean, value: number, max: number }}
 */
/**
 * extraAction 블록 정규화.
 * - 기존 객체를 교체하지 않고, 누락된 필드만 보충한다("보충 방식").
 * - active가 payload에 없을 때 false로 해석하지 않는다(Foundry FormDataExtended는
 *   unchecked checkbox를 명시적 false로 포함하므로, 누락 ≠ false).
 * - max는 1 또는 2만 허용. 기존 값이 2이면 유지, 그 외는 1로 보정(기본값).
 * @param {unknown} ea 기존 extraAction 블록
 * @returns {{ active: boolean, value: number, max: number }}
 */
function normalizeExtraActionBlock(ea) {
  const base = ea && typeof ea === "object" ? ea : {};
  // active: 명시적으로 false인 경우만 false, 그 외(true / 누락)는 기존 값 우선
  const hasActiveKey = Object.prototype.hasOwnProperty.call(base, "active");
  const active = hasActiveKey ? !!base.active : false;
  // max: 2 또는 1만 허용. 기존 값이 2면 유지.
  const rawMax = Number(base.max);
  const max = rawMax === 2 ? 2 : (Object.prototype.hasOwnProperty.call(base, "max") ? 1 : 1);
  // value: 정수, 0 이상 max 이하로 클램프
  let value = Number(base.value);
  if (!Number.isFinite(value)) value = 0;
  value = Math.trunc(value);
  if (!active) return { active: false, value: 0, max };
  value = Math.min(Math.max(0, value), max);
  return { active: true, value, max };
}

/**
 * 전투 상태(행동 종료·대기·추가 행동) 기본값 및 `extraAction` 수치 정규화.
 * @param {Record<string, unknown>} c `system.conditions`
 */
function ensureConditionCombatBlocks(c) {
  if (!c || typeof c !== "object") return;

  // actionEnd: 누락 필드만 보충. 기존 active/value는 건드리지 않는다.
  c.actionEnd ??= { active: false, value: null };
  if (typeof c.actionEnd.active !== "boolean") c.actionEnd.active = !!c.actionEnd.active;
  if (!("value" in c.actionEnd)) c.actionEnd.value = null;
  else {
    const endV = c.actionEnd.value;
    if (endV === "" || endV === undefined) c.actionEnd.value = null;
    else if (endV !== null) {
      const n = Math.trunc(Number(endV) || 0);
      c.actionEnd.value = Number.isFinite(n) && n > 0 ? n : null;
    }
  }

  // actionDelay: 누락 필드만 보충. 기존 active/value는 건드리지 않는다.
  c.actionDelay ??= { active: false, value: null };
  if (typeof c.actionDelay.active !== "boolean") c.actionDelay.active = !!c.actionDelay.active;
  if (!("value" in c.actionDelay)) c.actionDelay.value = null;
  else {
    const delayV = c.actionDelay.value;
    if (delayV === "" || delayV === undefined) c.actionDelay.value = null;
    else if (delayV !== null) {
      const n = Math.trunc(Number(delayV) || 0);
      c.actionDelay.value = Number.isFinite(n) && n > 0 ? n : null;
    }
  }

  // extraAction: 객체를 교체하지 않고 누락 키만 보충한다.
  // normalizeExtraActionBlock 결과로 교체하면, 부분 업데이트 시 active가 누락돼
  // 체크가 꺼지는 문제가 발생하므로 ??= 방식만 사용한다.
  if (!c.extraAction || typeof c.extraAction !== "object") {
    c.extraAction = { active: false, value: 0, max: 1 };
  } else {
    const ea = c.extraAction;
    if (!("active" in ea)) ea.active = false;
    else if (typeof ea.active !== "boolean") ea.active = !!ea.active;
    if (!("max" in ea)) ea.max = 1;
    else {
      const maxN = Number(ea.max);
      if (maxN !== 2) ea.max = 1;
    }
    if (!("value" in ea)) ea.value = 0;
    else {
      let v = Math.trunc(Number(ea.value) || 0);
      if (!Number.isFinite(v)) v = 0;
      ea.value = Math.min(Math.max(0, v), ea.max);
    }
  }
}

function ensureActorSystemDefaults(system) {
  const s = system ?? {};
  s.attributes ??= {};
  const a = s.attributes;

  a.encroachment ??= { type: "-", value: 0, dice: 0, level: 0, init: { input: 0, value: 0 } };
  a.encroachment.init ??= { input: 0, value: 0 };
  // 명목상 상한(리소스 UI 등에서 사용). HP와 달리 `value`는 max를 초과할 수 있으며, 여기서 클램프하지 않는다.
  if (a.encroachment.max === undefined || a.encroachment.max === null) a.encroachment.max = 100;
  else {
    const m = Number(a.encroachment.max);
    a.encroachment.max = Number.isFinite(m) ? Math.max(0, Math.trunc(m)) : 100;
  }
  applyEncroachmentDerived(a.encroachment);
  a.critical ??= { min: 10 };
  a.dice ??= { view: "major" };

  a.hp ??= { value: 0, max: 20 };
  a.init ??= { value: 0 };
  a.move ??= { battle: 0, full: 0 };
  a.armor ??= { value: 0 };
  a.evasion ??= { value: 0, active: true };
  if (a.evasion && typeof a.evasion === "object") {
    if (a.evasion.active === undefined && typeof a.evasion.disabled === "boolean") {
      a.evasion.active = !a.evasion.disabled;
    }
    if (a.evasion.active === undefined) a.evasion.active = true;
  }
  a.saving ??= { value: 0, max: 0 };
  a.exp ??= { total: 0, now: 0, init: 0, append: 0 };
  a.stock ??= { max: 0, remain: 0 };
  a.cast ??= { dice: 0, add: 0, eibon: 1 };

  for (const id of DX3RD_ACTOR_ABILITY_IDS) {
    a[id] ??= { dice: 0, value: 0, syndrome: 0, works: 0, item: 0, point: 0, add: 0 };
    // 구 데이터 호환: item(효과) 필드 기본값
    if (a[id] && typeof a[id] === "object" && a[id].item === undefined) a[id].item = 0;
  }

  a.skills ??= {};
  // 기본 기능은 모든 Actor가 사용할 수 있으므로 부분 누락된 구 데이터도 준비 단계에서 Lv.0 행으로 보완한다.
  // prepare 단계의 보완일 뿐 DB에 강제로 저장하지 않는다.
  for (const [base, keys] of Object.entries(DX3RD_ABILITY_SKILLS)) {
    for (const key of keys) {
      a.skills[key] ??= {
        name: `DX3rd.${key}`,
        value: 0,
        base,
        works: 0,
        item: 0,
        point: 0,
        add: 0
      };
    }
  }

  if (typeof game !== "undefined" && game.settings?.get?.("dx3rd-fvtt", "crcMode")) {
    a.skills.cthulhu ??= { name: "DX3rd.cthulhu", value: 0, base: "mind", works: 0, item: 0, point: 0, add: 0 };
  }

  const builtinSkillKeys = new Set([
    "melee",
    "evade",
    "shot",
    "perception",
    "rc",
    "will",
    "cthulhu",
    "negotiation",
    "procure"
  ]);
  for (const [k, sk] of Object.entries(a.skills || {})) {
    if (!sk || typeof sk !== "object") continue;
    const nm = sk.name;
    if (nm === undefined || nm === null || String(nm).trim() === "") {
      sk.name = builtinSkillKeys.has(k) ? `DX3rd.${k}` : k;
    }
    if (sk.value === undefined) sk.value = 0;
    if (sk.works === undefined) sk.works = 0;
    if (sk.item === undefined) sk.item = 0;
    if (sk.point === undefined) sk.point = 0;
    if (sk.add === undefined) sk.add = 0;
  }

  s.conditions ??= {};
  migrateLegacyConditionKeysInPlace(s.conditions);
  ensureConditionCombatBlocks(s.conditions);

  s.conditions.berserk ??= { active: false, type: "-" };
  try {
    const b = s.conditions.berserk;
    if (b?.type === "normal") b.type = "-";
    if (typeof game !== "undefined" && game.settings?.get?.("dx3rd-fvtt", "urgeOption") !== true) {
      if (b && b.type !== undefined && b.type !== null && String(b.type) !== "-") b.type = "-";
    }
  } catch (_e) {
    /* settings 미준비 */
  }

  s.details ??= {};
  const det = s.details;
  det.cover ??= "";
  det.ancestry ??= "";
  det.experience ??= "";
  det.meet ??= "";
  det.awaken ??= "";
  det.impulse ??= "-";
  /** 디테일「변이 폭주」체크: 폭주를 받을 때 `impulse` 유형을 `conditions.berserk.type`에 반영할지 */
  det.mutationBerserkApplyImpulse ??= false;
  det.desire ??= "";

  return s;
}

function ensureActorPresentationDefaults(actorLike) {
  if (!actorLike) return actorLike;
  actorLike.breed ??= "-";
  actorLike.workList ??= [];
  actorLike.syndromeList ??= [];
  actorLike.comboList ??= [];
  actorLike.effectList ??= [];
  actorLike.easyEffectList ??= [];
  actorLike.extraEffectList ??= [];
  actorLike.spellList ??= [];
  actorLike.psionicsList ??= [];
  actorLike.weaponList ??= [];
  actorLike.protectList ??= [];
  actorLike.vehicleList ??= [];
  actorLike.grimoireList ??= [];
  actorLike.connectionList ??= [];
  actorLike.etcList ??= [];
  actorLike.expendableList ??= [];
  actorLike.fixedLoisList ??= [];
  actorLike.loisList ??= [];
  actorLike.memoryLoisList ??= [];
  actorLike.recordList ??= [];
  actorLike.applied ??= [];
  return actorLike;
}

/**
 * 시트 템플릿용: 임베디드 아이템을 타입별 목록으로 묶는다.
 * `ensureActorPresentationDefaults` 이후, 액터 문서(`items` 보유)에 대해 호출한다.
 * 신드롬·워크스·레코드 전용 가공은 시트 쪽에서 별도로 덮어쓴다.
 * @param {Actor} actorLike
 */
function assignActorEmbeddedItemListsForSheet(actorLike) {
  if (!actorLike?.items) return;
  const sortFn = (a, b) => (a.sort ?? 0) - (b.sort ?? 0);
  const byType = (type) => Array.from(actorLike.items.filter((i) => i.type === type)).sort(sortFn);

  /** 이펙트: 타입은 `power` 하나, `system.powerType` 으로 normal / easy / extra 구분(레거시 system.type 폴백) */
  const powerSubtype = (item) => String(item.system?.powerType ?? item.system?.type ?? "normal");
  const powers = byType("power");
  actorLike.comboList = byType("combo");
  actorLike.spellList = byType("spell");
  actorLike.psionicsList = byType("psionic");
  actorLike.powerList = powers.filter((i) => powerSubtype(i) === "normal");
  /** 과거 실험적으로 문서 타입만 easy/extra 였던 항목도 동일 열에 표시 */
  actorLike.easyPowerList = [...powers.filter((i) => powerSubtype(i) === "easy"), ...byType("easy")].sort(sortFn);
  actorLike.extraPowerList = [...powers.filter((i) => powerSubtype(i) === "extra"), ...byType("extra")].sort(sortFn);

  actorLike.weaponList = byType("weapon");
  actorLike.protectList = byType("protect");
  actorLike.vehicleList = byType("vehicle");
  actorLike.grimoireList = byType("grimoire");
  actorLike.connectionList = byType("connection");
  actorLike.etcList = byType("etc");
  actorLike.expendableList = byType("expendable");
  {
    const all = byType("lois");
    const typeOf = (i) => String(i?.system?.type ?? "-").trim() || "-";
    const isMemory = (i) => typeOf(i) === "M";
    const isFixed = (i) => i?.system?.fixedCheck === true;
    actorLike.memoryLoisList = all.filter(isMemory);
    actorLike.fixedLoisList = all.filter((i) => !isMemory(i) && isFixed(i));
    actorLike.loisList = all.filter((i) => !isMemory(i) && !isFixed(i));
  }
  actorLike.recordList = byType("record");
  actorLike.applied = byType("applied");
}

/**
 * 효과 아이템 활성 행에서 합산한 가드·경감 + 장갑 값.
 * @param {Actor} actor
 * @returns {{ armor: number, guard: number, reduce: number }}
 */
function dx3rdDefenseTotalsForActor(actor) {
  const attrs = actor?.system?.attributes;
  if (!attrs || typeof attrs !== "object") return { armor: 0, guard: 0, reduce: 0 };
  let guardFromActive = 0;
  let reduceFromActive = 0;
  for (const item of actor.items) {
    if (!Boolean(item.system?.active?.state)) continue;
    const fxRows = Array.isArray(item.system?.attributes) ? item.system.attributes : [];
    for (const row of fxRows) {
      const attrId = String(row?.attribute ?? "").trim();
      if ((attrId === "guard" || attrId === "reduce") && dx3rdShouldSkipSourceRollSnapshotRow(actor, item, row)) continue;
      const n = evalItemAddFormula(actor, item, row?.formula);
      if (!Number.isFinite(n)) continue;
      if (attrId === "guard") guardFromActive += n;
      else if (attrId === "reduce") reduceFromActive += n;
    }
  }
  return {
    armor: Math.max(0, Math.trunc(Number(attrs.armor?.value) || 0)),
    guard: Math.max(0, Math.trunc(guardFromActive)),
    reduce: Math.max(0, Math.trunc(reduceFromActive))
  };
}

/**
 * 가드에 쓸 무기 목록 — 가드 > 0, 미파괴, 장착 우선·이름 순.
 * @param {Actor} actor
 * @returns {{ id: string, name: string, guard: number, equipment: boolean }[]}
 */
function dx3rdWeaponGuardRowsForActor(actor) {
  /** @type {{ id: string, name: string, guard: number, equipment: boolean }[]} */
  const rows = [];
  for (const item of actor.items) {
    if (item.type !== "weapon") continue;
    if (item.system?.broken === true) continue;
    const g = Math.trunc(evalItemAddFormula(actor, item, item.system?.guard));
    if (!Number.isFinite(g) || g <= 0) continue;
    rows.push({
      id: item.id,
      name: item.name ?? "",
      guard: Math.max(0, g),
      equipment: item.system?.equipment === true
    });
  }
  rows.sort((a, b) => {
    if (a.equipment !== b.equipment) return a.equipment ? -1 : 1;
    return String(a.name).localeCompare(String(b.name), game.i18n?.lang ?? undefined);
  });
  return rows;
}

/**
 * 데미지 적용 다이얼로그용 최종 피해량 (정수, 0 미만은 0).
 * @param {number} baseDamage 롤 합계(기본 데미지)
 * @param {object} opts
 * @param {boolean} [opts.useGuard]
 * @param {number} [opts.guardSubtract] 가드 실행 시 차감할 가드 합
 * @param {number} [opts.armor]
 * @param {number} [opts.penetrate] 장갑 무시(상한은 장갑치)
 * @param {number} [opts.coveringCount] 커버링 인원 n → 배수 (n+1)
 * @param {number} [opts.reduce] 데미지 경감
 * @returns {number}
 */
function dx3rdComputeFinalDamageTaken(baseDamage, opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  let d = Number(baseDamage);
  if (!Number.isFinite(d)) return NaN;
  d = Math.trunc(d);
  if (o.useGuard === true) {
    d -= Math.max(0, Math.trunc(Number(o.guardSubtract) || 0));
  }
  d = Math.max(0, d);
  const arm = Math.max(0, Math.trunc(Number(o.armor) || 0));
  const pen = Math.max(0, Math.trunc(Number(o.penetrate) || 0));
  const ignored = Math.min(arm, pen);
  const armorEff = Math.max(0, arm - ignored);
  d -= armorEff;
  d = Math.max(0, d);
  const n = Math.max(0, Math.trunc(Number(o.coveringCount) || 0));
  d *= n + 1;
  d -= Math.max(0, Math.trunc(Number(o.reduce) || 0));
  return Math.max(0, Math.trunc(d));
}

/**
 * 액터 마술 주사위 합계 — `attributes.cast` 기준.
 * @param {foundry.documents.Actor} actor
 * @returns {{ dice: number, add: number, eibon: number }}
 */
function dx3rdSpellTotalsForActor(actor) {
  const cast = actor?.system?.attributes?.cast;
  if (cast && typeof cast === "object") {
    return {
      dice: Math.max(0, Math.trunc(Number(cast.dice) || 0)),
      add: Math.trunc(Number(cast.add) || 0),
      eibon: Math.max(2, Math.trunc(Number(cast.eibon) || 10))
    };
  }
  return { dice: 0, add: 0, eibon: 10 };
}

/**
 * 아이템 침식 비용 공식 → 숫자 결과(주사위 포함 가능).
 * - 빈 값/`-`/`0`은 0으로 처리
 * - 그 외는 Foundry `Roll` 공식으로 평가
 * @param {unknown} raw
 * @param {{ rollData?: object }} [options]
 * @returns {Promise<{ total: number, roll: Roll | null, formula: string }>}
 */
async function dx3rdEvaluateEncroachmentFormula(raw, options = {}) {
  const s = String(raw ?? "").trim();
  if (!s || s === "-" || s === "0") return { total: 0, roll: null, formula: "0" };
  if (/^-?\d+$/.test(s)) {
    const n = Math.trunc(Number(s) || 0);
    return { total: n, roll: null, formula: String(n) };
  }
  try {
    const roll = await Roll.create(s, options.rollData ?? {}).evaluate();
    const t = Math.trunc(Number(roll.total) || 0);
    return { total: t, roll, formula: s };
  } catch (e) {
    // 공식이 깨졌으면 무시하지 말고 사용자에게 알림(근본 원인 드러내기)
    const msg = e instanceof Error ? e.message : String(e);
    ui.notifications?.error?.(msg);
    throw e;
  }
}

/**
 * `표기|루비` — 채팅·알림용 표기만.
 * @param {foundry.documents.Item | null | undefined} item
 * @returns {string}
 */
function dx3rdItemUseDisplayName(item) {
  const raw = String(item?.name ?? "");
  const cut = raw.includes("|") ? raw.split("|")[0].trim() : raw.trim();
  return cut || raw.trim() || "";
}

/**
 * 무기·방어구·비클은 개별 라벨, 그 외(및 일반 아이템)은 `DX3rd.Items.Item`.
 * @param {foundry.documents.Item | null | undefined} item
 * @returns {string}
 */
function dx3rdItemUseCategoryLabelKey(item) {
  const t = item?.type;
  if (t === "weapon") return "DX3rd.Items.Weapon";
  if (t === "vehicle") return "DX3rd.Items.Vehicle";
  if (t === "protect") return "DX3rd.Items.Protect";
  if (t === "spell") return "DX3rd.Items.Spell";
  if (t === "power") return "DX3rd.Items.Power";
  if (t === "combo") return "DX3rd.Items.Combo";
  if (t === "psionic") return "DX3rd.Items.Psionic";
  return "DX3rd.Items.Item";
}

/**
 * 술식·이펙트·콤보·사이오닉은 《》, 그 외는 〈〉 알림/인포용.
 * @param {foundry.documents.Item | null | undefined} item
 * @returns {"book"|"angle"}
 */
function dx3rdItemUseBracketStyle(item) {
  const t = item?.type;
  return t === "spell" || t === "power" || t === "combo" || t === "psionic" ? "book" : "angle";
}

/**
 * HP 비용 부족 — 인포 채팅(빨간 톤). `Chat.ItemUseFailHpAngle` / `Chat.ItemUseFailHpBook`
 * @param {foundry.documents.Actor} actor
 * @param {foundry.documents.Item} item
 * @returns {Promise<void>}
 */
async function dx3rdNotifyItemUseHpInsufficient(actor, item) {
  if (!item) return;
  const infoChat = window.DX3rdInfoChat;
  if (!infoChat?.post || typeof infoChat.post !== "function") return;
  const nameEsc = foundry.utils.escapeHTML(dx3rdItemUseDisplayName(item));
  const kind = game.i18n.localize(dx3rdItemUseCategoryLabelKey(item));
  const key = dx3rdItemUseBracketStyle(item) === "book" ? "Chat.ItemUseFailHpBook" : "Chat.ItemUseFailHpAngle";
  const line = game.i18n.format(key, { kind, name: nameEsc });
  await infoChat.post(actor, line, { variant: "error" });
}

/**
 * 확장 탭 사용 비용 — 인포 채팅(무기·비클·방어구·기타·일회용, 〈〉).
 * @param {foundry.documents.Actor} actor
 * @param {foundry.documents.Item} item
 * @param {{ ok?: boolean, hp?: number, encroach?: number, rollsHp?: Roll[], rollsEnc?: Roll[] }} res
 */
async function dx3rdPostItemUseExtensionInfoChats(actor, item, res) {
  if (!res || res.ok === false) return;
  const infoChat = window.DX3rdInfoChat;
  if (!infoChat?.post || typeof infoChat.post !== "function") return;
  const nameEsc = foundry.utils.escapeHTML(dx3rdItemUseDisplayName(item));
  const kind = game.i18n.localize(dx3rdItemUseCategoryLabelKey(item));
  const hp = Math.max(0, Math.trunc(Number(res.hp) || 0));
  const enc = Math.trunc(Number(res.encroach) || 0);
  const rollsHp = Array.isArray(res.rollsHp) ? res.rollsHp.filter(Boolean) : [];
  const rollsEnc = Array.isArray(res.rollsEnc) ? res.rollsEnc.filter(Boolean) : [];
  if (hp > 0) {
    const line = game.i18n.format("Chat.ItemUseHpCostInfoAngle", { kind, name: nameEsc, hp });
    await infoChat.post(actor, line, rollsHp.length ? { rolls: rollsHp } : {});
  }
  if (enc !== 0) {
    const line = game.i18n.format("Chat.ItemUseEncroachCostInfoAngle", { kind, name: nameEsc, encroach: enc });
    await infoChat.post(actor, line, rollsEnc.length ? { rolls: rollsEnc } : {});
  }
}

/**
 * 콤보·이펙트·술식·사이오닉 — 인포 채팅(《》) HP / 침식 각각.
 * @param {foundry.documents.Actor} actor
 * @param {foundry.documents.Item} item
 * @param {{ hp?: number, rollsHp?: Roll[], encroach?: number, rollsEnc?: Roll[] }} opts
 */
async function dx3rdPostItemUseBookStyleCostInfoChats(actor, item, opts) {
  const infoChat = window.DX3rdInfoChat;
  if (!infoChat?.post || typeof infoChat.post !== "function") return;
  const nameEsc = foundry.utils.escapeHTML(dx3rdItemUseDisplayName(item));
  const kind = game.i18n.localize(dx3rdItemUseCategoryLabelKey(item));
  const hp = Math.max(0, Math.trunc(Number(opts?.hp) || 0));
  const enc = Math.trunc(Number(opts?.encroach) || 0);
  const rollsHp = Array.isArray(opts?.rollsHp) ? opts.rollsHp.filter(Boolean) : [];
  const rollsEnc = Array.isArray(opts?.rollsEnc) ? opts.rollsEnc.filter(Boolean) : [];
  if (hp > 0) {
    const line = game.i18n.format("Chat.ItemUseHpCostInfoBook", { kind, name: nameEsc, hp });
    await infoChat.post(actor, line, rollsHp.length ? { rolls: rollsHp } : {});
  }
  if (enc !== 0) {
    const line = game.i18n.format("Chat.ItemUseEncroachCostInfo", { kind, name: nameEsc, encroach: enc });
    await infoChat.post(actor, line, rollsEnc.length ? { rolls: rollsEnc } : {});
  }
}

/**
 * 준비된 비용 결과의 인포 채팅을 기존 형식으로 출력한다.
 * prepareOnly 판정 경로에서 실제 Roll 메시지 뒤에 비용 채팅을 출력할 때 사용한다.
 * 비용 계산/훅을 다시 실행하지 않는다.
 * @param {foundry.documents.Actor} actor
 * @param {foundry.documents.Item} item
 * @param {{ ok?: boolean, hp?: number, encroach?: number, total?: number, rollsHp?: Roll[], rollsEnc?: Roll[], rolls?: Roll[] }} res
 */
async function dx3rdPostPreparedItemCostInfo(actor, item, res) {
  if (!actor || !item || !res || res.ok === false) return;
  const t = String(item.type ?? "").trim();
  if (["weapon", "vehicle", "protect", "etc", "expendable"].includes(t)) {
    await dx3rdPostItemUseExtensionInfoChats(actor, item, res);
    return;
  }

  const hp = Math.max(0, Math.trunc(Number(res.hp) || 0));
  const enc = Math.trunc(Number(res.encroach ?? res.total) || 0);
  const rollsHp = Array.isArray(res.rollsHp) ? res.rollsHp.filter(Boolean) : [];
  const rollsEnc = Array.isArray(res.rollsEnc)
    ? res.rollsEnc.filter(Boolean)
    : Array.isArray(res.rolls)
      ? res.rolls.filter(Boolean)
      : [];

  if (t === "power" || t === "combo" || t === "psionic") {
    if (hp > 0 || enc !== 0) {
      await dx3rdPostItemUseBookStyleCostInfoChats(actor, item, { hp, rollsHp, encroach: enc, rollsEnc });
      return;
    }
    const infoChat = window.DX3rdInfoChat;
    if (infoChat?.post && typeof infoChat.post === "function") {
      const kind = foundry.utils.escapeHTML(game.i18n.localize(dx3rdItemUseCategoryLabelKey(item)));
      const name = foundry.utils.escapeHTML(dx3rdItemUseDisplayName(item));
      await infoChat.post(actor, game.i18n.format("Chat.ItemUseInfoBook", { kind, name }));
    }
    return;
  }

  if (t === "spell") {
    const infoChat = window.DX3rdInfoChat;
    if (!infoChat?.post || typeof infoChat.post !== "function") return;
    const kind = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Items.Spell"));
    const name = foundry.utils.escapeHTML(dx3rdItemUseDisplayName(item));
    if (enc !== 0) {
      const line = game.i18n.format("Chat.ItemUseEncroachCostInfo", { kind, name, encroach: enc });
      await infoChat.post(actor, line, rollsEnc.length ? { rolls: rollsEnc } : {});
    } else {
      await infoChat.post(actor, game.i18n.format("Chat.ItemUseInfoBook", { kind, name }));
    }
  }
}

/**
 * 확장 탭 `system.extension.actionCosts` — 침식·HP 추가 비용.
 * - 무기·비클: 공격/가드/사용(`mode`)별 6필드.
 * - 방어구·기타·일회용: 사용 침식·사용 HP만 (`mode`는 `"use"`만 적용).
 * HP 비용을 먼저 검증·차감한 뒤 침식률을 적용한다. HP로 지불 불가면 침식도 적용하지 않는다.
 * 술식 `encroach.value`와 동일하게 `dx3rdEvaluateEncroachmentFormula`로 평가.
 *
 * @param {foundry.documents.Actor} actor
 * @param {foundry.documents.Item} item
 * @param {{ mode: "attack"|"guard"|"use", prepareOnly?: boolean }} options
 * @returns {Promise<{ ok: boolean, reason?: string, encroach: number, hp: number, rolls: Roll[], rollsHp: Roll[], rollsEnc: Roll[] }>}
 */
async function _dx3rdApplyItemCostExtension(actor, item, options = {}) {
  const rolls = [];
  const rollsHp = [];
  const rollsEnc = [];
  if (!actor || !item) {
    return { ok: true, encroach: 0, hp: 0, rolls, rollsHp, rollsEnc };
  }
  const t = item.type;
  const mode = String(options.mode ?? "").trim();
  const U = window.DX3rdItemUtils;

  if (t === "weapon") {
    U?.ensureWeaponSystemDefaults?.(item.system, item);
  } else if (t === "vehicle") {
    U?.ensureVehicleSystemDefaults?.(item.system, item);
  } else if (t === "protect") {
    U?.ensureProtectSystemDefaults?.(item.system, item);
    if (mode !== "use") return { ok: true, encroach: 0, hp: 0, rolls, rollsHp, rollsEnc };
  } else if (t === "etc") {
    U?.ensureEtcSystemDefaults?.(item.system, item);
    if (mode !== "use") return { ok: true, encroach: 0, hp: 0, rolls, rollsHp, rollsEnc };
  } else if (t === "expendable") {
    U?.ensureExpendableSystemDefaults?.(item.system, item);
    if (mode !== "use") return { ok: true, encroach: 0, hp: 0, rolls, rollsHp, rollsEnc };
  } else {
    return { ok: true, encroach: 0, hp: 0, rolls, rollsHp, rollsEnc };
  }

  const ac = item.system?.extension?.actionCosts;
  if (!ac || typeof ac !== "object") {
    return { ok: true, encroach: 0, hp: 0, rolls, rollsHp, rollsEnc };
  }

  let encRaw = "0";
  let hpRaw = "0";

  if (t === "weapon" || t === "vehicle") {
    if (mode === "attack") {
      encRaw = String(ac.attackEncroach ?? "0");
      hpRaw = String(ac.attackHpCost ?? "0");
    } else if (mode === "guard") {
      encRaw = String(ac.guardEncroach ?? "0");
      hpRaw = String(ac.guardHpCost ?? "0");
    } else if (mode === "use") {
      encRaw = String(ac.useEncroach ?? "0");
      hpRaw = String(ac.useHpCost ?? "0");
    } else {
      return { ok: true, encroach: 0, hp: 0, rolls, rollsHp, rollsEnc };
    }
  } else {
    encRaw = String(ac.useEncroach ?? "0");
    hpRaw = String(ac.useHpCost ?? "0");
  }

  const hpEval = await dx3rdEvaluateEncroachmentFormula(hpRaw, { rollData: { actor, item } });
  if (hpEval.roll) {
    rolls.push(hpEval.roll);
    rollsHp.push(hpEval.roll);
  }
  const hpTotal = Math.max(0, Math.trunc(Number(hpEval.total) || 0));

  if (hpTotal > 0) {
    const curHp = Math.trunc(Number(actor.system?.attributes?.hp?.value ?? 0) || 0);
    if (!(curHp > hpTotal)) {
      await dx3rdNotifyItemUseHpInsufficient(actor, item);
      return {
        ok: false,
        reason: "hp_insufficient",
        encroach: 0,
        hp: hpTotal,
        rolls,
        rollsHp,
        rollsEnc
      };
    }
  }

  // HP와 침식 수식 모두 평가에 성공한 뒤 한 번에 커밋한다.
  // 뒤쪽 수식 오류 때문에 HP만 먼저 차감되는 부분 적용을 방지한다.
  const encEval = await dx3rdEvaluateEncroachmentFormula(encRaw, { rollData: { actor, item } });
  if (encEval.roll) {
    rolls.push(encEval.roll);
    rollsEnc.push(encEval.roll);
  }
  const encTotal = Math.trunc(Number(encEval.total) || 0);

  if (options.prepareOnly === true) {
    return {
      ok: true,
      encroach: encTotal,
      hp: hpTotal,
      rolls,
      rollsHp,
      rollsEnc
    };
  }

  const extCostPatch = {};
  if (hpTotal > 0) {
    const curHp = Math.trunc(Number(actor.system?.attributes?.hp?.value ?? 0) || 0);
    extCostPatch["system.attributes.hp.value"] = curHp - hpTotal;
  }
  if (encTotal !== 0 && actor.type !== "npc") {
    const prevEnc = Math.trunc(Number(actor.system?.attributes?.encroachment?.value ?? 0) || 0);
    extCostPatch["system.attributes.encroachment.value"] = prevEnc + encTotal;
  }
  if (Object.keys(extCostPatch).length) {
    await actor.update(extCostPatch, { dx3rdSilentHpChat: true });
  }

  return {
    ok: true,
    encroach: encTotal,
    hp: hpTotal,
    rolls,
    rollsHp,
    rollsEnc
  };
}

/**
 * 콤보/이펙트/술식/사이오닉 공통 — 아이템 사용에 따른 침식률 증가(및 사이오닉 HP 비용) 적용.
 * 이펙트·콤보: `system.extension.actionCosts.useHpCost`(확장 추가 HP)를 기본 침식보다 먼저 처리한다.
 * 사이오닉은 `system.hp.cost`를 먼저 처리하고, 실패 시 침식을 적용하지 않는다.
 * 확장 포인트: `Hooks.callAll("dx3rdEncroachmentCost", ctx)` — ctx를 변형해 추가 파트를 더할 수 있다.
 *
 * @param {foundry.documents.Actor} actor
 * @param {foundry.documents.Item} item
 * @param {{ postInfoChat?: boolean, weaponItemIds?: string[], prepareOnly?: boolean }} [options]
 * @returns {Promise<{ ok?: boolean, reason?: string, total: number, parts: { label: string, total: number, formula: string, roll?: Roll | null }[], rolls: Roll[], hp?: number, rollsHp?: Roll[] }>}
 */
async function _dx3rdApplyItemCostBook(actor, item, options = {}) {
  if (!actor || !item) return { ok: true, total: 0, parts: [], rolls: [] };
  const t = String(item.type ?? "").trim();
  const sys = item.system ?? {};

  let hpApplied = 0;
  /** @type {Roll[]} */
  let rollsHp = [];

  const _comboC = typeof window !== "undefined" ? window.DX3rdComboUtils : null;
  const _comboHasMembers =
    t === "combo" &&
    Boolean(_comboC && (_comboC.getComboMemberPowerIds?.(item)?.length ?? 0) > 0);

  if (t === "power" || t === "combo") {
    const ac = sys.extension?.actionCosts;
    let hpExtRaw = ac && typeof ac === "object" ? String(ac.useHpCost ?? "0") : "0";
    if (_comboHasMembers && _comboC) {
      hpExtRaw = _comboC.getAggregatedBookUseHpString(actor, item) || "0";
    }
    if ((t === "combo" || t === "power") && _comboC) {
      // 공격 비용은 원본 weaponSlot이 아니라 이번 사용에서 확정된 실제 무기/비클을 기준으로 한다.
      const weaponHpRaw = _comboC.getAggregatedWeaponAttackHpString?.(actor, item, options.weaponItemIds) ?? "0";
      if (weaponHpRaw && weaponHpRaw !== "0") {
        hpExtRaw =
          hpExtRaw === "0" ? weaponHpRaw
          : _comboC.mergeEncroachOrHpFormulasForDisplay([hpExtRaw, weaponHpRaw]);
      }
    }
    const hpExtEval = await dx3rdEvaluateEncroachmentFormula(hpExtRaw, { rollData: { actor, item } });
    const hpExtTotal = Math.max(0, Math.trunc(Number(hpExtEval.total) || 0));
    if (hpExtEval.roll) rollsHp.push(hpExtEval.roll);
    if (hpExtTotal > 0) {
      const curHp = Math.trunc(Number(actor.system?.attributes?.hp?.value ?? 0) || 0);
      if (!(curHp > hpExtTotal)) {
        await dx3rdNotifyItemUseHpInsufficient(actor, item);
        return {
          ok: false,
          reason: "hp_insufficient",
          total: 0,
          parts: [],
          rolls: [],
          rollsHp,
          hp: 0
        };
      }
      hpApplied = hpExtTotal;
    }
  }

  if (t === "psionic") {
    let psionicHpRaw = String(sys.hp?.cost ?? "0");
    if (_comboC) {
      const weaponHpRaw = _comboC.getAggregatedWeaponAttackHpString?.(actor, item, options.weaponItemIds) ?? "0";
      if (weaponHpRaw && weaponHpRaw !== "0") {
        psionicHpRaw =
          psionicHpRaw === "0" ? weaponHpRaw
          : _comboC.mergeEncroachOrHpFormulasForDisplay([psionicHpRaw, weaponHpRaw]);
      }
    }
    const hpEval = await dx3rdEvaluateEncroachmentFormula(psionicHpRaw, { rollData: { actor, item } });
    const hpTotal = Math.max(0, Math.trunc(Number(hpEval.total) || 0));
    if (hpEval.roll) rollsHp = [hpEval.roll];
    if (hpTotal > 0) {
      const curHp = Math.trunc(Number(actor.system?.attributes?.hp?.value ?? 0) || 0);
      if (!(curHp > hpTotal)) {
        await dx3rdNotifyItemUseHpInsufficient(actor, item);
        return {
          ok: false,
          reason: "hp_insufficient",
          total: 0,
          parts: [],
          rolls: [],
          rollsHp,
          hp: 0
        };
      }
      hpApplied = hpTotal;
    }
  }

  // 타입별 기본 침식 비용 필드
  let baseRaw = "0";
  if (t === "spell") baseRaw = sys.encroach?.value ?? "0";
  else if (t === "power" || t === "combo" || t === "psionic") {
    baseRaw = sys.encroach?.cost ?? "0";
    if (_comboHasMembers && _comboC) {
      baseRaw = _comboC.getAggregatedBookEncroachString(actor, item) || "0";
    }
    if ((t === "combo" || t === "power" || t === "psionic") && _comboC) {
      // 공격 비용은 원본 weaponSlot이 아니라 이번 사용에서 확정된 실제 무기/비클을 기준으로 한다.
      const weaponEncRaw = _comboC.getAggregatedWeaponAttackEncroachString?.(actor, item, options.weaponItemIds) ?? "0";
      if (weaponEncRaw && weaponEncRaw !== "0") {
        baseRaw =
          baseRaw === "0" ? weaponEncRaw
          : _comboC.mergeEncroachOrHpFormulasForDisplay([baseRaw, weaponEncRaw]);
      }
    }
  } else return { ok: true, total: 0, parts: [], rolls: [] };

  /** @type {{ actor: foundry.documents.Actor, item: foundry.documents.Item, parts: { label: string, total: number, formula: string, roll?: Roll | null }[], total: number, rolls?: Roll[] }} */
  const ctx = {
    actor,
    item,
    parts: [],
    total: 0,
    rolls: []
  };

  const baseEval = await dx3rdEvaluateEncroachmentFormula(baseRaw, { rollData: { actor, item } });
  if (baseEval.total !== 0) {
    ctx.parts.push({
      label: "item",
      total: baseEval.total,
      formula: baseEval.formula,
      roll: baseEval.roll
    });
    ctx.total += baseEval.total;
  }
  if (baseEval.roll) ctx.rolls.push(baseEval.roll);

  // 확장: ctx.parts에 추가 파트를 push 하거나 ctx.total을 조정
  try {
    Hooks.callAll("dx3rdEncroachmentCost", ctx);
  } catch (e) {
    console.warn("dx3rd-fvtt | dx3rdEncroachmentCost hook failed", e);
  }

  const inc = Math.trunc(Number(ctx.total) || 0);
  const prepareOnly = options.prepareOnly === true;

  // prepareOnly에서는 공식/훅/HP 지불 가능 여부까지만 확정하고 Actor 데이터는 변경하지 않는다.
  const bookCostPatch = {};
  if (hpApplied > 0) {
    const curHp = Math.trunc(Number(actor.system?.attributes?.hp?.value ?? 0) || 0);
    if (!(curHp > hpApplied)) {
      await dx3rdNotifyItemUseHpInsufficient(actor, item);
      return { ok: false, reason: "hp_insufficient", total: 0, parts: [], rolls: [], rollsHp, hp: 0 };
    }
    bookCostPatch["system.attributes.hp.value"] = curHp - hpApplied;
  }
  if (inc !== 0 && actor.type !== "npc") {
    const prevEnc = Math.trunc(Number(actor.system?.attributes?.encroachment?.value ?? 0) || 0);
    bookCostPatch["system.attributes.encroachment.value"] = prevEnc + inc;
  }
  if (!prepareOnly && Object.keys(bookCostPatch).length) {
    await actor.update(bookCostPatch, { dx3rdSilentHpChat: true });
  }

  if (!prepareOnly && options.postInfoChat === true) {
    await dx3rdPostPreparedItemCostInfo(actor, item, {
      ok: true,
      hp: hpApplied,
      rollsHp,
      encroach: inc,
      total: inc,
      rolls: ctx.rolls,
      rollsEnc: ctx.rolls
    });
  }

  return {
    ok: true,
    total: inc,
    parts: ctx.parts,
    rolls: ctx.rolls,
    hp: hpApplied,
    rollsHp
  };
}

/**
 * @returns {{ ok: boolean, reason?: string, hp: number, rollsHp: Roll[], encroach: number, rollsEnc: Roll[], rolls: Roll[], total: number, parts: { label: string, total: number, formula: string, roll?: Roll | null }[] }}
 */
function _dx3rdEmptyItemCostUnified() {
  return { ok: true, hp: 0, rollsHp: [], encroach: 0, rollsEnc: [], rolls: [], total: 0, parts: [] };
}

/**
 * @param {{ ok?: boolean, reason?: string, encroach?: number, hp?: number, rolls?: Roll[], rollsHp?: Roll[], rollsEnc?: Roll[] }} r
 */
function _dx3rdUnifiedFromExtension(r) {
  if (!r) return _dx3rdEmptyItemCostUnified();
  const enc = Math.trunc(Number(r.encroach) || 0);
  return {
    ok: r.ok !== false,
    reason: r.reason,
    hp: Math.max(0, Math.trunc(Number(r.hp) || 0)),
    rollsHp: Array.isArray(r.rollsHp) ? r.rollsHp.filter(Boolean) : [],
    encroach: enc,
    rollsEnc: Array.isArray(r.rollsEnc) ? r.rollsEnc.filter(Boolean) : [],
    rolls: Array.isArray(r.rolls) ? r.rolls.filter(Boolean) : [],
    total: enc,
    parts: []
  };
}

/**
 * @param {{ ok?: boolean, reason?: string, total?: number, parts?: unknown[], rolls?: Roll[], hp?: number, rollsHp?: Roll[] }} r
 */
function _dx3rdUnifiedFromBook(r) {
  if (!r) return _dx3rdEmptyItemCostUnified();
  const enc = Math.trunc(Number(r.total) || 0);
  const rolls = Array.isArray(r.rolls) ? r.rolls.filter(Boolean) : [];
  return {
    ok: r.ok !== false,
    reason: r.reason,
    hp: Math.max(0, Math.trunc(Number(r.hp) || 0)),
    rollsHp: Array.isArray(r.rollsHp) ? r.rollsHp.filter(Boolean) : [],
    encroach: enc,
    rollsEnc: rolls,
    rolls,
    total: enc,
    parts: Array.isArray(r.parts) ? r.parts : []
  };
}

/**
 * prepareOnly로 계산한 비용들을 실제 Actor에 커밋한다.
 * 비용 공식과 dx3rdEncroachmentCost 훅은 다시 평가하지 않는다.
 * @param {foundry.documents.Actor} actor
 * @param {{ item: foundry.documents.Item, result: { ok?: boolean, hp?: number, encroach?: number, total?: number } }[]} entries
 * @param {{ phase?: "hp"|"encroachment"|"all" }} [options]
 * @returns {Promise<{ ok: boolean, reason?: string, hp: number, encroach: number }>}
 */
async function dx3rdCommitPreparedItemCosts(actor, entries, options = {}) {
  const list = Array.isArray(entries)
    ? entries.filter((e) => e?.item && e?.result)
    : [];
  const failed = list.find((e) => e.result.ok === false);
  if (failed) {
    return {
      ok: false,
      reason: String(failed.result.reason ?? "cost_prepare_failed"),
      hp: 0,
      encroach: 0
    };
  }
  const hp = list.reduce((sum, e) => sum + Math.max(0, Math.trunc(Number(e.result.hp) || 0)), 0);
  const encroach = list.reduce(
    (sum, e) => sum + Math.trunc(Number(e.result.encroach ?? e.result.total) || 0),
    0
  );
  const phase = String(options.phase ?? "all").trim();
  const commitHp = phase === "hp" || phase === "all";
  const commitEnc = phase === "encroachment" || phase === "all";

  if (!actor || !list.length) return { ok: true, hp: 0, encroach: 0 };

  if (commitHp && hp > 0) {
    const curHp = Math.trunc(Number(actor.system?.attributes?.hp?.value ?? 0) || 0);
    if (!(curHp > hp)) {
      await dx3rdNotifyItemUseHpInsufficient(actor, list[0].item);
      return { ok: false, reason: "hp_insufficient", hp, encroach };
    }
    await actor.update({ "system.attributes.hp.value": curHp - hp }, { dx3rdSilentHpChat: true });
  }

  if (commitEnc && encroach !== 0 && actor.type !== "npc") {
    const prevEnc = Math.trunc(Number(actor.system?.attributes?.encroachment?.value ?? 0) || 0);
    await actor.update(
      { "system.attributes.encroachment.value": prevEnc + encroach },
      { dx3rdSilentHpChat: true }
    );
  }

  return { ok: true, hp, encroach };
}

/**
 * 아이템 HP·침식 비용 통합 적용.
 * - 무기·비클·방어구·기타·일회용: `system.extension.actionCosts` (`mode`: attack / guard / use)
 * - 술식·이펙트·콤보·사이오닉: 기본 침식 필드 + 이펙트/콤보 확장 `useHpCost` + 사이오닉 `hp.cost` (`postInfoChat` 선택)
 * 그 외 타입은 변화 없음.
 *
 * @param {foundry.documents.Actor} actor
 * @param {foundry.documents.Item} item
 * @param {{ mode?: "attack"|"guard"|"use", postInfoChat?: boolean, weaponItemIds?: string[], prepareOnly?: boolean }} [options]
 * @returns {Promise<{ ok: boolean, reason?: string, hp: number, rollsHp: Roll[], encroach: number, rollsEnc: Roll[], rolls: Roll[], total: number, parts: { label: string, total: number, formula: string, roll?: Roll | null }[] }>}
 */
async function dx3rdApplyItemCost(actor, item, options = {}) {
  const t = item?.type;
  if (!actor || !item) return _dx3rdEmptyItemCostUnified();
  if (["weapon", "vehicle", "protect", "etc", "expendable"].includes(t)) {
    const mode = String(options.mode ?? "use").trim();
    const r = await _dx3rdApplyItemCostExtension(actor, item, { mode, prepareOnly: options.prepareOnly === true });
    return _dx3rdUnifiedFromExtension(r);
  }
  if (["spell", "power", "combo", "psionic"].includes(t)) {
    const r = await _dx3rdApplyItemCostBook(actor, item, {
      postInfoChat: options.postInfoChat === true,
      weaponItemIds: Array.isArray(options.weaponItemIds) ? options.weaponItemIds : null,
      prepareOnly: options.prepareOnly === true
    });
    return _dx3rdUnifiedFromBook(r);
  }
  return _dx3rdEmptyItemCostUnified();
}

/**
 * 확장 탭 비용만 (기존 API). 해당 타입이 아니면 무적용 결과.
 * @deprecated `dx3rdApplyItemCost` 권장
 */
async function dx3rdApplyExtensionActionCosts(actor, item, options = {}) {
  if (!item || !["weapon", "vehicle", "protect", "etc", "expendable"].includes(item.type)) {
    return { ok: true, encroach: 0, hp: 0, rolls: [], rollsHp: [], rollsEnc: [] };
  }
  return _dx3rdApplyItemCostExtension(actor, item, options);
}

/**
 * 술식·이펙트·콤보·사이오닉 침식(기존 API). 해당 타입이 아니면 무적용 결과.
 * @deprecated `dx3rdApplyItemCost` 권장
 */
async function dx3rdApplyItemUseEncroachmentCost(actor, item, options = {}) {
  if (!item || !["spell", "power", "combo", "psionic"].includes(item.type)) {
    return { ok: true, total: 0, parts: [], rolls: [] };
  }
  return _dx3rdApplyItemCostBook(actor, item, options);
}

/** @deprecated `dx3rdApplyExtensionActionCosts` / `dx3rdApplyItemCost` — 이름 호환 */
const dx3rdApplyWeaponActionCosts = dx3rdApplyExtensionActionCosts;

/**
 * 채팅(술식)에서 "발동" 클릭 시 실제 적용 처리.
 * - 자기 효과: `disable`가 있으면 `system.active.state` ON
 * - 대상 효과: `targetApplied.check`면 대상에게 applied 생성
 * - 적용되면 시스템 메시지 출력
 * @param {foundry.documents.Actor} actor
 * @param {foundry.documents.Item} item
 * @param {{ targetActorIds?: string[] | null, sourceMessage?: ChatMessage | null }} [options]
 */
async function dx3rdApplySpellEffectsForChat(actor, item, options = {}) {
  if (!actor || !item || item.type !== "spell") return;
  const sys = item.system ?? {};
  const targetRunTiming = String(options.runTiming ?? (options.invoke === true ? "afterSuccess" : "immediate")).trim();
  const rawName = String(item.name ?? "");
  const disable = String(sys.disable ?? "").trim();
  const setSelfActive = disable !== "";
  const wasSelfActive = item.system?.active?.state === true;

  if (setSelfActive && !wasSelfActive) {
    await item.update({ "system.active.state": true });
    await dx3rdRefreshSelfRollSnapshotApplied(item);
  }

  // 대상 applied 생성
  const needsTargetApplied = sys.targetApplied?.check === true;
  /** @type {foundry.documents.Actor[]} */
  const targets = [];
  if (needsTargetApplied) {
    const ids = Array.isArray(options.targetActorIds) ? options.targetActorIds : null;
    if (ids && ids.length) {
      for (const id of ids) {
        const a = game.actors?.get?.(String(id)) ?? null;
        if (a) targets.push(a);
      }
    } else {
      for (const t of game.user?.targets ?? []) {
        const a = t?.actor;
        if (a) targets.push(a);
      }
    }
  }

  let createdTargetApplied = false;
  let targetActorsForMessage = [];
  if (targets.length) {
    try {
      const fn = window.DX3rdTargetApplied?.requestCreateAppliedItemsForTargets;
      if (typeof fn === "function") {
        createdTargetApplied = (await fn(item, targets, { runTiming: targetRunTiming })) === true;
        if (createdTargetApplied) targetActorsForMessage = targets;
      }
    } catch (e) {
      console.warn("dx3rd-fvtt | targetApplied(applied item) request failed", e);
    }
  }

  if (createdTargetApplied) {
    const systemChat = window.DX3rdSystemChat;
    if (systemChat?.post && typeof systemChat.post === "function") {
      const fmt = systemChat.formatItemEffectRecipientNamesHtml;
      const cut = rawName.includes("|") ? rawName.split("|")[0].trim() : rawName.trim();
      const itemName = foundry.utils.escapeHTML(cut || rawName || "");
      const kind = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Items.Spell"));
      const fmtKey = "Chat.ItemEffectAppliedSystemBook";
      if (targetActorsForMessage.length) {
        const targetHtml =
          typeof fmt === "function"
            ? fmt(actor, false, targetActorsForMessage)
            : targetActorsForMessage.map((t) => foundry.utils.escapeHTML(String(t?.name ?? ""))).join(", ");
        // 포트레잇: 타겟(첫 번째) 액터
        const portraitActor = targetActorsForMessage[0] ?? actor;
        await systemChat.post(game.i18n.format(fmtKey, { actor: targetHtml, kind, item: itemName }), { actor: portraitActor });
      }
    }
  }

  // 소환/소환·의식: 발동 시 소환 토큰 배치
  try {
    const st = String(sys.spelltype ?? "").trim();
    const isSummon = st === "summon" || st === "summonRitual";
    // "술식 발동" 버튼을 눌렀을 때만 소환 배치 UI를 연다
    if (isSummon && options.invoke === true) {
      const uuid = String(sys.summon?.actorUuid ?? "").trim();
      if (!uuid) {
        ui.notifications?.warn?.(game.i18n.localize("Dialogs.SummonActorSelect.Empty"));
        return;
      }
      const doc = await fromUuid(uuid);
      if (!doc || doc.documentName !== "Actor") {
        ui.notifications?.warn?.(game.i18n.localize("Dialogs.SummonActorSelect.Empty"));
        return;
      }
      const summonActor = doc;
      let casterToken = null;
      try {
        const controlled = canvas?.tokens?.controlled ?? [];
        casterToken =
          controlled.find((t) => t?.actor?.id === actor.id) ??
          canvas?.tokens?.placeables?.find?.((t) => t?.actor?.id === actor.id) ??
          null;
      } catch (_e) {
        casterToken = null;
      }
      await dx3rdPlaceSummonedToken(summonActor, casterToken, { haste: !!sys.summon?.haste });
    }
  } catch (e) {
    console.warn("dx3rd-fvtt | summon place failed", e);
  }
}

/**
 * 소환 토큰 배치: 그리드 하이라이트 + 프리뷰 + 클릭으로 생성(우클릭/ESC 취소).
 * @param {foundry.documents.Actor} summonActor
 * @param {foundry.documents.TokenDocument|null} [casterToken]
 * @param {{ haste?: boolean }} [placeOptions]
 */
async function dx3rdPlaceSummonedToken(summonActor, casterToken = null, placeOptions = {}) {
  const summonHaste = !!placeOptions.haste;
  if (!canvas?.ready || !canvas?.scene) {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.CanvasNotReady"));
    return;
  }

  const grid = canvas.grid;
  const size = grid?.size ?? 100;
  const color = 0x00ff88;
  const alpha = 0.25;

  const proto = summonActor.prototypeToken?.toObject ? summonActor.prototypeToken.toObject() : (summonActor.prototypeToken ?? {});
  const w = Math.max(1, Math.trunc(Number(proto.width ?? 1) || 1));
  const h = Math.max(1, Math.trunc(Number(proto.height ?? 1) || 1));
  const texSrc = String(proto.texture?.src ?? summonActor.img ?? "").trim();
  const scaleX = Number(proto.texture?.scaleX);
  const scaleY = Number(proto.texture?.scaleY);
  const sx = Number.isFinite(scaleX) ? scaleX : 1;
  const sy = Number.isFinite(scaleY) ? scaleY : 1;

  const sprite = texSrc ? PIXI.Sprite.from(texSrc) : new PIXI.Container();
  sprite.alpha = 0.75;
  // 실제 토큰과 동일하게: 그리드 크기 * (w/h) * texture scale
  sprite.width = w * size * sx;
  sprite.height = h * size * sy;
  sprite.zIndex = 100000;
  sprite.eventMode = "none";
  // 커서가 토큰 중심에 오게: 스프라이트는 중심(anchor=0.5) 기준으로 이동
  if (sprite.anchor) sprite.anchor.set(0.5, 0.5);
  canvas.stage.sortableChildren = true;
  canvas.stage.addChild(sprite);

  // 배치 모드 동안 토큰 선택/드래그가 끼어들지 않게 임시로 토큰 레이어 인터랙션을 끈다.
  // (특히 "자기 자신과 겹쳐 놓기"에서 아래 토큰이 선택되는 문제 방지)
  const _tokensLayer = canvas.tokens;
  const _prevTokensEventMode = _tokensLayer?.eventMode;
  const _prevTokensInteractiveChildren = _tokensLayer?.interactiveChildren;
  try {
    if (_tokensLayer) {
      _tokensLayer.eventMode = "none";
      _tokensLayer.interactiveChildren = false;
    }
  } catch (_e) {
    /* ignore */
  }

  // 하이라이트(Graphics): (1) 범위(시전자 중심) (2) 배치 프리뷰(토큰 크기)
  const rangeHighlight = new PIXI.Graphics();
  rangeHighlight.zIndex = 99998;
  rangeHighlight.eventMode = "none";
  // 하이라이트는 GridLayer가 아닌 오버레이(Graphics)로 직접 그려 안정적으로 표시
  const highlight = new PIXI.Graphics();
  highlight.zIndex = 99999;
  highlight.eventMode = "none";
  const hlParent = canvas.interface ?? canvas.stage;
  hlParent.sortableChildren = true;
  hlParent.addChild(rangeHighlight);
  hlParent.addChild(highlight);

  // 범위: 시전자 토큰 "그리드 중심 칸"을 기준으로 반경 R칸 (R = 소환 토큰 size)
  const r = Math.max(w, h);
  const casterCenter = (() => {
    try {
      const t = casterToken;
      if (!t) return null;
      const ox = Number(t.document?.x ?? t.x ?? 0);
      const oy = Number(t.document?.y ?? t.y ?? 0);
      const casterW = Math.max(1, Math.trunc(Number(t.document?.width ?? 1) || 1));
      const casterH = Math.max(1, Math.trunc(Number(t.document?.height ?? 1) || 1));
      // 토큰의 "중앙 칸" 좌상단
      const cx = ox + Math.floor(casterW / 2) * size;
      const cy = oy + Math.floor(casterH / 2) * size;
      const snapped = grid?.getSnappedPosition ? grid.getSnappedPosition(cx, cy, 1) : { x: cx, y: cy };
      return { x: snapped.x, y: snapped.y };
    } catch {
      return null;
    }
  })();

  // LOS(벽) 판정: 시전자 중심 → 임의 지점(to)
  const wallBlocks = (() => {
    if (!casterCenter) return () => false;
    const from = { x: casterCenter.x + size / 2, y: casterCenter.y + size / 2 };
    const src = casterToken?.vision ?? casterToken ?? undefined;
    return (to) => {
      try {
        const poly = foundry?.canvas?.geometry?.PointSourcePolygon;
        if (poly?.testCollision) {
          const hit = poly.testCollision(from, to, { type: "sight", mode: "any", source: src });
          if (typeof hit === "boolean") return hit;
          if (Array.isArray(hit)) return hit.length > 0;
          if (hit && typeof hit === "object") return true;
          return false;
        }
        const ray = new Ray(from, to);
        const hit2 = canvas?.walls?.checkCollision?.(ray, { type: "sight", mode: "any", source: src });
        if (typeof hit2 === "boolean") return hit2;
        if (Array.isArray(hit2)) return hit2.length > 0;
        if (hit2 && typeof hit2 === "object") return true;
        return false;
      } catch {
        try {
          const backend = CONFIG?.Canvas?.polygonBackends?.sight;
          if (backend?.testCollision) {
            const hit3 = backend.testCollision(from, to, { type: "sight", mode: "any", source: src });
            if (typeof hit3 === "boolean") return hit3;
            if (Array.isArray(hit3)) return hit3.length > 0;
            if (hit3 && typeof hit3 === "object") return true;
          }
        } catch {
          /* ignore */
        }
        return false;
      }
    };
  })();

  // 배치 영역(w×h 칸) 중 하나라도 벽에 막히면 true
  const placementLosBlocked = (x, y) => {
    if (!casterCenter) return false;
    try {
      for (let ix = 0; ix < w; ix++) {
        for (let iy = 0; iy < h; iy++) {
          const to = { x: x + ix * size + size / 2, y: y + iy * size + size / 2 };
          if (wallBlocks(to)) return true;
        }
      }
      return false;
    } catch {
      return false;
    }
  };

  const drawRange = () => {
    rangeHighlight.clear();
    if (!casterCenter) return;
    try {
      rangeHighlight.beginFill(0x2f8cff, 0.12);
      const baseX = casterCenter.x;
      const baseY = casterCenter.y;

      for (let dx = -r; dx <= r; dx++) {
        for (let dy = -r; dy <= r; dy++) {
          // 사각 반경(체비셰프): max(|dx|,|dy|) <= r
          if (Math.max(Math.abs(dx), Math.abs(dy)) > r) continue;
          const x = baseX + dx * size;
          const y = baseY + dy * size;
          const to = { x: x + size / 2, y: y + size / 2 };
          if (wallBlocks(to)) continue;
          rangeHighlight.drawRect(x, y, size, size);
        }
      }
      rangeHighlight.endFill();
    } catch {
      /* ignore */
    }
  };
  drawRange();

  let last = { x: 0, y: 0 };
  const clear = () => {
    try {
      highlight.clear();
    } catch {
      /* ignore */
    }
  };

  const hasTokenCollision = (x, y) => {
    try {
      const placeables = canvas?.tokens?.placeables ?? [];
      const replaceActorId = String(summonActor?.id ?? "");
      const px1 = x;
      const py1 = y;
      const px2 = x + w * size;
      const py2 = y + h * size;
      for (const t of placeables) {
        if (!t?.document) continue;
        // 같은 액터의 기존 소환 토큰은 교체(삭제) 대상이므로 충돌 검사에서 제외
        if (replaceActorId && String(t.document.actorId ?? "") === replaceActorId) continue;
        const tx1 = Number(t.document.x ?? t.x ?? 0);
        const ty1 = Number(t.document.y ?? t.y ?? 0);
        const tw = Math.max(1, Math.trunc(Number(t.document.width ?? 1) || 1)) * size;
        const th = Math.max(1, Math.trunc(Number(t.document.height ?? 1) || 1)) * size;
        const tx2 = tx1 + tw;
        const ty2 = ty1 + th;
        const overlap = px1 < tx2 && px2 > tx1 && py1 < ty2 && py2 > ty1;
        if (overlap) return true;
      }
      return false;
    } catch {
      return false;
    }
  };

  const render = (x, y) => {
    last = { x, y };
    clear();
    const within = (() => {
      if (!casterCenter) return true;
      const cx = casterCenter.x;
      const cy = casterCenter.y;
      const gx = Math.round((x + (w * size) / 2) / size) * size;
      const gy = Math.round((y + (h * size) / 2) / size) * size;
      const dx = Math.round((gx - cx) / size);
      const dy = Math.round((gy - cy) / size);
      return Math.max(Math.abs(dx), Math.abs(dy)) <= r;
    })();
    const blocked = hasTokenCollision(x, y);
    const losBlocked = placementLosBlocked(x, y);
    const ok = within && !blocked && !losBlocked;
    const c = ok ? color : 0xff3355;
    const a = ok ? alpha : 0.12;
    try {
      highlight.beginFill(c, a);
      for (let ix = 0; ix < w; ix++) {
        for (let iy = 0; iy < h; iy++) {
          highlight.drawRect(x + ix * size, y + iy * size, size, size);
        }
      }
      highlight.endFill();
    } catch {
      /* ignore */
    }
    // 스프라이트는 중심 기준이므로 중앙으로 이동 (스케일 반영된 px 크기 기준)
    sprite.position.set(x + (w * size) / 2, y + (h * size) / 2);
  };

  const snapFromEvent = (ev) => {
    const p = ev.data?.getLocalPosition?.(canvas.stage) ?? { x: 0, y: 0 };
    // 크로스헤어(포인터)가 토큰 "중심"에 오도록:
    // 포인터 기준으로 토큰 좌상단을 계산 → 그 좌상단을 그리드에 스냅
    const tlx = p.x - (w * size) / 2;
    const tly = p.y - (h * size) / 2;
    if (grid?.getSnappedPosition) {
      const snapped = grid.getSnappedPosition(tlx, tly, 1);
      return { x: snapped.x, y: snapped.y };
    }
    // fallback: 수동 스냅(그리드가 비정상일 때)
    const snap = (v) => Math.round(v / size) * size;
    return { x: snap(tlx), y: snap(tly) };
  };

  const onMove = (ev) => {
    const { x, y } = snapFromEvent(ev);
    render(x, y);
  };

  const cleanup = () => {
    clear();
    try {
      rangeHighlight.clear();
    } catch {
      /* ignore */
    }
    try {
      if (_tokensLayer) {
        _tokensLayer.eventMode = _prevTokensEventMode ?? "static";
        _tokensLayer.interactiveChildren =
          _prevTokensInteractiveChildren === undefined ? true : _prevTokensInteractiveChildren;
      }
    } catch (_e) {
      /* ignore */
    }
    try {
      canvas.stage.off("pointermove", onMove);
      canvas.stage.off("pointerdown", onDown);
    } catch {
      /* ignore */
    }
    try {
      window.removeEventListener("keydown", onKeyDown);
    } catch {
      /* ignore */
    }
    try {
      sprite.destroy?.({ children: true });
    } catch {
      /* ignore */
    }
    try {
      highlight.destroy?.({ children: true });
    } catch {
      /* ignore */
    }
    try {
      rangeHighlight.destroy?.({ children: true });
    } catch {
      /* ignore */
    }
  };

  const onKeyDown = (e) => {
    if (e.key === "Escape") {
      cleanup();
    }
  };

  const resetSummonActorState = async () => {
    try {
      const a = summonActor;
      if (!a) return;
      if (!a.isOwner && !game.user?.isGM) return;

      const hpMaxRaw = a.system?.attributes?.hp?.max;
      const hpMax = Math.max(0, Math.trunc(Number(hpMaxRaw) || 0));

      /** @type {Record<string, unknown>} */
      const updates = {
        "system.attributes.hp.value": hpMax,
        "system.conditions.poisoned.active": false,
        "system.conditions.poisoned.value": "",
        "system.conditions.hatred.active": false,
        "system.conditions.hatred.target": "",
        "system.conditions.fear.active": false,
        "system.conditions.fear.target": "",
        "system.conditions.berserk.active": false,
        "system.conditions.berserk.type": "-",
        "system.conditions.rigor.active": false,
        "system.conditions.pressure.active": false,
        "system.conditions.dazed.active": false,
        "system.conditions.defeated.active": false
      };
      await a.update(updates, { dx3rdSilentConditionDialog: true });

      // ActiveEffect 기반 상태이상도 제거
      const bad = new Set(["poisoned", "hatred", "fear", "berserk", "rigor", "pressure", "dazed", "defeated"]);
      const effectIds = [];
      for (const ef of a.effects ?? []) {
        if (ef.disabled) continue;
        const st = ef.statuses;
        const set = st instanceof Set ? st : Array.isArray(st) ? new Set(st) : new Set();
        if ([...bad].some((id) => set.has(id))) effectIds.push(ef.id);
      }
      if (effectIds.length) await a.deleteEmbeddedDocuments("ActiveEffect", effectIds, { dx3rdSuppressEffectRemovalChat: true });
    } catch (_e) {
      /* ignore */
    }
  };

  const onDown = async (ev) => {
    // 우클릭 취소
    if (ev.data?.button === 2) {
      cleanup();
      return;
    }
    try {
      ev.stopPropagation?.();
      ev.preventDefault?.();
    } catch (_e) {
      /* ignore */
    }
    const { x, y } = snapFromEvent(ev);
    if (casterCenter) {
      const cx = Math.round(casterCenter.x / size) * size;
      const cy = Math.round(casterCenter.y / size) * size;
      const gx = Math.round((x + (w * size) / 2) / size) * size;
      const gy = Math.round((y + (h * size) / 2) / size) * size;
      const dx = Math.round((gx - cx) / size);
      const dy = Math.round((gy - cy) / size);
      if (Math.max(Math.abs(dx), Math.abs(dy)) > r) return;
    }
    if (hasTokenCollision(x, y)) return;
    if (placementLosBlocked(x, y)) return;
    try {
      const base = summonActor.prototypeToken?.toObject ? summonActor.prototypeToken.toObject() : {};
      delete base._id;
      const tokenData = foundry.utils.mergeObject(base, {
        actorId: summonActor.id,
        x,
        y,
        width: w,
        height: h,
        // 토큰 HUD 상태이상 아이콘(토큰 고유 효과)도 초기화
        effects: [],
        overlayEffect: "",
      });
      // 같은 액터의 기존 토큰은 교체: 플레이어가 실행해도 GM이 처리(소켓)
      const existing = (canvas.scene.tokens ?? []).filter((td) => String(td.actorId ?? "") === String(summonActor.id));
      const existingIds = existing.map((td) => td.id).filter(Boolean);

      if (game.user?.isGM) {
        if (existingIds.length) await canvas.scene.deleteEmbeddedDocuments("Token", existingIds);
        await resetSummonActorState();
        const created = await canvas.scene.createEmbeddedDocuments("Token", [tokenData]);
        try {
          const td = created?.[0];
          if (td?.id) {
            void window.DX3rdSummonCombat?.applyAfterSummon?.({
              sceneId: canvas.scene.id,
              tokenId: td.id,
              haste: summonHaste
            });
          }
        } catch (se) {
          console.warn("dx3rd-fvtt | summon → combat", se);
        }
        try {
          const nm = String(summonActor?.name ?? "").trim() || "";
          if (typeof window.DX3rdSystemChat?.post === "function") {
            await window.DX3rdSystemChat.post(
              game.i18n.format("DX3rd.Spells.SummonChatFormat", { name: foundry.utils.escapeHTML(nm) }),
              { actor: summonActor }
            );
          }
        } catch (_e) {
          /* ignore */
        }
      } else {
        const gmId = String(window.DX3rdAuthority?.getGmTaskExecutorId?.(game.userId) ?? "");
        const recipientIds = gmId ? [gmId] : [];
        if (!recipientIds.length) return;
        game.socket.emit("system.dx3rd-fvtt", {
          action: "summonReplaceToken",
          recipientIds,
          payload: {
            sceneId: canvas.scene.id,
            summonActorId: summonActor.id,
            deleteTokenIds: existingIds,
            tokenData,
            haste: summonHaste
          }
        });
      }
    } catch (e) {
      console.error(e);
      ui.notifications?.error?.(e?.message ?? String(e));
    } finally {
      cleanup();
    }
  };

  canvas.stage.on("pointermove", onMove);
  canvas.stage.on("pointerdown", onDown);
  window.addEventListener("keydown", onKeyDown);

  // 초기 렌더(마우스가 캔버스 밖이면 0,0이지만 괜찮음)
  render(last.x, last.y);
}

/**
 * 채팅「술식 사용」— `rollType`이 `execute`면 마술 굴림, `autoSuccess`면 정보 메시지.
 * @param {foundry.documents.Actor} actor
 * @param {foundry.documents.Item} item
 * @param {{ castKind?: "invoke" | "evocation" }} [options]
 * @returns {Promise<void>}
 */
async function dx3rdSpellCastRollForChat(actor, item, options = {}) {
  if (!actor || !item || item.type !== "spell") return;
  const rt = String(item.system?.rollType ?? "execute").trim();
  const rawName = String(item.name ?? "");

  // 적용/어플라이드 생성(채팅 버튼에서 호출)
  const applySpellEffects = dx3rdApplySpellEffectsForChat;

  if (rt === "autoSuccess") {
    const sys = item.system ?? {};
    const invokeV = String(sys.invoke?.value ?? "").trim();
    const evoV = String(sys.evocation?.value ?? "").trim();
    const runTiming = String(sys.runTiming ?? "").trim();
    const autoCostOk = (invokeV === "0" || invokeV === "-") && (evoV === "0" || evoV === "-");
    const canAutoApply = autoCostOk && runTiming !== "";

    // 자동 성공 + 발동치(또는 환기 발동치)가 있으면: 마술 굴림 결과 = 선택된 발동치 값
    // - invoke/evocation 둘 다 있으면 선택 다이얼로그 표시
    // - 굴림 없이 판정 메시지만 출력(성공 처리)
    {
      const invOk = invokeV !== "" && invokeV !== "-" && invokeV !== "0";
      const evoOn = sys.evocation?.check === true && evoV !== "" && evoV !== "-" && evoV !== "0";
      const hasInvokeOrEvocation = invOk || evoOn;
      if (hasInvokeOrEvocation) {
        /** @type {"invoke"|"evocation"} */
        let kind = invOk ? "invoke" : "evocation";
        if (invOk && evoOn) {
          const forced = String(options?.castKind ?? "").trim();
          if (forced === "invoke" || forced === "evocation") {
            kind = forced;
          } else {
          const { DialogV2 } = foundry.applications.api;
          if (DialogV2?.wait) {
            const title = game.i18n.localize("DX3rd.Spells.Roll");
            const content = `<div class="dx3rd-spell-auto-success-kind"><p style="margin: 0;">${foundry.utils.escapeHTML(
              game.i18n.localize("Dialogs.SpellRoll.Options")
            )}</p></div>`;
            const picked = await DialogV2.wait({
              classes: ["dx3rd-fvtt", "dx3rd-system-dialog"],
              window: { title },
              content,
              modal: true,
              rejectClose: false,
              buttons: [
                {
                  action: "invoke",
                  label: game.i18n.localize("DX3rd.Spells.Roll"),
                  callback: () => "invoke"
                },
                {
                  action: "evocation",
                  label: game.i18n.localize("Dialogs.SpellRoll.RollEvocation"),
                  default: true,
                  callback: () => "evocation"
                }
              ]
            });
            if (picked === "invoke" || picked === "evocation") kind = picked;
            else return;
          }
          }
        }

        let reqRaw = kind === "evocation" ? evoV : invokeV;
        const spellRollDialog = window.DX3rdSpellRollDialog;
        if (spellRollDialog?.isReferenceInvokeValue?.(reqRaw)) {
          const referenced = await spellRollDialog.promptReferenceInvokeValue?.(item, kind);
          if (!Number.isInteger(referenced)) return;
          reqRaw = String(referenced);
        }
        const reqNum = parseInt(String(reqRaw ?? "").trim(), 10);
        const totalNum = Number.isFinite(reqNum) ? reqNum : Number(reqRaw);
        const outcome = "success";

        // 사용 확정 후 침식 비용 처리(공식 가능) → 사용 메시지(침식률 상승) 먼저 출력
        const enc = await dx3rdApplyItemCost(actor, item, { postInfoChat: false });
        {
          const infoChat = window.DX3rdInfoChat;
          if (infoChat?.post && typeof infoChat.post === "function") {
            const cut = rawName.includes("|") ? rawName.split("|")[0].trim() : rawName.trim();
            const nameEsc = foundry.utils.escapeHTML(cut || rawName || "");
            const line = game.i18n.format("Chat.SpellUseAutoApplyInfo", {
              name: nameEsc,
              encroach: enc.total
            });
            const rolls = Array.isArray(enc.rolls) ? enc.rolls.filter(Boolean) : [];
            await infoChat.post(actor, line, rolls.length ? { rolls } : {});
          }
        }

        // 판정 라벨(시트 룩) + 성공 배지
        const cut = rawName.includes("|") ? rawName.split("|")[0].trim() : rawName.trim();
        const spellName = cut || rawName || "";
        const kindLabel =
          kind === "evocation"
            ? game.i18n.localize("Dialogs.SpellRoll.RollEvocation")
            : game.i18n.localize("DX3rd.Spells.Roll");
        const invokeLabel = game.i18n.localize("DX3rd.Spells.InvokeValue");
        const header = `${spellName} | ${kindLabel} | ${invokeLabel}: ${Number.isFinite(reqNum) ? reqNum : (reqRaw || "")}`;

        // 마술 공격 또는 대상 적용일 때만 타겟 표시
        const targetLineCommon = (() => {
          try {
            const needsTargetLine = sys.attackSpell === true || sys.targetApplied?.check === true;
            if (!needsTargetLine) return "";
            const targets = game.user?.targets;
            const names = [];
            if (targets && targets.size) {
              for (const token of targets) {
                const nm = token?.name ?? token?.document?.name;
                const s = nm != null ? String(nm).trim() : "";
                if (s) names.push(s);
              }
            }
            if (!names.length) return "";
            return game.i18n.format("Notes.ToTarget", { target: names.join(", ") });
          } catch {
            return "";
          }
        })();

        const isAttackSpell = sys.attackSpell === true;

        // 공격 술식(마술 공격) + 성공 시: 요약 1줄 추가(기존 execute와 동일 규칙)
        let judgmentLabel = header;
        try {
          if (isAttackSpell) {
            const replaceTok = (s, v) => dx3rdReplaceSpellRollResultFormulaToken(s, v);
            const stripOuterBraces = (s) => {
              let t = String(s ?? "").trim();
              if (!t) return t;
              if (t.startsWith("{") && t.endsWith("}")) t = t.slice(1, -1).trim();
              if (t.startsWith("(") && t.endsWith(")")) t = t.slice(1, -1).trim();
              return t;
            };
            const normalizeDiceCountExpr = (s) => {
              let t = stripOuterBraces(s);
              const m = t.match(/^(.+?)[dD]\b/);
              if (m && m[1]) t = String(m[1]).trim();
              return stripOuterBraces(t);
            };
            const safeEval = (expr, fallback) => {
              const s = stripOuterBraces(expr);
              if (!s) return fallback;
              try {
                const r = Roll.create(s);
                r.evaluateSync();
                const n = Number(r.total);
                return Number.isFinite(n) ? Math.trunc(n) : fallback;
              } catch {
                return fallback;
              }
            };

            const dash = "";
            const diceRaw0 = String(sys.spellDamageDice ?? "").trim();
            const modRaw = String(sys.spellDamageModify ?? "").trim();
            const diceRollTotal = Math.trunc(Number(totalNum) || 0);
            const diceTokenValue = Math.max(0, Math.floor(diceRollTotal / 10));
            const diceRaw = normalizeDiceCountExpr(replaceTok(diceRaw0, diceTokenValue)).trim();
            const diceN = safeEval(diceRaw, /^\d+$/.test(diceRaw) ? Number(diceRaw) : 0);
            const dicePart = `${Math.max(0, diceN)}d10`;
            const modPartRaw = modRaw && !modRaw.startsWith("+") && !modRaw.startsWith("-") ? `+${modRaw}` : modRaw;
            const damage = `${dicePart}${modPartRaw || ""}`.trim() || dash;

            const resistRaw0 = String(sys.resistance ?? "").trim();
            const resistRaw = stripOuterBraces(replaceTok(resistRaw0, diceRollTotal)).trim();
            const resistNum = safeEval(resistRaw, NaN);
            const resistValue = Number.isFinite(resistNum) ? String(resistNum) : (resistRaw0 || dash);
            const resistLabel = game.i18n.localize("DX3rd.Spells.Resistance");
            const resist = `${resistLabel}: ${resistValue}`;
            const ignoreArmor = sys.restriction?.ignoreArmor === true ? "O" : "X";
            const ignoreReduce = sys.restriction?.ignoreReduce === true ? "O" : "X";
            const summary = game.i18n.format("Chat.SpellAttackSummaryLine", {
              damage,
              resist,
              ignoreArmor,
              ignoreReduce
            });
            const targetLine = (() => {
              try {
                const targets = game.user?.targets;
                const names = [];
                if (targets && targets.size) {
                  for (const token of targets) {
                    const nm = token?.name ?? token?.document?.name;
                    const s = nm != null ? String(nm).trim() : "";
                    if (s) names.push(s);
                  }
                }
                const joined = names.length ? names.join(", ") : "";
                return game.i18n.format("Notes.ToTarget", { target: joined });
              } catch {
                return game.i18n.format("Notes.ToTarget", { target: "" });
              }
            })();
            judgmentLabel = `${header}\n${summary}\n${targetLine}`;
          }
        } catch (_e) {
          /* ignore */
        }

        if (!isAttackSpell && targetLineCommon && !judgmentLabel.includes(targetLineCommon)) {
          judgmentLabel = `${judgmentLabel}\n${targetLineCommon}`;
        }

        await ChatMessage.create({
          user: game.user.id,
          speaker: { ...ChatMessage.getSpeaker({ actor }), token: null },
          // 판정 라벨/가짜 결과 박스가 들어갈 "chat-info" 컨테이너를 유지
          content: `<div class="dx3rd-info"><span class="dx3rd-info__text"></span></div>`,
          style: CONST.CHAT_MESSAGE_STYLES.IC,
          flags: {
            "dx3rd-fvtt": {
              infoChat: true,
              sheetJudgmentLabel: judgmentLabel,
              sheetJudgmentOutcome: outcome,
              sheetJudgmentOutcomeLine: "first",
              ...(Number.isFinite(totalNum) ? { sheetPseudoRollTotal: Math.trunc(Number(totalNum) || 0) } : {}),
              ...(sys.attackSpell === true ? { sheetAttackKind: "spell" } : {}),
              ...(Number.isFinite(totalNum) ? { sheetAttackAchievement: Math.trunc(Number(totalNum) || 0) } : {}),
              ...(item?.id ? { sheetWeaponItemId: item.id } : {}),
              ...(String(sys.runTiming ?? "").trim() === "afterSuccess"
                ? {
                    sheetSpellInvoke: {
                      action: "invoke",
                      actorId: actor.id,
                      itemId: item.id,
                      targetActorIds: [...(game.user?.targets ?? [])]
                        .map((t) => t?.actor?.id)
                        .filter(Boolean)
                    }
                  }
                : {})
            }
          }
        });

        // 성공 시만(afterSuccess)이면 즉시 적용하지 않고 "술식 발동" 버튼을 노출
        // (immediate 등은 기존대로 즉시 적용)
        if (String(sys.runTiming ?? "").trim() === "afterSuccess") {
          // 버튼용 플래그는 이미 같은 메시지에 포함되어 있어야 렌더러가 붙일 수 있다.
          // 여기서는 적용하지 않고 종료.
          return;
        } else {
          await applySpellEffects(actor, item, { targetActorIds: null, sourceMessage: null });
          // 즉시(immediate) 확장 효과
          try {
            if (typeof window.DX3rdExtensionHpDamage?.postRowsForItem === "function") {
              await window.DX3rdExtensionHpDamage.postRowsForItem(actor, item, "immediate");
              if (typeof window.DX3rdExtensionHpDamage?.postHealRowsForItem === "function") {
                await window.DX3rdExtensionHpDamage.postHealRowsForItem(actor, item, "immediate");
              }
              if (typeof window.DX3rdExtensionHpDamage?.enqueueAfterMainProcessForItem === "function") {
                await window.DX3rdExtensionHpDamage.enqueueAfterMainProcessForItem(actor, item);
              }
            }
            if (typeof window.DX3rdExtensionCondition?.applyConditionRowsForItem === "function") {
              await window.DX3rdExtensionCondition.applyConditionRowsForItem(actor, item, "immediate");
            }
            if (typeof window.DX3rdExtensionCreateWeapon?.applyRowsForItem === "function") {
              await window.DX3rdExtensionCreateWeapon.applyRowsForItem(actor, item);
            }
            if (typeof window.DX3rdExtensionCreateProtect?.applyRowsForItem === "function") {
              await window.DX3rdExtensionCreateProtect.applyRowsForItem(actor, item);
            }
            if (typeof window.DX3rdExtensionCreateVehicle?.applyRowsForItem === "function") {
              await window.DX3rdExtensionCreateVehicle.applyRowsForItem(actor, item);
            }
            if (typeof window.DX3rdExtensionUpdateWeapon?.applyRowsForItem === "function") {
              await window.DX3rdExtensionUpdateWeapon.applyRowsForItem(actor, item);
            }
            if (typeof window.DX3rdExtensionUpdateProtect?.applyRowsForItem === "function") {
              await window.DX3rdExtensionUpdateProtect.applyRowsForItem(actor, item);
            }
            if (typeof window.DX3rdExtensionUpdateVehicle?.applyRowsForItem === "function") {
              await window.DX3rdExtensionUpdateVehicle.applyRowsForItem(actor, item);
            }
          } catch (e) {
            console.warn("dx3rd-fvtt | extension (immediate, spell no-roll) failed", e);
          }
          try {
            if (window.DX3rdItemMacros?.runForItem) {
              await window.DX3rdItemMacros.runForItem(actor, item, "immediate");
            }
          } catch (e) {
            console.warn("dx3rd-fvtt | item macro (immediate, spell no-roll) failed", e);
          }
        }

        return;
      }
    }

    if (canAutoApply) {
      const nameCut = rawName.includes("|") ? rawName.split("|")[0].trim() : rawName.trim();
      const nameEsc = foundry.utils.escapeHTML(nameCut || rawName || "");

      const infoChat = window.DX3rdInfoChat;
      const enc = await dx3rdApplyItemCost(actor, item, { postInfoChat: false });
      if (infoChat?.post && typeof infoChat.post === "function") {
        const rolls = Array.isArray(enc.rolls) ? enc.rolls.filter(Boolean) : [];
        const total = Math.trunc(Number(enc.total) || 0);
        if (total !== 0 || rolls.length) {
          const infoLine = game.i18n.format("Chat.SpellUseAutoApplyInfo", { name: nameEsc, encroach: total });
          await infoChat.post(actor, infoLine, rolls.length ? { rolls } : {});
        } else {
          const kind = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Items.Spell"));
          await infoChat.post(actor, game.i18n.format("Chat.ItemUseInfoBook", { kind, name: nameEsc }));
        }
      } else {
        const total = Math.trunc(Number(enc.total) || 0);
        const rolls = Array.isArray(enc.rolls) ? enc.rolls.filter(Boolean) : [];
        const infoLine =
          total !== 0 || rolls.length
            ? game.i18n.format("Chat.SpellUseAutoApplyInfo", { name: nameEsc, encroach: total })
            : game.i18n.format("Chat.ItemUseInfoBook", {
                kind: foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Items.Spell")),
                name: nameEsc
              });
        await ChatMessage.create({
          user: game.user.id,
          speaker: { ...ChatMessage.getSpeaker({ actor }), token: null },
          content: `<div class="dx3rd-info">${infoLine}</div>`,
          style: CONST.CHAT_MESSAGE_STYLES.IC
        });
      }

      // 효과 적용(자기/대상) + 시스템 메시지
      const disable = String(sys.disable ?? "").trim();
      const setSelfActive = disable !== "";
      const wasSelfActive = item.system?.active?.state === true;

      if (setSelfActive && !wasSelfActive) {
        await item.update({ "system.active.state": true });
        await dx3rdRefreshSelfRollSnapshotApplied(item);
      }

      const targets = [...(game.user?.targets ?? [])].map((t) => t?.actor).filter(Boolean);
      let createdTargetApplied = false;
      /** @type {foundry.documents.Actor[]} */
      let targetActorsForMessage = [];
      if (targets.length) {
        try {
          const fn = window.DX3rdTargetApplied?.requestCreateAppliedItemsForTargets;
          if (typeof fn === "function") {
            createdTargetApplied = (await fn(item, targets, { runTiming: "immediate" })) === true;
            if (createdTargetApplied) targetActorsForMessage = targets;
          }
        } catch (e) {
          console.warn("dx3rd-fvtt | targetApplied(applied item) request failed", e);
        }
      }

      if (createdTargetApplied) {
        const systemChat = window.DX3rdSystemChat;
        if (systemChat?.post && typeof systemChat.post === "function") {
          const fmt = systemChat.formatItemEffectRecipientNamesHtml;
          const itemName = foundry.utils.escapeHTML(nameCut || rawName || "");
          const kind = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Items.Spell"));
          const fmtKey = "Chat.ItemEffectAppliedSystemBook";
          if (targetActorsForMessage.length) {
            const targetHtml =
              typeof fmt === "function"
                ? fmt(actor, false, targetActorsForMessage)
                : targetActorsForMessage.map((t) => foundry.utils.escapeHTML(String(t?.name ?? ""))).join(", ");
            // 포트레잇: 타겟(첫 번째) 액터
            const portraitActor = targetActorsForMessage[0] ?? actor;
            await systemChat.post(
              game.i18n.format(fmtKey, { actor: targetHtml, kind, item: itemName }),
              { actor: portraitActor }
            );
          }
        }
      }

      // 확장 효과 (canAutoApply — 즉시/자동성공)
      try {
        if (typeof window.DX3rdExtensionHpDamage?.postRowsForItem === "function") {
          await window.DX3rdExtensionHpDamage.postRowsForItem(actor, item, "immediate");
          if (typeof window.DX3rdExtensionHpDamage?.postHealRowsForItem === "function") {
            await window.DX3rdExtensionHpDamage.postHealRowsForItem(actor, item, "immediate");
          }
          if (typeof window.DX3rdExtensionHpDamage?.enqueueAfterMainProcessForItem === "function") {
            await window.DX3rdExtensionHpDamage.enqueueAfterMainProcessForItem(actor, item);
          }
        }
        if (typeof window.DX3rdExtensionCondition?.applyConditionRowsForItem === "function") {
          await window.DX3rdExtensionCondition.applyConditionRowsForItem(actor, item, "immediate");
        }
        if (typeof window.DX3rdExtensionCreateWeapon?.applyRowsForItem === "function") {
          await window.DX3rdExtensionCreateWeapon.applyRowsForItem(actor, item);
        }
        if (typeof window.DX3rdExtensionCreateProtect?.applyRowsForItem === "function") {
          await window.DX3rdExtensionCreateProtect.applyRowsForItem(actor, item);
        }
        if (typeof window.DX3rdExtensionCreateVehicle?.applyRowsForItem === "function") {
          await window.DX3rdExtensionCreateVehicle.applyRowsForItem(actor, item);
        }
        if (typeof window.DX3rdExtensionUpdateWeapon?.applyRowsForItem === "function") {
          await window.DX3rdExtensionUpdateWeapon.applyRowsForItem(actor, item);
        }
        if (typeof window.DX3rdExtensionUpdateProtect?.applyRowsForItem === "function") {
          await window.DX3rdExtensionUpdateProtect.applyRowsForItem(actor, item);
        }
        if (typeof window.DX3rdExtensionUpdateVehicle?.applyRowsForItem === "function") {
          await window.DX3rdExtensionUpdateVehicle.applyRowsForItem(actor, item);
        }
      } catch (e) {
        console.warn("dx3rd-fvtt | extension (canAutoApply, spell) failed", e);
      }
      try {
        if (window.DX3rdItemMacros?.runForItem) {
          await window.DX3rdItemMacros.runForItem(actor, item, "immediate");
        }
      } catch (e) {
        console.warn("dx3rd-fvtt | item macro (immediate, spell canAutoApply) failed", e);
      }
      return;
    }

    // 발동치/환기 발동치가 실질적으로 없으면(0/-): 자동성공 전용 문구 대신 일반 "술식 사용" 인포를 출력한다.
    {
      const infoChat = window.DX3rdInfoChat;
      const cut = rawName.includes("|") ? rawName.split("|")[0].trim() : rawName.trim();
      const nameEsc = foundry.utils.escapeHTML(cut || rawName || "");
      const kind = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Items.Spell"));
      const line = game.i18n.format("Chat.ItemUseInfoBook", { kind, name: nameEsc });
      if (infoChat?.post && typeof infoChat.post === "function") {
        await infoChat.post(actor, line);
      } else {
        await ChatMessage.create({
          user: game.user.id,
          speaker: { ...ChatMessage.getSpeaker({ actor }), token: null },
          content: `<div class="dx3rd-info">${line}</div>`,
          style: CONST.CHAT_MESSAGE_STYLES.IC
        });
      }
    }
    return;
  }

  // execute 롤: 발동치/추가발동치가 있으면 스펠 롤 다이얼로그(DS)로 전환
  {
    const sys = item.system ?? {};
    const inv = String(sys.invoke?.value ?? "").trim();
    const evo = String(sys.evocation?.value ?? "").trim();
    const evoOn = sys.evocation?.check === true && evo !== "" && evo !== "-";
    const hasInvokeOrEvocation = (inv !== "" && inv !== "-") || evoOn;

    if (hasInvokeOrEvocation) {
      const open = window.DX3rdSpellRollDialog?.open;
      if (typeof open !== "function") {
        ui.notifications?.error?.(game.i18n.localize("DX3rd.Error.SpellChatRollUnavailable"));
        return;
      }
      const picked = await open(actor, item);
      if (!picked) return;

      // 실제 Dice Roll 술식: 비용 공식은 판정 전에 확정하되 침식률은 판정 종료 직후 커밋한다.
      // 무판정/자동성공 술식 경로는 기존 즉시 비용 처리를 그대로 유지한다.
      let enc = null;
      let spellHpCommitted = false;
      let spellEncroachmentCommitted = false;
      let spellCostInfoPosted = false;
      try {
        enc = await dx3rdApplyItemCost(actor, item, { postInfoChat: false, prepareOnly: true });
        if (enc?.ok === false) return;
        const hpCommit = await dx3rdCommitPreparedItemCosts(actor, [{ item, result: enc }], { phase: "hp" });
        if (hpCommit?.ok === false) return;
        spellHpCommitted = true;
      } catch (e) {
        const msg = e && typeof e === "object" && "message" in e ? e.message : String(e);
        ui.notifications?.error?.(msg);
        console.error(e);
        return;
      }

      const commitSpellEncroachment = async () => {
        if (spellEncroachmentCommitted || !enc) return;
        const r = await dx3rdCommitPreparedItemCosts(actor, [{ item, result: enc }], { phase: "encroachment" });
        if (r?.ok === false) throw new Error("DX3rd prepared spell encroachment commit failed.");
        spellEncroachmentCommitted = true;
      };
      const postSpellCostInfo = async () => {
        if (spellCostInfoPosted || !enc) return;
        spellCostInfoPosted = true;
        const infoChat = window.DX3rdInfoChat;
        if (infoChat?.post && typeof infoChat.post === "function") {
          const cut = rawName.includes("|") ? rawName.split("|")[0].trim() : rawName.trim();
          const nameEsc = foundry.utils.escapeHTML(cut || rawName || "");
          const line = game.i18n.format("Chat.SpellUseAutoApplyInfo", {
            name: nameEsc,
            encroach: enc.total
          });
          const rolls = Array.isArray(enc.rolls) ? enc.rolls.filter(Boolean) : [];
          await infoChat.post(actor, line, rolls.length ? { rolls } : {});
        }
      };

      try {
        const roll = await Roll.create(String(picked.formula)).evaluate();
        await commitSpellEncroachment();
        const totalNum = Number(roll.total);
        const storedReqRaw = picked.kind === "evocation" ? String(sys.evocation?.value ?? "").trim() : String(sys.invoke?.value ?? "").trim();
        const enteredReq = Number.isInteger(picked.invokeValue)
          ? picked.invokeValue
          : Number.isInteger(picked.referenceInvokeValue)
            ? picked.referenceInvokeValue
            : null;
        const reqRaw = enteredReq !== null ? String(enteredReq) : storedReqRaw;
        const reqNum = parseInt(reqRaw, 10);
        const outcome =
          Number.isFinite(totalNum) && Number.isFinite(reqNum) ? (totalNum >= reqNum ? "success" : "failure") : undefined;

        const cut = rawName.includes("|") ? rawName.split("|")[0].trim() : rawName.trim();
        const spellName = cut || rawName || "";
        const kindLabel =
          picked.kind === "evocation"
            ? game.i18n.localize("Dialogs.SpellRoll.RollEvocation")
            : game.i18n.localize("DX3rd.Spells.Roll");
        const invokeLabel = game.i18n.localize("DX3rd.Spells.InvokeValue");
        const header = `${spellName} | ${kindLabel} | ${invokeLabel}: ${Number.isFinite(reqNum) ? reqNum : (reqRaw || "")}`;

        // 마술 공격 또는 대상 적용일 때만 타겟 표시
        const targetLineCommon = (() => {
          try {
            const needsTargetLine = sys.attackSpell === true || sys.targetApplied?.check === true;
            if (!needsTargetLine) return "";
            const targets = game.user?.targets;
            const names = [];
            if (targets && targets.size) {
              for (const token of targets) {
                const nm = token?.name ?? token?.document?.name;
                const s = nm != null ? String(nm).trim() : "";
                if (s) names.push(s);
              }
            }
            if (!names.length) return "";
            return game.i18n.format("Notes.ToTarget", { target: names.join(", ") });
          } catch {
            return "";
          }
        })();

        // 공격 술식(마술 공격) + 성공 시: 롤 카드 위 요약 1줄 추가
        let judgmentLabel = header;
        try {
          const isAttackSpell = sys.attackSpell === true;
          const isSuccess = outcome === "success";
          if (isAttackSpell && isSuccess) {
            /**
             * 술식 데이터의 토큰 `[DX3rd.Spells.Roll]` 치환.
             * - 저항 난이도: 마술 굴림 결과 그대로
             * - 피해 공식(주사위): 마술 굴림 결과를 10으로 나눈 뒤 버림
             */
            const replaceTok = (s, v) => dx3rdReplaceSpellRollResultFormulaToken(s, v);
            const stripOuterBraces = (s) => {
              let t = String(s ?? "").trim();
              if (!t) return t;
              // `{...}` 한 겹만 제거
              if (t.startsWith("{") && t.endsWith("}")) t = t.slice(1, -1).trim();
              // `(...)` 한 겹만 제거
              if (t.startsWith("(") && t.endsWith(")")) t = t.slice(1, -1).trim();
              return t;
            };
            const normalizeDiceCountExpr = (s) => {
              let t = stripOuterBraces(s);
              // 사용자가 `...D` 또는 `...d`를 붙여도 앞부분만 사용
              const m = t.match(/^(.+?)[dD]\b/);
              if (m && m[1]) t = String(m[1]).trim();
              return stripOuterBraces(t);
            };
            const safeEval = (expr, fallback) => {
              const s = stripOuterBraces(expr);
              if (!s) return fallback;
              try {
                const r = Roll.create(s);
                r.evaluateSync();
                const n = Number(r.total);
                return Number.isFinite(n) ? Math.trunc(n) : fallback;
              } catch {
                return fallback;
              }
            };

            const dash = "";
            const diceRaw0 = String(sys.spellDamageDice ?? "").trim();
            const modRaw = String(sys.spellDamageModify ?? "").trim();
            const legacy = String(sys.spellDamageFormula ?? "").trim();
            const diceRollTotal = Number.isFinite(totalNum) ? Math.trunc(totalNum) : 0;
            const diceTokenValue = Math.max(0, Math.floor(diceRollTotal / 10));
            const diceRaw = normalizeDiceCountExpr(replaceTok(diceRaw0, diceTokenValue)).trim();
            const diceN = safeEval(diceRaw, /^\d+$/.test(diceRaw) ? Number(diceRaw) : 0);
            const dicePart = diceN >= 0 ? `${diceN}d10` : "";
            const modPartRaw = modRaw && !modRaw.startsWith("+") && !modRaw.startsWith("-") ? `+${modRaw}` : modRaw;
            const damage =
              dicePart || modPartRaw
                ? `${dicePart}${dicePart && modPartRaw ? modPartRaw : (modPartRaw || "")}`.trim() || dash
                : legacy || dash;

            const resistRaw0 = String(sys.resistance ?? "").trim();
            const resistRaw = stripOuterBraces(replaceTok(resistRaw0, diceRollTotal)).trim();
            const resistNum = safeEval(resistRaw, NaN);
            const resistValue = Number.isFinite(resistNum) ? String(resistNum) : (resistRaw0 || dash);
            const resistLabel = game.i18n.localize("DX3rd.Spells.Resistance");
            const resist = `${resistLabel}: ${resistValue}`;
            const ignoreArmor = sys.restriction?.ignoreArmor === true ? "O" : "X";
            const ignoreReduce = sys.restriction?.ignoreReduce === true ? "O" : "X";
            const summary = game.i18n.format("Chat.SpellAttackSummaryLine", {
              damage,
              resist,
              ignoreArmor,
              ignoreReduce
            });
            // outcome 배지는 마지막 줄에 붙으므로, 요약이 마지막 줄로 가게 한다.
            const targetLine = (() => {
              try {
                const targets = game.user?.targets;
                const names = [];
                if (targets && targets.size) {
                  for (const token of targets) {
                    const nm = token?.name ?? token?.document?.name;
                    const s = nm != null ? String(nm).trim() : "";
                    if (s) names.push(s);
                  }
                }
                const joined = names.length ? names.join(", ") : "";
                return game.i18n.format("Notes.ToTarget", { target: joined });
              } catch {
                return game.i18n.format("Notes.ToTarget", { target: "" });
              }
            })();
            judgmentLabel = `${header}\n${summary}\n${targetLine}`;
          }
        } catch (_e) {
          // ignore — label only
        }

        // 마술 공격이 아니거나(요약이 없거나), 실패 등으로 targetLine이 붙지 않았더라도 타겟이 있으면 표시
        if (targetLineCommon && !judgmentLabel.includes(targetLineCommon)) {
          judgmentLabel = `${judgmentLabel}\n${targetLineCommon}`;
        }

        const spellUrgeDistasteActive =
          typeof window.DX3rdConditions?.isUrgeDistasteAdjacentPenaltyActive === "function" &&
          window.DX3rdConditions.isUrgeDistasteAdjacentPenaltyActive(actor);
        if (spellUrgeDistasteActive) {
          judgmentLabel = `${judgmentLabel}\n${game.i18n.localize("DX3rd.Conditions.UrgeDistasteModifyNotice")}`;
        }

        /** @type {string[]} */
        let spellStealthTargetIds = [];
        if (
          sys.attackSpell === true &&
          typeof window.DX3rdConditions?.collectStealthTargetsFromUserTargets === "function"
        ) {
          const stealthSpell = window.DX3rdConditions.collectStealthTargetsFromUserTargets();
          spellStealthTargetIds = stealthSpell.map((x) => x.id);
          for (const st of stealthSpell) {
            judgmentLabel = `${judgmentLabel}\n${game.i18n.format("DX3rd.Conditions.StealthTargetNoticeLine", {
              name: String(st.name ?? "").trim() || "?"
            })}`;
          }
        }

        const sheetDsSpellDisaster =
          typeof window.DX3rdSheetRoll?.dsSpellDisasterFlagsFromRoll === "function"
            ? window.DX3rdSheetRoll.dsSpellDisasterFlagsFromRoll(roll)
            : {};

        await roll.toMessage({
          speaker: { ...ChatMessage.getSpeaker({ actor }), token: null },
          flavor: "",
          flags: {
            "dx3rd-fvtt": {
              sheetJudgmentLabel: judgmentLabel,
              ...(outcome ? { sheetJudgmentOutcome: outcome } : {}),
              ...(outcome ? { sheetJudgmentOutcomeLine: "first" } : {}),
              ...(spellUrgeDistasteActive ? { sheetUrgeDistasteAdjacentPenalty: true } : {}),
              ...(spellStealthTargetIds.length ? { sheetStealthTargetIds: spellStealthTargetIds } : {}),
              ...(sys.attackSpell === true ? { sheetAttackKind: "spell" } : {}),
              ...(Number.isFinite(totalNum) ? { sheetAttackAchievement: totalNum } : {}),
              ...(item?.id ? { sheetWeaponItemId: item.id } : {}),
              ...(outcome === "success" && String(sys.runTiming ?? "").trim() === "afterSuccess"
                ? {
                    sheetSpellInvoke: {
                      action: "invoke",
                      actorId: actor.id,
                      itemId: item.id,
                      targetActorIds: [...(game.user?.targets ?? [])]
                        .map((t) => t?.actor?.id)
                        .filter(Boolean)
                    }
                  }
                : {}),
              ...sheetDsSpellDisaster
            }
          }
        });
        await postSpellCostInfo();

        // 성공 시만(afterSuccess)이면 즉시 적용하지 않고 "술식 발동" 버튼을 노출
        // (immediate 등은 기존대로 즉시 적용)
        if (outcome === "success" && String(sys.runTiming ?? "").trim() !== "afterSuccess") {
          await applySpellEffects(actor, item, { targetActorIds: null, sourceMessage: null });
          // 즉시(immediate) 확장 효과
          try {
            if (typeof window.DX3rdExtensionHpDamage?.postRowsForItem === "function") {
              await window.DX3rdExtensionHpDamage.postRowsForItem(actor, item, "immediate");
              if (typeof window.DX3rdExtensionHpDamage?.postHealRowsForItem === "function") {
                await window.DX3rdExtensionHpDamage.postHealRowsForItem(actor, item, "immediate");
              }
              if (typeof window.DX3rdExtensionHpDamage?.enqueueAfterMainProcessForItem === "function") {
                await window.DX3rdExtensionHpDamage.enqueueAfterMainProcessForItem(actor, item);
              }
            }
            if (typeof window.DX3rdExtensionCondition?.applyConditionRowsForItem === "function") {
              await window.DX3rdExtensionCondition.applyConditionRowsForItem(actor, item, "immediate");
            }
            if (typeof window.DX3rdExtensionCreateWeapon?.applyRowsForItem === "function") {
              await window.DX3rdExtensionCreateWeapon.applyRowsForItem(actor, item);
            }
            if (typeof window.DX3rdExtensionCreateProtect?.applyRowsForItem === "function") {
              await window.DX3rdExtensionCreateProtect.applyRowsForItem(actor, item);
            }
            if (typeof window.DX3rdExtensionCreateVehicle?.applyRowsForItem === "function") {
              await window.DX3rdExtensionCreateVehicle.applyRowsForItem(actor, item);
            }
            if (typeof window.DX3rdExtensionUpdateWeapon?.applyRowsForItem === "function") {
              await window.DX3rdExtensionUpdateWeapon.applyRowsForItem(actor, item);
            }
            if (typeof window.DX3rdExtensionUpdateProtect?.applyRowsForItem === "function") {
              await window.DX3rdExtensionUpdateProtect.applyRowsForItem(actor, item);
            }
            if (typeof window.DX3rdExtensionUpdateVehicle?.applyRowsForItem === "function") {
              await window.DX3rdExtensionUpdateVehicle.applyRowsForItem(actor, item);
            }
          } catch (e) {
            console.warn("dx3rd-fvtt | extension (immediate, spell roll) failed", e);
          }
          try {
            if (window.DX3rdItemMacros?.runForItem) {
              await window.DX3rdItemMacros.runForItem(actor, item, "immediate");
            }
          } catch (e) {
            console.warn("dx3rd-fvtt | item macro (immediate, spell roll success) failed", e);
          }
        }
      } catch (err) {
        if (spellHpCommitted) {
          try {
            await commitSpellEncroachment();
          } catch (e) {
            console.warn("dx3rd-fvtt | deferred spell encroachment fallback commit failed", e);
          }
          try {
            await postSpellCostInfo();
          } catch (e) {
            console.warn("dx3rd-fvtt | deferred spell cost info chat failed", e);
          }
        }
        const msg = err && typeof err === "object" && "message" in err ? err.message : String(err);
        ui.notifications?.error?.(msg);
        console.error(err);
      }
      return;
    }
  }

  // 발동치가 없으면 마술 굴림을 실행하지 않는다.
  ui.notifications?.warn?.(game.i18n.localize("Chat.SpellUseNoInvokeValue"));
}

// =============================================================================
// DX3rdActor — Foundry Actor 서브클래스 (`prepareBaseData` / `prepareDerivedData`)
// =============================================================================

class DX3rdActor extends Actor {
  /** @inheritDoc */
  static migrateData(source) {
    // migrateData는 전체 문서 로드 시뿐 아니라 부분 업데이트(diff) 시에도 호출된다.
    // ensureConditionCombatBlocks / migrateLegacyConditionKeysInPlace를 여기서 실행하면
    // diff에 없는 actionEnd/actionDelay/extraAction이 기본값으로 추가되어 DB를 덮어쓴다.
    // → 이 두 함수는 prepareBaseData/prepareDerivedData(인메모리)에서만 실행한다.
    return super.migrateData(source);
  }

  /** @inheritDoc */
  async _preCreate(data, options, user) {
    if ((await super._preCreate(data, options, user)) === false) return false;

    // 컴펜디엄에서 가져온 액터는 패키지에 저장된 프로토타입 토큰 설정을 유지한다.
    const sourceId = this._stats?.compendiumSource;
    if (sourceId?.startsWith("Compendium.")) return;

    // 새로 만든 액터만: conditions 기본 블록을 "시트 폼 제출"과 동일한 구조로 미리 채운다.
    // (첫 Edit → Play 전환 submit에서 undefined → false 정리 업데이트가 발생하며 상태이상 해제 로그가 주르륵 뜨는 현상 방지)
    try {
      const hasCondInData = foundry.utils.hasProperty(data, "system.conditions");
      const existing = hasCondInData ? foundry.utils.getProperty(data, "system.conditions") : undefined;
      const base =
        existing && typeof existing === "object"
          ? foundry.utils.duplicate(existing)
          : foundry.utils.duplicate(this._source?.system?.conditions ?? {});

      /** @type {Record<string, unknown>} */
      const defaults = {
        poisoned: { active: false, value: "" },
        hatred: { active: false, target: "" },
        fear: { active: false, target: "" },
        berserk: { active: false, type: "-" },
        rigor: { active: false },
        pressure: { active: false },
        dazed: { active: false },
        defeated: { active: false },
        boarding: { active: false },
        stealth: { active: false },
        fly: { active: false },
        actionEnd: { active: false },
        actionDelay: { active: false, value: "" },
        extraAction: { active: false, value: 0, max: 1 },
        healing: { active: false, value: "" }
      };

      // 기존 값이 있으면 그것을 우선하고, 누락된 키만 기본값으로 채운다.
      const merged = foundry.utils.mergeObject(defaults, base, { inplace: false, recursive: true });
      this.updateSource({ system: { conditions: merged } });
    } catch (_e) {
      /* ignore */
    }

    // 새로 만든 액터만: 생성 데이터에 명시되지 않았으면 Link Actor Data 기본값 true
    if (
      (this.type === "character" || this.type === "npc") &&
      !foundry.utils.hasProperty(data, "prototypeToken.actorLink")
    ) {
      this.updateSource({ prototypeToken: { actorLink: true } });
    }
    return true;
  }

  prepareBaseData() {
    super.prepareBaseData();
    ensureActorSystemDefaults(this.system);
  }

  /**
   * 획득 경험점(`attributes.exp.append`)은 모든 레코드 아이템 `system.exp` 합(파생).
   * 총 경험점(`attributes.exp.total`)은 초기 경험점 + 획득 경험점(파생).
   * 잔여 경험점(`attributes.exp.now`)은 총 경험점에서 (1) `임시 취득`이 아닌 아이템의 `expCost` 합,
   * (2) 능력치 성장(`point`)에 따른 구간별 경험점(`dx3rdAbilityGrowthExpCost`)을 뺀 값(파생, 음수 가능).
   * (2)는 `applyEmbeddedSyndromeWorksToActorAttributes`로 확정된 워크스+신드롬 합을 기준으로 산출한다.
   * (3) 기능 성장(`skills.*.point`)에 따른 경험점(`dx3rdSkillGrowthExpCost`, 워크스+성장 합 기준)을 추가로 뺀다.
   * 이후 `documents/actors/actor-character.js` / `actor-npc.js`의 `_dx3rdPrepareDerived*` 호출.
   */
  prepareDerivedData() {
    super.prepareDerivedData();
    ensureActorSystemDefaults(this.system);
    if (this.type === "npc") {
      const hp = this.system.attributes?.hp;
      if (hp && typeof hp === "object" && hp.npcMaxBase === undefined) hp.npcMaxBase = 10;
      const init = this.system.attributes?.init;
      if (init && typeof init === "object" && init.npcBase === undefined) init.npcBase = 0;
      const move = this.system.attributes?.move;
      if (move && typeof move === "object" && move.npcBattleBase === undefined) move.npcBattleBase = 0;
      const armor = this.system.attributes?.armor;
      if (armor && typeof armor === "object" && armor.npcBase === undefined) armor.npcBase = 0;
      const evasion = this.system.attributes?.evasion;
      if (evasion && typeof evasion === "object" && evasion.npcBase === undefined) evasion.npcBase = 0;
    }
    const exp = this.system.attributes?.exp;
    if (exp) {
      let appendSum = 0;
      for (const item of this.items) {
        if (item.type !== "record") continue;
        appendSum += Number(item.system?.exp ?? 0) || 0;
      }
      exp.append = appendSum;
      const initNum = Number(exp.init ?? 0) || 0;
      exp.total = initNum + appendSum;
    }

    /** 기본 침식률 `init.value` = 상세 탭 `init.input` + 보유 아이템 중 `system.encroach.init`이 정의된 항목의 합(이펙트·레코드 등 타입 무관) */
    const enc = this.system.attributes?.encroachment;
    if (enc?.init && typeof enc.init === "object") {
      let sumEmbeddedEncroachInit = 0;
      for (const item of this.items) {
        const e = item.system?.encroach;
        if (e == null || e.init === undefined) continue;
        sumEmbeddedEncroachInit += Number(e.init) || 0;
      }
      enc.init.value = parseEncroachmentInitInput(enc.init.input) + sumEmbeddedEncroachInit;
    }

    applyEmbeddedSyndromeWorksToActorAttributes(this);

    const rollAgg = dx3rdAggregateRollBreakdownForSheet(this);
    const attrsRoll = this.system.attributes;
    if (attrsRoll && typeof attrsRoll === "object") {
      if (rollAgg) {
        /**
         * `sheetRollBreakdown`은 능력치/기능 행을 배열·맵으로 다중 참조하는 거대 파생 트리.
         * Foundry v14 `TokenDocument._getTrackedAttributesFromObject`는 `system.attributes`를
         * 사이클 캐시 없이 재귀 탐색해 enumerable 객체마다 들어가므로, enumerable로 두면
         * 토큰 설정·전투 트래커 설정에서 수천 개의 후보 경로가 만들어져 메모리 한계가 빡빡한
         * 환경(예: Opera Cloud)에서 OOM 크러시. 직접 참조(`attrsRoll.sheetRollBreakdown.*`)는
         * 비‑enumerable 프로퍼티에서도 정상 동작하므로, 워커에만 보이지 않게 박는다.
         */
        Object.defineProperty(attrsRoll, "sheetRollBreakdown", {
          value: {
            abilities: rollAgg.abilities,
            skills: rollAgg.skills,
            abilitiesById: rollAgg.abilitiesById,
            skillsByKey: rollAgg.skillsByKey
          },
          enumerable: false,
          configurable: true,
          writable: true
        });
      } else if (Object.prototype.hasOwnProperty.call(attrsRoll, "sheetRollBreakdown")) {
        delete attrsRoll.sheetRollBreakdown;
      }
    }

    const expForNow = this.system.attributes?.exp;
    if (expForNow) {
      let expCostSum = 0;
      for (const item of this.items) {
        const sys = item.system;
        if (!sys || typeof sys !== "object") continue;
        if (sys.temporary === true) continue;
        expCostSum += Number(sys.expCost ?? 0) || 0;
      }
      let abilityGrowthExp = 0;
      const attrsForExp = this.system.attributes;
      if (attrsForExp && typeof attrsForExp === "object") {
        for (const id of DX3RD_ACTOR_ABILITY_IDS) {
          const ab = attrsForExp[id];
          if (!ab || typeof ab !== "object") continue;
          const baseWs =
            Math.trunc(Number(ab.syndrome) || 0) + Math.trunc(Number(ab.works) || 0);
          const growth = Math.trunc(Number(ab.point) || 0);
          abilityGrowthExp += dx3rdAbilityGrowthExpCost(baseWs, growth);
        }
      }
      let skillGrowthExp = 0;
      const skillsForExp = attrsForExp.skills;
      if (skillsForExp && typeof skillsForExp === "object" && !Array.isArray(skillsForExp)) {
        for (const [skillKey, sk] of Object.entries(skillsForExp)) {
          if (!sk || typeof sk !== "object") continue;
          const baseW = Math.trunc(Number(sk.works) || 0);
          const growth = Math.trunc(Number(sk.point) || 0);
          const isBuiltin = DX3RD_SKILL_BUILTIN_GROWTH_EXP_KEYS.has(skillKey);
          skillGrowthExp += dx3rdSkillGrowthExpCost(baseW, growth, isBuiltin);
        }
      }
      const totalForNow = Math.trunc(Number(expForNow.total) || 0);
      expForNow.now = totalForNow - Math.trunc(expCostSum) - abilityGrowthExp - skillGrowthExp;
    }

    if (this.type === "character") this._dx3rdPrepareDerivedCharacter?.();
    else if (this.type === "npc") this._dx3rdPrepareDerivedNpc?.();
  }
}

Hooks.on("updateItem", (item, changes, _options, userId) => {
  if (userId !== game.user?.id || !item?.actor || item.type === "applied") return;
  const activeChanged =
    foundry.utils.getProperty(changes, "system.active.state") ?? changes?.["system.active.state"];

  // Roll-on-Apply는 실제 적용/활성화 시점에만 확정한다.
  // 활성 중인 원본 아이템의 효과 수식이나 해제 타이밍을 편집하는 것만으로
  // 기존 Applied를 재굴림하거나 채팅을 출력하지 않는다.
  if (activeChanged === false) {
    void dx3rdRemoveSelfRollSnapshotApplied(item);
  } else if (activeChanged === true) {
    void dx3rdRefreshSelfRollSnapshotApplied(item);
  }
});

Hooks.on("updateCombat", (combat, changed) => {
  try {
    if (!combat?.id) return;
    const phase = String(combat.getFlag?.("dx3rd-fvtt", "phase") ?? "");
    if (phase === "initiative" || phase === "cleanup" || phase === "setup") {
      dx3rdClearComboSelfRollSnapshotBatchesForCombat(combat.id);
    }
    const roundChanged = !!(changed && Object.prototype.hasOwnProperty.call(changed, "round"));
    const epoch = Math.max(0, Math.trunc(Number(combat.getFlag?.("dx3rd-fvtt", "initiativeEpoch") ?? 0) || 0));
    if (roundChanged && Math.trunc(Number(combat.round) || 0) === 1 && epoch === 0) {
      dx3rdClearComboSelfRollSnapshotBatchesForCombat(combat.id);
    }
  } catch (_e) {
    /* ignore */
  }
});

Hooks.on("deleteCombat", (combat) => {
  try {
    dx3rdClearComboSelfRollSnapshotBatchesForCombat(combat?.id);
  } catch (_e) {
    /* ignore */
  }
});

window.DX3rdActor = DX3rdActor;
window.DX3rdActorUtils = {
  DX3RD_ABILITY_SKILLS,
  DX3RD_ABILITY_LABEL_KEYS,
  DX3RD_ABILITY_CONDITIONAL_PREFIX,
  getSkillKeysForAbility,
  formatItemSkillKeyLabel,
  getSkillSelectOptions,
  getSkillSelectOptionsWithoutSyndrome,
  getWeaponSkillSelectOptions,
  getConnectionSkillSelectOptions,
  getPowerConditionalSkillSelectOptions,
  ensureActorSystemDefaults,
  migrateLegacyConditionKeysInPlace,
  ensureConditionCombatBlocks,
  ensureActorPresentationDefaults,
  assignActorEmbeddedItemListsForSheet,
  applyEncroachmentDerived,
  parseEncroachmentInitInput,
  applyEmbeddedSyndromeWorksToActorAttributes,
  getEmbeddedWorksSkillBonusForKey,
  dx3rdSkillRollRowForAbilityBase,
  dx3rdAggregateRollBreakdownForSheet,
  dx3rdBuildAttackColumns,
  dx3rdCombatSnapshotForDamageRoll,
  dx3rdWeaponAttackBonusesForRoll,
  dx3rdWeaponHitModifyBonusForAttack,
  dx3rdDiceInfoValuesForView,
  dx3rdDiceInfoValuesForViewWithOptions,
  dx3rdAbilityGrowthExpCost,
  dx3rdSkillGrowthExpCost,
  DX3RD_SKILL_BUILTIN_GROWTH_EXP_KEYS,
  dx3rdDefenseTotalsForActor,
  dx3rdWeaponGuardRowsForActor,
  dx3rdComputeFinalDamageTaken,
  dx3rdEvaluateEncroachmentFormula,
  dx3rdApplyItemCost,
  dx3rdCommitPreparedItemCosts,
  dx3rdPostPreparedItemCostInfo,
  dx3rdApplyExtensionActionCosts,
  dx3rdApplyWeaponActionCosts,
  dx3rdApplyItemUseEncroachmentCost,
  dx3rdNotifyItemUseHpInsufficient,
  dx3rdPostItemUseExtensionInfoChats,
  dx3rdSpellTotalsForActor,
  dx3rdSpellCastRollForChat,
  dx3rdApplySpellEffectsForChat,
  isAddFormulaSelfReferential: dx3rdIsAddFormulaSelfReferential,
  getEffectiveItemLevelForFormula: dx3rdGetEffectiveItemLevelForFormula,
  isSpellRollResultFormulaAlias: dx3rdIsSpellRollResultFormulaAlias,
  replaceSpellRollResultFormulaToken: dx3rdReplaceSpellRollResultFormulaToken,
  substituteItemFormulaBracketTokens: dx3rdSubstituteItemFormulaBracketTokens,
  evaluateSubstitutedItemFormula: dx3rdEvaluateSubstitutedItemFormula,
  resolveTargetAppliedAttributeFormulas: dx3rdResolveTargetAppliedAttributeFormulas,
  refreshSelfRollSnapshotApplied: dx3rdRefreshSelfRollSnapshotApplied,
  removeSelfRollSnapshotApplied: dx3rdRemoveSelfRollSnapshotApplied,
  beginComboSelfRollSnapshotBatch: dx3rdBeginComboSelfRollSnapshotBatch,
  flushComboSelfRollSnapshotBatch: dx3rdFlushComboSelfRollSnapshotBatch,
  cancelComboSelfRollSnapshotBatch: dx3rdCancelComboSelfRollSnapshotBatch,
  clearComboSelfRollSnapshotBatchesForCombat: dx3rdClearComboSelfRollSnapshotBatchesForCombat,
  evalItemDetailNumericFormula: dx3rdEvalItemDetailNumericFormula,
  evalItemAddFormula
};
