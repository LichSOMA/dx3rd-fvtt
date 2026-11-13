/* global foundry, game, window, Handlebars, $, ui */

/**
 * 아이템 시트 공용 — **`window.DX3rdSharedItemSheet`** 가 단일 진입점(문서 공용은 `window.DX3rdSharedItem`).
 *
 * - **`DX3rdSharedItemSheet.optionTab`** — 옵션/대상 탭 UI를 쓰는 아이템 공통(컨텍스트, 폼 병합, 탭·속성 보정·대상 잠금). 이펙트·무기 외 타입 확장 시 여기에 추가.
 * - **`DX3rdSharedItemSheet.simpleTab`** — 일회용 등: 상세·효과·대상 탭 준비·탭 전환만(기타는 `item-sheet-etc` 전용 컨텍스트).
 *
 * 전역 별칭: `DX3rdBindOptionTabItemTabs`, `DX3rdPrepareItemSheetTabContext` 등(`optionTab` / `simpleTab`과 동일 참조).
 * `item-sheet-power.js` 등보다 먼저 로드되어야 한다.
 */

/**
 * 아이템 시트 공통 베이스 — Play/Edit 모드, submitOnChange, 공통 렌더 바인딩, 스크롤 유지.
 * (타입별 탭/컨텍스트는 `DX3rdSharedItemSheet`의 optionTab/simpleTab이 담당.)
 */
class DX3rdBaseItemSheet extends foundry.applications.api.HandlebarsApplicationMixin(
  foundry.applications.sheets.ItemSheetV2
) {
  /** @enum {number} */
  static MODES = { PLAY: 1, EDIT: 2 };

  /** @type {number|null} */
  _mode = null;

  /** @type {number|null} */
  _rememberedScrollTop = null;

  /** `_preRender`에서 저장 → `_postRender`에서 복원(아이템 update 등 `render()`만으로는 타이밍이 어긋날 수 있음) */
  /** @type {{ scrollTop?: number }|undefined} */
  _dx3rdPendingScrollRestore;

  static DEFAULT_OPTIONS = foundry.utils.mergeObject(super.DEFAULT_OPTIONS, {
    classes: ["dx3rd-fvtt", "sheet", "item"],
    window: { contentTag: "div", contentClasses: ["dx3rd-fvtt-sheet-content"] },
    form: { submitOnChange: true }
  });

  /** @inheritDoc */
  _configureRenderOptions(options) {
    super._configureRenderOptions(options);
    const uuid = this.item?.uuid ?? this.document?.uuid;
    if (uuid && window.DX3rdSheetEditModeOnce?.consume(uuid)) {
      this._mode = this.constructor.MODES.EDIT;
      return;
    }
    const { mode } = options;
    if (mode !== undefined && mode !== null) {
      this._mode = mode;
    } else {
      this._mode = this._mode ?? this.constructor.MODES.PLAY;
    }
  }

  /** 편집 가능(소유)이면서 EDIT 모드일 때만 수정 허용 */
  _isSheetEditing() {
    return this.isEditable && this._mode === this.constructor.MODES.EDIT;
  }

  // --- 재렌더 시 스크롤 유지 (submitOnChange·아이템 데이터 갱신 시 창 상단으로 점프 방지) ---

  /** @returns {HTMLElement|null} */
  _dx3rdGetItemSheetRoot() {
    return this.element?.jquery ? this.element[0] : this.element;
  }

  /** @returns {HTMLElement|null} */
  _dx3rdGetItemSheetScrollElement() {
    const root = this._dx3rdGetItemSheetRoot();
    if (!root?.querySelector) return null;
    // CSS에서 실제 overflow:auto는 content part에 걸려있다.
    return (
      root.querySelector('[data-application-part="content"]') ??
      root.querySelector(".window-content.dx3rd-fvtt-sheet-content") ??
      root.querySelector(".dx3rd-fvtt-sheet-content")
    );
  }

  /** @returns {{ scrollTop?: number }} */
  _dx3rdReadItemSheetScrollState() {
    const el = this._dx3rdGetItemSheetScrollElement();
    if (!el) return {};
    return { scrollTop: el.scrollTop };
  }

  /** @param {{ scrollTop?: number }} state */
  _dx3rdWriteItemSheetScrollState(state) {
    if (!state) return;
    const sc = this._dx3rdGetItemSheetScrollElement();
    const top = state.scrollTop;
    if (!sc || typeof top !== "number") return;
    const apply = () => {
      sc.scrollTop = Math.max(0, top);
    };
    requestAnimationFrame(() => {
      apply();
      requestAnimationFrame(() => {
        apply();
        requestAnimationFrame(apply);
      });
    });
    queueMicrotask(apply);
    setTimeout(apply, 0);
  }

  /** @inheritDoc — partial preload 완료 후 컨텍스트 준비 */
  async _prepareContext(options) {
    await window.DX3rdItemPartialsReady;
    return super._prepareContext(options);
  }

  /** @inheritDoc — DOM 교체 직전에 스크롤 저장 */
  async _preRender(context, options) {
    this._dx3rdPendingScrollRestore = this._dx3rdReadItemSheetScrollState();
    await super._preRender?.(context, options);
  }

  /** @inheritDoc — `_onRender`·바인딩 이후 최종 복원 */
  async _postRender(context, options) {
    await super._postRender?.(context, options);
    const st = this._dx3rdPendingScrollRestore;
    this._dx3rdPendingScrollRestore = undefined;
    if (st && typeof st.scrollTop === "number") this._dx3rdWriteItemSheetScrollState(st);
  }

  /**
   * 창 헤더에 Play/Edit 전환 스위치.
   * 코어 `slide-toggle`은 Shadow/테마에 따라 헤더에서 크기 0·비가시가 될 수 있어,
   * 항상 보이는 네이티브 체크박스 + 트랙으로 구성한다.
   */
  _renderModeToggle() {
    const header = this.element?.querySelector?.(".window-header");
    if (!header) return;

    let wrap = header.querySelector(".dx3rd-sheet-mode-toggle");
    if (this.isEditable && !wrap) {
      wrap = document.createElement("label");
      wrap.className = "dx3rd-sheet-mode-toggle";
      wrap.addEventListener("dblclick", (ev) => ev.stopPropagation());
      wrap.addEventListener("pointerdown", (ev) => ev.stopPropagation());

      const input = document.createElement("input");
      input.type = "checkbox";
      input.className = "dx3rd-sheet-mode-input";
      input.addEventListener("change", this._onChangeSheetMode.bind(this));

      const visual = document.createElement("span");
      visual.className = "dx3rd-sheet-mode-visual";
      visual.setAttribute("aria-hidden", "true");

      wrap.appendChild(input);
      wrap.appendChild(visual);
      header.prepend(wrap);
    } else if (!this.isEditable && wrap) {
      wrap.remove();
      return;
    }

    if (!this.isEditable) return;

    const input = header.querySelector(".dx3rd-sheet-mode-input");
    wrap = header.querySelector(".dx3rd-sheet-mode-toggle");
    if (!input || !wrap) return;

    const { MODES } = this.constructor;
    input.checked = this._mode === MODES.EDIT;
    const tipKey =
      this._mode === MODES.EDIT ? "DX3rd.SheetMode.SwitchToPlay" : "DX3rd.SheetMode.SwitchToEdit";
    const tip = game.i18n.localize(tipKey);
    wrap.dataset.tooltip = tipKey;
    wrap.setAttribute("aria-label", tip);
    input.setAttribute("aria-label", tip);
  }

  async _onChangeSheetMode(event) {
    const input = event.currentTarget;
    const { MODES } = this.constructor;
    this._mode = input.checked ? MODES.EDIT : MODES.PLAY;
    const tipKey =
      this._mode === MODES.EDIT ? "DX3rd.SheetMode.SwitchToPlay" : "DX3rd.SheetMode.SwitchToEdit";
    const tip = game.i18n.localize(tipKey);
    const wrap = input.closest(".dx3rd-sheet-mode-toggle");
    if (wrap) {
      wrap.dataset.tooltip = tipKey;
      wrap.setAttribute("aria-label", tip);
    }
    input.setAttribute("aria-label", tip);
    try {
      const el = this.element;
      const sc = el?.querySelector?.(".dx3rd-fvtt-sheet-content");
      if (sc) this._rememberedScrollTop = sc.scrollTop;
    } catch (_e) {
      /* ignore */
    }
    await this.submit();
    this.render();
  }

  async _onRender(context, options) {
    await super._onRender?.(context, options);
    const el = this.element;
    if (!el) return;

    this._renderModeToggle();
    const { MODES } = this.constructor;
    el.classList.toggle("mode-edit", this.isEditable && this._mode === MODES.EDIT);
    el.classList.toggle("mode-play", this.isEditable && this._mode === MODES.PLAY);
    el.classList.toggle("locked", !this.isEditable);

    const $el = el.jquery ? el : $(el);
    const $form = this.form ? $(this.form) : $el.is("form") ? $el : $el.find("form").first();
    $form.off("submit.dx3rdFvttNoReload").on("submit.dx3rdFvttNoReload", (ev) => {
      ev.preventDefault();
    });

    // 편집 중 submitOnChange로 재렌더될 때 스크롤이 상단으로 튀는 문제 방지
    const rememberScroll = () => {
      if (!this._isSheetEditing()) return;
      const sc = this._dx3rdGetItemSheetScrollElement();
      if (sc) this._rememberedScrollTop = sc.scrollTop;
    };
    $form
      .off("input.dx3rdRememberScroll change.dx3rdRememberScroll")
      .on("input.dx3rdRememberScroll change.dx3rdRememberScroll", "input, select, textarea", rememberScroll);

    // 저장 필드가 아닌 로컬 검색 input의 blur/change가 submitOnChange를 일으켜
    // 검색 결과의 첫 클릭을 재렌더로 삼키지 않도록 form 전파만 차단한다.
    $el
      .find('input[type="search"]:not([name])')
      .off("change.dx3rdLocalSearch")
      .on("change.dx3rdLocalSearch", (ev) => ev.stopPropagation());

    queueMicrotask(() => {
      const sc = this._dx3rdGetItemSheetScrollElement();
      if (sc && this._rememberedScrollTop !== null) sc.scrollTop = this._rememberedScrollTop;
    });

    $el
      .off("keydown.dx3rdFvttEnterCommit")
      .on("keydown.dx3rdFvttEnterCommit", "input", (ev) => {
        if (ev.key !== "Enter") return;
        if (!this._isSheetEditing()) return;
        const input = ev.currentTarget;
        if (input.tagName !== "INPUT") return;
        const t = input.type;
        if (
          t === "checkbox" ||
          t === "radio" ||
          t === "file" ||
          t === "button" ||
          t === "submit" ||
          t === "reset" ||
          t === "hidden"
        ) {
          return;
        }
        ev.preventDefault();
        ev.stopPropagation();
        input.blur();
      });

    const FilePickerApp = foundry?.applications?.apps?.FilePicker ?? globalThis.FilePicker;
    $el
      .find('img.profile-img[data-edit="img"]')
      .off("click.dx3rdFvttItemIcon")
      .on("click.dx3rdFvttItemIcon", async (ev) => {
        if (!this._isSheetEditing()) return;
        ev.preventDefault();
        ev.stopPropagation();
        if (!FilePickerApp) {
          ui?.notifications?.error?.(game.i18n.localize("DX3rd.Error.FilePickerUnavailable"));
          return;
        }
        const fp = new FilePickerApp({
          type: "image",
          current: this.item?.img,
          callback: async (path) => {
            if (!path) return;
            await this.item.update({ img: path });
          }
        });
        fp.browse();
      });

    // 매크로 입력칸(`system.macro`) 드래그&드롭: 매크로를 `[이름]` 토큰으로 추가
    const bindMacroNameDrop = () => {
      const root = el.querySelector?.('[data-application-part="content"]') ?? el;
      if (!root?.querySelectorAll) return;
      root.querySelectorAll("input.item-option-macro-input").forEach((inp) => {
        if (!(inp instanceof HTMLInputElement)) return;
        if (inp.dataset.dx3rdMacroDropBound) return;
        inp.dataset.dx3rdMacroDropBound = "1";

        inp.addEventListener("dragover", (ev) => {
          if (!this._isSheetEditing()) return;
          ev.preventDefault();
        });

        inp.addEventListener("drop", async (ev) => {
          if (!this._isSheetEditing()) return;
          ev.preventDefault();
          ev.stopPropagation();
          try {
            const data = JSON.parse(ev.dataTransfer?.getData("text/plain") ?? "{}");
            if (!data || data.type !== "Macro") return;
            const uuid = String(data.uuid ?? "").trim();
            const id = String(data.id ?? "").trim();
            const doc = (await globalThis.fromUuid?.(uuid)) ?? (id ? game?.macros?.get?.(id) : null);
            const name = String(doc?.name ?? "").trim();
            if (!name) return;
            const token = `[${name}]`;
            const cur = String(inp.value ?? "").trim();
            const base = !cur ? "" : cur;
            inp.value = base ? `${base}${token}` : token;
            inp.dispatchEvent(new Event("change", { bubbles: true }));
          } catch (_e) {
            // ignore
          }
        });
      });
    };
    bindMacroNameDrop();
  }
}

