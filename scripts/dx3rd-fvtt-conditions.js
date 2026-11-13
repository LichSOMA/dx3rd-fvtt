/* global Actor, CONFIG, Hooks, game, foundry, canvas */

/**
 * DX3rd 전용 상태 이상(토큰 HUD / CONFIG.statusEffects).
 * 코어 기본 목록은 비우고, BadStatus·특수 상태만 등록한다.
 * 규칙 반영(수치·굴림 보정 등)은 추후 ActiveEffect 변경이나 시스템 로직에서 연결한다.
 *
 * CONFIG.statusEffects id ↔ 액터 시트 `system.conditions` 키 (탑승은 시트에서 boarding).
 * 시트 체크만으로는 ActiveEffect를 걸지 않고, HUD 등으로 걸린 이펙트를 시트에 반영한다.
 */
const DX3RD_EFFECT_STATUS_TO_CONDITION_KEY = Object.freeze({
  poisoned: "poisoned",
  hatred: "hatred",
  fear: "fear",
  berserk: "berserk",
  rigor: "rigor",
  pressure: "pressure",
  dazed: "dazed",
  defeated: "defeated",
  ride: "boarding",
  stealth: "stealth",
  fly: "fly"
});

/** @type {boolean} */
let _dx3rdSyncingConditionsFromEffects = false;

/**
 * 변이 폭주(폭주 체크 + type) 판정 유틸.
 * 규칙 로직의 SSOT는 `actor.system.conditions` 이다.
 * @param {Actor | null | undefined} actor
 * @returns {string} normalized berserk type (ex: "bloodsucking") or "-"
 */
function dx3rdGetBerserkType(actor) {
  const raw = String(actor?.system?.conditions?.berserk?.type ?? "-").trim();
  return raw ? raw.toLowerCase() : "-";
}

/**
 * @param {Actor | null | undefined} actor
 * @returns {boolean}
 */
function dx3rdIsBerserkActive(actor) {
  return actor?.system?.conditions?.berserk?.active === true;
}

/**
 * 변이 폭주【흡혈】 여부.
 * @param {Actor | null | undefined} actor
 * @returns {boolean}
 */
function dx3rdHasUrgeBloodsucking(actor) {
  if (!dx3rdIsBerserkActive(actor)) return false;
  return dx3rdGetBerserkType(actor) === "bloodsucking";
}

/**
 * 일반 상태이상 〔공포〕(`system.conditions.fear`): 공격자에게 공포가 활성이고,
 * 현재 사용자 타겟 중 하나의 이름이 공포 대상(`target`에 저장된 액터 이름)과 일치하면 true.
 * 복수 타겟 중 한 명이라도 일치하면 true.
 * @param {Actor | null | undefined} attackerActor
 * @returns {boolean}
 */
function dx3rdIsFearTargetIncludedInUserTargets(attackerActor) {
  if (!attackerActor || attackerActor.system?.conditions?.fear?.active !== true) return false;
  const fearName = String(attackerActor.system?.conditions?.fear?.target ?? "").trim();
  if (!fearName) return false;
  const targets = game.user?.targets;
  if (!targets || targets.size === 0) return false;
  for (const token of targets) {
    const a = token?.actor;
    const actorName = a?.name != null ? String(a.name).trim() : "";
    if (actorName && actorName === fearName) return true;
    const tokenName = token?.name != null ? String(token.name).trim() : "";
    const docName = token?.document?.name != null ? String(token.document.name).trim() : "";
    if (tokenName === fearName || docName === fearName) return true;
  }
  return false;
}

/**
 * 변이 폭주【혐오】 — 시트 `berserk.type === "distaste"` 이고, 장면에 올라온 **기준 토큰**이 있으며
 * `DX3rdGridUtils.getAdjacentTokens` 으로 **다른 토큰 1개 이상**이 인접이면 true(달성치·modify −10).
 * @param {Actor | null | undefined} actor
 * @returns {boolean}
 */
function dx3rdIsUrgeDistasteAdjacentPenaltyActive(actor) {
  if (!actor || !dx3rdIsBerserkActive(actor)) return false;
  if (dx3rdGetBerserkType(actor) !== "distaste") return false;
  const grid = window.DX3rdGridUtils;
  if (typeof grid?.getAdjacentTokens !== "function") return false;
  if (typeof canvas === "undefined" || !canvas?.ready || !canvas.scene) return false;
  let tok = null;
  try {
    const arr = typeof actor.getActiveTokens === "function" ? actor.getActiveTokens(false) : [];
    tok = arr?.[0] ?? null;
  } catch (_e) {
    tok = null;
  }
  if (!tok && canvas.tokens?.placeables?.length) {
    tok = canvas.tokens.placeables.find((x) => x?.actor?.id === actor.id) ?? null;
  }
  if (!tok) return false;
  return grid.getAdjacentTokens(tok).length > 0;
}

/**
 * 일시적 공포【의존】 — 액터가 공포(의존) applied 를 가지고 있고,
 * 인접 인게이지(인접 그리드)의 토큰 중 액터 이름이 "내가 가진 로이스 이름"과 일치하는 토큰이 하나도 없으면 true.
 * @param {Actor | null | undefined} actor
 * @returns {boolean}
 */
