/* global Hooks, foundry, game, ui, CONFIG, CONST */

(function () {
  const SYSTEM_ID = "dx3rd-fvtt";
  const FLAG_SCOPE = SYSTEM_ID;
  const CAROUSEL_ID = "dx3rd-fvtt-combat-carousel";

  function getCarouselSlotsMax() {
    try {
      const n = Math.trunc(Number(game.settings?.get?.(SYSTEM_ID, "combatCarouselSlotCount")));
      return n === 5 ? 5 : 7;
    } catch {
      return 7;
    }
  }

  /**
   * 표시 슬롯 수 규칙
   * - 1~3: 3
   * - 4~5: 5
   * - 6~7: 7
   * @param {number} visibleCount
   * @returns {number}
   */
  function getDisplaySlotCount(visibleCount) {
    const n = Math.max(0, Math.trunc(Number(visibleCount) || 0));
    if (n <= 3) return 3;
    const max = getCarouselSlotsMax();
    if (max <= 5) return 5;
    if (n <= 5) return 5;
    return max;
  }

  /** @param {Combatant} combatant @returns {boolean} */
  function isProcessCombatant(combatant) {
    return combatant?.getFlag?.(FLAG_SCOPE, "isProcessCombatant") === true;
  }

  /** @param {foundry.documents.Combat} combat @param {string} key @param {*} def */
  function fget(combat, key, def) {
    try {
      const v = combat?.getFlag?.(FLAG_SCOPE, key);
      return v === undefined ? def : v;
    } catch {
      return def;
    }
  }

  /**
   * @param {Combatant} c
   * @returns {boolean}
   */
  function isCarouselVisible(c) {
    if (!c) return false;
    if (isProcessCombatant(c)) return true;
    const actor = c.actor;
    if (!actor) return false;
    // 포커스는 턴/캐로설 대상이 아니다(헤더 버튼으로만 노출)
    if (actor.type === "focus") return false;
    const hp = Number(actor.system?.attributes?.hp?.value);
    if (Number.isFinite(hp) && hp <= 0) return false;
    if (!c.token) return false;
    return true;
  }

  /**
   * @param {foundry.documents.Combat} combat
   * @returns {foundry.documents.Actor|null}
   */
  function getFocusActorFromCombat(combat) {
    for (const c of combat?.combatants ?? []) {
      const a = c?.actor ?? null;
      if (a?.type === "focus") return a;
    }
    return null;
  }

  function buildFocusProgressGridHtml(actor) {
    const f = actor?.system?.focus ?? {};
    const max = Math.max(1, Math.min(50, Math.trunc(Number(f?.progress?.max) || 50)));
    const modeRaw = String(f?.progress?.mode ?? "").trim();
    const isDuel = modeRaw === "duel";
    const duel = f?.progress?.duel ?? {};
    const p = Math.max(
      0,
      Math.trunc(Number(isDuel ? duel?.playerValue : f?.progress?.value) || 0)
    );
    const gm = Math.max(0, Math.trunc(Number(isDuel ? duel?.enemyValue : 0) || 0));
    const check = f?.check ?? {};
    const fc = f?.failCondition ?? {};

    const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));

    const prefix = game.i18n.localize("DX3rd.Focus.Combat.FsCheckPrefix");
    const typeText = isDuel ? game.i18n.localize("DX3rd.CommonData.Difficultycompetition") : game.i18n.localize("Basic.None");
    const skillText = String(check?.skillKey ?? "").trim() || "—";
    const difficultyText = String(check?.difficulty ?? "").trim() || "—";
    const maxAttainmentText = String(check?.maxAttainment ?? "").trim() || "—";

    const kind = String(fc?.kind ?? "rounds").trim() === "attempts" ? "attempts" : "rounds";
    const value = Math.max(0, Math.trunc(Number(fc?.[kind]?.value) || 0));
    const m = Math.max(0, Math.trunc(Number(fc?.[kind]?.max) || 0));
    const endText =
      m > 0
        ? game.i18n.format(
            kind === "attempts"
              ? "DX3rd.Focus.EndConditionAttemptsValueMaxFormat"
              : "DX3rd.Focus.EndConditionRoundsValueMaxFormat",
            { v: value, m }
          )
        : game.i18n.localize("DX3rd.Focus.EndConditionUnset");

    const happeningEntries = Array.isArray(f?.happening?.table?.entries) ? f.happening.table.entries : [];
    const appliedHappenings = happeningEntries.filter((e) => e?.applyCheck === true);

    const cells = [];
    for (let i = 1; i <= 50; i++) {
      const hidden = i > max;
      let cls = "dx3rd-focus-sheet__cell";
      if (hidden) cls += " dx3rd-focus-sheet__cell--hidden";
      if (!hidden) {
        if (isDuel) {
          const inP = i <= p;
          const inGm = i <= gm;
          if (inP && inGm) cls += " dx3rd-focus-sheet__cell--both";
          else if (inP) cls += " dx3rd-focus-sheet__cell--player";
          else if (inGm) cls += " dx3rd-focus-sheet__cell--enemy";
        } else {
          if (i <= p) cls += " dx3rd-focus-sheet__cell--active";
        }
      }
      cells.push(`<div class="${cls}" aria-hidden="true"><span class="dx3rd-focus-sheet__cell-num">${i}</span></div>`);
    }

    return `
      <div class="dx3rd-focus-sheet__overlay">
        <div class="dx3rd-focus-sheet__overlay-name-row">
          <div class="dx3rd-focus-sheet__overlay-name" data-dx3rd-focus-open-sheet="1" data-actor-id="${esc(
            actor?.id ?? ""
          )}">
            <span class="dx3rd-focus-sheet__overlay-prefix">${esc(prefix)}</span>
            <span class="dx3rd-focus-sheet__overlay-name-text">${esc(actor?.name ?? "")}</span>
          </div>
          <div class="dx3rd-focus-sheet__overlay-end">${esc(endText)}</div>
        </div>
        <div class="dx3rd-focus-sheet__overlay-meta">
          <div class="dx3rd-focus-sheet__overlay-meta-item">
            <span class="dx3rd-focus-sheet__overlay-meta-label">${esc(game.i18n.localize("DX3rd.Focus.Type"))}</span>
            <span class="dx3rd-focus-sheet__overlay-meta-value">${esc(typeText)}</span>
          </div>
          <div class="dx3rd-focus-sheet__overlay-meta-item">
            <span class="dx3rd-focus-sheet__overlay-meta-label">${esc(game.i18n.localize("DX3rd.CommonData.Skill"))}</span>
            <span class="dx3rd-focus-sheet__overlay-meta-value">${esc(skillText)}</span>
          </div>
          <div class="dx3rd-focus-sheet__overlay-meta-item">
            <span class="dx3rd-focus-sheet__overlay-meta-label">${esc(game.i18n.localize("DX3rd.CommonData.Difficulty"))}</span>
            <span class="dx3rd-focus-sheet__overlay-meta-value">${esc(difficultyText)}</span>
          </div>
          <div class="dx3rd-focus-sheet__overlay-meta-item">
            <span class="dx3rd-focus-sheet__overlay-meta-label">${esc(game.i18n.localize("DX3rd.Focus.MaxAttainment"))}</span>
            <span class="dx3rd-focus-sheet__overlay-meta-value">${esc(maxAttainmentText)}</span>
          </div>
        </div>
        ${
          appliedHappenings.length
            ? `<div class="dx3rd-focus-sheet__overlay-applied" role="note" aria-label="${esc(
                game.i18n.localize("DX3rd.Focus.TabHappening")
              )}">
              ${appliedHappenings
                .map((e) => {
                  const resolved = String(e?._resolvedText ?? "").trim();
                  const text = resolved || String(e?.text ?? "").trim() || "—";
                  return `<div class="dx3rd-focus-sheet__overlay-applied-line">• ${esc(text)}</div>`;
                })
                .join("")}
            </div>`
            : ""
        }
        <div class="dx3rd-focus-sheet__progress-grid" role="grid" aria-label="${esc(
          game.i18n.localize("DX3rd.Focus.Combat.ProgressPreviewAria")
        )}">
          ${cells.join("")}
        </div>
      </div>
    `;
  }

  async function promptFocusAdvanceDelta() {
    const OD = window.DX3rdOverlayDialog;
    if (!OD?.wait) return null;
    const title = game.i18n.localize("DX3rd.Focus.Combat.AdvancePromptTitle");
    const help = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Focus.Combat.AdvancePromptHelp"));
    const out = await OD.wait({
      id: "dx3rd-overlay-focus-advance",
      title,
      width: 360,
      content: `<div style="display:flex;flex-direction:column;gap:8px;">
        <div>${help}</div>
        <input id="dx3rd-focus-advance-delta" type="number" inputmode="numeric" step="1" style="width:100%;" />
      </div>`,
      buttons: [
        {
          label: game.i18n.localize("Basic.Confirm"),
          callback: () => {
            const el = /** @type {HTMLInputElement|null} */ (document.getElementById("dx3rd-focus-advance-delta"));
            const raw = Number(el?.value);
            if (!Number.isFinite(raw)) return null;
            return Math.trunc(raw);
          }
        },
        { label: game.i18n.localize("Basic.Cancel"), callback: () => null, default: true }
      ]
    });
    if (out === null || out === undefined) return null;
    return Number.isFinite(Number(out)) ? Math.trunc(Number(out)) : null;
  }

  async function applyFocusAdvance(actor, side, delta) {
    if (!actor || actor.type !== "focus") return false;
    if (!game.user?.isGM) return false;
    const f = actor.system?.focus ?? {};
    const p = f.progress ?? {};
    const max = Math.max(1, Math.min(50, Math.trunc(Number(p.max) || 50)));
    const isDuel = String(p.mode ?? "").trim() === "duel";
    const n = Math.trunc(Number(delta) || 0);

    /** @type {Record<string, unknown>} */
    const patch = {};
    let chatKey = "DX3rd.Focus.Combat.AdvanceChatFormat";
    let chatVariant = "focus-player";

    const focusState = String(f?.state ?? "").trim();
    const alreadyEnded = focusState === "ended";
    if (alreadyEnded) return false;

    // 종료 조건이 판정 횟수라면, "진행 입력 확정"마다 value +1 (0/음수 포함)
    const fc = f.failCondition ?? {};
    const fcKind = String(fc.kind ?? "rounds").trim() === "attempts" ? "attempts" : "rounds";
    const didAttemptInc = fcKind === "attempts";
    let willEndByAttempts = false;
    let endAttemptsN = 0;
    if (fcKind === "attempts") {
      const curV = Math.max(0, Math.trunc(Number(fc?.attempts?.value) || 0));
      const mx = Math.max(0, Math.trunc(Number(fc?.attempts?.max) || 0));
      const nextV = curV + 1; // max를 넘을 수 있음
      patch["system.focus.failCondition.attempts.value"] = nextV;
      endAttemptsN = nextV;
      willEndByAttempts = mx > 0 && nextV === mx;
      if (willEndByAttempts) patch["system.focus.state"] = "ended";
    }

    if (isDuel) {
      const duel = p.duel ?? {};
      const curP = Math.max(0, Math.trunc(Number(duel.playerValue) || 0));
      const curG = Math.max(0, Math.trunc(Number(duel.enemyValue) || 0));
      if (side === "gm") {
        patch["system.focus.progress.duel.enemyValue"] = Math.max(0, Math.min(max, curG + n));
        chatKey = "DX3rd.Focus.Combat.AdvanceChatGmFormat";
        chatVariant = "focus-gm";
      } else {
        patch["system.focus.progress.duel.playerValue"] = Math.max(0, Math.min(max, curP + n));
        chatKey = "DX3rd.Focus.Combat.AdvanceChatPlayerFormat";
        chatVariant = "focus-player";
      }
    } else {
      const cur = Math.max(0, Math.trunc(Number(p.value) || 0));
      patch["system.focus.progress.value"] = Math.max(0, Math.min(max, cur + n));
      chatKey = "DX3rd.Focus.Combat.AdvanceChatFormat";
      chatVariant = "focus-player";
    }

    try {
      await actor.update(patch);
      const d = n >= 0 ? `+${n}` : String(n);
      const suffix = didAttemptInc
        ? ` (${foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Focus.Combat.AdvanceChatAttemptsSuffix"))})`
        : "";
      const line = foundry.utils.escapeHTML(game.i18n.format(chatKey, { name: actor?.name ?? "", d })) + suffix;
      if (typeof window.DX3rdSystemChat?.post === "function") {
        // 포트레잇 없이 출력
        await window.DX3rdSystemChat.post(line, { variant: chatVariant });
      }

      // 판정 횟수 종료 조건에 도달하면 종료 메시지 출력(챗 시스템, GM/토큰 무시)
      if (willEndByAttempts) {
        try {
          const systemChat = window.DX3rdSystemChat;
          if (typeof systemChat?.post === "function") {
            const nameEsc = foundry.utils.escapeHTML(String(actor.name ?? ""));
            const reason = foundry.utils.escapeHTML(
              game.i18n.format("DX3rd.Focus.Combat.EndByAttemptsFormat", { n: endAttemptsN })
            );
            const head = game.i18n.format("DX3rd.Focus.Combat.EndChatHeadFormat", { name: nameEsc, reason });
            const f2 = actor.system?.focus ?? {};
            const p2 = f2.progress ?? {};
            const maxP = Math.max(1, Math.min(50, Math.trunc(Number(p2?.max) || 50)));
            const mode = String(p2?.mode ?? "single").trim() === "duel" ? "duel" : "single";
            const lines = [`・${foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Focus.ProgressMax"))}: ${maxP}`];
            if (mode === "duel") {
              const d2 = p2.duel ?? {};
              const pv = Math.max(0, Math.trunc(Number(d2?.playerValue) || 0));
              const ev = Math.max(0, Math.trunc(Number(d2?.enemyValue) || 0));
              lines.push(
                `・${foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Focus.Combat.EndLinePlayerProgress"))}: ${pv}`
              );
              lines.push(`・${foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Focus.Combat.EndLineGmProgress"))}: ${ev}`);
            } else {
              const cv = Math.max(0, Math.trunc(Number(p2?.value) || 0));
              lines.push(
                `・${foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Focus.Combat.EndLineCurrentProgress"))}: ${cv}`
              );
            }
            await systemChat.post(`${head}\n${lines.join("\n")}`, { gmOnly: true, variant: "focus-neutral" });
          }
        } catch (_e) {
          /* ignore */
        }
      }
      return true;
    } catch (e) {
      console.error("dx3rd-fvtt | focus advance failed", e);
      ui.notifications?.error?.(e?.message ?? String(e));
      return false;
    }
  }

  async function openFocusProgressOverlay(actor) {
    const OD = window.DX3rdOverlayDialog;
    if (!OD?.wait) return;
    const isGM = !!game.user?.isGM;
    const f = actor?.system?.focus ?? {};
    const isDuel = String(f?.progress?.mode ?? "").trim() === "duel";

    /** @type {Array<any>} */
    const buttons = [];
    if (isGM) {
      if (isDuel) {
        buttons.push({
          label: game.i18n.localize("DX3rd.Focus.Combat.AdvancePlayer"),
          callback: async () => {
            const delta = await promptFocusAdvanceDelta();
            if (delta === null) return null;
            await applyFocusAdvance(actor, "player", delta);
            await openFocusProgressOverlay(actor);
            return "advance";
          }
        });
        buttons.push({
          label: game.i18n.localize("DX3rd.Focus.Combat.AdvanceGm"),
          callback: async () => {
            const delta = await promptFocusAdvanceDelta();
            if (delta === null) return null;
            await applyFocusAdvance(actor, "gm", delta);
            await openFocusProgressOverlay(actor);
            return "advance";
          }
        });
      } else {
        buttons.push({
          label: game.i18n.localize("DX3rd.Focus.Combat.Advance"),
          callback: async () => {
            const delta = await promptFocusAdvanceDelta();
            if (delta === null) return null;
            await applyFocusAdvance(actor, "player", delta);
            await openFocusProgressOverlay(actor);
            return "advance";
          }
        });
      }
    }

    await OD.wait({
      id: "dx3rd-overlay-focus-progress",
      title: game.i18n.format("DX3rd.Focus.Combat.FsCheckTitleFormat", { name: actor?.name ?? "" }),
      width: 520,
      content: buildFocusProgressGridHtml(actor),
      buttons,
      onRender: ({ panel, body }) => {
        if (!isGM) return;
        const el = body?.querySelector?.("[data-dx3rd-focus-open-sheet='1']") ?? null;
        if (!(el instanceof HTMLElement)) return;
        el.classList.add("dx3rd-focus-sheet__overlay-name--clickable");
        const onClick = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          try {
            actor?.sheet?.render?.(true);
          } catch (_e) {
            /* ignore */
          }
          try {
            panel?.querySelector?.(".dx3rd-overlay-dialog__close")?.dispatchEvent?.(new MouseEvent("click", { bubbles: true }));
          } catch (_e) {
            /* ignore */
          }
        };
        el.addEventListener("click", onClick);
        el.addEventListener("keydown", (ev) => {
          if (ev.key !== "Enter" && ev.key !== " ") return;
          onClick(ev);
        });
      }
    });
  }

  /**
   * @param {foundry.documents.Combat} combat
   * @returns {Combatant[]}
   */
  function buildVisibleTurns(combat) {
    const turns = combat?.turns;
    if (!turns || !turns.length) return [];
    return turns.filter((c) => isCarouselVisible(c));
  }

  /**
   * 가시 combatant 목록(턴 순)에서 **현재 턴**을 **항상 중앙**에 두고,
   * 좌우는 **전/후(턴 한 바퀴, 순환)** — `lichsoma-dx3rd-hud` `renderCarousel`과 동일 원리.
   *
   * @param {Combatant[]} visible
   * @param {Combatant | null} current
   * @param {number} [displayCount]
   * @returns {{ slots: (Combatant|null)[], focusSlot: number }}
   */
  function getCenteredRingSlots(visible, current, displayCount) {
    const dc = Math.max(1, Math.trunc(Number(displayCount) || getCarouselSlotsMax()));
    const slots = Array.from({ length: dc }, () => null);
    const n = visible.length;
    if (n === 0) return { slots, focusSlot: -1 };
    const idxV = current ? visible.findIndex((c) => c.id === current.id) : -1;
    // 참조 모듈: 현재 턴을 못 찾으면 0
    const currentIndex = idxV >= 0 ? idxV : 0;
    const sideCount = Math.floor((dc - 1) / 2);
    const focusSlot = sideCount;
    let o = 0;
    for (let offset = -sideCount; offset <= sideCount; offset++) {
      let index = currentIndex + offset;
      while (index < 0) index += n;
      index = index % n;
      slots[o] = visible[index] ?? null;
      o++;
    }
    return { slots, focusSlot: idxV >= 0 ? focusSlot : -1 };
  }

  /**
   * @param {foundry.documents.Actor} actor
   * @returns {boolean}
   */
  function actorInViewedCombat(actor) {
    const combat = game.combat;
    if (!combat || !actor?.id) return false;
    for (const c of combat.combatants ?? []) {
      if (c.actor?.id === actor.id) return true;
    }
    return false;
  }

  class DX3rdCombatCarousel {
    constructor() {
      this._root = null;
      this._debounce = null;
      this._menu = null;
      this._onResize = this._onResize.bind(this);
      /** @type {string | null} */
      this._lastCenteredCombatantId = null;
    }

    mount() {
      if (this._root) return;
      const el = document.createElement("div");
      el.id = CAROUSEL_ID;
      el.className = "dx3rd-combat-carousel";
      el.setAttribute("role", "region");
      el.setAttribute("aria-label", game.i18n.localize("DX3rd.Carousel.AriaLabel"));
      const parent = document.getElementById("ui-bottom");
      (parent || document.getElementById("interface") || document.body).appendChild(el);
      this._root = el;
      this._attachHotbarObserver();
      this._bindGlobalCloseMenu();
      this._subscribeHooks();
      this.render();
    }

    _bindGlobalCloseMenu() {
      document.addEventListener("click", () => this._closeMenu());
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape") this._closeMenu();
      });
    }

    _attachHotbarObserver() {
      const hotbar = document.getElementById("hotbar");
      if (hotbar && "ResizeObserver" in window) {
        const ro = new ResizeObserver(() => this._onResize());
        ro.observe(hotbar);
        this._onResize();
        this._ro = ro;
        this._hotbar = hotbar;
      } else {
        this._onResize();
      }
    }

    _onResize() {
      if (!this._root) return;
      const hotbar = this._hotbar || document.getElementById("hotbar");
      const h = hotbar ? hotbar.getBoundingClientRect().height : 0;
      this._root.style.setProperty("--dx3rd-carousel-pad", `${h + 20}px`);
    }

    _subscribeHooks() {
      const schedule = () => this.scheduleRender();
      const list = [
        "updateCombat",
        "combatStart",
        "createCombat",
        "deleteCombat",
        "createCombatant",
        "updateCombatant",
        "deleteCombatant"
      ];
      for (const h of list) {
        Hooks.on(h, () => {
          schedule();
        });
      }
      Hooks.on("updateActor", (actor, ch) => {
        if (!actorInViewedCombat(actor)) return;
        if (foundry.utils.hasProperty(ch, "system.conditions") || foundry.utils.hasProperty(ch, "system.attributes.hp")) {
          schedule();
        }
      });
      Hooks.on("updateToken", (tokenDoc) => {
        const combat = game.combat;
        if (!combat || !tokenDoc?.id) return;
        for (const c of combat.combatants ?? []) {
          if (c.tokenId === tokenDoc.id) {
            schedule();
            break;
          }
        }
      });
    }

    /**
     * @param {foundry.documents.Combat} [combat]
     * @returns {foundry.documents.Combatant | null}
     */
    _getCurrentTurnCombatant(combat) {
      const c = combat || game.combat;
      if (!c) return null;
      return c.turn !== null && c.turn !== undefined ? c.combatant ?? null : null;
    }

    /**
     * 이니셔티브 프로세스(턴 없음)에서는 캐러셀이 0번(셋업)으로 튀지 않도록
     * 직전 중심 combatant를 유지한다.
     * @param {foundry.documents.Combat} combat
     * @param {Combatant[]} visible
     * @returns {Combatant | null}
     */
    _getCarouselCenterCombatant(combat, visible) {
      const current = this._getCurrentTurnCombatant(combat);
      if (current) return current;

      const phase = fget(combat, "phase", "");
      if (phase === "initiative" && this._lastCenteredCombatantId) {
        const keep = visible.find((c) => c.id === this._lastCenteredCombatantId) ?? null;
        if (keep) return keep;
      }
      return null;
    }

    _closeMenu() {
      if (this._menu) {
        this._menu.remove();
        this._menu = null;
      }
    }

    _showContextMenu(clientX, clientY, items) {
      this._closeMenu();
      if (!items.length) return;
      const nav = document.createElement("nav");
      nav.className = "dx3rd-combat-carousel__context";
      for (const it of items) {
        if (it === null) {
          const hr = document.createElement("div");
          hr.className = "dx3rd-combat-carousel__context-sep";
          nav.appendChild(hr);
          continue;
        }
        const a = document.createElement("button");
        a.type = "button";
        a.className = "dx3rd-combat-carousel__context-item";
        a.textContent = it.name;
        a.addEventListener("click", (e) => {
          e.stopPropagation();
          this._closeMenu();
          const ret = it.callback();
          if (ret && typeof ret.then === "function") {
            void ret.catch((err) => {
              console.error("dx3rd-fvtt | carousel context", err);
              ui.notifications?.error?.(err?.message ?? String(err));
            });
          }
        });
        nav.appendChild(a);
      }
      document.body.appendChild(nav);
      const pad = 8;
      const rect = nav.getBoundingClientRect();
      let x = clientX;
      let y = clientY;
      if (x + rect.width > window.innerWidth) x = window.innerWidth - rect.width - pad;
      if (y + rect.height > window.innerHeight) y = window.innerHeight - rect.height - pad;
      nav.style.left = `${x}px`;
      nav.style.top = `${y}px`;
      this._menu = nav;
    }

    _buildContextForCombatant(combat, combatant) {
      const { DialogV2 } = foundry.applications.api;
      /** @type {{ name: string, callback: () => void|Promise<void> }[]} */
      const out = [];
      if (!combatant) return out;
      // 셋업/클린업(프로세스)에서는 컨텍스트 메뉴를 표시하지 않는다.
      if (isProcessCombatant(combatant)) return out;
      if (!isProcessCombatant(combatant)) {
        const actor = combatant.actor;
        if (actor?.canUserModify?.(game.user, "update")) {
          if (actor.system?.conditions?.actionEnd?.active === true) {
            out.push({
              name: game.i18n.localize("DX3rd.Carousel.ContextClearActionEnd"),
              callback: async () => {
                try {
                  await actor.update(
                    { "system.conditions.actionEnd.active": false, "system.conditions.actionEnd.value": null },
                    { dx3rdSilentConditionDialog: true }
                  );
                } catch (err) {
                  console.error("dx3rd-fvtt | carousel clear action end", err);
                  ui.notifications?.error?.(err?.message ?? String(err));
                }
              }
            });
          }
        }
      }
      if (game.user.isGM) {
        out.push({
          name: game.i18n.localize("DX3rd.Carousel.ContextRerollInit"),
          callback: async () => {
            try {
              await combat.rollInitiative([combatant.id]);
            } catch (err) {
              console.error("dx3rd-fvtt | carousel roll initiative", err);
              ui.notifications?.error?.(err?.message ?? String(err));
            }
          }
        });
        out.push({
          name: game.i18n.localize("DX3rd.Carousel.ContextRemoveFromCombat"),
          callback: async () => {
            const ok = await DialogV2?.confirm({
              window: { title: game.i18n.localize("DX3rd.Carousel.ContextRemoveFromCombat") },
              content: `<p>${game.i18n.localize("DX3rd.Carousel.RemoveCombatantConfirmContent")}</p>`,
              modal: true,
              rejectClose: false,
              yes: { label: game.i18n.localize("Basic.Confirm") },
              no: { label: game.i18n.localize("Basic.Cancel"), default: true }
            });
            if (!ok) return;
            try {
              await combatant.delete();
            } catch (err) {
              console.error("dx3rd-fvtt | carousel remove combatant", err);
              ui.notifications?.error?.(err?.message ?? String(err));
            }
          }
        });
      }
      return out;
    }

    render() {
      if (!this._root) return;
      if (!game.settings?.get?.(SYSTEM_ID, "combatCarouselEnabled")) {
        this._root.style.display = "none";
        this._root.replaceChildren();
        this._closeMenu();
        return;
      }
      this._root.style.display = "";
      this._onResize();
      const combat = game.combat;
      this._root.replaceChildren();
      this._closeMenu();
      if (!combat) {
        // 전투가 없으면 UI가 화면 상호작용을 방해하지 않도록 숨긴다.
        this._root.style.display = "none";
        return;
      }
      const isGM = game.user.isGM;

      // 전투 시작 전: 슬롯 대신 준비 안내만 표시
      if (!combat.started) {
        const prep = document.createElement("div");
        prep.className = "dx3rd-combat-carousel__prep";
        prep.setAttribute("role", "button");
        prep.setAttribute("tabindex", "0");
        prep.innerHTML = `<i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><span>${foundry.utils.escapeHTML(
          game.i18n.localize("DX3rd.Carousel.Prep")
        )}</span>`;
        const start = async () => {
          if (!isGM) {
            ui.notifications?.warn?.(game.i18n.localize("DX3rd.DisableHooks.WarnGMOnly"));
            return;
          }
          try {
            await combat.startCombat();
          } catch (err) {
            console.error("dx3rd-fvtt | carousel start", err);
            ui.notifications?.error?.(err?.message ?? String(err));
          }
        };
        prep.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          void start();
        });
        prep.addEventListener("keydown", (e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          e.stopPropagation();
          void start();
        });
        this._root.appendChild(prep);
        return;
      }

      const top = document.createElement("div");
      top.className = "dx3rd-combat-carousel__head";
      const round = document.createElement("div");
      round.className = "dx3rd-combat-carousel__round";
      const rtext = document.createElement("span");
      rtext.className = "dx3rd-combat-carousel__round-text";
      rtext.textContent = game.i18n.format("DX3rd.Combat.Round", { round: combat.round || 0 });
      round.appendChild(rtext);
      top.appendChild(round);
      this._root.appendChild(top);

      const visible = buildVisibleTurns(combat);
      const displayCount = getDisplaySlotCount(visible.length);
      const current = this._getCarouselCenterCombatant(combat, visible);
      const { slots, focusSlot } = getCenteredRingSlots(visible, current, displayCount);
      if (current) this._lastCenteredCombatantId = current.id;
      const wrap = document.createElement("div");
      wrap.className = "dx3rd-combat-carousel__track-wrap";

      const left = document.createElement("div");
      left.className = "dx3rd-combat-carousel__ctrl dx3rd-combat-carousel__ctrl--left";

      const right = document.createElement("div");
      right.className = "dx3rd-combat-carousel__ctrl dx3rd-combat-carousel__ctrl--right";

      const track = document.createElement("div");
      track.className = "dx3rd-combat-carousel__track";
      for (let i = 0; i < displayCount; i++) {
        const c = slots[i];
        const focus = i === focusSlot;
        const card = this._buildCard(c, focus, i, combat);
        track.appendChild(card);
      }
      wrap.appendChild(left);
      wrap.appendChild(track);
      wrap.appendChild(right);

      // 포커스 전투: 전투 종료 버튼(우측 상단)의 반대쪽(좌측 상단)에 진행도 프리뷰 버튼
      // - 모든 유저에게 "확인" 버튼은 보이되, "진행" 버튼은 오버레이 내부에서 GM만 노출
      if (combat.started) {
        const focusActor = getFocusActorFromCombat(combat);
        if (focusActor) {
          const focusB = this._button("fa-chess-board", "DX3rd.Focus.Combat.ProgressPreviewTooltip", () => {
            void openFocusProgressOverlay(focusActor);
          });
          focusB.classList.add("dx3rd-combat-carousel__btn--focus");
          left.appendChild(focusB);
        }
      }

      if (isGM && combat.started) {
        const prevB = this._button("fa-undo", "DX3rd.Carousel.TooltipPrev", async () => {
          try {
            await combat.previousTurn();
          } catch (err) {
            console.error("dx3rd-fvtt | carousel previous", err);
            ui.notifications?.error?.(err?.message ?? String(err));
          }
        });
        prevB.classList.add("dx3rd-combat-carousel__btn--prev");

        const nextB = this._button("fa-step-forward", "DX3rd.Carousel.TooltipNext", async () => {
          try {
            await combat.nextTurn();
          } catch (err) {
            console.error("dx3rd-fvtt | carousel next", err);
            ui.notifications?.error?.(err?.message ?? String(err));
          }
        });
        nextB.classList.add("dx3rd-combat-carousel__btn--next");

        const endB = this._button("fa-stop", "DX3rd.Combat.End", async () => {
          try {
            await combat.endCombat();
          } catch (err) {
            console.error("dx3rd-fvtt | carousel end", err);
            ui.notifications?.error?.(err?.message ?? String(err));
          }
        });
        endB.classList.add("dx3rd-combat-carousel__btn--end");

        left.appendChild(prevB);
        right.appendChild(endB);
        right.appendChild(nextB);
      }

      this._root.appendChild(wrap);
    }

    /**
     * @param {Combatant | null} c
     * @param {boolean} isFocus
     * @param {number} _slotIndex
     * @param {foundry.documents.Combat} combat
     */
    _buildCard(c, isFocus, _slotIndex, combat) {
      const el = document.createElement("div");
      el.className = "dx3rd-combat-carousel__slot";
      if (!c) {
        el.classList.add("dx3rd-combat-carousel__slot--empty");
        return el;
      }
      if (isFocus) el.classList.add("dx3rd-combat-carousel__slot--active");
      /** @type {string} */
      let imgUrl;
      if (isProcessCombatant(c)) {
        imgUrl = c.img || "icons/svg/clockwork.svg";
      } else {
        const a = c.actor;
        imgUrl =
          a?.img ||
          (typeof CONST !== "undefined" && CONST?.DEFAULT_TOKEN) ||
          (CONFIG?.defaultToken ?? "icons/svg/mystery-man.svg");
      }
      const img = document.createElement("img");
      img.className = "dx3rd-combat-carousel__img";
      img.src = imgUrl;
      img.alt = "";
      img.loading = "lazy";
      const cap = document.createElement("div");
      cap.className = "dx3rd-combat-carousel__name";
      cap.textContent = c.name || "";
      if (!isProcessCombatant(c)) {
        const init = c.initiative;
        if (init !== null && init !== undefined && !Number.isNaN(Number(init))) {
          const ini = document.createElement("div");
          ini.className = "dx3rd-combat-carousel__init";
          ini.textContent = String(init);
          el.appendChild(ini);
        }
      }
      if (!isProcessCombatant(c) && c.actor?.system?.conditions?.actionEnd?.active === true) {
        el.classList.add("dx3rd-combat-carousel__slot--ended");
      }
      el.appendChild(img);
      el.appendChild(cap);
      const menuItems = this._buildContextForCombatant(combat, c);
      el.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!menuItems.length) {
          this._closeMenu();
          return;
        }
        this._showContextMenu(e.clientX, e.clientY, menuItems);
      });
      return el;
    }

    _button(icon, titleKey, onClick) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "dx3rd-combat-carousel__btn";
      b.title = game.i18n.localize(titleKey);
      b.innerHTML = `<i class="fas ${icon}"></i>`;
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        onClick();
      });
      return b;
    }

    _buildEmpty(msgKey) {
      const p = document.createElement("p");
      p.className = "dx3rd-combat-carousel__empty";
      p.textContent = game.i18n.localize(msgKey);
      return p;
    }

    scheduleRender() {
      if (this._debounce) window.clearTimeout(this._debounce);
      this._debounce = window.setTimeout(() => {
        this._debounce = null;
        this.render();
      }, 80);
    }
  }

  const manager = new DX3rdCombatCarousel();
  Hooks.once("ready", () => {
    if (!game.user) return;
    manager.mount();
  });

  window.DX3rdCombatCarousel = { scheduleRender: () => manager.scheduleRender() };
})();