window.DX3rdSheets = window.DX3rdSheets || {};
window.DX3rdSheets.DX3rdBaseItemSheet = DX3rdBaseItemSheet;

/**
 * 일회용 등 — 상세·효과·대상 탭 시트 컨텍스트(기타 제외).
 * `DX3rdSyndromeSheet`를 상속하지만 `super._prepareContext` 대신 호출해 신드롬 기본값이 섞이지 않게 한다.
 * @param {foundry.applications.sheets.ItemSheetV2} sheet
 * @param {object} options
 * @param {{ tabGroup: string, topAriaKey: string }} spec `tabGroup`은 `data-group`·탭 전환에 사용
 * @returns {Promise<object>}
 */
async function dx3rdPrepareItemSheetTabContext(sheet, options, spec) {
  const context = await foundry.applications.api.HandlebarsApplicationMixin(
    foundry.applications.sheets.ItemSheetV2
  ).prototype._prepareContext.call(sheet, options);
  const item = context.document ?? sheet.item;
  context.item = item;
  context.system ??= item?.system ?? {};
  if (item?.type === "vehicle") {
    window.DX3rdItemUtils?.ensureVehicleSystemDefaults?.(context.system, item);
  } else if (item?.type === "protect") {
    window.DX3rdItemUtils?.ensureProtectSystemDefaults?.(context.system, item);
  } else if (item?.type === "connection") {
    window.DX3rdItemUtils?.ensureConnectionSystemDefaults?.(context.system, item);
  } else {
    window.DX3rdItemUtils?.ensureWeaponSystemDefaults?.(context.system, item);
  }
  context.sheetTabGroup = spec.tabGroup;
  context.sheetTopAriaKey = spec.topAriaKey;
  context.canEdit = sheet._isSheetEditing();
  context.owner = item?.isOwner ?? false;
  context.editable = sheet._isSheetEditing();
  context.canUpdateItem = sheet.isEditable;

  const TextEditor = foundry.applications.ux.TextEditor;
  const rawDesc = context.system.description ?? "";
  context.enrichedDescription = await TextEditor.enrichHTML(rawDesc, {
    async: true,
    relativeTo: item,
    secrets: item.isOwner
  });

  const PM = foundry.applications.elements?.HTMLProseMirrorElement;
  context.descriptionField = null;
  if (sheet._isSheetEditing() && PM?.create) {
    const el = PM.create({
      name: "system.description",
      value: rawDesc,
      toggled: false,
      disabled: false,
      collaborate: false,
      rootId: context.rootId,
      classes: "dx3rd-desc__editor editor sized",
      dataset: {
        documentUuid: item.uuid
      }
    });
    context.descriptionField = new Handlebars.SafeString(el.outerHTML);
  }

  return context;
}

/**
 * 상세·효과·대상 탭 클릭 전환.
 * @param {JQuery} $el
 * @param {{ _activeItemSheetTab?: string }} sheet
 * @param {string} tabGroup `data-group`과 일치
 */
function dx3rdBindItemSheetTabs($el, sheet, tabGroup) {
  const $nav = $el.find(`nav.dx3rd-sheet-tabs[data-group='${tabGroup}']`);
  if (!$nav.length) return;
  const $panels = $el.find(`[data-group='${tabGroup}'][data-tab].dx3rd-sheet-tab-panel`);
  $nav
    .find("a.item")
    .off("click.dx3rdFvttItemSheetTabs")
    .on("click.dx3rdFvttItemSheetTabs", (ev) => {
      ev.preventDefault();
      const name = ev.currentTarget?.dataset?.tab;
      if (!name) return;
      $nav.find("a.item").removeClass("active");
      $(ev.currentTarget).addClass("active");
      $panels.each((_, panel) => {
        const on = panel.dataset.tab === name;
        panel.classList.toggle("active", on);
      });
      sheet._activeItemSheetTab = name;
    });

  let activeName = sheet._activeItemSheetTab ?? "detail";
  if (!$nav.find(`a.item[data-tab='${activeName}']`).length) {
    activeName = "detail";
    sheet._activeItemSheetTab = "detail";
  }
  $nav.find("a.item").removeClass("active");
  $nav.find(`a.item[data-tab='${activeName}']`).addClass("active");
  $panels.each((_, panel) => {
    const on = panel.dataset.tab === activeName;
    panel.classList.toggle("active", on);
  });
}

/**
 * 효과(옵션) 탭 공통 셀렉트 행 정의 — `DX3rd.CommonData` (RollType·RunTiming·Attack·Disable·UseReset 등) + 빈 값은 라벨 `-`.
 * 접두사 `_ITEM_OPTION_`: 이펙트만이 아니라 무기·술식·비클 등 **효과 탭을 쓰는 아이템 타입 전체**에서 공유한다.
 * @type {{ value: string, label?: string, labelKey?: string }[]}
 */
const _ITEM_OPTION_ROLL_TYPE = [
  { value: "", label: "-" },
  { value: "major", labelKey: "DX3rd.Timings.Major" },
  { value: "reaction", labelKey: "DX3rd.Timings.Reaction" },
  { value: "dodge", labelKey: "DX3rd.Dodge" },
  { value: "refer", labelKey: "DX3rd.CommonData.Refer" }
];
const _ITEM_OPTION_RUN_TIMING = [
  { value: "", label: "-" },
  { value: "immediate", labelKey: "DX3rd.CommonData.RunImmediate" },
  { value: "afterSuccess", labelKey: "DX3rd.CommonData.RunAfterSuccess" },
  { value: "afterHit", labelKey: "DX3rd.CommonData.RunAfterHit" },
  { value: "afterDamage", labelKey: "DX3rd.CommonData.RunAfterDamage" },
  { value: "afterMainProcess", labelKey: "DX3rd.Timings.MainProcessEnd" }
];

/** 술식 실행 타이밍(제한): `-` / `즉시` / `성공 시만` */
const _ITEM_OPTION_RUN_TIMING_SPELL = [
  { value: "", label: "-" },
  { value: "immediate", labelKey: "DX3rd.CommonData.RunImmediate" },
  { value: "afterSuccess", labelKey: "DX3rd.CommonData.RunAfterSuccess" }
];
const _ITEM_OPTION_ATTACK_TYPE = [
  { value: "", label: "-" },
  { value: "melee", labelKey: "DX3rd.CommonData.AttackMelee" },
  { value: "ranged", labelKey: "DX3rd.CommonData.AttackRanged" }
];
/** 해제 타이밍 — `afterSpell`(마술 굴림 직후)은 CRC ON일 때만 셀렉트에 표시, **리액션 직후 다음**. 라벨 조회는 `_ITEM_OPTION_DISABLE_ALL_FOR_LABEL`. */
const _ITEM_OPTION_DISABLE_POST_REACTION = [
  { value: "afterMajor", labelKey: "DX3rd.CommonData.DisableAfterMajor" },
  { value: "afterMain", labelKey: "DX3rd.Timings.MainProcessEnd" },
  { value: "afterRound", labelKey: "DX3rd.Timings.RoundEnd" },
  { value: "afterScene", labelKey: "DX3rd.Timings.SceneEnd" },
  { value: "afterScenario", labelKey: "DX3rd.Timings.ScenarioEnd" },
  { value: "disableNot", labelKey: "DX3rd.CommonData.DisableNot" }
];
const _ITEM_OPTION_DISABLE_REACTION_ROW = {
  value: "afterReaction",
  labelKey: "DX3rd.CommonData.DisableAfterReaction"
};
const _ITEM_OPTION_DISABLE_SPELL_ROW = {
  value: "afterSpell",
  labelKey: "DX3rd.CommonData.DisableAfterSpell"
};
const _ITEM_OPTION_DISABLE_ALL_FOR_LABEL = [
  { value: "", label: "-" },
  { value: "afterRoll", labelKey: "DX3rd.CommonData.DisableAfterRoll" },
  { value: "afterDamageRoll", labelKey: "DX3rd.CommonData.DisableAfterDamageRoll" },
  _ITEM_OPTION_DISABLE_REACTION_ROW,
  _ITEM_OPTION_DISABLE_SPELL_ROW,
  ..._ITEM_OPTION_DISABLE_POST_REACTION
];

/**
 * @param {boolean} crcEnabled `dx3rd-fvtt` · `crcMode`
 * @returns {typeof _ITEM_OPTION_DISABLE_ALL_FOR_LABEL}
 */
