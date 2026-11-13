/* global game, ui, foundry, $ */

/**
 * DS 다이스 텀 — 에이본의 금주법(n개 제거) 전용 다이얼로그.
 * chainRolls와 동일한 순서의 평탄 인덱스로 선택 결과를 반환한다.
 */
(function () {
  const SYSTEM_ID = "dx3rd-fvtt";
  const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

  /**
   * @param {number[][]} chainRolls
   * @param {number[]} allDice
   * @returns {Array<{ chainIndex: number, isLast: boolean, dice: { value: number, globalIndex: number }[] }>}
   */
  function buildChainRows(chainRolls, allDice) {
    const len = allDice.length;
    if (!Array.isArray(chainRolls) || chainRolls.length === 0) {
      return [
        {
          chainIndex: 0,
          isLast: true,
          dice: allDice.map((value, globalIndex) => ({ value, globalIndex }))
        }
      ];
    }
    const expected = chainRolls.reduce((s, c) => s + c.length, 0);
    if (expected !== len) {
      console.warn("DX3rd | Eibon dialog: chainRolls 길이와 주사위 수 불일치, 평탄 표시로 폴백", {
        expected,
        len
      });
      return [
        {
          chainIndex: 0,
          isLast: true,
          dice: allDice.map((value, globalIndex) => ({ value, globalIndex }))
        }
      ];
    }
    let gi = 0;
    const rows = chainRolls.map((values, chainIndex) => {
      const dice = values.map((value) => ({ value, globalIndex: gi++ }));
      return { chainIndex, dice };
    });
    return rows.map((r, i, arr) => ({ ...r, isLast: i === arr.length - 1 }));
  }

  class DX3rdSpellEibonDialog extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
      id: "dx3rd-fvtt-spell-eibon-dialog",
      classes: ["dx3rd-fvtt", "dialog", "spell-eibon-dialog"],
      position: { width: 560, height: "auto" },
      window: {
        resizable: true,
        contentClasses: ["standard-form"]
      },
      actions: {}
    };

    static PARTS = {
      content: {
        root: true,
        template: `systems/${SYSTEM_ID}/templates/dialogs/spell-eibon-dialog.hbs`
      }
    };

    constructor(options = {}) {
      const title = game.i18n.localize("DX3rd.Spells.Eibon");
      super(
        foundry.utils.mergeObject(
          {
            window: { title }
          },
          options
        )
      );
      this._resolved = false;
      this.selected = new Set();
    }

    /** @param {number[][]} chainRolls @param {number[]} allDice @param {number} maxRemove */
    static async waitForSelection(chainRolls, allDice, maxRemove) {
      return new Promise((resolve) => {
        const app = new DX3rdSpellEibonDialog({
          chainRolls,
          allDice,
          maxRemove,
          resolve
        });
        void app.render({ force: true });
      });
    }

    /** @override */
    async _prepareContext(options) {
      const base = await super._prepareContext(options);
      const { chainRolls, allDice, maxRemove } = this.options;
      const chains = buildChainRows(chainRolls, allDice);
      return foundry.utils.mergeObject(base ?? {}, {
        chains,
        maxRemove,
        instruction: game.i18n.format("DiceTerm.EibonMagicInstruction", { count: maxRemove })
      });
    }

    /** @override */
    async _onRender(context, options) {
      await super._onRender(context, options);
      const root = this.element;
      if (!root) return;
      const $root = $(root);
      const maxRemove = this.options.maxRemove;

      const updateUI = () => {
        $root.find(".eibon-die").each((_, el) => {
          const idx = parseInt(el.dataset.globalIndex, 10);
          const on = this.selected.has(idx);
          $(el).toggleClass("selected", on);
          el.setAttribute("aria-pressed", on ? "true" : "false");
        });
        const ok = this.selected.size === maxRemove;
        $root.find('button[data-action="confirm"]').prop("disabled", !ok);
      };

      $root.find(".eibon-die").off("click.spellEibon").on("click.spellEibon", (ev) => {
        const idx = parseInt(ev.currentTarget.dataset.globalIndex, 10);
        if (Number.isNaN(idx)) return;
        if (this.selected.has(idx)) {
          this.selected.delete(idx);
        } else if (this.selected.size < maxRemove) {
          this.selected.add(idx);
        } else {
          ui.notifications.warn(game.i18n.format("DiceTerm.EibonMagicMaxSelected", { count: maxRemove }));
        }
        updateUI();
      });

      $root.find('button[data-action="confirm"]').off("click.spellEibon").on("click.spellEibon", () => {
        if (this.selected.size !== maxRemove) return;
        const indices = [...this.selected].sort((a, b) => a - b);
        this._finish(indices);
      });

      $root.find('button[data-action="cancel"]').off("click.spellEibon").on("click.spellEibon", () => this._finish(null));

      updateUI();
    }

    _finish(indices) {
      if (this._resolved) return;
      this._resolved = true;
      this.options.resolve?.(indices);
      void this.close();
    }

    /** @override */
    async close(options = {}) {
      if (!this._resolved) {
        this._resolved = true;
        this.options.resolve?.(null);
      }
      return super.close(options);
    }
  }

  window.DX3rdSpellEibonDialog = DX3rdSpellEibonDialog;
})();
