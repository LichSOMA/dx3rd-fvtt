/* global Hooks, foundry, Actor, Item, game */

const SYSTEM_ID = "dx3rd-fvtt";

/** `system.details.impulse` / `conditions.berserk.type`에 쓰는 변이 충동 값(일반 `-` 포함). */
const DX3RD_URGE_BERSERK_TYPE_VALUES = new Set([
  "-",
  "release",
  "hunger",
  "bloodsucking",
  "slaughter",
  "destruction",
  "tourture",
  "distaste",
  "battlelust",
  "delusion",
  "selfmutilation",
  "fear",
  "hatred"
]);

/**
 * 토큰 설정·전투 트래커 설정의 “리소스 바” 후보 목록을 시스템 사양에 맞춰 최소화한다.
 *
 * 코어 `TokenDocument._getTrackedAttributesFromObject`는 `system.attributes`를 사이클 캐시 없이
 * 재귀 탐색하여 enumerable 객체마다 들어가므로, 파생 트리(`sheetRollBreakdown`)의
 * 다중 참조 때문에 수천 개의 후보 경로가 생성된다. 메모리 한계가 빡빡한 환경(예: Opera Cloud)에서
 * 이는 실제 OOM 크러시로 이어진다(특히 시트가 한 번 렌더되어 액터에 보조 컬렉션이 붙은 직후).
 *
 * 본 시스템에서 의미 있는 후보는 다음으로 제한한다:
 *  - 바: `attributes.hp`, `attributes.encroachment`
 *  - 값: 능력치 4종(`attributes.{body|sense|mind|social}.value`),
 *        기능 키별(`attributes.skills.<key>.value`)
 *
 * @param {object|undefined} systemData 호출 컨텍스트가 토큰 설정인 경우 `actor.system`(plain object).
 *                                       그 외(전투 트래커 설정)는 `undefined`.
 * @returns {{ bar: string[][], value: string[][] }}
 */
function dx3rdGetTrackedAttributesForSystem(systemData) {
  const ABILITY_IDS = ["body", "sense", "mind", "social"];
  /** 빌트인 기능 — `customSkills` 미반영 환경(전투 트래커 설정 등)에서 사용. */
  const BUILTIN_SKILLS = ["melee", "evade", "shot", "perception", "rc", "will", "negotiation", "procure"];
  let skillKeys = BUILTIN_SKILLS;
  const skillsObj = systemData?.attributes?.skills;
  if (skillsObj && typeof skillsObj === "object" && !Array.isArray(skillsObj)) {
    skillKeys = Object.keys(skillsObj);
  } else {
    try {
      if (typeof game !== "undefined" && game?.settings?.get?.("dx3rd-fvtt", "crcMode")) {
        skillKeys = [...BUILTIN_SKILLS, "cthulhu"];
      }
    } catch (_e) {
      /* 설정 미초기화 시 빌트인만 노출 */
    }
  }
  const bar = [
    ["attributes", "hp"],
    ["attributes", "encroachment"]
  ];
  const value = [
    ...ABILITY_IDS.map((id) => ["attributes", id, "value"]),
    ...skillKeys.map((k) => ["attributes", "skills", k, "value"])
  ];
  return { bar, value };
}

