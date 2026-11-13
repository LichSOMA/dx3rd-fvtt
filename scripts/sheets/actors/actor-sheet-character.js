/* global foundry, game, $, Handlebars */

/**
 * 캐릭터 액터 시트 — `DX3rdRenderActorSheet` 상속.
 * `sheets/actors/actor-sheet.js` 이후 로드.
 *
 * - `_prepareContext`: `_prepareCharacterNpcSheetContext` 공통 부분 + 신드롬/워크스/레코드·브리드·침식 타입 표기.
 * - 드롭/생성/신드롬 슬롯 DnD/재산점: 캐릭터 전용 UI(아래 메서드 참고).
 */

// 전역 스코프: 다른 시트 스크립트와 `const` 이름 충돌 금지
const _dx3rdCharacterSheetShared = window.DX3rdActorSheetShared ?? {};

class DX3rdCharacterSheet extends window.DX3rdRenderActorSheet {
  static DEFAULT_OPTIONS = foundry.utils.mergeObject(foundry.utils.deepClone(super.DEFAULT_OPTIONS), {
    classes: ["dx3rd-fvtt", "sheet", "actor", "character"],
    position: { width: 850, height: 900 },
    window: { contentTag: "div", contentClasses: ["dx3rd-fvtt-sheet-content"] },
    form: { submitOnChange: true } // DocumentSheetV2 기본 false — 변경 반영용
  });

  static PARTS = {
    content: { template: `systems/${_dx3rdCharacterSheetShared.DX3RD_SYSTEM_ID}/templates/actors/character-sheet.hbs` }
  };

  // --- 컨텍스트 ---

  async _prepareContext(options) {
    const context = await this._prepareCharacterNpcSheetContext(options);

    const syndromeItems = this.actor.items
      .filter((i) => i.type === "syndrome")
      .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
    context.actor.syndromeList = Array.from(syndromeItems);
    context.syndromeCanAdd = syndromeItems.length < _dx3rdCharacterSheetShared.DX3RD_MAX_SYNDROME_ON_ACTOR;

    const workItems = this.actor.items
      .filter((i) => i.type === "works")
      .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
    context.actor.workList = Array.from(workItems);
    context.worksCanAdd = workItems.length < _dx3rdCharacterSheetShared.DX3RD_MAX_WORKS_ON_ACTOR;

    const recordItems = this.actor.items
      .filter((i) => i.type === "record")
      .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
    context.actor.recordList = Array.from(recordItems);

    const n = syndromeItems.length;
    if (n <= 0) context.actor.breed = "-";
    else if (n === 1) context.actor.breed = game.i18n.localize("DX3rd.Details.PureBreed");
    else if (n === 2) context.actor.breed = game.i18n.localize("DX3rd.Details.CrossBreed");
    else context.actor.breed = game.i18n.localize("DX3rd.Details.TriBreed");

    /** 상세 탭 신드롬 슬롯: 6열 그리드 — 퓨어 6 / 크로스 3+3 / 트라이·빈칸 2+2+2 (`actor-sheet.css`) */
    if (n === 1) context.syndromeSlotLayout = "pure";
    else if (n === 2) context.syndromeSlotLayout = "cross";
    else context.syndromeSlotLayout = "tri";

    const encType = context.system?.attributes?.encroachment?.type ?? "-";
    const encOpt = context.encroachmentTypeOptions?.find?.((o) => o.value === encType);
    context.encroachmentTypeDisplay = encOpt ? game.i18n.localize(encOpt.label) : String(encType);

    // owner · 전기 enrich · ProseMirror · 임베디드 리스트는 `_prepareCharacterNpcSheetContext`에서 이미 설정됨.

    return context;
  }

  // --- 코어 드롭: 워크스·신드롬 개수 상한 ---

  /** @param {Item} item */
  _isItemEmbeddedOnThisActor(item) {
    return item.parent?.id === this.actor.id;
  }