function _itemOptionDisableRowsForSelect(crcEnabled) {
  const head = [
    { value: "", label: "-" },
    { value: "afterRoll", labelKey: "DX3rd.CommonData.DisableAfterRoll" },
    { value: "afterDamageRoll", labelKey: "DX3rd.CommonData.DisableAfterDamageRoll" },
    _ITEM_OPTION_DISABLE_REACTION_ROW
  ];
  const spell = crcEnabled ? [_ITEM_OPTION_DISABLE_SPELL_ROW] : [];
  return [...head, ...spell, ..._ITEM_OPTION_DISABLE_POST_REACTION];
}
const _ITEM_OPTION_USE_RESET = [
  { value: "", label: "-" },
  { value: "afterMain", labelKey: "DX3rd.Timings.MainProcessEnd" },
  { value: "afterRound", labelKey: "DX3rd.Timings.RoundEnd" },
  { value: "afterScene", labelKey: "DX3rd.Timings.SceneEnd" },
  { value: "afterScenario", labelKey: "DX3rd.Timings.ScenarioEnd" }
];

/** 무기 효과 탭 — 공격 초기화(사용 초기화와 동일 타이밍, 라벨만 `AttackReset*`) */
const _ITEM_OPTION_ATTACK_RESET = [
  { value: "", label: "-" },
  { value: "afterMain", labelKey: "DX3rd.Timings.MainProcessEnd" },
  { value: "afterRound", labelKey: "DX3rd.Timings.RoundEnd" },
  { value: "afterScene", labelKey: "DX3rd.Timings.SceneEnd" },
  { value: "afterScenario", labelKey: "DX3rd.Timings.ScenarioEnd" }
];

function _itemOptionRowsToSelectOptions(rows) {
  return rows.map((row) => ({
    value: row.value,
    label: row.labelKey ? game.i18n.localize(row.labelKey) : row.label ?? "-"
  }));
}

function _itemOptionLabelFor(rows, current) {
  const v = String(current ?? "");
  const row = rows.find((r) => r.value === v);
  if (row) return row.labelKey ? game.i18n.localize(row.labelKey) : row.label ?? "-";
  return v || "-";
}

/** 상세 탭 타이밍 선택 — `DX3rd.Timings` 와 값 매핑 */
const _DX3RD_ITEM_TIMING_OPTIONS = [
  { value: "", label: "-" },
  { value: "setup", labelKey: "DX3rd.Timings.Setup" },
  { value: "initiative", labelKey: "DX3rd.Timings.Initiative" },
  { value: "minor", labelKey: "DX3rd.Timings.Minor" },
  { value: "major", labelKey: "DX3rd.Timings.Major" },
  { value: "reaction", labelKey: "DX3rd.Timings.Reaction" },
  { value: "majorReaction", labelKey: "DX3rd.Timings.MajorReaction" },
  { value: "auto", labelKey: "DX3rd.Timings.Auto" },
  { value: "cleanup", labelKey: "DX3rd.Timings.Cleanup" },
  { value: "always", labelKey: "DX3rd.Timings.Always" },
  { value: "refer", labelKey: "DX3rd.CommonData.Refer" }
];

/** 효과 탭 — 속성 보정 행: 속성별 타이밍·조건부·조건부 옵션 종류 */
const _ITEM_ATTR_EFFECT_DEFS = [
  { id: "dice", labelKey: "DX3rd.Attributes.Dice", timing: true, conditional: true, conditionalKind: "skill" },
  { id: "modify", labelKey: "DX3rd.Attributes.Modify", timing: true, conditional: true, conditionalKind: "skill" },
  { id: "critical", labelKey: "DX3rd.Attributes.Critical", timing: true, conditional: true, conditionalKind: "skill" },
  { id: "criticalMin", labelKey: "DX3rd.Attributes.CriticalMin", timing: true, conditional: true, conditionalKind: "skill" },
  { id: "attack", labelKey: "DX3rd.Attributes.Attack", timing: false, conditional: true, conditionalKind: "attack" },
  { id: "damageRoll", labelKey: "DX3rd.Attributes.DamageRoll", timing: false, conditional: true, conditionalKind: "damageRoll" },
  { id: "penetrate", labelKey: "DX3rd.Attributes.Penetrate", timing: false, conditional: true, conditionalKind: "penetrate" },
  { id: "armor", labelKey: "DX3rd.Attributes.Armor", timing: false, conditional: false, conditionalKind: null },
  { id: "guard", labelKey: "DX3rd.Attributes.Guard", timing: false, conditional: false, conditionalKind: null },
  { id: "reduce", labelKey: "DX3rd.Attributes.Reduce", timing: false, conditional: false, conditionalKind: null },
  { id: "hpMax", labelKey: "DX3rd.Attributes.HpMax", timing: false, conditional: false, conditionalKind: null },
  { id: "initiative", labelKey: "DX3rd.Attributes.Initiative", timing: false, conditional: false, conditionalKind: null },
  { id: "battleMove", labelKey: "DX3rd.BattleMove", timing: false, conditional: false, conditionalKind: null },
  { id: "fullMove", labelKey: "DX3rd.FullMove", timing: false, conditional: false, conditionalKind: null },
  { id: "stock", labelKey: "DX3rd.Attributes.Stock", timing: false, conditional: false, conditionalKind: null },
  { id: "saving", labelKey: "DX3rd.Attributes.Saving", timing: false, conditional: false, conditionalKind: null },
  { id: "add", labelKey: "DX3rd.Attributes.Add", timing: false, conditional: true, conditionalKind: "skill" },
  { id: "spellDice", labelKey: "DX3rd.Attributes.SpellDice", timing: false, conditional: false, conditionalKind: null },
  { id: "spellModify", labelKey: "DX3rd.Attributes.SpellModify", timing: false, conditional: false, conditionalKind: null }
];

const _ITEM_ATTR_EFFECT_MAP = new Map(_ITEM_ATTR_EFFECT_DEFS.map((d) => [d.id, d]));

/** CRC(크툴루) 비활성 시 속성 보정 목록에서 제외할 마술 옵션 */
const _ITEM_ATTR_CRC_ONLY_IDS = new Set(["spellDice", "spellModify"]);

/**
 * CRC 비활성 시 폼에 없는 마술 행을 이전 데이터에서 끼워 넣어 덮어쓰기로 삭제되지 않게 함.
 * @param {object[]} prev
 * @param {object[]} formCleaned
 * @param {boolean} crcEnabled
 * @returns {object[]}
 */
function _mergeAttributeEffectsPreservingSpellRows(prev, formCleaned, crcEnabled) {
  if (crcEnabled) return formCleaned;
  const prevArr = Array.isArray(prev) ? prev : [];
  let fi = 0;
  const out = [];
  for (const row of prevArr) {
    const a = String(row?.attribute ?? "").trim();
    if (_ITEM_ATTR_CRC_ONLY_IDS.has(a)) {
      out.push({
        attribute: a,
        timing: String(row?.timing ?? "").trim(),
        conditional: String(row?.conditional ?? "").trim(),
        formula: String(row?.formula ?? "").trim()
      });
      continue;
    }
    if (fi < formCleaned.length) out.push(formCleaned[fi++]);
  }
  while (fi < formCleaned.length) out.push(formCleaned[fi++]);
  return out;
}

/**
 * `add` 행에서 가산 조건부와 동일 대상을 `[…]`로 참조하면 계산식을 비운다 (`DX3rdActorUtils.isAddFormulaSelfReferential`).
 * @param {object[]} rows
 * @returns {boolean} 비움이 있었는지
 */
function _dx3rdSanitizeAddAttributeEffectSelfRefs(rows) {
  const check = window.DX3rdActorUtils?.isAddFormulaSelfReferential;
  if (typeof check !== "function" || !Array.isArray(rows)) return false;
  let cleared = false;
  for (const row of rows) {
    if (String(row?.attribute ?? "").trim() !== "add") continue;
    const cond = String(row?.conditional ?? "").trim();
    const f = String(row?.formula ?? "").trim();
    if (!cond || !f) continue;
    if (check(cond, f)) {
      row.formula = "";
      cleared = true;
    }
  }
  return cleared;
}

const _ITEM_ATTR_EFFECT_TIMING_OPTIONS = [
  { value: "", label: "-" },
  { value: "major", labelKey: "DX3rd.Timings.Major" },
  { value: "reaction", labelKey: "DX3rd.Timings.Reaction" },
  { value: "majorReaction", labelKey: "DX3rd.Timings.MajorReaction" },
  { value: "dodge", labelKey: "DX3rd.Dodge" },
  { value: "hit", labelKey: "DX3rd.Attributes.TimingHit" }
];

/**
 * @param {unknown} raw
 * @returns {object[]}
 */
function _normalizeAttributeEffectsStored(raw) {
  if (raw == null) return [];
  if (Array.isArray(raw)) return foundry.utils.duplicate(raw);
  if (typeof raw === "object") {
    const keys = Object.keys(raw)
      .filter((k) => /^\d+$/.test(k))
      .sort((a, b) => Number(a) - Number(b));
    return keys.map((k) => foundry.utils.duplicate(raw[k])).filter((r) => r && typeof r === "object");
  }
  return [];
}

/**
 * 공격력·데미지롤·장갑 무시 등 전투 속성 조건부 — 능력치/기능 열(신드롬·효과참조 제외).
 * @returns {{ value: string, label: string }[]}
 */
function _itemCombatConditionalSkillOptions() {
  const u = window.DX3rdActorUtils;
  return typeof u?.getPowerConditionalSkillSelectOptions === "function"
    ? u.getPowerConditionalSkillSelectOptions()
    : [{ value: "", label: "-" }];
}

/**
 * @param {"skill"|"attack"|"damageRoll"|"penetrate"|null} kind
 * @returns {{ value: string, label: string }[]}
 */
