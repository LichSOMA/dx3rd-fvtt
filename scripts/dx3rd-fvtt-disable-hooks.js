/* global foundry, game, Hooks, ui, Actor */

/**
 * 게임 이벤트 `timingValue`와 맞춰 임베디드 아이템을 갱신한다.
 * - **적용 해제**: `system.disable`(또는 적용의 `targetApplied.disable`) === `timingValue`
 *   - 일반(`type !== "applied"`): `active.state`를 끔.
 *   - **`applied`**: 동일 조건이면 **아이템 임베디드 문서를 삭제**(`deleteEmbeddedDocuments`).
 * - **사용 횟수 0**: `options.resetUses` 이고 `used.reset` === `timingValue`
 * - **공격 횟수 0**: `options.resetAttacks` 이고 `used.attackReset` === `timingValue`
 * 위 셋은 서로 독립이다(해제는 판정 직후, 사용 초기화만 시나리오 종료 등).
 * @see docs/ItemDisableHook.md — 저장 값·설계 가이드
 * @see docs/dx3rd-fvtt-disable-hooks.md — API·호출 예
 */

/**
 * @typedef {object} DX3rdDisableHookOptions
 * @property {boolean} [resetUses=false] — `used.reset === timingValue`일 때만 `used.state`를 0으로.
 * @property {boolean} [resetAttacks=false] — `used.attackReset === timingValue`일 때만 `used.attackState`를 0으로.
 */

/**
 * @param {foundry.documents.Item} item
 * @param {string} timingValue — `afterRound` 등 (`item-sheet.js` 해제·사용·공격 초기화 값과 동일한 문자열)
 * @param {DX3rdDisableHookOptions} [options]
 * @returns {{ _id: string, system: object } | { _id: string, delete: true } | null}
 */
function dx3rdBuildEmbeddedItemDisableUpdate(item, timingValue, options) {
  const o = options ?? {};
  const sys = item.system ?? {};
  const want = String(timingValue ?? "").trim();
  if (!want) return null;

  // 확장: 장면/시나리오 종료 시 임베디드 아이템 정리
  // - afterScene / afterScenario: 작성(무기 created) 체크된 아이템 삭제
  // - afterScenario: 매입(buy) 및 임시 취득(temporary) 체크된 아이템 삭제
  const isAfterSceneOrScenario = want === "afterScene" || want === "afterScenario";
  if (isAfterSceneOrScenario && item?.type === "weapon" && sys.created === true) {
    return { _id: item.id, delete: true };
  }
  if (want === "afterScenario" && (sys.buy === true || sys.temporary === true)) {
    return { _id: item.id, delete: true };
  }

  const isApplied = item.type === "applied";
  const d = String(isApplied ? sys.targetApplied?.disable ?? "" : sys.disable ?? "").trim();

  let changeActive = false;
  let changeUses = false;
  let changeAttacks = false;
  let changeResetBase = false;

  if (d && d !== "disableNot" && d === want && sys.active?.state === true) {
    changeActive = true;
  }

  if (o.resetUses && String(sys.used?.reset ?? "").trim() === want) {
    const st = Number(sys.used?.state ?? 0) || 0;
    if (st !== 0) changeUses = true;
  }
  if (o.resetAttacks && String(sys.used?.attackReset ?? "").trim() === want) {
    const ast = Number(sys.used?.attackState ?? 0) || 0;
    if (ast !== 0) changeAttacks = true;
  }

  // 확장: 장면/시나리오 종료(afterScene/afterScenario) 시 원본값으로 상세 수치 초기화
  const canResetBase =
    (want === "afterScene" || want === "afterScenario") &&
    item &&
    (item.type === "weapon" || item.type === "vehicle" || item.type === "protect");
  const rb = canResetBase ? sys.extension?.resetBase : null;
  const rbEnabled = rb?.enabled === true;
  const rbv = rbEnabled ? rb?.values : null;
  /** @type {Record<string, unknown>} */
  const resetBasePatch = {};
  if (rbEnabled && rbv && typeof rbv === "object") {
    if (item.type === "weapon") {
      if (typeof rbv.modify === "string" && String(sys.modify ?? "") !== rbv.modify) {
        resetBasePatch.modify = rbv.modify;
        changeResetBase = true;
      }
      if (typeof rbv.attack === "string" && String(sys.attack ?? "") !== rbv.attack) {
        resetBasePatch.attack = rbv.attack;
        changeResetBase = true;
      }
      if (typeof rbv.guard === "string" && String(sys.guard ?? "") !== rbv.guard) {
        resetBasePatch.guard = rbv.guard;
        changeResetBase = true;
      }
      if (typeof rbv.range === "string" && String(sys.range ?? "") !== rbv.range) {
        resetBasePatch.range = rbv.range;
        changeResetBase = true;
      }
    } else if (item.type === "vehicle") {
      if (typeof rbv.attack === "string" && String(sys.attack ?? "") !== rbv.attack) {
        resetBasePatch.attack = rbv.attack;
        changeResetBase = true;
      }
      if (typeof rbv.initiative === "string" && String(sys.initiative ?? "") !== rbv.initiative) {
        resetBasePatch.initiative = rbv.initiative;
        changeResetBase = true;
      }
      if (typeof rbv.armor === "string" && String(sys.armor ?? "") !== rbv.armor) {
        resetBasePatch.armor = rbv.armor;
        changeResetBase = true;
      }
      if (typeof rbv.move === "string" && String(sys.move ?? "") !== rbv.move) {
        resetBasePatch.move = rbv.move;
        changeResetBase = true;
      }
    } else if (item.type === "protect") {
      if (typeof rbv.dodge === "string" && String(sys.dodge ?? "") !== rbv.dodge) {
        resetBasePatch.dodge = rbv.dodge;
        changeResetBase = true;
      }
      if (typeof rbv.init === "string" && String(sys.init ?? "") !== rbv.init) {
        resetBasePatch.init = rbv.init;
        changeResetBase = true;
      }
      if (typeof rbv.armor === "string" && String(sys.armor ?? "") !== rbv.armor) {
        resetBasePatch.armor = rbv.armor;
        changeResetBase = true;
      }
    }
  }

  if (!changeActive && !changeUses && !changeAttacks && !changeResetBase) return null;

  /** `applied` + 해제 타이밍 일치 → 적용 끄기 대신 임베디드 아이템 삭제 */
  if (isApplied && changeActive) {
    return { _id: item.id, delete: true };
  }

  /** @type {object} */
  const systemPatch = {};
  if (changeActive) systemPatch.active = { state: false };

  if (changeUses || changeAttacks) {
    const u = foundry.utils.duplicate(sys.used ?? {});
    if (changeUses) u.state = 0;
    if (changeAttacks) u.attackState = 0;
    systemPatch.used = u;
  }

  if (changeResetBase) {
    Object.assign(systemPatch, resetBasePatch);
  }

  return { _id: item.id, system: systemPatch };
}