  /**
   * 드래그로 아이템을 올릴 때 워크스 1개·신드롬 3개 상한 적용 (같은 액터 내 정렬은 제외).
   * @param {DragEvent} event
   * @param {Item} item
   */
  async _onDropItem(event, item) {
    // 플레이 모드에서는 워크스·신드롬 구성 변경(추가·정렬)을 막는다.
    if (!this._isSheetEditing() && (item.type === "works" || item.type === "syndrome")) {
      return null;
    }

    if (item.type === "works") {
      if (!this._isItemEmbeddedOnThisActor(item)) {
        const n = this.actor.items.filter((i) => i.type === "works").length;
        if (n >= _dx3rdCharacterSheetShared.DX3RD_MAX_WORKS_ON_ACTOR) {
          ui.notifications?.warn?.(game.i18n.localize("DX3rd.Warn.WorksLimit"));
          return null;
        }
      }
    } else if (item.type === "syndrome") {
      if (!this._isItemEmbeddedOnThisActor(item)) {
        const n = this.actor.items.filter((i) => i.type === "syndrome").length;
        if (n >= _dx3rdCharacterSheetShared.DX3RD_MAX_SYNDROME_ON_ACTOR) {
          ui.notifications?.warn?.(game.i18n.localize("DX3rd.Warn.SyndromeLimit"));
          return null;
        }
      }
    }
    return super._onDropItem(event, item);
  }

  // --- 워크스·신드롬·레코드: 생성 버튼 ---

  /**
   * 신드롬·워크스 슬롯 추가. `img`는 넣지 않음 — `Item.getDefaultArtwork`가 타입별 아이콘 처리.
   * @param {"works"|"syndrome"} type
   */
  async _createWorksOrSyndromeItem(type) {
    const max =
      type === "works" ? _dx3rdCharacterSheetShared.DX3RD_MAX_WORKS_ON_ACTOR : _dx3rdCharacterSheetShared.DX3RD_MAX_SYNDROME_ON_ACTOR;
    const n = this.actor.items.filter((i) => i.type === type).length;
    if (n >= max) {
      const key = type === "works" ? "DX3rd.Warn.WorksLimit" : "DX3rd.Warn.SyndromeLimit";
      ui.notifications?.warn?.(game.i18n.localize(key));
      return;
    }
    const nameKey = type === "works" ? "DX3rd.NewWorks" : "DX3rd.NewSyndrome";
    await this.actor.createEmbeddedDocuments("Item", [
      {
        name: game.i18n.localize(nameKey),
        type
      }
    ]);
  }

  /**
   * 편집 모드에서 + 로 워크스·신드롬 임베디드 아이템 생성 (개수 상한 적용).
   * @param {JQuery} $el
   */
  _bindWorksSyndromeItemCreate($el) {
    $el
      .off("click.dx3rdFvttWorksSyndromeCreate")
      .on(
        "click.dx3rdFvttWorksSyndromeCreate",
        ".item-control.item-create[data-type='works'], .item-control.item-create[data-type='syndrome']",
        async (ev) => {
          if (!this._isSheetEditing()) return;
          ev.preventDefault();
          ev.stopPropagation();
          const btn = ev.currentTarget;
          if (btn.disabled) return;
          const type = btn.dataset.type;
          if (type !== "works" && type !== "syndrome") return;
          await this._createWorksOrSyndromeItem(type);
        }
      );
  }

  /**
   * 레코드 탭: 임베디드 레코드 아이템 추가 (`getDefaultArtwork`가 기본 아이콘 처리).
   * @param {JQuery} $el
   */
  _bindRecordItemCreate($el) {
    $el
      .off("click.dx3rdFvttRecordCreate")
      .on("click.dx3rdFvttRecordCreate", ".item-control.item-create[data-type='record']", async (ev) => {
        if (!this._isSheetEditing()) return;
        ev.preventDefault();
        ev.stopPropagation();
        const btn = ev.currentTarget;
        if (btn.disabled) return;
        await this.actor.createEmbeddedDocuments("Item", [
          {
            name: game.i18n.localize("DX3rd.NewRecord"),
            type: "record"
          }
        ]);
      });
  }