function _itemConditionalOptionsForKind(kind) {
  if (kind === "attack") {
    /** `attack` 조건부: 종별(-/백병/사격) + 능력치/기능(액터 유틸이 제공하는 표시 순서 유지) */
    const opts = [
      { value: "", label: "-" },
      { value: "attackClosed", label: game.i18n.localize("DX3rd.Attributes.AttackClosed") },
      { value: "attackRanged", label: game.i18n.localize("DX3rd.Attributes.AttackRanged") }
    ];
    const skillOpts = _itemCombatConditionalSkillOptions();
    // 또한 attack 전용 종별(attackClosed/attackRanged)과 빈 값은 중복 추가하지 않는다.
    const deny = new Set(["", "attackClosed", "attackRanged"]);
    const seen = new Set(opts.map((o) => o.value));
    for (const s of skillOpts) {
      const v = String(s?.value ?? "").trim();
      if (!v || deny.has(v) || seen.has(v)) continue;
      // skillOpts에 이미 라벨이 있으므로 그것을 우선 사용(없으면 fallback)
      const labelRaw = s?.label ?? v;
      const label = String(labelRaw ?? v);
      opts.push({ value: v, label });
      seen.add(v);
    }
    return opts;
  }
  if (kind === "damageRoll") {
    // `damageRoll` 조건부: 종별(-/백병/사격) + 능력치/기능(액터 유틸이 제공하는 표시 순서 유지)
    const opts = [
      { value: "", label: "-" },
      { value: "damageRollClosed", label: game.i18n.localize("DX3rd.Attributes.DamageRollClosed") },
      { value: "damageRollRanged", label: game.i18n.localize("DX3rd.Attributes.DamageRollRanged") }
    ];
    const skillOpts = _itemCombatConditionalSkillOptions();
    const deny = new Set(["", "damageRollClosed", "damageRollRanged"]);
    const seen = new Set(opts.map((o) => o.value));
    for (const s of skillOpts) {
      const v = String(s?.value ?? "").trim();
      if (!v || deny.has(v) || seen.has(v)) continue;
      const labelRaw = s?.label ?? v;
      const label = String(labelRaw ?? v);
      opts.push({ value: v, label });
      seen.add(v);
    }
    return opts;
  }
  if (kind === "penetrate") {
    const opts = [
      { value: "", label: "-" },
      { value: "penetrateClosed", label: game.i18n.localize("DX3rd.Attributes.PenetrateClosed") },
      { value: "penetrateRanged", label: game.i18n.localize("DX3rd.Attributes.PenetrateRanged") }
    ];
    const skillOpts = _itemCombatConditionalSkillOptions();
    const deny = new Set(["", "penetrateClosed", "penetrateRanged"]);
    const seen = new Set(opts.map((o) => o.value));
    for (const s of skillOpts) {
      const v = String(s?.value ?? "").trim();
      if (!v || deny.has(v) || seen.has(v)) continue;
      const labelRaw = s?.label ?? v;
      const label = String(labelRaw ?? v);
      opts.push({ value: v, label });
      seen.add(v);
    }
    return opts;
  }
  if (kind === "skill") {
    const u = window.DX3rdActorUtils;
    return typeof u?.getPowerConditionalSkillSelectOptions === "function"
      ? u.getPowerConditionalSkillSelectOptions()
      : [{ value: "", label: "-" }];
  }
  return [{ value: "", label: "-" }];
}

/**
 * @param {string} [timing]
 * @returns {string}
 */
function _itemAttrEffectTimingLabel(timing) {
  const v = String(timing ?? "");
  const row = _ITEM_ATTR_EFFECT_TIMING_OPTIONS.find((r) => r.value === v);
  if (row?.labelKey) return game.i18n.localize(row.labelKey);
  return row?.label ?? (v || "-");
}

/**
 * @param {string|null} kind
 * @param {string} value
 * @returns {string}
 */
function _itemAttrEffectConditionalLabel(kind, value) {
  const v = String(value ?? "").trim();
  if (!v) return "-";
  const opts = _itemConditionalOptionsForKind(kind);
  const hit = opts.find((o) => o.value === v);
  return hit?.label ?? v;
}

/**
 * 옵션 탭(자기 적용) / 대상 적용 탭 공통 — 속성 보정 행 컨텍스트.
 * @param {object[]} rawAttrFx
 * @param {boolean} crcEnabled
 * @returns {object[]}
 */
function _itemAttributeEffectRowsFromRaw(rawAttrFx, crcEnabled) {
  return rawAttrFx
    .map((row) => {
      const attribute = String(row?.attribute ?? "");
      const def = _ITEM_ATTR_EFFECT_MAP.get(attribute);
      const timingVisible = !!def?.timing;
      const conditionalVisible = !!def?.conditional;
      const ck = def?.conditionalKind ?? null;
      const conditionalSelectOptions = _itemConditionalOptionsForKind(ck);
      const attributeLabel = def?.labelKey
        ? game.i18n.localize(def.labelKey)
        : attribute || "-";
      return {
        attribute,
        timing: String(row?.timing ?? ""),
        conditional: String(row?.conditional ?? ""),
        formula: String(row?.formula ?? ""),
        timingVisible,
        conditionalVisible,
        conditionalSelectOptions,
        attributeLabel,
        timingLabel: _itemAttrEffectTimingLabel(row?.timing),
        conditionalLabel: _itemAttrEffectConditionalLabel(ck, row?.conditional)
      };
    })
    .filter((row) => crcEnabled || !_ITEM_ATTR_CRC_ONLY_IDS.has(String(row.attribute ?? "").trim()));
}

/**
 * 옵션 탭 공통 — 효과/대상 탭 셀렉트·속성 보정 행 컨텍스트(이펙트·무기 등; 타입 확장 시 `mode`만 추가).
 * @param {object} context
 * @param {foundry.documents.Item} item
 * @param {"power"|"psionic"|"weapon"|"spell"|"applied"} mode
 */
function dx3rdEnrichItemOptionTabContext(context, item, mode = "power") {
  const isWeapon = mode === "weapon";
  const isPsionic = mode === "psionic";
  const isSpell = mode === "spell";
  const isApplied = mode === "applied";
  const rtOpt = String(context.system?.rollType ?? "");
  context.itemAttackTypeLocked = isWeapon
    ? false
    : isSpell
      ? false
      : rtOpt === "" || rtOpt === "dodge" || rtOpt === "refer";
  context.itemActiveLockedByDisable = String(context.system?.disable ?? "") === "";
  context.itemUseLockedByReset = String(context.system?.used?.reset ?? "") === "";

  const crcEnabled = game.settings.get("dx3rd-fvtt", "crcMode");

  // 이펙트만: 노멀/이지/엑스트라 분기 (사이오닉은 분기 없음)
  if (!isWeapon && !isSpell && !isPsionic && !isApplied) {
    context.itemPowerTypeSelectOptions = [
      { value: "normal", label: game.i18n.localize("DX3rd.Items.Power") },
      { value: "easy", label: game.i18n.localize("DX3rd.Powers.Easy") },
      { value: "extra", label: game.i18n.localize("Basic.Etc") }
    ];
    const ptVal = String(context.system?.powerType ?? "normal");
    context.itemPowerTypeLabel =
      context.itemPowerTypeSelectOptions.find((o) => o.value === ptVal)?.label ?? ptVal;
  }

  // 이펙트·사이오닉: 기능/타이밍/판정 등 공통
  if (!isWeapon && !isSpell && !isApplied) {
    const actorUtils = window.DX3rdActorUtils;
    context.itemSkillSelectOptions =
      typeof actorUtils?.getSkillSelectOptions === "function"
        ? actorUtils.getSkillSelectOptions()
        : [{ value: "", label: "-" }];
    context.itemSkillLabel =
      typeof actorUtils?.formatItemSkillKeyLabel === "function"
        ? actorUtils.formatItemSkillKeyLabel(context.system?.skill)
        : "-";

    context.itemTimingSelectOptions = _DX3RD_ITEM_TIMING_OPTIONS.map((row) => ({
      value: row.value,
      label: row.labelKey ? game.i18n.localize(row.labelKey) : row.label ?? "-"
    }));
    const tVal = String(context.system?.timing ?? "");
    const tRow = _DX3RD_ITEM_TIMING_OPTIONS.find((r) => r.value === tVal);
    context.itemTimingLabel = tRow?.labelKey
      ? game.i18n.localize(tRow.labelKey)
      : tRow?.label ?? (tVal || "-");

    context.itemRollTypeSelectOptions = _itemOptionRowsToSelectOptions(_ITEM_OPTION_ROLL_TYPE);
    context.itemAttackTypeSelectOptions = _itemOptionRowsToSelectOptions(_ITEM_OPTION_ATTACK_TYPE);
    context.itemRollTypeLabel = _itemOptionLabelFor(_ITEM_OPTION_ROLL_TYPE, context.system?.rollType);
    context.itemAttackTypeLabel = _itemOptionLabelFor(
      _ITEM_OPTION_ATTACK_TYPE,
      context.itemAttackTypeLocked ? "" : context.system?.attackType
    );
  }

  const runTimingRows = isSpell ? _ITEM_OPTION_RUN_TIMING_SPELL : _ITEM_OPTION_RUN_TIMING;
  context.itemRunTimingSelectOptions = _itemOptionRowsToSelectOptions(runTimingRows);
  const targetAllowed =
    typeof window.DX3rdItemUtils?.targetAppliedTimingAllowedForItemType === "function"
      ? window.DX3rdItemUtils.targetAppliedTimingAllowedForItemType(item?.type ?? context.item?.type)
      : new Set(runTimingRows.map((r) => r.value).filter(Boolean));
  const targetRunTimingRows = runTimingRows.filter((r) => r.value === "" || targetAllowed.has(r.value));
  context.itemTargetAppliedRunTimingSelectOptions = _itemOptionRowsToSelectOptions(targetRunTimingRows);
  context.itemTargetAppliedRunTimingLabel = _itemOptionLabelFor(
    targetRunTimingRows,
    context.system?.targetApplied?.runTiming
  );
  const disableRowsForSelect = _itemOptionDisableRowsForSelect(crcEnabled);
  context.itemDisableSelectOptions = _itemOptionRowsToSelectOptions(disableRowsForSelect);
  context.itemUseResetSelectOptions = _itemOptionRowsToSelectOptions(_ITEM_OPTION_USE_RESET);

  context.itemRunTimingLabel = _itemOptionLabelFor(runTimingRows, context.system?.runTiming);
  context.itemDisableLabel = _itemOptionLabelFor(_ITEM_OPTION_DISABLE_ALL_FOR_LABEL, context.system?.disable);
  context.itemUseResetLabel = _itemOptionLabelFor(_ITEM_OPTION_USE_RESET, context.system?.used?.reset);

  context.itemTargetAppliedDisableSelectOptions = context.itemDisableSelectOptions;
  context.itemTargetAppliedDisableLabel = _itemOptionLabelFor(
    _ITEM_OPTION_DISABLE_ALL_FOR_LABEL,
    context.system?.targetApplied?.disable
  );

  context.stageCRCDisabled = !crcEnabled;
  const attrDefsForSelect = crcEnabled
    ? _ITEM_ATTR_EFFECT_DEFS
    : _ITEM_ATTR_EFFECT_DEFS.filter((d) => !_ITEM_ATTR_CRC_ONLY_IDS.has(d.id));
  context.itemAttributeSelectOptions = [
    { value: "", label: "-" },
    ...attrDefsForSelect.map((d) => ({
      value: d.id,
      label: game.i18n.localize(d.labelKey)
    }))
  ];
  context.itemAttrEffectTimingSelectOptions = _ITEM_ATTR_EFFECT_TIMING_OPTIONS.map((row) => ({
    value: row.value,
    label: row.labelKey ? game.i18n.localize(row.labelKey) : row.label ?? "-"
  }));

  const fromSourceFx = item?._source?.system?.attributes;
  const fromSystemFx = context.system?.attributes;
  const srcNormFx = _normalizeAttributeEffectsStored(fromSourceFx);
  const sysNormFx = _normalizeAttributeEffectsStored(fromSystemFx);
  const rawAttrFx = srcNormFx.length > 0 ? srcNormFx : sysNormFx;

  context.itemAttributeEffectRows = _itemAttributeEffectRowsFromRaw(rawAttrFx, crcEnabled);

  const fromSourceTaFx = item?._source?.system?.targetApplied?.attributes;
  const fromSystemTaFx = context.system?.targetApplied?.attributes;
  const srcNormTaFx = _normalizeAttributeEffectsStored(fromSourceTaFx);
  const sysNormTaFx = _normalizeAttributeEffectsStored(fromSystemTaFx);
  const rawTaFx = srcNormTaFx.length > 0 ? srcNormTaFx : sysNormTaFx;
  context.itemTargetAppliedAttributeEffectRows = _itemAttributeEffectRowsFromRaw(rawTaFx, crcEnabled);

  context.weaponAttackUseLockedByReset = isWeapon
    ? String(context.system?.used?.attackReset ?? "") === ""
    : true;
  context.weaponAttackResetSelectOptions = isWeapon
    ? _itemOptionRowsToSelectOptions(_ITEM_OPTION_ATTACK_RESET)
    : [];
  context.weaponAttackResetLabel = isWeapon
    ? _itemOptionLabelFor(_ITEM_OPTION_ATTACK_RESET, context.system?.used?.attackReset)
    : "-";

  dx3rdEnrichExtensionFeaturesContext(context, item);
}

