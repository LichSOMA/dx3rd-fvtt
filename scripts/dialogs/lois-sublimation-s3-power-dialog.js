/* global foundry, game, Hooks, $ */

/**
 * 로이스 승화 SubOptionS3 — 이펙트(power) 1개 선택.
 * `DX3rdLoisSublimationS3PowerDialog.wait(rows)` → 선택한 Item id 또는 null(취소).
 */
(function () {
  const SYSTEM_ID = "dx3rd-fvtt";
  const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

  class DX3rdLoisSublimationS3PowerDialog extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
      id: "dx3rd-fvtt-lois-sublimation-s3-power-dialog",
      classes: ["dx3rd-fvtt", "dialog", "lois-sublimation-s3-power-dialog"],
      position: { width: 480, height: "auto" },
      window: {
        resizable: true,
        contentClasses: ["standard-form"]
      },
      actions: {}
    };

    static PARTS = {
      content: {
        root: true,
        template: `systems/${SYSTEM_ID}/templates/dialogs/lois-sublimation-s3-power-dialog.hbs`
      }
    };

    constructor(options = {}) {
      const title = game.i18n.localize("Dialogs.LoisSublimationS3Power.Title");
      super(foundry.utils.mergeObject({ window: { title } }, options));
      this._resolved = false;
    }

    async _prepareContext(options) {
      const base = await super._prepareContext(options);
      const rowsRaw = Array.isArray(this.options.rows) ? this.options.rows : [];
      const rows = rowsRaw
        .map((r) => {
          const id = String(r?.id ?? "").trim();
          const name = String(r?.name ?? "").trim();
          if (!id || !name) return null;
          const img = String(r?.img ?? "").trim() || "icons/svg/explosion.svg";
          return { id, name, img };
        })
        .filter(Boolean);
      return foundry.utils.mergeObject(base ?? {}, {
        confirmLabel: game.i18n.localize("Basic.Confirm"),
        emptyLabel: game.i18n.localize("Dialogs.LoisSublimationS3Power.Empty"),
        rows,
        hasRows: rows.length > 0
      });
    }

    async _onRender(context, options) {
      await super._onRender(context, options);
      const root = this.element;
      if (!root) return;
      const $root = $(root);

      $root.off("change.dx3rdLoisS3PowerPick");
      $root.on("change.dx3rdLoisS3PowerPick", 'input[type="checkbox"][data-item-id]', (ev) => {
        const el = ev.currentTarget;
        if (!(el instanceof HTMLInputElement)) return;
        if (!el.checked) return;
        const id = String(el.getAttribute("data-item-id") ?? "").trim();
        if (!id) return;
        $root
          .find('input[type="checkbox"][data-item-id]')
          .each((_, other) => {
            if (!(other instanceof HTMLInputElement)) return;
            const oid = String(other.getAttribute("data-item-id") ?? "").trim();
            if (oid && oid !== id) other.checked = false;
          });
      });

      $root.off("click.dx3rdLoisS3PowerConfirm");
      $root.on("click.dx3rdLoisS3PowerConfirm", '[data-action="confirm"]', async (ev) => {
        ev.preventDefault();
        const picked = root.querySelector('input[type="checkbox"][data-item-id]:checked');
        const id = picked instanceof HTMLInputElement ? String(picked.getAttribute("data-item-id") ?? "").trim() : "";
        if (!id) return;
        this._resolved = true;
        this.options._resolve?.(id);
        await this.close();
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
     * @param {Array<{ id: string, name: string, img?: string }>} rows
     * @returns {Promise<string|null>}
     */
    static async wait(rows) {
      return new Promise((resolve) => {
        const app = new DX3rdLoisSublimationS3PowerDialog({ rows, _resolve: resolve });
        void app.render({ force: true });
      });
    }
  }

  Hooks.once("init", () => {
    window.DX3rdLoisSublimationS3PowerDialog = DX3rdLoisSublimationS3PowerDialog;
  });
})();