  // --- 신드롬 슬롯: 재정렬 DnD (상세 탭) ---

  /**
   * 신드롬 아이템 sort 재계산 — 왼쪽부터 1,2,3 순서가 되도록.
   * @param {string} sourceId
   * @param {number} targetIndex
   */
  async _reorderSyndromeItems(sourceId, targetIndex) {
    const items = this.actor.items
      .filter((i) => i.type === "syndrome")
      .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
    const ids = items.map((i) => i.id);

    const from = ids.indexOf(sourceId);
    if (from === -1) return;
    if (targetIndex === from) return;

    // 3칸을 넘는 추가 신드롬은 뒤로 그대로 유지.
    const clampedTarget = Math.min(Math.max(targetIndex, 0), ids.length - 1);
    const [moved] = ids.splice(from, 1);
    ids.splice(clampedTarget, 0, moved);

    const base = 10;
    const step = 10;
    const updates = ids.map((id, idx) => ({ _id: id, sort: base + step * idx }));
    await this.actor.updateEmbeddedDocuments("Item", updates);
  }

  /**
   * 상세 탭 신드롬 3칸(A/B/C) 재정렬 — 같은 슬롯 안 드래그 앤 드랍 시 sort 재계산.
   * @param {JQuery} $el
   */
  _bindSyndromeSlotsDragDrop($el) {
    const root = $el.find(".sheet-attributes.sheet-details-tab .items-list.dx3rd-syndrome-slots");
    if (!root.length) return;

    // 드래그 시작: 슬롯 재정렬용 MIME + 시트 밖(아이템 목록) 드롭용 `text/plain`(코어 `toDragData`).
    root
      .find(".dx3rd-syndrome-slot[data-item-id]")
      .off("dragstart.dx3rdFvttSyndrome")
      .on("dragstart.dx3rdFvttSyndrome", (ev) => {
        const dt = ev.originalEvent?.dataTransfer ?? ev.dataTransfer;
        if (!dt) return;
        const li = ev.currentTarget;
        const id = li.dataset.itemId;
        if (!id) return;
        dt.effectAllowed = "copyMove";
        if (this._isSheetEditing()) dt.setData("application/vnd.dx3rd.syndrome-slot", id);
        this._embeddedItemToDragPlain(dt, id);
        root.removeData("dx3rdSyndromeOverIdx");
      })
      .off("dragend.dx3rdFvttSyndrome")
      .on("dragend.dx3rdFvttSyndrome", () => {
        root.removeData("dx3rdSyndromeOverIdx");
      });

    // 드롭 대상 슬롯 위에서는 move 허용.
    root
      .find(".dx3rd-syndrome-slot")
      .off("dragover.dx3rdFvttSyndrome")
      .on("dragover.dx3rdFvttSyndrome", (ev) => {
        if (!this._isSheetEditing()) return;
        const dt = ev.originalEvent?.dataTransfer ?? ev.dataTransfer;
        const types = Array.from(dt?.types ?? []);
        // 우리 커스텀 슬롯 재정렬 드래그가 아닌 경우(예: 문서 드롭)는 코어 처리에 맡긴다.
        if (!types.includes("application/vnd.dx3rd.syndrome-slot")) return;
        ev.preventDefault();
        if (dt) dt.dropEffect = "move";
        const $slots = root.find(".dx3rd-syndrome-slot");
        const targetIndex = $slots.index(ev.currentTarget);
        const prev = root.data("dx3rdSyndromeOverIdx");
        if (prev !== targetIndex) {
          root.data("dx3rdSyndromeOverIdx", targetIndex);
        }
      })
      .off("drop.dx3rdFvttSyndrome")
      .on("drop.dx3rdFvttSyndrome", async (ev) => {
        if (!this._isSheetEditing()) return;
        const dt = ev.originalEvent?.dataTransfer ?? ev.dataTransfer;
        if (!dt) return;
        const types = Array.from(dt.types ?? []);
        if (!types.includes("application/vnd.dx3rd.syndrome-slot")) return;
        ev.preventDefault();
        ev.stopPropagation();
        const id = dt.getData("application/vnd.dx3rd.syndrome-slot");
        if (!id) return;
        const target = ev.currentTarget;
        const $slots = root.find(".dx3rd-syndrome-slot");
        const targetIndex = $slots.index(target);
        if (targetIndex < 0) return;
        await this._reorderSyndromeItems(id, targetIndex);
      });
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const el = this.element;
    if (!el) return;
    const $el = el.jquery ? el : $(el);
    this._bindWorksSyndromeItemCreate($el);
    this._bindRecordItemCreate($el);
    this._bindSyndromeSlotsDragDrop($el);
    this._bindSavingUseDialog($el);
  }