/**
 * 확장 HP 데미지 — 셀렉트용 타이밍 행(아이템 타입별 필터).
 * @param {string} itemType
 */
function _dx3rdExtensionHpDamageTimingRowsForItemType(itemType) {
  const allowed =
    window.DX3rdSharedItem?.hpDamageTimingAllowedForItemType?.(itemType) ??
    new Set(["immediate", "afterSuccess", "afterHit", "afterDamage"]);
  return _ITEM_OPTION_RUN_TIMING.filter((r) => r.value !== "" && allowed.has(r.value));
}

/**
 * 확장 HP 회복 — 셀렉트용 타이밍 행(아이템 타입별 필터).
 * @param {string} itemType
 */
function _dx3rdExtensionHpHealTimingRowsForItemType(itemType) {
  const allowed =
    window.DX3rdSharedItem?.hpHealTimingAllowedForItemType?.(itemType) ??
    new Set(["immediate", "afterSuccess", "afterHit", "afterDamage"]);
  return _ITEM_OPTION_RUN_TIMING.filter((r) => r.value !== "" && allowed.has(r.value));
}

/**
 * 확장 탭 — `system.extension.features` 중 HP 데미지 행 시트용 컨텍스트.
 * @param {object} context
 * @param {foundry.documents.Item} [item]
 */
function dx3rdEnrichExtensionFeaturesContext(context, item) {
  const itemType = String(item?.type ?? context.item?.type ?? context.document?.type ?? "");
  const feats = Array.isArray(context.system?.extension?.features) ? context.system.extension.features : [];
  const timingRowsForSelect = _dx3rdExtensionHpDamageTimingRowsForItemType(itemType);
  context.extensionHpDamageTimingSelectOptions = _itemOptionRowsToSelectOptions(timingRowsForSelect);
  const timingRowsHealForSelect = _dx3rdExtensionHpHealTimingRowsForItemType(itemType);
  context.extensionHpHealTimingSelectOptions = _itemOptionRowsToSelectOptions(timingRowsHealForSelect);
  const timingRowsAll = _ITEM_OPTION_RUN_TIMING.filter((r) => r.value !== "");
  context.extensionHpDamageRows = feats
    .map((row, idx) => ({ row, idx }))
    .filter(({ row }) => String(row?.kind ?? "") === "hpDamage")
    .map(({ row, idx }) => {
      const timingLabel = _itemOptionLabelFor(timingRowsAll, row.timing);
      return { row, idx, timingLabel };
    });
  context.extensionHpHealRows = feats
    .map((row, idx) => ({ row, idx }))
    .filter(({ row }) => String(row?.kind ?? "") === "hpHeal")
    .map(({ row, idx }) => {
      const timingLabel = _itemOptionLabelFor(timingRowsAll, row.timing);
      const targetVal = _dx3rdSanitizeHpHealTarget(row?.target);
      const targetLabelKey =
        targetVal === "self"
          ? "DX3rd.CommonData.Self"
          : targetVal === "all"
            ? "DX3rd.CommonData.All"
            : "DX3rd.CommonData.Target";
      const targetLabel = game.i18n.localize(targetLabelKey);
      return { row, idx, timingLabel, targetLabel, targetVal };
    });
  context.isPowerItem = itemType === "power";
  context.extensionHpHealTargetSelectOptions = [
    { value: "self", label: game.i18n.localize("DX3rd.CommonData.Self") },
    { value: "target", label: game.i18n.localize("DX3rd.CommonData.Target") },
    { value: "all", label: game.i18n.localize("DX3rd.CommonData.All") }
  ];

  const condAllowed =
    window.DX3rdSharedItem?.conditionTimingAllowedForItemType?.(itemType) ?? new Set(["immediate"]);
  const condTimingRowsForSelect = _ITEM_OPTION_RUN_TIMING.filter((r) => r.value !== "" && condAllowed.has(r.value));
  context.extensionConditionTimingSelectOptions = _itemOptionRowsToSelectOptions(condTimingRowsForSelect);
  context.extensionConditionApplyToSelectOptions = [
    { value: "self", label: game.i18n.localize("DX3rd.CommonData.Self") },
    { value: "target", label: game.i18n.localize("DX3rd.CommonData.Target") }
  ];
  context.extensionConditionKeySelectOptions = [
    { value: "poisoned", label: game.i18n.localize("DX3rd.Conditions.Poisoned") },
    { value: "hatred", label: game.i18n.localize("DX3rd.Conditions.Hatred") },
    { value: "fear", label: game.i18n.localize("DX3rd.Conditions.Fear") },
    { value: "rigor", label: game.i18n.localize("DX3rd.Conditions.Rigor") },
    { value: "pressure", label: game.i18n.localize("DX3rd.Conditions.Pressure") },
    { value: "dazed", label: game.i18n.localize("DX3rd.Conditions.Dazed") },
    { value: "berserk", label: game.i18n.localize("DX3rd.Conditions.Berserk") },
    // 특수 상태(탑승 제외)
    { value: "stealth", label: game.i18n.localize("DX3rd.Conditions.Stealth") },
    { value: "fly", label: game.i18n.localize("DX3rd.Conditions.Fly") }
  ];
  context.extensionConditionUrgeEnabled =
    typeof game !== "undefined" && game.settings?.get?.("dx3rd-fvtt", "urgeOption") === true;
  context.extensionConditionBerserkTypeOptions = context.extensionConditionUrgeEnabled
    ? [
        { value: "-", label: "-" },
        { value: "release", label: game.i18n.localize("DX3rd.Conditions.UrgeRelease") },
        { value: "hunger", label: game.i18n.localize("DX3rd.Conditions.UrgeHunger") },
        { value: "bloodsucking", label: game.i18n.localize("DX3rd.Conditions.UrgeBloodsucking") },
        { value: "slaughter", label: game.i18n.localize("DX3rd.Conditions.UrgeSlaughter") },
        { value: "destruction", label: game.i18n.localize("DX3rd.Conditions.UrgeDestruction") },
        { value: "tourture", label: game.i18n.localize("DX3rd.Conditions.UrgeTourture") },
        { value: "distaste", label: game.i18n.localize("DX3rd.Conditions.UrgeDistaste") },
        { value: "battlelust", label: game.i18n.localize("DX3rd.Conditions.UrgeBattlelust") },
        { value: "delusion", label: game.i18n.localize("DX3rd.Conditions.UrgeDelusion") },
        { value: "selfmutilation", label: game.i18n.localize("DX3rd.Conditions.UrgeSelfmutilation") },
        { value: "fear", label: game.i18n.localize("DX3rd.Conditions.UrgeFear") },
        { value: "hatred", label: game.i18n.localize("DX3rd.Conditions.UrgeHatred") }
      ]
    : [{ value: "-", label: "-" }];

  context.extensionConditionRows = feats
    .map((row, idx) => ({ row, idx }))
    .filter(({ row }) => String(row?.kind ?? "") === "condition")
    .map(({ row, idx }) => {
      const timingLabel = _itemOptionLabelFor(timingRowsAll, row.timing);
      const applyTo = String(row.applyTo ?? "target").trim() === "self" ? "self" : "target";
      const applyToLabel = game.i18n.localize(applyTo === "self" ? "DX3rd.CommonData.Self" : "DX3rd.CommonData.Target");
      const ck = String(row.conditionKey ?? "").trim();
      const ckRow = context.extensionConditionKeySelectOptions.find((o) => o.value === ck);
      const conditionLabel = ckRow?.label ?? ck;
      const isPoisoned = ck === "poisoned";
      const isBerserk = ck === "berserk";
      return {
        row,
        idx,
        timingLabel,
        applyTo,
        applyToLabel,
        conditionKey: ck,
        conditionLabel,
        isPoisoned,
        isBerserk,
        poisonedValue: String(row.poisonedValue ?? ""),
        berserkType: String(row.berserkType ?? "-")
      };
    });

  // 무기 작성(추가) — 셀렉트 옵션(무기 시트와 동일 정의)
  const au = window.DX3rdActorUtils;
  context.extensionCreateWeaponSkillSelectOptions =
    typeof au?.getWeaponSkillSelectOptions === "function" ? au.getWeaponSkillSelectOptions() : [{ value: "", label: "-" }];
  context.extensionCreateWeaponTypeSelectOptions = [
    { value: "", label: "-" },
    { value: "closed", label: game.i18n.localize("DX3rd.Items.ClosedWeapon") },
    { value: "ranged", label: game.i18n.localize("DX3rd.Items.RangedWeapon") }
  ];
  context.extensionCreateWeaponRows = feats
    .map((row, idx) => ({ row, idx }))
    .filter(({ row }) => String(row?.kind ?? "") === "createWeapon")
    .map(({ row, idx }) => {
      const wt = String(row.weaponType ?? "").trim();
      const weaponTypeLabel =
        context.extensionCreateWeaponTypeSelectOptions.find((o) => o.value === wt)?.label ?? (wt || "-");
      const skillKey = String(row.skill ?? "").trim();
      const skillLabel =
        typeof au?.formatItemSkillKeyLabel === "function" ? au.formatItemSkillKeyLabel(skillKey) : (skillKey || "-");
      return { row, idx, weaponTypeLabel, skillLabel };
    });

  context.extensionCreateProtectRows = feats
    .map((row, idx) => ({ row, idx }))
    .filter(({ row }) => String(row?.kind ?? "") === "createProtect");

  context.extensionCreateVehicleRows = feats
    .map((row, idx) => ({ row, idx }))
    .filter(({ row }) => String(row?.kind ?? "") === "createVehicle")
    .map(({ row, idx }) => {
      const skillKey = String(row.skill ?? "").trim();
      const skillLabel =
        typeof au?.formatItemSkillKeyLabel === "function" ? au.formatItemSkillKeyLabel(skillKey) : (skillKey || "-");
      return { row, idx, skillLabel };
    });

  context.extensionUpdateWeaponRows = feats
    .map((row, idx) => ({ row, idx }))
    .filter(({ row }) => String(row?.kind ?? "") === "updateWeapon");

  context.extensionUpdateProtectRows = feats
    .map((row, idx) => ({ row, idx }))
    .filter(({ row }) => String(row?.kind ?? "") === "updateProtect");

  context.extensionUpdateVehicleRows = feats
    .map((row, idx) => ({ row, idx }))
    .filter(({ row }) => String(row?.kind ?? "") === "updateVehicle");
}

