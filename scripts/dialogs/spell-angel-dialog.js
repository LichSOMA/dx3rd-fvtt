/* global game, ui, foundry, $ */

/**
 * DS 다이스 텀 — 수호 천사의 보호(a): 폭주(10) 1개 제거. 에이본으로 이미 제거된 인덱스는 선택 불가.
 */
(function () {
  const SYSTEM_ID = "dx3rd-fvtt";
  const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

  /**
   * @param {number[][]} chainRolls
   * @param {number[]} allDice
   * @param {Set<number>} disabled
   */
  function buildAngelChainRows(chainRolls, allDice, disabled) {
    const len = allDice.length;
    const mapDie = (value, globalIndex) => ({
      value,
      globalIndex,
      isRemoved: disabled.has(globalIndex),
      selectable: value === 10 && !disabled.has(globalIndex)
    });

    if (!Array.isArray(chainRolls) || chainRolls.length === 0) {
      return [
        {
          chainIndex: 0,
          isLast: true,
          dice: allDice.map((value, globalIndex) => mapDie(value, globalIndex))
        }
      ];
    }
    const expected = chainRolls.reduce((s, c) => s + c.length, 0);
    if (expected !== len) {
      console.warn("DX3rd | Angel dialog: chainRolls 길이와 주사위 수 불일치, 평탄 표시로 폴백", {
        expected,
        len
      });
      return [
        {
          chainIndex: 0,
          isLast: true,
          dice: allDice.map((value, globalIndex) => mapDie(value, globalIndex))
        }
      ];
    }
    let gi = 0;
    const rows = chainRolls.map((values, chainIndex) => {
      const dice = values.map((value) => mapDie(value, gi++));
      return { chainIndex, dice };
    });
    return rows.map((r, i, arr) => ({ ...r, isLast: i === arr.length - 1 }));
  }

  class DX3rdSpellAngelDialog extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
      id: "dx3rd-fvtt-spell-angel-dialog",
      classes: ["dx3rd-fvtt", "dialog", "spell-angel-dialog"],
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
        template: `systems/${SYSTEM_ID}/templates/dialogs/spell-angel-dialog.hbs`
      }
    };

    constructor(options = {}) {
      const title = game.i18n.localize("DiceTerm.GuarianAngel");
      super(
        foundry.utils.mergeObject(
          {
            window: { title }
          },
          options
        )
      );
      this._resolved = false;
      /** @type {number | null} */
      this.selectedIndex = null;
    }

    /**
     * @param {number[][]} chainRolls
     * @param {number[]} allDice
     * @param {{ disabledIndices?: number[] }} [opts]
     * @returns {Promise<number[] | null>} 확인 시 `[globalIndex]`, 취소·불가 시 `null`
     */
    static async waitForOverflowSelection(chainRolls, allDice, opts = {}) {
      const disabledArr = opts.disabledIndices ?? [];
      const disabled = new Set(disabledArr);
      let hasSelectable = false;
      for (let i = 0; i < allDice.length; i++) {
        if (allDice[i] === 10 && !disabled.has(i)) {
          hasSelectable = true;
          break;
        }
      }
      if (!hasSelectable) {
        ui.notifications.warn(game.i18n.localize("DiceTerm.AngelNoSelectable"));
        return null;
      }

      return new Promise((resolve) => {
        const app = new DX3rdSpellAngelDialog({
          chainRolls,
          allDice,
          disabledIndices: disabledArr,
          resolve
        });
        void app.render({ force: true });
      });
    }

    /** @override */
    async _prepareContext(options) {
      const base = await super._prepareContext(options);
      const { chainRolls, allDice } = this.options;
      const disabled = new Set(this.options.disabledIndices ?? []);
      const chains = buildAngelChainRows(chainRolls, allDice, disabled);
      return foundry.utils.mergeObject(base ?? {}, {
        chains,
        instruction: game.i18n.localize("DiceTerm.AngelInstruction")
      });
    }

    /** @override */
    async _onRender(context, options) {
      await super._onRender(context, options);
      const root = this.element;
      if (!root) return;
      const $root = $(root);

      const updateUI = () => {
        $root.find(".angel-die--selectable").each((_, el) => {
          const idx = parseInt(el.dataset.globalIndex, 10);
          const on = this.selectedIndex === idx;
          $(el).toggleClass("selected", on);
          el.setAttribute("aria-pressed", on ? "true" : "false");
        });
        $root.find('button[data-action="confirm"]').prop("disabled", this.selectedIndex === null);
      };

      $root.find(".angel-die--selectable")
        .off("click.spellAngel")
        .on("click.spellAngel", (ev) => {
          const idx = parseInt(ev.currentTarget.dataset.globalIndex, 10);
          if (Number.isNaN(idx)) return;
          if (this.selectedIndex === idx) {
            this.selectedIndex = null;
          } else {
            this.selectedIndex = idx;
          }
          updateUI();
        });

      $root.find('button[data-action="confirm"]')
        .off("click.spellAngel")
        .on("click.spellAngel", () => {
          if (this.selectedIndex === null) return;
          this._finish([this.selectedIndex]);
        });

      $root.find('button[data-action="cancel"]')
        .off("click.spellAngel")
        .on("click.spellAngel", () => this._finish(null));

      updateUI();
    }

    /**
     * @param {number[] | null} indices
     */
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

  window.DX3rdSpellAngelDialog = DX3rdSpellAngelDialog;
})();