function dx3rdIsHorrorDependencePenaltyActive(actor) {
  if (!actor) return false;
  const hasDep =
    typeof actor.items?.some === "function"
      ? actor.items.some(
          (it) =>
            it?.type === "applied" &&
            String(it.system?.sourceItemId ?? "").trim() === "dx3rd-fvtt.horror.dependence"
        )
      : false;
  if (!hasDep) return false;

  const grid = window.DX3rdGridUtils;
  if (typeof grid?.getAdjacentTokens !== "function") return false;
  if (typeof canvas === "undefined" || !canvas?.ready || !canvas.scene) return false;

  let tok = null;
  try {
    const arr = typeof actor.getActiveTokens === "function" ? actor.getActiveTokens(false) : [];
    tok = arr?.[0] ?? null;
  } catch (_e) {
    tok = null;
  }
  if (!tok && canvas.tokens?.placeables?.length) {
    tok = canvas.tokens.placeables.find((x) => x?.actor?.id === actor.id) ?? null;
  }
  if (!tok) return false;

  const loisNames = new Set(
    (typeof actor.items?.filter === "function" ? actor.items.filter((it) => it?.type === "lois") : [])
      .map((it) => String(it?.name ?? "").trim())
      .filter(Boolean)
  );
  if (loisNames.size === 0) return true;

  const adj = grid.getAdjacentTokens(tok) ?? [];
  for (const row of adj) {
    const t = row?.token ?? row;
    const a = t?.actor;
    if (!a) continue;
    const nm = String(a.name ?? "").trim();
    if (!nm) continue;
    if (loisNames.has(nm)) return false;
  }
  return true;
}

/**
 * 영구적 광기【편집증】 — 액터가 편집증 applied 를 가지고 있을 때,
 * 인접 그리드의 토큰 중 "내 로이스 이름과 일치하지 않는 액터 토큰"이 1개라도 있으면 true.
 * 단, 인접 토큰이 모두 로이스 일치 액터 토큰(또는 인접 토큰이 없음)이면 false.
 * @param {Actor | null | undefined} actor
 * @returns {boolean}
 */
function dx3rdIsMadnessParanoiaPenaltyActive(actor) {
  if (!actor) return false;
  const has =
    typeof actor.items?.some === "function"
      ? actor.items.some(
          (it) =>
            it?.type === "applied" &&
            String(it.system?.sourceItemId ?? "").trim() === "dx3rd-fvtt.madness.paranoia"
        )
      : false;
  if (!has) return false;

  const grid = window.DX3rdGridUtils;
  if (typeof grid?.getAdjacentTokens !== "function") return false;
  if (typeof canvas === "undefined" || !canvas?.ready || !canvas.scene) return false;

  let tok = null;
  try {
    const arr = typeof actor.getActiveTokens === "function" ? actor.getActiveTokens(false) : [];
    tok = arr?.[0] ?? null;
  } catch (_e) {
    tok = null;
  }
  if (!tok && canvas.tokens?.placeables?.length) {
    tok = canvas.tokens.placeables.find((x) => x?.actor?.id === actor.id) ?? null;
  }
  if (!tok) return false;

  const loisNames = new Set(
    (typeof actor.items?.filter === "function" ? actor.items.filter((it) => it?.type === "lois") : [])
      .map((it) => String(it?.name ?? "").trim())
      .filter(Boolean)
  );
  // 로이스가 하나도 없으면, 인접 토큰이 하나라도 있으면 모두 "비로이스" → 패널티.
  const adj = grid.getAdjacentTokens(tok) ?? [];
  if (!adj.length) return false;
  for (const row of adj) {
    const t = row?.token ?? row;
    const a = t?.actor;
    if (!a) continue;
    const nm = String(a.name ?? "").trim();
    if (!nm) continue;
    if (!loisNames.has(nm)) return true;
  }
  return false;
}

/**
 * 영구적 광기【살인충동】 applied 보유 여부.
 * @param {Actor | null | undefined} actor
 * @returns {boolean}
 */
function dx3rdHasMadnessMurderImpulse(actor) {
  if (!actor) return false;
  return typeof actor.items?.some === "function"
    ? actor.items.some(
        (it) =>
          it?.type === "applied" &&
          String(it.system?.sourceItemId ?? "").trim() === "dx3rd-fvtt.madness.murder"
      )
    : false;
}

/**
 * 현재 사용자 타겟 중 시트상 [은밀](`system.conditions.stealth.active`) 인 액터를 **토큰 순대로** 각 1회씩 반환.
 * 명중 고지 문구용 — 동일 이름이어도 액터 id 기준으로 구분한다.
 * @returns {Array<{ id: string, name: string }>}
 */
function dx3rdCollectStealthTargetsFromUserTargets() {
  /** @type {Array<{ id: string, name: string }>} */
  const out = [];
  const seen = new Set();
  try {
    const targets = game.user?.targets;
    if (!targets?.size) return out;
    for (const token of targets) {
      const a = token?.actor;
      const id = a?.id;
      if (!id || seen.has(id)) continue;
      if (a.system?.conditions?.stealth?.active !== true) continue;
      seen.add(id);
      out.push({ id, name: String(a.name ?? "").trim() || id });
    }
  } catch (_e) {
    /* ignore */
  }
  return out;
}

