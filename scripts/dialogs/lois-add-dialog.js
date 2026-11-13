/* global foundry, game, ui, $ */

/**
 * 채팅 컨텍스트 메뉴: "로이스 추가" — 선택 토큰의 액터에 로이스 임베디드 생성.
 * - FVTT14 v2(ApplicationV2) 관용
 * - 대상: 선택 토큰 액터
 * - 소스: 채팅 메시지 speaker 액터(이름/포트레잇)
 */
(function () {
  const SYSTEM_ID = "dx3rd-fvtt";
  const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

  /** @returns {string} */
  function esc(s) {
    return foundry.utils.escapeHTML(String(s ?? ""));
  }

  /** @returns {string} */
  function trimNameBeforePipe(raw) {
    const s = String(raw ?? "").trim();
    const i = s.indexOf("|");
    return (i >= 0 ? s.slice(0, i) : s).trim();
  }

  function loisTypeLabel(v) {
    const t = String(v ?? "-").trim() || "-";
    if (t === "S") return game.i18n.localize("DX3rd.Lois.TypeS");
    return "-";
  }

  class DX3rdLoisAddDialog extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
      id: "dx3rd-fvtt-lois-add-dialog",
      classes: ["dx3rd-fvtt", "dialog", "dx3rd-lois-add-dialog"],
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
        template: `systems/${SYSTEM_ID}/templates/dialogs/lois-add-dialog.hbs`
      }
    };

    constructor(options = {}) {
      const tgt = options.targetActor ?? null;
      const targetName = trimNameBeforePipe(tgt?.name);
      const baseTitle = game.i18n.localize("DX3rd.Lois.Add");
      const title = targetName ? `${baseTitle}: ${targetName}` : baseTitle;
      super(foundry.utils.mergeObject({ window: { title } }, options));
    }

    get sourceActor() {
      return this.options.sourceActor ?? null;
    }

    get targetActor() {
      return this.options.targetActor ?? null;
    }

    async _prepareContext(options) {
      const base = await super._prepareContext(options);
      const src = this.sourceActor;
      const srcName = trimNameBeforePipe(src?.name);
      const srcImg = String(src?.img ?? "").trim() || "icons/svg/mystery-man.svg";

      return foundry.utils.mergeObject(base ?? {}, {
        sourceActorName: srcName,
        sourceActorImg: srcImg,
        typeLabel: game.i18n.localize("DX3rd.Lois.Type"),
        positiveLabel: game.i18n.localize("DX3rd.Lois.Positive"),
        negativeLabel: game.i18n.localize("DX3rd.Lois.Negative"),
        okLabel: game.i18n.localize("Basic.Confirm"),
        cancelLabel: game.i18n.localize("Basic.Cancel"),
        typeOptions: [
          { value: "-", label: "-" },
          { value: "S", label: loisTypeLabel("S") }
        ]
      });
    }

    async _onRender(context, options) {
      await super._onRender(context, options);
      const root = this.element;
      if (!root) return;
      const $root = $(root);

      const syncChecks = (picked) => {
        const $pos = $root.find("input[name='positiveSelected']");
        const $neg = $root.find("input[name='negativeSelected']");
        if (picked === "positive") {
          $pos.prop("checked", true);
          $neg.prop("checked", false);
        } else if (picked === "negative") {
          $pos.prop("checked", false);
          $neg.prop("checked", true);
        }
      };

      $root.off("change.dx3rdLoisAddChecks");
      $root.on("change.dx3rdLoisAddChecks", "input[name='positiveSelected']", () => syncChecks("positive"));
      $root.on("change.dx3rdLoisAddChecks", "input[name='negativeSelected']", () => syncChecks("negative"));

      $root.off("click.dx3rdLoisAddCancel");
      $root.on("click.dx3rdLoisAddCancel", ".dx3rd-lois-add-dialog__cancel", async (ev) => {
        ev.preventDefault();
        await this.close();
      });

      // NOTE: ApplicationV2 `standard-form`은 외부에 form을 둘 수 있어, 내부 <form> submit이 동작하지 않는 케이스가 있다.
      // 클릭 핸들러로 확정 처리한다.
      $root.off("click.dx3rdLoisAddSubmit");
      $root.on("click.dx3rdLoisAddSubmit", ".dx3rd-lois-add-dialog__submit", async (ev) => {
        ev.preventDefault();
        await this._submitFromRoot(root);
      });
    }

    async _submitFromRoot(root) {
      const el = root instanceof HTMLElement ? root : null;
      if (!el) return;
      const src = this.sourceActor;
      const target = this.targetActor;
      if (!src || !target) return;

      if (!target.canUserModify(game.user, "update")) {
        ui.notifications?.warn?.(game.i18n.localize("DX3rd.Warn.NoPermission"));
        return;
      }

      /** @type {HTMLSelectElement|null} */
      const typeSel = el.querySelector("select[name='loisType']");
      const loisType = String(typeSel?.value ?? "-").trim() || "-";
      if (loisType !== "-" && loisType !== "S") {
        ui.notifications?.warn?.(game.i18n.localize("Dialogs.LoisAdd.WarnInvalidType"));
        return;
      }

      const posFeeling = String(el.querySelector("input[name='positiveFeeling']")?.value ?? "").trim();
      const negFeeling = String(el.querySelector("input[name='negativeFeeling']")?.value ?? "").trim();
      const posSel = Boolean(el.querySelector("input[name='positiveSelected']")?.checked);
      const negSel = Boolean(el.querySelector("input[name='negativeSelected']")?.checked);
      if ((posSel && negSel) || (!posSel && !negSel)) {
        ui.notifications?.warn?.(game.i18n.localize("Dialogs.LoisAdd.WarnPickOneEmotion"));
        return;
      }

      const name = trimNameBeforePipe(src.name);
      const img = String(src.img ?? "").trim() || "icons/svg/mystery-man.svg";

      const data = {
        type: "lois",
        name,
        img,
        system: {
          type: loisType,
          fixedCheck: false,
          titus: false,
          sublimation: false,
          color: "-",
          positive: { state: posSel, feeling: posFeeling },
          negative: { state: negSel, feeling: negFeeling }
        }
      };

      try {
        await target.createEmbeddedDocuments("Item", [data]);
      } catch (e) {
        console.warn("dx3rd-fvtt | lois add createEmbeddedDocuments failed", e);
        ui.notifications?.warn?.(game.i18n.localize("Dialogs.LoisAdd.WarnCreateFailed"));
        return;
      }

      await this.close();
    }

    /**
     * @param {foundry.documents.Actor} sourceActor 채팅 speaker
     * @param {foundry.documents.Actor} targetActor 선택 토큰 액터
     */
    static async open(sourceActor, targetActor) {
      const dlg = new DX3rdLoisAddDialog({ sourceActor, targetActor });
      await dlg.render(true);
    }
  }

  foundry.utils.setProperty(window, "DX3rdLoisAddDialog", DX3rdLoisAddDialog);
})();

