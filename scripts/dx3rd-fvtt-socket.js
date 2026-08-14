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

  const _afterDamageProcessed = new Set();
  const _targetAppliedProcessed = new Set();
  /** chatMessageId:targetId — 실제 회복 mutation 실행 클라이언트에서 중복 방지 */
  const _healApplyProcessed = new Set();

  /** @type {Map<string, { expected: Set<string>, results: Map<string, number>, attackerId: string }>} */
  const _afterDamageBatchAgg = new Map();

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
      if (_healApplyProcessed.has(key)) return;
      _healApplyProcessed.add(key);
      if (_healApplyProcessed.size > 2000) _healApplyProcessed.clear();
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
      if (_targetAppliedProcessed.has(reqId)) return;
      _targetAppliedProcessed.add(reqId);
      if (_targetAppliedProcessed.size > 4000) _targetAppliedProcessed.clear();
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
      if (_targetAppliedProcessed.has(reqId)) return;
      _targetAppliedProcessed.add(reqId);
      if (_targetAppliedProcessed.size > 4000) _targetAppliedProcessed.clear();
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
        const st = t?.actor?.statuses;
        const ids = st instanceof Set ? [...st] : Array.isArray(st) ? st : [];
        console.debug("dx3rd-fvtt | summon token created (socket)", {
          tokenId: td?.id,
          actorId: td?.actorId,
          tokenEffects: Array.isArray(td?.effects) ? td.effects : [],
          actorStatuses: ids
        });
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
      entries: new Map()
    });
    return token;
  }

  /** @param {foundry.documents.Item} item @param {string} runTiming */
  function findComboTargetAppliedBatchForItem(item, runTiming = "") {
    const itemId = String(item?.id ?? "").trim();
    const actorId = String(item?.actor?.id ?? "").trim();
    if (!itemId || !actorId) return null;
    const rt = String(runTiming ?? "").trim();
    const rows = [..._comboTargetAppliedBatches.values()].reverse();
    for (const batch of rows) {
      if (batch.actorId !== actorId || !batch.sourceIds.has(itemId)) continue;
      if (batch.runTiming && rt && batch.runTiming !== rt) continue;
      return batch;
    }
    return null;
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
    _comboTargetAppliedBatches.delete(key);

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
        typeof window.DX3rdItemUtils?.itemEffectRunTimingForRules === "function"
          ? window.DX3rdItemUtils.itemEffectRunTimingForRules(source)
          : String(sys.runTiming ?? "").trim();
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
      typeof window.DX3rdItemUtils?.itemEffectRunTimingForRules === "function"
        ? window.DX3rdItemUtils.itemEffectRunTimingForRules(item)
        : String(sys.runTiming ?? "").trim();
    if (!rt) return false;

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

    const comboBatch = findComboTargetAppliedBatchForItem(item, rt);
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

    return {
      attackerId: idStr,
      attackerName: attacker?.name ?? (nameFromFlag || ""),
      damageTotal,
      penetrate: penTrunc,
      ignoreArmor,
      ignoreReduce,
      ignoreGuard,
      summaryText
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
   * 가해자 `afterDamage` 아이템 적용 + 대상별 applied(덮어쓰기). 방어자가 여럿이면 본인 활성화·사용 횟수는 한 번만.
   * @param {{ requestId?: string, attackerId?: string }} payload
   * @param {string[]} defenderIds HP 1+ 감소가 확정된 방어자 id(순서 유지·중복 제거)
   */
  async function applyAfterDamageToAttackerCore(payload, defenderIds) {
    const reqId = String(payload?.requestId ?? "").trim();
    if (reqId) {
      if (_afterDamageProcessed.has(reqId)) return;
      _afterDamageProcessed.add(reqId);
      if (_afterDamageProcessed.size > 2000) _afterDamageProcessed.clear();
    }

    const defenderIdsUniq = [...new Set(defenderIds.map(String).filter(Boolean))];
    if (defenderIdsUniq.length === 0) return;

    const attackerId = String(payload?.attackerId ?? "").trim();
    const attacker = attackerId ? game.actors.get(attackerId) : null;
    if (!attacker) return;

    if (attacker.canUserModify?.(game.user, "update") !== true) return;

    // 무기/비클은 afterDamage 수동 처리로 변경되어 제외. protect·connection·etc·expendable만 해당.
    const eligibleTypes = new Set(["protect", "connection", "etc", "expendable"]);
    /** @type {Record<string, unknown>[]} */
    const updates = [];
    /** @type {string[]} */
    const appliedNames = [];
    let exhaustedAny = false;

    for (const it of attacker.items) {
      if (!eligibleTypes.has(String(it?.type ?? ""))) continue;
      const sys = it.system ?? {};
      if (sys.broken === true) continue;
      const rtNorm =
        typeof window.DX3rdItemUtils?.itemEffectRunTimingForRules === "function"
          ? window.DX3rdItemUtils.itemEffectRunTimingForRules(it)
          : String(sys.runTiming ?? "").trim();
      if (rtNorm !== "afterDamage") continue;
      const effOpt =
        typeof window.DX3rdItemUtils?.itemOptionEffectivelyEnabled === "function"
          ? window.DX3rdItemUtils.itemOptionEffectivelyEnabled(it)
          : sys.option?.state === true;
      if (!effOpt) continue;
      if (sys.active?.state === true) continue;

      const used = sys.used ?? {};
      const tracked =
        typeof window.DX3rdItemUtils?.itemUsedResetTracksUses === "function"
          ? window.DX3rdItemUtils.itemUsedResetTracksUses(used.reset)
          : (() => {
              const r = String(used.reset ?? "").trim();
              return r !== "" && r !== "-";
            })();
      const state = Math.trunc(Number(used.state) || 0);
      const dm = used.displayMax;
      const maxN = Number.isFinite(Number(dm)) ? Number(dm) : Number(used.max) || 0;
      const useExhausted = tracked && maxN > 0 && state >= maxN;
      if (useExhausted) {
        exhaustedAny = true;
        continue;
      }

      const patch = { _id: it.id, "system.active.state": true };
      if (tracked) patch["system.used.state"] = state + 1;
      updates.push(patch);
      const nm = String(it.name ?? "").trim();
      if (nm) appliedNames.push(nm);
    }

    if (exhaustedAny) {
      ui.notifications?.warn?.(game.i18n.localize("DX3rd.Warn.ItemUseExhausted"));
    }
    if (updates.length) {
      await attacker.updateEmbeddedDocuments("Item", updates);
      if (typeof window.DX3rdActorUtils?.refreshSelfRollSnapshotApplied === "function") {
        for (const u of updates) {
          const activated = attacker.items.get(u._id);
          if (activated) await window.DX3rdActorUtils.refreshSelfRollSnapshotApplied(activated);
        }
      }
    }

    const updateIdSet = new Set(updates.map((u) => u._id));

    /** 덮어쓰기 전달 시 아이템당 사용 횟수 +1은 배치 전체에서 1회 */
    /** @type {Set<string>} */
    const overwriteUsedItemIds = new Set();
    /** @type {{ defender: foundry.documents.Actor; itemId: string }[]} */
    const overwriteChatRows = [];
    /** 무기/비클+선택에서 대상 효과 적용을 거부한 아이템(시스템 채팅 대상 줄 생략) */
    /** @type {Set<string>} */
    const skippedTargetEffectItemIds = new Set();

    try {
      const fn = window.DX3rdTargetApplied?.requestCreateAppliedItemsForTargets;
      if (typeof fn === "function") {
        for (const it of attacker.items) {
          if (!eligibleTypes.has(String(it?.type ?? ""))) continue;
          const sys = it.system ?? {};
          if (sys.broken === true) continue;
          const rtNorm2 =
            typeof window.DX3rdItemUtils?.itemEffectRunTimingForRules === "function"
              ? window.DX3rdItemUtils.itemEffectRunTimingForRules(it)
              : String(sys.runTiming ?? "").trim();
          if (rtNorm2 !== "afterDamage") continue;
          const effOpt2 =
            typeof window.DX3rdItemUtils?.itemOptionEffectivelyEnabled === "function"
              ? window.DX3rdItemUtils.itemOptionEffectivelyEnabled(it)
              : sys.option?.state === true;
          if (!effOpt2) continue;
          if (sys.targetApplied?.check !== true) continue;
          const shouldDeliver =
            updateIdSet.has(it.id) || (sys.active?.state === true && !updateIdSet.has(it.id));
          if (!shouldDeliver) continue;
          const fresh = attacker.items.get(it.id);
          if (!fresh) continue;
          for (const defId of defenderIdsUniq) {
            const defender = game.actors.get(defId);
            if (!defender) continue;
            const delivered = await fn(fresh, [defender]);
            if (delivered === true && !updateIdSet.has(fresh.id)) {
              overwriteUsedItemIds.add(fresh.id);
              overwriteChatRows.push({ defender, itemId: fresh.id });
            }
          }
        }
      }
    } catch (e) {
      console.warn("dx3rd-fvtt | targetApplied(afterDamage) request failed", e);
    }

    // 콤보: 멤버 파워 명중 후(afterDamage) active.state 설정 + 대상 전달
    // window._dx3rdCurrentAttackComboId 에 저장된 콤보 ID를 사용해 해당 콤보의
    // runTiming=afterDamage 멤버 파워를 처리한다. 처리 후 엔트리를 제거한다.
    try {
      const pendingComboId = window._dx3rdCurrentAttackComboId?.[attacker.id];
      if (pendingComboId) {
        if (window._dx3rdCurrentAttackComboId) delete window._dx3rdCurrentAttackComboId[attacker.id];
        const comboItem = attacker.items?.get?.(String(pendingComboId));
        if (comboItem?.type === "combo") {
          const comboAfterDamageBatchToken =
            window.DX3rdTargetApplied?.beginComboTargetAppliedBatch?.(comboItem, "afterDamage") ?? "";
          const comboAfterDamageSelfRollBatchToken =
            window.DX3rdActorUtils?.beginComboSelfRollSnapshotBatch?.(comboItem, "afterDamage") ?? "";
          const C = window.DX3rdComboUtils;
          if (C?.getComboMemberPowerIds) {
            const memberActivePatches = [];
            for (const pid of C.getComboMemberPowerIds(comboItem)) {
              const p = attacker.items?.get?.(pid);
              if (!p || p.type !== "power") continue;
              const pSys = p.system ?? {};
              if (pSys.broken === true) continue;
              const pRt =
                typeof window.DX3rdItemUtils?.itemEffectRunTimingForRules === "function"
                  ? window.DX3rdItemUtils.itemEffectRunTimingForRules(p)
                  : String(pSys.runTiming ?? "").trim();
              if (pRt !== "afterDamage") continue;

              // active.state = true (아직 미활성인 경우)
              if (pSys.active?.state !== true) {
                memberActivePatches.push({ _id: p.id, "system.active.state": true });
              }

              // 대상 전달(targetApplied)
              if (pSys.targetApplied?.check === true) {
                const fn = window.DX3rdTargetApplied?.requestCreateAppliedItemsForTargets;
                if (typeof fn === "function") {
                  const targetActorsForMsg = [];
                  for (const defId of defenderIdsUniq) {
                    const defender = game.actors.get(defId);
                    if (!defender) continue;
                    const fresh = attacker.items.get(p.id);
                    if (fresh) {
                      const delivered = await fn(fresh, [defender]);
                      if (delivered) targetActorsForMsg.push(defender);
                    }
                  }
                  // 전달 성공 시 시스템 채팅 메시지
                  if (targetActorsForMsg.length) {
                    const sc = window.DX3rdSystemChat;
                    if (sc?.post && typeof sc.post === "function") {
                      const scFmt = sc.formatItemEffectRecipientNamesHtml;
                      const pName = foundry.utils.escapeHTML(
                        (String(p.name ?? "").split("|")[0]?.trim() || String(p.name ?? "").trim()) || ""
                      );
                      const pKind = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Items.Power"));
                      const tHtml =
                        typeof scFmt === "function"
                          ? scFmt(attacker, false, targetActorsForMsg)
                          : targetActorsForMsg.map((t) => foundry.utils.escapeHTML(String(t?.name ?? ""))).join(", ");
                      const portraitActor = targetActorsForMsg[0] ?? attacker;
                      await sc.post(
                        game.i18n.format("Chat.ItemEffectAppliedSystemBook", { actor: tHtml, kind: pKind, item: pName }),
                        { actor: portraitActor }
                      );
                    }
                  }
                }
              }
            }
            // 콤보 본체 runTiming=afterDamage: active·대상 전달(멤버만 처리하던 것 보완)
            {
              const cSys = comboItem.system ?? {};
              if (cSys.broken !== true) {
                const cRt =
                  typeof window.DX3rdItemUtils?.itemEffectRunTimingForRules === "function"
                    ? window.DX3rdItemUtils.itemEffectRunTimingForRules(comboItem)
                    : String(cSys.runTiming ?? "").trim();
                if (cRt === "afterDamage") {
                  if (cSys.active?.state !== true) {
                    memberActivePatches.push({ _id: comboItem.id, "system.active.state": true });
                  }
                  if (cSys.targetApplied?.check === true) {
                    const fn = window.DX3rdTargetApplied?.requestCreateAppliedItemsForTargets;
                    if (typeof fn === "function") {
                      const targetActorsForMsg = [];
                      for (const defId of defenderIdsUniq) {
                        const defender = game.actors.get(defId);
                        if (!defender) continue;
                        const fresh = attacker.items.get(comboItem.id);
                        if (fresh) {
                          const delivered = await fn(fresh, [defender]);
                          if (delivered) targetActorsForMsg.push(defender);
                        }
                      }
                      if (targetActorsForMsg.length) {
                        const sc = window.DX3rdSystemChat;
                        if (sc?.post && typeof sc.post === "function") {
                          const scFmt = sc.formatItemEffectRecipientNamesHtml;
                          const cName = foundry.utils.escapeHTML(
                            (String(comboItem.name ?? "").split("|")[0]?.trim() || String(comboItem.name ?? "").trim()) || ""
                          );
                          const cKind = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Items.Combo"));
                          const tHtml =
                            typeof scFmt === "function"
                              ? scFmt(attacker, false, targetActorsForMsg)
                              : targetActorsForMsg.map((t) => foundry.utils.escapeHTML(String(t?.name ?? ""))).join(", ");
                          const portraitActor = targetActorsForMsg[0] ?? attacker;
                          await sc.post(
                            game.i18n.format("Chat.ItemEffectAppliedSystemBook", { actor: tHtml, kind: cKind, item: cName }),
                            { actor: portraitActor }
                          );
                        }
                      }
                    }
                  }
                }
              }
            }
            if (comboAfterDamageBatchToken) {
              try {
                await window.DX3rdTargetApplied?.flushComboTargetAppliedBatch?.(comboAfterDamageBatchToken);
              } catch (e2) {
                console.warn("dx3rd-fvtt | combo afterDamage merged targetApplied failed", e2);
              }
            }
            if (memberActivePatches.length) {
              await attacker.updateEmbeddedDocuments("Item", memberActivePatches);
              if (typeof window.DX3rdActorUtils?.refreshSelfRollSnapshotApplied === "function") {
                for (const u of memberActivePatches) {
                  const activated = attacker.items.get(u._id);
                  if (activated) await window.DX3rdActorUtils.refreshSelfRollSnapshotApplied(activated);
                }
              }
            }
            if (comboAfterDamageSelfRollBatchToken) {
              try {
                await window.DX3rdActorUtils?.flushComboSelfRollSnapshotBatch?.(comboAfterDamageSelfRollBatchToken);
              } catch (e2) {
                console.warn("dx3rd-fvtt | combo afterDamage merged roll-on-apply failed", e2);
              }
            }
          }
        }
      }
    } catch (e) {
      console.warn("dx3rd-fvtt | combo member power afterDamage failed", e);
    }

    // 확장(확장 HP/조건) 실패해도 `DX3rdItemMacros.runForAllItems(..., afterDamage)` 는 반드시 시도(한 try 에 묶이면 앞단 예외로 매크로가 전부 스킵됨).
    try {
      if (typeof window.DX3rdExtensionHpDamage?.postAllAfterDamageForAttacker === "function") {
        await window.DX3rdExtensionHpDamage.postAllAfterDamageForAttacker(attacker);
      }
    } catch (e) {
      console.warn("dx3rd-fvtt | extension HP damage (afterDamage) post failed", e);
    }
    try {
      if (typeof window.DX3rdExtensionHpDamage?.postAllAfterDamageHealForAttacker === "function") {
        await window.DX3rdExtensionHpDamage.postAllAfterDamageHealForAttacker(attacker);
      }
    } catch (e) {
      console.warn("dx3rd-fvtt | extension HP heal (afterDamage) post failed", e);
    }
    if (typeof window.DX3rdExtensionCondition?.applyConditionRowsForItem === "function") {
      for (const it of attacker.items ?? []) {
        try {
          await window.DX3rdExtensionCondition.applyConditionRowsForItem(attacker, it, "afterDamage");
        } catch (e) {
          console.warn("dx3rd-fvtt | extension condition (afterDamage) item failed", e);
        }
      }
    }
    try {
      if (typeof window.DX3rdItemMacros?.runForAllItems === "function") {
        await window.DX3rdItemMacros.runForAllItems(attacker, "afterDamage");
      }
    } catch (e) {
      console.warn("dx3rd-fvtt | item macros (afterDamage) post failed", e);
    }

    /** @type {Record<string, unknown>[]} */
    const overwriteUsedPatches = [];
    for (const itemId of overwriteUsedItemIds) {
      const it = attacker.items.get(itemId);
      if (!it) continue;
      const used = it.system?.used ?? {};
      const overwriteTracks =
        typeof window.DX3rdItemUtils?.itemUsedResetTracksUses === "function"
          ? window.DX3rdItemUtils.itemUsedResetTracksUses(used.reset)
          : (() => {
              const r = String(used.reset ?? "").trim();
              return r !== "" && r !== "-";
            })();
      if (!overwriteTracks) continue;
      const state = Math.trunc(Number(used.state) || 0);
      const dm = used.displayMax;
      const maxN = Number.isFinite(Number(dm)) ? Number(dm) : Number(used.max) || 0;
      if (maxN > 0 && state >= maxN) continue;
      overwriteUsedPatches.push({ _id: itemId, "system.used.state": state + 1 });
    }
    if (overwriteUsedPatches.length) {
      await attacker.updateEmbeddedDocuments("Item", overwriteUsedPatches);
    }

    if (appliedNames.length || overwriteChatRows.length) {
      const systemChat = window.DX3rdSystemChat;
      const fmt = systemChat?.formatItemEffectRecipientNamesHtml;
      if (systemChat?.post && typeof systemChat.post === "function") {
                const kind = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Items.Item"));
                if (appliedNames.length) {
                  for (const patch of updates) {
                    const it = attacker.items.get(patch._id);
                    if (!it) continue;
                    const nm = String(it.name ?? "").trim();
                    if (!nm) continue;
                    const taCheck = it.system?.targetApplied?.check === true;
                    if (taCheck && defenderIdsUniq.length > 0 && !skippedTargetEffectItemIds.has(it.id)) {
                      const itemName = foundry.utils.escapeHTML(itemNameBeforeFirstPipe(nm) || "");
                      const fmtKey =
                        it.type === "combo" || it.type === "power" || it.type === "spell" || it.type === "psionic"
                          ? "Chat.ItemEffectAppliedSystemBook"
                          : "Chat.ItemEffectAppliedSystem";
                      const targetActors = defenderIdsUniq.map((id) => game.actors.get(id)).filter(Boolean);
                      const targetHtml =
                        typeof fmt === "function"
                          ? fmt(attacker, false, targetActors)
                          : targetActors.map((t) => foundry.utils.escapeHTML(String(t?.name ?? ""))).join(", ");
                      // 포트레잇: 타겟(첫 번째) 액터
                      const portraitActor = targetActors[0] ?? attacker;
                      await systemChat.post(
                        game.i18n.format(fmtKey, { actor: targetHtml, kind, item: itemName }),
                        { actor: portraitActor }
                      );
                    }
                  }
                }
        /** 동일 아이템으로 여러 방어자에게 덮어쓰기 시 수신자 이름을 한 줄로 합쳐 한 번만 출력 */
        /** @type {Map<string, foundry.documents.Actor[]>} */
        const overwriteDefendersByItem = new Map();
        for (const row of overwriteChatRows) {
          if (!overwriteDefendersByItem.has(row.itemId)) {
            overwriteDefendersByItem.set(row.itemId, []);
          }
          const list = overwriteDefendersByItem.get(row.itemId);
          if (list && !list.some((d) => d.id === row.defender.id)) list.push(row.defender);
        }
        for (const [itemId, defenders] of overwriteDefendersByItem) {
          const it = attacker.items.get(itemId);
          if (!it) continue;
          const nm = String(it.name ?? "").trim();
          if (!nm) continue;
          const itemName = foundry.utils.escapeHTML(itemNameBeforeFirstPipe(nm) || "");
          const fmtKey =
            it.type === "combo" || it.type === "power" || it.type === "spell" || it.type === "psionic"
              ? "Chat.ItemEffectAppliedSystemBook"
              : "Chat.ItemEffectAppliedSystem";
          const targetHtml =
            typeof fmt === "function"
              ? fmt(attacker, false, defenders)
              : defenders.map((t) => foundry.utils.escapeHTML(String(t?.name ?? ""))).join(", ");
          // 포트레잇: 타겟(첫 번째) 액터
          const portraitActorOw = defenders[0] ?? attacker;
          await systemChat.post(
            game.i18n.format(fmtKey, { actor: targetHtml, kind, item: itemName }),
            { actor: portraitActorOw }
          );
        }
      }
    }
  }

  /**
   * HP가 실제로 1+ 감소했을 때만, 가해자 액터의 `afterDamage` 아이템을 자동 적용(단일 방어자).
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
        attackerId
      };
      _afterDamageBatchAgg.set(batchId, agg);
    } else if (agg.attackerId !== attackerId) {
      return;
    }

    if (!agg.expected.has(defenderId)) return;

    const hpLost = Number(p?.hpLost);
    const hp = Number.isFinite(hpLost) ? Math.max(0, Math.trunc(hpLost)) : 0;
    agg.results.set(defenderId, hp);

    if (agg.results.size < agg.expected.size) return;

    _afterDamageBatchAgg.delete(batchId);
    const defendersWithDamage = [...agg.expected].filter((id) => (agg.results.get(id) ?? 0) >= 1);
    if (defendersWithDamage.length === 0) return;

    const requestId = foundry.utils.randomID();
    void applyAfterDamageToAttackerCore({ requestId, attackerId: agg.attackerId }, defendersWithDamage);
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
            } else {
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

      /** @type {Map<string, foundry.documents.Actor>} */
      const uniqueDefenders = new Map();
      for (const token of targets) {
        const a = token?.actor;
        if (a && !uniqueDefenders.has(a.id)) uniqueDefenders.set(a.id, a);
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
          defenderId,
          hpLost: hpSafe,
          expectedDefenderIds: batchDefIds.map(String)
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
      const payload = { requestId, attackerId, defenderId, hpLost };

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

  window.DX3rdTargetApplied = {
    requestCreateAppliedItemsForTargets,
    beginComboTargetAppliedBatch,
    flushComboTargetAppliedBatch,
    hasAppliedFromSourceOnActor,
    appliedMetaFromSourceItem,
    requestApplyAppliedItemToTargetActor,
    requestRemoveAppliedItemsFromActor,
    applyEmbeddedAppliedItemOnActor
  };
})();