/**
 * @param {unknown} v
 * @param {string} itemType
 * @returns {string}
 */
function _dx3rdSanitizeHpDamageTiming(v, itemType) {
  const fn = window.DX3rdSharedItem?.clampHpDamageTimingForItemType;
  if (typeof fn === "function") return fn(v, itemType);
  const t = String(v ?? "immediate").trim();
  return ["immediate", "afterSuccess", "afterHit", "afterDamage", "afterMainProcess"].includes(t) ? t : "immediate";
}

/**
 * @param {unknown} v
 * @param {string} itemType
 * @returns {string}
 */
function _dx3rdSanitizeHpHealTiming(v, itemType) {
  const fn = window.DX3rdSharedItem?.clampHpHealTimingForItemType;
  if (typeof fn === "function") return fn(v, itemType);
  const t = String(v ?? "immediate").trim();
  return ["immediate", "afterSuccess", "afterHit", "afterDamage"].includes(t) ? t : "immediate";
}

/**
 * HP 회복 확장 — 대상: 자신 / 대상 / 전체(자신+타겟).
 * @param {unknown} v
 * @returns {"self"|"target"|"all"}
 */
function _dx3rdSanitizeHpHealTarget(v) {
  const t = String(v ?? "target").trim();
  if (t === "self") return "self";
  if (t === "all") return "all";
  return "target";
}

/**
 * 옵션 탭 공통 — 폼에서 `system` 병합 후 규칙·`ensure*` 적용.
 * @param {foundry.documents.Item} item
 * @param {object} expanded
 * @param {object} formData
 * @param {(system: object) => void} applyOptionRules
 * @param {(system: object, item: foundry.documents.Item) => void} ensureDefaults
 */