/**
 * @param {foundry.documents.Actor} actor
 * @param {string} timingValue
 * @param {DX3rdDisableHookOptions} [options]
 */
async function dx3rdProcessActorEmbeddedDisableItems(actor, timingValue, options) {
  /** @type {Map<string, { _id: string, system: object }>} */
  const updatesById = new Map();
  /** @type {string[]} */
  const deleteIds = [];
  const deleteSet = new Set();
  const want = String(timingValue ?? "").trim();

  /**
   * applied 카운트 문자열 파싱.
   * "-" 또는 비숫자는 카운트 없음(null), 숫자는 0+ 정수.
   * @param {unknown} raw
   * @returns {number | null}
   */
  const parseAppliedCount = (raw) => {
    const s = String(raw ?? "").trim();
    if (!s || s === "-") return null;
    if (!/^\d+$/.test(s)) return null;
    return Math.max(0, Math.trunc(Number(s)));
  };

  for (const item of actor.items) {
    const patch = dx3rdBuildEmbeddedItemDisableUpdate(item, timingValue, options);
    if (patch) {
      if (patch.delete === true) {
        deleteSet.add(patch._id);
      } else {
        updatesById.set(patch._id, patch);
      }
    }

    // applied 전용 카운트 감소: afterRound마다 숫자 카운트 1 감소, 0이면 아이템 제거.
    if (want === "afterRound" && item?.type === "applied") {
      const n = parseAppliedCount(item.system?.count);
      if (n === null) continue;
      const next = n - 1;
      if (next <= 0) {
        deleteSet.add(item.id);
        updatesById.delete(item.id);
      } else if (!deleteSet.has(item.id)) {
        const base = updatesById.get(item.id) ?? { _id: item.id, system: {} };
        base.system = base.system && typeof base.system === "object" ? base.system : {};
        base.system.count = String(next);
        updatesById.set(item.id, base);
      }
    }
  }
  for (const id of deleteSet) deleteIds.push(id);
  const updates = [...updatesById.values()].filter((u) => !deleteSet.has(u._id));
  if (deleteIds.length) await actor.deleteEmbeddedDocuments("Item", deleteIds);
  if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
}