/**
 * 은밀 고지 — 다이얼로그용 HTML (대상당 `<p>` 한 줄).
 * @param {Array<{ id: string, name: string }>} rows
 * @returns {string}
 */
function dx3rdBuildStealthTargetNoticeHtml(rows) {
  if (!Array.isArray(rows) || !rows.length) return "";
  const parts = [];
  for (const t of rows) {
    const nmEsc = foundry.utils.escapeHTML(String(t.name ?? "").trim() || "");
    const text = game.i18n.format("DX3rd.Conditions.StealthTargetNoticeLine", { name: nmEsc });
    parts.push(`<p class="dx3rd-condition-fear-notice" role="status">${text}</p>`);
  }
  return parts.join("");
}

/** @type {Set<string>} */
const _dx3rdAppliedConditionSyncInFlight = new Set();
/** 같은 Actor의 in-flight 동기화 중 들어온 후속 요청을 한 번 더 실행하기 위한 dirty marker. @type {Set<string>} */
const _dx3rdAppliedConditionSyncPending = new Set();
/** @type {Set<string>} */
const _dx3rdClearBloodsuckingOnDefeatedInFlight = new Set();

/** `preUpdateActor` 직전 문서 기준 폭주(active/type) — 자학 전환 판별용 */
/** @type {Map<string, { active: boolean, type: string }>} */
const _dx3rdPreUpdateBerserkSnapshot = new Map();

/** 자학 처리 중 재진입(updateActor 중첩) 방지 */
/** @type {Set<string>} */
const _dx3rdMasochismResolveInFlight = new Set();

function dx3rdAppliedSourceKey(kind) {
  const k = String(kind ?? "").trim();
  return k ? `condition:${k}` : "";
}

/**
 * @param {Actor} actor
 * @param {string} sourceItemIdKey 예: "condition:rigor"
 * @returns {string[]}
 */
function dx3rdFindAppliedItemIdsBySourceItemId(actor, sourceItemIdKey) {
  const sid = String(sourceItemIdKey ?? "").trim();
  if (!sid) return [];
  const ids = [];
  for (const it of actor?.items ?? []) {
    if (it?.type !== "applied") continue;
    const sys = it.system ?? {};
    const oldSid = String(sys.sourceItemId ?? "").trim();
    if (oldSid && oldSid === sid) ids.push(it.id);
  }
  return ids;
}

async function dx3rdSafeDeleteActorItems(actor, ids) {
  const list = Array.isArray(ids) ? ids.filter(Boolean) : [];
  if (!actor || !list.length) return;
  // 레이스/중복 훅으로 이미 삭제된 ID가 섞이면 코어가 "does not exist"를 던질 수 있어,
  // 삭제 자체는 best-effort로 처리한다.
  const existing = list.filter((id) => !!actor.items?.get?.(id));
  if (!existing.length) return;
  try {
    await actor.deleteEmbeddedDocuments("Item", existing);
  } catch (e) {
    const msg = String(e?.message ?? e ?? "");
    if (msg.includes("does not exist")) return;
    throw e;
  }
}

/**
 * @param {Actor} actor
 * @param {{ sourceItemId: string, name: string, img?: string, attributes: Array<{attribute: string, timing?: string, conditional?: string, formula: string}> }} spec
 */
async function dx3rdEnsureAppliedConditionItem(actor, spec) {
  if (!actor) return;
  if (actor.type !== "character" && actor.type !== "npc") return;
  if (!actor.canUserModify(game.user, "update")) return;

  const sid = String(spec?.sourceItemId ?? "").trim();
  if (!sid) return;

  const existingIds = dx3rdFindAppliedItemIdsBySourceItemId(actor, sid);
  if (existingIds.length) {
    // 중복 데이터 복구: 1개만 남기고 정리(내용은 고정 스펙으로 맞춘다)
    const keepId = existingIds[0];
    const stale = existingIds.slice(1);
    if (stale.length) {
      await dx3rdSafeDeleteActorItems(actor, stale);
    }
    try {
      const keep = actor.items?.get?.(keepId);
      if (keep) {
        await keep.update({
          name: String(spec.name ?? keep.name ?? ""),
          img: String(spec.img ?? keep.img ?? ""),
          system: {
            active: { state: true },
            sourceItemId: sid,
            sourceActorId: null,
            targetApplied: { disable: "" },
            attributes: Array.isArray(spec.attributes) ? spec.attributes : []
          }
        });
      }
    } catch (_e) {
      /* ignore */
    }
    return;
  }

  await actor.createEmbeddedDocuments("Item", [
    {
      type: "applied",
      name: String(spec.name ?? "").trim(),
      img: String(spec.img ?? "icons/svg/aura.svg").trim() || "icons/svg/aura.svg",
      system: {
        description: "",
        active: { state: true },
        targetApplied: { disable: "" },
        attributes: Array.isArray(spec.attributes) ? spec.attributes : [],
        sourceItemId: sid,
        sourceActorId: null
      }
    }
  ]);
}