function dx3rdProcessOptionTabItemSystemUpdate(item, expanded, formData, applyOptionRules, ensureDefaults) {
  expanded.system ??= {};
  let addFormulaSelfReferenceCleared = false;

  expanded.system.targetApplied ??= {};
  const taExp = expanded.system.targetApplied;
  const taPrev = item.system?.targetApplied ?? {};
  if (taExp.check === undefined) taExp.check = taPrev.check ?? false;
  if (taExp.runTiming === undefined) taExp.runTiming = taPrev.runTiming ?? "";
  if (taExp.disable === undefined) taExp.disable = taPrev.disable ?? "";

  const hasAttrFxKeys = Object.keys(formData ?? {}).some((k) => String(k).startsWith("system.attributes."));
  if (hasAttrFxKeys) {
    let effects = expanded.system.attributes;
    if (effects != null) {
      if (!Array.isArray(effects) && typeof effects === "object") {
        const keys = Object.keys(effects)
          .filter((k) => /^\d+$/.test(k))
          .sort((a, b) => Number(a) - Number(b));
        effects = keys.map((k) => effects[k]);
      }
      if (Array.isArray(effects)) {
        const cleaned = [];
        for (const row of effects) {
          const r = row || {};
          let attribute = String(r.attribute ?? "").trim();
          let timing = String(r.timing ?? "").trim();
          let conditional = String(r.conditional ?? "").trim();
          const formula = String(r.formula ?? "").trim();
          const def = _ITEM_ATTR_EFFECT_MAP.get(attribute);
          if (!def) attribute = "";
          if (!def?.timing) timing = "";
          if (!def?.conditional) conditional = "";
          if (!attribute && !formula && !timing && !conditional) continue;
          cleaned.push({ attribute, timing, conditional, formula });
        }
        const crcEnabled = game.settings.get("dx3rd-fvtt", "crcMode");
        if (_dx3rdSanitizeAddAttributeEffectSelfRefs(cleaned)) addFormulaSelfReferenceCleared = true;
        expanded.system.attributes = _mergeAttributeEffectsPreservingSpellRows(
          item.system?.attributes,
          cleaned,
          crcEnabled
        );
      }
    }
  }

  const hasTargetAttrFxKeys = Object.keys(formData ?? {}).some((k) =>
    String(k).startsWith("system.targetApplied.attributes.")
  );
  if (hasTargetAttrFxKeys) {
    expanded.system.targetApplied ??= {};
    let taEffects = expanded.system.targetApplied.attributes;
    if (taEffects != null) {
      if (!Array.isArray(taEffects) && typeof taEffects === "object") {
        const keys = Object.keys(taEffects)
          .filter((k) => /^\d+$/.test(k))
          .sort((a, b) => Number(a) - Number(b));
        taEffects = keys.map((k) => taEffects[k]);
      }
      if (Array.isArray(taEffects)) {
        const cleaned = [];
        for (const row of taEffects) {
          const r = row || {};
          let attribute = String(r.attribute ?? "").trim();
          let timing = String(r.timing ?? "").trim();
          let conditional = String(r.conditional ?? "").trim();
          const formula = String(r.formula ?? "").trim();
          const def = _ITEM_ATTR_EFFECT_MAP.get(attribute);
          if (!def) attribute = "";
          if (!def?.timing) timing = "";
          if (!def?.conditional) conditional = "";
          if (!attribute && !formula && !timing && !conditional) continue;
          cleaned.push({ attribute, timing, conditional, formula });
        }
        const crcEnabled = game.settings.get("dx3rd-fvtt", "crcMode");
        if (_dx3rdSanitizeAddAttributeEffectSelfRefs(cleaned)) addFormulaSelfReferenceCleared = true;
        expanded.system.targetApplied.attributes = _mergeAttributeEffectsPreservingSpellRows(
          item.system?.targetApplied?.attributes,
          cleaned,
          crcEnabled
        );
      }
    }
  }

  const hasExtFeatKeys = Object.keys(formData ?? {}).some((k) =>
    String(k).startsWith("system.extension.features.")
  );
  if (hasExtFeatKeys && expanded.system?.extension) {
    let feats = expanded.system.extension.features;
    if (feats != null) {
      if (!Array.isArray(feats) && typeof feats === "object") {
        const keys = Object.keys(feats)
          .filter((k) => /^\d+$/.test(k))
          .sort((a, b) => Number(a) - Number(b));
        feats = keys.map((k) => feats[k]);
      }
      if (Array.isArray(feats)) {
        const prevFeats = Array.isArray(item.system?.extension?.features)
          ? foundry.utils.duplicate(item.system.extension.features)
          : [];
        const prevById = new Map();
        for (const p of prevFeats) {
          if (p && typeof p === "object" && p.id) prevById.set(String(p.id), p);
        }
        const cleaned = [];
        /* submitOnChange 는 변경된 필드만 넘길 수 있어 `features[i]` 에 id/kind 가 없을 수 있음 → 인덱스로 prev 와 병합.
         * 펼친 배열 길이가 짧으면(한 칸만 수정) 나머지 인덱스는 문서 상태 유지. */
        const len = Math.max(feats.length, prevFeats.length);
        for (let fi = 0; fi < len; fi++) {
          const row = feats[fi];
          const prevByIndex = prevFeats[fi] && typeof prevFeats[fi] === "object" ? prevFeats[fi] : null;
          if (row === undefined || row === null) {
            if (prevByIndex) {
              const k = String(prevByIndex.kind ?? "").trim();
              if (k === "hpDamage") {
                cleaned.push({
                  id: String(prevByIndex.id ?? "").trim() || foundry.utils.randomID(),
                  kind: "hpDamage",
                  timing: _dx3rdSanitizeHpDamageTiming(prevByIndex.timing, item.type),
                  damageDice: String(prevByIndex.damageDice ?? ""),
                  damageModify: String(prevByIndex.damageModify ?? ""),
                  restriction: {
                    ignoreArmor: Boolean(prevByIndex.restriction?.ignoreArmor),
                    ignoreGuard: Boolean(prevByIndex.restriction?.ignoreGuard),
                    ignoreReduce: Boolean(prevByIndex.restriction?.ignoreReduce)
                  }
                });
              } else if (k === "hpHeal") {
                cleaned.push({
                  id: String(prevByIndex.id ?? "").trim() || foundry.utils.randomID(),
                  kind: "hpHeal",
                  timing: _dx3rdSanitizeHpHealTiming(prevByIndex.timing, item.type),
                  healDice: String(prevByIndex.healDice ?? ""),
                  healModify: String(prevByIndex.healModify ?? ""),
                  reviveDefeated: Boolean(prevByIndex.reviveDefeated),
                  resurrect: item.type === "power" ? Boolean(prevByIndex.resurrect) : false,
                  target: _dx3rdSanitizeHpHealTarget(prevByIndex.target)
                });
              } else if (k === "condition") {
                const allowed =
                  window.DX3rdSharedItem?.conditionTimingAllowedForItemType?.(item.type) ?? new Set(["immediate"]);
                const t = String(prevByIndex.timing ?? "immediate").trim();
                const timing = allowed.has(t) ? t : "immediate";
                const keyRaw = String(prevByIndex.conditionKey ?? "").trim();
                const conditionKey =
                  keyRaw === "poisoned" ||
                  keyRaw === "hatred" ||
                  keyRaw === "fear" ||
                  keyRaw === "berserk" ||
                  keyRaw === "rigor" ||
                  keyRaw === "pressure" ||
                  keyRaw === "dazed" ||
                  keyRaw === "stealth" ||
                  keyRaw === "fly"
                    ? keyRaw
                    : "poisoned";
                const applyTo = String(prevByIndex.applyTo ?? "target").trim() === "self" ? "self" : "target";
                const urgeEnabled =
                  typeof game !== "undefined" && game.settings?.get?.("dx3rd-fvtt", "urgeOption") === true;
                const poisonedValue = conditionKey === "poisoned" ? String(prevByIndex.poisonedValue ?? "") : "";
                const berserkTypeRaw = String(prevByIndex.berserkType ?? "-").trim() || "-";
                const berserkType = conditionKey === "berserk" && urgeEnabled ? berserkTypeRaw : "-";
                cleaned.push({
                  id: String(prevByIndex.id ?? "").trim() || foundry.utils.randomID(),
                  kind: "condition",
                  timing,
                  conditionKey,
                  applyTo,
                  poisonedValue,
                  berserkType
                });
              } else if (k) {
                cleaned.push({
                  id: String(prevByIndex.id ?? "").trim() || foundry.utils.randomID(),
                  kind: k
                });
              }
            }
            continue;
          }
          const rRaw = row && typeof row === "object" ? row : {};
          const idKey = String(rRaw.id ?? "").trim();
          const prevByIdHit = idKey ? prevById.get(idKey) : null;
          const prev = prevByIdHit ?? prevByIndex;
          const r = prev
            ? foundry.utils.mergeObject(foundry.utils.duplicate(prev), rRaw, { inplace: false, overwrite: true })
            : { ...rRaw };
          let kind = String(r.kind ?? "").trim();
          if (!kind && prev) kind = String(prev.kind ?? "").trim();
          if (kind === "hpDamage") {
            cleaned.push({
              id: String(r.id ?? "").trim() || foundry.utils.randomID(),
              kind: "hpDamage",
              timing: _dx3rdSanitizeHpDamageTiming(r.timing, item.type),
              damageDice: String(r.damageDice ?? ""),
              damageModify: String(r.damageModify ?? ""),
              restriction: {
                ignoreArmor: Boolean(r.restriction?.ignoreArmor),
                ignoreGuard: Boolean(r.restriction?.ignoreGuard),
                ignoreReduce: Boolean(r.restriction?.ignoreReduce)
              }
            });
          } else if (kind === "hpHeal") {
            const resurrect = item.type === "power" ? Boolean(r.resurrect) : false;
            const isResurrect = resurrect === true;
            const targetRaw = String(r.target ?? (prev?.target ?? "target")).trim();
            const target = isResurrect ? "self" : _dx3rdSanitizeHpHealTarget(targetRaw);
            cleaned.push({
              id: String(r.id ?? "").trim() || foundry.utils.randomID(),
              kind: "hpHeal",
              timing: _dx3rdSanitizeHpHealTiming(r.timing, item.type),
              healDice: String(r.healDice ?? ""),
              healModify: String(r.healModify ?? ""),
              reviveDefeated: Boolean(r.reviveDefeated),
              resurrect,
              target
            });
          } else if (kind === "condition") {
            const allowed =
              window.DX3rdSharedItem?.conditionTimingAllowedForItemType?.(item.type) ?? new Set(["immediate"]);
            const t = String(r.timing ?? "immediate").trim();
            const timing = allowed.has(t) ? t : "immediate";

            const keyRaw = String(r.conditionKey ?? r.key ?? "").trim();
            const conditionKey =
              keyRaw === "poisoned" ||
              keyRaw === "hatred" ||
              keyRaw === "fear" ||
              keyRaw === "berserk" ||
              keyRaw === "rigor" ||
              keyRaw === "pressure" ||
              keyRaw === "dazed" ||
              keyRaw === "stealth" ||
              keyRaw === "fly"
                ? keyRaw
                : "poisoned";

            const applyTo = String(r.applyTo ?? (prev?.applyTo ?? "target")).trim() === "self" ? "self" : "target";
            const poisonedValue =
              conditionKey === "poisoned" ? String(r.poisonedValue ?? (prev?.poisonedValue ?? "")) : "";

            const urgeEnabled =
              typeof game !== "undefined" && game.settings?.get?.("dx3rd-fvtt", "urgeOption") === true;
            const berserkTypeRaw = String(r.berserkType ?? (prev?.berserkType ?? "-")).trim() || "-";
            const berserkType = conditionKey === "berserk" && urgeEnabled ? berserkTypeRaw : "-";

            cleaned.push({
              id: String(r.id ?? "").trim() || foundry.utils.randomID(),
              kind: "condition",
              timing,
              conditionKey,
              applyTo,
              poisonedValue,
              berserkType
            });
          } else if (kind === "createWeapon") {
            cleaned.push({
              id: String(r.id ?? "").trim() || foundry.utils.randomID(),
              kind: "createWeapon",
              timing: "immediate",
              name: String(r.name ?? (prev?.name ?? "")),
              weaponType: String(r.weaponType ?? (prev?.weaponType ?? "")).trim(),
              skill: String(r.skill ?? (prev?.skill ?? "")).trim(),
              count: String(r.count ?? (prev?.count ?? "1")),
              modify: String(r.modify ?? (prev?.modify ?? "0")),
              attack: String(r.attack ?? (prev?.attack ?? "0")),
              guard: String(r.guard ?? (prev?.guard ?? "0")),
              range: String(r.range ?? (prev?.range ?? ""))
            });
          } else if (kind === "createProtect") {
            cleaned.push({
              id: String(r.id ?? "").trim() || foundry.utils.randomID(),
              kind: "createProtect",
              timing: "immediate",
              name: String(r.name ?? (prev?.name ?? "")),
              dodge: String(r.dodge ?? (prev?.dodge ?? "0")),
              init: String(r.init ?? (prev?.init ?? "0")),
              armor: String(r.armor ?? (prev?.armor ?? "0"))
            });
          } else if (kind === "createVehicle") {
            cleaned.push({
              id: String(r.id ?? "").trim() || foundry.utils.randomID(),
              kind: "createVehicle",
              timing: "immediate",
              name: String(r.name ?? (prev?.name ?? "")),
              skill: String(r.skill ?? (prev?.skill ?? "")).trim(),
              attack: String(r.attack ?? (prev?.attack ?? "0")),
              initiative: String(r.initiative ?? (prev?.initiative ?? "0")),
              armor: String(r.armor ?? (prev?.armor ?? "0")),
              move: String(r.move ?? (prev?.move ?? "0"))
            });
          } else if (kind === "updateWeapon") {
            cleaned.push({
              id: String(r.id ?? "").trim() || foundry.utils.randomID(),
              kind: "updateWeapon",
              timing: "immediate",
              modify: String(r.modify ?? (prev?.modify ?? "0")),
              attack: String(r.attack ?? (prev?.attack ?? "0")),
              guard: String(r.guard ?? (prev?.guard ?? "0")),
              range: String(r.range ?? (prev?.range ?? ""))
            });
          } else if (kind === "updateProtect") {
            cleaned.push({
              id: String(r.id ?? "").trim() || foundry.utils.randomID(),
              kind: "updateProtect",
              timing: "immediate",
              dodge: String(r.dodge ?? (prev?.dodge ?? "0")),
              init: String(r.init ?? (prev?.init ?? "0")),
              armor: String(r.armor ?? (prev?.armor ?? "0"))
            });
          } else if (kind === "updateVehicle") {
            cleaned.push({
              id: String(r.id ?? "").trim() || foundry.utils.randomID(),
              kind: "updateVehicle",
              timing: "immediate",
              attack: String(r.attack ?? (prev?.attack ?? "0")),
              initiative: String(r.initiative ?? (prev?.initiative ?? "0")),
              armor: String(r.armor ?? (prev?.armor ?? "0")),
              move: String(r.move ?? (prev?.move ?? "0"))
            });
          } else if (kind) {
            cleaned.push({
              id: String(r.id ?? "").trim() || foundry.utils.randomID(),
              kind
            });
          }
        }
        expanded.system.extension.features = cleaned;
      }
    }
  }

  if (addFormulaSelfReferenceCleared) {
    ui.notifications?.warn?.(game.i18n.localize("DX3rd.Attributes.FormulaSelfReferenceCleared"));
  }

  applyOptionRules(expanded.system);
  ensureDefaults(expanded.system, item);
}

/**
 * 옵션 탭 공통 — 상세 / 효과 / 대상 탭 전환.
 * @param {JQuery} $el
 * @param {object} sheet `activeTabKey`에 활성 탭 이름 저장
 * @param {{ dataGroup: string, navClass: string, panelClass: string, clickNamespace: string, activeTabKey: string, defaultTab?: string }} spec `defaultTab`: 최초·저장값 없을 때 활성 탭(`data-tab`, 기본 `detail`)
 */
function dx3rdBindOptionTabItemTabs($el, sheet, spec) {
  const { dataGroup, navClass, panelClass, clickNamespace, activeTabKey } = spec;
  const fallback = String(spec.defaultTab ?? "detail").trim() || "detail";
  const $nav = $el.find(`nav.${navClass}[data-group='${dataGroup}']`);
  if (!$nav.length) return;
  const $panels = $el.find(`[data-group='${dataGroup}'][data-tab].${panelClass}`);
  const ev = `click.${clickNamespace}`;
  $nav
    .find("a.item")
    .off(ev)
    .on(ev, (clickEv) => {
      clickEv.preventDefault();
      const name = clickEv.currentTarget?.dataset?.tab;
      if (!name) return;
      $nav.find("a.item").removeClass("active");
      $(clickEv.currentTarget).addClass("active");
      $panels.each((_, panel) => {
        const on = panel.dataset.tab === name;
        panel.classList.toggle("active", on);
      });
      sheet[activeTabKey] = name;
    });

  let activeName = sheet[activeTabKey] ?? fallback;
  if (!$nav.find(`a.item[data-tab='${activeName}']`).length) {
    activeName = fallback;
    sheet[activeTabKey] = fallback;
  }
  $nav.find("a.item").removeClass("active");
  $nav.find(`a.item[data-tab='${activeName}']`).addClass("active");
  $panels.each((_, panel) => {
    const on = panel.dataset.tab === activeName;
    panel.classList.toggle("active", on);
  });
}

/**
 * 옵션 탭 공통 — 효과·대상 탭 속성 보정 행 추가/삭제 (`data-action` 동일).
 * @param {JQuery} $el
 * @param {object} sheet
 * @param {{ attrNs: string, targetNs: string }} spec jQuery 이벤트 네임스페이스(점 없이)
 */
