/* global foundry, game, $ */

/**
 * 포커스(`type: "focus"`) 액터 시트 — GM용 FS 진행 UI.
 *
 * **데이터 정규화**는 `DX3rdActorUtils.ensureFocusSystemDefaults`(`actor-focus.js`에서 등록).
 * **진행도 이벤트/목표 종료**는 `actor-focus.js` 훅 — 시트는 표시·폼 제출(`_updateObject`)만 담당한다.
 */

(function () {
  const SYSTEM_ID = "dx3rd-fvtt";
  // 공통 시트 베이스(`DX3rdRenderActorSheet`)가 Play/Edit 모드 등 유틸을 제공한다.

  class DX3rdFocusSheet extends window.DX3rdRenderActorSheet {
    constructor(...args) {
      super(...args);
      /** @type {Record<string, number>} */
      this._tabScrollTops = {};
      this._focusAutosaveState = {
        events: {
          path: "system.focus.events.table.entries",
          queuedEntries: null,
          promise: null
        },
        happening: {
          path: "system.focus.happening.table.entries",
          queuedEntries: null,
          promise: null
        }
      };
    }

    static DEFAULT_OPTIONS = foundry.utils.mergeObject(foundry.utils.deepClone(super.DEFAULT_OPTIONS), {
      classes: ["dx3rd-fvtt", "sheet", "actor", "focus"],
      position: { width: 720, height: 860 },
      window: { contentTag: "div", contentClasses: ["dx3rd-fvtt-sheet-content"] },
      form: { submitOnChange: true }
    });

    static PARTS = {
      content: { template: `systems/${SYSTEM_ID}/templates/actors/focus-sheet.hbs` }
    };

    async _prepareContext(options) {
      const context = await super._prepareContext(options);
      const actor = context.actor ?? context.document ?? this.actor;
      context.actor = actor;
      context.system ??= actor?.system ?? {};
      window.DX3rdActorUtils?.ensureFocusSystemDefaults?.(context.system);
      context.owner = actor?.isOwner ?? false;
      context.canEdit = this._isSheetEditing();
      context.editable = this._isSheetEditing();

      const focus = context.system?.focus ?? {};
      const prog = focus.progress ?? {};
      context.focus = focus;
      context.progressMax = Math.max(1, Math.min(50, Math.trunc(Number(prog.max) || 50)));
      const mode = String(prog.mode ?? "single").trim() === "duel" ? "duel" : "single";
      const duel = prog.duel ?? {};
      const pv = Math.trunc(Number(duel.playerValue) || 0);
      const ev = Math.trunc(Number(duel.enemyValue) || 0);
      const singleValue = Math.trunc(Number(prog.value) || 0);
      context.progressValue = mode === "duel" ? Math.max(pv, ev) : singleValue;
      context.progressMode = mode;
      context.progressPlayerValue = pv;
      context.progressEnemyValue = ev;

      // 종료 조건 요약(헤더 표시용)
      const fc = focus.failCondition ?? {};
      const kind = String(fc.kind ?? "rounds").trim() === "attempts" ? "attempts" : "rounds";
      const roundsValue = Math.max(0, Math.trunc(Number(fc?.rounds?.value) || 0));
      const roundsMax = Math.max(0, Math.trunc(Number(fc?.rounds?.max) || 0));
      const attemptsValue = Math.max(0, Math.trunc(Number(fc?.attempts?.value) || 0));
      const attemptsMax = Math.max(0, Math.trunc(Number(fc?.attempts?.max) || 0));
      if (kind === "attempts" && attemptsMax > 0) {
        context.failSummary = game.i18n.format("DX3rd.Focus.EndConditionAttemptsValueMaxFormat", {
          v: attemptsValue,
          m: attemptsMax
        });
      } else if (kind === "rounds" && roundsMax > 0) {
        context.failSummary = game.i18n.format("DX3rd.Focus.EndConditionRoundsValueMaxFormat", {
          v: roundsValue,
          m: roundsMax
        });
      } else {
        context.failSummary = game.i18n.localize("DX3rd.Focus.EndConditionUnset");
      }

      /** 1..50 */
      context.progressCells = Array.from({ length: 50 }, (_v, i) => {
        const idx = i + 1;
        const visible = idx <= context.progressMax;
        if (mode === "duel") {
          const pActive = idx <= Math.max(0, pv);
          const eActive = idx <= Math.max(0, ev);
          const both = pActive && eActive;
          return { idx, visible, pActive, eActive, both };
        }
        const active = idx <= Math.max(0, singleValue);
        return { idx, visible, active };
      });

      // 해프닝 테이블
      const happening = focus.happening ?? {};
      const ht = happening.table ?? {};
      context.happeningEntries = Array.isArray(ht.entries) ? ht.entries : [];

      // 해프닝: 해제 타이밍 옵션(아이템 disable 타이밍 문자열과 동일)
      context.happeningReleaseTimingOptions = {
        "-": "Basic.None",
        afterRound: "DX3rd.Timings.RoundEnd",
        afterScene: "DX3rd.Timings.SceneEnd"
      };

      // 이벤트 테이블(진행도 트리거)
      const eventsObj = focus.events ?? {};
      const et = eventsObj.table ?? {};
      context.eventEntries = Array.isArray(et.entries) ? et.entries : [];

      return context;
    }

    async _updateObject(event, formData) {
      const expanded = foundry.utils.expandObject(formData);
      const flattened = foundry.utils.flattenObject(expanded);

      // ---- Focus happening table: build whole entries array ----
      // Foundry update에서 `entries.0.*` 같은 경로는 배열로 안정적으로 반영되지 않아
      // `system.focus.happening.table.entries`를 통째로 갱신한다.
      const PREFIX = "system.focus.happening.table.entries.";
      const curEntries = foundry.utils.deepClone(this.actor.system?.focus?.happening?.table?.entries ?? []);
      const nextEntries = Array.isArray(curEntries) ? curEntries : [];
      let touched = false;

      const parseRange = (raw) => {
        const s = String(raw ?? "").trim();
        if (!s) return null;
        const m = s.match(/^\s*(\d+)\s*(?:~|-)\s*(\d+)\s*$/);
        if (!m) return null;
        const min = Math.max(0, Math.trunc(Number(m[1]) || 0));
        const max = Math.max(0, Math.trunc(Number(m[2]) || 0));
        return { min, max };
      };

      for (const [k, v] of Object.entries(flattened)) {
        if (!k.startsWith(PREFIX)) continue;
        // k: system.focus.happening.table.entries.<i>.<field>
        const rest = k.slice(PREFIX.length);
        const m = rest.match(/^(\d+)\.(.+)$/);
        if (!m) continue;
        const idx = Math.max(0, Math.trunc(Number(m[1]) || 0));
        const field = String(m[2] ?? "");
        if (!field) continue;

        // ensure row exists
        while (nextEntries.length <= idx) nextEntries.push({ min: 0, max: 0, text: "", releaseTiming: "-", applyCheck: false });
        const row = nextEntries[idx] ?? {};

        if (field === "range") {
          const r = parseRange(v);
          if (r) {
            row.min = r.min;
            row.max = r.max;
            touched = true;
          }
          delete flattened[k];
          continue;
        }

        // normal fields
        if (field === "min" || field === "max") {
          row[field] = Math.max(0, Math.trunc(Number(v) || 0));
          touched = true;
          delete flattened[k];
          continue;
        }
        if (field === "text") {
          row.text = String(v ?? "");
          touched = true;
          delete flattened[k];
          continue;
        }
        if (field === "releaseTiming") {
          const t = String(v ?? "-").trim();
          row.releaseTiming = t === "afterRound" || t === "afterScene" ? t : "-";
          touched = true;
          delete flattened[k];
          continue;
        }
        if (field === "applyCheck") {
          // checkbox: true/false or "on"
          row.applyCheck = v === true || v === "on" || v === "true";
          touched = true;
          delete flattened[k];
          continue;
        }
      }

      if (touched) {
        flattened["system.focus.happening.table.entries"] = nextEntries;
      }

      return super._updateObject(event, flattened);
    }

    async _onRender(context, options) {
      await super._onRender(context, options);
      const el = this.element;
      if (!el) return;
      const $el = el.jquery ? el : $(el);
      this._bindFocusTabs($el);
      this._bindTabScrollMemory($el);
      this._bindFailConditionEditor($el);
      this._bindProgressGridClicks($el);
      this._bindProgressReset($el);
      this._bindHappeningTable($el);
      this._bindHappeningAutosave($el);
      this._bindEventTable($el);
      this._bindEventAutosave($el);
    }

    /**
     * 탭 리렌더 시 스크롤이 0으로 리셋되는 현상 방지:
     * `.tab.active > .dx3rd-focus-sheet__panel`(overflow: auto) 스크롤을 탭별로 기억/복원한다.
     * @param {JQuery} $el
     */
    _bindTabScrollMemory($el) {
      const root = $el?.[0];
      if (!root) return;

      const tabs = root.querySelectorAll('.sheet-body > .tab[data-group="focus"][data-tab]');
      for (const tabEl of tabs) {
        const tabKey = String(tabEl.getAttribute("data-tab") ?? "").trim();
        if (!tabKey) continue;
        const panel = tabEl.querySelector(":scope > .dx3rd-focus-sheet__panel");
        if (!(panel instanceof HTMLElement)) continue;

        // 중복 바인딩 방지(렌더마다 새 DOM이지만 안전장치)
        if (panel.dataset.dx3rdScrollBound === "1") continue;
        panel.dataset.dx3rdScrollBound = "1";

        panel.addEventListener(
          "scroll",
          () => {
            this._tabScrollTops[tabKey] = Math.max(0, Math.trunc(panel.scrollTop || 0));
          },
          { passive: true }
        );
      }

      // 현재 활성 탭은 즉시 복원(렌더 직후 1프레임 뒤에 적용)
      const activeTab = root.querySelector('.sheet-body > .tab.active[data-group="focus"][data-tab]');
      const activeKey = String(activeTab?.getAttribute("data-tab") ?? "").trim();
      const activePanel = activeTab?.querySelector(":scope > .dx3rd-focus-sheet__panel");
      if (activeKey && activePanel instanceof HTMLElement) {
        const top = Math.max(0, Math.trunc(Number(this._tabScrollTops[activeKey]) || 0));
        requestAnimationFrame(() => {
          try {
            activePanel.scrollTop = top;
          } catch (_e) {
            /* ignore */
          }
        });
      }
    }

    /**
     * Focus 테이블 autosave를 직렬화하고, 실행 중 들어온 변경은 최신 snapshot 하나로 합친다.
     * Sheet가 재렌더되어 DOM이 교체되어도 인스턴스 상태를 공유한다.
     * @param {"events"|"happening"} kind
     * @param {any[]} entries
     * @returns {Promise<void>}
     */
    _queueFocusAutosave(kind, entries) {
      const state = this._focusAutosaveState?.[kind];
      if (!state) return Promise.resolve();

      state.queuedEntries = foundry.utils.deepClone(Array.isArray(entries) ? entries : []);
      if (state.promise) return state.promise;

      state.promise = (async () => {
        try {
          while (state.queuedEntries !== null) {
            const nextEntries = state.queuedEntries;
            state.queuedEntries = null;
            await this.actor.update({ [state.path]: nextEntries });
          }
        } finally {
          state.promise = null;
        }
      })();

      return state.promise;
    }

    /**
     * 구조 변경(행 추가/삭제) 전에 같은 테이블의 대기 중 autosave를 모두 반영한다.
     * @param {"events"|"happening"} kind
     * @returns {Promise<void>}
     */
    async _flushFocusAutosave(kind) {
      const state = this._focusAutosaveState?.[kind];
      if (state?.promise) await state.promise;
    }

    /**
     * 이벤트 테이블: 추가/삭제
     * @param {JQuery} $el
     */
    _bindEventTable($el) {
      const root = $el[0];
      if (!root) return;
      const actor = this.actor;
      const can = (() => {
        try {
          return !!actor?.canUserModify?.(game.user, "update");
        } catch (_e) {
          return false;
        }
      })();
      if (!can) return;
      if (!this._isSheetEditing()) return;

      const addBtn = root.querySelector('[data-action="focusAddEvent"]');
      if (addBtn instanceof HTMLButtonElement && !addBtn.dataset.dx3rdBound) {
        addBtn.dataset.dx3rdBound = "1";
        addBtn.addEventListener("click", async (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          await this._flushFocusAutosave("events");
          const cur = foundry.utils.deepClone(actor.system?.focus?.events?.table?.entries ?? []);
          const last = cur.length ? cur[cur.length - 1] : null;
          const nextAt = Math.max(0, Math.trunc(Number(last?.triggerAt) || 0));
          cur.push({
            id: foundry.utils.randomID(),
            triggerAt: nextAt,
            text: "",
            patch: { skillKey: "-", difficulty: "-", maxAttainment: null },
            macroRef: ""
          });
          await actor.update({ "system.focus.events.table.entries": cur });
        });
      }

      root.querySelectorAll('[data-action="focusDeleteEvent"]').forEach((btn) => {
        if (!(btn instanceof HTMLButtonElement)) return;
        if (btn.dataset.dx3rdBound) return;
        btn.dataset.dx3rdBound = "1";
        btn.addEventListener("click", async (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          await this._flushFocusAutosave("events");
          const idx = Math.max(0, Math.trunc(Number(btn.dataset.index) || 0));
          const cur = foundry.utils.deepClone(actor.system?.focus?.events?.table?.entries ?? []);
          if (!Array.isArray(cur) || idx < 0 || idx >= cur.length) return;
          cur.splice(idx, 1);
          await actor.update({ "system.focus.events.table.entries": cur });
        });
      });
    }

    /**
     * 이벤트 테이블: 변경 시 actor.update (폼 submit 영향 제거)
     * @param {JQuery} $el
     */
    _bindEventAutosave($el) {
      const root = $el[0];
      if (!root) return;
      const table = root.querySelector(".dx3rd-focus-sheet__event-table");
      if (!(table instanceof HTMLElement)) return;
      if (table.dataset.dx3rdAutosaveBound) return;
      table.dataset.dx3rdAutosaveBound = "1";

      const readEntries = () => {
        /** @type {any[]} */
        const out = [];
        table.querySelectorAll(".dx3rd-focus-sheet__event-row").forEach((rowEl) => {
          if (!(rowEl instanceof HTMLElement)) return;
          const idx = Math.max(0, Math.trunc(Number(rowEl.dataset.index) || 0));
          const get = (sel) => rowEl.querySelector(sel);
          const triggerAt = get('input[data-focus-event-field="triggerAt"]');
          const text = get('input[data-focus-event-field="text"]');
          const skill = get('input[data-focus-event-field="patchSkillKey"]');
          const diff = get('input[data-focus-event-field="patchDifficulty"]');
          const maxA = get('input[data-focus-event-field="patchMaxAttainment"]');
          const macro = get('input[data-focus-event-field="macroRef"]');
          const id = String(rowEl.getAttribute("data-focus-event-id") ?? "").trim();

          const num = (el) => Math.max(0, Math.trunc(Number(el?.value) || 0));
          const txt = (el) => String(el?.value ?? "");
          const dash = (s) => {
            const t = String(s ?? "").trim();
            return t;
          };
          const maxAtt = (() => {
            const raw = String(maxA?.value ?? "").trim();
            if (!raw || raw === "-") return null;
            const n = Number(raw);
            return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : null;
          })();

          out[idx] = {
            id: id || foundry.utils.randomID(),
            triggerAt: num(triggerAt),
            text: txt(text),
            patch: {
              skillKey: dash(skill?.value),
              difficulty: dash(diff?.value),
              maxAttainment: maxAtt
            },
            macroRef: dash(macro?.value)
          };
        });
        return out.filter(Boolean);
      };

      const handler = async (ev) => {
        const t = ev.target;
        if (!(t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement)) return;
        const field = t.getAttribute("data-focus-event-field");
        if (!field) return;
        if (!this._isSheetEditing()) return;
        if (!this.actor?.canUserModify?.(game.user, "update")) return;
        if (ev.type !== "change") return;
        const entries = readEntries();
        await this._queueFocusAutosave("events", entries);
      };

      table.addEventListener("change", handler);

      // Macro drop → uuid 채우기
      table.addEventListener("drop", async (ev) => {
        const target = ev.target;
        if (!(target instanceof HTMLElement)) return;
        const input = target.closest?.('input[data-focus-event-field="macroRef"]');
        if (!(input instanceof HTMLInputElement)) return;
        ev.preventDefault();
        ev.stopPropagation();
        try {
          const data = JSON.parse(ev.dataTransfer?.getData("text/plain") ?? "{}");
          if (!data || data.type !== "Macro") return;
          const uuid = String(data.uuid ?? "").trim();
          const id = String(data.id ?? "").trim();
          const ref = uuid || id;
          if (!ref) return;
          const doc = (await globalThis.fromUuid?.(uuid)) ?? (id ? game?.macros?.get?.(id) : null);
          const name = String(doc?.name ?? "").trim();
          if (!name) return;
          const token = `[${name}]`;
          const cur = String(input.value ?? "").trim();
          const base = !cur ? "" : cur;
          input.value = base ? `${base}${token}` : token;
          input.dispatchEvent(new Event("change", { bubbles: true }));
        } catch (_e) {
          // ignore
        }
      });
      table.addEventListener("dragover", (ev) => {
        const target = ev.target;
        if (!(target instanceof HTMLElement)) return;
        if (target.closest?.('input[data-focus-event-field="macroRef"]')) ev.preventDefault();
      });
    }

    /**
     * 진행도에 따른 이벤트 트리거(1회성)
     * @param {Actor} actor
     * @param {number} progressValue
     */
    async _triggerEventsForProgress(actor, progressValue) {
      if (!actor) return;
      const f = actor.system?.focus ?? {};
      const entries = Array.isArray(f?.events?.table?.entries) ? f.events.table.entries : [];
      if (!entries.length) return;
      const fired = new Set(Array.isArray(f?.events?.fired) ? f.events.fired : []);
      const eligible = entries
        .filter((e) => e && typeof e === "object")
        .filter((e) => Math.trunc(Number(e.triggerAt) || 0) <= progressValue)
        .filter((e) => e.id && !fired.has(e.id))
        .sort((a, b) => (Math.trunc(Number(a.triggerAt) || 0) - Math.trunc(Number(b.triggerAt) || 0)));
      if (!eligible.length) return;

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

      // 매크로 실행은 업데이트 이후(타이밍 무시)
      // 매크로 실행은 업데이트 이후(타이밍 무시). 아이템과 동일하게 `[이름]` / id 토큰 지원.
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
            // ignore (후속에서 알림 처리 예정)
          }
        }
      }
    }

    /**
     * 해프닝 테이블: 변경 시 최신 DOM snapshot을 직렬화하여 저장한다.
     * @param {JQuery} $el
     */
    _bindHappeningAutosave($el) {
      const root = $el[0];
      if (!root) return;
      const table = root.querySelector(".dx3rd-focus-sheet__happening-table");
      if (!(table instanceof HTMLElement)) return;
      if (table.dataset.dx3rdAutosaveBound) return;
      table.dataset.dx3rdAutosaveBound = "1";

      const readEntriesFromDom = () => {
        /** @type {any[]} */
        const out = [];
        table.querySelectorAll(".dx3rd-focus-sheet__happening-row").forEach((rowEl) => {
          if (!(rowEl instanceof HTMLElement)) return;
          const idx = Math.max(0, Math.trunc(Number(rowEl.dataset.index) || 0));
          const range = rowEl.querySelector('input[data-focus-happening-field="range"]');
          const text = rowEl.querySelector('input[data-focus-happening-field="text"]');
          const timing = rowEl.querySelector('select[data-focus-happening-field="releaseTiming"]');
          const check = rowEl.querySelector('input[type="checkbox"][data-focus-happening-field="applyCheck"]');

          const parseRange = (raw) => {
            const s = String(raw ?? "").trim();
            const m = s.match(/^\s*(\d+)\s*(?:~|-)\s*(\d+)\s*$/);
            if (!m) return { min: 0, max: 0 };
            return {
              min: Math.max(0, Math.trunc(Number(m[1]) || 0)),
              max: Math.max(0, Math.trunc(Number(m[2]) || 0))
            };
          };

          const r = parseRange(range instanceof HTMLInputElement ? range.value : "");
          out[idx] = {
            min: r.min,
            max: r.max,
            text: text instanceof HTMLInputElement ? String(text.value ?? "") : "",
            releaseTiming: (() => {
              const v = timing instanceof HTMLSelectElement ? String(timing.value ?? "-").trim() : "-";
              return v === "afterRound" || v === "afterScene" ? v : "-";
            })(),
            applyCheck: check instanceof HTMLInputElement ? !!check.checked : false
          };
        });
        return out.filter((x) => x && typeof x === "object");
      };

      const handler = async (ev) => {
        const t = ev.target;
        if (!(t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement)) return;
        const field = t.getAttribute("data-focus-happening-field");
        if (!field) return;
        const row = t.closest?.(".dx3rd-focus-sheet__happening-row");
        if (!(row instanceof HTMLElement)) return;

        if (ev.type === "change") {
          try {
            const entries = readEntriesFromDom();
            await this._queueFocusAutosave("happening", entries);
          } catch (e) {
            console.error("[DX3rdFocusSheet] happening autosave failed", e);
          }
        }
      };

      table.addEventListener("change", handler);
    }

    /**
     * 해프닝 테이블: 추가/삭제
     * @param {JQuery} $el
     */
    _bindHappeningTable($el) {
      const root = $el[0];
      if (!root) return;
      const actor = this.actor;

      const can = (() => {
        try {
          return !!actor?.canUserModify?.(game.user, "update");
        } catch (_e) {
          return false;
        }
      })();
      if (!can) return;

      // 추가
      const addBtn = root.querySelector('[data-action="focusAddHappening"]');
      if (addBtn instanceof HTMLButtonElement && !addBtn.dataset.dx3rdBound) {
        addBtn.dataset.dx3rdBound = "1";
        addBtn.addEventListener("click", async (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          await this._flushFocusAutosave("happening");

          const cur = foundry.utils.deepClone(actor.system?.focus?.happening?.table?.entries ?? []);
          const nextMin = cur.length ? Math.max(0, Math.trunc(Number(cur[cur.length - 1]?.max) || 0)) + 1 : 1;
          cur.push({
            min: nextMin,
            max: nextMin + 4,
            text: "",
            releaseTiming: "-",
            applyCheck: false
          });
          await actor.update({ "system.focus.happening.table.entries": cur });
        });
      }

      // 삭제(각 행)
      root.querySelectorAll('[data-action="focusDeleteHappening"]').forEach((btn) => {
        if (!(btn instanceof HTMLButtonElement)) return;
        if (btn.dataset.dx3rdBound) return;
        btn.dataset.dx3rdBound = "1";
        btn.addEventListener("click", async (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          await this._flushFocusAutosave("happening");
          const idx = Math.max(0, Math.trunc(Number(btn.dataset.index) || 0));

          const cur = foundry.utils.deepClone(actor.system?.focus?.happening?.table?.entries ?? []);
          if (!Array.isArray(cur) || idx < 0 || idx >= cur.length) return;
          cur.splice(idx, 1);
          await actor.update({ "system.focus.happening.table.entries": cur });
        });
      });
    }

    /**
     * 진행도 초기화(플레이어/GM 모두)
     * @param {JQuery} $el
     */
    _bindProgressReset($el) {
      const root = $el[0];
      if (!root) return;
      const actor = this.actor;

      const can = (() => {
        try {
          return !!actor?.canUserModify?.(game.user, "update");
        } catch (_e) {
          return false;
        }
      })();
      if (!can) return;

      const btn = root.querySelector('[data-action="focusResetProgress"]');
      if (!(btn instanceof HTMLButtonElement)) return;
      if (btn.dataset.dx3rdBound) return;
      btn.dataset.dx3rdBound = "1";

      btn.addEventListener("click", async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();

        const prog = actor.system?.focus?.progress ?? {};
        const mode = String(prog.mode ?? "single").trim() === "duel" ? "duel" : "single";
        /** @type {Record<string, unknown>} */
        const patch = {
          // 종료 상태 해제(종료된 상태면 셋업 해프닝/클린업 라운드 증가가 스킵됨)
          "system.focus.state": "idle",
          "system.focus.round": 0,
          // 종료 조건 value 리셋(라운드/판정횟수 모두)
          "system.focus.failCondition.rounds.value": 0,
          "system.focus.failCondition.attempts.value": 0,
          // 이벤트 재발동을 위해 fired 기록도 초기화
          "system.focus.events.fired": []
        };

        // 진행도 리셋
        if (mode === "duel") {
          patch["system.focus.progress.duel.playerValue"] = 0;
          patch["system.focus.progress.duel.enemyValue"] = 0;
          // 구버전/호환: single value도 같이 0으로
          patch["system.focus.progress.value"] = 0;
        } else {
          patch["system.focus.progress.value"] = 0;
        }

        // 해프닝 적용 전부 해제 + resolved 텍스트 정리
        const cur = foundry.utils.deepClone(actor.system?.focus?.happening?.table?.entries ?? []);
        if (Array.isArray(cur) && cur.length) {
          const next = cur.map((e) => {
            if (!e || typeof e !== "object") return e;
            const out = { ...e, applyCheck: false };
            if (Object.prototype.hasOwnProperty.call(out, "_resolvedText")) delete out._resolvedText;
            if (Object.prototype.hasOwnProperty.call(out, "_resolvedAtRound")) delete out._resolvedAtRound;
            return out;
          });
          patch["system.focus.happening.table.entries"] = next;
        }

        await actor.update(patch);
      });
    }

    /**
     * 진행도 칸 클릭:
     * - 유형 `-`(single): `system.focus.progress.value = idx`
     * - 유형 `대결`(duel): 오버레이로 플레이어/GM 선택 후 해당 값 설정
     * @param {JQuery} $el
     */
    _bindProgressGridClicks($el) {
      const root = $el[0];
      if (!root) return;

      const actor = this.actor;
      const can = (() => {
        try {
          return !!actor?.canUserModify?.(game.user, "update");
        } catch (_e) {
          return false;
        }
      })();
      if (!can) return;

      const grid = root.querySelector(".dx3rd-focus-sheet__progress-grid");
      if (!(grid instanceof HTMLElement)) return;

      grid.querySelectorAll(".dx3rd-focus-sheet__cell").forEach((cell) => {
        if (!(cell instanceof HTMLElement)) return;
        if (cell.classList.contains("dx3rd-focus-sheet__cell--hidden")) return;
        if (cell.dataset.dx3rdBound) return;
        cell.dataset.dx3rdBound = "1";
        cell.style.cursor = "pointer";

        cell.addEventListener("click", async (ev) => {
          ev.preventDefault();
          ev.stopPropagation();

          const idx = Math.max(0, Math.trunc(Number(cell.dataset.idx) || 0));
          if (!idx) return;

          const prog = actor.system?.focus?.progress ?? {};
          const mode = String(prog.mode ?? "single").trim() === "duel" ? "duel" : "single";
          if (mode !== "duel") {
            await actor.update({ "system.focus.progress.value": idx });
            await this._triggerEventsForProgress(actor, idx);
            return;
          }

          const dlg = window.DX3rdOverlayDialog;
          if (!dlg?.wait) {
            await actor.update({ "system.focus.progress.duel.playerValue": idx });
            const pv = idx;
            const evv = Math.trunc(Number(actor.system?.focus?.progress?.duel?.enemyValue) || 0);
            await this._triggerEventsForProgress(actor, Math.max(pv, evv));
            return;
          }

          const choice = await dlg.wait({
            id: "dx3rd-focus-pick-duel-side",
            title: game.i18n.localize("DX3rd.Focus.ProgressPickSideTitle"),
            content: `<div class="dx3rd-focus-sheet__overlay-help">${dlg.esc(
              game.i18n.localize("DX3rd.Focus.ProgressPickSideHelp")
            )}</div>`,
            width: 340,
            closeOnEsc: true,
            buttons: [
              {
                label: game.i18n.localize("DX3rd.Focus.ProgressSidePlayer"),
                value: "player"
              },
              {
                label: game.i18n.localize("DX3rd.Focus.ProgressSideGm"),
                value: "gm"
              }
            ]
          });

          if (choice === "gm") await actor.update({ "system.focus.progress.duel.enemyValue": idx });
          else if (choice === "player") await actor.update({ "system.focus.progress.duel.playerValue": idx });
          const pv = Math.trunc(Number(actor.system?.focus?.progress?.duel?.playerValue) || 0);
          const evv = Math.trunc(Number(actor.system?.focus?.progress?.duel?.enemyValue) || 0);
          await this._triggerEventsForProgress(actor, Math.max(pv, evv));
        });
      });
    }

    /**
     * 헤더: 종료 조건 요약 클릭 → 인라인 편집 패널 토글 (에딧 모드에서만)
     * @param {JQuery} $el
     */
    _bindFailConditionEditor($el) {
      const root = $el[0];
      if (!root) return;
      const editable = this._isSheetEditing();
      const box = root.querySelector("[data-focus-fail-editor]");
      if (!(box instanceof HTMLElement)) return;

      // v2 다이얼로그로 편집(인라인 패널은 항상 닫힘 유지)
      box.classList.remove("is-open");

      const applyKind = () => {
        const sel = box.querySelector('select[name="system.focus.failCondition.kind"]');
        const kind = sel instanceof HTMLSelectElement ? String(sel.value ?? "rounds") : "rounds";
        box.querySelectorAll("[data-focus-fail-kind]").forEach((row) => {
          const k = String(row.getAttribute("data-focus-fail-kind") ?? "");
          row.classList.toggle("hidden", k !== kind);
        });
      };

      if (!editable) {
        applyKind();
        return;
      }

      const btn = root.querySelector('[data-action="focusToggleFailEditor"]');
      if (!(btn instanceof HTMLButtonElement)) {
        applyKind();
        return;
      }
      if (btn.dataset.dx3rdBound) {
        applyKind();
        return;
      }
      btn.dataset.dx3rdBound = "1";

      btn.addEventListener("click", async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const actor = this.actor;
        if (!actor?.canUserModify?.(game.user, "update")) return;
        const { DialogV2 } = foundry.applications.api;
        if (!DialogV2?.wait) return;

        const fc = actor.system?.focus?.failCondition ?? {};
        const initialKind = String(fc.kind ?? "rounds").trim() === "attempts" ? "attempts" : "rounds";
        const initialV =
          initialKind === "attempts"
            ? Math.max(0, Math.trunc(Number(fc?.attempts?.value) || 0))
            : Math.max(0, Math.trunc(Number(fc?.rounds?.value) || 0));
        const initialM =
          initialKind === "attempts"
            ? Math.max(0, Math.trunc(Number(fc?.attempts?.max) || 0))
            : Math.max(0, Math.trunc(Number(fc?.rounds?.max) || 0));

        const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));
        const title = game.i18n.localize("DX3rd.Focus.EndCondition");
        const content = `
          <div class="dx3rd-focus-fail-v2" style="display:flex;flex-direction:column;gap:12px;">
            <div class="form-group" style="margin:0;">
              <label>${esc(game.i18n.localize("DX3rd.Focus.EndCondition"))}</label>
              <div class="form-fields">
                <select name="kind">
                  <option value="rounds" ${initialKind === "rounds" ? "selected" : ""}>${esc(
                    game.i18n.localize("DX3rd.Focus.FailKindRounds")
                  )}</option>
                  <option value="attempts" ${initialKind === "attempts" ? "selected" : ""}>${esc(
                    game.i18n.localize("DX3rd.Focus.FailKindAttempts")
                  )}</option>
                </select>
              </div>
            </div>

            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
              <div style="border:1px solid rgba(255,255,255,0.12);padding:10px;background:rgba(0,0,0,0.12);">
                <div style="font-weight:700;margin-bottom:6px;">${esc(game.i18n.localize("Basic.Current"))}</div>
                <input type="number" name="value" value="${esc(initialV)}" step="1" min="0" style="width:100%;" />
              </div>
              <div style="border:1px solid rgba(255,255,255,0.12);padding:10px;background:rgba(0,0,0,0.12);">
                <div style="font-weight:700;margin-bottom:6px;">${esc(game.i18n.localize("DX3rd.Focus.FailMax"))}</div>
                <input type="number" name="max" value="${esc(initialM)}" step="1" min="0" style="width:100%;" />
              </div>
            </div>
          </div>
        `;

        const picked = await DialogV2.wait({
          classes: ["dx3rd-fvtt", "dx3rd-system-dialog"],
          window: { title },
          position: { width: 520, height: "auto" },
          content,
          modal: true,
          rejectClose: false,
          buttons: [
            {
              action: "apply",
              label: game.i18n.localize("Basic.Confirm"),
              default: true,
              callback: (_event, button) => {
                const formEl = button?.form;
                const k = String(formEl?.elements?.kind?.value ?? "rounds").trim() === "attempts" ? "attempts" : "rounds";
                const v = formEl?.elements?.value?.valueAsNumber;
                const m = formEl?.elements?.max?.valueAsNumber;
                const value = Number.isFinite(v) ? Math.max(0, Math.trunc(v)) : 0;
                const max = Number.isFinite(m) ? Math.max(0, Math.trunc(m)) : 0;
                return { kind: k, value, max, didKindChange: k !== initialKind };
              }
            },
            {
              action: "cancel",
              label: game.i18n.localize("Basic.Cancel"),
              callback: () => null
            }
          ],
          render: (_event, html) => {
            const host = html instanceof HTMLElement ? html : html?.[0];
            const formEl = host?.querySelector?.("form.dialog-form");
            if (!(formEl instanceof HTMLFormElement)) return;
            // kind 변경 시 value/max는 유지(요청)
          }
        });
        if (!picked) return;

        /** @type {Record<string, unknown>} */
        const patch = { "system.focus.failCondition.kind": picked.kind };
        // value/max는 기존 값을 덮어쓰지 않고, 사용자가 입력한 값을 양쪽에 동일하게 반영한다.
        // (kind 전환에 따른 초기화/정리 동작은 하지 않음)
        patch["system.focus.failCondition.rounds.value"] = picked.value;
        patch["system.focus.failCondition.rounds.max"] = picked.max;
        patch["system.focus.failCondition.attempts.value"] = picked.value;
        patch["system.focus.failCondition.attempts.max"] = picked.max;
        await actor.update(patch);
      });

      applyKind();
    }

    /**
     * Focus 탭 전환(간단): primary 탭 바인딩과 동일 패턴.
     * @param {JQuery} $el
     */
    _bindFocusTabs($el) {
      const $nav = $el.find("nav.sheet-tabs.tabs[data-group='focus']");
      if (!$nav.length) return;
      const $panels = $el.find(".sheet-body .tab[data-group='focus']");
      $nav
        .find("a.item")
        .off("click.dx3rdFvttFocusTabs")
        .on("click.dx3rdFvttFocusTabs", (ev) => {
          ev.preventDefault();
          const name = ev.currentTarget?.dataset?.tab;
          if (!name) return;
          this._activeFocusTab = name;
          $nav.find("a.item").removeClass("active");
          $(ev.currentTarget).addClass("active");
          $panels.each((_, panel) => {
            const on = panel.dataset.tab === name;
            panel.classList.toggle("active", on);
          });
        });

      const activeName = this._activeFocusTab ?? "detail";
      const $tabLink = $nav.find(`a.item[data-tab='${activeName}']`);
      if ($tabLink.length) {
        $nav.find("a.item").removeClass("active");
        $tabLink.addClass("active");
        $panels.each((_, panel) => {
          const on = panel.dataset.tab === activeName;
          panel.classList.toggle("active", on);
        });
      }
    }
  }

  window.DX3rdSheets = Object.assign(window.DX3rdSheets || {}, {
    DX3rdFocusSheet
  });
})();

