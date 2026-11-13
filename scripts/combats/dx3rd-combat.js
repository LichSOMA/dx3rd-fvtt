/* global Hooks, foundry, game, ui, Combat, Combatant, CombatTracker, ChatMessage, CONST, Roll */

(function () {
  const SYSTEM_ID = "dx3rd-fvtt";
  const FLAG_SCOPE = SYSTEM_ID;
  const PROCESS_IMG = "icons/svg/clockwork.svg";
  const SOCKET_ACTION_OPEN_INITIATIVE = "dx3rdCombatOpenInitiative";
  const SOCKET_ACTION_SHOW_TURN_ANIM = "dx3rdCombatShowTurnAnim";
  const SOCKET_ACTION_FINALIZE_MAIN = "dx3rdCombatFinalizeMain";
  /** 이니셔티브 단계 시스템 채팅 출력 직후 — 다른 클라이언트에서 확장 HP(afterMainProcess) 큐 플러시 */
  const SOCKET_ACTION_FLUSH_PENDING_EXT_HP_AFTER_MAIN = "dx3rdFlushPendingExtHpAfterMain";
  const FLAG_LAST_ROUND_ANNOUNCED = "lastRoundAnnounced";
  const FLAG_LAST_ROUND_SETUP_INITIALIZED = "lastRoundSetupInitialized";
  const FLAG_LAST_ROUND_FOCUS_HAPPENING_ROLLED = "lastRoundFocusHappeningRolled";
  /** 소환(신속 off) — 다음 라운드에 컴배턴트로 넣기 위한 대기 큐(전투 문서 플래그) */
  const FLAG_SUMMON_COMBAT_QUEUE = "summonCombatantNextRoundQueue";
  /** @type {Map<string, number|undefined>} */
  const _combatPreUpdateRound = new Map();

  function fget(combat, key, fallback) {
    try {
      const v = combat?.getFlag?.(FLAG_SCOPE, key);
      return v === undefined ? fallback : v;
    } catch {
      return fallback;
    }
  }

  async function fset(combat, key, value) {
    return combat?.setFlag?.(FLAG_SCOPE, key, value);
  }

  // -----------------------------------------------------------------------
  // Combat transient lifecycle scopes
  // Main -> Round End -> Round Start -> Combat. 상위 경계는 더 짧은 scope의 잔여 상태를 방어적으로 정리한다.
  // -----------------------------------------------------------------------
  function clearMainScopedTransientState(combat) {
    const combatId = String(combat?.id ?? "").trim();
    if (!combatId) return;
    window.DX3rdCombatTransientState?.clearMainScope?.(combatId);
    window.DX3rdActorUtils?.clearComboSelfRollSnapshotBatchesForCombat?.(combatId);
  }

  function finalizeRoundEndScopedState(combat) {
    // 현재 Round End 전용 메모리 batch는 없다. 남아 있으면 비정상인 Main scope를 먼저 회수한다.
    clearMainScopedTransientState(combat);
  }

  function prepareRoundStartScopedState(combat) {
    // 다음 라운드 소환 예약은 Combat document flag이므로 여기서 지우지 않는다.
    // 메모리성 Main/Round-End 찌꺼기만 방어적으로 회수한다.
    finalizeRoundEndScopedState(combat);
  }

  function clearCombatScopedTransientState(combat) {
    const combatId = String(combat?.id ?? combat ?? "").trim();
    if (!combatId) return;
    window.DX3rdCombatTransientState?.clearCombatScope?.(combatId);
    window.DX3rdActorUtils?.clearComboSelfRollSnapshotBatchesForCombat?.(combatId);
    _combatPreUpdateRound.delete(combatId);
  }

  // Foundry Hook은 async listener를 await하지 않으므로, lifecycle 문서 mutation은
  // 정상 경로와 Hook fallback이 같은 Promise를 공유하도록 직렬화한다.
  const _combatEndFinalizationInFlight = new WeakMap();
  const _combatEndFinalized = new WeakSet();
  const _combatEndFocusActor = new WeakMap();
  const _summonQueueProcessingByCombatId = new Map();

  function isProcessCombatant(combatant) {
    return combatant?.getFlag?.(FLAG_SCOPE, "isProcessCombatant") === true;
  }

  function processTypeOf(combatant) {
    const t = String(combatant?.getFlag?.(FLAG_SCOPE, "processType") ?? "").trim();
    return t === "setup" || t === "cleanup" ? t : "";
  }

  /** @returns {foundry.documents.User|null} */
  function getActiveGmUser() {
    if (game.user?.active === true && game.user?.isGM === true) return game.user;
    return window.DX3rdAuthority?.getPrimaryActiveGm?.() ??
      game.users?.find((u) => u.active && u.isGM) ??
      game.users?.find((u) => u.isGM) ??
      null;
  }

  /** @returns {foundry.documents.User|null} */
  function getMainProcessChatUser(actor) {
    const actorIds = new Set(
      [actor?.id, actor?.token?.actorId]
        .map((v) => String(v ?? "").trim())
        .filter(Boolean)
    );

    // Foundry의 "할당된 캐릭터"(User.character)를 기준으로 메인 프로세스의
    // 채팅 작성 유저를 결정한다. 단순 OWNER 권한만 가진 유저는 포함하지 않는다.
    const assignedUsers = (game.users ?? []).filter((u) => {
      if (!u || u.isGM) return false;
      const character = u.character;
      const assignedId = String(character?.id ?? character ?? "").trim();
      return !!assignedId && actorIds.has(assignedId);
    });

    // 할당된 유저 중 현재 월드에 접속 중인 유저만 채팅 작성자로 사용한다.
    // 할당 유저가 존재하더라도 모두 비접속 상태라면 GM으로 폴백한다.
    return assignedUsers.find((u) => u.active === true) ?? getActiveGmUser();
  }

  function speakerForGmUser(gmUser) {
    const base = ChatMessage.getSpeaker({ user: gmUser ?? undefined });
    return { ...base, scene: null, actor: null, token: null, alias: gmUser?.name ?? "GM" };
  }

  function speakerForActorOnly(actor) {
    const base = ChatMessage.getSpeaker({ actor, token: null });
    return { ...base, scene: null, token: null };
  }

  async function postSystemProcessMessage(i18nKey, formatData) {
    const gm = getActiveGmUser();
    if (!gm) return;
    const text = foundry.utils.escapeHTML(
      formatData && typeof formatData === "object"
        ? game.i18n.format(i18nKey, formatData)
        : game.i18n.localize(i18nKey)
    );
    await ChatMessage.create({
      user: gm.id,
      speaker: speakerForGmUser(gm),
      content: `<div class="dx3rd-combat-msg">${text}</div>`
    });
  }

  function focusActorFromCombat(combat) {
    for (const c of combat?.combatants ?? []) {
      if (c && !isProcessCombatant(c) && c.actor?.type === "focus") return c.actor ?? null;
    }
    return null;
  }

  async function resetFocusStateAfterCombat(combat, focusActorOverride = null) {
    const focusActor = focusActorOverride ?? _combatEndFocusActor.get(combat) ?? focusActorFromCombat(combat);
    if (!focusActor) return;

    /** @type {Record<string, unknown>} */
    const patch = {
      "system.focus.state": "idle",
      "system.focus.round": 0,
      "system.focus.progress.value": 0,
      "system.focus.progress.duel.playerValue": 0,
      "system.focus.progress.duel.enemyValue": 0,
      "system.focus.failCondition.rounds.value": 0,
      "system.focus.failCondition.attempts.value": 0,
      "system.focus.events.fired": []
    };

    const cur = foundry.utils.deepClone(focusActor.system?.focus?.happening?.table?.entries ?? []);
    if (Array.isArray(cur) && cur.length) {
      patch["system.focus.happening.table.entries"] = cur.map((e) => {
        if (!e || typeof e !== "object") return e;
        const out = { ...e, applyCheck: false };
        if (Object.prototype.hasOwnProperty.call(out, "_resolvedText")) delete out._resolvedText;
        if (Object.prototype.hasOwnProperty.call(out, "_resolvedAtRound")) delete out._resolvedAtRound;
        return out;
      });
    }

    await focusActor.update(patch);
  }

  async function finalizeCombatEndState(combat, { initiatorUserId = game.userId, focusActor = null } = {}) {
    clearCombatScopedTransientState(combat);
    if (window.DX3rdAuthority?.isCurrentGmTaskExecutor?.(initiatorUserId) !== true) return;

    try {
      await window.DX3rdExtensionHpDamage?.clearPendingAfterMainProcessHpDamageForCombat?.(combat);
    } catch (e) {
      console.warn("dx3rd-fvtt | combat-end pending extension cleanup failed", e);
    }
    try {
      await resetFocusStateAfterCombat(combat, focusActor);
    } catch (e) {
      console.warn("dx3rd-fvtt | combat-end focus reset failed", e);
    }
  }

  function ensureCombatEndFinalized(combat, options = {}) {
    if (!combat || typeof combat !== "object") return Promise.resolve();
    if (_combatEndFinalized.has(combat)) return Promise.resolve();

    const current = _combatEndFinalizationInFlight.get(combat);
    if (current) return current;

    const task = (async () => {
      await finalizeCombatEndState(combat, options);
      _combatEndFinalized.add(combat);
    })().finally(() => {
      _combatEndFinalizationInFlight.delete(combat);
      _combatEndFocusActor.delete(combat);
    });
    _combatEndFinalizationInFlight.set(combat, task);
    return task;
  }

  async function postGmInfoChat(text, { rolls = [] } = {}) {
    const fn = window.DX3rdInfoChat?.post;
    if (typeof fn !== "function") return;
    await fn(null, String(text ?? ""), { rolls, gm: true });
  }

  async function postGmSystemChat(text, { variant = "" } = {}) {
    const fn = window.DX3rdSystemChat?.post;
    if (typeof fn !== "function") return;
    await fn(String(text ?? ""), { variant, gmOnly: true });
  }

  function isFocusEnded(actor) {
    const s = String(actor?.system?.focus?.state ?? "").trim();
    return s === "ended";
  }

  function focusProgressSnapshot(actor) {
    const f = actor?.system?.focus ?? {};
    const p = f?.progress ?? {};
    const max = Math.max(1, Math.min(50, Math.trunc(Number(p?.max) || 50)));
    const mode = String(p?.mode ?? "single").trim() === "duel" ? "duel" : "single";
    if (mode === "duel") {
      const d = p?.duel ?? {};
      const pv = Math.max(0, Math.trunc(Number(d?.playerValue) || 0));
      const ev = Math.max(0, Math.trunc(Number(d?.enemyValue) || 0));
      return { mode, max, value: Math.max(pv, ev), playerValue: pv, enemyValue: ev };
    }
    const v = Math.max(0, Math.trunc(Number(p?.value) || 0));
    return { mode, max, value: v, playerValue: 0, enemyValue: 0 };
  }

  async function postFocusEndMessage(actor, kind, n) {
    if (!actor || actor.type !== "focus") return;
    const snap = focusProgressSnapshot(actor);
    const nameEsc = foundry.utils.escapeHTML(String(actor.name ?? ""));
    const suffix =
      kind === "attempts"
        ? foundry.utils.escapeHTML(game.i18n.format("DX3rd.Focus.Combat.EndByAttemptsFormat", { n }))
        : foundry.utils.escapeHTML(game.i18n.format("DX3rd.Focus.Combat.EndByRoundsFormat", { n }));
    const head = game.i18n.format("DX3rd.Focus.Combat.EndChatHeadFormat", { name: nameEsc, reason: suffix });
    const lines = [];
    lines.push(`・${foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Focus.ProgressMax"))}: ${snap.max}`);
    if (snap.mode === "duel") {
      lines.push(
        `・${foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Focus.Combat.EndLinePlayerProgress"))}: ${snap.playerValue}`
      );
      lines.push(
        `・${foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Focus.Combat.EndLineGmProgress"))}: ${snap.enemyValue}`
      );
    } else {
      lines.push(
        `・${foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Focus.Combat.EndLineCurrentProgress"))}: ${snap.value}`
      );
    }
    await postGmSystemChat(`${head}\n${lines.join("\n")}`, { variant: "focus-neutral" });
  }

  async function rollFocusHappeningAtSetup(combat) {
    if (!combat || !game.user?.isGM) return;
    const focusActor = focusActorFromCombat(combat);
    if (!focusActor) return;
    if (isFocusEnded(focusActor)) return;

    const f = focusActor.system?.focus ?? {};
    const table = f?.happening?.table ?? {};
    const entries = Array.isArray(table.entries) ? table.entries : [];
    if (!entries.length) return;

    const roll = await Roll.create("1d100").evaluate();
    const total = Math.max(1, Math.min(100, Math.trunc(Number(roll.total) || 1)));

    // 챗 인포(플래그 `infoChat`) — GM 스피커 + 토큰 무시, 굴림 포함
    await postGmInfoChat(foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Focus.Combat.HappeningChartTitle")), {
      rolls: [roll]
    });

    const picked = entries.find((e) => {
      const min = Math.trunc(Number(e?.min) || 0);
      const max = Math.trunc(Number(e?.max) || 0);
      if (min < 1 || max < 1) return false;
      const lo = Math.min(min, max);
      const hi = Math.max(min, max);
      return total >= lo && total <= hi;
    });
    if (!picked) return;

    const replaceInlineRolls = async (raw) => {
      const src = String(raw ?? "");
      const re = /\{([^{}]+)\}/g;
      /** @type {Array<{ token: string, formula: string, total: number }>} */
      const hits = [];
      let m;
      while ((m = re.exec(src))) {
        const token = m[0];
        const formula = String(m[1] ?? "").trim();
        if (!formula) continue;
        if (!/^\d+\s*d\s*\d+(\s*[+-]\s*\d+)?$/i.test(formula)) continue;
        try {
          const r = await Roll.create(formula).evaluate();
          const n = Math.trunc(Number(r.total) || 0);
          hits.push({ token, formula: formula.replace(/\s+/g, "").toLowerCase(), total: n });
        } catch (_e) {
          /* ignore */
        }
      }
      let out = src;
      for (const h of hits) {
        out = out.split(h.token).join(`${h.total}(${h.formula})`);
      }
      return { out, hits };
    };

    const txt = String(picked?.text ?? "").trim();
    let resolved = txt;
    if (txt) {
      const rep = await replaceInlineRolls(txt);
      resolved = rep.out;
      const headEsc = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Focus.TabHappening"));
      const bodyEsc = foundry.utils.escapeHTML(resolved);
      await postGmInfoChat(`${headEsc}\n${bodyEsc}`);
    }

    // 해제 타이밍이 '-'가 아니면 자동 적용 체크
    const timing = String(picked?.releaseTiming ?? "-").trim() || "-";
    if (timing !== "-" || picked?.applyCheck === true) {
      const next = entries.map((e) => ({ ...e }));
      const idx = next.findIndex(
        (e) =>
          Number(e?.min) === Number(picked?.min) &&
          Number(e?.max) === Number(picked?.max) &&
          String(e?.text ?? "") === String(picked?.text ?? "") &&
          String(e?.releaseTiming ?? "") === String(picked?.releaseTiming ?? "")
      );
      if (idx >= 0) {
        const patch = { ...next[idx] };
        if (timing !== "-") patch.applyCheck = true;
        // 프리뷰에서 이번 라운드 결과를 그대로 보여주기 위한 resolved 텍스트 저장(템플릿 text는 유지)
        if (resolved && resolved !== txt) {
          patch._resolvedText = String(resolved);
          patch._resolvedAtRound = Math.max(0, Math.trunc(Number(combat.round) || 0));
        }
        next[idx] = patch;
        try {
          await focusActor.update({ "system.focus.happening.table.entries": next });
        } catch (_e) {
          /* ignore */
        }
      }
    }
  }

  async function ensureRoundAndSetupMessagesOnce(combat) {
    if (!combat || !game.user?.isGM) return;
    const last = fget(combat, FLAG_LAST_ROUND_ANNOUNCED, null);
    const cur = combat.round ?? 0;
    if (Number(last) === Number(cur)) return;
    await fset(combat, FLAG_LAST_ROUND_ANNOUNCED, cur);
    await postSystemProcessMessage("DX3rd.Combat.Round", { round: cur || 1 });
    await postSystemProcessMessage("DX3rd.Combat.SetupProcess");

    // 포커스 전투: 셋업 진입 시 해프닝 차트(라운드당 1회)
    const lastH = fget(combat, FLAG_LAST_ROUND_FOCUS_HAPPENING_ROLLED, null);
    if (Number(lastH) !== Number(cur)) {
      await fset(combat, FLAG_LAST_ROUND_FOCUS_HAPPENING_ROLLED, cur);
      await rollFocusHappeningAtSetup(combat);
    }
  }

  async function ensureRoundSetupInitializedOnce(combat) {
    if (!combat || !game.user?.isGM) return;
    // Round Start 예약(소환)을 먼저 확정해야 reset/initiative/SETUP-MACROS가 새 Combatant까지 포함한다.
    await ensureSummonQueueProcessed(combat);
    const cur = combat.round ?? 0;
    const last = fget(combat, FLAG_LAST_ROUND_SETUP_INITIALIZED, null);
    if (Number(last) === Number(cur)) return;
    prepareRoundStartScopedState(combat);
    await fset(combat, FLAG_LAST_ROUND_SETUP_INITIALIZED, cur);

    // 셋업 진입 처리(초기화 + 재동기화)
    await fset(combat, "phase", "setup");
    await fset(combat, "activeMainCombatantId", null);
    // 문서 설계상의 보조 플래그(delayQueue/delayProcessing)는 사용 여부와 무관하게 셋업에서 초기화
    await fset(combat, "delayQueue", []);
    await fset(combat, "delayProcessing", false);
    // 셋업 프로세스 컴배턴트 하이라이트(표시용)
    try {
      const setupC = (combat?.combatants ?? []).find((c) => isProcessCombatant(c) && processTypeOf(c) === "setup");
      const idx = setupC ? (combat.turns ?? []).findIndex((t) => t.id === setupC.id) : -1;
      await combat.update({ turn: idx >= 0 ? idx : null });
    } catch (_e) {
      await combat.update({ turn: null });
    }

    const actors = uniqueActorsFromCombatants(combat);
    for (const a of actors.values()) {
      await resetActorCombatStateForRoundStart(a);
    }
    await resyncInitiativeAll(combat);
    await executeMacrosByPrefix("SETUP-MACROS");
  }

  async function executeMacrosByPrefix(prefix) {
    if (!game.user?.isGM) return;
    const p = String(prefix ?? "");
    if (!p) return;
    const macros = (game.macros ?? []).filter((m) => String(m?.name ?? "").startsWith(p));
    for (const macro of macros) {
      try {
        await macro.execute();
      } catch (e) {
        console.error(`dx3rd-fvtt | combat macro failed: ${macro?.name ?? ""}`, e);
      }
    }
  }

  /** @returns {Map<string, foundry.documents.Actor>} */
  function uniqueActorsFromCombatants(combat) {
    /** @type {Map<string, foundry.documents.Actor>} */
    const out = new Map();
    for (const c of combat?.combatants ?? []) {
      if (isProcessCombatant(c)) continue;
      const a = c.actor;
      if (!a?.id) continue;

      // 링크 액터는 같은 Actor를 한 번만 처리하되, 비연동 토큰의 synthetic Actor는
      // 토큰마다 별도 상태를 가지므로 UUID(또는 토큰 식별자)로 구분한다.
      const key =
        a.isToken === true
          ? String(a.uuid ?? `${String(c.sceneId ?? "")}:${String(c.tokenId ?? "")}:${a.id}`)
          : String(a.id);
      if (!out.has(key)) out.set(key, a);
    }
    return out;
  }

  function isFocusCombatant(c) {
    return !!c && !isProcessCombatant(c) && c.actor?.type === "focus";
  }

  function parseDelayValue(v) {
    const n = Number(v);
    return Number.isFinite(n) ? Math.trunc(n) : NaN;
  }

  /**
   * 전투가 특정 씬에 링크된 ID. 링크 없으면 `""` — 이후 토큰 씬과 대조하지 않는다.
   * @param {foundry.documents.Combat} combat
   * @returns {string}
   */
  function combatSceneIdString(combat) {
    try {
      const s = combat?.scene;
      if (s && typeof s === "object" && s.id) return String(s.id);
      return String(s ?? "").trim();
    } catch {
      return "";
    }
  }

  /**
   * 소환 토큰을 활성 전투에 컴배턴트로 등록.
   * 전투에 `scene`이 있을 때만 토큰 씬과 일치를 요구한다(빈 문자열 = 링크 없는 전투).
   * @param {foundry.documents.Combat} combat
   * @param {string} sceneId
   * @param {string} tokenId
   */
  async function addCombatantForSummonToken(combat, sceneId, tokenId) {
    if (!combat || !game.user?.isGM) return;
    const cSc = combatSceneIdString(combat);
    const tokenSc = String(sceneId ?? "").trim();
    if (cSc && tokenSc && cSc !== tokenSc) return;
    const scene = game.scenes?.get?.(sceneId) ?? null;
    const token = scene?.tokens?.get?.(tokenId) ?? null;
    if (!token) return;
    const existing = typeof combat.getCombatantsByToken === "function" ? combat.getCombatantsByToken(tokenId) : null;
    if (Array.isArray(existing) && existing.length) return;

    const d = {
      name: String(token.name ?? "").trim() || "—",
      tokenId: String(tokenId),
      sceneId: String(sceneId),
      actorId: String(token.actorId ?? "")
    };
    const img = String(token.texture?.src ?? token.img ?? "").trim();
    if (img) d.img = img;
    if (!d.actorId) return;

    const created = await combat.createEmbeddedDocuments("Combatant", [d]);
    const c = created?.[0];
    if (c?.id) await combat.rollInitiative([c.id]);
  }

  async function processSummonQueueOnRoundChange(combat) {
    if (!combat || !game.user?.isGM) return;
    const queue = fget(combat, FLAG_SUMMON_COMBAT_QUEUE, []);
    if (!Array.isArray(queue) || !queue.length) return;
    const currentRound = Math.max(0, Math.trunc(Number(combat.round) || 0));
    const cScene = combatSceneIdString(combat);
    const remaining = [];
    let didChange = false;
    for (const e of queue) {
      if (!e || !e.tokenId) {
        didChange = true;
        continue;
      }
      const addAtRoundRaw = Number(e.addAtRound);
      if (!Number.isFinite(addAtRoundRaw) || Math.trunc(addAtRoundRaw) < 1) {
        didChange = true;
        continue;
      }
      // 라운드를 수동으로 건너뛰어도 이미 도달한 예약은 다음 Round Start에서 소비한다.
      if (Math.trunc(addAtRoundRaw) > currentRound) {
        remaining.push(e);
        continue;
      }
      if (cScene && String(e.sceneId ?? "") !== cScene) {
        didChange = true;
        continue;
      }
      didChange = true;
      try {
        await addCombatantForSummonToken(combat, String(e.sceneId), String(e.tokenId));
      } catch (err) {
        console.error("dx3rd-fvtt | addCombatantForSummonToken (from queue) failed", err);
      }
    }
    if (didChange) await fset(combat, FLAG_SUMMON_COMBAT_QUEUE, remaining);
  }

  function ensureSummonQueueProcessed(combat) {
    if (!combat?.id || !game.user?.isGM) return Promise.resolve();
    const combatId = String(combat.id);
    const requestedRound = Math.max(0, Math.trunc(Number(combat.round) || 0));
    const current = _summonQueueProcessingByCombatId.get(combatId) ?? null;

    // 같은 라운드의 Hook fallback + 정상 nextRound/startCombat 경로는 같은 작업을 공유한다.
    if (current?.round === requestedRound && current.promise) return current.promise;

    // 다른 라운드 처리가 아직 끝나지 않았다면 그 뒤에 직렬화한다.
    const previous = current?.promise ?? Promise.resolve();
    const task = previous
      .catch(() => undefined)
      .then(() => processSummonQueueOnRoundChange(combat))
      .catch((e) => {
        console.error("dx3rd-fvtt | processSummonQueueOnRoundChange failed", e);
      });

    let tracked;
    tracked = task.finally(() => {
      const latest = _summonQueueProcessingByCombatId.get(combatId);
      if (latest?.promise === tracked) _summonQueueProcessingByCombatId.delete(combatId);
    });
    _summonQueueProcessingByCombatId.set(combatId, { round: requestedRound, promise: tracked });
    return tracked;
  }

  /**
   * 술식 소환으로 토큰 생성 직후 호출( GM 전용, `game.combat`이 있을 때).
   * 전투 `scene`이 비어 있으면(씬 비연결) 토큰 씬과의 일치 검사를 하지 않는다.
   * @param {{ sceneId: string, tokenId: string, haste?: boolean }} p
   */
  async function applyAfterSummon(p) {
    if (!p || !game.user?.isGM) return;
    const sceneId = String(p.sceneId ?? "").trim();
    const tokenId = String(p.tokenId ?? "").trim();
    if (!sceneId || !tokenId) return;
    const haste = !!p.haste;
    const combat = game.combat ?? null;
    const combatSc = combat ? combatSceneIdString(combat) : "";
    if (!combat) return;
    if (combatSc && sceneId && combatSc !== sceneId) return;
    if (haste) {
      await addCombatantForSummonToken(combat, sceneId, tokenId);
      return;
    }
    const r = Math.max(0, Math.trunc(Number(combat.round) || 0));
    const addAtRound = r + 1;
    const queue = fget(combat, FLAG_SUMMON_COMBAT_QUEUE, []);
    const arr = Array.isArray(queue) ? [...queue] : [];
    arr.push({ sceneId, tokenId, addAtRound });
    await fset(combat, FLAG_SUMMON_COMBAT_QUEUE, arr);
  }

  async function ensureProcessCombatants(combat) {
    if (!combat) return;
    const hasSetup = combat.combatants?.some((c) => isProcessCombatant(c) && processTypeOf(c) === "setup");
    const hasCleanup = combat.combatants?.some((c) => isProcessCombatant(c) && processTypeOf(c) === "cleanup");
    if (hasSetup && hasCleanup) return;

    const setupName = game.i18n.localize("DX3rd.Timings.Setup");
    const cleanupName = game.i18n.localize("DX3rd.Timings.Cleanup");
    /** @type {object[]} */
    const docs = [];
    if (!hasSetup) {
      docs.push({
        name: setupName,
        img: PROCESS_IMG,
        initiative: 9999,
        flags: { [FLAG_SCOPE]: { isProcessCombatant: true, processType: "setup" } }
      });
    }
    if (!hasCleanup) {
      docs.push({
        name: cleanupName,
        img: PROCESS_IMG,
        initiative: -9999,
        flags: { [FLAG_SCOPE]: { isProcessCombatant: true, processType: "cleanup" } }
      });
    }
    if (docs.length) await combat.createEmbeddedDocuments("Combatant", docs);
  }

  async function resyncInitiativeAll(combat) {
    const ids = (combat?.combatants ?? []).map((c) => c.id);
    await combat.rollInitiative(ids);
  }

  async function runAfterMainForActor(actor) {
    const h = window.DX3rdDisableHooks;
    if (typeof h?.runForActor !== "function") return;
    await h.runForActor(actor, "afterMain");
  }

  async function runAfterRoundForCombat(combat) {
    const h = window.DX3rdDisableHooks;
    if (typeof h?.runForCombat !== "function") return;
    await h.runForCombat("afterRound");
  }

  /**
   * extraAction은 정규화(actor.js) 특성상 payload에서 active가 누락되면 꺼질 수 있어
   * 항상 active/max/value를 함께 싣는다.
   * @param {foundry.documents.Actor} actor
   * @param {{ resetValue?: boolean }} [options]
   */
  function buildExtraActionPatch(actor, options) {
    const o = options ?? {};
    const ea = actor?.system?.conditions?.extraAction;
    if (!ea || typeof ea !== "object") return null;
    const active = !!ea.active;
    const maxN = Number(ea?.max) === 2 ? 2 : 1;
    const valueRaw = Math.trunc(Number(ea?.value) || 0);
    const valueN = active ? Math.min(Math.max(0, valueRaw), maxN) : 0;
    return {
      "system.conditions.extraAction.active": active,
      "system.conditions.extraAction.max": maxN,
      "system.conditions.extraAction.value": o.resetValue ? 0 : valueN
    };
  }

  async function resetActorCombatStateForRoundStart(actor) {
    if (!actor) return;
    /** @type {Record<string, unknown>} */
    const patch = {
      "system.conditions.actionEnd.active": false,
      "system.conditions.actionEnd.value": null,
      "system.conditions.actionDelay.active": false,
      "system.conditions.actionDelay.value": null
    };
    const eaPatch = buildExtraActionPatch(actor, { resetValue: true });
    if (eaPatch) Object.assign(patch, eaPatch);
    await actor.update(patch);
  }

  async function enterCleanupProcess(combat) {
    // Round End에 들어오는 시점까지 Main scope가 남아 있으면 비정상 잔여물이므로 먼저 회수한다.
    clearMainScopedTransientState(combat);
    await fset(combat, "phase", "cleanup");
    await fset(combat, "activeMainCombatantId", null);

    // 클린업 프로세스 컴배턴트를 하이라이트(표시용)
    try {
      const cleanupC = (combat?.combatants ?? []).find((c) => isProcessCombatant(c) && processTypeOf(c) === "cleanup");
      const idx = cleanupC ? (combat.turns ?? []).findIndex((t) => t.id === cleanupC.id) : -1;
      await combat.update({ turn: idx >= 0 ? idx : null });
    } catch (_e) {
      await combat.update({ turn: null });
    }

    await postSystemProcessMessage("DX3rd.Combat.CleanupProcess");
    await executeMacrosByPrefix("CLEANUP-MACROS");

    // ① 사독 데미지
    {
      const actors = uniqueActorsFromCombatants(combat);
      const poisonedLabel = game.i18n.localize("DX3rd.Conditions.Poisoned");
      for (const actor of actors.values()) {
        try {
          const cond = actor.system?.conditions?.poisoned;
          if (cond?.active !== true) continue;
          const rank = Math.max(0, Math.trunc(Number(cond?.value) || 0));
          const damage = rank * 3;
          if (damage < 1) continue;
          const hpBefore = Math.max(0, Math.trunc(Number(actor.system?.attributes?.hp?.value) || 0));
          const hpAfter = Math.max(0, hpBefore - damage);

          if (hpAfter !== hpBefore) {
            await actor.update(
              { "system.attributes.hp.value": hpAfter },
              { dx3rdHpChangeSourceLabel: poisonedLabel }
            );
          } else if (typeof window.DX3rdSystemChat?.postHpChange === "function") {
            // 이미 HP 0 등으로 실제 감소량이 0이어도 사독 처리 사실은 표시한다.
            await window.DX3rdSystemChat.postHpChange(actor, hpBefore, hpAfter, {
              forceChat: true,
              sourceLabel: poisonedLabel
            });
          }
        } catch (e) {
          // 한 전투원의 갱신 실패가 이후 사독 대상 전체를 중단시키지 않게 한다.
          console.warn("dx3rd-fvtt | cleanup poisoned damage failed", actor?.name ?? actor?.id ?? "", e);
        }
      }
    }

    // ② HP 회복 (최대 HP 초과 불가)
    try {
      const actors = uniqueActorsFromCombatants(combat);
      for (const actor of actors.values()) {
        const cond = actor.system?.conditions?.healing;
        if (cond?.active !== true) continue;
        const heal = Math.max(0, Math.trunc(Number(cond?.value) || 0));
        if (heal < 1) continue;
        const hpBefore = Math.max(0, Math.trunc(Number(actor.system?.attributes?.hp?.value) || 0));
        // 전투불능(HP 0) 상태면 힐링 처리 생략
        // - defeated 동기화(toggleStatusEffect → conditions)는 비동기 훅 경유라 레이스가 날 수 있어,
        //   클린업에서는 HP=0 자체를 기준으로 차단한다.
        if (hpBefore <= 0) continue;
        const hpMax = Math.max(0, Math.trunc(Number(actor.system?.attributes?.hp?.max) || 0));
        if (hpBefore >= hpMax) continue;
        const hpAfter = Math.min(hpMax, hpBefore + heal);
        if (hpAfter === hpBefore) continue;
        await actor.update({ "system.attributes.hp.value": hpAfter });
      }
    } catch (_e) {
      /* ignore */
    }

    // ③ 라운드 종료 disable-hook(afterRound)
    await runAfterRoundForCombat(combat);

    // 포커스 전투: 라운드 경과 종료 조건이면 클린업마다 +1 (자동 처리의 가장 마지막에서 실행)
    try {
      if (game.user?.isGM) {
        const actors = uniqueActorsFromCombatants(combat);
        for (const a of actors.values()) {
          if (a?.type !== "focus") continue;
          if (isFocusEnded(a)) continue;
          const fc = a.system?.focus?.failCondition ?? {};
          const kind = String(fc.kind ?? "rounds").trim() === "attempts" ? "attempts" : "rounds";
          if (kind !== "rounds") continue;
          const curV = Math.max(0, Math.trunc(Number(fc?.rounds?.value) || 0));
          const mx = Math.max(0, Math.trunc(Number(fc?.rounds?.max) || 0));
          const nextV = curV + 1; // max를 넘을 수 있음
          /** @type {Record<string, unknown>} */
          const patch = {
            "system.focus.failCondition.rounds.value": nextV,
            "system.focus.round": nextV
          };
          const shouldEnd = mx > 0 && nextV === mx;
          if (shouldEnd) patch["system.focus.state"] = "ended";
          await a.update(patch);
          if (shouldEnd) {
            await postFocusEndMessage(a, "rounds", nextV);
          } else {
            // 종료가 아니면, 라운드 경과 진행 메시지 출력
            const msg = foundry.utils.escapeHTML(
              game.i18n.format("DX3rd.Focus.Combat.RoundProgressChatFormat", { name: String(a.name ?? ""), n: nextV, m: mx })
            );
            await postGmSystemChat(msg, { variant: "focus-neutral" });
          }
        }
      }
    } catch (_e) {
      /* ignore */
    }

    // Round End 자동화가 모두 끝난 뒤 해당 scope를 닫는다.
    finalizeRoundEndScopedState(combat);
  }

  function computeInitiativeCandidates(combat) {
    const delayQueue = [];
    const normalPool = [];
    for (const c of combat?.combatants ?? []) {
      if (isProcessCombatant(c)) continue;
      // 포커스는 후보/턴 대상에서 제외
      if (isFocusCombatant(c)) continue;
      const a = c.actor;
      if (!a) continue;
      const conds = a.system?.conditions ?? {};
      if (conds.defeated?.active === true) continue;
      if (conds.actionEnd?.active === true) continue;
      if (conds.actionDelay?.active === true) {
        const dv = parseDelayValue(conds.actionDelay?.value);
        delayQueue.push({ combatant: c, actor: a, delayValue: dv });
      } else {
        const init = Number(c.initiative);
        normalPool.push({ combatant: c, actor: a, init: Number.isFinite(init) ? init : -Infinity });
      }
    }

    /** @type {{ combatant: Combatant, actor: foundry.documents.Actor }[]} */
    let candidates = [];

    if (normalPool.length) {
      const maxInit = Math.max(...normalPool.map((x) => x.init));
      const top = normalPool.filter((x) => x.init === maxInit);
      const pcs = top.filter((x) => x.actor?.type === "character");
      const npcs = top.filter((x) => x.actor?.type !== "character");
      candidates = pcs.length ? pcs : npcs;
    } else if (delayQueue.length) {
      const withNum = delayQueue.filter((x) => Number.isFinite(x.delayValue));
      const minV = withNum.length ? Math.min(...withNum.map((x) => x.delayValue)) : NaN;
      const topDelay = withNum.length ? withNum.filter((x) => x.delayValue === minV) : delayQueue;
      const pcs = topDelay.filter((x) => x.actor?.type === "character");
      const npcs = topDelay.filter((x) => x.actor?.type !== "character");
      candidates = pcs.length ? pcs : npcs;
    }

    // 후보 표시/턴 마커 부착: 캐릭터 우선은 위에서 이미 분기 처리됨.
    // 같은 범위(동일 initiative 또는 동일 delayValue)에서는 이름 오름차순으로 안정적으로 정렬한다.
    if (candidates.length > 1) {
      const lang = String(game.i18n?.lang ?? "ko");
      candidates.sort((a, b) =>
        String(a.actor?.name ?? a.combatant?.name ?? "").localeCompare(
          String(b.actor?.name ?? b.combatant?.name ?? ""),
          lang,
          { numeric: true, sensitivity: "base" }
        )
      );
    }

    return { candidates };
  }

  /**
   * 이니셔티브 단계에서 "다음으로 메인을 진행할 후보"에 턴 마커를 미리 붙인다.
   * - Combat.turn은 "인덱스"이므로, 정렬(rollInitiative/리소트) 직후 그대로 두면
   *   다른 컴배턴트를 가리키며 UI가 뒤로/앞으로 튀는 현상이 생길 수 있다.
   * @param {foundry.documents.Combat} combat
   * @returns {Promise<void>}
   */
  async function attachTurnToNextInitiativeCandidate(combat) {
    if (!combat) return;
    try {
      const { candidates } = computeInitiativeCandidates(combat);
      const nextId = candidates?.[0]?.combatant?.id ? String(candidates[0].combatant.id) : null;
      if (!nextId) {
        // 후보가 없으면 다음은 클린업 프로세스이므로, 턴 마커를 클린업에 붙인다.
        const cleanup = (combat?.combatants ?? []).find(
          (c) => isProcessCombatant(c) && processTypeOf(c) === "cleanup"
        );
        const cleanupId = cleanup?.id ? String(cleanup.id) : "";
        if (cleanupId) {
          const idx = (combat.turns ?? []).findIndex((t) => String(t.id) === cleanupId);
          if (idx >= 0 && combat.turn !== idx) await combat.update({ turn: idx });
        } else {
          if (combat.turn !== null) await combat.update({ turn: null });
        }
        return;
      }
      const idx = (combat.turns ?? []).findIndex((t) => String(t.id) === nextId);
      if (idx >= 0 && combat.turn !== idx) await combat.update({ turn: idx });
    } catch (_e) {
      /* ignore */
    }
  }

  // 이니셔티브 후보 계산에서 포커스는 제외(턴/메인 프로세스 대상 아님)
  // computeInitiativeCandidates는 아래에서 combat.turns 기반으로 후보를 뽑는다.
  async function openInitiativeOverlay(combat) {
    if (!combat || !game.user.isGM) return;
    await resyncInitiativeAll(combat);
    await attachTurnToNextInitiativeCandidate(combat);
    const { candidates } = computeInitiativeCandidates(combat);
    const lang = String(game.i18n?.lang ?? "ko");
    const candidatesSorted = [...candidates].sort((a, b) =>
      String(a.actor?.name ?? a.combatant?.name ?? "").localeCompare(
        String(b.actor?.name ?? b.combatant?.name ?? ""),
        lang
      )
    );

    const OD = window.DX3rdOverlayDialog;
    if (!OD?.wait) return;
    const title = game.i18n.localize("DX3rd.Combat.InitiativeProcess");

    const buttons = [];

    // 후보 버튼(세로)
    for (const row of candidatesSorted) {
      const nm = String(row.actor?.name ?? row.combatant?.name ?? "").trim();
      if (!nm) continue;
      buttons.push({
        label: nm,
        callback: async () => {
          await enterMainProcessForCombatant(combat, row.combatant.id);
          return "picked";
        }
      });
    }

    if (candidates.length) buttons.push({ divider: true });

    // 재확인: 메시지/매크로 재실행 없이 행동치만 재동기화 후 오버레이 재오픈
    buttons.push({
      label: game.i18n.localize("DX3rd.Combat.InitiativeDialogRecheck"),
      callback: async () => {
        await openInitiativeOverlay(combat);
        return "recheck";
      }
    });

    // 후보가 없으면 클린업 버튼만
    if (candidates.length === 0) {
      buttons.unshift({
        label: game.i18n.localize("DX3rd.Combat.CleanupProcess"),
        callback: async () => {
          await enterCleanupProcess(combat);
          return "cleanup";
        }
      });
      buttons.splice(1, 0, { divider: true });
    }

    await OD.wait({ id: "dx3rd-overlay-initiative", title, content: "", width: 320, buttons });
  }

  /**
   * 변이 폭주 살육/파괴 — 메인 프로세스 시작 시 chat-info 한 줄.
   * @param {foundry.documents.Actor | null | undefined} actor
   * @returns {Promise<void>}
   */
  async function postUrgeBerserkMainProcessActorInfo(actor, chatUserId = null) {
    if (!actor || actor.system?.conditions?.berserk?.active !== true) return;
    const raw = String(actor.system?.conditions?.berserk?.type ?? "-").trim().toLowerCase();
    const t = raw || "-";
    if (t !== "slaughter" && t !== "destruction") return;
    if (typeof window.DX3rdInfoChat?.post !== "function") return;

    if (t === "slaughter") {
      const line = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Conditions.UrgeSlaughterMainProcessInfo"));
      await window.DX3rdInfoChat.post(actor, line, { variant: "error", userId: chatUserId });
      return;
    }

    const line = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Conditions.UrgeDestructionMainProcessInfo"));
    await window.DX3rdInfoChat.post(actor, line, { variant: "error", userId: chatUserId });
  }

  /**
   * 일반 상태이상 증오 — 메인 프로세스 시작 시 chat-info 한 줄.
   * SSOT: `actor.system.conditions.hatred` (활성 + `target` 비어 있지 않을 때만).
   * @param {foundry.documents.Actor | null | undefined} actor
   * @returns {Promise<void>}
   */
  async function postHatredMainProcessActorInfo(actor, chatUserId = null) {
    if (!actor || actor.system?.conditions?.hatred?.active !== true) return;
    const targetRaw = String(actor.system?.conditions?.hatred?.target ?? "").trim();
    if (!targetRaw) return;
    if (typeof window.DX3rdInfoChat?.post !== "function") return;
    const line = foundry.utils.escapeHTML(
      game.i18n.format("DX3rd.Conditions.ChatHatredMainProcess", { target: targetRaw })
    );
    await window.DX3rdInfoChat.post(actor, line, { variant: "error", userId: chatUserId });
  }

  /**
   * 영구적 광기 살인충동 — 메인 프로세스 시작 시 chat-info 한 줄.
   * @param {foundry.documents.Actor | null | undefined} actor
   * @returns {Promise<void>}
   */
  async function postMadnessMainProcessActorInfo(actor, chatUserId = null) {
    if (!actor) return;
    const fn = window.DX3rdConditions?.hasMadnessMurderImpulse;
    if (typeof fn !== "function" || !fn(actor)) return;
    if (typeof window.DX3rdInfoChat?.post !== "function") return;
    const line = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Conditions.MadnessMurderImpulseMainProcessInfo"));
    await window.DX3rdInfoChat.post(actor, line, { variant: "error", userId: chatUserId });
  }

  /**
   * 이니셔티브 단계 안내 채팅이 먼저 생성된 뒤에만 확장 HP(afterMainProcess) 큐를 비운다.
   * 소유자별 플러시 규칙(`shouldFlushPendingExtensionHpForActor`) 때문에 GM은 로컬 + 다른 접속 사용자에게 소켓으로 요청한다.
   * @param {Combat} combat
   */
  async function flushPendingExtensionHpAfterInitiativeChat(combat) {
    if (!combat?.id) return;
    const combatId = String(combat.id);

    const runFlush = async () => {
      const c = game.combats?.get(combatId) ?? combat;
      if (!c?.started) return;
      if (fget(c, "phase", "") !== "initiative") return;
      try {
        if (typeof window.DX3rdExtensionHpDamage?.flushPendingAfterMainProcessHpDamage === "function") {
          await window.DX3rdExtensionHpDamage.flushPendingAfterMainProcessHpDamage(c);
        }
      } catch (e) {
        console.warn("dx3rd-fvtt | flush pending extension HP damage (after initiative chat) failed", e);
      }
    };

    await runFlush();

    // 할당 유저가 처리해야 하는 액터가 있으면 그 executor에게만 flush 요청한다.
    // unassigned 액터는 실행 GM이 위 runFlush에서 직접 처리하므로 다른 GM에게 브로드캐스트하지 않는다.
    const recipientSet = new Set();
    const resolveExecutor = window.DX3rdAuthority?.getActorMutationExecutorId;
    if (typeof resolveExecutor === "function") {
      for (const actor of game.actors ?? []) {
        const pending = actor?.getFlag?.(FLAG_SCOPE, "pendingExtensionHpDamageAfterMain");
        if (!Array.isArray(pending) || !pending.length) continue;
        const id = String(resolveExecutor(actor, { initiatorUserId: game.userId }) ?? "");
        if (id && id !== String(game.userId)) recipientSet.add(id);
      }
    }
    const recipients = [...recipientSet];
    if (recipients.length && game.socket?.emit) {
      game.socket.emit(`system.${SYSTEM_ID}`, {
        action: SOCKET_ACTION_FLUSH_PENDING_EXT_HP_AFTER_MAIN,
        recipientIds: recipients,
        payload: { combatId }
      });
    }
  }

  async function enterInitiativeProcess(combat) {
    if (!combat) return;
    // 이니셔티브 확인 UI는 GM만 연다. 플레이어가 트리거한 경우 GM에게 요청만 보낸다.
    if (!game.user.isGM) {
      const gm = getActiveGmUser();
      if (gm?.id) {
        game.socket?.emit?.(`system.${SYSTEM_ID}`, {
          action: SOCKET_ACTION_OPEN_INITIATIVE,
          recipientIds: [gm.id],
          payload: { combatId: combat.id }
        });
      }
      return;
    }
    // 직전 Main의 미완료 transient batch는 Initiative epoch를 넘기지 않는다.
    clearMainScopedTransientState(combat);
    const initiativeEpoch = Math.max(0, Math.trunc(Number(fget(combat, "initiativeEpoch", 0)) || 0)) + 1;
    await fset(combat, "initiativeEpoch", initiativeEpoch);
    await fset(combat, "phase", "initiative");
    await executeMacrosByPrefix("INIT-MACROS");
    await postSystemProcessMessage("DX3rd.Combat.InitiativeProcess");
    await flushPendingExtensionHpAfterInitiativeChat(combat);
    await openInitiativeOverlay(combat);
  }

  async function enterMainProcessForCombatant(combat, combatantId) {
    const c = combat?.combatants?.get?.(combatantId) ?? combat?.combatants?.find?.((x) => x.id === combatantId);
    if (!c || isProcessCombatant(c)) return;
    const actor = c.actor;
    if (!actor) return;

    await fset(combat, "phase", "main");
    await fset(combat, "activeMainCombatantId", c.id);
    const idx = (combat.turns ?? []).findIndex((t) => t.id === c.id);
    if (idx >= 0) await combat.update({ turn: idx });

    await executeMacrosByPrefix("MAIN-MACROS");

    // 메인 프로세스 시작 애니메이션(모든 유저) — GM이 브로드캐스트
    try {
      const payload = { imgSrc: actor?.img ?? "", actorName: actor?.name ?? "" };
      if (typeof window.DX3rdCombatTurnAnim?.show === "function") {
        window.DX3rdCombatTurnAnim.show(payload);
      }
      if (game.user?.isGM) {
        game.socket?.emit?.(`system.${SYSTEM_ID}`, {
          action: SOCKET_ACTION_SHOW_TURN_ANIM,
          recipientIds: (game.users ?? []).filter((u) => u.active).map((u) => u.id),
          payload
        });
      }
    } catch (_e) {
      /* ignore */
    }

    // 메인 프로세스 메시지: 할당된 캐릭터(User.character)의 유저 우선, 없으면 GM. 토큰 무시, 액터 포트레잇 사용.
    const user = getMainProcessChatUser(actor);
    const content = `<div class="dx3rd-combat-msg">${foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Combat.MainProcess"))}</div>`;
    await ChatMessage.create({
      author: user?.id ?? game.userId,
      speaker: speakerForActorOnly(actor),
      content
    });

    const mainProcessChatUserId = user?.id ?? game.userId;
    await postUrgeBerserkMainProcessActorInfo(actor, mainProcessChatUserId);
    await postHatredMainProcessActorInfo(actor, mainProcessChatUserId);
    await postMadnessMainProcessActorInfo(actor, mainProcessChatUserId);
  }

  async function promptEndOrDelayFromNextTurn(combat) {
    if (!combat) return;
    const activeId = fget(combat, "activeMainCombatantId", null);
    if (!activeId) return;
    const c = combat.combatants?.get?.(activeId);
    const actor = c?.actor;
    if (!actor) return;

    // Next Turn은 보통 GM이 누르지만, 오너도 누를 수 있으므로 최소 권한 체크는 유지한다.
    if (!game.user.isGM && !actor.isOwner) return;

    const delayActive = actor.system?.conditions?.actionDelay?.active === true;
    const OD = window.DX3rdOverlayDialog;
    if (!OD?.wait) return;
    const title = game.i18n.localize("DX3rd.Combat.NextTurnDialogTitle");
    const buttons = [{ label: game.i18n.localize("DX3rd.Combat.ActionEnd"), value: "end" }];
    if (!delayActive) {
      buttons.push({
        label: game.i18n.localize("DX3rd.Combat.ActionDelay"),
        value: "delay"
      });
    }
    const picked = await OD.wait({ id: "dx3rd-overlay-nextturn", title, content: "", width: 320, buttons });
    if (picked === "end" || picked === "delay") {
      await endOrDelayMainProcess(combat, activeId, picked);
    }
  }

  async function endOrDelayMainProcess(combat, combatantId, action) {
    if (!combat) return;
    const c = combat.combatants?.get?.(combatantId);
    if (!c || isProcessCombatant(c)) return;
    const actor = c.actor;
    if (!actor) return;

    // 권한: GM 또는 오너만
    if (!game.user.isGM && !actor.isOwner) return;

    if (action === "delay") {
      if (actor.system?.conditions?.actionDelay?.active === true) return;
      const actors = uniqueActorsFromCombatants(combat);
      const delayCount = [...actors.values()].filter((a) => a.system?.conditions?.actionDelay?.active === true).length;
      await actor.update({
        "system.conditions.actionDelay.active": true,
        "system.conditions.actionDelay.value": delayCount + 1
      });
    } else {
      // action === "end"
      const conds = actor.system?.conditions ?? {};
      const ea = conds.extraAction;
      const eaActive = !!ea?.active;
      const eaValue = Math.trunc(Number(ea?.value) || 0);
      const eaMax = Math.trunc(Number(ea?.max) || 0);

      /** @type {Record<string, unknown>} */
      const patch = { "system.conditions.actionEnd.active": true };

      // 행동 종료 순번(행동 대기와 동일하게 n번째 종료인지 기록)
      // - 추가 턴을 받는 경우(actionEnd=false)에는 기록하지 않는다.
      try {
        const actors = uniqueActorsFromCombatants(combat);
        const endedCount = [...actors.values()].filter((a) => a.system?.conditions?.actionEnd?.active === true).length;
        patch["system.conditions.actionEnd.value"] = endedCount + 1;
      } catch (_e) {
        patch["system.conditions.actionEnd.value"] = null;
      }

      // 주의: extraAction 블록은 value만 단독/부분 업데이트되면 정규화로 체크가 풀릴 수 있다.
      // 행동 종료(추가 턴 미부여)에서도 active/max/value를 함께 payload에 싣는다.
      if (eaActive) {
        const maxN = Number(ea?.max) === 2 ? 2 : 1;
        const valueN = Math.min(Math.max(0, eaValue), maxN);
        patch["system.conditions.extraAction.active"] = true;
        patch["system.conditions.extraAction.max"] = maxN;
        patch["system.conditions.extraAction.value"] = valueN;
      }

      // 추가 행동: value < max면 value+1 후 actionEnd를 false로 되돌림(추가 턴 부여)
      if (eaActive && eaValue < eaMax) {
        patch["system.conditions.actionEnd.active"] = false;
        patch["system.conditions.actionEnd.value"] = null;
        const maxN = Number(ea?.max) === 2 ? 2 : 1;
        const nextValue = Math.min(Math.max(0, eaValue + 1), maxN);
        patch["system.conditions.extraAction.active"] = true;
        patch["system.conditions.extraAction.max"] = maxN;
        patch["system.conditions.extraAction.value"] = nextValue;
      }

      await actor.update(patch);
    }

    // 플레이어(오너)는 액터 업데이트까지만 하고, 전투 문서(Combat) 갱신/이니셔티브 진입은 GM이 처리한다.
    if (!game.user.isGM) {
      const gm = getActiveGmUser();
      if (gm?.id) {
        game.socket?.emit?.(`system.${SYSTEM_ID}`, {
          action: SOCKET_ACTION_FINALIZE_MAIN,
          recipientIds: [gm.id],
          payload: { combatId: combat.id, combatantId: String(combatantId) }
        });
      }
      return;
    }

    await runAfterMainForActor(actor);

    // 메인 종료 처리 후: 하이라이트 해제 → 이니셔티브로 복귀 (GM만)
    await fset(combat, "activeMainCombatantId", null);
    await combat.update({ turn: null });
    await enterInitiativeProcess(combat);
  }

  class DX3rdCombat extends Combat {
    async startCombat() {
      // 재사용/비정상 종료로 남은 같은 Combat의 transient state를 시작 전에 방어적으로 정리한다.
      // Round Start 예약(summonCombatantNextRoundQueue)은 전투 전 생성된 정상 예약일 수 있으므로 지우지 않는다.
      clearCombatScopedTransientState(this);
      if (game.user?.isGM) {
        await window.DX3rdExtensionHpDamage?.clearPendingAfterMainProcessHpDamageForCombat?.(this);
      }
      await ensureProcessCombatants(this);
      // 포커스 컴배턴트는 전투에 1명만 허용
      const focusCs = (this.combatants ?? []).filter((c) => isFocusCombatant(c));
      if (focusCs.length > 1) {
        ui.notifications?.error?.(game.i18n.localize("DX3rd.Focus.Combat.MultiFocusPreventStart"));
        return this;
      }
      // 포커스는 이니셔티브/턴을 갖지 않음(숨김 + initiative 제거)
      if (focusCs.length === 1 && game.user?.isGM) {
        try {
          await this.updateEmbeddedDocuments(
            "Combatant",
            focusCs.map((c) => ({ _id: c.id, initiative: null, hidden: true }))
          );
        } catch (_e) {
          /* ignore */
        }
      }
      const result = await super.startCombat();
      if (game.user.isGM) {
        // 전투 시작 시 즉시 셋업 프로세스 진입 처리
        await ensureRoundSetupInitializedOnce(this);
        await postSystemProcessMessage("DX3rd.Combat.Start");
        await ensureRoundAndSetupMessagesOnce(this);
        await executeMacrosByPrefix("COMBAT-START-MACROS");
      }
      return result;
    }

    async startRound() {
      await ensureProcessCombatants(this);
      const result = await super.startRound();
      if (!game.user.isGM) return result;
      await ensureRoundSetupInitializedOnce(this);
      await ensureRoundAndSetupMessagesOnce(this);

      // 셋업 단계는 GM이 완료 버튼으로 이니셔티브 진입(트래커에서 제공)
      return result;
    }

    async nextRound() {
      const result = await super.nextRound();
      // 코어가 startRound를 우회하는 케이스 방어: 초기화/메시지 누락 시 보강(중복 방지 플래그)
      await ensureRoundSetupInitializedOnce(this);
      await ensureRoundAndSetupMessagesOnce(this);
      return result;
    }

    async endCombat() {
      const wasActive = !!this.active;
      const wasStarted = !!this.started;
      const focusActor = focusActorFromCombat(this);
      if (focusActor) _combatEndFocusActor.set(this, focusActor);
      const result = await super.endCombat();
      // 코어 End Encounter 확인에서 "No"를 누르면 실제 종료가 되지 않으므로 후처리를 건너뛴다.
      // (super.endCombat가 truthy 값을 돌려도 active/활성 전투가 유지될 수 있다.)
      const stillActive = !!this.active;
      const stillCurrent = String(game.combat?.id ?? "") === String(this.id ?? "");
      const didEnd = wasActive && (!stillActive || !stillCurrent) && (wasStarted || !stillActive);
      if (!didEnd) return result;

      // deleteCombat Hook fallback과 동일한 Promise를 기다린 뒤 End 메시지/매크로를 실행한다.
      await ensureCombatEndFinalized(this, { initiatorUserId: game.userId, focusActor });
      if (game.user.isGM) {
        await postSystemProcessMessage("DX3rd.Combat.End");
        await executeMacrosByPrefix("COMBAT-END-MACROS");
      }
      return result;
    }

    async rollInitiative(ids, _options = {}) {
      const list = Array.isArray(ids) ? ids : [ids];
      /** @type {Record<string, unknown>[]} */
      const updates = [];

      for (const id of list) {
        const c = this.combatants.get(id);
        if (!c) continue;
        // 포커스는 이니셔티브를 가지지 않는다.
        if (isFocusCombatant(c)) {
          updates.push({ _id: id, initiative: null });
          continue;
        }
        if (isProcessCombatant(c)) {
          const t = processTypeOf(c);
          const init = t === "setup" ? 9999 : t === "cleanup" ? -9999 : 0;
          updates.push({ _id: id, initiative: init });
          continue;
        }
        const init = Math.trunc(Number(c.actor?.system?.attributes?.init?.value) || 0);
        updates.push({ _id: id, initiative: init });
      }

      if (updates.length) await this.updateEmbeddedDocuments("Combatant", updates);
      return this;
    }

    _sortCombatants(a, b) {
      const aIsSetup = isProcessCombatant(a) && processTypeOf(a) === "setup";
      const bIsSetup = isProcessCombatant(b) && processTypeOf(b) === "setup";
      if (aIsSetup !== bIsSetup) return aIsSetup ? -1 : 1;

      const aIsCleanup = isProcessCombatant(a) && processTypeOf(a) === "cleanup";
      const bIsCleanup = isProcessCombatant(b) && processTypeOf(b) === "cleanup";
      if (aIsCleanup !== bIsCleanup) return aIsCleanup ? 1 : -1;

      const aConds = a.actor?.system?.conditions ?? {};
      const bConds = b.actor?.system?.conditions ?? {};

      const aDefeated = aConds.defeated?.active === true;
      const bDefeated = bConds.defeated?.active === true;

      const aEnded = aConds.actionEnd?.active === true;
      const bEnded = bConds.actionEnd?.active === true;

      const aDelayed = aConds.actionDelay?.active === true;
      const bDelayed = bConds.actionDelay?.active === true;

      // 우선순위(요청 반영)
      // - 셋업(최우선) / 클린업(최하단)은 위에서 처리
      // - 행동 종료(먼저 된 쪽부터)
      // - 행동 종료 X + 행동 대기 X (행동치 높은 순)
      // - 행동 대기(대기 순서)
      // - 전투불능(마지막 근처로 내림)
      const group = (ended, delayed, defeated) => {
        if (ended) return 1;
        if (!delayed && !defeated) return 2;
        if (delayed && !defeated) return 3;
        return 4;
      };

      const ga = group(aEnded, aDelayed, aDefeated);
      const gb = group(bEnded, bDelayed, bDefeated);
      if (ga !== gb) return ga - gb;

      // 행동 종료: actionEnd.value 오름차순(=먼저 종료)
      if (ga === 1) {
        const va = Math.trunc(Number(aConds.actionEnd?.value) || 0);
        const vb = Math.trunc(Number(bConds.actionEnd?.value) || 0);
        const fa = va > 0 ? va : Number.POSITIVE_INFINITY;
        const fb = vb > 0 ? vb : Number.POSITIVE_INFINITY;
        if (fa !== fb) return fa - fb;
      }

      // 행동 대기: actionDelay.value 오름차순(=먼저 대기)
      if (ga === 3) {
        const va = parseDelayValue(aConds.actionDelay?.value);
        const vb = parseDelayValue(bConds.actionDelay?.value);
        const fa = va ?? Number.POSITIVE_INFINITY;
        const fb = vb ?? Number.POSITIVE_INFINITY;
        if (fa !== fb) return fa - fb;
      }

      // 일반: 행동치 내림차순
      if (ga === 2) {
        const ia = Number.isFinite(Number(a.initiative)) ? Number(a.initiative) : -Infinity;
        const ib = Number.isFinite(Number(b.initiative)) ? Number(b.initiative) : -Infinity;
        if (ia !== ib) return ib - ia;

        // 행동치 동점: 캐릭터 → NPC 우선
        const aActor = a.actor;
        const bActor = b.actor;
        const aPri = aActor?.type === "character" ? 0 : aActor ? 1 : 2;
        const bPri = bActor?.type === "character" ? 0 : bActor ? 1 : 2;
        if (aPri !== bPri) return aPri - bPri;
      }

      // 그 외 동점: 이름 오름차순
      return (a.name ?? "").localeCompare(b.name ?? "", String(game.i18n?.lang ?? "ko"));
    }

    async nextTurn() {
      // 자동 진행은 사용하지 않는다. nextTurn 입력을 이니셔티브 트리거로 사용한다.
      const phase = fget(this, "phase", "");
      const activeId = fget(this, "activeMainCombatantId", null);
      if (phase === "main" && activeId) {
        await promptEndOrDelayFromNextTurn(this);
        return this;
      }
      const cur = this.combatant;
      const isCleanupTurn = isProcessCombatant(cur) && processTypeOf(cur) === "cleanup";
      if (phase === "cleanup" || isCleanupTurn) {
        if (game.user.isGM) {
          const OD = window.DX3rdOverlayDialog;
          if (OD?.wait) {
            const title = game.i18n.localize("DX3rd.Combat.CleanupNextRoundConfirmTitle");
            const choice = await OD.wait({
              id: "dx3rd-overlay-cleanup-next-round",
              title,
              content: "",
              width: 320,
              buttons: [
                {
                  label: game.i18n.localize("DX3rd.Combat.NextRound"),
                  callback: async () => "next"
                },
                { divider: true },
                {
                  label: game.i18n.localize("Basic.Cancel"),
                  callback: async () => "cancel"
                }
              ]
            });
            if (choice === "next") await this.nextRound();
          } else {
            await this.nextRound();
          }
        } else {
          // 클린업 처리(다음 라운드 진입 포함)는 GM 단독 실행만 허용(중복 적용 방지)
          ui.notifications?.warn?.(game.i18n.localize("DX3rd.DisableHooks.WarnGMOnly"));
        }
        return this;
      }
      if (game.user.isGM) await enterInitiativeProcess(this);
      return this;
    }

    async previousTurn() {
      // Previous Turn: 이니셔티브 재실행(=재동기화 + INIT 매크로 + 프로세스 메시지 + 오버레이)
      if (game.user.isGM) await enterInitiativeProcess(this);
      return this;
    }
  }

  class DX3rdCombatant extends Combatant {}

  const BaseCombatTracker = foundry?.applications?.sidebar?.tabs?.CombatTracker;
  class DX3rdCombatTracker extends BaseCombatTracker {
    async _prepareContext(options = {}) {
      const context = await super._prepareContext(options);
      const combat = this.viewed;
      const phase = fget(combat, "phase", "");
      const activeMainCombatantId = fget(combat, "activeMainCombatantId", null);
      context.dx3rd = { phase, activeMainCombatantId };
      return context;
    }

    async _onRender(context, options) {
      await super._onRender(context, options);
      const html = $(this.element);
      const combat = this.viewed;
      if (!combat) return;

      // 행동 종료 순번 표기 (예: "1", "2", ...)
      // - 정렬 기준으로도 사용되므로, UI에도 가볍게 표시한다.
      try {
        html.find("li.combatant").each((_i, el) => {
          const li = $(el);
          const id = li.data("combatantId");
          if (!id) return;
          const c = combat.combatants?.get?.(String(id));
          const actor = c?.actor;
          const conds = actor?.system?.conditions;
          const ended = conds?.actionEnd?.active === true;
          const n = Math.trunc(Number(conds?.actionEnd?.value) || 0);
          li.find(".dx3rd-combat__ended-order").remove();
          if (!ended || !(n > 0)) return;

          const badge = $(`<span class="dx3rd-combat__ended-order">${foundry.utils.escapeHTML(String(n))}</span>`);
          const nameEl = li.find(".combatant-name");
          if (nameEl.length) nameEl.append(badge);
          else li.append(badge);
        });
      } catch (_e) {
        // ignore
      }

      // 셋업 완료 버튼(헤더)
      const header = html.find(".combat-tracker-header");
      if (header.length) {
        const phase = fget(combat, "phase", "");
        if (phase === "setup" && game.user.isGM) {
          const btn = $(`<button type="button" class="dx3rd-combat__btn dx3rd-combat__btn--setup">${foundry.utils.escapeHTML(
            game.i18n.localize("DX3rd.Combat.SetupDone")
          )}</button>`);
          btn.on("click", async () => {
            await enterInitiativeProcess(combat);
          });
          header.find(".dx3rd-combat__btn--setup").remove();
          header.append(btn);
        } else {
          header.find(".dx3rd-combat__btn--setup").remove();
        }
      }

      // 메인 프로세스 중인 컴배턴트 행에 행동 종료/대기 버튼
      const activeId = fget(combat, "activeMainCombatantId", null);
      if (!activeId) return;

      const li = html.find(`li.combatant[data-combatant-id="${activeId}"]`);
      if (!li.length) return;

      const c = combat.combatants?.get?.(activeId);
      const actor = c?.actor;
      const canControl = Boolean(actor && (game.user.isGM || actor.isOwner));
      if (!canControl) return;

      const controls = li.find(".combatant-controls");
      if (!controls.length) return;

      if (!li.find(".dx3rd-combat__end").length) {
        const endBtn = $(
          `<a class="dx3rd-combat__end" title="${foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Combat.ActionEnd"))}"><i class="fas fa-flag-checkered"></i></a>`
        );
        endBtn.on("click", async (ev) => {
          ev.preventDefault();
          await endOrDelayMainProcess(combat, activeId, "end");
        });
        controls.prepend(endBtn);
      }

      const delayActive = actor?.system?.conditions?.actionDelay?.active === true;
      if (!delayActive && !li.find(".dx3rd-combat__delay").length) {
        const delayBtn = $(
          `<a class="dx3rd-combat__delay" title="${foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Combat.ActionDelay"))}"><i class="fas fa-hourglass-half"></i></a>`
        );
        delayBtn.on("click", async (ev) => {
          ev.preventDefault();
          await endOrDelayMainProcess(combat, activeId, "delay");
        });
        controls.prepend(delayBtn);
      }
    }
  }

  Hooks.once("init", () => {
    CONFIG.Combat.documentClass = DX3rdCombat;
    CONFIG.Combatant.documentClass = DX3rdCombatant;
    CONFIG.ui.combat = DX3rdCombatTracker;
    window.DX3rdCombat = DX3rdCombat;
    window.DX3rdCombatant = DX3rdCombatant;
    window.DX3rdCombatTracker = DX3rdCombatTracker;
    window.DX3rdSummonCombat = { applyAfterSummon };

    // 플레이어가 이니셔티브를 트리거한 경우, GM 클라이언트에서만 오버레이를 연다.
    game.socket?.on?.(`system.${SYSTEM_ID}`, (data) => {
      try {
        if (!data) return;
        const ids = data.recipientIds;
        if (!Array.isArray(ids) || !ids.includes(game.user.id)) return;
        const payload = data.payload;
        if (data.action === SOCKET_ACTION_SHOW_TURN_ANIM) {
          if (typeof window.DX3rdCombatTurnAnim?.show === "function" && payload && typeof payload === "object") {
            window.DX3rdCombatTurnAnim.show(payload);
          }
          return;
        }
        if (data.action !== SOCKET_ACTION_OPEN_INITIATIVE) return;
        if (!game.user.isGM) return;
        const combatId = String(payload?.combatId ?? "").trim();
        const combat = combatId ? game.combats?.get?.(combatId) ?? null : game.combat ?? null;
        if (combat) void openInitiativeOverlay(combat);
        return;
      } catch (_e) {
        /* ignore */
      }
    });

    // 이니셔티브 안내 채팅 이후 GM이 보낸 플러시 요청 — 플레이어 측 소유 액터 큐 처리
    game.socket?.on?.(`system.${SYSTEM_ID}`, (data) => {
      try {
        if (!data || data.action !== SOCKET_ACTION_FLUSH_PENDING_EXT_HP_AFTER_MAIN) return;
        const ids = data.recipientIds;
        if (!Array.isArray(ids) || !ids.includes(game.user.id)) return;
        const combatId = String(data.payload?.combatId ?? "").trim();
        void (async () => {
          const combat = combatId ? game.combats?.get(combatId) ?? null : game.combat ?? null;
          if (!combat?.started) return;
          if (fget(combat, "phase", "") !== "initiative") return;
          if (typeof window.DX3rdExtensionHpDamage?.flushPendingAfterMainProcessHpDamage === "function") {
            await window.DX3rdExtensionHpDamage.flushPendingAfterMainProcessHpDamage(combat);
          }
        })();
      } catch (_e) {
        /* ignore */
      }
    });

    // 플레이어가 메인 종료/대기를 확정한 뒤, GM이 전투 문서 갱신 및 이니셔티브를 진행한다.
    game.socket?.on?.(`system.${SYSTEM_ID}`, (data) => {
      try {
        if (!data) return;
        const ids = data.recipientIds;
        if (!Array.isArray(ids) || !ids.includes(game.user.id)) return;
        if (data.action !== SOCKET_ACTION_FINALIZE_MAIN) return;
        if (!game.user.isGM) return;
        const payload = data.payload ?? {};
        const combatId = String(payload?.combatId ?? "").trim();
        const combat = combatId ? game.combats?.get?.(combatId) ?? null : game.combat ?? null;
        if (!combat) return;
        const cid = String(payload?.combatantId ?? "").trim();
        const c = cid ? combat.combatants?.get?.(cid) ?? null : null;
        const actor = c?.actor ?? null;
        void (async () => {
          if (actor) await runAfterMainForActor(actor);
          await fset(combat, "activeMainCombatantId", null);
          await combat.update({ turn: null });
          await enterInitiativeProcess(combat);
        })();
      } catch (_e) {
        /* ignore */
      }
    });
  });

  Hooks.on("createCombat", async (combat, _options, userId) => {
    const initiatorId = userId ?? "";
    if (window.DX3rdAuthority?.isCurrentGmTaskExecutor?.(initiatorId) !== true) return;
    await ensureProcessCombatants(combat);
  });

  Hooks.on("deleteCombat", (combat, _options, userId) => {
    // 로컬 transient Map은 각 클라이언트가 즉시 정리한다.
    clearCombatScopedTransientState(combat);

    // 직접 삭제/외부 모듈 삭제의 fallback. 정상 endCombat()은 같은 Promise를 await한다.
    const initiatorId = userId ?? "";
    if (window.DX3rdAuthority?.isCurrentGmTaskExecutor?.(initiatorId) !== true) return;
    void ensureCombatEndFinalized(combat, { initiatorUserId: initiatorId });
  });

  // init.value가 전투 중 유동적으로 바뀌는 규칙 대응: 변화 감지 시 해당 컴배턴트 initiative를 즉시 갱신
  Hooks.on("updateActor", async (actor, changes, _options, userId) => {
    try {
      const combat = game.combat;
      if (!combat || !combat.started) return;
      if (!actor?.id) return;

      // 행동 대기/종료/전투불능 등의 조건 변화는 Combatant 정렬에 직접 영향.
      // 코어는 이 경우 initiative 재굴림이 없으므로, turns 정렬을 즉시 갱신해 UI 혼란을 줄인다.
      const changedDelay = foundry.utils.getProperty(changes, "system.conditions.actionDelay.active") !== undefined ||
        foundry.utils.getProperty(changes, "system.conditions.actionDelay.value") !== undefined;
      const changedEnd = foundry.utils.getProperty(changes, "system.conditions.actionEnd.active") !== undefined ||
        foundry.utils.getProperty(changes, "system.conditions.actionEnd.value") !== undefined;
      const changedDefeated = foundry.utils.getProperty(changes, "system.conditions.defeated.active") !== undefined;
      if (changedDelay || changedEnd || changedDefeated) {
        try {
          // setupTurns는 내부적으로 _sortCombatants를 적용해 combat.turns를 재구성한다.
          if (typeof combat.setupTurns === "function") combat.setupTurns();
          if (ui?.combat && typeof ui.combat.render === "function") ui.combat.render();
        } catch (_e2) {
          /* ignore */
        }
      }

      const initiatorId = userId ?? "";
      if (window.DX3rdAuthority?.isCurrentGmTaskExecutor?.(initiatorId) !== true) return;

      const nextInit = foundry.utils.getProperty(changes, "system.attributes.init.value");
      if (nextInit === undefined) return;

      /** @type {string[]} */
      const ids = [];
      for (const c of combat.combatants ?? []) {
        if (isProcessCombatant(c)) continue;
        if (c.actor?.id === actor.id) ids.push(c.id);
      }
      if (!ids.length) return;

      await combat.rollInitiative(ids);

      // 메인 프로세스 중 "현재 메인을 진행 중인 액터"의 행동치가 변해도,
      // 턴 마커가 다른 컴배턴트로 튀지 않도록 activeMainCombatantId에 재부착한다.
      const phase = fget(combat, "phase", "");
      const activeId = fget(combat, "activeMainCombatantId", null);
      if (phase === "main" && activeId) {
        const idx = (combat.turns ?? []).findIndex((t) => String(t.id) === String(activeId));
        if (idx >= 0 && combat.turn !== idx) await combat.update({ turn: idx });
      } else if (phase === "initiative") {
        await attachTurnToNextInitiativeCandidate(combat);
      }
    } catch (_e) {
      /* ignore */
    }
  });

  window.DX3rdCombatLifecycle = {
    ensureCombatEndFinalized,
    ensureSummonQueueProcessed
  };

  // 라운드 변경 직전 값(씬/동기화 경로에서 `changed.round`가 비는 경우 감지용)
  Hooks.on("preUpdateCombat", (doc) => {
    try {
      if (doc?.id) _combatPreUpdateRound.set(doc.id, doc.round);
    } catch (_e) {
      /* ignore */
    }
  });

  // 술식 소환(신속 off): `addAtRound`에 도착한 토큰을 컴배턴트로 올림(한 클라이언트만 처리)
  Hooks.on("updateCombat", (combat, changed, _options, userId) => {
    try {
      const initiatorId = userId ?? "";
      if (window.DX3rdAuthority?.isCurrentGmTaskExecutor?.(initiatorId) !== true) return;

      const prevR = _combatPreUpdateRound.has(combat.id) ? _combatPreUpdateRound.get(combat.id) : undefined;
      _combatPreUpdateRound.delete(combat.id);

      const newR = combat.round;
      const hasRoundInChanged = !!(changed && Object.prototype.hasOwnProperty.call(changed, "round"));
      const valueRoundChanged = prevR !== undefined && Number(prevR) !== Number(newR);
      const roundChanged = hasRoundInChanged || valueRoundChanged;

      if (!roundChanged) return;
      void ensureSummonQueueProcessed(combat);
    } catch (e) {
      console.error("dx3rd-fvtt | queue summon Round Start processing failed", e);
    }
  });
})();