/**
 * @param {Actor} actor
 * @param {string} sourceItemIdKey 예: "condition:rigor"
 */
async function dx3rdRemoveAppliedConditionItem(actor, sourceItemIdKey) {
  if (!actor) return;
  if (actor.type !== "character" && actor.type !== "npc") return;
  if (!actor.canUserModify(game.user, "update")) return;
  const ids = dx3rdFindAppliedItemIdsBySourceItemId(actor, sourceItemIdKey);
  if (!ids.length) return;
  await dx3rdSafeDeleteActorItems(actor, ids);
}

/**
 * `actor.system.conditions`(SSOT) → applied 아이템 자동 생성/정리.
 * @param {Actor} actor
 */
async function dx3rdSyncAppliedItemsFromSheetConditions(actor) {
  if (!actor) return;
  if (actor.type !== "character" && actor.type !== "npc") return;
  // 호출부에서 선택된 단일 actor mutation executor만 이 함수에 진입한다.
  if (!actor.canUserModify(game.user, "update")) return;

  // in-flight 가드: 임베디드 생성/삭제 → updateActor 재진입 루프 방지.
  // 실행 중 같은 Actor의 조건이 다시 바뀌면 호출을 버리지 않고 최신 상태로 한 번 더 동기화한다.
  const aid = String(actor.id ?? "");
  if (aid && _dx3rdAppliedConditionSyncInFlight.has(aid)) {
    _dx3rdAppliedConditionSyncPending.add(aid);
    return;
  }
  if (aid) _dx3rdAppliedConditionSyncInFlight.add(aid);
  try {
    const conds = actor.system?.conditions ?? {};
    const rigorOn = conds.rigor?.active === true;
    const dazedOn = conds.dazed?.active === true;
    const berserkOn = conds.berserk?.active === true;
    const berserkType = String(conds.berserk?.type ?? "-").trim().toLowerCase() || "-";

    const rigorSid = dx3rdAppliedSourceKey("rigor");
    const dazedSid = dx3rdAppliedSourceKey("dazed");
    const urgeReleaseSid = "urge:release";
    const urgeHungerSid = "urge:hunger";
    const urgeTourtureSid = "urge:tourture";
    const urgeDelusionSid = "urge:delusion";

    if (rigorOn) {
      await dx3rdEnsureAppliedConditionItem(actor, {
        sourceItemId: rigorSid,
        name: game.i18n.localize("DX3rd.Conditions.Rigor"),
        attributes: [
          { attribute: "battleMove", timing: "", conditional: "", formula: "-9999" },
          { attribute: "fullMove", timing: "", conditional: "", formula: "-9999" }
        ]
      });
    } else {
      await dx3rdRemoveAppliedConditionItem(actor, rigorSid);
    }

    if (dazedOn) {
      await dx3rdEnsureAppliedConditionItem(actor, {
        sourceItemId: dazedSid,
        name: game.i18n.localize("DX3rd.Conditions.Dazed"),
        attributes: [{ attribute: "dice", timing: "", conditional: "-", formula: "-2" }]
      });
    } else {
      await dx3rdRemoveAppliedConditionItem(actor, dazedSid);
    }

    // 변이 폭주 applied (SSOT: berserk.active + berserk.type)
    // - 해방: 행동치(initiative) -9999
    // - 기아: 주사위(dice) -5 (전역)
    // - 가학: 공격력(attack) -20 (전역)
    // - 망상: 행동치(initiative) -10
    if (berserkOn && berserkType === "release") {
      await dx3rdEnsureAppliedConditionItem(actor, {
        sourceItemId: urgeReleaseSid,
        name: game.i18n.localize("DX3rd.Conditions.UrgeRelease"),
        attributes: [{ attribute: "initiative", timing: "", conditional: "", formula: "-9999" }]
      });
    } else {
      await dx3rdRemoveAppliedConditionItem(actor, urgeReleaseSid);
    }

    if (berserkOn && berserkType === "hunger") {
      await dx3rdEnsureAppliedConditionItem(actor, {
        sourceItemId: urgeHungerSid,
        name: game.i18n.localize("DX3rd.Conditions.UrgeHunger"),
        attributes: [{ attribute: "dice", timing: "", conditional: "-", formula: "-5" }]
      });
    } else {
      await dx3rdRemoveAppliedConditionItem(actor, urgeHungerSid);
    }

    if (berserkOn && berserkType === "tourture") {
      await dx3rdEnsureAppliedConditionItem(actor, {
        sourceItemId: urgeTourtureSid,
        name: game.i18n.localize("DX3rd.Conditions.UrgeTourture"),
        attributes: [{ attribute: "attack", timing: "", conditional: "-", formula: "-20" }]
      });
    } else {
      await dx3rdRemoveAppliedConditionItem(actor, urgeTourtureSid);
    }

    if (berserkOn && berserkType === "delusion") {
      await dx3rdEnsureAppliedConditionItem(actor, {
        sourceItemId: urgeDelusionSid,
        name: game.i18n.localize("DX3rd.Conditions.UrgeDelusion"),
        attributes: [{ attribute: "initiative", timing: "", conditional: "", formula: "-10" }]
      });
    } else {
      await dx3rdRemoveAppliedConditionItem(actor, urgeDelusionSid);
    }
  } finally {
    if (aid) {
      _dx3rdAppliedConditionSyncInFlight.delete(aid);
      if (_dx3rdAppliedConditionSyncPending.delete(aid)) {
        void dx3rdSyncAppliedItemsFromSheetConditions(actor);
      }
    }
  }
}

