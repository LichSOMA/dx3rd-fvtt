/* global foundry, game, Hooks, $, TextEditor */

/**
 * 소환용 액터 선택 다이얼로그 — 마도서 술식 선택과 동일 UX(체크박스 1개만 선택).
 * `DX3rdSummonActorSelectDialog.wait(rows)` → 선택된 Actor uuid 또는 null.
 */
(function () {
  const SYSTEM_ID = "dx3rd-fvtt";
  const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

  class DX3rdSummonActorSelectDialog extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
      id: "dx3rd-fvtt-summon-actor-select-dialog",
      classes: ["dx3rd-fvtt", "dialog", "summon-actor-select-dialog"],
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
        template: `systems/${SYSTEM_ID}/templates/dialogs/summon-actor-select-dialog.hbs`
      }
    };

    constructor(options = {}) {
      super(foundry.utils.mergeObject({ window: { title: game.i18n.localize("Dialogs.SummonActorSelect.Title") } }, options));
      this._resolved = false;
    }

    async _prepareContext(options) {
      const base = await super._prepareContext(options);
      const rowsRaw = Array.isArray(this.options.rows) ? this.options.rows : [];
      const initialQuery = String(this.options.initialQuery ?? "").trim();
      const rows = rowsRaw
        .map((r) => {
          const uuid = String(r?.uuid ?? "").trim();
          const name = String(r?.name ?? "").trim();
          if (!uuid || !name) return null;
          const img = String(r?.img ?? "").trim() || "icons/svg/mystery-man.svg";
          const disabled = r?.disabled === true;
          return { uuid, name, img, disabled };
        })
        .filter(Boolean);
      return foundry.utils.mergeObject(base ?? {}, {
        label: game.i18n.localize("Dialogs.SummonActorSelect.Label"),
        searchPlaceholder: game.i18n.localize("Dialogs.SummonActorSelect.SearchPlaceholder"),
        initialQuery,
        confirmLabel: game.i18n.localize("Basic.Confirm"),
        emptyLabel: game.i18n.localize("Dialogs.SummonActorSelect.Empty"),
        rows,
        hasRows: rows.length > 0
      });
    }

    async _onRender(context, options) {
      await super._onRender(context, options);
      const root = this.element;
      if (!root) return;
      const $root = $(root);

      // 검색: 이름 기준 필터 (그리모어 선택 UX와 동일)
      const applyFilter = () => {
        const qEl = root.querySelector('input[type="search"][data-action="filter"]');
        const q = qEl instanceof HTMLInputElement ? qEl.value.trim().toLocaleLowerCase() : "";
        const rows = root.querySelectorAll(".dx3rd-summon-actor-select-dialog__row");
        for (const row of rows) {
          const nameEl = row.querySelector(".dx3rd-summon-actor-select-dialog__name");
          const nm = String(nameEl?.textContent ?? "").trim().toLocaleLowerCase();
          const show = !q || nm.includes(q);
          row.classList.toggle("hidden", !show);
        }
      };
      $root.off("input.dx3rdSummonActorFilter");
      $root.on("input.dx3rdSummonActorFilter", 'input[type="search"][data-action="filter"]', applyFilter);

      // 체크박스는 1개만 선택 가능(라디오처럼 동작)
      $root.off("change.dx3rdSummonActorPick");
      $root.on("change.dx3rdSummonActorPick", 'input[type="checkbox"][data-uuid]', (ev) => {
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

      $root.off("click.dx3rdSummonActorConfirm");
      $root.on("click.dx3rdSummonActorConfirm", '[data-action="confirm"]', async (ev) => {
        ev.preventDefault();
        const picked = root.querySelector('input[type="checkbox"][data-uuid]:checked');
        const uuid = picked instanceof HTMLInputElement ? String(picked.getAttribute("data-uuid") ?? "").trim() : "";
        if (!uuid) return;
        this._resolved = true;
        this.options._resolve?.(uuid);
        await this.close();
      });

      applyFilter();
    }

    async close(options = {}) {
      if (!this._resolved) {
        this._resolved = true;
        this.options._resolve?.(null);
      }
      return super.close(options);
    }

    /**
     * @param {Array<{ uuid: string, name: string, img?: string, disabled?: boolean }>} rows
     * @returns {Promise<string|null>}
     */
    static async wait(rows, { initialQuery = "" } = {}) {
      return new Promise((resolve) => {
        const app = new DX3rdSummonActorSelectDialog({ rows, initialQuery, _resolve: resolve });
        void app.render({ force: true });
      });
    }
  }

  Hooks.once("init", () => {
    window.DX3rdSummonActorSelectDialog = DX3rdSummonActorSelectDialog;
  });
})();