/**
 * 상태 아이콘/ActiveEffect 기반 상태이상 제거(채팅 메시지 없이).
 * @param {foundry.documents.Actor} actor
 * @param {string[]} statusIds
 * @returns {Promise<number>} 삭제된 ActiveEffect 개수
 */
async function dx3rdRemoveActorStatusEffects(actor, statusIds) {
  if (!actor?.effects || !Array.isArray(statusIds) || !statusIds.length) return 0;
  const toDelete = [];
  for (const ef of actor.effects) {
    if (!ef?.statuses) continue;
    for (const id of statusIds) {
      if (ef.statuses.has(id)) {
        toDelete.push(ef.id);
        break;
      }
    }
  }
  if (!toDelete.length) return 0;
  // 다른 정리 경로(actor.js/socket.js)와 동일하게 "효과 제거 메시지"를 억제한다.
  await actor.deleteEmbeddedDocuments("ActiveEffect", toDelete, { dx3rdSuppressEffectRemovalChat: true });
  return toDelete.length;
}

/**
 * `afterRound` / `afterScene` 등 특정 타이밍에서 액터 컨디션을 정리한다.
 * - 전투 시스템 구현 전 단계에서 disableHook 쪽으로 “상태이상 정리”를 모으기 위한 확장.
 * @param {foundry.documents.Actor} actor
 * @param {string} timingValue
 */
async function dx3rdProcessActorConditionsForDisableTiming(actor, timingValue) {
  if (!(actor instanceof globalThis.Actor)) return;
  const want = String(timingValue ?? "").trim();
  if (!want) return;

  // Focus(FS): 해프닝 적용 체크 해제 (releaseTiming에 따라)
  // - afterRound: releaseTiming === "afterRound"인 applied happening 해제
  // - afterScene: releaseTiming === "afterScene"인 applied happening 해제
  if (actor.type === "focus" && (want === "afterRound" || want === "afterScene")) {
    const entries = actor.system?.focus?.happening?.table?.entries;
    const arr = Array.isArray(entries) ? entries : [];
    if (!arr.length) return false;
    let changed = false;
    const next = arr.map((e) => {
      if (!e || typeof e !== "object") return e;
      if (e.applyCheck !== true) return e;
      const rt = String(e.releaseTiming ?? "-").trim() || "-";
      if (rt !== want) return e;
      changed = true;
      const out = { ...e, applyCheck: false };
      // 이번 라운드용 resolved 텍스트가 남아있으면 정리
      if (Object.prototype.hasOwnProperty.call(out, "_resolvedText")) delete out._resolvedText;
      if (Object.prototype.hasOwnProperty.call(out, "_resolvedAtRound")) delete out._resolvedAtRound;
      return out;
    });
    if (changed) {
      try {
        await actor.update({ "system.focus.happening.table.entries": next });
      } catch (_e) {
        /* ignore */
      }
    }
    return changed;
  }

  // afterRound: 방심(dazed) 해제 (토큰/컴배턴트에 붙은 상태이상 자체 제거)
  if (want === "afterRound") {
    const removedCount = await dx3rdRemoveActorStatusEffects(actor, ["dazed"]);
    // 시트 값도 같이 정리(존재할 때만)
    if (actor.system?.conditions?.dazed?.active === true) {
      await actor.update({ "system.conditions.dazed.active": false });
    }
    return removedCount > 0;
  }

  // afterScene: 전투 종료 정리용 (상태이상/전투 상태 초기화)
  if (want === "afterScene") {
    /** @type {Record<string, unknown>} */
    const updates = {
      "system.conditions.actionEnd.active": false,
      "system.conditions.actionEnd.value": null,
      "system.conditions.actionDelay.active": false,
      "system.conditions.actionDelay.value": null
    };

    // extraAction은 체크 유지, value만 리셋
    // 주의: actor.js의 normalizeExtraActionBlock은 payload에 active가 없으면 false로 간주해 블록을 꺼버린다.
    // 따라서 value만 업데이트하지 말고 active/max를 함께 싣는다.
    const ea = actor.system?.conditions?.extraAction;
    // extraAction은 payload에서 active가 누락되면 정규화로 꺼질 수 있으므로
    // afterScene에서는 항상(active 여부와 무관하게) active/max/value를 함께 싣는다.
    if (ea && typeof ea === "object") {
      const active = !!ea.active;
      const maxN = Number(ea?.max) === 2 ? 2 : 1;
      updates["system.conditions.extraAction.active"] = active;
      updates["system.conditions.extraAction.max"] = maxN;
      updates["system.conditions.extraAction.value"] = active ? 0 : 0;
    }

    let anyRemoved = false;

    // 상태이상 해제: 사독/증오/공포/경직/중압/방심/폭주
    // - 실제 토큰 상태이상(아이콘/ActiveEffect) 제거 + 시트 값(active/부가필드) 정리
    // ActiveEffect 삭제가 1개라도 있으면 메시지 조건을 만족한다.
    const removedCount = await dx3rdRemoveActorStatusEffects(actor, [
      "poisoned",
      "hatred",
      "fear",
      "rigor",
      "pressure",
      "dazed",
      "berserk"
    ]);
    if (removedCount > 0) anyRemoved = true;

    // 시트 조건 값 정리
    updates["system.conditions.poisoned.active"] = false;
    updates["system.conditions.poisoned.value"] = "";
    updates["system.conditions.hatred.active"] = false;
    updates["system.conditions.hatred.target"] = "";
    updates["system.conditions.fear.active"] = false;
    updates["system.conditions.fear.target"] = "";
    updates["system.conditions.rigor.active"] = false;
    updates["system.conditions.pressure.active"] = false;
    updates["system.conditions.dazed.active"] = false;
    updates["system.conditions.berserk.active"] = false;
    updates["system.conditions.berserk.type"] = "-";

    await actor.update(updates);
    return anyRemoved;
  }
  return false;
}

