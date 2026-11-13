/* global foundry, game, ui, $, Hooks, Roll */

/**
 * 로이스 승화 — 효과 선택 (ApplicationV2 / DialogV2 관용).
 * 채팅의 「승화」 버튼에서 `DX3rdLoisSublimationDialog.open(actor, item)` 호출.
 */
(function () {
  const SYSTEM_ID = "dx3rd-fvtt";

  /** @type {readonly string[]} `DX3rd.Lois.SubOption{Color}` — `-` 제외 */
  const LOIS_SUBLIMATION_COLOR_ORDER = Object.freeze([
    "Black",
    "Blue",
    "Green",
    "Orange",
    "Purple",
    "Red",
    "White",
    "Yellow"
  ]);

  const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

  /**
   * 전투불능 회복 승화(S1·N4) 노출: 액터 HP가 0 이하일 때만.
   * @param {foundry.documents.Actor | null | undefined} actor
   */
  function actorHpAllowsDefeatedRecover(actor) {
    const raw = actor?.system?.attributes?.hp?.value;
    const v = Number(raw);
    if (!Number.isFinite(v)) return false;
    return Math.trunc(v) <= 0;
  }

  /**
   * S로이스 / 컬러 / 일반(N·CRC) 구간별 선택지.
   * @param {foundry.documents.Actor | null | undefined} actor
   * @param {foundry.documents.Item} item
   * @returns {Array<Array<{ id: string, labelKey: string }>>}
   */
  function buildLoisSublimationSections(actor, item) {
    const sys = item?.system ?? {};
    const loisType = String(sys.type ?? "-").trim();
    const isS = loisType === "S";
    const showDefeatedRecover = actorHpAllowsDefeatedRecover(actor);

    let crc = false;
    try {
      crc = Boolean(game.settings.get(SYSTEM_ID, "crcMode"));
    } catch (_e) {
      crc = false;
    }

    let colorRule = false;
    try {
      colorRule = Boolean(game.settings.get(SYSTEM_ID, "ColorLoisOption"));
    } catch (_e) {
      colorRule = false;
    }

    const colorRaw = String(sys.color ?? "-").trim();

    /** @type {Array<Array<{ id: string, labelKey: string }>>} */
    const sections = [];

    if (isS) {
      /** @type {{ id: string, labelKey: string }[]} */
      const sBlock = [];
      if (showDefeatedRecover) {
        sBlock.push({ id: "SubOptionS1", labelKey: "DX3rd.Lois.SubOptionS1" });
      }
      sBlock.push({ id: "SubOptionS2", labelKey: "DX3rd.Lois.SubOptionS2" });
      const s3Rows =
        typeof window.DX3rdSublimationEffects?.enumerateSubOptionS3PowerChoices === "function"
          ? window.DX3rdSublimationEffects.enumerateSubOptionS3PowerChoices(actor)
          : [];
      if (Array.isArray(s3Rows) && s3Rows.length > 0) {
        sBlock.push({ id: "SubOptionS3", labelKey: "DX3rd.Lois.SubOptionS3" });
      }
      sections.push(sBlock);
    }

    if (colorRule) {
      /** @type {Array<{ id: string, labelKey: string }>} */
      const colorBlock = [];
      if (isS) {
        for (const c of LOIS_SUBLIMATION_COLOR_ORDER) {
          if (c === "Purple") {
            const purpleOk =
              typeof window.DX3rdSublimationEffects?.actorHpAllowsPurpleSublimation === "function"
                ? window.DX3rdSublimationEffects.actorHpAllowsPurpleSublimation(actor)
                : false;
            if (!purpleOk) continue;
          }
          colorBlock.push({ id: `SubOption${c}`, labelKey: `DX3rd.Lois.SubOption${c}` });
        }
      } else if (LOIS_SUBLIMATION_COLOR_ORDER.includes(colorRaw)) {
        if (colorRaw === "Purple") {
          const purpleOk =
            typeof window.DX3rdSublimationEffects?.actorHpAllowsPurpleSublimation === "function"
              ? window.DX3rdSublimationEffects.actorHpAllowsPurpleSublimation(actor)
              : false;
          if (purpleOk) colorBlock.push({ id: `SubOption${colorRaw}`, labelKey: `DX3rd.Lois.SubOption${colorRaw}` });
        } else {
          colorBlock.push({ id: `SubOption${colorRaw}`, labelKey: `DX3rd.Lois.SubOption${colorRaw}` });
        }
      }
      if (colorBlock.length) sections.push(colorBlock);
    }

    /** @type {Array<{ id: string, labelKey: string }>} */
    const general = [];
    const nIdsBeforeCrc = ["SubOptionN1", "SubOptionN2", "SubOptionN3", "SubOptionN4", "SubOptionN5"];
    for (const id of nIdsBeforeCrc) {
      if (isS && id === "SubOptionN4") continue;
      if (id === "SubOptionN4" && !showDefeatedRecover) continue;
      general.push({ id, labelKey: `DX3rd.Lois.${id}` });
    }
    if (crc) {
      general.push({ id: "SubOptionCRC1", labelKey: "DX3rd.Lois.SubOptionCRC1" });
    }
    general.push({ id: "SubOptionN6", labelKey: "DX3rd.Lois.SubOptionN6" });
    sections.push(general);

    return sections.filter((s) => s.length > 0);
  }

  /**
   * @param {foundry.documents.Item} item
   * @returns {number}
   */
  function countLoisSublimationChoices(actor, item) {
    return buildLoisSublimationSections(actor, item).reduce((n, block) => n + block.length, 0);
  }

  class DX3rdLoisSublimationDialog extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
      id: "dx3rd-fvtt-lois-sublimation-dialog",
      classes: ["dx3rd-fvtt", "dialog", "lois-sublimation-dialog"],
      position: { width: 580, height: "auto" },
      window: {
        resizable: true,
        contentClasses: ["standard-form"]
      },
      actions: {}
    };

    static PARTS = {
      content: {
        root: true,
        template: `systems/${SYSTEM_ID}/templates/dialogs/lois-sublimation-dialog.hbs`
      }
    };

    constructor(options = {}) {
      const item = options.item;
      const baseTitle = game.i18n.localize("Dialogs.LoisSublimation.Title");
      const title = item?.name ? `${baseTitle} · ${item.name}` : baseTitle;
      super(
        foundry.utils.mergeObject(
          {
            window: { title }
          },
          options
        )
      );
    }

    get actor() {
      return this.options.actor;
    }

    get item() {
      return this.options.item;
    }

    async _prepareContext(options) {
      const base = await super._prepareContext(options);
      const item = this.item;
      const rawSections = buildLoisSublimationSections(this.actor, item);
      const targetCount = Number(game.user?.targets?.size ?? 0) || 0;
      const sections = rawSections.map((raw) => ({
        choices: raw.map((c) => ({
          id: c.id,
          label: game.i18n.localize(c.labelKey),
          disabled: c.id === "SubOptionBlack" && targetCount !== 1
        }))
      }));
      const hasChoices = sections.some((s) => s.choices.length > 0);
      return foundry.utils.mergeObject(base ?? {}, {
        sections,
        hasChoices
      });
    }

    async _onRender(context, options) {
      await super._onRender(context, options);
      const root = this.element;
      if (!root) return;
      const $root = $(root);

      $root.off("click.dx3rdLoisSublimation");
      $root.on("click.dx3rdLoisSublimation", ".lois-sublimation-dialog__choice", async (ev) => {
        ev.preventDefault();
        const el = ev.currentTarget;
        if (el instanceof HTMLElement) {
          const ariaDisabled = (el.getAttribute("aria-disabled") ?? "").trim().toLowerCase();
          if (ariaDisabled === "true" || el.classList.contains("lois-sublimation-dialog__choice--disabled")) return;
        }
        const choiceId = el instanceof HTMLElement ? el.getAttribute("data-choice-id")?.trim() : "";
        if (!choiceId) return;
        await this._applyChoice(choiceId);
      });
    }

    /**
     * @param {string} choiceId `SubOptionN1` 등
     */
    async _applyChoice(choiceId) {
      const actor = this.actor;
      const item = this.item;
      if (!actor || !item || item.type !== "lois") return;
      if (!item.isOwner && !game.user.isGM) {
        ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.LoisChatNoPermission"));
        return;
      }
      if (item.system?.titus !== true) {
        ui.notifications?.warn?.(game.i18n.localize("Dialogs.LoisSublimation.WarnNoTitus"));
        return;
      }
      if (item.system?.sublimation === true) return;

      if (choiceId === "SubOptionBlack") {
        const targetCount = Number(game.user?.targets?.size ?? 0) || 0;
        if (targetCount !== 1) return;
      }

      const isDefeatedRecover = choiceId === "SubOptionS1" || choiceId === "SubOptionN4";
      const isPurpleFullHeal = choiceId === "SubOptionPurple";

      /** @type {Roll[]|undefined} */
      let n2Rolls;
      if (choiceId === "SubOptionN2") {
        n2Rolls = [await Roll.create("1d10").evaluate()];
      }

      const effectLabel = game.i18n.localize(`DX3rd.Lois.${choiceId}`);
      const nameEsc = foundry.utils.escapeHTML(String(item.name ?? ""));
      const effectEsc = foundry.utils.escapeHTML(effectLabel);
      const bannerLine = game.i18n.format("DX3rd.Lois.ChatSublimationApplied", {
        name: nameEsc,
        effect: effectEsc
      });

      const infoPost = window.DX3rdInfoChat?.post;

      // SubOptionS3: 이펙트 선택 → 사용 횟수(state) 1 감소
      if (choiceId === "SubOptionS3") {
        const effectsApi = window.DX3rdSublimationEffects;
        const rows =
          typeof effectsApi?.enumerateSubOptionS3PowerChoices === "function"
            ? effectsApi.enumerateSubOptionS3PowerChoices(actor)
            : [];
        if (!rows.length) {
          ui.notifications?.warn?.(game.i18n.localize("Dialogs.LoisSublimation.WarnS3NoEligiblePowers"));
          return;
        }
        const waitFn = window.DX3rdLoisSublimationS3PowerDialog?.wait;
        const powerItemId = typeof waitFn === "function" ? await waitFn(rows) : null;
        if (!powerItemId) return;
        const applied =
          typeof effectsApi?.applySubOptionS3 === "function"
            ? await effectsApi.applySubOptionS3(actor, powerItemId)
            : false;
        if (!applied) return;
      }

      // S1·N4·Purple: (1) 승화 인포 → (2) 회복은 hp/dx3rd-apply-heal.apply (시스템 회복 채팅)
      if (isDefeatedRecover || isPurpleFullHeal) {
        if (typeof infoPost === "function") {
          await infoPost(actor, bannerLine);
        }
        const effectsApi = window.DX3rdSublimationEffects;
        if (isDefeatedRecover && effectsApi?.applyRecoverDefeatedIfNeeded) {
          const ok = await effectsApi.applyRecoverDefeatedIfNeeded(actor, choiceId);
          if (!ok) return;
        } else if (isPurpleFullHeal && effectsApi?.applyPurpleFullHealIfNeeded) {
          const ok = await effectsApi.applyPurpleFullHealIfNeeded(actor, choiceId);
          if (!ok) return;
        }
      }

      const subFx = window.DX3rdSublimationEffects;
      if (subFx?.applyLoisSublimationAppliedItem) {
        const appliedOk = await subFx.applyLoisSublimationAppliedItem(actor, item, choiceId);
        if (!appliedOk) return;
      }

      // 승화 컷인(내장): 승화 확정 시점에서 브로드캐스트
      try {
        const cutIn = window.DX3rdSublimationCutIn;
        if (cutIn?.broadcast && typeof cutIn.broadcast === "function") {
          await cutIn.broadcast(actor, item, choiceId);
        }
      } catch (_e) {
        /* ignore */
      }

      await item.update({ "system.sublimation": true, "system.titus": true });

      if (typeof infoPost === "function" && !isDefeatedRecover && !isPurpleFullHeal) {
        await infoPost(actor, bannerLine, n2Rolls?.length ? { rolls: n2Rolls } : {});
      }

      await this.close();
    }

    /**
     * @param {foundry.documents.Actor} actor
     * @param {foundry.documents.Item} item
     */
    static async open(actor, item) {
      if (!actor || !item || item.type !== "lois") {
        ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.LoisChatActorOrItemMissing"));
        return;
      }
      if (item.system?.type === "M") {
        ui.notifications?.warn?.(game.i18n.localize("Dialogs.LoisSublimation.WarnMemory"));
        return;
      }
      if (item.system?.titus !== true) {
        ui.notifications?.warn?.(game.i18n.localize("Dialogs.LoisSublimation.WarnNoTitus"));
        return;
      }
      if (item.system?.sublimation === true) return;

      if (countLoisSublimationChoices(actor, item) < 1) {
        ui.notifications?.warn?.(game.i18n.localize("Dialogs.LoisSublimation.WarnNoChoices"));
        return;
      }

      if (!item.isOwner && !game.user.isGM) {
        ui.notifications?.warn?.(game.i18n.localize("DX3rd.Error.LoisChatNoPermission"));
        return;
      }

      const dlg = new DX3rdLoisSublimationDialog({ actor, item });
      await dlg.render(true);
    }
  }

  Hooks.once("init", () => {
    window.DX3rdLoisSublimationDialog = DX3rdLoisSublimationDialog;
  });
})();
