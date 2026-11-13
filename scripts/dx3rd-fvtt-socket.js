/* global foundry, game, Hooks, ui */

/**
 * 시스템 소켓 — 액터 상태 변경은 User.character 할당 유저를 우선하고,
 * 처리 가능한 할당 유저가 없으면 실행 GM 또는 단일 primary GM으로 위임한다.
 * GM 전용 작업도 실행한 GM이 직접 처리하고, 비GM 요청만 primary GM이 처리한다.
 *
 * `game.socket.emit`은 송신 클라이언트에 이벤트가 다시 오지 않는 경우가 있어,
 * `recipientIds`에 **현재 사용자**가 포함되면 송신 직후 같은 클라이언트에서 로컬 처리한다.
 */
(function () {
  const SYSTEM_ID = "dx3rd-fvtt";
  const FLAG_SCOPE = "dx3rd-fvtt";
  const SOCKET_ACTION = "openApplyDamageDialog";
  const SOCKET_ACTION_HEAL = "openApplyHealDialog";
  const SOCKET_ACTION_AFTER_DAMAGE_APPLY = "afterDamageApply";
  const SOCKET_ACTION_AFTER_DAMAGE_BATCH_RECORD = "afterDamageBatchRecord";
  const SOCKET_ACTION_APPLY_TARGET_APPLIED = "applyTargetAppliedItem";
  const SOCKET_ACTION_REMOVE_APPLIED_ITEMS = "removeAppliedItems";
  const SOCKET_ACTION_SUMMON_REPLACE_TOKEN = "summonReplaceToken";
  const SOCKET_ACTION_APPLY_CONDITION_EFFECTS = "applyConditionEffects";
  const SOCKET_ACTION_CREATE_EMBEDDED_ITEMS = "createEmbeddedItems";
  const SOCKET_ACTION_SUBLIMATION_CUTIN = "dx3rdShowSublimationCutIn";

  const TRANSIENT_STATE_TTL_MS = 180_000;
  const _afterDamageProcessed = new Set();
  const _targetAppliedProcessed = new Set();
  /** chatMessageId:targetId — 실제 회복 mutation 실행 클라이언트에서 중복 방지 */
  const _healApplyProcessed = new Set();

  /** @type {Map<string, object>} */
  const _afterDamageBatchAgg = new Map();

  /** 최근 요청 중복 방지 ID는 180초만 유지한다. */
  function rememberProcessedForTtl(set, key) {
    const k = String(key ?? "").trim();
    if (!k) return true;
    if (set.has(k)) return false;
    set.add(k);
    setTimeout(() => set.delete(k), TRANSIENT_STATE_TTL_MS);
    return true;
  }

  /** 현재 액터가 진행 중인 Main에 속할 때만 transient batch scope를 부여한다. */
  function mainCombatScopeForActor(actor) {
    const combat = game.combat ?? null;
    if (!combat?.started || !actor) return { combatId: "", initiativeEpoch: null, round: null };
    if (String(combat.getFlag?.(FLAG_SCOPE, "phase") ?? "") !== "main") {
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
      initiativeEpoch: Math.max(0, Math.trunc(Number(combat.getFlag?.(FLAG_SCOPE, "initiativeEpoch") ?? 0) || 0)),
      round: Math.max(0, Math.trunc(Number(combat.round) || 0))
    };
  }

  /** combat/epoch가 명시된 afterDamage는 그 Main이 끝난 뒤에는 다시 실행하지 않는다. */
  function isAfterDamageScopeCurrent(payload) {
    const combatId = String(payload?.combatId ?? "").trim();
    if (!combatId) return true; // 기존 메시지/비전투 사용 호환
    const combat = game.combats?.get?.(combatId) ?? null;
    if (!combat?.started) return false;
    if (String(combat.getFlag?.(FLAG_SCOPE, "phase") ?? "") !== "main") return false;
    const expectedEpoch = Number(payload?.initiativeEpoch);
    if (Number.isFinite(expectedEpoch)) {
      const currentEpoch = Math.max(0, Math.trunc(Number(combat.getFlag?.(FLAG_SCOPE, "initiativeEpoch") ?? 0) || 0));
      if (currentEpoch !== Math.trunc(expectedEpoch)) return false;
    }
    return true;
  }

  function touchTimedBatch(map, key, batch) {
    if (!batch) return;
    if (batch.expiryTimer) clearTimeout(batch.expiryTimer);
    batch.lastActivityAt = Date.now();
    batch.expiryTimer = setTimeout(() => {
      const current = map.get(key);
      if (current !== batch) return;
      const elapsed = Date.now() - Number(batch.lastActivityAt ?? 0);
      if (elapsed < TRANSIENT_STATE_TTL_MS) {
        touchTimedBatch(map, key, batch);
        return;
      }
      map.delete(key);
    }, TRANSIENT_STATE_TTL_MS);
  }

  function deleteTimedBatch(map, key) {
    const batch = map.get(key) ?? null;
    if (batch?.expiryTimer) clearTimeout(batch.expiryTimer);
    return map.delete(key);
  }

  /**
   * 아이템명에 `|` 가 있으면 그 앞만 표시(뒤는 생략).
   * @param {string} name
   * @returns {string}
   */
  function itemNameBeforeFirstPipe(name) {
    const s = String(name ?? "").trim();
    if (!s) return "";
    const i = s.indexOf("|");
    return (i >= 0 ? s.slice(0, i) : s).trim();
  }

  /**
   * 액터 mutation/dialog 처리자는 User.character 할당 유저를 우선하고 항상 한 명만 선택한다.
   * @param {foundry.documents.Actor} actor
   * @param {string} [initiatorUserId]
   * @returns {string[]}
   */
  function resolveApplyDamageRecipientUserIds(actor, initiatorUserId = game.userId) {
    if (!actor) return [];
    const fn = window.DX3rdAuthority?.getActorMutationRecipientIds;
    if (typeof fn === "function") return fn(actor, { initiatorUserId });
    if (actor.canUserModify?.(game.user, "update") === true) return [game.userId];
    const gm = window.DX3rdAuthority?.getPrimaryActiveGmUserId?.() ?? "";
    return gm ? [gm] : [];
  }

  /**
   * HP 회복은 실행한 유저가 대상 액터를 실제로 수정할 수 있으면 그 유저가 직접 처리하고,
   * 그렇지 않으면 단일 primary GM으로 위임한다.
   * @param {foundry.documents.Actor} actor
   * @param {string} [initiatorUserId]
   * @returns {string[]}
   */
  function resolveHealRecipientUserIds(actor, initiatorUserId = game.userId) {
    if (!actor) return [];
    const iid = String(initiatorUserId ?? "").trim();
    const initiator = iid
      ? game.users?.get?.(iid) ?? game.users?.find?.((u) => String(u?.id ?? "") === iid) ?? null
      : null;
    if (initiator?.active === true && actor.canUserModify?.(initiator, "update") === true) return [iid];
    const gm = getPrimaryActiveGmUserId();
    return gm ? [gm] : [];
  }

  /** @returns {string} */
  function getPrimaryActiveGmUserId() {
    return String(window.DX3rdAuthority?.getPrimaryActiveGmUserId?.() ?? "");
  }

  /**
   * 동일 채팅·대상 조합의 회복을 실제 mutation executor에서 한 번만 적용한다.
   * @param {object} payload
   */
  function applyHealOnce(payload) {
    if (!payload || typeof payload !== "object") return;
    if (typeof window.DX3rdApplyHealDialog?.apply !== "function") return;
    const mid = String(payload.chatMessageId ?? "").trim();
    const tid = String(payload.targetId ?? "").trim();
    if (mid && tid) {
      const key = `${mid}:${tid}`;
      if (!rememberProcessedForTtl(_healApplyProcessed, key)) return;
    }
    void window.DX3rdApplyHealDialog.apply(payload);
  }

  /**
   * `dx3rdAfterDamageApplied` — payload의 attackerId가 비었을 때 `sourceChatMessageId`·굴림 메시지로 복원.
   * @param {object} data
   * @returns {string}
   */
  function resolveAfterDamageAttackerIdFromHookData(data) {
    let id = String(data?.attackerId ?? "").trim();
    if (id) return id;
    const mid = String(data?.sourceChatMessageId ?? "").trim();
    if (!mid) return "";
    const msg = game.messages.get(mid);
    if (!msg) return "";
    const s = String(msg.speaker?.actor ?? "").trim();
    if (s) return s;
    const fl = msg.flags?.[FLAG_SCOPE] ?? {};
    return String(fl.sheetDamageAttackerActorId ?? "").trim();
  }

  /**
   * 동일 소스 아이템으로 재적용 시 제거할 `applied` 임베디드 id.
   * - `sourceItemId` 일치(우선)
   * - 예전 데이터에 `sourceItemId` 없음: 원본 아이템명(파이프 앞) + 선택적 `sourceActorId`로 일치
   * @param {foundry.documents.Actor} target
   * @param {{ sourceItemId?: unknown, sourceActorId?: unknown, sourceName?: unknown }} meta
   * @returns {string[]}
   */
  function findAppliedEmbeddedIdsToReplace(target, meta) {
    const sid = String(meta?.sourceItemId ?? "").trim();
    const said = String(meta?.sourceActorId ?? "").trim();
    const normNew = itemNameBeforeFirstPipe(String(meta?.sourceName ?? ""));
    const ids = [];
    for (const it of target.items ?? []) {
      if (String(it.type ?? "") !== "applied") continue;
      const sys = it.system ?? {};
      const oldSid = String(sys.sourceItemId ?? "").trim();
      const oldSaid = String(sys.sourceActorId ?? "").trim();
      if (sid && oldSid === sid) {
        ids.push(it.id);
        continue;
      }
      if (sid && !oldSid && normNew) {
        const oldNorm = itemNameBeforeFirstPipe(String(it.name ?? ""));
        if (oldNorm === normNew && (!said || !oldSaid || oldSaid === said)) ids.push(it.id);
      }
    }
    return ids;
  }

  /**
   * @param {foundry.documents.Item} sourceItem
   * @returns {{ sourceItemId: unknown, sourceActorId: unknown, sourceName: unknown }}
   */
  function appliedMetaFromSourceItem(sourceItem) {
    return {
      sourceItemId: sourceItem?.id ?? null,
      sourceActorId: sourceItem?.actor?.id ?? null,
      sourceName: sourceItem?.name ?? ""
    };
  }

  /**
   * 대상 액터에 동일 소스의 `applied`가 이미 있는지(삭제 대상 id가 있으면 true).
   * @param {foundry.documents.Actor} actor
   * @param {foundry.documents.Item} sourceItem
   */
  function hasAppliedFromSourceOnActor(actor, sourceItem) {
    if (!actor || !sourceItem) return false;
    return findAppliedEmbeddedIdsToReplace(actor, appliedMetaFromSourceItem(sourceItem)).length > 0;
  }

  /**
   * 대상 액터(소유자/GM)에게 applied 아이템 생성 요청.
   * @param {{ requestId?: string, targetActorId?: string, appliedItemData?: object }} payload
   */
  async function applyTargetAppliedItemOnTarget(payload) {
    const reqId = String(payload?.requestId ?? "").trim();
    if (reqId) {
      if (!rememberProcessedForTtl(_targetAppliedProcessed, reqId)) return;
    }

    const targetActorId = String(payload?.targetActorId ?? "").trim();
    if (!targetActorId) return;
    const target = game.actors.get(targetActorId);
    if (!target) return;
    if (target.canUserModify?.(game.user, "update") !== true) return;

    const data = payload?.appliedItemData;
    if (!data || typeof data !== "object") return;
    try {
      const sys = data.system && typeof data.system === "object" ? data.system : {};
      const replaceIds = new Set(findAppliedEmbeddedIdsToReplace(target, {
        sourceItemId: sys.sourceItemId,
        sourceActorId: sys.sourceActorId,
        sourceName: data.name
      }));
      for (const id of Array.isArray(payload?.deleteItemIds) ? payload.deleteItemIds : []) {
        const sid = String(id ?? "").trim();
        if (!sid) continue;
        const it = target.items?.get?.(sid);
        if (it?.type === "applied") replaceIds.add(sid);
      }
      if (replaceIds.size) await target.deleteEmbeddedDocuments("Item", [...replaceIds]);
      await target.createEmbeddedDocuments("Item", [data]);
    } catch (e) {
      console.warn("dx3rd-fvtt | applyTargetAppliedItemOnTarget failed", e);
    }
  }

  /**
   * 지정된 Applied 아이템들을 단일 actor mutation executor에서 제거한다.
   * @param {{ requestId?: string, targetActorId?: string, itemIds?: string[] }} payload
   */
  async function removeAppliedItemsOnActor(payload) {
    const reqId = String(payload?.requestId ?? "").trim();
    if (reqId) {
      if (!rememberProcessedForTtl(_targetAppliedProcessed, reqId)) return;
    }

    const targetActorId = String(payload?.targetActorId ?? "").trim();
    if (!targetActorId) return;
    const target = game.actors.get(targetActorId);
    if (!target?.canUserModify?.(game.user, "update")) return;
    const wanted = new Set((Array.isArray(payload?.itemIds) ? payload.itemIds : []).map(String).filter(Boolean));
    if (!wanted.size) return;
    const ids = [];
    for (const it of target.items ?? []) {
      if (it?.type !== "applied") continue;
      if (wanted.has(String(it.id))) ids.push(it.id);
    }
    if (!ids.length) return;
    try {
      await target.deleteEmbeddedDocuments("Item", ids);
    } catch (e) {
      console.warn("dx3rd-fvtt | removeAppliedItemsOnActor failed", e);
    }
  }

  /**
   * 소환 토큰 교체(동일 액터 토큰 삭제 후 생성) — GM만 처리.
   * @param {{ sceneId?: string, summonActorId?: string, deleteTokenIds?: string[], tokenData?: object, haste?: boolean }} payload
   */
  async function summonReplaceTokenOnGm(payload) {
    try {
      if (!game.user?.isGM) return;
      const sceneId = String(payload?.sceneId ?? "").trim();
      if (!sceneId) return;
      const scene = game.scenes?.get(sceneId);
      if (!scene) return;

      const actorId = String(payload?.summonActorId ?? "").trim();
      if (!actorId) return;
      const actor = game.actors?.get(actorId) ?? null;
      if (actor) {
        try {
          const hpMaxRaw = actor.system?.attributes?.hp?.max;
          const hpMax = Math.max(0, Math.trunc(Number(hpMaxRaw) || 0));
          await actor.update(
            {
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
            },
            { dx3rdSilentConditionDialog: true }
          );
          const bad = new Set(["poisoned", "hatred", "fear", "berserk", "rigor", "pressure", "dazed", "defeated"]);
          const effectIds = [];
          for (const ef of actor.effects ?? []) {
            if (ef.disabled) continue;
            const st = ef.statuses;
            const set = st instanceof Set ? st : Array.isArray(st) ? new Set(st) : new Set();
            if ([...bad].some((id) => set.has(id))) effectIds.push(ef.id);
          }
          if (effectIds.length) await actor.deleteEmbeddedDocuments("ActiveEffect", effectIds, { dx3rdSuppressEffectRemovalChat: true });
        } catch (_e) {
          /* ignore */
        }
      }

      // 삭제 대상: payload 우선, 없으면 씬에서 동일 actorId 전부
      let ids = Array.isArray(payload?.deleteTokenIds) ? payload.deleteTokenIds.map(String).filter(Boolean) : [];
      if (!ids.length) {
        ids = (scene.tokens ?? []).filter((t) => String(t.actorId ?? "") === actorId).map((t) => t.id).filter(Boolean);
      }
      if (ids.length) {
        await scene.deleteEmbeddedDocuments("Token", ids);
      }

      const data = payload?.tokenData;
      if (!data || typeof data !== "object") return;
      const created = await scene.createEmbeddedDocuments("Token", [data]);
      try {
        const td0 = created?.[0];
        if (td0?.id) {
          void window.DX3rdSummonCombat?.applyAfterSummon?.({
            sceneId: scene.id,
            tokenId: td0.id,
            haste: !!payload.haste
          });
        }
      } catch (se) {
        console.warn("dx3rd-fvtt | summon → combat (socket)", se);
      }
      try {
        const actorName = actor?.name ?? "";
        const nm = String(actorName).trim() || "";
        if (typeof window.DX3rdSystemChat?.post === "function") {
          await window.DX3rdSystemChat.post(
            game.i18n.format("DX3rd.Spells.SummonChatFormat", { name: foundry.utils.escapeHTML(nm) }),
            { actor }
          );
        }
      } catch (_e) {
        /* ignore */
      }
      try {
        const td = created?.[0];
        const t = td ? canvas.tokens?.get?.(td.id) : null;
        try {
          const bad = new Set(["poisoned", "hatred", "fear", "berserk", "rigor", "pressure", "dazed", "defeated"]);
          const a = t?.actor;
          if (a?.effects) {
            const ids = [];
            for (const ef of a.effects) {
              if (ef.disabled) continue;
              const st = ef.statuses;
              const set = st instanceof Set ? st : Array.isArray(st) ? new Set(st) : new Set();
              if ([...bad].some((id) => set.has(id))) ids.push(ef.id);
            }
            if (ids.length) {
              await a.deleteEmbeddedDocuments("ActiveEffect", ids, { dx3rdSuppressEffectRemovalChat: true });
            }
          }
        } catch {
          /* ignore */
        }
      } catch (_e) {
        /* ignore */
      }
    } catch (e) {
      console.warn("dx3rd-fvtt | summonReplaceTokenOnGm failed", e);
    }
  }

  /** 콤보 사용 중 targetApplied를 한 번에 병합하기 위한 임시 배치. */
  const _comboTargetAppliedBatches = new Map();

  /**
   * 콤보 본체와 멤버 파워의 targetApplied 전달을 잠시 모은다.
   * 일반 효과/비용/매크로 처리는 건드리지 않고 requestCreateAppliedItemsForTargets 호출만 배치한다.
   * @param {foundry.documents.Item} comboItem
   * @param {string} runTiming
   * @returns {string} batch token
   */
  function beginComboTargetAppliedBatch(comboItem, runTiming = "") {
    if (!comboItem || comboItem.type !== "combo" || !comboItem.actor?.id) return "";
    const now = Date.now();
    const scope = mainCombatScopeForActor(comboItem.actor);
    const sourceIds = new Set([String(comboItem.id)]);
    const C = window.DX3rdComboUtils;
    if (typeof C?.getComboMemberPowerIds === "function") {
      for (const id of C.getComboMemberPowerIds(comboItem) ?? []) {
        if (id) sourceIds.add(String(id));
      }
    }
    const token = foundry.utils.randomID();
    _comboTargetAppliedBatches.set(token, {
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
    touchTimedBatch(_comboTargetAppliedBatches, token, _comboTargetAppliedBatches.get(token));
    return token;
  }

  /** 명시된 token이 현재 item을 포함하는 콤보 배치인지 검증한다. */
  function getComboTargetAppliedBatchForItem(item, token = "", runTiming = "") {
    const key = String(token ?? "").trim();
    if (!key) return null;
    const batch = _comboTargetAppliedBatches.get(key) ?? null;
    if (!batch) return null;
    const itemId = String(item?.id ?? "").trim();
    const actorId = String(item?.actor?.id ?? "").trim();
    const rt = String(runTiming ?? "").trim();
    if (!itemId || !actorId) return null;
    if (batch.actorId !== actorId || !batch.sourceIds.has(itemId)) return null;
    if (batch.runTiming && rt && batch.runTiming !== rt) return null;
    if (batch.combatId && !isAfterDamageScopeCurrent(batch)) {
      deleteTimedBatch(_comboTargetAppliedBatches, key);
      return null;
    }
    touchTimedBatch(_comboTargetAppliedBatches, key, batch);
    return batch;
  }

  /** 예외/취소 시 아직 flush하지 않은 targetApplied 콤보 배치를 즉시 폐기한다. */
  function cancelComboTargetAppliedBatch(token) {
    const key = String(token ?? "").trim();
    if (!key) return false;
    return deleteTimedBatch(_comboTargetAppliedBatches, key);
  }

  /**
   * @param {object} batch
   * @param {foundry.documents.Item} item
   * @param {Map<string, foundry.documents.Actor>} uniqueTargets
   * @param {{ forceTarget?: boolean }} options
   */
  function queueComboTargetApplied(batch, item, uniqueTargets, options = {}) {
    const itemId = String(item?.id ?? "").trim();
    if (!batch || !itemId) return;
    let entry = batch.entries.get(itemId);
    if (!entry) {
      entry = { itemId, item, forceTarget: false, targets: new Map() };
      batch.entries.set(itemId, entry);
    }
    entry.item = item;
    if (options.forceTarget === true) entry.forceTarget = true;
    for (const [id, actor] of uniqueTargets) entry.targets.set(id, actor);
    touchTimedBatch(_comboTargetAppliedBatches, batch.token, batch);
  }

  /**
   * 배치된 콤보 targetApplied를 해제 타이밍별로 합쳐 대상당 Applied 하나로 생성한다.
   * 해제 타이밍이 다르면 규칙 의미 보존을 위해 별도 Applied로 남는다.
   * @param {string} token
   * @returns {Promise<{ delivered: boolean, targets: foundry.documents.Actor[] }>}
   */
  async function flushComboTargetAppliedBatch(token) {
    const key = String(token ?? "").trim();
    const batch = key ? _comboTargetAppliedBatches.get(key) : null;
    if (!batch) return { delivered: false, targets: [] };
    if (batch.combatId && !isAfterDamageScopeCurrent(batch)) {
      deleteTimedBatch(_comboTargetAppliedBatches, key);
      return { delivered: false, targets: [] };
    }
    deleteTimedBatch(_comboTargetAppliedBatches, key);

    const comboItem = batch.comboItem?.actor?.items?.get?.(batch.comboItem.id) ?? batch.comboItem;
    const sourceActor = comboItem?.actor ?? null;
    if (!comboItem || comboItem.type !== "combo" || !sourceActor) return { delivered: false, targets: [] };

    const resolveRows =
      typeof window.DX3rdActorUtils?.resolveTargetAppliedAttributeFormulas === "function"
        ? window.DX3rdActorUtils.resolveTargetAppliedAttributeFormulas
        : null;

    /** targetId -> disable -> merged data */
    const targetGroups = new Map();
    for (const entry of batch.entries.values()) {
      const source = sourceActor.items?.get?.(entry.itemId) ?? entry.item;
      if (!source) continue;
      const sys = source.system ?? {};
      if (sys.broken === true) continue;
      const ta = sys.targetApplied ?? {};
      if (entry.forceTarget !== true && ta.check !== true) continue;
      const rt =
        typeof window.DX3rdItemUtils?.targetAppliedRunTimingForRules === "function"
          ? window.DX3rdItemUtils.targetAppliedRunTimingForRules(source)
          : String(ta.runTiming ?? "").trim();
      if (batch.runTiming && rt !== batch.runTiming) continue;
      const disable = String(ta.disable ?? "").trim();
      if (!disable) continue;
      const attrs = Array.isArray(ta.attributes) ? ta.attributes : [];
      const desc = typeof sys.description === "string" ? sys.description.trim() : "";

      for (const target of entry.targets.values()) {
        if (!target?.id) continue;
        let byDisable = targetGroups.get(target.id);
        if (!byDisable) {
          byDisable = new Map();
          targetGroups.set(target.id, byDisable);
        }
        let group = byDisable.get(disable);
        if (!group) {
          group = { target, disable, attributes: [], descriptions: [], sourceIds: new Set() };
          byDisable.set(disable, group);
        }
        const resolved =
          typeof resolveRows === "function" ? resolveRows(target, source, attrs) : foundry.utils.duplicate(attrs);
        group.attributes.push(...resolved);
        if (desc && !group.descriptions.includes(desc)) group.descriptions.push(desc);
        group.sourceIds.add(String(source.id));
      }
    }

    let anyDelivered = false;
    const deliveredTargets = new Map();
    for (const [targetId, byDisable] of targetGroups) {
      for (const group of byDisable.values()) {
        const target = group.target;
        const stableSourceId = `${comboItem.id}::comboTargetApplied::${batch.runTiming || "any"}::${group.disable}`;
        const appliedBase = {
          type: "applied",
          name: String(comboItem.name ?? "").trim() || "",
          img: String(comboItem.img ?? "").trim() || "icons/svg/aura.svg",
          system: {
            description: group.descriptions.join("\n<hr>\n"),
            active: { state: true },
            targetApplied: { disable: group.disable },
            attributes: group.attributes,
            sourceItemId: stableSourceId,
            sourceActorId: sourceActor.id ?? null
          }
        };

        const recipientIds = resolveApplyDamageRecipientUserIds(target);
        const requestId = foundry.utils.randomID();
        const payload = {
          requestId,
          targetActorId: targetId,
          appliedItemData: foundry.utils.duplicate(appliedBase)
        };
        if (!recipientIds.length) {
          if (game.user.isGM) {
            await applyTargetAppliedItemOnTarget(payload);
            anyDelivered = true;
            deliveredTargets.set(targetId, target);
          }
          continue;
        }
        game.socket.emit(`system.${SYSTEM_ID}`, {
          action: SOCKET_ACTION_APPLY_TARGET_APPLIED,
          recipientIds,
          payload
        });
        if (recipientIds.includes(game.user.id)) await applyTargetAppliedItemOnTarget(payload);
        anyDelivered = true;
        deliveredTargets.set(targetId, target);
      }
    }

    if (anyDelivered && deliveredTargets.size) {
      try {
        const sc = window.DX3rdSystemChat;
        if (sc?.post && typeof sc.post === "function") {
          const targets = [...deliveredTargets.values()];
          const fmt = sc.formatItemEffectRecipientNamesHtml;
          const targetHtml =
            typeof fmt === "function"
              ? fmt(sourceActor, false, targets)
              : targets.map((t) => foundry.utils.escapeHTML(String(t?.name ?? ""))).join(", ");
          const rawName = String(comboItem.name ?? "");
          const itemName = foundry.utils.escapeHTML((rawName.split("|")[0]?.trim() || rawName.trim()) || "");
          const kind = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Items.Combo"));
          await sc.post(
            game.i18n.format("Chat.ItemEffectAppliedSystemBook", { actor: targetHtml, kind, item: itemName }),
            { actor: targets[0] ?? sourceActor }
          );
        }
      } catch (e) {
        console.warn("dx3rd-fvtt | merged combo targetApplied system chat failed", e);
      }
    }

    return { delivered: anyDelivered, targets: [...deliveredTargets.values()] };
  }

  /**
   * 소스 아이템의 targetApplied → 대상 액터에게 applied 아이템 생성·교체 요청.
   * @param {foundry.documents.Item} sourceItem
   * @param {foundry.documents.Actor[]} targets
   * @param {{ forceTarget?: boolean }} [options] `forceTarget`: 대상 탭 체크 없이도 적용(채팅 사용 시 옵션·대상 해제가 모두 있을 때 분기)
   * @returns {Promise<boolean>} 한 명 이상에게 전달되면 true
   */
  async function requestCreateAppliedItemsForTargets(sourceItem, targets, options = {}) {
    const item = sourceItem;
    if (!item) return false;
    const sys = item.system ?? {};
    const ta = sys.targetApplied ?? {};
    const forceTarget = options.forceTarget === true;
    if (!forceTarget && ta.check !== true) return false;
    const rt =
      typeof window.DX3rdItemUtils?.targetAppliedRunTimingForRules === "function"
        ? window.DX3rdItemUtils.targetAppliedRunTimingForRules(item)
        : String(ta.runTiming ?? "").trim();
    if (!rt) return false;
    const expectedRunTiming = String(options.runTiming ?? "").trim();
    if (expectedRunTiming && rt !== expectedRunTiming) return false;

    const disable = String(ta.disable ?? "").trim();
    // 해제 타이밍이 '-'(저장값 공백)이면 대상 applied 복제 생성 금지
    if (!disable) return false;
    const attrs = Array.isArray(ta.attributes) ? ta.attributes : [];
    const desc = typeof sys.description === "string" ? sys.description : "";
    const sourceActorId = item.actor?.id ?? null;

    const uniqueTargets = new Map();
    for (const a of targets || []) {
      if (a?.id && !uniqueTargets.has(a.id)) uniqueTargets.set(a.id, a);
    }
    if (!uniqueTargets.size) return false;

    const comboBatch = getComboTargetAppliedBatchForItem(item, options.batchToken, rt);
    if (comboBatch) {
      queueComboTargetApplied(comboBatch, item, uniqueTargets, options);
      // 실제 생성과 시스템 채팅은 flushComboTargetAppliedBatch에서 한 번만 처리한다.
      return false;
    }

    const resolveRows =
      typeof window.DX3rdActorUtils?.resolveTargetAppliedAttributeFormulas === "function"
        ? window.DX3rdActorUtils.resolveTargetAppliedAttributeFormulas
        : null;

    let anyDelivered = false;
    for (const target of uniqueTargets.values()) {
      const resolvedAttrs =
        typeof resolveRows === "function" ? resolveRows(target, item, attrs) : foundry.utils.duplicate(attrs);

      const appliedBase = {
        type: "applied",
        name: String(item.name ?? "").trim() || "",
        img: String(item.img ?? "").trim() || "icons/svg/aura.svg",
        system: {
          description: desc,
          active: { state: true },
          targetApplied: { disable },
          attributes: resolvedAttrs,
          sourceItemId: item.id ?? null,
          sourceActorId
        }
      };

      const recipientIds = resolveApplyDamageRecipientUserIds(target);
      const requestId = foundry.utils.randomID();
      const payload = {
        requestId,
        targetActorId: target.id,
        appliedItemData: foundry.utils.duplicate(appliedBase)
      };
      if (!recipientIds.length) {
        if (game.user.isGM) {
          await applyTargetAppliedItemOnTarget(payload);
          anyDelivered = true;
        }
        continue;
      }
      game.socket.emit(`system.${SYSTEM_ID}`, {
        action: SOCKET_ACTION_APPLY_TARGET_APPLIED,
        recipientIds,
        payload
      });
      if (recipientIds.includes(game.user.id)) {
        await applyTargetAppliedItemOnTarget(payload);
      }
      anyDelivered = true;
    }
    return anyDelivered;
  }

  /**
   * @param {ChatMessage} message
   * @param {string} attackerActorId
   * @returns {object | null}
   */
  function buildApplyDamagePayload(message, attackerActorId) {
    const roll = message?.rolls?.[0];
    let damageTotal = typeof roll?.total === "number" ? roll.total : Number(roll?.total);
    if (!Number.isFinite(damageTotal)) damageTotal = NaN;

    const flags = message?.flags?.[FLAG_SCOPE] ?? {};
    const fixedExt = flags.sheetExtensionHpDamageFixedTotal;
    if (!Number.isFinite(damageTotal) && Number.isFinite(Number(fixedExt))) {
      damageTotal = Math.trunc(Number(fixedExt));
    }
    let penetrate = Number(flags.sheetDamagePenetrate);
    if (!Number.isFinite(penetrate)) penetrate = 0;
    const penTrunc = Math.max(0, Math.trunc(penetrate));
    const ignoreArmor = flags.sheetDamageIgnoreArmor === true;
    const ignoreReduce = flags.sheetDamageIgnoreReduce === true;
    const ignoreGuard = flags.sheetDamageIgnoreGuard === true;

    const idStr = attackerActorId != null ? String(attackerActorId).trim() : "";
    const attacker = idStr ? game.actors.get(idStr) : null;
    const nameFromFlag =
      typeof flags.sheetDamageAttackerName === "string" ? String(flags.sheetDamageAttackerName).trim() : "";
    const summaryText = typeof flags.sheetDamageRollSummary === "string" ? flags.sheetDamageRollSummary : "";
    const sourceItemId = String(flags.sheetDamageSourceItemId ?? "").trim();
    const useId = String(flags.sheetDamageUseId ?? "").trim();
    const weaponItemIds = Array.isArray(flags.sheetDamageWeaponItemIds)
      ? [...new Set(flags.sheetDamageWeaponItemIds.map((v) => String(v ?? "").trim()).filter(Boolean))]
      : [];
    const hitTargetActorIds = Array.isArray(flags.sheetDamageHitTargetActorIds)
      ? [...new Set(flags.sheetDamageHitTargetActorIds.map((v) => String(v ?? "").trim()).filter(Boolean))]
      : [];
    const combatId = String(flags.sheetDamageCombatId ?? "").trim();
    const initiativeEpochRaw = Number(flags.sheetDamageInitiativeEpoch);
    const initiativeEpoch = Number.isFinite(initiativeEpochRaw) ? Math.trunc(initiativeEpochRaw) : null;

    return {
      attackerId: idStr,
      attackerName: attacker?.name ?? (nameFromFlag || ""),
      damageTotal,
      penetrate: penTrunc,
      ignoreArmor,
      ignoreReduce,
      ignoreGuard,
      summaryText,
      sourceItemId,
      useId,
      weaponItemIds,
      hitTargetActorIds,
      combatId,
      initiativeEpoch
    };
  }

  /**
   * @param {ChatMessage} message
   * @param {string} healerActorId
   * @returns {object | null}
   */
  function buildApplyHealPayload(message, healerActorId) {
    const roll = message?.rolls?.[0];
    let healTotal = typeof roll?.total === "number" ? roll.total : Number(roll?.total);
    if (!Number.isFinite(healTotal)) healTotal = NaN;

    const flags = message?.flags?.[FLAG_SCOPE] ?? {};
    const fixedExt = flags.sheetExtensionHpHealFixedTotal;
    if (!Number.isFinite(healTotal) && Number.isFinite(Number(fixedExt))) {
      healTotal = Math.trunc(Number(fixedExt));
    }

    const reviveDefeated = flags.sheetHealReviveDefeated === true;
    const resurrect = flags.sheetHealResurrect === true;

    const idStr = healerActorId != null ? String(healerActorId).trim() : "";
    const healer = idStr ? game.actors.get(idStr) : null;
    const nameFromFlag =
      typeof flags.sheetHealAttackerName === "string" ? String(flags.sheetHealAttackerName).trim() : "";

    return {
      attackerId: idStr,
      attackerName: healer?.name ?? (nameFromFlag || ""),
      healTotal,
      reviveDefeated,
      resurrect
    };
  }

  /**
   * 이번 공격에 실제로 귀속된 확장 소스 아이템 목록.
   * - power/psionic: 소스 자신
   * - combo: 콤보 자신 + 멤버 power
   * `afterHit`/`afterDamage` 확장은 이 목록에만 실행해 다른 콤보의 확장이 섞이지 않게 한다.
   * @param {foundry.documents.Actor} attacker
   * @param {string} sourceItemId
   * @returns {foundry.documents.Item[]}
   */
  function resolveAttackExtensionSourceItems(attacker, sourceItemId) {
    const sid = String(sourceItemId ?? "").trim();
    if (!attacker?.items || !sid) return [];
    const helper = window.DX3rdComboUtils?.getExecutionSourceItems;
    if (typeof helper === "function") return helper(attacker, sid);

    const source = attacker.items.get(sid);
    if (!source) return [];
    if (source.type === "power" || source.type === "psionic") return [source];
    if (source.type !== "combo") return [];

    const out = [source];
    const seen = new Set([source.id]);
    const C = window.DX3rdComboUtils;
    if (typeof C?.getComboMemberPowerIds === "function") {
      for (const pid of C.getComboMemberPowerIds(source)) {
        const p = attacker.items.get(String(pid));
        if (p?.type !== "power" || p.system?.broken === true || seen.has(p.id)) continue;
        seen.add(p.id);
        out.push(p);
      }
    }
    return out;
  }

  /**
   * 이번 공격 source + combo members의 `afterDamage` 처리. 방어자가 여럿이면 같은 공격 컨텍스트의 대상만 처리한다.
   * @param {{ requestId?: string, attackerId?: string, sourceItemId?: string }} payload
   * @param {string[]} defenderIds HP 1+ 감소가 확정된 방어자 id(순서 유지·중복 제거)
   */
  async function applyAfterDamageToAttackerCore(payload, defenderIds) {
    if (!isAfterDamageScopeCurrent(payload)) return;
    const reqId = String(payload?.requestId ?? "").trim();
    if (reqId && !rememberProcessedForTtl(_afterDamageProcessed, reqId)) return;

    const defenderIdsUniq = [...new Set(defenderIds.map(String).filter(Boolean))];
    if (defenderIdsUniq.length === 0) return;

    const attackerId = String(payload?.attackerId ?? "").trim();
    const attacker = attackerId ? game.actors.get(attackerId) : null;
    if (!attacker) return;

    if (attacker.canUserModify?.(game.user, "update") !== true) return;

    const sourceItemId = String(payload?.sourceItemId ?? "").trim();
    const attackExtensionSources = resolveAttackExtensionSourceItems(attacker, sourceItemId);
    const defenderActors = defenderIdsUniq.map((id) => game.actors.get(id)).filter(Boolean);

    // afterDamage 자동 처리는 이번 공격 실행 컨텍스트에 귀속된 source + combo members에만 실행한다.
    // 보유 중인 protect/connection/etc/expendable을 runTiming만으로 전역 검색하지 않는다.

    // 공격 source의 afterDamage main effect: source + 실제 콤보 멤버만 처리한다.
    const sourceItem = sourceItemId ? attacker.items?.get?.(sourceItemId) : null;
    const comboAfterDamageTargetBatchToken =
      sourceItem?.type === "combo"
        ? window.DX3rdTargetApplied?.beginComboTargetAppliedBatch?.(sourceItem, "afterDamage") ?? ""
        : "";
    const comboAfterDamageSelfBatchToken =
      sourceItem?.type === "combo"
        ? window.DX3rdActorUtils?.beginComboSelfRollSnapshotBatch?.(sourceItem, "afterDamage") ?? ""
        : "";
    try {
      for (const itemDoc of attackExtensionSources) {
        if (!itemDoc || itemDoc.system?.broken === true) continue;
        const rt =
          typeof window.DX3rdItemUtils?.itemEffectRunTimingForRules === "function"
            ? window.DX3rdItemUtils.itemEffectRunTimingForRules(itemDoc)
            : String(itemDoc.system?.runTiming ?? "").trim();

        if (rt === "afterDamage") {
          const disable = String(itemDoc.system?.disable ?? "").trim();
          if (disable && itemDoc.system?.active?.state !== true) {
            await itemDoc.update({ "system.active.state": true });
            await window.DX3rdActorUtils?.refreshSelfRollSnapshotApplied?.(itemDoc, {
              comboBatchToken: comboAfterDamageSelfBatchToken
            });
          }
        }

        const targetRt =
          typeof window.DX3rdItemUtils?.targetAppliedRunTimingForRules === "function"
            ? window.DX3rdItemUtils.targetAppliedRunTimingForRules(itemDoc)
            : String(itemDoc.system?.targetApplied?.runTiming ?? "").trim();
        if (targetRt === "afterDamage" && itemDoc.system?.targetApplied?.check === true && defenderActors.length) {
          const delivered = await window.DX3rdTargetApplied?.requestCreateAppliedItemsForTargets?.(
            itemDoc,
            defenderActors,
            { batchToken: comboAfterDamageTargetBatchToken, runTiming: "afterDamage" }
          );
          if (delivered === true && sourceItem?.type !== "combo") {
            const sc = window.DX3rdSystemChat;
            if (sc?.post && typeof sc.post === "function") {
              const fmt = sc.formatItemEffectRecipientNamesHtml;
              const tHtml =
                typeof fmt === "function"
                  ? fmt(attacker, false, defenderActors)
                  : defenderActors.map((t) => foundry.utils.escapeHTML(String(t?.name ?? ""))).join(", ");
              const rawName = String(itemDoc.name ?? "");
              const itemName = foundry.utils.escapeHTML((rawName.split("|")[0]?.trim() || rawName.trim()) || "");
              const kindKey =
                itemDoc.type === "psionic" ? "DX3rd.Items.Psionic"
                : itemDoc.type === "combo" ? "DX3rd.Items.Combo"
                : "DX3rd.Items.Power";
              await sc.post(
                game.i18n.format("Chat.ItemEffectAppliedSystemBook", {
                  actor: tHtml,
                  kind: foundry.utils.escapeHTML(game.i18n.localize(kindKey)),
                  item: itemName
                }),
                { actor: defenderActors[0] ?? attacker }
              );
            }
          }
        }
      }

      if (comboAfterDamageTargetBatchToken) {
        await window.DX3rdTargetApplied?.flushComboTargetAppliedBatch?.(comboAfterDamageTargetBatchToken);
      }
      if (comboAfterDamageSelfBatchToken) {
        await window.DX3rdActorUtils?.flushComboSelfRollSnapshotBatch?.(comboAfterDamageSelfBatchToken);
      }
    } catch (e) {
      console.warn("dx3rd-fvtt | attack source afterDamage main effect failed", e);
      if (comboAfterDamageTargetBatchToken) {
        window.DX3rdTargetApplied?.cancelComboTargetAppliedBatch?.(comboAfterDamageTargetBatchToken);
      }
      if (comboAfterDamageSelfBatchToken) {
        window.DX3rdActorUtils?.cancelComboSelfRollSnapshotBatch?.(comboAfterDamageSelfBatchToken);
      }
    }

    // 확장(afterDamage)은 이번 공격 소스(콤보 본체/멤버 또는 직접 사용한 이펙트)에만 실행한다.
    // 모든 보유 아이템을 순회하면 사용하지 않은 콤보의 사독/HP 확장이 잘못 발동한다.
    for (const it of attackExtensionSources) {
      if (it.system?.broken === true) continue;
      await window.DX3rdComboUtils?.runExecutionExtensionsForTiming?.(attacker, it, "afterDamage", {
        targetActors: defenderActors,
        useId: String(payload?.useId ?? "").trim(),
        suppressNoTargetsWarning: true
      });
    }
    // 매크로도 이번 공격 source + 콤보 멤버에만 실행한다. 무기/비클 매크로는 별도 사용 버튼 전용.
    for (const it of attackExtensionSources) {
      try {
        await window.DX3rdItemMacros?.runForItem?.(attacker, attacker.items?.get?.(it.id) ?? it, "afterDamage");
      } catch (e) {
        console.warn("dx3rd-fvtt | item macro (afterDamage) source failed", it?.id, e);
      }
    }


  }

  /**
   * HP가 실제로 1+ 감소했을 때만, 이번 공격 source + combo members의 `afterDamage`를 처리한다(단일 방어자).
   * @param {{ requestId?: string, attackerId?: string, defenderId?: string, hpLost?: number }} payload
   */
  async function applyAfterDamageToAttacker(payload) {
    const hpLost = Number(payload?.hpLost);
    if (!Number.isFinite(hpLost) || hpLost < 1) return;
    const defenderId = String(payload?.defenderId ?? "").trim();
    if (!defenderId) return;
    return applyAfterDamageToAttackerCore(payload, [defenderId]);
  }

  /**
   * 복수 데미지 적용 다이얼로그가 모두 닫힌 뒤, 실제 HP 감소가 1+인 방어자만 모아 한 번 실행한다.
   * @param {{ batchId?: string, attackerId?: string, defenderId?: string, hpLost?: number, expectedDefenderIds?: string[] }} p
   */
  function handleAfterDamageBatchRecord(p) {
    if (!isAfterDamageScopeCurrent(p)) return;
    const batchId = String(p?.batchId ?? "").trim();
    const attackerId = String(p?.attackerId ?? "").trim();
    const defenderId = String(p?.defenderId ?? "").trim();
    const expectedDefenderIds = Array.isArray(p?.expectedDefenderIds) ? p.expectedDefenderIds.map(String) : [];
    if (!batchId || !attackerId || !defenderId || expectedDefenderIds.length < 2) return;

    let agg = _afterDamageBatchAgg.get(batchId);
    if (!agg) {
      agg = {
        expected: new Set(expectedDefenderIds),
        results: new Map(),
        attackerId,
        sourceItemId: String(p?.sourceItemId ?? "").trim(),
        useId: String(p?.useId ?? "").trim(),
        weaponItemIds: Array.isArray(p?.weaponItemIds) ? p.weaponItemIds.map(String) : [],
        combatId: String(p?.combatId ?? "").trim(),
        initiativeEpoch: Number.isFinite(Number(p?.initiativeEpoch)) ? Math.trunc(Number(p.initiativeEpoch)) : null,
        createdAt: Date.now(),
        lastActivityAt: Date.now(),
        expiryTimer: null
      };
      _afterDamageBatchAgg.set(batchId, agg);
      touchTimedBatch(_afterDamageBatchAgg, batchId, agg);
    } else if (agg.attackerId !== attackerId) {
      return;
    } else {
      const sourceItemId = String(p?.sourceItemId ?? "").trim();
      if (agg.sourceItemId && sourceItemId && agg.sourceItemId !== sourceItemId) return;
      if (!agg.sourceItemId && sourceItemId) agg.sourceItemId = sourceItemId;
      const useId = String(p?.useId ?? "").trim();
      if (agg.useId && useId && agg.useId !== useId) return;
      if (!agg.useId && useId) agg.useId = useId;
      const combatId = String(p?.combatId ?? "").trim();
      if (agg.combatId && combatId && agg.combatId !== combatId) return;
      const epoch = Number(p?.initiativeEpoch);
      if (Number.isFinite(agg.initiativeEpoch) && Number.isFinite(epoch) && agg.initiativeEpoch !== Math.trunc(epoch)) return;
    }

    if (!agg.expected.has(defenderId)) return;

    const hpLost = Number(p?.hpLost);
    const hp = Number.isFinite(hpLost) ? Math.max(0, Math.trunc(hpLost)) : 0;
    agg.results.set(defenderId, hp);
    touchTimedBatch(_afterDamageBatchAgg, batchId, agg);

    if (agg.results.size < agg.expected.size) return;

    deleteTimedBatch(_afterDamageBatchAgg, batchId);
    const defendersWithDamage = [...agg.expected].filter((id) => (agg.results.get(id) ?? 0) >= 1);
    if (defendersWithDamage.length === 0) return;

    const requestId = foundry.utils.randomID();
    void applyAfterDamageToAttackerCore(
      {
        requestId,
        attackerId: agg.attackerId,
        sourceItemId: String(agg.sourceItemId ?? "").trim(),
        useId: String(agg.useId ?? "").trim(),
        weaponItemIds: Array.isArray(agg.weaponItemIds) ? agg.weaponItemIds : [],
        combatId: String(agg.combatId ?? "").trim(),
        initiativeEpoch: agg.initiativeEpoch
      },
      defendersWithDamage
    );
  }

  /**
   * 임의의 `applied` 아이템 데이터를 대상 액터의 단일 mutation executor에게 전달해 생성한다.
   * (동일 `sourceItemId` 교체 규칙은 `applyTargetAppliedItemOnTarget`에 위임.)
   *
   * @param {foundry.documents.Actor} target
   * @param {object} appliedItemData `type: "applied"` 포함된 Foundry 아이템 생성 데이터
   * @param {{ deleteItemIds?: string[] }} [options] 생성 전 함께 제거할 기존 Applied id
   * @returns {Promise<boolean>}
   */
  async function requestApplyAppliedItemToTargetActor(target, appliedItemData, options = {}) {
    if (!target?.id || !appliedItemData || typeof appliedItemData !== "object") return false;
    const recipientIds = resolveApplyDamageRecipientUserIds(target);
    const requestId = foundry.utils.randomID();
    const payload = {
      requestId,
      targetActorId: target.id,
      appliedItemData: foundry.utils.duplicate(appliedItemData),
      deleteItemIds: [...new Set((Array.isArray(options?.deleteItemIds) ? options.deleteItemIds : []).map(String).filter(Boolean))]
    };
    if (!recipientIds.length) {
      if (game.user.isGM) {
        await applyTargetAppliedItemOnTarget(payload);
        return true;
      }
      return false;
    }
    game.socket.emit(`system.${SYSTEM_ID}`, {
      action: SOCKET_ACTION_APPLY_TARGET_APPLIED,
      recipientIds,
      payload
    });
    if (recipientIds.includes(game.user.id)) {
      await applyTargetAppliedItemOnTarget(payload);
    }
    return true;
  }

  /**
   * Applied 아이템 제거를 대상 액터의 단일 mutation executor에게 위임한다.
   * @param {foundry.documents.Actor} target
   * @param {string[]} itemIds
   * @returns {Promise<boolean>}
   */
  async function requestRemoveAppliedItemsFromActor(target, itemIds) {
    if (!target?.id) return false;
    const ids = [...new Set((Array.isArray(itemIds) ? itemIds : []).map(String).filter(Boolean))];
    if (!ids.length) return false;
    const recipientIds = resolveApplyDamageRecipientUserIds(target);
    const payload = {
      requestId: foundry.utils.randomID(),
      targetActorId: target.id,
      itemIds: ids
    };
    if (!recipientIds.length) {
      if (target.canUserModify?.(game.user, "update") === true) {
        await removeAppliedItemsOnActor(payload);
        return true;
      }
      return false;
    }
    game.socket.emit(`system.${SYSTEM_ID}`, {
      action: SOCKET_ACTION_REMOVE_APPLIED_ITEMS,
      recipientIds,
      payload
    });
    if (recipientIds.includes(game.user.id)) await removeAppliedItemsOnActor(payload);
    return true;
  }

  Hooks.once("init", () => {
    game.socket.on(`system.${SYSTEM_ID}`, (data) => {
      if (!data) return;
      const ids = data.recipientIds;
      if (!Array.isArray(ids) || !ids.includes(game.user.id)) return;
      const payload = data.payload;
      if (!payload || typeof payload !== "object") return;

      if (data.action === SOCKET_ACTION) {
        if (typeof window.DX3rdApplyDamageDialog?.open === "function") {
          window.DX3rdApplyDamageDialog.open(payload);
        }
        return;
      }
      if (data.action === SOCKET_ACTION_HEAL) {
        // HP 회복은 확인 없이 즉시 적용 — recipient로 선택된 단일 mutation executor에서만
        applyHealOnce(payload);
        return;
      }
      if (data.action === SOCKET_ACTION_AFTER_DAMAGE_APPLY) {
        void applyAfterDamageToAttacker(payload);
        return;
      }
      if (data.action === SOCKET_ACTION_AFTER_DAMAGE_BATCH_RECORD) {
        handleAfterDamageBatchRecord(payload);
        return;
      }
      if (data.action === SOCKET_ACTION_APPLY_TARGET_APPLIED) {
        void applyTargetAppliedItemOnTarget(payload);
        return;
      }
      if (data.action === SOCKET_ACTION_REMOVE_APPLIED_ITEMS) {
        void removeAppliedItemsOnActor(payload);
        return;
      }
      if (data.action === SOCKET_ACTION_SUMMON_REPLACE_TOKEN) {
        void summonReplaceTokenOnGm(payload);
        return;
      }
      if (data.action === SOCKET_ACTION_APPLY_CONDITION_EFFECTS) {
        void (async () => {
          try {
            const sceneId = String(payload.sceneId ?? "").trim();
            const tokenIds = Array.isArray(payload.tokenIds) ? payload.tokenIds.map(String).filter(Boolean) : [];
            const targetActorIds = Array.isArray(payload.targetActorIds)
              ? payload.targetActorIds.map(String).filter(Boolean)
              : [];
            const selfActorId = String(payload.selfActorId ?? "").trim();
            const applyTo = String(payload.applyTo ?? "target").trim() === "self" ? "self" : "target";
            const statusId = String(payload.statusId ?? "").trim();
            const poisonedValue = payload.poisonedValue == null ? null : String(payload.poisonedValue);
            const conditionTargetName = String(payload.conditionTargetName ?? "").trim();
            const berserkType = String(payload.berserkType ?? "-").trim() || "-";

            const urgeEnabled = game.settings?.get?.(SYSTEM_ID, "urgeOption") === true;

            /** @type {foundry.documents.Actor[]} */
            const actors = [];
            if (applyTo === "self") {
              const a = selfActorId ? game.actors?.get?.(selfActorId) ?? null : null;
              if (a) actors.push(a);
            } else if (targetActorIds.length) {
              const seen = new Set();
              for (const aid of targetActorIds) {
                if (seen.has(aid)) continue;
                seen.add(aid);
                const a = game.actors?.get?.(aid) ?? null;
                if (a) actors.push(a);
              }
            } else {
              // 구 payload 호환: 예전 버전은 scene/token id만 전송했다.
              const scene = sceneId ? game.scenes?.get?.(sceneId) ?? null : canvas?.scene ?? null;
              const col = scene?.tokens;
              for (const tid of tokenIds) {
                const td = col?.get?.(tid);
                const a = td?.actor;
                if (a) actors.push(a);
              }
            }

            for (const a of actors) {
              if (!a?.canUserModify(game.user, "update")) continue;
              if (
                statusId !== "poisoned" &&
                statusId !== "hatred" &&
                statusId !== "fear" &&
                statusId !== "berserk" &&
                statusId !== "rigor" &&
                statusId !== "pressure" &&
                statusId !== "dazed" &&
                statusId !== "stealth" &&
                statusId !== "fly"
              ) {
                continue;
              }

              if (statusId === "poisoned" && poisonedValue !== null) {
                // 높은 값 우선: 이미 사독이 활성화되어 있고 현재 값이 새 값 이상이면 무시한다.
                const curPoisoned = a.system?.conditions?.poisoned;
                const currentActive = curPoisoned?.active === true;
                const currentVal = Math.trunc(Number(curPoisoned?.value) || 0);
                const newVal = Math.trunc(Number(poisonedValue) || 0);
                if (currentActive && currentVal >= newVal) continue;

                await a.update(
                  {
                    "system.conditions.poisoned.active": true,
                    "system.conditions.poisoned.value": poisonedValue
                  },
                  { dx3rdSilentConditionDialog: true }
                );
              } else if (statusId === "hatred" && conditionTargetName) {
                await a.update(
                  {
                    "system.conditions.hatred.active": true,
                    "system.conditions.hatred.target": conditionTargetName
                  },
                  { dx3rdSilentConditionDialog: true }
                );
              } else if (statusId === "fear" && conditionTargetName) {
                await a.update(
                  {
                    "system.conditions.fear.active": true,
                    "system.conditions.fear.target": conditionTargetName
                  },
                  { dx3rdSilentConditionDialog: true }
                );
              } else if (statusId === "berserk" && urgeEnabled && berserkType !== "-") {
                await a.update({
                  "system.conditions.berserk.active": true,
                  "system.conditions.berserk.type": berserkType
                });
              }

              try {
                await a.toggleStatusEffect(statusId, { active: true });
              } catch (e) {
                console.error(`dx3rd-fvtt: socket applyConditionEffects toggleStatusEffect ${statusId}`, e);
              }

              // 사독은 system-chat 훅에서 "적용"을 스킵하므로, socket(GM) 적용에서도 직접 출력한다.
              if (statusId === "poisoned" && poisonedValue !== null && typeof window.DX3rdSystemChat?.post === "function") {
                try {
                  const name = foundry.utils.escapeHTML(String(a.name ?? ""));
                  const valueEsc = foundry.utils.escapeHTML(String(poisonedValue));
                  const line = game.i18n.format("DX3rd.Conditions.ChatPoisonedApplied", { name, value: valueEsc });
                  await window.DX3rdSystemChat.post(line, { variant: "status-apply", actor: a });
                } catch (_e) {
                  /* ignore */
                }
              }

              // 증오/공포도 system-chat 훅에서 "적용"을 스킵하므로, socket(GM) 적용에서도 직접 출력한다.
              if (
                (statusId === "hatred" || statusId === "fear") &&
                conditionTargetName &&
                typeof window.DX3rdSystemChat?.post === "function"
              ) {
                try {
                  const name = foundry.utils.escapeHTML(String(a.name ?? ""));
                  const targetEsc = foundry.utils.escapeHTML(String(conditionTargetName));
                  const fmtKey = statusId === "hatred" ? "DX3rd.Conditions.ChatHatredApplied" : "DX3rd.Conditions.ChatFearApplied";
                  const line = game.i18n.format(fmtKey, { name, target: targetEsc });
                  await window.DX3rdSystemChat.post(line, { variant: "status-apply", actor: a });
                } catch (_e) {
                  /* ignore */
                }
              }
            }
          } catch (e) {
            console.warn("dx3rd-fvtt | applyConditionEffects(socket) failed", e);
          }
        })();
      }
      if (data.action === SOCKET_ACTION_CREATE_EMBEDDED_ITEMS) {
        void (async () => {
          try {
            const targetActorId = String(payload.targetActorId ?? "").trim();
            const itemsData = Array.isArray(payload.itemsData) ? payload.itemsData.filter(Boolean) : [];
            if (!targetActorId || !itemsData.length) return;
            const a = game.actors?.get?.(targetActorId) ?? null;
            if (!a) return;
            if (!a.canUserModify(game.user, "update")) return;
            await a.createEmbeddedDocuments("Item", itemsData);
          } catch (e) {
            console.warn("dx3rd-fvtt | createEmbeddedItems(socket) failed", e);
          }
        })();
        return;
      }

      if (data.action === SOCKET_ACTION_SUBLIMATION_CUTIN) {
        void (async () => {
          try {
            const actorId = String(payload.actorId ?? "").trim();
            const a = actorId ? game.actors?.get?.(actorId) ?? null : null;
            if (!a) return;
            const userColor = String(payload.userColor ?? "").trim();
            const fn = window.DX3rdSublimationCutIn?.show;
            if (typeof fn === "function") {
              await fn(a, { userColor });
            }
          } catch (e) {
            console.warn("dx3rd-fvtt | sublimation cut-in(socket) failed", e);
          }
        })();
        return;
      }
    });

    Hooks.on("dx3rdApplyDamageFromChat", (message, { actorId: attackerActorId }) => {
      const flags = message?.flags?.[FLAG_SCOPE] ?? {};
      let aid = String(attackerActorId ?? "").trim();
      if (!aid) aid = String(flags.sheetDamageAttackerActorId ?? "").trim();

      const targets = game.user?.targets;
      if (!targets || targets.size === 0) {
        ui.notifications?.info?.(game.i18n.localize("Notes.NotificationSelectTarget"));
        return;
      }

      const hitTargetIds = Array.isArray(flags.sheetDamageHitTargetActorIds)
        ? new Set(flags.sheetDamageHitTargetActorIds.map((v) => String(v ?? "").trim()).filter(Boolean))
        : null;
      /** @type {Map<string, foundry.documents.Actor>} */
      const uniqueDefenders = new Map();
      for (const token of targets) {
        const a = token?.actor;
        if (!a?.id) continue;
        if (hitTargetIds && hitTargetIds.size && !hitTargetIds.has(String(a.id))) continue;
        if (!uniqueDefenders.has(a.id)) uniqueDefenders.set(a.id, a);
      }
      if (!uniqueDefenders.size) {
        ui.notifications?.info?.(game.i18n.localize("Notes.NotificationSelectTarget"));
        return;
      }

      const targetsLabel = [...uniqueDefenders.values()]
        .map((a) => String(a.name ?? "").trim() || "")
        .join(", ");

      const defendersList = [...uniqueDefenders.values()];
      const useAfterDamageBatch = defendersList.length > 1;
      const afterDamageBatchId = useAfterDamageBatch ? foundry.utils.randomID() : "";
      const batchDefenderIds = useAfterDamageBatch ? defendersList.map((d) => d.id) : null;

      const base = buildApplyDamagePayload(message, aid);
      let sent = 0;
      for (const defender of defendersList) {
        const recipientIds = resolveApplyDamageRecipientUserIds(defender);
        if (recipientIds.length === 0) continue;

        // `mergeObject(base, …)`는 기본적으로 base를 제자리 수정·동일 참조를 반환해,
        // 루프 종료 후 모든 payload가 마지막 방어자로 고정되는 버그가 난다.
        const payload = foundry.utils.mergeObject(foundry.utils.duplicate(base), {
          defenderId: defender.id,
          defenderName: defender.name ?? "",
          sourceChatMessageId: message.id,
          ...(batchDefenderIds && afterDamageBatchId
            ? { afterDamageBatchId, afterDamageBatchDefenderIds: [...batchDefenderIds] }
            : {})
        });

        game.socket.emit(`system.${SYSTEM_ID}`, {
          action: SOCKET_ACTION,
          recipientIds,
          payload
        });

        if (recipientIds.includes(game.user.id) && typeof window.DX3rdApplyDamageDialog?.open === "function") {
          window.DX3rdApplyDamageDialog.open(payload);
        }
        sent += 1;
      }

      if (sent === 0) {
        ui.notifications?.warn?.(game.i18n.localize("Dialogs.ApplyDamage.Block"));
        return;
      }

      ui.notifications?.info?.(
        game.i18n.format("Dialogs.ApplyDamage.DialogSent", { targets: targetsLabel })
      );
    });

    Hooks.on("dx3rdApplyHealFromChat", (message, { actorId: healerActorId, auto }) => {
      /** 동일 채팅 메시지에 훅이 중복 호출될 때(렌더 재진입 등) 로컬 적용·소켓 이중 실행 방지 */
      if (message && typeof message === "object") {
        const seen = (globalThis._dx3rdHealFromChatSeenMessages ??= new WeakSet());
        if (seen.has(message)) return;
        seen.add(message);
      }

      const suppressApplyResultChat = auto === true;
      const flags = message?.flags?.[FLAG_SCOPE] ?? {};
      let aid = String(healerActorId ?? "").trim();
      if (!aid) aid = String(flags.sheetHealAttackerActorId ?? "").trim();

      const resurrect = flags.sheetHealResurrect === true;
      const targetModeRaw = String(flags.sheetHealTargetMode ?? "").trim();
      const targetMode =
        resurrect || targetModeRaw === "self"
          ? "self"
          : targetModeRaw === "all"
            ? "all"
            : "target";

      /** @type {Map<string, foundry.documents.Actor>} */
      const uniqueTargets = new Map();
      if (targetMode === "self") {
        // 자신 고정(리저렉트 포함)
        const healer = aid ? game.actors.get(aid) : null;
        if (healer) uniqueTargets.set(healer.id, healer);
      } else if (targetMode === "all") {
        // 전체: 시전자 + 사용자 타겟(중복 제거)
        const healer = aid ? game.actors.get(aid) : null;
        if (healer) uniqueTargets.set(healer.id, healer);
        const targets = game.user?.targets;
        if (targets) {
          for (const token of targets) {
            const a = token?.actor;
            if (a && !uniqueTargets.has(a.id)) uniqueTargets.set(a.id, a);
          }
        }
      } else {
        const targets = game.user?.targets;
        if (!targets || targets.size === 0) {
          ui.notifications?.info?.(game.i18n.localize("Notes.NotificationSelectTarget"));
          return;
        }
        for (const token of targets) {
          const a = token?.actor;
          if (a && !uniqueTargets.has(a.id)) uniqueTargets.set(a.id, a);
        }
      }

      const base = buildApplyHealPayload(message, aid);
      if (!base) return;

      const chatMessageId = message?.id ?? "";
      let sent = 0;
      for (const target of uniqueTargets.values()) {
        const recipientIds = resolveHealRecipientUserIds(target, game.userId);
        if (!recipientIds.length) continue;
        const payload = foundry.utils.mergeObject(foundry.utils.duplicate(base), {
          targetId: target.id,
          targetName: target.name ?? "",
          suppressApplyResultChat,
          chatMessageId
        });

        // 실행자가 해당 액터의 mutation executor면 즉시 로컬 적용.
        if (recipientIds.includes(game.userId)) {
          applyHealOnce(payload);
        } else {
          game.socket.emit(`system.${SYSTEM_ID}`, {
            action: SOCKET_ACTION_HEAL,
            recipientIds,
            payload
          });
        }
        sent += 1;
      }

      if (sent === 0) {
        const noGm = !getPrimaryActiveGmUserId();
        ui.notifications?.warn?.(
          game.i18n.localize(noGm ? "Dialogs.ApplyHeal.NoActiveGm" : "Dialogs.ApplyHeal.Block")
        );
      }
    });

    // 데미지 적용 결과 → 가해자 afterDamage(단일은 즉시, 복수 배치는 모두 확정 후 한 번)
    Hooks.on("dx3rdAfterDamageApplied", (data) => {
      const attackerIdResolved = resolveAfterDamageAttackerIdFromHookData(data);
      const batchId = String(data?.afterDamageBatchId ?? "").trim();
      const batchDefIds = data?.afterDamageBatchDefenderIds;
      const isBatch = Boolean(batchId && Array.isArray(batchDefIds) && batchDefIds.length > 1);

      if (isBatch) {
        const attackerId = attackerIdResolved;
        const defenderId = String(data?.defenderId ?? "").trim();
        if (!attackerId || !defenderId) return;

        const attacker = game.actors.get(attackerId);
        if (!attacker) return;

        const hpLost = Number(data?.hpLost);
        const hpSafe = Number.isFinite(hpLost) ? Math.max(0, Math.trunc(hpLost)) : 0;
        const payload = {
          batchId,
          attackerId,
          sourceItemId: String(data?.sourceItemId ?? "").trim(),
          useId: String(data?.useId ?? "").trim(),
          weaponItemIds: Array.isArray(data?.weaponItemIds) ? data.weaponItemIds.map(String) : [],
          defenderId,
          hpLost: hpSafe,
          expectedDefenderIds: batchDefIds.map(String),
          combatId: String(data?.combatId ?? "").trim(),
          initiativeEpoch: Number.isFinite(Number(data?.initiativeEpoch)) ? Math.trunc(Number(data.initiativeEpoch)) : null
        };

        const recipientIds = resolveApplyDamageRecipientUserIds(attacker);
        if (recipientIds.length === 0) return;
        game.socket.emit(`system.${SYSTEM_ID}`, {
          action: SOCKET_ACTION_AFTER_DAMAGE_BATCH_RECORD,
          recipientIds,
          payload
        });
        if (recipientIds.includes(game.user.id)) {
          handleAfterDamageBatchRecord(payload);
        }
        return;
      }

      const attackerId = attackerIdResolved;
      const defenderId = String(data?.defenderId ?? "").trim();
      const hpLost = Number(data?.hpLost);
      if (!attackerId || !Number.isFinite(hpLost) || hpLost < 1) return;

      const attacker = game.actors.get(attackerId);
      if (!attacker) return;

      const requestId = foundry.utils.randomID();
      const payload = {
        requestId,
        attackerId,
        sourceItemId: String(data?.sourceItemId ?? "").trim(),
        useId: String(data?.useId ?? "").trim(),
        weaponItemIds: Array.isArray(data?.weaponItemIds) ? data.weaponItemIds.map(String) : [],
        defenderId,
        hpLost,
        combatId: String(data?.combatId ?? "").trim(),
        initiativeEpoch: Number.isFinite(Number(data?.initiativeEpoch)) ? Math.trunc(Number(data.initiativeEpoch)) : null
      };

      const recipientIds = resolveApplyDamageRecipientUserIds(attacker);
      if (recipientIds.length === 0) return;
      game.socket.emit(`system.${SYSTEM_ID}`, {
        action: SOCKET_ACTION_AFTER_DAMAGE_APPLY,
        recipientIds,
        payload
      });
      if (recipientIds.includes(game.user.id)) {
        void applyAfterDamageToAttacker(payload);
      }
    });
  });

  /**
   * 로이스 승화 등 자기 Applied도 동일한 단일 actor mutation executor 경로로 생성한다.
   * @param {foundry.documents.Actor} actor
   * @param {object} appliedItemData `type: "applied"` 포함된 Foundry 아이템 생성 데이터
   * @returns {Promise<boolean>}
   */
  async function applyEmbeddedAppliedItemOnActor(actor, appliedItemData) {
    return await requestApplyAppliedItemToTargetActor(actor, appliedItemData);
  }

  /** Main scope에서 미완료로 남은 로컬 batch를 폐기한다. */
  function clearMainScopedSocketState(combatOrId) {
    const combatId = String(combatOrId?.id ?? combatOrId ?? "").trim();
    if (!combatId) return;
    for (const [key, batch] of _comboTargetAppliedBatches) {
      if (String(batch?.combatId ?? "") === combatId) deleteTimedBatch(_comboTargetAppliedBatches, key);
    }
    for (const [key, batch] of _afterDamageBatchAgg) {
      if (String(batch?.combatId ?? "") === combatId) deleteTimedBatch(_afterDamageBatchAgg, key);
    }
  }

  /** Combat 종료/재시작 경계의 로컬 transient state를 전부 폐기한다. */
  function clearCombatScopedSocketState(combatOrId) {
    clearMainScopedSocketState(combatOrId);
  }

  // 각 클라이언트는 자기 로컬 Map을 직접 청소해야 한다. Combat 문서 mutation 권한과 무관하다.
  Hooks.on("updateCombat", (combat, changed) => {
    try {
      if (!combat?.id) return;
      const phase = String(combat.getFlag?.(FLAG_SCOPE, "phase") ?? "");
      if (phase === "initiative" || phase === "cleanup" || phase === "setup") {
        clearMainScopedSocketState(combat.id);
      }
      const roundChanged = !!(changed && Object.prototype.hasOwnProperty.call(changed, "round"));
      const epoch = Math.max(0, Math.trunc(Number(combat.getFlag?.(FLAG_SCOPE, "initiativeEpoch") ?? 0) || 0));
      if (roundChanged && Math.trunc(Number(combat.round) || 0) === 1 && epoch === 0) {
        clearCombatScopedSocketState(combat.id);
      }
    } catch (_e) {
      /* ignore */
    }
  });

  Hooks.on("deleteCombat", (combat) => {
    try {
      clearCombatScopedSocketState(combat?.id);
    } catch (_e) {
      /* ignore */
    }
  });

  window.DX3rdCombatTransientState = {
    TRANSIENT_STATE_TTL_MS,
    clearMainScope: clearMainScopedSocketState,
    clearCombatScope: clearCombatScopedSocketState
  };

  window.DX3rdTargetApplied = {
    requestCreateAppliedItemsForTargets,
    beginComboTargetAppliedBatch,
    flushComboTargetAppliedBatch,
    cancelComboTargetAppliedBatch,
    hasAppliedFromSourceOnActor,
    appliedMetaFromSourceItem,
    requestApplyAppliedItemToTargetActor,
    requestRemoveAppliedItemsFromActor,
    applyEmbeddedAppliedItemOnActor
  };
})();