async function dx3rdPostAfterSceneAllConditionsClearedIfNeeded(anyRemoved) {
  if (!anyRemoved) return;
  const sc = window.DX3rdSystemChat;
  if (typeof sc?.post !== "function") return;
  const text = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.DisableHooks.AfterSceneAllConditionsCleared"));
  // 아이콘/인물 초상 없이(특정 액터 아님) — actor를 null로 둔다.
  await sc.post(text, { actor: null });
}

async function dx3rdPostAfterRoundAllDazedClearedIfNeeded(anyRemoved) {
  if (!anyRemoved) return;
  const sc = window.DX3rdSystemChat;
  if (typeof sc?.post !== "function") return;
  const text = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.DisableHooks.AfterRoundAllDazedCleared"));
  await sc.post(text, { actor: null });
}

/**
 * @returns {foundry.documents.Actor[]}
 */
function dx3rdDisableHookActorsFromActiveScene() {
  const scene = game.scenes?.active;
  if (!scene) return [];
  const byId = new Map();
  for (const tokenDoc of scene.tokens) {
    const a = tokenDoc.actor;
    if (a) byId.set(a.id, a);
  }
  return [...byId.values()];
}

/**
 * @returns {foundry.documents.Actor[]}
 */
function dx3rdDisableHookActorsFromActiveCombat() {
  const combat = game.combat;
  if (!combat) return [];
  const out = [];
  const seen = new Set();
  for (const c of combat.combatants) {
    const a = c.actor;
    if (a && !seen.has(a.id)) {
      seen.add(a.id);
      out.push(a);
    }
  }
  return out;
}

/**
 * @param {string} timingValue
 * @param {DX3rdDisableHookOptions} [options]
 */
async function dx3rdRunDisableHookAll(timingValue, options) {
  if (!game.user.isGM) {
    ui.notifications?.warn(game.i18n.localize("DX3rd.DisableHooks.WarnGMOnly"));
    return;
  }
  let anyAfterSceneRemoved = false;
  let anyAfterRoundRemoved = false;
  for (const actor of game.actors) {
    await dx3rdProcessActorEmbeddedDisableItems(actor, timingValue, options);
    const removed = await dx3rdProcessActorConditionsForDisableTiming(actor, timingValue);
    if (removed) {
      if (String(timingValue ?? "").trim() === "afterScene") anyAfterSceneRemoved = true;
      // afterRound "모든 방심 해제"는 FS 해프닝 해제와 무관해야 하므로 focus는 제외
      if (String(timingValue ?? "").trim() === "afterRound" && actor?.type !== "focus") anyAfterRoundRemoved = true;
    }
  }
  if (String(timingValue ?? "").trim() === "afterScene") {
    await dx3rdPostAfterSceneAllConditionsClearedIfNeeded(anyAfterSceneRemoved);
  }
  if (String(timingValue ?? "").trim() === "afterRound") {
    await dx3rdPostAfterRoundAllDazedClearedIfNeeded(anyAfterRoundRemoved);
  }
}

/**
 * @param {string} timingValue
 * @param {DX3rdDisableHookOptions} [options]
 */
