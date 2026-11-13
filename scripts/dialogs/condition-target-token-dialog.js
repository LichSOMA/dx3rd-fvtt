/* global Actor, Hooks, canvas, game, foundry, $ */

/**
 * 증오·공포 활성화 시 같은 장면의 다른 토큰(액터)을 드롭다운으로 선택해 `target`에 액터 이름 저장.
 * 실행한 사용자 클라이언트에만 표시. `dx3rdSilentConditionDialog` 일괄 동기화에는 뜨지 않음.
 */
(function () {
  const SYSTEM_ID = "dx3rd-fvtt";
  const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

  /** @type {Record<string, { statusId: string, targetPath: string, activePath: string, titleKey: string, labelKey: string, savedKey: string }>} */
  const DX3RD_COND_TARGET = Object.freeze({
    hatred: {
      statusId: "hatred",
      targetPath: "system.conditions.hatred.target",
      activePath: "system.conditions.hatred.active",
      titleKey: "DX3rd.Conditions.Hatred",
      labelKey: "DX3rd.CommonData.Target",
      savedKey: "Dialogs.Hatred.Saved"
    },
    fear: {
      statusId: "fear",
      targetPath: "system.conditions.fear.target",
      activePath: "system.conditions.fear.active",
      titleKey: "DX3rd.Conditions.Fear",
      labelKey: "DX3rd.CommonData.Target",
      savedKey: "Dialogs.Fear.Saved"
    }
  });

  /**
   * 현재 장면에 배치된 토큰 중, 대상 액터와 다른 액터만(액터 id 기준 중복 제거).
   * @param {Actor} subjectActor
   * @returns {Array<{ id: string, name: string }>}
   */
  function dx3rdCollectOtherTokenActors(subjectActor) {
    if (!subjectActor?.id) return [];
    if (typeof canvas === "undefined" || !canvas?.ready || !canvas.scene) return [];
    const selfId = subjectActor.id;
    const byId = new Map();
    for (const t of canvas.tokens.placeables) {
      const a = t.actor;
      if (!a?.id || a.id === selfId) continue;
      if (!byId.has(a.id)) byId.set(a.id, { id: a.id, name: String(a.name ?? "").trim() || a.id });
    }
    const lang = String(game.i18n?.lang ?? "ko");
    return Array.from(byId.values()).sort((x, y) => x.name.localeCompare(y.name, lang));
  }

  /**
   * 대상 선택이 불가능할 때(같은 장면의 다른 토큰 없음) 즉시 해제.
   * @param {Actor} actor
   * @param {"hatred" | "fear"} conditionKey
   */
  async function dx3rdDeactivateConditionNoPrompt(actor, conditionKey) {
    const cfg = DX3RD_COND_TARGET[conditionKey];
    if (!cfg) return;
    if (!actor?.canUserModify(game.user, "update")) return;
    const noTargetKey = conditionKey === "hatred" ? "Dialogs.Hatred.NoTarget" : "Dialogs.Fear.NoTarget";
    ui.notifications.warn(game.i18n.localize(noTargetKey));
    try {
      await actor.toggleStatusEffect(cfg.statusId, { active: false });
    } catch (e) {
      console.error(`dx3rd-fvtt: condition target noprompt toggleStatusEffect ${cfg.statusId}`, e);
    }
    await actor.update(
      {
        [cfg.targetPath]: "",
        [cfg.activePath]: false
      },
      { dx3rdSilentConditionDialog: true }
    );
  }

  class DX3rdConditionTargetTokenDialog extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
      classes: ["dx3rd-fvtt", "dialog", "condition-target-token-dialog"],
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
        template: `systems/${SYSTEM_ID}/templates/dialogs/condition-target-token-dialog.hbs`
      }
    };

    constructor(options = {}) {
      const cond = options.conditionKey;
      const cfg = DX3RD_COND_TARGET[cond];
      if (!cfg) throw new Error(`dx3rd-fvtt: unknown conditionKey ${cond}`);
      const actor = options.document;
      const baseTitle = game.i18n.localize(cfg.titleKey);
      const title = actor?.name ? `${baseTitle}: ${actor.name}` : baseTitle;
      super(
        foundry.utils.mergeObject(
          {
            id: `dx3rd-fvtt-${cond}-target-dialog`,
            window: { title }
          },
          options
        )
      );
      /** @private */
      this._cfg = cfg;
      /** @private */
      this._savedAndClosing = false;
    }

    get actor() {
      return this.options.document;
    }

    async _prepareContext(options) {
      const base = await super._prepareContext(options);
      const actor = this.actor;
      const canEdit = actor?.canUserModify(game.user, "update") === true;
      const tokenOptions = dx3rdCollectOtherTokenActors(actor);
      return foundry.utils.mergeObject(base ?? {}, {
        label: game.i18n.localize(this._cfg.labelKey),
        tokenOptions,
        canEdit,
        canSave: canEdit && tokenOptions.length > 0
      });
    }

    async _onRender(context, options) {
      await super._onRender(context, options);
      const root = this.element;
      if (!root) return;
      const $root = $(root);
      $root.find('button[data-button="save"]').off("click.dx3rdCondTarget").on("click.dx3rdCondTarget", () => this._onSave($root));
      $root.find('button[data-button="cancel"]').off("click.dx3rdCondTarget").on("click.dx3rdCondTarget", () => this.close());
      const sel = root.querySelector("#condition-target-token-select");
      if (sel instanceof HTMLSelectElement && !sel.disabled) sel.focus();
    }

    async _deactivateOnDismiss() {
      const actor = this.actor;
      const cfg = this._cfg;
      if (!actor?.canUserModify(game.user, "update")) return;
      try {
        const ids = [];
        for (const ef of actor.effects ?? []) {
          if (ef.disabled) continue;
          const st = ef.statuses;
          const set = st instanceof Set ? st : Array.isArray(st) ? new Set(st) : new Set();
          if (set.has(cfg.statusId)) ids.push(ef.id);
        }
        if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids, { dx3rdSuppressEffectRemovalChat: true });
      } catch (e) {
        console.error(`dx3rd-fvtt: condition target dismiss remove effects ${cfg.statusId}`, e);
      }
      await actor.update(
        {
          [cfg.targetPath]: "",
          [cfg.activePath]: false
        },
        { dx3rdSilentConditionDialog: true }
      );
    }

    async _onSave($root) {
      const actor = this.actor;
      const cfg = this._cfg;
      if (!actor?.canUserModify(game.user, "update")) return;
      const tokenOptions = dx3rdCollectOtherTokenActors(actor);
      if (!tokenOptions.length) {
        ui.notifications.warn(game.i18n.localize("Dialogs.ConditionTarget.NoTokensOnScene"));
        return;
      }
      const actorId = String($root.find("#condition-target-token-select").val() ?? "").trim();
      const targetActor = actorId ? game.actors.get(actorId) : null;
      const targetName = targetActor?.name?.trim() ?? "";
      if (!targetName) {
        ui.notifications.warn(game.i18n.localize("Dialogs.ConditionTarget.SelectRequired"));
        return;
      }
      await actor.update({ [cfg.targetPath]: targetName });
      const name = foundry.utils.escapeHTML(String(actor.name ?? ""));
      const targetEsc = foundry.utils.escapeHTML(targetName);
      const fmtKey =
        this.options.conditionKey === "hatred"
          ? "DX3rd.Conditions.ChatHatredApplied"
          : "DX3rd.Conditions.ChatFearApplied";
      const line = game.i18n.format(fmtKey, { name, target: targetEsc });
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
      await this._deactivateOnDismiss();
      return super.close(options);
    }
  }

  async function open(actor, conditionKey) {
    if (!actor || !DX3RD_COND_TARGET[conditionKey]) return;
    const opts = dx3rdCollectOtherTokenActors(actor);
    if (!opts.length) {
      await dx3rdDeactivateConditionNoPrompt(actor, conditionKey);
      return;
    }
    const dlg = new DX3rdConditionTargetTokenDialog({ document: actor, conditionKey });
    await dlg.render({ force: true });
  }

  window.DX3rdConditionTargetTokenDialog = {
    open,
    DX3rdConditionTargetTokenDialog
  };

  const _prevHatred = new Map();
  const _prevFear = new Map();

  Hooks.on("preUpdateActor", (doc) => {
    if (!(doc instanceof Actor)) return;
    if (doc.type !== "character" && doc.type !== "npc") return;
    _prevHatred.set(doc.id, doc.system?.conditions?.hatred?.active === true);
    _prevFear.set(doc.id, doc.system?.conditions?.fear?.active === true);
  });

  Hooks.on("updateActor", async (doc, _changes, options, userId) => {
    if (!(doc instanceof Actor)) return;
    if (doc.type !== "character" && doc.type !== "npc") return;
    if (options?.dx3rdSilentConditionDialog || options?.dx3rdSilentPoisonDialog) {
      _prevHatred.delete(doc.id);
      _prevFear.delete(doc.id);
      return;
    }
    const initiatorId = userId ?? foundry.utils.getProperty(options, "userId");
    if (initiatorId !== game.userId) {
      _prevHatred.delete(doc.id);
      _prevFear.delete(doc.id);
      return;
    }

    const prevH = _prevHatred.get(doc.id);
    _prevHatred.delete(doc.id);
    const prevF = _prevFear.get(doc.id);
    _prevFear.delete(doc.id);

    if (!doc.canUserModify(game.user, "update")) return;

    const nowH = doc.system?.conditions?.hatred?.active === true;
    const tgtH = String(doc.system?.conditions?.hatred?.target ?? "").trim();
    if (nowH && prevH !== true && !tgtH) {
      await open(doc, "hatred");
      doc = game.actors.get(doc.id) ?? doc;
    }

    const nowF = doc.system?.conditions?.fear?.active === true;
    const tgtF = String(doc.system?.conditions?.fear?.target ?? "").trim();
    if (nowF && prevF !== true && !tgtF) {
      await open(doc, "fear");
    }
  });
})();
