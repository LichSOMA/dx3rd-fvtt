/* global Hooks, foundry, game, ui */

(function () {
  const SYSTEM_ID = "dx3rd-fvtt";

  const UI_ID = "dx3rd-action-ui-side-control";

  const TIMING_ORDER = [
    "setup",
    "initiative",
    "minor",
    "major",
    "reaction",
    "auto",
    "cleanup",
    "constant",
    "reference"
  ];

  const TIMING_LABEL_KEYS = {
    setup: "DX3rd.Timings.Setup",
    initiative: "DX3rd.Timings.Initiative",
    minor: "DX3rd.Timings.Minor",
    major: "DX3rd.Timings.Major",
    reaction: "DX3rd.Timings.Reaction",
    auto: "DX3rd.Timings.Auto",
    cleanup: "DX3rd.Timings.Cleanup",
    constant: "DX3rd.Timings.Always",
    reference: "DX3rd.CommonData.Refer"
  };

  const ABILITY_LABEL_KEYS = {
    body: "DX3rd.Body",
    sense: "DX3rd.Sense",
    mind: "DX3rd.Mind",
    social: "DX3rd.Social"
  };

  const STAT_SKILLS_MAP = {
    body: ["melee", "evade", "ride"],
    sense: ["ranged", "perception", "art"],
    mind: ["rc", "will", "knowledge"],
    social: ["negotiation", "procure", "info"]
  };

  const STATUS_BUTTONS = [
    { id: "poisoned", labelKey: "DX3rd.Conditions.Poisoned" },
    { id: "hatred", labelKey: "DX3rd.Conditions.Hatred" },
    { id: "fear", labelKey: "DX3rd.Conditions.Fear" },
    { id: "rigor", labelKey: "DX3rd.Conditions.Rigor" },
    { id: "pressure", labelKey: "DX3rd.Conditions.Pressure" },
    { id: "dazed", labelKey: "DX3rd.Conditions.Dazed" },
    { id: "berserk", labelKey: "DX3rd.Conditions.Berserk" }
  ];

  function L(key) {
    try {
      return game.i18n?.localize ? game.i18n.localize(key) : key;
    } catch {
      return key;
    }
  }

  function esc(s) {
    return foundry.utils.escapeHTML(String(s ?? ""));
  }

  function actionUiSoundsEnabled() {
    try {
      return game.settings?.get?.(SYSTEM_ID, "actionUiSoundsEnabled") !== false;
    } catch (_e) {
      return true;
    }
  }

  /** @param {string} src */
  function playLocalSound(src) {
    if (!actionUiSoundsEnabled()) return;
    const s = String(src ?? "").trim();
    if (!s) return;
    try {
      const AudioHelper = foundry.audio?.AudioHelper;
      if (AudioHelper?.play) {
        // local only (no socket broadcast)
        void AudioHelper.play({ src: s, volume: 0.8, loop: false }, false);
        return;
      }
    } catch (_e) {
      /* ignore */
    }
  }

  function nameBeforePipe(name) {
    const s = String(name ?? "").trim();
    if (!s) return "";
    const i = s.indexOf("|");
    return (i >= 0 ? s.slice(0, i) : s).trim();
  }

  function getUiParent() {
    return document.getElementById("interface") || document.body;
  }

  function getControlledToken() {
    const controlled = canvas?.tokens?.controlled ?? [];
    return controlled.length ? controlled[0] : null;
  }

  function isCombatStarted() {
    const c = game.combat ?? null;
    return Boolean(c && c.started);
  }

  /**
   * `updateCombat` 시 액션 UI를 갱신할지.
   * 전투 트랙만 생성된 상태(`started === false`)에서는 started가 켜지기 전까지 갱신하지 않음(createCombat만으로는 이 훅도 불필요).
   * 전투 진행 중에는 턴·라운드·플래그(페이즈 등) 변경 시 갱신.
   * @param {Combat|null} combat 훅에서 넘어온 전투 문서(갱신 반영 후)
   * @param {object} changes 부분 업데이트 객체
   */
  function shouldScheduleActionUiOnCombatUpdate(combat, changes) {
    if (!changes || typeof changes !== "object") return false;
    if (foundry.utils.hasProperty(changes, "started")) return true;
    const c = combat ?? game.combat ?? null;
    if (!c?.started) return false;
    if (foundry.utils.hasProperty(changes, "turn")) return true;
    if (foundry.utils.hasProperty(changes, "round")) return true;
    if (foundry.utils.hasProperty(changes, "flags")) return true;
    return false;
  }

  /** 비전투일 때 스택에 전투 전용 메뉴가 남아 있으면 비전투 루트로 되돌려야 함 */
  function menuStackHasCombatOnlyEntries(stack) {
    if (!Array.isArray(stack)) return false;
    for (const m of stack) {
      const k = String(m?.kind ?? "");
      if (k === "combat-root" || k === "combat-timing" || k === "combat-condition-clear" || k === "etc-combat") return true;
      if (m?.fromCombatProcess === true) return true;
    }
    return false;
  }

  function getCombatPhase(combat) {
    const c = combat ?? game.combat ?? null;
    if (!c) return "";
    try {
      const p = String(c.getFlag?.(SYSTEM_ID, "phase") ?? "").trim();
      return p === "setup" || p === "initiative" || p === "main" || p === "cleanup" ? p : "";
    } catch (_e) {
      return "";
    }
  }

  function getActiveMainCombatantId(combat) {
    const c = combat ?? game.combat ?? null;
    if (!c) return "";
    try {
      return String(c.getFlag?.(SYSTEM_ID, "activeMainCombatantId") ?? "").trim();
    } catch (_e) {
      return "";
    }
  }

  function getActiveMainActor(combat) {
    const c = combat ?? game.combat ?? null;
    const id = getActiveMainCombatantId(c);
    if (!c || !id) return null;
    const cb = c.combatants?.get?.(id) ?? c.combatants?.find?.((x) => String(x?.id ?? "") === id);
    return cb?.actor ?? null;
  }

  function isProcessCombatant(combatant) {
    try {
      return combatant?.getFlag?.(SYSTEM_ID, "isProcessCombatant") === true;
    } catch (_e) {
      return false;
    }
  }

  function ritualSpellKinds() {
    return new Set(["ritual", "ritualKeep", "curseRitual", "summonRitual", "evocationRitual"]);
  }

  function isRitualSpell(it) {
    return ritualSpellKinds().has(String(it?.system?.spelltype ?? "").trim());
  }

  function spellsForCombatTiming(actor, timingBucket) {
    // 마이너/메이저에서만: "의식류 제외" + timing 매칭
    const t = String(timingBucket ?? "").trim();
    if (t !== "minor" && t !== "major") return [];
    const spells = itemsOfType(actor, "spell");
    return spells.filter((it) => timingBucketMatches(t, it) && !isRitualSpell(it));
  }

  /**
   * 액터 시트와 동일 판정(`dx3rdItemUseExhausted`).
   * @param {{ type?: string; system?: any } | null} item
   */
  function isItemExhausted(item) {
    if (item?.type === "lois" && item.system?.sublimation === true) return true;
    if (item?.type === "weapon" && item.system?.broken === true) return true;
    if (item?.type === "vehicle" && item.system?.broken === true) return true;
    if (item?.type === "protect" && item.system?.broken === true) return true;

    const used = item?.system?.used;
    if (!used || typeof used !== "object") return false;
    const useTracked =
      typeof window.DX3rdItemUtils?.itemUsedResetTracksUses === "function"
        ? window.DX3rdItemUtils.itemUsedResetTracksUses(used.reset)
        : (() => {
            const r = String(used.reset ?? "").trim();
            return r !== "" && r !== "-";
          })();
    const state = Math.trunc(Number(used.state) || 0);
    const dm = used.displayMax;
    const maxN = Number.isFinite(Number(dm)) ? Number(dm) : Number(used.max) || 0;
    const useExhausted = useTracked && maxN > 0 && state >= maxN;

    if (item.type !== "weapon") return useExhausted;

    const attackTracked =
      typeof window.DX3rdItemUtils?.itemUsedResetTracksUses === "function"
        ? window.DX3rdItemUtils.itemUsedResetTracksUses(used.attackReset)
        : (() => {
            const ar = String(used.attackReset ?? "").trim();
            return ar !== "" && ar !== "-";
          })();
    const attackState = Math.trunc(Number(used.attackState) || 0);
    const adm = used.attackDisplayMax;
    const attackMaxN = Number.isFinite(Number(adm)) ? Number(adm) : Number(used.attackMax) || 0;
    const attackExhausted = attackTracked && attackMaxN > 0 && attackState >= attackMaxN;
    if (useTracked && attackTracked) return useExhausted && attackExhausted;
    return false;
  }

  function isValidItemForButtons(item) {
    if (!item) return false;
    if (item.system?.broken === true) return false;
    if (isItemExhausted(item)) return false;
    return true;
  }

  function actorHasAnyItem(actor, types) {
    if (!actor?.items) return false;
    for (const it of actor.items) {
      if (!types.includes(it.type)) continue;
      if (!isValidItemForButtons(it)) continue;
      return true;
    }
    return false;
  }

  function sortByActorSheetOrder(items) {
    const list = Array.isArray(items) ? items.slice() : [];
    return list.sort((a, b) => {
      const sa = Number(a?.sort) || 0;
      const sb = Number(b?.sort) || 0;
      if (sa !== sb) return sa - sb;
      const na = String(a?.name ?? "");
      const nb = String(b?.name ?? "");
      return na.localeCompare(nb, ["ko", "en"], { numeric: true, sensitivity: "base" });
    });
  }

  function itemsOfType(actor, type) {
    if (!actor?.items) return [];
    return sortByActorSheetOrder(actor.items.filter((it) => it?.type === type && isValidItemForButtons(it)));
  }

  function itemsOfTypes(actor, types) {
    if (!actor?.items) return [];
    return sortByActorSheetOrder(actor.items.filter((it) => it && types.includes(it.type) && isValidItemForButtons(it)));
  }

  function powerTypeOf(it) {
    const pt = String(it?.system?.powerType ?? "").trim().toLowerCase();
    return pt || "";
  }

  function itemTiming(it) {
    const t = String(it?.system?.timing ?? "").trim();
    return t || "";
  }

  function timingBucketMatches(bucket, it) {
    const t = itemTiming(it);
    if (!t) return false;
    const b = String(bucket ?? "").trim();
    const norm = (s) => String(s ?? "").trim().toLowerCase().replace(/[\s/_-]+/g, "");
    const nt = norm(t);
    const nb = norm(b);
    if (b === "major" || b === "reaction") {
      // major/reaction 겸용: majorReaction / major-reaction / MajorReaction 등 모든 표기를 허용
      return nt === nb || nt === "majorreaction";
    }
    // 상시/효과참조: 시스템에서 어떤 값을 쓰는지 확정 전까지는 일단 문자열 매칭
    if (b === "constant") return nt === "constant" || nt === "always" || nt === "passive";
    if (b === "reference") return nt === "reference" || nt === "effectref";
    return nt === nb;
  }

  function getActiveStatusIds(actor) {
    const activeIds = new Set();
    for (const ef of actor?.effects ?? []) {
      if (ef?.disabled) continue;
      const st = ef?.statuses;
      if (st instanceof Set) for (const s of st) activeIds.add(s);
      else if (Array.isArray(st)) for (const s of st) activeIds.add(s);
    }
    return activeIds;
  }

  function isPressureActive(actor) {
    return actor?.system?.conditions?.pressure?.active === true;
  }

  function berserkTypeOf(actor) {
    return String(actor?.system?.conditions?.berserk?.type ?? "-").trim().toLowerCase() || "-";
  }

  function berserkLabelForNotice(actor) {
    const t = berserkTypeOf(actor);
    if (t === "-" || t === "") return L("DX3rd.Conditions.Berserk");
    // 변이폭주 라벨(유형 로컬라이즈)
    const key =
      t === "release"
        ? "DX3rd.Conditions.UrgeRelease"
        : t === "hunger"
          ? "DX3rd.Conditions.UrgeHunger"
          : t === "bloodsucking"
            ? "DX3rd.Conditions.UrgeBloodsucking"
            : t === "slaughter"
              ? "DX3rd.Conditions.UrgeSlaughter"
              : t === "destruction"
                ? "DX3rd.Conditions.UrgeDestruction"
                : t === "tourture"
                  ? "DX3rd.Conditions.UrgeTourture"
                  : t === "distaste"
                    ? "DX3rd.Conditions.UrgeDistaste"
                    : t === "battlelust"
                      ? "DX3rd.Conditions.UrgeBattlelust"
                      : t === "delusion"
                        ? "DX3rd.Conditions.UrgeDelusion"
                        : t === "selfmutilation"
                          ? "DX3rd.Conditions.UrgeSelfmutilation"
                          : t === "fear"
                            ? "DX3rd.Conditions.UrgeFear"
                            : t === "hatred"
                              ? "DX3rd.Conditions.UrgeHatred"
                              : "";
    const urge = key ? L(key) : t;
    return game.i18n.format("DX3rd.Conditions.MutationBerserkLabelFormat", { urge });
  }

  // 폭주(-) 리액션 제한이 있는 타입만 (요청: "-" + 살육/투쟁/망상/공포/증오)
  function hasBerserkNoReaction(actor) {
    if (actor?.system?.conditions?.berserk?.active !== true) return false;
    const t = berserkTypeOf(actor);
    if (t === "-" || t === "") return true;
    return t === "slaughter" || t === "battlelust" || t === "delusion" || t === "fear" || t === "hatred";
  }

  function maybeWarnPressure(actor) {
    if (!isPressureActive(actor)) return;
    ui.notifications?.info?.(L("DX3rd.Conditions.WarnPressure"));
  }

  function maybeWarnBerserk(actor) {
    if (!hasBerserkNoReaction(actor)) return;
    const label = berserkLabelForNotice(actor);
    ui.notifications?.info?.(game.i18n.format("DX3rd.Conditions.WarnBerserkNoReactionFormat", { label }));
  }

  /**
   * 마술 재액 #3 / 마술 대폭주 #5: 마술(술식) 사용 불가 경고/차단.
   * @param {Actor} actor
   * @returns {{ kind: "scenario" } | { kind: "rounds", count: number } | null}
   */
  function spellUseRestriction(actor) {
    if (!actor) return null;
    const items = actor.items ?? [];
    if (!items || typeof items[Symbol.iterator] !== "function") return null;

    const applied = [...items].filter((it) => String(it?.type ?? "") === "applied" && it?.system?.active?.state === true);
    if (!applied.length) return null;

    const catastrophe3 = `${game.i18n.localize("DX3rd.Spells.Catastrophe")} #3`;
    if (applied.some((it) => String(it?.name ?? "").trim() === catastrophe3)) return { kind: "scenario" };

    const calamity5 = `${game.i18n.localize("DX3rd.Spells.Calamity")} #5`;
    const it5 = applied.find((it) => String(it?.name ?? "").trim() === calamity5);
    if (it5) {
      const raw = String(it5?.system?.count ?? "").trim();
      const n = Math.trunc(Number(raw) || 0);
      return { kind: "rounds", count: Math.max(1, n || 1) };
    }

    return null;
  }

  /**
   * @param {Actor} actor
   * @returns {boolean} true면 차단됨
   */
  function maybeBlockSpellUse(actor) {
    const r = spellUseRestriction(actor);
    if (!r) return false;
    if (r.kind === "scenario") {
      ui.notifications?.info?.(game.i18n.localize("DX3rd.Spells.WarnNoSpellScenario"));
      return true;
    }
    ui.notifications?.info?.(game.i18n.format("DX3rd.Spells.WarnNoSpellRoundsFormat", { count: r.count }));
    return true;
  }

  /** 마이너 액션에서 해제 가능한 변이폭주 타입(SSOT: `conditions.berserk.type`) */
  const MINOR_CLEAR_BERSERK_TYPES = new Set([
    "release",
    "hunger",
    "bloodsucking",
    "slaughter",
    "destruction",
    "tourture",
    "distaste",
    "delusion",
    "fear",
    "hatred"
  ]);

  /** 메이저만 추가로 해제 가능 */
  const MAJOR_ONLY_CLEAR_BERSERK_TYPE = "battlelust";

  /**
   * @param {string} t `berserkTypeOf` 결과와 동일(소문자)
   * @returns {string}
   */
  function mutationUrgeLabelForType(t) {
    const type = String(t ?? "").trim().toLowerCase();
    const key =
      type === "release"
        ? "DX3rd.Conditions.UrgeRelease"
        : type === "hunger"
          ? "DX3rd.Conditions.UrgeHunger"
          : type === "bloodsucking"
            ? "DX3rd.Conditions.UrgeBloodsucking"
            : type === "slaughter"
              ? "DX3rd.Conditions.UrgeSlaughter"
              : type === "destruction"
                ? "DX3rd.Conditions.UrgeDestruction"
                : type === "tourture"
                  ? "DX3rd.Conditions.UrgeTourture"
                  : type === "distaste"
                    ? "DX3rd.Conditions.UrgeDistaste"
                    : type === "battlelust"
                      ? "DX3rd.Conditions.UrgeBattlelust"
                      : type === "delusion"
                        ? "DX3rd.Conditions.UrgeDelusion"
                        : type === "selfmutilation"
                          ? "DX3rd.Conditions.UrgeSelfmutilation"
                          : type === "fear"
                            ? "DX3rd.Conditions.UrgeFear"
                            : type === "hatred"
                              ? "DX3rd.Conditions.UrgeHatred"
                              : "";
    const urge = key ? L(key) : type;
    return game.i18n.format("DX3rd.Conditions.MutationBerserkLabelFormat", { urge });
  }

  /**
   * @param {"minor" | "major"} timing
   * @returns {{ entryId: string, label: string }[]}
   */
  function collectCombatClearConditionEntries(actor, timing) {
    /** @type {{ entryId: string, label: string }[]} */
    const out = [];
    const rm = L("DX3rd.ActionUI.Remove");
    if (actor?.system?.conditions?.rigor?.active === true) {
      out.push({ entryId: "rigor", label: `${L("DX3rd.Conditions.Rigor")} ${rm}` });
    }
    if (actor?.system?.conditions?.pressure?.active === true) {
      out.push({ entryId: "pressure", label: `${L("DX3rd.Conditions.Pressure")} ${rm}` });
    }
    if (actor?.system?.conditions?.berserk?.active === true) {
      const bt = berserkTypeOf(actor);
      const isDash = bt === "-" || bt === "";
      if (isDash) {
        out.push({
          entryId: "berserkDash",
          label: `${L("DX3rd.Conditions.Berserk")}(-) ${rm}`
        });
      } else {
        const allowed = new Set(MINOR_CLEAR_BERSERK_TYPES);
        if (timing === "major") allowed.add(MAJOR_ONLY_CLEAR_BERSERK_TYPE);
        if (allowed.has(bt)) {
          out.push({
            entryId: `berserk:${bt}`,
            label: `${mutationUrgeLabelForType(bt)} ${rm}`
          });
        }
      }
    }
    return out;
  }

  /**
   * @param {string} entryId `rigor` | `pressure` | `berserkDash` | `berserk:<type>`
   */
  async function applyCombatConditionClear(actor, entryId) {
    if (!actor?.toggleStatusEffect) return;
    if (!actor.canUserModify?.(game.user, "update")) return;
    const eid = String(entryId ?? "");
    try {
      if (eid === "rigor") await actor.toggleStatusEffect("rigor", { active: false });
      else if (eid === "pressure") await actor.toggleStatusEffect("pressure", { active: false });
      else if (eid === "berserkDash" || eid.startsWith("berserk:")) {
        await actor.toggleStatusEffect("berserk", { active: false });
      }
    } catch (e) {
      console.error("dx3rd-fvtt | action-ui applyCombatConditionClear", e);
    }
  }

  /** 액션 UI 「전투 타이밍」1차 메뉴(셋업/마이너/리액션 등) 라벨 키 — 챗 인포 루트 문구 */
  const COMBAT_PROCESS_ROOT_LABEL_KEYS = Object.freeze({
    setup: "DX3rd.Combat.SetupProcess",
    initiative: "DX3rd.Timings.Initiative",
    cleanup: "DX3rd.Combat.CleanupProcess",
    minor: "DX3rd.ActionUI.Combat.MinorAction",
    major: "DX3rd.ActionUI.Combat.MajorAction",
    reaction: "DX3rd.Timings.Reaction",
    auto: "DX3rd.Timings.Auto"
  });

  /**
   * 전투 프로세스(`combat-timing`) 하위에서 최하위 버튼 실행 시 `{루트}: {부모}` 챗 인포.
   * @param {string} combatProcessTiming `combat-timing.timing` 값
   * @param {string} parentLabel 직상위 메뉴(중간 단계) 제목 — 예: 이펙트 사용, 상태이상 해제
   * @param {boolean} [fromCombatProcess]
   */
  function postCombatProcessLeafInfo(actor, combatProcessTiming, parentLabel, fromCombatProcess) {
    if (!fromCombatProcess || !actor || !parentLabel) return;
    const t = String(combatProcessTiming ?? "").trim();
    const key = COMBAT_PROCESS_ROOT_LABEL_KEYS[t];
    if (!key) return;
    const root = L(key);
    const parent = String(parentLabel ?? "").trim();
    if (!parent) return;
    const line = game.i18n.format("DX3rd.ActionUI.Combat.ChatActionLeafNotice", { root, parent });
    if (typeof window.DX3rdInfoChat?.post === "function") {
      void window.DX3rdInfoChat.post(actor, foundry.utils.escapeHTML(line));
    }
  }

  async function toggleStatus(actor, statusId) {
    if (!actor?.toggleStatusEffect) return;
    const activeIds = getActiveStatusIds(actor);
    const next = !activeIds.has(statusId);
    try {
      await actor.toggleStatusEffect(statusId, { active: next });
    } catch (e) {
      console.error("dx3rd-fvtt | action-ui toggleStatusEffect", e);
    }
  }

  function openEtcPicker(actor) {
    // NOTE: legacy placeholder — 메뉴 UI로 대체됨(하단 renderMenu)
  }

  class DX3rdActionUiManager {
    constructor() {
      this._root = null;
      this._debounce = 0;
      /** @type {ResizeObserver | null} */
      this._sidebarRO = null;
      /** @type {Element | null} */
      this._sidebarROElement = null;
      this._sidebarLayoutBound = false;
      /** @type {Array<any>} */
      this._menuStack = [{ kind: "root" }];
      /** @type {string} */
      this._lastMenuKey = "";
      /** @type {number} */
      this._animTimer = 0;
      /** @type {number} */
      this._lastHoverSoundAt = 0;
      /** @type {string | undefined} 마지막으로 메뉴를 그린 액터 id (토큰 교체 시 1차 메뉴로 리셋) */
      this._lastMenuActorId = undefined;
      /** 비전투 시에만: false면 «펼치기»만 표시, true면 1차 버튼 표시(하위 실행 후 돌아오면 유지) */
      this._nonCombatExpanded = false;
    }

    mount() {
      this._ensureRoot();
      this._bindSidebarLayout();
      this._subscribe();
      this.render();
    }

    _updateRightOffset() {
      const el = this._root;
      if (!el) return;
      const MARGIN = 20;
      const side = document.getElementById("sidebar");
      let rightPx = MARGIN;
      if (side) {
        const r = side.getBoundingClientRect();
        if (r.width > 0) {
          rightPx = Math.max(MARGIN, Math.round(window.innerWidth - r.left + MARGIN));
        }
      }
      el.style.right = `${rightPx-10}px`;
    }

    _bindSidebarLayout() {
      if (this._sidebarLayoutBound) return;
      this._sidebarLayoutBound = true;

      const update = () => this._updateRightOffset();

      const attachRO = () => {
        const side = document.getElementById("sidebar");
        if (side && this._sidebarROElement === side) {
          update();
          return;
        }
        this._sidebarRO?.disconnect?.();
        this._sidebarRO = null;
        this._sidebarROElement = null;
        if (!side) {
          update();
          return;
        }
        this._sidebarRO = new ResizeObserver(update);
        this._sidebarRO.observe(side);
        this._sidebarROElement = side;
        update();
      };

      attachRO();
      requestAnimationFrame(() => {
        attachRO();
        update();
      });
      setTimeout(() => {
        attachRO();
        update();
      }, 250);

      Hooks.on("collapseSidebar", update);
      Hooks.on("changeSidebarTab", update);
      window.addEventListener("resize", update);
    }

    _ensureRoot() {
      let el = document.getElementById(UI_ID);
      if (!el) {
        el = document.createElement("div");
        el.id = UI_ID;
        el.className = "dx3rd-action-ui-side-control hidden";
        getUiParent().appendChild(el);
      } else if (el.parentNode !== getUiParent()) {
        getUiParent().appendChild(el);
      }
      this._root = el;
      this._updateRightOffset();
    }

    _subscribe() {
      if (this._subscribed) return;
      this._subscribed = true;
      const schedule = () => this.scheduleRender();
      Hooks.on("controlToken", schedule);
      // updateActor 제외: 설명·HP 등 아무 필드나 바뀔 때마다 전체 재렌더(애니메이션)가 나가 눈 피로가 큼.
      // create/update/deleteItem 제외: 임베디드 아이템 수정만으로도 매번 재렌더되던 문제 방지. 목록은 다음 갱신 시점(토큰 조작·전투 등)에 최신화된다.
      // createCombat 제외: 트랙만 만들었을 때는 버튼 갱신 불필요. 실제 시작은 updateCombat(started) 등에서 처리.
      Hooks.on("deleteCombat", schedule);
      Hooks.on("updateCombat", (combat, changes) => {
        if (shouldScheduleActionUiOnCombatUpdate(combat, changes)) schedule();
      });
      Hooks.on("canvasReady", schedule);
    }

    scheduleRender() {
      if (this._debounce) window.clearTimeout(this._debounce);
      this._debounce = window.setTimeout(() => {
        this._debounce = 0;
        this.render();
      }, 80);
    }

    _menuKey(actor, env) {
      const cur = this._menuStack[this._menuStack.length - 1] ?? { kind: "root" };
      const phase = env?.combatStarted ? String(env?.phase ?? "") : "noncombat";
      const aid = actor?.id ? String(actor.id) : "";
      return `${phase}|${String(cur.kind ?? "")}|${aid}`;
    }

    _animateOut(root) {
      const btns = root.querySelectorAll(".dx3rd-action-ui-side-control__btn");
      for (const el of btns) el.classList.add("slide-out-fade-out");
    }

    _applyEnterAnim(root) {
      const btns = root.querySelectorAll(".dx3rd-action-ui-side-control__btn");
      for (const el of btns) {
        el.classList.remove("slide-out-fade-out");
        el.classList.add("slide-in-fade-in");
        // 다음 애니메이션을 위해 클래스 정리
        el.addEventListener(
          "animationend",
          () => {
            el.classList.remove("slide-in-fade-in");
          },
          { once: true }
        );
      }
    }

    render() {
      this._ensureRoot();
      const root = this._root;
      if (!root) return;

      const combat = game.combat ?? null;
      const combatStarted = Boolean(combat && combat.started);
      const phase = combatStarted ? getCombatPhase(combat) : "";

      // 전투 종료·삭제 후에도 스택이 combat-root / combat-timing 등이면 비전투 1차로 리셋
      if (!combatStarted && menuStackHasCombatOnlyEntries(this._menuStack)) {
        this._menuStack = [{ kind: "root" }];
      }

      const token = getControlledToken();
      let actor = token?.actor ?? null;

      const actorIdForMenu = actor?.id ? String(actor.id) : "";

      // 메인 프로세스: 제어 중인 토큰이 없으면 플레이어 액션 없음 → 패널 숨김(셋업·이니·클린업은 토큰 없어도 GM/선언 등 가능)
      if (combatStarted && phase === "main" && !token) {
        root.classList.add("hidden");
        this._menuStack = [{ kind: "root" }];
        this._lastMenuActorId = undefined;
        this._nonCombatExpanded = false;
        return;
      }

      // 전투 중(GM): 토큰 미선택이어도 GM 전용 버튼을 위해 패널은 표시(메인 제외는 위에서 처리하지 않음)
      if (!actor && !(combatStarted && game.user?.isGM)) {
        root.classList.add("hidden");
        this._menuStack = [{ kind: "root" }];
        this._lastMenuActorId = undefined;
        this._nonCombatExpanded = false;
        return;
      }

      // 다른 액터(또는 액터 유무)로 바뀌면 항상 1차 메뉴부터
      if (this._lastMenuActorId !== undefined && actorIdForMenu !== this._lastMenuActorId) {
        this._menuStack = [{ kind: "root" }];
        this._nonCombatExpanded = false;
      }

      root.classList.remove("hidden");

      const env = { combat, combatStarted, phase };
      const nextKey = this._menuKey(actor, env);

      // 메뉴 전환 애니메이션: 기존 버튼을 out → 교체 → 새 버튼 in
      if (root.childElementCount > 0 && this._lastMenuKey && this._lastMenuKey !== nextKey) {
        if (this._animTimer) window.clearTimeout(this._animTimer);
        this._animateOut(root);
        this._animTimer = window.setTimeout(() => {
          this._animTimer = 0;
          root.replaceChildren();
          this._renderMenu(root, actor, env);
          this._applyEnterAnim(root);
        }, 200);
      } else {
        if (this._animTimer) {
          window.clearTimeout(this._animTimer);
          this._animTimer = 0;
        }
        root.replaceChildren();
        this._renderMenu(root, actor, env);
        this._applyEnterAnim(root);
      }

      this._lastMenuKey = nextKey;
      this._lastMenuActorId = actorIdForMenu;
    }

    _pushMenu(m) {
      this._menuStack.push(m);
      this.render();
    }

    _popMenu() {
      if (this._menuStack.length > 1) this._menuStack.pop();
      this.render();
    }

    _goRoot() {
      this._menuStack = [{ kind: "root" }];
      this.render();
    }

    _renderMenu(root, actor, env = {}) {
      const cur = this._menuStack[this._menuStack.length - 1] ?? { kind: "root" };
      /** @type {{ label: string, onClick: () => void, className?: string }[]} */
      const buttons = [];

      const addBack = () => {
        if (this._menuStack.length <= 1) return;
        // 뒤로 버튼은 항상 최하단(마지막)에 위치
        backButton = { label: `${L("DX3rd.ActionUI.Back")}`, onClick: () => this._popMenu() };
      };

      /** @type {{ label: string, onClick: () => void } | null} */
      let backButton = null;

      const combat = env?.combat ?? (game.combat ?? null);
      const combatStarted = env?.combatStarted === true || isCombatStarted();
      const phase = combatStarted ? (env?.phase ?? getCombatPhase(combat)) : "";
      const anyCombatItems = (a) =>
        actorHasAnyItem(a, ["weapon", "protect", "vehicle", "grimoire", "connection", "etc", "expendable"]);
      const hasCombatTimingMenu = (a, timing) => {
        if (!a) return false;
        const t = String(timing ?? "").trim();
        // 항상 존재해야 하는 메뉴(사용자 요구): 리액션/메이저(판정), 마이너(전투이동)
        if (t === "reaction" || t === "major" || t === "minor") return true;
        // setup/cleanup/auto 등: 실제로 누를 수 있는 것이 있을 때만 노출
        const hasTimingItem = (type) => itemsOfType(a, type).some((it) => timingBucketMatches(t, it));
        if (hasTimingItem("combo")) return true;
        if (itemsOfType(a, "power").some((it) => timingBucketMatches(t, it) && powerTypeOf(it) !== "extra")) return true;
        if (hasTimingItem("psionic")) return true;
        if (anyCombatItems(a)) return true; // 아이템 메뉴는 타이밍과 무관하게 제공됨
        return false;
      };

      if (cur.kind === "root") {
        // 전투 중이면 전투 1차 메뉴로 교체
        if (combatStarted) {
          this._menuStack = [{ kind: "combat-root" }];
          return this._renderMenu(root, actor, { combat, combatStarted, phase });
        }
        // 비전투: 기본 접힘 — «펼치기» 후에만 1차 버튼 노출
        if (!this._nonCombatExpanded) {
          buttons.push({
            label: L("DX3rd.ActionUI.NonCombat.Expand"),
            className:
              "dx3rd-action-ui-side-control__btn--expand-toggle dx3rd-action-ui-side-control__btn--expand-toggle-expand",
            onClick: () => {
              this._nonCombatExpanded = true;
              this.render();
            }
          });
        } else {
          buttons.push({ label: L("DX3rd.ActionUI.Main.Roll"), onClick: () => this._pushMenu({ kind: "roll-abilities" }) });
          if (actorHasAnyItem(actor, ["combo"]))
            buttons.push({ label: L("Buttons.UseCombo"), onClick: () => this._pushMenu({ kind: "timing", itemType: "combo" }) });
          const anyPower = itemsOfType(actor, "power").some(
            (it) => powerTypeOf(it) !== "extra" && powerTypeOf(it) !== "easy"
          );
          const anyEasyPower = itemsOfType(actor, "power").some((it) => powerTypeOf(it) === "easy");
          if (anyPower) buttons.push({ label: L("Buttons.UsePower"), onClick: () => this._pushMenu({ kind: "timing", itemType: "power" }) });
          if (anyEasyPower)
            buttons.push({ label: L("DX3rd.ActionUI.Main.EasyPower"), onClick: () => this._pushMenu({ kind: "timing", itemType: "power-easy" }) });
          if (actorHasAnyItem(actor, ["spell"]))
            buttons.push({ label: L("Buttons.UseSpell"), onClick: () => this._pushMenu({ kind: "spell-kind" }) });
          if (actorHasAnyItem(actor, ["psionic"]))
            buttons.push({ label: L("Buttons.UsePsionic"), onClick: () => this._pushMenu({ kind: "timing", itemType: "psionic" }) });
          if (actorHasAnyItem(actor, ["weapon", "protect", "vehicle", "grimoire", "connection", "etc", "expendable"])) {
            buttons.push({ label: L("Buttons.UseItem"), onClick: () => this._pushMenu({ kind: "item-cat" }) });
          }
          buttons.push({ label: L("Basic.Etc"), onClick: () => this._pushMenu({ kind: "etc" }) });
          buttons.push({
            label: L("DX3rd.ActionUI.NonCombat.Collapse"),
            className:
              "dx3rd-action-ui-side-control__btn--expand-toggle dx3rd-action-ui-side-control__btn--expand-toggle-collapse",
            onClick: () => {
              this._nonCombatExpanded = false;
              this._menuStack = [{ kind: "root" }];
              this.render();
            }
          });
        }
      } else if (cur.kind === "combat-root") {
        // 전투 1차 메뉴
        const gm = game.user?.isGM === true;
        const activeId = getActiveMainCombatantId(combat);
        const activeActor = getActiveMainActor(combat);

        if (phase === "setup") {
          if (actor && hasCombatTimingMenu(actor, "setup")) {
            buttons.push({ label: L("DX3rd.Combat.SetupProcess"), onClick: () => this._pushMenu({ kind: "combat-timing", timing: "setup" }) });
          }
          if (actor) buttons.push({ label: L("DX3rd.Timings.Reaction"), onClick: () => { maybeWarnBerserk(actor); this._pushMenu({ kind: "combat-timing", timing: "reaction" }); } });
          if (actor && hasCombatTimingMenu(actor, "auto")) {
            buttons.push({ label: L("DX3rd.Timings.Auto"), onClick: () => { maybeWarnPressure(actor); this._pushMenu({ kind: "combat-timing", timing: "auto" }); } });
          }
          // 기타(백트랙 제외): GM 버튼보다 위
          if (actor) buttons.push({ label: L("Basic.Etc"), onClick: () => this._pushMenu({ kind: "etc-combat" }) });
          if (gm) {
            buttons.push({
              label: L("DX3rd.ActionUI.Combat.RoundProgress"),
              // dx3rd-combat.js: GM의 nextTurn()이 enterInitiativeProcess()로 연결됨
              onClick: () => void combat?.nextTurn?.()
            });
          } else if (actor) {
            buttons.push({
              label: L("DX3rd.ActionUI.Combat.NoDeclaration"),
              onClick: async () => {
                const line = L("DX3rd.ActionUI.Combat.ChatNoSetupDeclaration");
                if (typeof window.DX3rdInfoChat?.post === "function") {
                  await window.DX3rdInfoChat.post(actor, foundry.utils.escapeHTML(line));
                }
              }
            });
          }
        } else if (phase === "initiative") {
          if (actor) buttons.push({ label: L("DX3rd.Timings.Initiative"), onClick: () => this._pushMenu({ kind: "combat-timing", timing: "initiative" }) });
          if (actor) buttons.push({ label: L("DX3rd.Timings.Reaction"), onClick: () => { maybeWarnBerserk(actor); this._pushMenu({ kind: "combat-timing", timing: "reaction" }); } });
          if (actor && hasCombatTimingMenu(actor, "auto")) {
            buttons.push({ label: L("DX3rd.Timings.Auto"), onClick: () => { maybeWarnPressure(actor); this._pushMenu({ kind: "combat-timing", timing: "auto" }); } });
          }
          if (actor) buttons.push({ label: L("Basic.Etc"), onClick: () => this._pushMenu({ kind: "etc-combat" }) });
          if (!gm && actor) {
            buttons.push({
              label: L("DX3rd.ActionUI.Combat.NoDeclaration"),
              onClick: async () => {
                const line = L("DX3rd.ActionUI.Combat.ChatNoInitiativeDeclaration");
                if (typeof window.DX3rdInfoChat?.post === "function") {
                  await window.DX3rdInfoChat.post(actor, foundry.utils.escapeHTML(line));
                }
              }
            });
          }
        } else if (phase === "cleanup") {
          if (actor && hasCombatTimingMenu(actor, "cleanup")) {
            buttons.push({ label: L("DX3rd.Combat.CleanupProcess"), onClick: () => this._pushMenu({ kind: "combat-timing", timing: "cleanup" }) });
          }
          if (actor) buttons.push({ label: L("DX3rd.Timings.Reaction"), onClick: () => { maybeWarnBerserk(actor); this._pushMenu({ kind: "combat-timing", timing: "reaction" }); } });
          if (actor && hasCombatTimingMenu(actor, "auto")) {
            buttons.push({ label: L("DX3rd.Timings.Auto"), onClick: () => { maybeWarnPressure(actor); this._pushMenu({ kind: "combat-timing", timing: "auto" }); } });
          }
          // 기타(백트랙 제외): GM 버튼보다 위
          if (actor) buttons.push({ label: L("Basic.Etc"), onClick: () => this._pushMenu({ kind: "etc-combat" }) });
          if (gm) {
            buttons.push({
              label: L("DX3rd.Combat.NextRound"),
              onClick: () => void combat?.nextRound?.()
            });
          } else if (actor) {
            buttons.push({
              label: L("DX3rd.ActionUI.Combat.NoDeclaration"),
              onClick: async () => {
                const line = L("DX3rd.ActionUI.Combat.ChatNoCleanupDeclaration");
                if (typeof window.DX3rdInfoChat?.post === "function") {
                  await window.DX3rdInfoChat.post(actor, foundry.utils.escapeHTML(line));
                }
              }
            });
          }
        } else if (phase === "main") {
          // 메인 프로세스의 현재 턴 액터와 선택 중인 토큰 액터가 같을 때만 마이너/메이저·행동 대기·종료 표시
          const subject = actor;
          const onMainTurnActor =
            !!activeActor && !!actor && String(activeActor.id) === String(actor.id);
          const isOwnerMain = onMainTurnActor && !!subject && subject.isOwner === true;

          if (isOwnerMain) {
            buttons.push({ label: L("DX3rd.ActionUI.Combat.MinorAction"), onClick: () => this._pushMenu({ kind: "combat-timing", timing: "minor" }) });
            buttons.push({ label: L("DX3rd.ActionUI.Combat.MajorAction"), onClick: () => this._pushMenu({ kind: "combat-timing", timing: "major" }) });
            buttons.push({ label: L("DX3rd.Timings.Reaction"), onClick: () => { maybeWarnBerserk(subject); this._pushMenu({ kind: "combat-timing", timing: "reaction" }); } });
            if (subject && hasCombatTimingMenu(subject, "auto")) {
              buttons.push({ label: L("DX3rd.Timings.Auto"), onClick: () => { maybeWarnPressure(subject); this._pushMenu({ kind: "combat-timing", timing: "auto" }); } });
            }
            // 기타(백트랙 제외): 행동 대기/종료보다 위
            buttons.push({ label: L("Basic.Etc"), onClick: () => this._pushMenu({ kind: "etc-combat" }) });

            // 행동 대기: 이미 대기 중이면 숨김
            const delayActive = subject?.system?.conditions?.actionDelay?.active === true;
            if (!delayActive) {
              buttons.push({
                label: L("DX3rd.Combat.ActionDelay"),
                onClick: async () => {
                  if (!combat || !activeId || !subject) return;
                  if (!game.user?.isGM && !subject.isOwner) return;
                  const actors = (combat.combatants ?? []).map((c) => c?.actor).filter(Boolean);
                  const delayCount = actors.filter((a) => a.system?.conditions?.actionDelay?.active === true).length;
                  await subject.update({
                    "system.conditions.actionDelay.active": true,
                    "system.conditions.actionDelay.value": delayCount + 1
                  });
                  if (!game.user?.isGM) {
                    const gmUser = window.DX3rdAuthority?.getPrimaryActiveGm?.() ?? (game.users ?? []).find((u) => u.active && u.isGM) ?? null;
                    if (gmUser?.id) {
                      game.socket?.emit?.(`system.${SYSTEM_ID}`, {
                        action: "dx3rdCombatFinalizeMain",
                        recipientIds: [gmUser.id],
                        payload: { combatId: String(combat.id), combatantId: String(activeId) }
                      });
                    }
                  } else {
                    // GM: 같은 클라이언트로 socket emit을 보내도 수신되지 않을 수 있으므로(브로드캐스트 제외),
                    // 전투 문서 갱신 + 이니셔티브 오버레이 진입을 로컬에서 직접 수행한다.
                    try {
                      await combat.setFlag(SYSTEM_ID, "activeMainCombatantId", null);
                      await combat.update({ turn: null });
                      await combat.setFlag(SYSTEM_ID, "phase", "initiative");
                      // DX3rdCombat.previousTurn() 오버라이드: GM이면 이니셔티브 오버레이(openInitiativeOverlay)만 연다.
                      await combat.previousTurn();
                    } catch (_e) {
                      /* ignore */
                    }
                  }
                  this._goRoot();
                }
              });
            }

            buttons.push({
              label: L("DX3rd.Combat.ActionEnd"),
              onClick: async () => {
                if (!combat || !activeId || !subject) return;
                if (!game.user?.isGM && !subject.isOwner) return;
                const conds = subject.system?.conditions ?? {};
                const ea = conds.extraAction;
                const eaActive = !!ea?.active;
                const eaValue = Math.trunc(Number(ea?.value) || 0);
                const eaMax = Math.trunc(Number(ea?.max) || 0);
                /** @type {Record<string, unknown>} */
                const patch = { "system.conditions.actionEnd.active": true };
                try {
                  const actors = (combat.combatants ?? []).map((c) => c?.actor).filter(Boolean);
                  const endedCount = actors.filter((a) => a.system?.conditions?.actionEnd?.active === true).length;
                  patch["system.conditions.actionEnd.value"] = endedCount + 1;
                } catch (_e) {
                  patch["system.conditions.actionEnd.value"] = null;
                }
                if (eaActive) {
                  const maxN = Number(ea?.max) === 2 ? 2 : 1;
                  const valueN = Math.min(Math.max(0, eaValue), maxN);
                  patch["system.conditions.extraAction.active"] = true;
                  patch["system.conditions.extraAction.max"] = maxN;
                  patch["system.conditions.extraAction.value"] = valueN;
                }
                if (eaActive && eaValue < eaMax) {
                  patch["system.conditions.actionEnd.active"] = false;
                  patch["system.conditions.actionEnd.value"] = null;
                  const maxN = Number(ea?.max) === 2 ? 2 : 1;
                  const nextValue = Math.min(Math.max(0, eaValue + 1), maxN);
                  patch["system.conditions.extraAction.active"] = true;
                  patch["system.conditions.extraAction.max"] = maxN;
                  patch["system.conditions.extraAction.value"] = nextValue;
                }
                await subject.update(patch);
                if (!game.user?.isGM) {
                  const gmUser = window.DX3rdAuthority?.getPrimaryActiveGm?.() ?? (game.users ?? []).find((u) => u.active && u.isGM) ?? null;
                  if (gmUser?.id) {
                    game.socket?.emit?.(`system.${SYSTEM_ID}`, {
                      action: "dx3rdCombatFinalizeMain",
                      recipientIds: [gmUser.id],
                      payload: { combatId: String(combat.id), combatantId: String(activeId) }
                    });
                  }
                } else {
                  // GM: 로컬에서 직접 이니셔티브로 진행(메인 종료)
                  try {
                    await combat.setFlag(SYSTEM_ID, "activeMainCombatantId", null);
                    await combat.update({ turn: null });
                    await combat.setFlag(SYSTEM_ID, "phase", "initiative");
                    await combat.previousTurn();
                  } catch (_e) {
                    /* ignore */
                  }
                }
                this._goRoot();
              }
            });
          } else {
            // 현재 메인 턴 액터가 아님: 리액션·오토액션·기타만
            if (actor) buttons.push({ label: L("DX3rd.Timings.Reaction"), onClick: () => { maybeWarnBerserk(actor); this._pushMenu({ kind: "combat-timing", timing: "reaction" }); } });
            if (actor && hasCombatTimingMenu(actor, "auto")) {
              buttons.push({ label: L("DX3rd.Timings.Auto"), onClick: () => { maybeWarnPressure(actor); this._pushMenu({ kind: "combat-timing", timing: "auto" }); } });
            }
            if (actor) buttons.push({ label: L("Basic.Etc"), onClick: () => this._pushMenu({ kind: "etc-combat" }) });
          }
        } else {
          // 전투 시작 직후 phase 플래그가 없으면: 안전하게 셋업처럼 처리
          if (actor) buttons.push({ label: L("DX3rd.Combat.SetupProcess"), onClick: () => this._pushMenu({ kind: "combat-timing", timing: "setup" }) });
          if (actor) buttons.push({ label: L("DX3rd.Timings.Reaction"), onClick: () => this._pushMenu({ kind: "combat-timing", timing: "reaction" }) });
          if (actor) buttons.push({ label: L("DX3rd.Timings.Auto"), onClick: () => this._pushMenu({ kind: "combat-timing", timing: "auto" }) });
          if (actor) buttons.push({ label: L("Basic.Etc"), onClick: () => this._pushMenu({ kind: "etc-combat" }) });
        }
      } else if (cur.kind === "combat-timing") {
        addBack();
        const timing = String(cur.timing ?? "").trim();
        const fixedRollType = timing === "reaction" ? "reaction" : timing === "initiative" ? "major" : "";
        /** @type {{ label: string, onClick: () => void, className?: string }[]} */
        const deferredAfterItemButtons = [];
        /** @type {{ label: string, onClick: () => void, className?: string } | null} */
        let deferredEasyPowerButton = null;

        const pushBattleMoveMinor = async () => {
          postCombatProcessLeafInfo(actor, timing, L("DX3rd.BattleMove"), true);
          const move = actor.system?.attributes?.move ?? {};
          const simplified = game.settings?.get?.(SYSTEM_ID, "simplifiedDistance") === true;
          const n = Math.trunc(Number(move.battle) || 0);
          const unit = simplified ? L("DX3rd.ActionUI.Combat.UnitCell") : L("DX3rd.ActionUI.Combat.UnitMeter");
          const info = window.DX3rdInfoChat;
          if (info?.post) await info.post(actor, game.i18n.format("DX3rd.ActionUI.Combat.ChatMinorBattleMove", { value: n, unit }));
          this._goRoot();
        };
        const pushFullMoveMajor = async () => {
          postCombatProcessLeafInfo(actor, timing, L("DX3rd.FullMove"), true);
          const move = actor.system?.attributes?.move ?? {};
          const simplified = game.settings?.get?.(SYSTEM_ID, "simplifiedDistance") === true;
          const n = Math.trunc(Number(move.full) || 0);
          const unit = simplified ? L("DX3rd.ActionUI.Combat.UnitCell") : L("DX3rd.ActionUI.Combat.UnitMeter");
          const info = window.DX3rdInfoChat;
          if (info?.post) await info.post(actor, game.i18n.format("DX3rd.ActionUI.Combat.ChatMajorFullMove", { value: n, unit }));
          this._goRoot();
        };

        // 마이너: 전투 이동 최상단
        if (timing === "minor" && actor) {
          buttons.push({
            label: L("DX3rd.BattleMove"),
            onClick: () => void pushBattleMoveMinor()
          });
        }

        // 리액션: 최상단 판정 실행(리액션 고정)
        if (timing === "reaction" && actor) {
          buttons.push({
            label: L("DX3rd.ActionUI.Main.Roll"),
            onClick: () =>
              this._pushMenu({
                kind: "roll-abilities",
                fixedRollType: "reaction",
                fromCombatProcess: true,
                combatProcessTiming: timing
              })
          });
        }
        // 메이저: (요청) 판정 실행/전력이동은 "아이템 사용" 아래로 내린다.
        if (timing === "major" && actor) {
          deferredAfterItemButtons.push({
            label: L("DX3rd.ActionUI.Main.Roll"),
            onClick: () =>
              this._pushMenu({
                kind: "roll-abilities",
                fixedRollType: "major",
                fromCombatProcess: true,
                combatProcessTiming: timing
              })
          });
          deferredAfterItemButtons.push({
            label: L("DX3rd.FullMove"),
            onClick: () => void pushFullMoveMajor()
          });
        }

        // 콤보/이펙트/사이오닉: 해당 타이밍에 가능한 경우만
        const hasTimingItem = (type) => itemsOfType(actor, type).some((it) => timingBucketMatches(timing, it));
        const openTimingItems = (type, titleKey) => {
          const list = itemsOfType(actor, type).filter((it) => timingBucketMatches(timing, it));
          if (!list.length) return;
          this._pushMenu({
            kind: "items",
            title: L(titleKey),
            items: list,
            timing,
            fromCombatProcess: true,
            combatProcessTiming: timing
          });
        };

        if (actor && hasTimingItem("combo")) buttons.push({ label: L("Buttons.UseCombo"), onClick: () => openTimingItems("combo", "Buttons.UseCombo") });
        if (actor) {
          const powers = itemsOfType(actor, "power").filter(
            (it) => timingBucketMatches(timing, it) && powerTypeOf(it) !== "extra" && powerTypeOf(it) !== "easy"
          );
          if (powers.length) {
            buttons.push({
              label: L("Buttons.UsePower"),
              onClick: () =>
                this._pushMenu({
                  kind: "items",
                  title: L("Buttons.UsePower"),
                  items: powers,
                  timing,
                  fromCombatProcess: true,
                  combatProcessTiming: timing
                })
            });
          }
          const easyPowers = itemsOfType(actor, "power").filter(
            (it) => timingBucketMatches(timing, it) && powerTypeOf(it) === "easy"
          );
          if (easyPowers.length) {
            // (요청) 이지 이펙트 사용은 최하단(뒤로가기 제외)
            deferredEasyPowerButton = {
              label: L("DX3rd.ActionUI.Main.EasyPower"),
              onClick: () =>
                this._pushMenu({
                  kind: "items",
                  title: L("DX3rd.ActionUI.Main.EasyPower"),
                  items: easyPowers,
                  timing,
                  fromCombatProcess: true,
                  combatProcessTiming: timing
                })
            };
          }
        }

        // 마이너/메이저: 술식(의식류 제외) — 이동은 마이너=최상단·메이저=판정 직후에 배치
        if (actor && (timing === "minor" || timing === "major")) {
          const spells = spellsForCombatTiming(actor, timing);
          if (spells.length) {
            buttons.push({
              label: L("Buttons.UseSpell"),
              onClick: () =>
                {
                  // 마술 재액 #3 / 마술 대폭주 #5: "술식 사용" 메뉴 진입 시에도 알림(차단은 발동 버튼에서만)
                  try {
                    maybeBlockSpellUse(actor);
                  } catch (_e) {
                    /* ignore */
                  }
                  this._pushMenu({
                    kind: "items",
                    title: L("Buttons.UseSpell"),
                    items: spells,
                    timing,
                    fromCombatProcess: true,
                    combatProcessTiming: timing
                  });
                }
            });
          }
        }

        if (actor && hasTimingItem("psionic")) buttons.push({ label: L("Buttons.UsePsionic"), onClick: () => openTimingItems("psionic", "Buttons.UsePsionic") });

        // 아이템: 비전투와 동일 조건(타이밍 구분 없음)
        if (actor && actorHasAnyItem(actor, ["weapon", "protect", "vehicle", "grimoire", "connection", "etc", "expendable"])) {
          buttons.push({
            label: L("Buttons.UseItem"),
            onClick: () =>
              this._pushMenu({
                kind: "item-cat",
                fromCombatProcess: true,
                combatProcessTiming: timing
              })
          });
        }

        // 메이저: 아이템 아래로 내린 버튼들(판정 실행/전력이동)
        if (deferredAfterItemButtons.length) {
          for (const b of deferredAfterItemButtons) buttons.push(b);
        }

        if (actor && (timing === "minor" || timing === "major")) {
          const clearEntries = collectCombatClearConditionEntries(actor, timing);
          if (clearEntries.length) {
            buttons.push({
              label: L("DX3rd.ActionUI.Combat.ClearConditions"),
              onClick: () =>
                this._pushMenu({
                  kind: "combat-condition-clear",
                  timing,
                  fromCombatProcess: true,
                  combatProcessTiming: timing
                })
            });
          }
        }

        // (요청) 이지 이펙트 사용은 항상 최하단(뒤로가기 제외)
        if (deferredEasyPowerButton) buttons.push(deferredEasyPowerButton);
      } else if (cur.kind === "combat-condition-clear") {
        addBack();
        const clearTiming = String(cur.timing ?? "").trim();
        const tmg = clearTiming === "major" ? "major" : "minor";
        const entries = actor ? collectCombatClearConditionEntries(actor, tmg) : [];
        for (const ent of entries) {
          buttons.push({
            label: ent.label,
            onClick: async () => {
              const cpt = cur.combatProcessTiming ?? clearTiming;
              postCombatProcessLeafInfo(actor, cpt, L("DX3rd.ActionUI.Combat.ClearConditions"), cur.fromCombatProcess === true);
              await applyCombatConditionClear(actor, ent.entryId);
              this._goRoot();
            }
          });
        }
      } else if (cur.kind === "etc-combat") {
        addBack();
        const loisAll = itemsOfType(actor, "lois").filter(
          (it) => String(it.system?.type ?? "-") !== "M" && it.system?.sublimation !== true
        );
        if (loisAll.length) {
          const fixed = loisAll.filter((it) => it.system?.fixedCheck === true);
          const normal = loisAll.filter((it) => it.system?.fixedCheck !== true);
          const ordered = [...fixed, ...normal];
          buttons.push({
            label: L("DX3rd.Items.Lois"),
            onClick: () => this._pushMenu({ kind: "items", title: L("DX3rd.Items.Lois"), items: ordered })
          });
        }

        buttons.push({ label: L("DX3rd.Conditions.BadStatus"), onClick: () => this._pushMenu({ kind: "etc-status" }) });
        buttons.push({ label: L("DX3rd.Conditions.SpecialCondition"), onClick: () => this._pushMenu({ kind: "etc-special" }) });

        // 전투 중 기타: 상시/효과참조 이펙트/사이오닉이 있으면 "사용" 버튼을 제공
        const constantOrRef = (it) => timingBucketMatches("constant", it) || timingBucketMatches("reference", it);
        const powers = itemsOfType(actor, "power").filter(
          (it) => constantOrRef(it) && powerTypeOf(it) !== "extra" && powerTypeOf(it) !== "easy"
        );
        if (powers.length) {
          buttons.push({
            label: L("Buttons.UsePower"),
            onClick: () => this._pushMenu({ kind: "items", title: L("Buttons.UsePower"), items: powers })
          });
        }
        const easyPowers = itemsOfType(actor, "power").filter((it) => constantOrRef(it) && powerTypeOf(it) === "easy");
        if (easyPowers.length) {
          buttons.push({
            label: L("DX3rd.ActionUI.Main.EasyPower"),
            onClick: () => this._pushMenu({ kind: "items", title: L("DX3rd.ActionUI.Main.EasyPower"), items: easyPowers })
          });
        }
        const psionics = itemsOfType(actor, "psionic").filter(constantOrRef);
        if (psionics.length) {
          buttons.push({
            label: L("Buttons.UsePsionic"),
            onClick: () => this._pushMenu({ kind: "items", title: L("Buttons.UsePsionic"), items: psionics })
          });
        }

        // 백트랙: 캐릭터만
        if (actor?.type === "character") {
          buttons.push({
            label: L("DX3rd.BackTrackBtn"),
            onClick: async () => {
              if (typeof window.DX3rdBacktrack?.run === "function") {
                await window.DX3rdBacktrack.run(actor);
              } else {
                ui.notifications?.warn?.(game.i18n.localize("DX3rd.BacktrackNotFound"));
              }
              this._goRoot();
            }
          });
        }
      } else if (cur.kind === "roll-abilities") {
        addBack();
        const fixedRollType = String(cur.fixedRollType ?? "").trim();
        const fromCombatProcess = cur.fromCombatProcess === true;
        const combatProcessTiming = cur.combatProcessTiming;
        for (const [ab, key] of Object.entries(ABILITY_LABEL_KEYS)) {
          buttons.push({
            label: L(key),
            onClick: () =>
              this._pushMenu({
                kind: "roll-ability",
                abilityKey: ab,
                fixedRollType,
                fromCombatProcess,
                combatProcessTiming
              })
          });
        }
      } else if (cur.kind === "roll-ability") {
        addBack();
        const abilityKey = String(cur.abilityKey ?? "");
        const fixedRollType = String(cur.fixedRollType ?? "").trim();
        const Utils = window.DX3rdActorUtils;
        const baseSkills = STAT_SKILLS_MAP[abilityKey] ?? [];
        const allSkillKeys =
          typeof Utils?.getSkillKeysForAbility === "function" ? Utils.getSkillKeysForAbility(abilityKey) : baseSkills;
        const skillsObj = actor?.system?.attributes?.skills;
        const skills = allSkillKeys.filter((k) => baseSkills.includes(k) || (skillsObj && typeof skillsObj === "object" && skillsObj[k]));
        // 시트에 존재(저장)하는 기능 중 base가 해당 능력치인 것들은 설정에 없어도 표시
        if (skillsObj && typeof skillsObj === "object") {
          for (const k of Object.keys(skillsObj)) {
            if (skills.includes(k)) continue;
            const sk = skillsObj[k];
            if (!sk || typeof sk !== "object") continue;
            const base = String(sk.base ?? "").trim();
            if (base && base === abilityKey) skills.push(k);
          }
        }
        const formatSkill = (k) => (typeof Utils?.formatItemSkillKeyLabel === "function" ? Utils.formatItemSkillKeyLabel(k) : k);
        const fromCombatProcessRoll = cur.fromCombatProcess === true;
        const combatProcTimingRoll = cur.combatProcessTiming;
        const rollParentLabel = L("DX3rd.ActionUI.Main.Roll");
        // 요구 형태: [능력치] [기본 기능들...] [커스텀 기능들...]
        buttons.push({
          label: L(ABILITY_LABEL_KEYS[abilityKey] ?? abilityKey),
          onClick: () => {
            postCombatProcessLeafInfo(actor, combatProcTimingRoll, rollParentLabel, fromCombatProcessRoll);
            void window.DX3rdRollTypeSelectDialog?.open?.(actor, { kind: "ability", id: abilityKey, ...(fixedRollType ? { fixedRollType } : {}) });
            this._goRoot();
          }
        });
        for (const sk of skills) {
          buttons.push({
            label: formatSkill(sk),
            onClick: () => {
              postCombatProcessLeafInfo(actor, combatProcTimingRoll, rollParentLabel, fromCombatProcessRoll);
              void window.DX3rdRollTypeSelectDialog?.open?.(actor, { kind: "skill", id: sk, ...(fixedRollType ? { fixedRollType } : {}) });
              this._goRoot();
            }
          });
        }
      } else if (cur.kind === "timing") {
        addBack();
        const itemType = String(cur.itemType ?? "");
        // NOTE: power는 powerType에 따라 2개 메뉴로 분리된다.
        // - "power": easy/extra 제외
        // - "power-easy": easy만 (extra 제외)
        const list =
          itemType === "power-easy"
            ? itemsOfType(actor, "power").filter((it) => powerTypeOf(it) === "easy")
            : itemType === "power"
              ? itemsOfType(actor, "power").filter((it) => powerTypeOf(it) !== "easy" && powerTypeOf(it) !== "extra")
              : itemsOfType(actor, itemType);
        const byTiming = new Map();
        for (const t of TIMING_ORDER) byTiming.set(t, []);
        for (const it of list) for (const bucket of TIMING_ORDER) if (timingBucketMatches(bucket, it)) byTiming.get(bucket)?.push(it);
        for (const t of TIMING_ORDER) {
          const items = byTiming.get(t) ?? [];
          if (!items.length) continue;
          buttons.push({
            label: L(TIMING_LABEL_KEYS[t] ?? t),
            onClick: () => {
              if (t === "auto") maybeWarnPressure(actor);
              if (t === "reaction") maybeWarnBerserk(actor);
              this._pushMenu({ kind: "items", title: L(TIMING_LABEL_KEYS[t] ?? t), items, timing: t });
            }
          });
        }
      } else if (cur.kind === "items") {
        addBack();
        const timing = String(cur.timing ?? "").trim();
        const items = Array.isArray(cur.items) ? cur.items : [];
        const titleForInfo = String(cur.title ?? "").trim();
        const leafParentOverride = String(cur.actionUiLeafParentLabel ?? "").trim();
        const parentForCombatInfo = leafParentOverride || titleForInfo;
        const cptForInfo = cur.combatProcessTiming ?? timing;
        const fromCombatForInfo = cur.fromCombatProcess === true;
        for (const it of items) {
          const isLoisTitus = it?.type === "lois" && it.system?.titus === true;
          buttons.push({
            label: nameBeforePipe(it?.name),
            ...(isLoisTitus ? { className: "dx3rd-action-ui-side-control__btn--lois-titus" } : {}),
            onClick: async () => {
              postCombatProcessLeafInfo(actor, cptForInfo, parentForCombatInfo, fromCombatForInfo);
              await window.DX3rdActorSheetShared?.postItemToChat?.(actor, it);
              // 중압: 오토 액션 실제 실행(아이템 내보내기/판정 시작) 시 chat-info 출력(차단은 하지 않음)
              if (timing === "auto" && isPressureActive(actor) && typeof window.DX3rdInfoChat?.post === "function") {
                await window.DX3rdInfoChat.post(actor, foundry.utils.escapeHTML(L("DX3rd.Conditions.ChatPressureNoAuto")), {
                  variant: "error"
                });
              }
              // 폭주(-): 리액션 타이밍에서 아이템 내보내기 시에도 chat-info 출력(차단은 하지 않음)
              if (timing === "reaction" && hasBerserkNoReaction(actor) && typeof window.DX3rdInfoChat?.post === "function") {
                const label = berserkLabelForNotice(actor);
                await window.DX3rdInfoChat.post(
                  actor,
                  foundry.utils.escapeHTML(game.i18n.format("DX3rd.Conditions.ChatBerserkNoReactionFormat", { label })),
                  { variant: "error" }
                );
              }
              this._goRoot();
            }
          });
        }
      } else if (cur.kind === "spell-kind") {
        addBack();
        const spells = itemsOfType(actor, "spell");
        const isRitual = (it) => isRitualSpell(it);
        const ritual = spells.filter(isRitual);
        const normal = spells.filter((it) => !isRitual(it));
        if (normal.length) buttons.push({ label: L("DX3rd.Spells.Normal"), onClick: () => this._pushMenu({ kind: "items", title: L("DX3rd.Spells.Normal"), items: normal }) });
        if (ritual.length) buttons.push({ label: L("DX3rd.Spells.Ritual"), onClick: () => this._pushMenu({ kind: "items", title: L("DX3rd.Spells.Ritual"), items: ritual }) });
      } else if (cur.kind === "item-cat") {
        addBack();
        const cats = [
          { labelKey: "DX3rd.Items.Weapon", types: ["weapon"] },
          { labelKey: "DX3rd.Items.Protect", types: ["protect"] },
          { labelKey: "DX3rd.Items.Vehicle", types: ["vehicle"] },
          { labelKey: "DX3rd.Items.Grimoire", types: ["grimoire"] },
          { labelKey: "DX3rd.Items.Connection", types: ["connection"] },
          { labelKey: "DX3rd.Items.Etc", types: ["etc"] },
          { labelKey: "DX3rd.Items.Expendable", types: ["expendable"] }
        ];
        const catTiming = String(cur.combatProcessTiming ?? "").trim();
        const catFromCombat = cur.fromCombatProcess === true;
        for (const c of cats) {
          const items = itemsOfTypes(actor, c.types);
          if (!items.length) continue;
          buttons.push({
            label: L(c.labelKey),
            onClick: () =>
              this._pushMenu({
                kind: "items",
                title: L(c.labelKey),
                items,
                timing: catTiming,
                fromCombatProcess: catFromCombat,
                combatProcessTiming: catTiming,
                ...(catFromCombat ? { actionUiLeafParentLabel: L("Buttons.UseItem") } : {})
              })
          });
        }
      } else if (cur.kind === "etc") {
        addBack();
        const loisAll = itemsOfType(actor, "lois").filter(
          (it) => String(it.system?.type ?? "-") !== "M" && it.system?.sublimation !== true
        );
        if (loisAll.length) {
          const fixed = loisAll.filter((it) => it.system?.fixedCheck === true);
          const normal = loisAll.filter((it) => it.system?.fixedCheck !== true);
          const ordered = [...fixed, ...normal];
          buttons.push({
            label: L("DX3rd.Items.Lois"),
            onClick: () => this._pushMenu({ kind: "items", title: L("DX3rd.Items.Lois"), items: ordered })
          });
        }
        buttons.push({ label: L("DX3rd.Conditions.BadStatus"), onClick: () => this._pushMenu({ kind: "etc-status" }) });
        buttons.push({ label: L("DX3rd.Conditions.SpecialCondition"), onClick: () => this._pushMenu({ kind: "etc-special" }) });
        if (actor?.type === "character") {
          buttons.push({
            label: L("DX3rd.BackTrackBtn"),
            onClick: async () => {
              if (typeof window.DX3rdBacktrack?.run === "function") {
                await window.DX3rdBacktrack.run(actor);
              } else {
                ui.notifications?.warn?.(game.i18n.localize("DX3rd.BacktrackNotFound"));
              }
              this._goRoot();
            }
          });
        }
      } else if (cur.kind === "etc-status") {
        addBack();
        const active = getActiveStatusIds(actor);
        for (const s of STATUS_BUTTONS) {
          const isOn = active.has(s.id);
          const suffix = ` ${L(isOn ? "DX3rd.ActionUI.Remove" : "Basic.Apply")}`;
          buttons.push({
            label: `${L(s.labelKey)}${suffix}`,
            onClick: async () => {
              await toggleStatus(actor, s.id);
              this._goRoot();
            }
          });
        }
      } else if (cur.kind === "etc-special") {
        addBack();
        const active = getActiveStatusIds(actor);
        const mk = (id, labelKey) => {
          const isOn = active.has(id);
          const suffix = ` ${L(isOn ? "DX3rd.ActionUI.Remove" : "Basic.Apply")}`;
          return {
            label: `${L(labelKey)}${suffix}`,
            onClick: async () => {
              await toggleStatus(actor, id);
              this._goRoot();
            }
          };
        };
        buttons.push(mk("ride", "DX3rd.Conditions.Ride"));
        buttons.push(mk("stealth", "DX3rd.Conditions.Stealth"));
        buttons.push(mk("fly", "DX3rd.Conditions.Fly"));
      } else {
        // unknown
        this._menuStack = [{ kind: "root" }];
        return this._renderMenu(root, actor);
      }

      if (backButton) buttons.push(backButton);

      const wrap = document.createElement("div");
      wrap.className = "dx3rd-action-ui-side-control__buttons";
      for (const b of buttons) {
        const el = document.createElement("button");
        el.type = "button";
        el.className = "dx3rd-action-ui-side-control__btn";
        if (b.className) {
          // allow multiple class tokens (space separated)
          const list = String(b.className).split(/\s+/).filter(Boolean);
          for (const cls of list) el.classList.add(cls);
        }
        el.textContent = b.label;
        el.addEventListener("pointerenter", (ev) => {
          ev.stopPropagation();
          // hover SFX는 짧게 쿨다운(마우스 이동 시 과다 재생 방지)
          const now = Date.now();
          if (now - this._lastHoverSoundAt < 120) return;
          this._lastHoverSoundAt = now;
          playLocalSound("sounds/notify.wav");
        });
        el.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          playLocalSound("sounds/doors/sliding/test.ogg");
          b.onClick();
        });
        wrap.appendChild(el);
      }
      root.appendChild(wrap);
    }
  }

  const manager = new DX3rdActionUiManager();
  Hooks.once("ready", () => {
    if (!game.user) return;
    manager.mount();
  });

  window.DX3rdActionUI = {
    render: () => manager.render(),
    scheduleRender: () => manager.scheduleRender()
  };
})();