/**
 * 변이 폭주【자학】: 시트에 타입이 반영된 뒤 HP 5 데미지 → `toggleStatusEffect("berserk", false)` 로 해제.
 * @param {Actor} actor
 */
async function dx3rdResolveMasochismIfNew(actor) {
  const aid = String(actor?.id ?? "");
  if (!aid || !actor.canUserModify(game.user, "update")) return;
  if (_dx3rdMasochismResolveInFlight.has(aid)) return;
  _dx3rdMasochismResolveInFlight.add(aid);
  try {
    const hpBefore = Math.max(0, Math.trunc(Number(actor.system?.attributes?.hp?.value) || 0));
    const hpAfter = Math.max(0, hpBefore - 5);
    await actor.update({ "system.attributes.hp.value": hpAfter });

    if (typeof actor.toggleStatusEffect === "function") {
      await actor.toggleStatusEffect("berserk", { active: false });
    }
  } catch (e) {
    console.error("dx3rd-fvtt: dx3rdResolveMasochismIfNew", e);
  } finally {
    _dx3rdMasochismResolveInFlight.delete(aid);
  }
}

/**
 * 변이 폭주【공포】(berserk.type === "fear")가 새로 적용되면 경직(status rigor)도 스테이터스로 켠다.
 * @param {Actor} actor
 */
async function dx3rdApplyRigorWhenUrgeBerserkFearBegins(actor) {
  if (!actor?.canUserModify(game.user, "update")) return;
  if (typeof actor.toggleStatusEffect !== "function") return;
  try {
    await actor.toggleStatusEffect("rigor", { active: true });
  } catch (e) {
    console.error("dx3rd-fvtt: dx3rdApplyRigorWhenUrgeBerserkFearBegins", e);
  }
}

/**
 * 전투불능이 부착되면, 변이폭주【흡혈】은 자동 해제한다.
 * - SSOT는 `actor.system.conditions`
 * - 토큰 상태이상(ActiveEffect)도 함께 해제 시도(표시/UX 정리)
 * @param {Actor} actor
 */
async function dx3rdClearBloodsuckingOnDefeatedIfNeeded(actor) {
  if (!actor) return;
  if (actor.type !== "character" && actor.type !== "npc") return;
  if (!actor.canUserModify(game.user, "update")) return;

  const conds = actor.system?.conditions ?? {};
  const defeatedOn = conds.defeated?.active === true;
  if (!defeatedOn) return;
  const berserkOn = conds.berserk?.active === true;
  const berserkType = String(conds.berserk?.type ?? "-").trim().toLowerCase() || "-";
  if (!berserkOn || berserkType !== "bloodsucking") return;

  const aid = String(actor.id ?? "");
  if (aid && _dx3rdClearBloodsuckingOnDefeatedInFlight.has(aid)) return;
  if (aid) _dx3rdClearBloodsuckingOnDefeatedInFlight.add(aid);
  try {
    // "토글로 해제"와 동일한 경로를 태우기 위해 토큰 상태이상을 끈다.
    // 그러면 `dx3rd-fvtt-conditions.js`의 ActiveEffect→시트 동기화가 돌아가며,
    // 그 updateActor는 `dx3rdSilentConditionDialog`가 아니므로 시스템 채팅(변이폭주(OO) 해제)이 정상 출력된다.
    if (typeof actor.toggleStatusEffect === "function") {
      await actor.toggleStatusEffect("berserk", { active: false });
    } else {
      // 폴백: 상태 토글 API가 없으면 시트 쪽만 최소 변경(메시지 경로는 제한될 수 있음)
      await actor.update({ "system.conditions.berserk.active": false });
    }
  } finally {
    if (aid) _dx3rdClearBloodsuckingOnDefeatedInFlight.delete(aid);
  }
}

/**
 * 상태 이상 이펙트 훅에서 시트 동기화(`actor.update`)를 실행할지.
 * 모든 클라이언트가 동기화를 돌리면 각자 `userId`로 업데이트가 나가 GM/플레이어 모두 사독 다이얼로그 등이 뜬다.
 * 이펙트 변경을 **실제로 실행한 사용자** 클라이언트에서만 동기화한다.
 * `userId` 미전달(레거시) 시에는 GM만 실행(단일 작성자).
 * @param {string | undefined | null} userId
 * @returns {boolean}
 */
function dx3rdShouldRunEffectConditionSync(actor, userId) {
  if (actor && typeof window.DX3rdAuthority?.isCurrentActorMutationExecutor === "function") {
    return window.DX3rdAuthority.isCurrentActorMutationExecutor(actor, {
      initiatorUserId: userId ?? "",
      allowInitiatorGm: userId !== undefined && userId !== null
    }) === true;
  }
  if (userId === undefined || userId === null) {
    const primaryGmId = String(window.DX3rdAuthority?.getPrimaryActiveGmUserId?.() ?? "");
    if (primaryGmId) return primaryGmId === String(game.userId);
    const active = game.users?.filter((u) => u.active) ?? [];
    return active.length === 1 && active[0]?.id === game.userId;
  }
  return userId === game.userId;
}

