/* global foundry, game, ui, $ */

/**
 * HP 회복 적용(관문) — 실행한 유저가 대상 액터를 수정할 수 있으면 직접 적용한다.
 * - 실행한 유저가 처리할 수 없을 때만 단일 primary GM이 `apply(payload)`를 호출한다.
 * - UI(ApplicationV2) 다이얼로그는 디버그/예외 흐름에서만 사용될 수 있다.
 *
 * NOTE: 파일명/경로만 역할에 맞게 조정했으며, 외부 참조(`window.DX3rdApplyHealDialog`)는 유지한다.
 */
(function () {
  const SYSTEM_ID = "dx3rd-fvtt";
  const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

  /**
   * @param {foundry.documents.Actor | null | undefined} actor
   * @param {number} healN
   * @returns {{ hpLineDisplay: string }}
   */
  function computeHpPreview(actor, healN) {
    const hp = actor?.system?.attributes?.hp;
    const raw = hp?.value;
    const rawMax = hp?.max;
    const cur = Number(raw);
    const max = Number(rawMax);
    const curSafe = Number.isFinite(cur) ? Math.trunc(cur) : null;
    const maxSafe = Number.isFinite(max) ? Math.trunc(max) : null;
    const maxStr = maxSafe !== null ? String(maxSafe) : "";
    if (curSafe === null || !Number.isFinite(healN)) return { hpLineDisplay: "" };
    const after = maxSafe !== null ? Math.min(maxSafe, curSafe + Math.trunc(healN)) : curSafe + Math.trunc(healN);
    return {
      hpLineDisplay: game.i18n.format("Basic.HpPreviewFormat", { after: String(after), max: maxStr })
    };
  }

  /**
   * @typedef {object} DX3rdApplyHealPayload
   * @property {string} attackerName
   * @property {string} [attackerId]
   * @property {string} [targetId]
   * @property {string} targetName
   * @property {number} healTotal
   * @property {boolean} reviveDefeated
   * @property {boolean} resurrect
   * @property {boolean} [suppressApplyResultChat] — true면 적용 후 `DX3rdSystemChat` 결과 한 줄 생략(자동 적용·롤 카드와 중복 방지)
   */

  class DX3rdApplyHealDialog extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
      id: "dx3rd-fvtt-apply-heal-dialog",
      classes: ["dx3rd-fvtt", "dialog", "apply-heal-dialog"],
      position: { width: 420, height: "auto" },
      window: { resizable: true, contentClasses: ["standard-form"] },
      actions: {}
    };

    static PARTS = {
      content: {
        root: true,
        template: `systems/${SYSTEM_ID}/templates/dialogs/apply-heal-dialog.hbs`
      }
    };

    /**
     * @param {{ payload: DX3rdApplyHealPayload }} options
     */
    constructor(options = {}) {
      const p = options.payload ?? {};
      const title = game.i18n.format("Dialogs.ApplyHeal.WindowTitle", { target: String(p.targetName ?? "") });
      super({ window: { title } });
      this.payload = p;
      this._confirmed = false;
    }

    async _prepareContext(options) {
      const base = await super._prepareContext(options);
      const p = this.payload ?? {};
      const targetId = String(p.targetId ?? "").trim();
      const actor = targetId ? game.actors.get(targetId) : null;
      const healTotal = Math.max(0, Math.trunc(Number(p.healTotal) || 0));
      const { hpLineDisplay } = computeHpPreview(actor, healTotal);
      return foundry.utils.mergeObject(base ?? {}, {
        targetName: String(p.targetName ?? ""),
        healTotalDisplay: String(healTotal),
        hpLineDisplay,
        reviveDefeated: p.reviveDefeated === true,
        resurrect: p.resurrect === true
      });
    }

    async _confirmApplyHeal() {
      const ok = await apply(this.payload);
      if (!ok) return;
      this._confirmed = true;
      await this.close();
    }

    async _onRender(context, options) {
      await super._onRender(context, options);
      const root = this.element;
      if (!root) return;
      $(root)
        .find('[data-action="applyHealConfirm"]')
        .off("click.dx3rdApplyHealDlg")
        .on("click.dx3rdApplyHealDlg", (ev) => {
          ev.preventDefault();
          void this._confirmApplyHeal();
        });
    }
  }

  /**
   * @param {DX3rdApplyHealPayload} payload
   */
  function open(payload) {
    if (!payload || typeof payload !== "object") return;
    const dlg = new DX3rdApplyHealDialog({ payload });
    void dlg.render({ force: true });
  }

  /**
   * 다이얼로그 없이 즉시 회복 적용(실행 유저 우선, 불가 시 primary GM에서 실행)
   * @param {DX3rdApplyHealPayload} payload
   * @returns {Promise<boolean>}
   */
  async function apply(payload) {
    const p = payload ?? {};
    const suppressApplyResultChat = p.suppressApplyResultChat === true;
    const targetId = String(p.targetId ?? "").trim();
    const actor = targetId ? game.actors.get(targetId) : null;
    if (!actor) return false;

    const healN = Math.max(0, Math.trunc(Number(p.healTotal) || 0));
    if (healN <= 0) return false;

    // 변이폭주【흡혈】: HP 회복 불가 (SSOT: actor.system.conditions)
    try {
      const hasVampire =
        typeof window.DX3rdConditions?.hasUrgeBloodsucking === "function"
          ? window.DX3rdConditions.hasUrgeBloodsucking(actor)
          : actor?.system?.conditions?.berserk?.active === true &&
            String(actor?.system?.conditions?.berserk?.type ?? "-").trim().toLowerCase() === "bloodsucking";
      if (hasVampire) {
        const line = foundry.utils.escapeHTML(game.i18n.localize("DX3rd.Conditions.UrgeBloodsuckingNoHeal"));
        if (typeof window.DX3rdInfoChat?.post === "function") await window.DX3rdInfoChat.post(actor, line);
        return false;
      }
    } catch (e) {
      console.warn("dx3rd-fvtt: urge bloodsucking heal block check failed", e);
    }

    const hpObj = actor.system?.attributes?.hp;
    const curRaw = Number(hpObj?.value);
    const maxRaw = Number(hpObj?.max);
    const cur = Number.isFinite(curRaw) ? Math.trunc(curRaw) : 0;
    const max = Number.isFinite(maxRaw) ? Math.trunc(maxRaw) : null;

    // 전투불능(HP 0) 회복 불가: reviveDefeated가 false면 차단
    if (cur <= 0 && p.reviveDefeated !== true) {
      ui.notifications?.warn?.(game.i18n.localize("Dialogs.ApplyHeal.BlockDefeated"));
      return false;
    }

    const after = max !== null ? Math.min(max, cur + healN) : cur + healN;
    const actualHealed = Math.max(0, after - cur);
    if (actualHealed <= 0) return false;

    try {
      /** @type {Record<string, unknown>} */
      const updates = { "system.attributes.hp.value": after };
      if (p.resurrect === true) {
        if (actor.type !== "npc") {
          const encRaw = Number(actor.system?.attributes?.encroachment?.value);
          const encCur = Number.isFinite(encRaw) ? Math.trunc(encRaw) : 0;
          updates["system.attributes.encroachment.value"] = encCur + actualHealed;
        }
      }
      await actor.update(updates, { dx3rdSilentHpChat: suppressApplyResultChat });
      return true;
    } catch (err) {
      console.error(err);
      ui.notifications?.error?.(game.i18n.localize("Dialogs.ApplyHeal.Block"));
      return false;
    }
  }

  window.DX3rdApplyHealDialog = { open, apply, DX3rdApplyHealDialog };
})();