  /**
   * 재산점 헤더 클릭 → 사용량 입력 → saving.value 차감 + 채팅 출력
   * @param {JQuery} $el
   */
  _bindSavingUseDialog($el) {
    const { DialogV2 } = foundry.applications.api;
    if (!DialogV2?.wait) return;

    $el.off("click.dx3rdSavingUse");
    $el.on("click.dx3rdSavingUse", ".saving-title", async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (!this.actor?.isOwner) return;

      const saving = this.actor.system?.attributes?.saving;
      const current = Math.trunc(Number(saving?.value ?? 0) || 0);

      const title = game.i18n.localize("Dialogs.Saving.UseTitle");
      const label = game.i18n.localize("Dialogs.Saving.UseAmount");
      const flavor = game.i18n.format("Dialogs.Saving.UseFlavorRemain", { Remain: current });
      const content = `
        <div class="form-group dx3rd-saving-use-dialog" style="flex-direction: column; align-items: stretch; gap: 0.35em;">
          <div class="form-fields" style="display: flex; align-items: center; gap: 0.5em;">
            <label>${label}</label>
            <input type="number" name="amount" value="1" min="0" step="1" />
          </div>
          <p class="notes" style="margin: 0;">${flavor}</p>
        </div>
      `;

      const amount = await DialogV2.wait({
        classes: ["dx3rd-fvtt", "dx3rd-system-dialog"],
        window: { title },
        content,
        modal: true,
        rejectClose: false,
        buttons: [
          {
            action: "use",
            label: game.i18n.localize("Basic.Use"),
            callback: (_event, button) => {
              const n = button?.form?.elements?.amount?.valueAsNumber;
              return Number.isFinite(n) ? Math.trunc(n) : 0;
            }
          },
          {
            action: "cancel",
            label: game.i18n.localize("Basic.Cancel"),
            default: true,
            callback: () => null
          }
        ]
      });
      if (amount === null) return;

      const n = Math.max(0, Math.trunc(Number(amount) || 0));
      if (!n) return;

      const next = Math.max(0, current - n);
      await this.actor.update({ "system.attributes.saving.value": next });

      const line = game.i18n.format("Chat.Saving.Used", {
        Name: foundry.utils.escapeHTML(this.actor.name ?? ""),
        Used: n,
        Before: current,
        After: next
      });
      if (window.DX3rdInfoChat?.post) {
        await window.DX3rdInfoChat.post(this.actor, line);
      } else {
        await ChatMessage.create({
          user: game.userId,
          content: `<div class="dx3rd-info">${line}</div>`,
          speaker: { ...ChatMessage.getSpeaker({ actor: this.actor }), token: null },
          style: CONST.CHAT_MESSAGE_STYLES.IC,
          flags: { dx3rd: { infoChat: true } } // fallback (정상 경로는 DX3rdInfoChat)
        });
      }
    });
  }
}

window.DX3rdSheets = Object.assign(window.DX3rdSheets || {}, {
  DX3rdCharacterSheet
});