/**
 * @param {ActiveEffect} effect
 * @returns {Set<string>}
 */
function dx3rdStatusesFromEffect(effect) {
  const set = new Set();
  if (!effect) return set;
  const st = effect.statuses;
  if (st instanceof Set) for (const s of st) set.add(s);
  else if (Array.isArray(st)) for (const s of st) set.add(s);
  return set;
}

/**
 * 액터에 걸린 ActiveEffect.statuses 집합 (비활성 이펙트 제외).
 * @param {Actor} actor
 * @returns {Set<string>}
 */
function dx3rdCollectStatusIdsFromActorEffects(actor) {
  const set = new Set();
  if (!actor?.effects) return set;
  for (const effect of actor.effects) {
    if (effect.disabled) continue;
    for (const s of dx3rdStatusesFromEffect(effect)) set.add(s);
  }
  return set;
}

/** @type {WeakMap<ActiveEffect, { statuses: Set<string>, disabled: boolean }>} */
const _dx3rdPreUpdateEffectSnapshot = new WeakMap();

/**
 * @param {Iterable<string>} statusIds
 * @returns {string[]}
 */
function dx3rdCondKeysFromStatusIds(statusIds) {
  /** @type {string[]} */
  const keys = [];
  for (const id of statusIds) {
    const k = DX3RD_EFFECT_STATUS_TO_CONDITION_KEY[id];
    if (k) keys.push(k);
  }
  return keys;
}

/**
 * @param {Actor} actor
 * @param {string[]} condKeys
 */
function dx3rdPostEffectRemovalChatIfAvailable(actor, condKeys) {
  if (typeof window.DX3rdSystemChat?.postEffectRemovals === "function") {
    void window.DX3rdSystemChat.postEffectRemovals(actor, condKeys);
  }
}

/**
 * 토큰 HUD 등으로 바뀐 상태 이상 이펙트 → 시트 `system.conditions.*.active` 반영.
 * - 이펙트가 생기면 시트 체크를 켠다.
 * - 이펙트가 사라지면, 시트가 체크되어 있을 때만 체크를 끈다(이미 꺼져 있으면 그대로 둠).
 * @param {Actor} actor
 * @param {{ silentConditionDialog?: boolean }} [opts]
 *   `silentConditionDialog`: world `ready` 시 액터 전체 일괄 동기화 — 사독·증오·공포 대상 다이얼로그를 띄우지 않음.
 */
async function dx3rdSyncConditionsFromEffects(actor, opts = {}) {
  if (!actor || (actor.type !== "character" && actor.type !== "npc")) return;
  if (!actor.canUserModify(game.user, "update")) return;

  const silentConditionDialog = opts.silentConditionDialog === true || opts.silentPoisonDialog === true;

  const activeIds = dx3rdCollectStatusIdsFromActorEffects(actor);
  /** @type {Record<string, unknown>} */
  const updates = {};
  for (const [statusId, condKey] of Object.entries(DX3RD_EFFECT_STATUS_TO_CONDITION_KEY)) {
    const want = activeIds.has(statusId);
    const cur = actor.system?.conditions?.[condKey]?.active === true;
    if (want && !cur) updates[`system.conditions.${condKey}.active`] = true;
    else if (!want && cur) {
      updates[`system.conditions.${condKey}.active`] = false;
      if (condKey === "poisoned") updates["system.conditions.poisoned.value"] = "";
      if (condKey === "hatred") updates["system.conditions.hatred.target"] = "";
      if (condKey === "fear") updates["system.conditions.fear.target"] = "";
    }
    // !want && !cur → 무시(이미 해제 반영됨)
  }
  if (!Object.keys(updates).length) return;

  _dx3rdSyncingConditionsFromEffects = true;
  try {
    await actor.update(updates, silentConditionDialog ? { dx3rdSilentConditionDialog: true } : {});
  } catch (e) {
    console.error("dx3rd-fvtt: conditions sync from effects failed", e);
  } finally {
    _dx3rdSyncingConditionsFromEffects = false;
  }
}

/** @type {ReadonlyArray<{ id: string, nameKey: string, img: string, order?: number, hud?: boolean }>} */
const DX3RD_STATUS_EFFECTS = [
  // BadStatus
  { id: "poisoned", nameKey: "DX3rd.Conditions.Poisoned", img: "icons/svg/acid.svg", order: 10 },
  { id: "hatred", nameKey: "DX3rd.Conditions.Hatred", img: "icons/svg/fire.svg", order: 20 },
  { id: "fear", nameKey: "DX3rd.Conditions.Fear", img: "icons/svg/terror.svg", order: 30 },
  { id: "berserk", nameKey: "DX3rd.Conditions.Berserk", img: "icons/svg/ice-aura.svg", order: 40 },
  { id: "rigor", nameKey: "DX3rd.Conditions.Rigor", img: "icons/svg/trap.svg", order: 50 },
  { id: "pressure", nameKey: "DX3rd.Conditions.Pressure", img: "icons/svg/stoned.svg", order: 60 },
  { id: "dazed", nameKey: "DX3rd.Conditions.Dazed", img: "icons/svg/daze.svg", order: 70 },
  { id: "defeated", nameKey: "DX3rd.Conditions.Defeated", img: "icons/svg/skull.svg", order: 80 },
  // 특수 상태
  { id: "ride", nameKey: "DX3rd.Conditions.Ride", img: "icons/svg/target.svg", order: 100 },
  { id: "stealth", nameKey: "DX3rd.Conditions.Stealth", img: "icons/svg/blind.svg", order: 110 },
  { id: "fly", nameKey: "DX3rd.Conditions.Fly", img: "icons/svg/wing.svg", order: 120 }
];

