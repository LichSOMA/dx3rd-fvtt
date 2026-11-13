/* global foundry, game, ui, Hooks, $ */

/**
 * 마도서 수록 술식 선택(체크박스 1개) 다이얼로그.
 * `DX3rdGrimoireSpellSelectDialog.wait(rows)` → 선택된 uuid 또는 null.
 */
(function () {
  const SYSTEM_ID = "dx3rd-fvtt";
  const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

  class DX3rdGrimoireSpellSelectDialog extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
      id: "dx3rd-fvtt-grimoire-spell-select-dialog",
      classes: ["dx3rd-fvtt", "dialog", "grimoire-spell-select-dialog"],
      position: { width: 460, height: "auto" },
      window: {
        resizable: true,
        contentClasses: ["standard-form"]
      },
      actions: {}
    };

    static PARTS = {
      content: {
        root: true,
        template: `systems/${SYSTEM_ID}/templates/dialogs/grimoire-spell-select-dialog.hbs`
      }
    };

    constructor(options = {}) {
      const baseTitle = game.i18n.localize("Buttons.UseGrimoire");
      super(
        foundry.utils.mergeObject(
          {
            window: { title: baseTitle }
          },
          options
        )
      );
      this._resolved = false;
    }

    async _prepareContext(options) {
      const base = await super._prepareContext(options);
      const rowsRaw = Array.isArray(this.options.rows) ? this.options.rows : [];
      const learnedNamesRaw = Array.isArray(this.options.learnedNames) ? this.options.learnedNames : [];
      const learnedNames = new Set(
        learnedNamesRaw
          .map((n) => String(n ?? "").trim().toLocaleLowerCase())
          .filter(Boolean)
      );
      const rows = await Promise.all(
        rowsRaw.map(async (r) => {
          const uuid = String(r?.uuid ?? "").trim();
          const name = String(r?.name ?? "").trim();
          if (!uuid || !name) return null;
          const img = String(r?.img ?? "").trim();
          const system = r?.system && typeof r.system === "object" ? r.system : {};
          const rawDesc = String(system?.description ?? "");
          let descriptionHtml = "";
          try {
            descriptionHtml = await TextEditor.enrichHTML(rawDesc, { async: true, secrets: false, documents: true });
          } catch {
            descriptionHtml = rawDesc;
          }
          const learned = learnedNames.has(String(name).trim().toLocaleLowerCase());
          return { uuid, name, img, system, descriptionHtml, learned };
        })
      );
      return foundry.utils.mergeObject(base ?? {}, {
        label: game.i18n.localize("Dialogs.GrimoireUse.SelectSpellLabel"),
        rows: rows.filter(Boolean),
        hasRows: rows.filter(Boolean).length > 0
      });
    }

    async _onRender(context, options) {
      await super._onRender(context, options);
      const root = this.element;
      if (!root) return;
      const $root = $(root);

      // 체크박스는 1개만 선택 가능(라디오처럼 동작)
      $root.off("change.dx3rdGrimoireSpellPick");
      $root.on("change.dx3rdGrimoireSpellPick", 'input[type="checkbox"][data-uuid]', (ev) => {
        const el = ev.currentTarget;
        if (!(el instanceof HTMLInputElement)) return;
        if (el.disabled) return;
        if (!el.checked) return;
        const uuid = String(el.getAttribute("data-uuid") ?? "").trim();
        if (!uuid) return;
        $root
          .find('input[type="checkbox"][data-uuid]')
          .each((_, other) => {
            if (!(other instanceof HTMLInputElement)) return;
            if (other.disabled) return;
            const ou = String(other.getAttribute("data-uuid") ?? "").trim();
            if (ou && ou !== uuid) other.checked = false;
          });
      });

      $root.off("click.dx3rdGrimoireSpellConfirm");
      $root.on("click.dx3rdGrimoireSpellConfirm", '[data-action="confirm"]', async (ev) => {
        ev.preventDefault();
        const picked = root.querySelector('input[type="checkbox"][data-uuid]:checked');
        const uuid = picked instanceof HTMLInputElement ? String(picked.getAttribute("data-uuid") ?? "").trim() : "";
        if (!uuid) return;
        this._resolved = true;
        this.options._resolve?.(uuid);
        await this.close();
      });

      // 메타 클릭으로 해설 토글 (체크 토글과 분리)
      $root.off("click.dx3rdGrimoireSpellToggle");
      $root.on("click.dx3rdGrimoireSpellToggle", ".dx3rd-grimoire-spell-select-dialog__meta", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const row = ev.currentTarget.closest(".dx3rd-grimoire-spell-select-dialog__row");
        if (!row) return;
        row.classList.toggle("expanded");
      });
    }

    async close(options = {}) {
      if (!this._resolved) {
        this._resolved = true;
        this.options._resolve?.(null);
      }
      return super.close(options);
    }

    /**
     * @param {Array<{ uuid: string, name: string, img?: string }>} rows
     * @returns {Promise<string|null>}
     */
    static async wait(rows, { learnedNames = [] } = {}) {
      return new Promise((resolve) => {
        const app = new DX3rdGrimoireSpellSelectDialog({ rows, learnedNames, _resolve: resolve });
        void app.render({ force: true });
      });
    }
  }

  Hooks.once("init", () => {
    window.DX3rdGrimoireSpellSelectDialog = DX3rdGrimoireSpellSelectDialog;
  });
})();