function dx3rdBindOptionTabAttributeEffectButtons($el, sheet, spec) {
  const { attrNs, targetNs } = spec;
  const evAttr = `click.${attrNs}`;
  const evTarget = `click.${targetNs}`;

  $el
    .find("[data-action='power-add-attr-effect']")
    .off(evAttr)
    .on(evAttr, async (ev) => {
      ev.preventDefault();
      if (!sheet.isEditable || !sheet._isSheetEditing()) return;
      const cur = foundry.utils.duplicate(sheet.item.system.attributes ?? []);
      cur.push({ attribute: "", timing: "", conditional: "", formula: "" });
      await sheet.item.update({ "system.attributes": cur });
      sheet.render();
    });
  $el
    .find("[data-action='power-remove-attr-effect']")
    .off(evAttr)
    .on(evAttr, async (ev) => {
      ev.preventDefault();
      if (!sheet.isEditable || !sheet._isSheetEditing()) return;
      const idx = Number(ev.currentTarget?.dataset?.index);
      if (Number.isNaN(idx)) return;
      const cur = foundry.utils.duplicate(sheet.item.system.attributes ?? []);
      cur.splice(idx, 1);
      await sheet.item.update({ "system.attributes": cur });
      sheet.render();
    });
  $el
    .find("[data-action='power-add-target-applied-attr-effect']")
    .off(evTarget)
    .on(evTarget, async (ev) => {
      ev.preventDefault();
      if (!sheet.isEditable || !sheet._isSheetEditing()) return;
      const cur = foundry.utils.duplicate(sheet.item.system.targetApplied?.attributes ?? []);
      cur.push({ attribute: "", timing: "", conditional: "", formula: "" });
      await sheet.item.update({ "system.targetApplied.attributes": cur });
      sheet.render();
    });
  $el
    .find("[data-action='power-remove-target-applied-attr-effect']")
    .off(evTarget)
    .on(evTarget, async (ev) => {
      ev.preventDefault();
      if (!sheet.isEditable || !sheet._isSheetEditing()) return;
      const idx = Number(ev.currentTarget?.dataset?.index);
      if (Number.isNaN(idx)) return;
      const cur = foundry.utils.duplicate(sheet.item.system.targetApplied?.attributes ?? []);
      cur.splice(idx, 1);
      await sheet.item.update({ "system.targetApplied.attributes": cur });
      sheet.render();
    });

  const evExt = `click.dx3rdExtFeature`;
  const evExtSel = `change.dx3rdExtFeatureSelect`;
  const $extSelect = $el.find("select.dx3rd-ext-add-header__select");
  if ($extSelect.length) {
    // 렌더 중 한 번 더 그려져도 사용자가 고른 값이 유지되도록, 시트 인스턴스에 저장한다.
    const cur = String($extSelect.val?.() ?? "").trim();
    if (!sheet._dx3rdExtAddFeatureKind) {
      sheet._dx3rdExtAddFeatureKind = cur || "hpDamage";
    } else {
      $extSelect.val(sheet._dx3rdExtAddFeatureKind);
    }
    $extSelect
      .off(evExtSel)
      .on(evExtSel, () => {
        const v = String($extSelect.val?.() ?? "").trim() || "hpDamage";
        sheet._dx3rdExtAddFeatureKind = v;
      });
  }
  $el
    .find("[data-action='dx3rd-ext-add-feature']")
    .off(evExt)
    .on(evExt, async (ev) => {
      ev.preventDefault();
      if (!sheet.isEditable || !sheet._isSheetEditing()) return;
      const $hdr = $(ev.currentTarget).closest(".dx3rd-ext-add-header");
      const kind =
        String($hdr.find("select.dx3rd-ext-add-header__select").val() ?? "").trim() ||
        String(sheet._dx3rdExtAddFeatureKind ?? "").trim() ||
        "hpDamage";
      const cur = foundry.utils.duplicate(sheet.item.system.extension?.features ?? []);
      if (kind === "hpDamage") {
        cur.push({
          id: foundry.utils.randomID(),
          kind: "hpDamage",
          timing: "immediate",
          damageDice: "",
          damageModify: "",
          restriction: { ignoreArmor: false, ignoreGuard: false, ignoreReduce: false }
        });
        await sheet.item.update({ "system.extension.features": cur });
        sheet.render();
        return;
      }
      if (kind === "hpHeal") {
        cur.push({
          id: foundry.utils.randomID(),
          kind: "hpHeal",
          timing: "immediate",
          healDice: "",
          healModify: "",
          reviveDefeated: false,
          resurrect: false,
          target: "target"
        });
        await sheet.item.update({ "system.extension.features": cur });
        sheet.render();
        return;
      }
      if (kind === "condition") {
        cur.push({
          id: foundry.utils.randomID(),
          kind: "condition",
          timing: "immediate",
          conditionKey: "poisoned",
          applyTo: "target",
          poisonedValue: "",
          berserkType: "-"
        });
        await sheet.item.update({ "system.extension.features": cur });
        sheet.render();
        return;
      }
      if (kind === "createWeapon") {
        cur.push({
          id: foundry.utils.randomID(),
          kind: "createWeapon",
          timing: "immediate",
          name: "",
          weaponType: "",
          skill: "",
          count: "1",
          modify: "0",
          attack: "0",
          guard: "0",
          range: ""
        });
        await sheet.item.update({ "system.extension.features": cur });
        sheet.render();
        return;
      }
      if (kind === "createProtect") {
        cur.push({
          id: foundry.utils.randomID(),
          kind: "createProtect",
          timing: "immediate",
          name: "",
          dodge: "0",
          init: "0",
          armor: "0"
        });
        await sheet.item.update({ "system.extension.features": cur });
        sheet.render();
        return;
      }
      if (kind === "createVehicle") {
        cur.push({
          id: foundry.utils.randomID(),
          kind: "createVehicle",
          timing: "immediate",
          name: "",
          skill: "",
          attack: "0",
          initiative: "0",
          armor: "0",
          move: "0"
        });
        await sheet.item.update({ "system.extension.features": cur });
        sheet.render();
        return;
      }
      if (kind === "updateWeapon") {
        cur.push({
          id: foundry.utils.randomID(),
          kind: "updateWeapon",
          timing: "immediate",
          modify: "0",
          attack: "0",
          guard: "0",
          range: ""
        });
        await sheet.item.update({ "system.extension.features": cur });
        sheet.render();
        return;
      }
      if (kind === "updateProtect") {
        cur.push({
          id: foundry.utils.randomID(),
          kind: "updateProtect",
          timing: "immediate",
          dodge: "0",
          init: "0",
          armor: "0"
        });
        await sheet.item.update({ "system.extension.features": cur });
        sheet.render();
        return;
      }
      if (kind === "updateVehicle") {
        cur.push({
          id: foundry.utils.randomID(),
          kind: "updateVehicle",
          timing: "immediate",
          attack: "0",
          initiative: "0",
          armor: "0",
          move: "0"
        });
        await sheet.item.update({ "system.extension.features": cur });
        sheet.render();
        return;
      }
    });
  $el
    .find("[data-action='dx3rd-ext-remove-feature']")
    .off(evExt)
    .on(evExt, async (ev) => {
      ev.preventDefault();
      if (!sheet.isEditable || !sheet._isSheetEditing()) return;
      const idx = Number(ev.currentTarget?.dataset?.index);
      if (Number.isNaN(idx)) return;
      const cur = foundry.utils.duplicate(sheet.item.system.extension?.features ?? []);
      cur.splice(idx, 1);
      await sheet.item.update({ "system.extension.features": cur });
      sheet.render();
    });
}

/**
 * 옵션 탭 공통 — 대상 탭 `targetApplied.check` / 해제 잠금.
 * @param {JQuery} $el
 * @param {object} sheet
 * @param {string} changeNamespace `change`에 붙는 네임스페이스(예: `.dx3rdPowerTargetAppliedLock`)
 */
function dx3rdBindOptionTabTargetAppliedFieldLocks($el, sheet, changeNamespace) {
  if (!sheet._isSheetEditing()) return;
  const $chk = $el.find('input[type="checkbox"][name="system.targetApplied.check"]');
  const $rt = $el.find('select[name="system.targetApplied.runTiming"]');
  const $dis = $el.find('select[name="system.targetApplied.disable"]');
  if (!$chk.length || !$dis.length) return;

  const apply = () => {
    const on = !!$chk.prop("checked");
    $rt.prop("disabled", !on);
    $dis.prop("disabled", !on);
  };

  const ch = `change${changeNamespace}`;
  $chk.off(ch).on(ch, apply);
  $rt.off(ch).on(ch, apply);
  $dis.off(ch).on(ch, apply);
  apply();
}

/**
 * **시트** 공용 API 묶음(옵션 탭 스키마 / 단순 3탭 등).
 * @type {{
 *   optionTab: {
 *     enrichOptionTabContext: typeof dx3rdEnrichItemOptionTabContext,
 *     processSystemUpdate: typeof dx3rdProcessOptionTabItemSystemUpdate,
 *     bindTabs: typeof dx3rdBindOptionTabItemTabs,
 *     bindAttributeEffectButtons: typeof dx3rdBindOptionTabAttributeEffectButtons,
 *     bindTargetAppliedFieldLocks: typeof dx3rdBindOptionTabTargetAppliedFieldLocks
 *   },
 *   simpleTab: {
 *     prepareContext: typeof dx3rdPrepareItemSheetTabContext,
 *     bindTabs: typeof dx3rdBindItemSheetTabs
 *   }
 * }}
 */
window.DX3rdSharedItemSheet = {
  optionTab: {
    enrichOptionTabContext: dx3rdEnrichItemOptionTabContext,
    processSystemUpdate: dx3rdProcessOptionTabItemSystemUpdate,
    bindTabs: dx3rdBindOptionTabItemTabs,
    bindAttributeEffectButtons: dx3rdBindOptionTabAttributeEffectButtons,
    bindTargetAppliedFieldLocks: dx3rdBindOptionTabTargetAppliedFieldLocks
  },
  simpleTab: {
    prepareContext: dx3rdPrepareItemSheetTabContext,
    bindTabs: dx3rdBindItemSheetTabs
  }
};

const _dx3rdOt = window.DX3rdSharedItemSheet.optionTab;
const _dx3rdSt = window.DX3rdSharedItemSheet.simpleTab;
window.DX3rdEnrichItemOptionTabContext = _dx3rdOt.enrichOptionTabContext;
window.DX3rdProcessOptionTabItemSystemUpdate = _dx3rdOt.processSystemUpdate;
window.DX3rdBindOptionTabItemTabs = _dx3rdOt.bindTabs;
window.DX3rdBindOptionTabAttributeEffectButtons = _dx3rdOt.bindAttributeEffectButtons;
window.DX3rdBindOptionTabTargetAppliedFieldLocks = _dx3rdOt.bindTargetAppliedFieldLocks;
window.DX3rdPrepareItemSheetTabContext = _dx3rdSt.prepareContext;
window.DX3rdBindItemSheetTabs = _dx3rdSt.bindTabs;

/** 시트·채팅 공통 — `system.disable` / `targetApplied.disable` 저장값 → 표시 라벨 */
window.DX3rdLabelItemDisableOption = (value) =>
  _itemOptionLabelFor(_ITEM_OPTION_DISABLE_ALL_FOR_LABEL, value);