/**
 * 상태 비활성 시 시트 전용 문자열 필드 비움(체크 해제·HUD 등 공통).
 */
Hooks.on("preUpdateActor", (doc, changes) => {
  if (!(doc instanceof Actor)) return;
  if (doc.type !== "character" && doc.type !== "npc") return;
  if (!changes || typeof changes !== "object") return;

  const bid = doc.id;
  if (bid) {
    _dx3rdPreUpdateBerserkSnapshot.set(bid, {
      active: doc.system?.conditions?.berserk?.active === true,
      type: dx3rdGetBerserkType(doc)
    });
  }

  if (foundry.utils.hasProperty(changes, "system.conditions.poisoned.active")) {
    const next = foundry.utils.getProperty(changes, "system.conditions.poisoned.active");
    if (next === false) foundry.utils.setProperty(changes, "system.conditions.poisoned.value", "");
  }
  if (foundry.utils.hasProperty(changes, "system.conditions.hatred.active")) {
    const next = foundry.utils.getProperty(changes, "system.conditions.hatred.active");
    if (next === false) foundry.utils.setProperty(changes, "system.conditions.hatred.target", "");
  }
  if (foundry.utils.hasProperty(changes, "system.conditions.fear.active")) {
    const next = foundry.utils.getProperty(changes, "system.conditions.fear.active");
    if (next === false) foundry.utils.setProperty(changes, "system.conditions.fear.target", "");
  }
  if (foundry.utils.hasProperty(changes, "system.conditions.berserk.active")) {
    const next = foundry.utils.getProperty(changes, "system.conditions.berserk.active");
    if (next === false) foundry.utils.setProperty(changes, "system.conditions.berserk.type", "-");
  }
});

Hooks.once("init", () => {
  CONFIG.statusEffects = DX3RD_STATUS_EFFECTS.map((def) => ({
    id: def.id,
    name: def.nameKey,
    img: def.img,
    order: def.order ?? 0,
    hud: def.hud !== false
  }));

  // 런타임 조건 판정에서 재사용할 수 있도록 노출(상태/효과 동기화 로직과 분리).
  window.DX3rdConditions = {
    getBerserkType: dx3rdGetBerserkType,
    isBerserkActive: dx3rdIsBerserkActive,
    hasUrgeBloodsucking: dx3rdHasUrgeBloodsucking,
    isFearTargetIncludedInUserTargets: dx3rdIsFearTargetIncludedInUserTargets,
    isUrgeDistasteAdjacentPenaltyActive: dx3rdIsUrgeDistasteAdjacentPenaltyActive,
    isHorrorDependencePenaltyActive: dx3rdIsHorrorDependencePenaltyActive,
    isMadnessParanoiaPenaltyActive: dx3rdIsMadnessParanoiaPenaltyActive,
    hasMadnessMurderImpulse: dx3rdHasMadnessMurderImpulse,
    collectStealthTargetsFromUserTargets: dx3rdCollectStealthTargetsFromUserTargets,
    buildStealthTargetNoticeHtml: dx3rdBuildStealthTargetNoticeHtml
  };

  Hooks.on("preUpdateActiveEffect", (effect, changes) => {
    const p = effect?.parent;
    if (!(p instanceof Actor)) return;
    if (p.type !== "character" && p.type !== "npc") return;
    if (changes.disabled === undefined && changes.statuses === undefined) return;
    _dx3rdPreUpdateEffectSnapshot.set(effect, {
      statuses: dx3rdStatusesFromEffect(effect),
      disabled: effect.disabled === true
    });
  });
});

Hooks.once("setup", () => {
  for (const se of CONFIG.statusEffects) {
    if (typeof se.name === "string") se.name = game.i18n.localize(se.name);
  }
});

/**
 * ActiveEffect(토큰 HUD 등) → 시트 `system.conditions` 동기화.
 * 시트 체크만으로는 ActiveEffect를 켜지 않음 — HUD·매크로 등으로 이펙트를 걸면 시트가 따라감.
 */
