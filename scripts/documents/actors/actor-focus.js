/* global CONFIG, Hooks, foundry, game */

/**
 * 포커스(`type: "focus"`) 액터 — 진행도 이벤트·종료 판정·`ensureFocusSystemDefaults`·기본 아이콘.
 *
 * **진행 값의 권위**: `updateActor` 훅·`focusProgressValueForEvents` 기준이 이벤트/종료 처리의 단일 출발점이다.
 * 시트(`actor-sheet-focus.js`)의 `_prepareContext`는 표시용으로 같은 규칙을 반복하지만,
 * 규칙 변경 시 **반드시 본 파일과 시트 주석을 함께** 맞출 것.
 */

(function () {
  const SYSTEM_ID = "dx3rd-fvtt";
  /** @type {Set<string>} */
  const _dx3rdFocusEventTriggerInFlight = new Set();
  /** 실행 중 들어온 진행도 중 가장 높은 값을 보존한다. @type {Map<string, number>} */
  const _dx3rdFocusEventTriggerPendingMax = new Map();
  /** @type {Set<string>} */
  const _dx3rdFocusEndTriggerInFlight = new Set();
  /** 종료 판정 실행 중 들어온 후속 요청을 완료 직후 재검사하기 위한 marker. @type {Set<string>} */
  const _dx3rdFocusEndTriggerPending = new Set();

  function focusProgressValueForEvents(actor) {
    const f = actor?.system?.focus ?? {};
    const p = f?.progress ?? {};
    const mode = String(p?.mode ?? "single").trim();
    if (mode === "duel") {
      const d = p?.duel ?? {};
      const pv = Math.max(0, Math.trunc(Number(d?.playerValue) || 0));
      const ev = Math.max(0, Math.trunc(Number(d?.enemyValue) || 0));
      return Math.max(pv, ev);
    }
    return Math.max(0, Math.trunc(Number(p?.value) || 0));
  }

  async function dx3rdTriggerFocusEventsForProgress(actor, progressValue) {
    if (!actor) return;
    if (!game.user?.isGM) return;
    const aid = String(actor.id ?? "");
    if (!aid) return;
    const requestedProgress = Math.max(0, Math.trunc(Number(progressValue) || 0));
    if (_dx3rdFocusEventTriggerInFlight.has(aid)) {
      const prev = _dx3rdFocusEventTriggerPendingMax.get(aid);
      _dx3rdFocusEventTriggerPendingMax.set(aid, prev === undefined ? requestedProgress : Math.max(prev, requestedProgress));
      return;
    }
    _dx3rdFocusEventTriggerInFlight.add(aid);
    try {
      const f = actor.system?.focus ?? {};
      const entries = Array.isArray(f?.events?.table?.entries) ? f.events.table.entries : [];
      if (!entries.length) return;
      const fired = new Set(Array.isArray(f?.events?.fired) ? f.events.fired : []);
      const eligible = entries
        .filter((e) => e && typeof e === "object")
        .filter((e) => Math.trunc(Number(e.triggerAt) || 0) <= requestedProgress)
        .filter((e) => e.id && !fired.has(e.id))
        .sort((a, b) => Math.trunc(Number(a.triggerAt) || 0) - Math.trunc(Number(b.triggerAt) || 0));
      if (!eligible.length) return;

      /** @type {Record<string, unknown>} */
      const updates = {};
      const nextFired = Array.from(fired);

      const patchString = (s) => {
        const t = String(s ?? "").trim();
        return !t || t === "-" ? null : t;
      };

      for (const e of eligible) {
        nextFired.push(e.id);
        const p = e.patch ?? {};
        const sk = patchString(p.skillKey);
        const df = patchString(p.difficulty);
        const ma = p.maxAttainment;
        if (sk !== null) updates["system.focus.check.skillKey"] = sk;
        if (df !== null) updates["system.focus.check.difficulty"] = df;
        if (ma !== null && ma !== undefined && ma !== "-") {
          const n = Number(ma);
          if (Number.isFinite(n)) updates["system.focus.check.maxAttainment"] = Math.max(0, Math.trunc(n));
        }
      }
      updates["system.focus.events.fired"] = nextFired;
      await actor.update(updates);

      // 이벤트 메시지 출력(챗 인포, GM 스피커/토큰 무시) — 매크로 실행보다 먼저
      try {
        const info = window.DX3rdInfoChat;
        if (typeof info?.post === "function") {
          for (const e of eligible) {
            const at = Math.max(0, Math.trunc(Number(e.triggerAt) || 0));
            const text = String(e.text ?? "").trim();
            const head = foundry.utils.escapeHTML(
              game.i18n.format("DX3rd.Focus.Combat.EventChatHeadFormat", { n: at })
            );
            const body = foundry.utils.escapeHTML(text);
            await info.post(null, `${head}\n${body}`, { gm: true });
          }
        }
      } catch (_e) {
        /* ignore */
      }

      // 매크로 실행(타이밍 무시): `[이름]` / id 토큰 지원 (메시지 출력 다음)
      const im = window.DX3rdItemMacros;
      for (const e of eligible) {
        const raw = patchString(e.macroRef);
        if (!raw) continue;
        const tokens = typeof im?.parseItemMacroField === "function" ? im.parseItemMacroField(raw) : [raw];
        for (const ref of tokens) {
          try {
            const macro = typeof im?.resolveMacroByRef === "function" ? im.resolveMacroByRef(ref) : game?.macros?.getName?.(ref);
            if (!macro || typeof macro.execute !== "function") continue;
            await macro.execute({ actor });
          } catch (_e) {
            /* ignore */
          }
        }
      }
    } finally {
      const pendingProgress = _dx3rdFocusEventTriggerPendingMax.get(aid);
      _dx3rdFocusEventTriggerPendingMax.delete(aid);
      _dx3rdFocusEventTriggerInFlight.delete(aid);
      if (pendingProgress !== undefined) {
        void dx3rdTriggerFocusEventsForProgress(actor, pendingProgress);
      }
    }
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

  async function dx3rdEndFocusByGoalIfNeeded(actor) {
    if (!actor || actor.type !== "focus") return;
    if (!game.user?.isGM) return;
    const aid = String(actor.id ?? "");
    if (!aid) return;

    const state = String(actor.system?.focus?.state ?? "").trim();
    if (state === "ended") return;

    const snap = focusProgressSnapshot(actor);
    const max = Math.max(1, snap.max);
    let reached = false;
    if (snap.mode === "duel") {
      reached = snap.playerValue >= max || snap.enemyValue >= max;
    } else {
      reached = snap.value >= max;
    }
    if (!reached) return;

    if (_dx3rdFocusEndTriggerInFlight.has(aid)) {
      _dx3rdFocusEndTriggerPending.add(aid);
      return;
    }
    _dx3rdFocusEndTriggerInFlight.add(aid);
    try {
      await actor.update({ "system.focus.state": "ended" });

      const sc = window.DX3rdSystemChat;
      if (typeof sc?.post === "function") {
        const nameEsc = foundry.utils.escapeHTML(String(actor.name ?? ""));
        const suffix = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Focus.Combat.EndByGoalFormat"));
        const head = game.i18n.format("DX3rd.Focus.Combat.EndChatHeadFormat", { name: nameEsc, reason: suffix });
        const lines = [];
        lines.push(`・${foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Focus.ProgressMax"))}: ${max}`);
        if (snap.mode === "duel") {
          lines.push(
            `・${foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Focus.Combat.EndLinePlayerProgress"))}: ${snap.playerValue}`
          );
          lines.push(`・${foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Focus.Combat.EndLineGmProgress"))}: ${snap.enemyValue}`);
        } else {
          lines.push(
            `・${foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Focus.Combat.EndLineCurrentProgress"))}: ${snap.value}`
          );
        }
        await sc.post(`${head}\n${lines.join("\n")}`, { gmOnly: true, variant: "focus-neutral" });
      }
    } catch (_e) {
      /* ignore */
    } finally {
      _dx3rdFocusEndTriggerInFlight.delete(aid);
      if (_dx3rdFocusEndTriggerPending.delete(aid)) {
        void dx3rdEndFocusByGoalIfNeeded(actor);
      }
    }
  }

  /**
   * @param {object} system
   * @returns {object}
   */
  function ensureFocusSystemDefaults(system) {
    const s = system ?? {};
    s.focus ??= {};
    const f = s.focus;

    if (typeof f.name !== "string") f.name = "";
    if (typeof f.description !== "string") f.description = "";
    if (typeof f.state !== "string") f.state = "idle";
    if (typeof f.round !== "number") f.round = 0;
    else f.round = Math.max(0, Math.trunc(Number(f.round) || 0));

    f.progress ??= {};
    const p = f.progress;
    if (p.value === undefined || p.value === null) p.value = 0;
    else p.value = Math.trunc(Number(p.value) || 0);
    if (p.max === undefined || p.max === null) p.max = 50;
    else p.max = Math.max(1, Math.min(50, Math.trunc(Number(p.max) || 50)));

    const mode = String(p.mode ?? "single").trim();
    p.mode = mode === "duel" ? "duel" : "single";
    if (p.mode === "duel") {
      p.duel ??= {};
      const d = p.duel;
      if (d.playerValue === undefined || d.playerValue === null) d.playerValue = 0;
      else d.playerValue = Math.trunc(Number(d.playerValue) || 0);
      if (d.enemyValue === undefined || d.enemyValue === null) d.enemyValue = 0;
      else d.enemyValue = Math.trunc(Number(d.enemyValue) || 0);
    }

    f.check ??= {};
    const c = f.check;
    if (typeof c.skillKey !== "string") c.skillKey = "";
    // 난이도: 자동 판정이 아니라 GM 메모(텍스트)
    if (typeof c.difficulty !== "string") c.difficulty = "";
    else c.difficulty = String(c.difficulty);
    // 달성치 상한(최대 달성치) — 진행도(max 1..50)와 별개
    if (c.maxAttainment === undefined || c.maxAttainment === null) c.maxAttainment = 0;
    else c.maxAttainment = Math.max(0, Math.trunc(Number(c.maxAttainment) || 0));

    f.failCondition ??= {};
    const fc = f.failCondition;
    // 실패 종료 조건(초기: 라운드/판정횟수 중 선택 + value/max)
    const kind = String(fc.kind ?? "rounds").trim();
    fc.kind = kind === "attempts" ? "attempts" : "rounds";
    if (typeof fc.text !== "string") fc.text = "";
    fc.rounds ??= {};
    fc.attempts ??= {};
    for (const k of ["rounds", "attempts"]) {
      const obj = fc[k];
      if (!obj || typeof obj !== "object") continue;
      if (obj.value === undefined || obj.value === null) obj.value = 0;
      else obj.value = Math.max(0, Math.trunc(Number(obj.value) || 0));
      if (obj.max === undefined || obj.max === null) obj.max = 0;
      else obj.max = Math.max(0, Math.trunc(Number(obj.max) || 0));
    }

    f.happening ??= {};
    const h = f.happening;
    if (typeof h.enabled !== "boolean") h.enabled = true;
    h.table ??= {};
    const ht = h.table;
    if (typeof ht.formula !== "string") ht.formula = "1d100";
    if (!Array.isArray(ht.entries)) ht.entries = [];
    // 해프닝(주사위 테이블 기반) — 기본 20개(1~100을 5단위로 분할)
    if (ht.entries.length === 0 && (ht._seeded === undefined || ht._seeded === null)) {
      ht.entries = Array.from({ length: 20 }, (_v, i) => {
        const min = i * 5 + 1;
        const max = (i + 1) * 5;
        return {
          min,
          max,
          text: "",
          releaseTiming: "-",
          applyCheck: false
        };
      });
      ht._seeded = true;
    }

    f.events ??= {};
    const ev = f.events;
    if (!Array.isArray(ev.thresholds)) ev.thresholds = [];
    if (!ev.catalog || typeof ev.catalog !== "object") ev.catalog = {};
    if (!Array.isArray(ev.fired)) ev.fired = [];
    // 이벤트(진행도 트리거 기반)
    ev.table ??= {};
    const et = ev.table;
    if (!Array.isArray(et.entries)) et.entries = [];
    if (et._seeded === undefined || et._seeded === null) et._seeded = false;
    // entries 정규화
    et.entries = et.entries
      .filter((e) => e && typeof e === "object")
      .map((e) => {
        const out = { ...e };
        if (typeof out.id !== "string" || !out.id.trim()) out.id = foundry.utils.randomID();
        out.triggerAt = Math.max(0, Math.trunc(Number(out.triggerAt) || 0));
        if (typeof out.text !== "string") out.text = "";
        out.patch ??= {};
        if (typeof out.patch.skillKey !== "string") out.patch.skillKey = "-";
        if (typeof out.patch.difficulty !== "string") out.patch.difficulty = "-";
        // 숫자: null(미적용) 허용
        if (out.patch.maxAttainment === undefined) out.patch.maxAttainment = null;
        if (out.patch.maxAttainment === null) {
          // keep
        } else {
          const n = Number(out.patch.maxAttainment);
          out.patch.maxAttainment = Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : null;
        }
        // 매크로 참조: 아이템과 동일하게 `[이름]` 또는 id 토큰 문자열. 없으면 빈 문자열.
        if (typeof out.macroRef !== "string") out.macroRef = "";
        if (String(out.macroRef).trim() === "-") out.macroRef = "";
        // 레거시 키 호환
        if (typeof out.macroUuid === "string" && out.macroUuid.trim() && (out.macroRef === "-" || !out.macroRef.trim())) {
          out.macroRef = out.macroUuid;
        }
        delete out.macroUuid;
        return out;
      });

    f.runtime ??= {};
    const rt = f.runtime;
    if (!Array.isArray(rt.activeModifiers)) rt.activeModifiers = [];

    return s;
  }

  Hooks.once("init", () => {
    CONFIG.DX3rd = CONFIG.DX3rd || {};
    CONFIG.DX3rd.defaultArtwork = CONFIG.DX3rd.defaultArtwork || {};
    CONFIG.DX3rd.defaultArtwork.Actor = foundry.utils.mergeObject(CONFIG.DX3rd.defaultArtwork.Actor || {}, {
      focus: "icons/svg/hazard.svg"
    });
  });

  // 진행도 갱신 시(프리뷰/시트/매크로 포함) 이벤트 트리거
  Hooks.on("updateActor", (actor, changes, _options, userId) => {
    try {
      if (!(actor instanceof globalThis.Actor)) return;
      if (actor.type !== "focus") return;
      const initiatorId = userId ?? "";
      if (window.DX3rdAuthority?.isCurrentGmTaskExecutor?.(initiatorId) !== true) return;
      if (!changes || typeof changes !== "object") return;
      const touched =
        foundry.utils.hasProperty(changes, "system.focus.progress.value") ||
        foundry.utils.hasProperty(changes, "system.focus.progress.duel.playerValue") ||
        foundry.utils.hasProperty(changes, "system.focus.progress.duel.enemyValue") ||
        foundry.utils.hasProperty(changes, "system.focus.progress.mode");
      if (!touched) return;
      const v = focusProgressValueForEvents(actor);
      void dx3rdTriggerFocusEventsForProgress(actor, v);
      void dx3rdEndFocusByGoalIfNeeded(actor);
    } catch (_e) {
      /* ignore */
    }
  });

  // 신규 focus 생성 시 기본 이미지 지정(사용자가 지정하지 않았을 때만)
  Hooks.on("preCreateActor", (document, data, options) => {
    if ((data?.type ?? document.type) !== "focus") return;
    if (options?.keepId || options?.fromCompendium) return;
    try {
      const img = foundry.utils.getProperty(data, "img");
      if (!img) {
        foundry.utils.setProperty(data, "img", "icons/svg/hazard.svg");
        document.updateSource({ img: "icons/svg/hazard.svg" });
      }
    } catch (_e) {
      /* ignore */
    }
  });

  window.DX3rdActorUtils = Object.assign(window.DX3rdActorUtils || {}, {
    ensureFocusSystemDefaults
  });
})();