Hooks.once("init", () => {
  window.DX3rdSheets?.registerHandlebarsHelpers?.();

  // Bind custom document classes.
  if (window.DX3rdActor) CONFIG.Actor.documentClass = window.DX3rdActor;
  if (window.DX3rdItem) CONFIG.Item.documentClass = window.DX3rdItem;

  /**
   * 토큰 문서 오버라이드 — `getTrackedAttributes`를 시스템 사양에 맞는 최소 후보로 차단한다.
   * 토큰 설정(`actor.system` plain object) / 전투 트래커 설정(인자 없음) 양쪽을 모두 처리.
   * 그 외 경로(DataModel/SchemaField/Schema 재귀 등)는 코어 구현 그대로 폴백한다.
   */
  const TokenBase = foundry.documents.TokenDocument;
  if (TokenBase) {
    class DX3rdTokenDocument extends TokenBase {
      static getTrackedAttributes(data, _path = []) {
        const isPlain = foundry.utils.isPlainObject(data);
        const looksLikeOurActorSystem =
          isPlain &&
          data?.attributes &&
          typeof data.attributes === "object" &&
          data.attributes?.skills &&
          typeof data.attributes.skills === "object" &&
          !Array.isArray(data.attributes.skills);
        if (data === undefined || looksLikeOurActorSystem) {
          return dx3rdGetTrackedAttributesForSystem(looksLikeOurActorSystem ? data : null);
        }
        return super.getTrackedAttributes(data, _path);
      }
    }
    CONFIG.Token.documentClass = DX3rdTokenDocument;
  }

  const DocumentSheetConfig = foundry.applications.apps.DocumentSheetConfig;
  try {
    DocumentSheetConfig.unregisterSheet(Actor, "core", foundry.appv1.sheets.ActorSheet);
  } catch (_e) {
    // ignore - differs by Foundry build
  }
  try {
    DocumentSheetConfig.unregisterSheet(Item, "core", foundry.appv1.sheets.ItemSheet);
  } catch (_e) {
    // ignore - differs by Foundry build
  }
  try {
    DocumentSheetConfig.unregisterSheet(Item, "core", foundry.applications.sheets.ItemSheetV2);
  } catch (_e) {
    // ignore - v2 default on newer cores
  }

  DocumentSheetConfig.registerSheet(Actor, SYSTEM_ID, window.DX3rdSheets.DX3rdCharacterSheet, {
    types: ["character"],
    makeDefault: true,
    label: "DX3rd.SheetClass.Character"
  });

  DocumentSheetConfig.registerSheet(Actor, SYSTEM_ID, window.DX3rdSheets.DX3rdNpcSheet, {
    types: ["npc"],
    makeDefault: true,
    label: "DX3rd.SheetClass.Npc"
  });

  DocumentSheetConfig.registerSheet(Actor, SYSTEM_ID, window.DX3rdSheets.DX3rdFocusSheet, {
    types: ["focus"],
    makeDefault: true,
    label: "DX3rd.SheetClass.Focus"
  });

  DocumentSheetConfig.registerSheet(Item, SYSTEM_ID, window.DX3rdSheets.DX3rdSyndromeSheet, {
    types: ["syndrome"],
    makeDefault: true,
    label: "DX3rd.SheetClass.Syndrome"
  });

  DocumentSheetConfig.registerSheet(Item, SYSTEM_ID, window.DX3rdSheets.DX3rdWorksSheet, {
    types: ["works"],
    makeDefault: true,
    label: "DX3rd.SheetClass.Works"
  });

  DocumentSheetConfig.registerSheet(Item, SYSTEM_ID, window.DX3rdSheets.DX3rdRecordSheet, {
    types: ["record"],
    makeDefault: true,
    label: "DX3rd.SheetClass.Record"
  });

  DocumentSheetConfig.registerSheet(Item, SYSTEM_ID, window.DX3rdSheets.DX3rdPowerSheet, {
    types: ["power"],
    makeDefault: true,
    label: "DX3rd.SheetClass.Effect"
  });

  DocumentSheetConfig.registerSheet(Item, SYSTEM_ID, window.DX3rdSheets.DX3rdComboSheet, {
    types: ["combo"],
    makeDefault: true,
    label: "DX3rd.SheetClass.Combo"
  });

  DocumentSheetConfig.registerSheet(Item, SYSTEM_ID, window.DX3rdSheets.DX3rdWeaponSheet, {
    types: ["weapon"],
    makeDefault: true,
    label: "DX3rd.SheetClass.Weapon"
  });

  DocumentSheetConfig.registerSheet(Item, SYSTEM_ID, window.DX3rdSheets.DX3rdProtectSheet, {
    types: ["protect"],
    makeDefault: true,
    label: "DX3rd.SheetClass.Protect"
  });

  DocumentSheetConfig.registerSheet(Item, SYSTEM_ID, window.DX3rdSheets.DX3rdVehicleSheet, {
    types: ["vehicle"],
    makeDefault: true,
    label: "DX3rd.SheetClass.Vehicle"
  });

  DocumentSheetConfig.registerSheet(Item, SYSTEM_ID, window.DX3rdSheets.DX3rdGrimoireSheet, {
    types: ["grimoire"],
    makeDefault: true,
    label: "DX3rd.SheetClass.Grimoire"
  });

  DocumentSheetConfig.registerSheet(Item, SYSTEM_ID, window.DX3rdSheets.DX3rdConnectionSheet, {
    types: ["connection"],
    makeDefault: true,
    label: "DX3rd.SheetClass.Connection"
  });

  DocumentSheetConfig.registerSheet(Item, SYSTEM_ID, window.DX3rdSheets.DX3rdEtcSheet, {
    types: ["etc"],
    makeDefault: true,
    label: "DX3rd.SheetClass.Etc"
  });

  DocumentSheetConfig.registerSheet(Item, SYSTEM_ID, window.DX3rdSheets.DX3rdExpendableSheet, {
    types: ["expendable"],
    makeDefault: true,
    label: "DX3rd.SheetClass.Expendable"
  });

  DocumentSheetConfig.registerSheet(Item, SYSTEM_ID, window.DX3rdSheets.DX3rdPsionicSheet, {
    types: ["psionic"],
    makeDefault: true,
    label: "DX3rd.SheetClass.Psionic"
  });

  DocumentSheetConfig.registerSheet(Item, SYSTEM_ID, window.DX3rdSheets.DX3rdSpellSheet, {
    types: ["spell"],
    makeDefault: true,
    label: "DX3rd.SheetClass.Spell"
  });

  DocumentSheetConfig.registerSheet(Item, SYSTEM_ID, window.DX3rdSheets.DX3rdLoisSheet, {
    types: ["lois"],
    makeDefault: true,
    label: "DX3rd.SheetClass.Lois"
  });

  DocumentSheetConfig.registerSheet(Item, SYSTEM_ID, window.DX3rdSheets.DX3rdAppliedSheet, {
    types: ["applied"],
    makeDefault: true,
    label: "DX3rd.SheetClass.Applied"
  });

  /** 신규 액터·아이템 생성 직후 첫 시트 렌더를 Edit 모드로 */
  const _dx3rdPendingSheetEdit = new Set();
  window.DX3rdSheetEditModeOnce = {
    mark(document) {
      const u = document?.uuid;
      if (u) _dx3rdPendingSheetEdit.add(u);
    },
    consume(uuid) {
      if (!uuid || !_dx3rdPendingSheetEdit.has(uuid)) return false;
      _dx3rdPendingSheetEdit.delete(uuid);
      return true;
    }
  };

  /** @see https://foundryvtt.com/api/v14/functions/hookEvents.createDocument.html — (document, options, userId) */
  Hooks.on("createActor", (doc, options, userId) => {
    if (userId !== game.userId) return;
    window.DX3rdSheetEditModeOnce.mark(doc);
    /** 월드 설정 침식률 규칙 — `preCreate`만으로 기본값이 덮이는 경우 보정 */
    if (doc.type !== "character" || options?.keepId || options?.fromCompendium) return;
    const rule = game.settings.get(SYSTEM_ID, "defaultEncroachmentRule");
    const v = rule === undefined || rule === null ? "-" : String(rule);
    if (doc.system?.attributes?.encroachment?.type === v) return;
    void doc.update({ "system.attributes.encroachment.type": v });
  });
  Hooks.on("createItem", (doc, options, userId) => {
    if (userId !== game.userId) return;
    window.DX3rdSheetEditModeOnce.mark(doc);
  });

  /**
   * 월드 설정「침식률에 의한 수정 기본값」— NPC 제외, 새 캐릭터 생성 시 `system.attributes.encroachment.type` 반영.
   * `data`만 수정하면 병합 단계에서 코어 기본에 밀릴 수 있어 `updateSource`도 호출.
   * @see https://foundryvtt.com/api/v14/functions/hookEvents.preCreateDocument.html
   */
  Hooks.on("preCreateActor", (document, data, options) => {
    if ((data?.type ?? document.type) !== "character") return;
    if (options?.keepId || options?.fromCompendium) return;
    const rule = game.settings.get(SYSTEM_ID, "defaultEncroachmentRule");
    const v = rule === undefined || rule === null ? "-" : String(rule);
    foundry.utils.setProperty(data, "system.attributes.encroachment.type", v);
    document.updateSource({
      system: {
        attributes: {
          encroachment: {
            type: v
          }
        }
      }
    });
  });

  /** 폭주: 레거시 `normal` → `-`(일반). 변이 충동 비활성 시 저장값은 `-`만 허용.
   *  변이 충동 규칙 ON 시 폭주를 **새로** 받을 때(비활성→활성): 디테일「변이 폭주」체크·`impulse`에 따라 `type` 자동 설정(다이얼로그 없음). */
  Hooks.on("preUpdateActor", (doc, changes) => {
    if (!(doc instanceof Actor)) return;
    if (doc.type !== "character" && doc.type !== "npc") return;
    // HP를 직접 수정하는 모든 경로에서 최대 HP를 넘기기 전에 보정한다.
    try {
      const hpPatch = foundry.utils.getProperty(changes, "system.attributes.hp.value");
      if (hpPatch !== undefined) {
        const hpMaxPatch = foundry.utils.getProperty(changes, "system.attributes.hp.max");
        const hpMaxRaw = hpMaxPatch !== undefined ? hpMaxPatch : doc.system?.attributes?.hp?.max;
        const hpValue = Number(hpPatch);
        const hpMax = Number(hpMaxRaw);
        if (Number.isFinite(hpValue) && Number.isFinite(hpMax) && hpValue > hpMax) {
          foundry.utils.setProperty(changes, "system.attributes.hp.value", Math.trunc(hpMax));
        }
      }
    } catch (e) {
      console.error("dx3rd-fvtt: preUpdateActor hp clamp", e);
    }
    // NPC: 침식률은 항상 0으로 고정(수동/매크로/비용 등 모든 업데이트 경로에서)
    if (doc.type === "npc") {
      try {
        const encObj = foundry.utils.getProperty(changes, "system.attributes.encroachment");
        if (encObj && typeof encObj === "object") {
          foundry.utils.setProperty(changes, "system.attributes.encroachment.value", 0);
        }
        const encPatch = foundry.utils.getProperty(changes, "system.attributes.encroachment.value");
        if (encPatch !== undefined) {
          foundry.utils.setProperty(changes, "system.attributes.encroachment.value", 0);
        }
      } catch (e) {
        console.error("dx3rd-fvtt: preUpdateActor npc encroachment clamp", e);
      }
    }
    try {
      // NOTE: `changes`는 순환 참조를 포함할 수 있어(시트 제출 과정의 일부 구조),
      // doc 전체와 deep-merge 하면 Foundry deepClone이 최대 깊이를 초과할 수 있다.
      // 필요한 값만 "패치 우선"으로 읽어 순환을 피한다.
      const patchType = foundry.utils.getProperty(changes, "system.conditions.berserk.type");
      const t = patchType !== undefined ? patchType : doc.system?.conditions?.berserk?.type;
      if (t === "normal") {
        foundry.utils.setProperty(changes, "system.conditions.berserk.type", "-");
        return;
      }
      if (!game.settings.get(SYSTEM_ID, "urgeOption")) {
        if (t && t !== "-") {
          foundry.utils.setProperty(changes, "system.conditions.berserk.type", "-");
        }
        return;
      }

      const prevActive = doc.system?.conditions?.berserk?.active === true;
      const patchActive = foundry.utils.getProperty(changes, "system.conditions.berserk.active");
      const nextActive = (patchActive !== undefined ? patchActive : doc.system?.conditions?.berserk?.active) === true;
      if (nextActive && !prevActive) {
        // 확장/매크로 등에서 berserk.type을 명시적으로 지정한 경우(일반 "-" 제외)에는 자동 연동으로 덮어쓰지 않는다.
        if (patchType !== undefined) {
          const pt = String(patchType ?? "-");
          if (pt && pt !== "-" && pt !== "normal") return;
        }
        const patchLink = foundry.utils.getProperty(changes, "system.details.mutationBerserkApplyImpulse");
        const link = (patchLink !== undefined ? patchLink : doc.system?.details?.mutationBerserkApplyImpulse) === true;
        const patchImpulse = foundry.utils.getProperty(changes, "system.details.impulse");
        const impRaw = patchImpulse !== undefined ? patchImpulse : doc.system?.details?.impulse ?? "-";
        const imp = String(impRaw === "normal" ? "-" : impRaw);
        const nextType = link && DX3RD_URGE_BERSERK_TYPE_VALUES.has(imp) ? imp : "-";
        foundry.utils.setProperty(changes, "system.conditions.berserk.type", nextType);
      }
    } catch (e) {
      console.error("dx3rd-fvtt: preUpdateActor berserk / details", e);
    }
  });

  // HP 전역 보호: 어떤 업데이트 경로라도 HP value가 HP max를 넘지 않도록 보정한다.
  const _dx3rdHpClampInFlight = new Set();
  // clamp 진행 중 들어온 후속 Actor 갱신은 버리지 않고, 완료 직후 최신 HP/max로 한 번 더 수렴시킨다.
  const _dx3rdHpClampPending = new Set();
  Hooks.on("updateActor", async (doc, _changes, options, userId) => {
    if (!(doc instanceof Actor)) return;
    if (doc.type !== "character" && doc.type !== "npc") return;
    if (options?.dx3rdSilentHpClamp) return;

    // HP 보정도 액터 mutation authority를 따른다: 할당 유저 우선, 없으면 실행 GM/primary GM.
    const initiatorId = userId ?? foundry.utils.getProperty(options, "userId");
    if (
      window.DX3rdAuthority?.isCurrentActorMutationExecutor?.(doc, {
        initiatorUserId: initiatorId ?? "",
        allowInitiatorGm: initiatorId !== undefined && initiatorId !== null
      }) !== true
    ) {
      return;
    }

    const aid = String(doc.id ?? "");
    if (!aid) return;
    if (_dx3rdHpClampInFlight.has(aid)) {
      _dx3rdHpClampPending.add(aid);
      return;
    }

    const curRaw = Number(doc.system?.attributes?.hp?.value);
    const maxRaw = Number(doc.system?.attributes?.hp?.max);
    const cur = Number.isFinite(curRaw) ? Math.trunc(curRaw) : null;
    const max = Number.isFinite(maxRaw) ? Math.trunc(maxRaw) : null;
    if (cur === null || max === null || cur <= max) return;

    _dx3rdHpClampInFlight.add(aid);
    try {
      do {
        _dx3rdHpClampPending.delete(aid);

        const curRaw = Number(doc.system?.attributes?.hp?.value);
        const maxRaw = Number(doc.system?.attributes?.hp?.max);
        const cur = Number.isFinite(curRaw) ? Math.trunc(curRaw) : null;
        const max = Number.isFinite(maxRaw) ? Math.trunc(maxRaw) : null;
        if (cur === null || max === null || cur <= max) break;
        if (!doc.canUserModify(game.user, "update")) break;

        await doc.update({ "system.attributes.hp.value": max }, { dx3rdSilentHpClamp: true });
      } while (_dx3rdHpClampPending.has(aid));
    } catch (e) {
      console.error("dx3rd-fvtt: hp clamp failed", e);
    } finally {
      _dx3rdHpClampPending.delete(aid);
      _dx3rdHpClampInFlight.delete(aid);
    }
  });
});