Hooks.once("ready", () => {
  const onEffectParentActor = (effect) => {
    const p = effect?.parent;
    return p instanceof Actor ? p : null;
  };

  Hooks.on("createActiveEffect", (effect, _options, userId) => {
    const actor = onEffectParentActor(effect);
    if (!actor || !dx3rdShouldRunEffectConditionSync(actor, userId)) return;
    void dx3rdSyncConditionsFromEffects(actor);
  });

  Hooks.on("deleteActiveEffect", (effect, _options, userId) => {
    const actor = onEffectParentActor(effect);
    if (!actor || !dx3rdShouldRunEffectConditionSync(actor, userId)) return;
    const suppressChat = _options?.dx3rdSuppressEffectRemovalChat === true;
    if (!suppressChat && !effect.disabled) {
      const keys = dx3rdCondKeysFromStatusIds(dx3rdStatusesFromEffect(effect));
      dx3rdPostEffectRemovalChatIfAvailable(actor, keys);
    }
    void dx3rdSyncConditionsFromEffects(actor);
  });

  Hooks.on("updateActiveEffect", (effect, changes, _options, userId) => {
    if (changes.disabled === undefined && changes.statuses === undefined) return;
    const actor = onEffectParentActor(effect);
    if (!actor || !dx3rdShouldRunEffectConditionSync(actor, userId)) return;

    const snap = _dx3rdPreUpdateEffectSnapshot.get(effect);
    _dx3rdPreUpdateEffectSnapshot.delete(effect);

    /** @type {string[]} */
    let removalKeys = [];
    if (snap && changes.disabled === true && !snap.disabled) {
      removalKeys = dx3rdCondKeysFromStatusIds(snap.statuses);
    } else if (!snap && changes.disabled === true && effect.disabled === true) {
      // 원격 executor는 initiating client의 preUpdate snapshot을 공유하지 않으므로 현재 status ids로 보완한다.
      removalKeys = dx3rdCondKeysFromStatusIds(dx3rdStatusesFromEffect(effect));
    } else if (snap && changes.statuses !== undefined) {
      const now = dx3rdStatusesFromEffect(effect);
      for (const id of snap.statuses) {
        if (!now.has(id)) {
          const k = DX3RD_EFFECT_STATUS_TO_CONDITION_KEY[id];
          if (k) removalKeys.push(k);
        }
      }
    }
    const suppressChat = _options?.dx3rdSuppressEffectRemovalChat === true;
    if (!suppressChat && removalKeys.length) {
      dx3rdPostEffectRemovalChatIfAvailable(actor, [...new Set(removalKeys)]);
    }

    void dx3rdSyncConditionsFromEffects(actor);
  });

  for (const a of game.actors) {
    const isExecutor = window.DX3rdAuthority?.isCurrentActorMutationExecutor?.(a, {
      initiatorUserId: "",
      allowInitiatorGm: false
    }) === true;
    if (isExecutor) {
      void dx3rdSyncConditionsFromEffects(a, { silentConditionDialog: true });
      void dx3rdSyncAppliedItemsFromSheetConditions(a);
      void dx3rdClearBloodsuckingOnDefeatedIfNeeded(a);
    }
  }

  Hooks.on("updateActor", (actor, changes, options, userId) => {
    if (!(actor instanceof Actor)) return;
    if (actor.type !== "character" && actor.type !== "npc") return;
    if (!changes || typeof changes !== "object") return;

    const isMutationExecutor = window.DX3rdAuthority?.isCurrentActorMutationExecutor?.(actor, {
      initiatorUserId: userId ?? "",
      allowInitiatorGm: userId !== undefined && userId !== null
    }) === true;

    const aid = String(actor.id ?? "");
    if (aid) {
      const prev = _dx3rdPreUpdateBerserkSnapshot.get(aid);
      _dx3rdPreUpdateBerserkSnapshot.delete(aid);
      const berserkTouched =
        foundry.utils.hasProperty(changes, "system.conditions.berserk.active") ||
        foundry.utils.hasProperty(changes, "system.conditions.berserk.type");

      if (isMutationExecutor && !_dx3rdMasochismResolveInFlight.has(aid)) {
        if (
          berserkTouched &&
          actor.system?.conditions?.berserk?.active === true &&
          dx3rdGetBerserkType(actor) === "selfmutilation" &&
          !(prev?.active === true && prev?.type === "selfmutilation")
        ) {
          void dx3rdResolveMasochismIfNew(actor);
        }
        if (
          berserkTouched &&
          actor.system?.conditions?.berserk?.active === true &&
          dx3rdGetBerserkType(actor) === "fear" &&
          !(prev?.active === true && prev?.type === "fear")
        ) {
          void dx3rdApplyRigorWhenUrgeBerserkFearBegins(actor);
        }
      }
    }

    // 전투불능 후속 정리도 같은 단일 executor만 수행한다.
    if (isMutationExecutor && foundry.utils.hasProperty(changes, "system.conditions.defeated.active")) {
      void dx3rdClearBloodsuckingOnDefeatedIfNeeded(actor);
    }

    if (
      !foundry.utils.hasProperty(changes, "system.conditions.rigor.active") &&
      !foundry.utils.hasProperty(changes, "system.conditions.dazed.active") &&
      !foundry.utils.hasProperty(changes, "system.conditions.berserk.active") &&
      !foundry.utils.hasProperty(changes, "system.conditions.berserk.type")
    ) {
      return;
    }
    if (isMutationExecutor) void dx3rdSyncAppliedItemsFromSheetConditions(actor);
  });
});
