/* global Actor, Hooks, game, foundry, $ */

/**
 * 사독 활성화 시 `system.conditions.poisoned.value` 입력 (ApplicationV2 / DialogV2 관용).
 * `updateActor`에서 사독이 비활성→활성으로 바뀌고 값이 비어 있을 때만 표시.
 * 다이얼로그는 **해당 업데이트를 실행한 사용자 클라이언트**에만 표시(`userId === game.userId`).
 * `dx3rd-fvtt-conditions.js`의 일괄 동기화(`dx3rdSilentConditionDialog`)에는 뜨지 않음.
 * 취소·창 닫기 시 사독(상태 이상·시트)을 해제한다.
 */
(function () {
  const SYSTEM_ID = "dx3rd-fvtt";
  const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

  class DX3rdPoisonedValueDialog extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
      id: "dx3rd-fvtt-poisoned-value-dialog",
      classes: ["dx3rd-fvtt", "dialog", "poisoned-value-dialog"],
      position: { width: 420, height: "auto" },
      window: {
        resizable: true,
        contentClasses: ["standard-form"]
      },
      actions: {}
    };

    static PARTS = {
      content: {
        root: true,
        template: `systems/${SYSTEM_ID}/templates/dialogs/poisoned-value-dialog.hbs`
      }
    };

    constructor(options = {}) {
      const actor = options.document;
      const baseTitle = game.i18n.localize("DX3rd.Conditions.Poisoned");
      const title = actor?.name ? `${baseTitle}: ${actor.name}` : baseTitle;
      super(
        foundry.utils.mergeObject(
          {
            window: { title }
          },
          options
        )
      );
      /** @private 저장 성공 후 닫을 때는 사독 해제하지 않음 */
      this._savedAndClosing = false;
    }

    get actor() {
      return this.options.document;
    }

    async _prepareContext(options) {
      const base = await super._prepareContext(options);
      const actor = this.actor;
      const canEdit = actor?.canUserModify(game.user, "update") === true;
      return foundry.utils.mergeObject(base ?? {}, {
        value: actor?.system?.conditions?.poisoned?.value ?? "",
        canEdit
      });
    }

    async _onRender(context, options) {
      await super._onRender(context, options);
      const root = this.element;
      if (!root) return;
      const $root = $(root);
      $root.find('button[data-button="save"]').off("click.dx3rdPoisoned").on("click.dx3rdPoisoned", () => this._onSave($root));
      $root.find('button[data-button="cancel"]').off("click.dx3rdPoisoned").on("click.dx3rdPoisoned", () => this.close());
      const input = root.querySelector("#poisoned-value-input");
      if (input instanceof HTMLInputElement && !input.disabled) {
        input.focus();
        input.select?.();
      }
    }

    /**
     * 저장 없이 닫을 때: 사독 상태 이상 제거 + 시트 사독 해제·값 비움.
     * @private
     */
    async _deactivatePoisonOnDismiss() {
      const actor = this.actor;
      if (!actor?.canUserModify(game.user, "update")) return;
      try {
        const ids = [];
        for (const ef of actor.effects ?? []) {
          if (ef.disabled) continue;
          const st = ef.statuses;
          const set = st instanceof Set ? st : Array.isArray(st) ? new Set(st) : new Set();
          if (set.has("poisoned")) ids.push(ef.id);
        }
        if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids, { dx3rdSuppressEffectRemovalChat: true });
      } catch (e) {
        console.error("dx3rd-fvtt: poisoned dialog dismiss remove effects", e);
      }
      await actor.update(
        {
          "system.conditions.poisoned.active": false,
          "system.conditions.poisoned.value": ""
        },
        { dx3rdSilentConditionDialog: true }
      );
    }

    async _onSave($root) {
      const actor = this.actor;
      if (!actor?.canUserModify(game.user, "update")) return;
      const v = String($root.find("#poisoned-value-input").val() ?? "").trim();
      if (!v) {
        ui.notifications?.warn?.(game.i18n.localize("Dialogs.ConditionTarget.SelectRequired"));
        try {
          const el = this.element?.querySelector?.("#poisoned-value-input");
          if (el instanceof HTMLInputElement && !el.disabled) {
            el.focus();
            el.select?.();
          }
        } catch (_e) {
          /* ignore */
        }
        return;
      }
      await actor.update({ "system.conditions.poisoned.value": v });
      const name = foundry.utils.escapeHTML(String(actor.name ?? ""));
      const valueEsc = foundry.utils.escapeHTML(v);
      const line = game.i18n.format("DX3rd.Conditions.ChatPoisonedApplied", { name, value: valueEsc });
      if (typeof window.DX3rdSystemChat?.post === "function") {
        await window.DX3rdSystemChat.post(line, { variant: "status-apply", actor });
      }
      this._savedAndClosing = true;
      await this.close();
    }

    async close(options = {}) {
      if (this._savedAndClosing) {
        this._savedAndClosing = false;
        return super.close(options);
      }
      await this._deactivatePoisonOnDismiss();
      return super.close(options);
    }
  }

  async function open(actor) {
    if (!actor) return;
    const dlg = new DX3rdPoisonedValueDialog({ document: actor });
    await dlg.render({ force: true });
  }

  window.DX3rdPoisonedValueDialog = {
    open,
    DX3rdPoisonedValueDialog
  };

  const _prevPoisonActive = new Map();

  Hooks.on("preUpdateActor", (doc) => {
    if (!(doc instanceof Actor)) return;
    if (doc.type !== "character" && doc.type !== "npc") return;
    _prevPoisonActive.set(doc.id, doc.system?.conditions?.poisoned?.active === true);
  });

  Hooks.on("updateActor", async (doc, changes, options, userId) => {
    if (!(doc instanceof Actor)) return;
    if (doc.type !== "character" && doc.type !== "npc") return;
    if (options?.dx3rdSilentConditionDialog || options?.dx3rdSilentPoisonDialog) {
      _prevPoisonActive.delete(doc.id);
      return;
    }
    const initiatorId = userId ?? foundry.utils.getProperty(options, "userId");
    if (initiatorId !== game.userId) {
      _prevPoisonActive.delete(doc.id);
      return;
    }

    const prev = _prevPoisonActive.get(doc.id);
    _prevPoisonActive.delete(doc.id);

    const nowActive = doc.system?.conditions?.poisoned?.active === true;
    const val = String(doc.system?.conditions?.poisoned?.value ?? "").trim();
    if (!nowActive) return;
    if (prev === true) return;
    if (val) return;
    if (!doc.canUserModify(game.user, "update")) return;

    await open(doc);
  });
})();