async function dx3rdRunDisableHookScene(timingValue, options) {
  if (!game.user.isGM) {
    ui.notifications?.warn(game.i18n.localize("DX3rd.DisableHooks.WarnGMOnly"));
    return;
  }
  const scene = game.scenes?.active;
  if (!scene) {
    ui.notifications?.warn(game.i18n.localize("DX3rd.DisableHooks.WarnNoActiveScene"));
    return;
  }
  let anyAfterSceneRemoved = false;
  let anyAfterRoundRemoved = false;
  for (const actor of dx3rdDisableHookActorsFromActiveScene()) {
    await dx3rdProcessActorEmbeddedDisableItems(actor, timingValue, options);
    const removed = await dx3rdProcessActorConditionsForDisableTiming(actor, timingValue);
    if (removed) {
      if (String(timingValue ?? "").trim() === "afterScene") anyAfterSceneRemoved = true;
      // afterRound "모든 방심 해제"는 FS 해프닝 해제와 무관해야 하므로 focus는 제외
      if (String(timingValue ?? "").trim() === "afterRound" && actor?.type !== "focus") anyAfterRoundRemoved = true;
    }
  }
  if (String(timingValue ?? "").trim() === "afterScene") {
    await dx3rdPostAfterSceneAllConditionsClearedIfNeeded(anyAfterSceneRemoved);
  }
  if (String(timingValue ?? "").trim() === "afterRound") {
    await dx3rdPostAfterRoundAllDazedClearedIfNeeded(anyAfterRoundRemoved);
  }
}

/**
 * @param {string} timingValue
 * @param {DX3rdDisableHookOptions} [options]
 */
async function dx3rdRunDisableHookCombat(timingValue, options) {
  if (!game.user.isGM) {
    ui.notifications?.warn(game.i18n.localize("DX3rd.DisableHooks.WarnGMOnly"));
    return;
  }
  if (!game.combat) return;
  let anyAfterSceneRemoved = false;
  let anyAfterRoundRemoved = false;
  for (const actor of dx3rdDisableHookActorsFromActiveCombat()) {
    await dx3rdProcessActorEmbeddedDisableItems(actor, timingValue, options);
    const removed = await dx3rdProcessActorConditionsForDisableTiming(actor, timingValue);
    if (removed) {
      if (String(timingValue ?? "").trim() === "afterScene") anyAfterSceneRemoved = true;
      // afterRound "모든 방심 해제"는 FS 해프닝 해제와 무관해야 하므로 focus는 제외
      if (String(timingValue ?? "").trim() === "afterRound" && actor?.type !== "focus") anyAfterRoundRemoved = true;
    }
  }
  if (String(timingValue ?? "").trim() === "afterScene") {
    await dx3rdPostAfterSceneAllConditionsClearedIfNeeded(anyAfterSceneRemoved);
  }
  if (String(timingValue ?? "").trim() === "afterRound") {
    await dx3rdPostAfterRoundAllDazedClearedIfNeeded(anyAfterRoundRemoved);
  }
}

/**
 * @param {foundry.documents.Actor} actor
 * @param {string} timingValue
 * @param {DX3rdDisableHookOptions} [options]
 */
async function dx3rdRunDisableHookActor(actor, timingValue, options) {
  if (!(actor instanceof globalThis.Actor)) return;
  if (!game.user.isGM && !actor.isOwner) {
    ui.notifications?.warn(game.i18n.localize("DX3rd.DisableHooks.WarnActorPermission"));
    return;
  }
  await dx3rdProcessActorEmbeddedDisableItems(actor, timingValue, options);
  const removed = await dx3rdProcessActorConditionsForDisableTiming(actor, timingValue);
  if (String(timingValue ?? "").trim() === "afterScene") {
    await dx3rdPostAfterSceneAllConditionsClearedIfNeeded(!!removed);
  }
  if (String(timingValue ?? "").trim() === "afterRound") {
    // afterRound "모든 방심 해제"는 FS 해프닝 해제와 무관해야 하므로 focus는 제외
    await dx3rdPostAfterRoundAllDazedClearedIfNeeded(!!removed && actor?.type !== "focus");
  }
}

Hooks.once("init", () => {
  window.DX3rdDisableHooks = {
    buildEmbeddedItemUpdate: dx3rdBuildEmbeddedItemDisableUpdate,
    processActor: dx3rdProcessActorEmbeddedDisableItems,
    actorsFromActiveScene: dx3rdDisableHookActorsFromActiveScene,
    actorsFromActiveCombat: dx3rdDisableHookActorsFromActiveCombat,
    runForAll: dx3rdRunDisableHookAll,
    runForScene: dx3rdRunDisableHookScene,
    runForCombat: dx3rdRunDisableHookCombat,
    runForActor: dx3rdRunDisableHookActor
  };
});
