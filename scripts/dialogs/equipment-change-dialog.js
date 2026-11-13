/* global foundry, game, $, ui */

/**
 * 장비 변경 다이얼로그(v2).
 * - 무기/방어구/비클 공통으로 재사용한다.
 * - 요구사항(무기 작성 직후 표시)을 위해, 외부에서 `openForWeapon(actor)`로 호출 가능.
 */
(function () {
  const MODES = Object.freeze({
    weapon: "weapon",
    protect: "protect",
    vehicle: "vehicle"
  });

  function _isBroken(item) {
    return Boolean(item?.system?.broken);
  }

  /**
   * 액터 시트의 `dx3rdItemUseExhausted`와 동일 규칙(정렬용).
   * @param {{ type?: string; system?: object } | null} item
   * @returns {boolean}
   */
  function _isExhausted(item) {
    if (item?.type === "lois" && item.system?.sublimation === true) return true;
    if (item?.type === "weapon" && item.system?.broken === true) return true;
    if (item?.type === "vehicle" && item.system?.broken === true) return true;
    if (item?.type === "protect" && item.system?.broken === true) return true;

    const u = item?.system?.used;
    if (!u || typeof u !== "object") return false;

    const useTracked =
      typeof window.DX3rdItemUtils?.itemUsedResetTracksUses === "function"
        ? window.DX3rdItemUtils.itemUsedResetTracksUses(u.reset)
        : (() => {
            const r = String(u.reset ?? "").trim();
            return r !== "" && r !== "-";
          })();
    const state = Math.trunc(Number(u.state) || 0);
    const dm = u.displayMax;
    const maxN = Number.isFinite(Number(dm)) ? Number(dm) : Number(u.max) || 0;
    const useExhausted = useTracked && maxN > 0 && state >= maxN;

    if (item?.type !== "weapon") return useExhausted;

    const attackTracked =
      typeof window.DX3rdItemUtils?.itemUsedResetTracksUses === "function"
        ? window.DX3rdItemUtils.itemUsedResetTracksUses(u.attackReset)
        : (() => {
            const ar = String(u.attackReset ?? "").trim();
            return ar !== "" && ar !== "-";
          })();
    const attackState = Math.trunc(Number(u.attackState) || 0);
    const adm = u.attackDisplayMax;
    const attackMaxN = Number.isFinite(Number(adm)) ? Number(adm) : Number(u.attackMax) || 0;
    const attackExhausted = attackTracked && attackMaxN > 0 && attackState >= attackMaxN;

    if (useTracked && attackTracked) return useExhausted && attackExhausted;
    return false;
  }

  /**
   * 요구 정렬:
   * 1) 장착(equipment) 최상단
   * 2) exhausted 최하단
   * 3) 파괴(broken)는 exhausted 중에서도 더 아래
   * 4) 그 외는 기존 sort 오름차순
   * @param {foundry.documents.Item[]} items
   * @returns {foundry.documents.Item[]}
   */
  function _sortEquipmentChangeItems(items) {
    const src = Array.isArray(items) ? items.slice() : [];
    const base = src
      .map((it, idx) => {
        const equipped = it?.system?.equipment === true;
        const broken = _isBroken(it);
        const exhausted = _isExhausted(it);
        const group = equipped ? 0 : exhausted ? (broken ? 3 : 2) : 1;
        const sort = Number.isFinite(Number(it?.sort)) ? Number(it.sort) : 0;
        return { it, idx, group, sort };
      })
      .sort((a, b) => a.group - b.group || a.sort - b.sort || a.idx - b.idx);
    return base.map((r) => r.it);
  }

  function _modeType(mode) {
    const m = String(mode ?? "").trim();
    if (m === MODES.weapon || m === MODES.protect || m === MODES.vehicle) return m;
    return MODES.weapon;
  }

  class DX3rdEquipmentChangeDialog extends foundry.applications.api.HandlebarsApplicationMixin(
    foundry.applications.api.ApplicationV2
  ) {
    static DEFAULT_OPTIONS = (() => {
      const opts = foundry.utils.duplicate(foundry.applications.api.ApplicationV2.DEFAULT_OPTIONS);
      opts.id = "dx3rd-equipment-change-dialog";
      opts.classes = ["dx3rd-fvtt", "sheet", "dx3rd-equipment-change"];
      opts.position = { width: 600, height: 620 };
      opts.window = { resizable: true };
      return opts;
    })();

    static PARTS = {
      content: { template: "systems/dx3rd-fvtt/templates/dialogs/equipment-change-dialog.hbs" }
    };

    /**
     * @param {object} [options]
     * @param {foundry.documents.Actor} [options.actor]
     * @param {"weapon"|"protect"|"vehicle"} [options.mode]
     */
    constructor(options = {}) {
      super(options);
      this.actor = options.actor ?? null;
      this.mode = _modeType(options.mode);
      this._titleKey = "Dialogs.EquipmentChange.TitleWeapon";
      /** @type {Map<string, boolean>} itemId -> next equipment */
      this._pending = new Map();
    }

    async _prepareContext(options) {
      const ctx = await super._prepareContext(options);
      const actor = this.actor;
      ctx.actor = actor;
      ctx.mode = this.mode;
      ctx.canUpdate = Boolean(actor?.canUserModify?.(game.user, "update"));
      ctx.canEdit = false;

      const titleKey =
        this.mode === MODES.weapon
          ? "Dialogs.EquipmentChange.TitleWeapon"
          : this.mode === MODES.protect
            ? "Dialogs.EquipmentChange.TitleProtect"
            : "Dialogs.EquipmentChange.TitleVehicle";
      this._titleKey = titleKey;

      const items = actor?.items ? Array.from(actor.items.filter((i) => i.type === this.mode)) : [];
      ctx.items = _sortEquipmentChangeItems(items);

      // 초기 pending (현재 상태)
      this._pending.clear();
      for (const it of items) {
        this._pending.set(it.id, Boolean(it.system?.equipment));
      }
      return ctx;
    }

    async _onRender(context, options) {
      await super._onRender(context, options);
      const el = this.element;
      if (!el) return;
      const $el = el.jquery ? el : $(el);
      try {
        const h = el.querySelector?.(".window-header .window-title");
        if (h) h.textContent = game.i18n?.localize ? game.i18n.localize(this._titleKey) : this._titleKey;
      } catch (_e) {
        /* ignore */
      }
      this._bindEquipmentToggles($el);
      this._bindFooterButtons($el);
      this._applyRowClasses($el);
    }

    _bindEquipmentToggles($el) {
      const ns = ".dx3rdEquipChange";
      $el.off(`change${ns}`).on(`change${ns}`, "input.dx3rd-equip-change__checkbox", async (ev) => {
        const input = ev.currentTarget;
        if (!(input instanceof HTMLInputElement)) return;
        const itemId = String(input.dataset.itemId ?? "").trim();
        if (!itemId) return;
        const actor = this.actor;
        if (!actor?.items) return;
        const item = actor.items.get(itemId);
        if (!item?.isOwner) return;
        if (item.type !== this.mode) return;

        const next = input.checked;
        if (Boolean(item.system?.broken) && next === true) {
          input.checked = false;
          return;
        }

        // 비클은 1개만 탑승 가능: 새로운 비클을 켜면 기존 체크를 즉시 해제한다.
        if (this.mode === MODES.vehicle && next === true) {
          // pending을 먼저 모두 내린 뒤, 현재 것만 올린다.
          for (const [k] of this._pending) this._pending.set(k, false);
          this._pending.set(itemId, true);

          // UI 체크박스도 동기화
          $el.find("input.dx3rd-equip-change__checkbox").each((_i, el) => {
            if (!(el instanceof HTMLInputElement)) return;
            const otherId = String(el.dataset.itemId ?? "").trim();
            if (!otherId) return;
            el.checked = otherId === itemId;
          });
          this._applyRowClasses($el);
          return;
        }

        this._pending.set(itemId, next);
        this._applyRowClasses($el);
      });
    }

    _bindFooterButtons($el) {
      const ns = ".dx3rdEquipChangeFooter";
      $el.off(`click${ns}`);
      $el.on(`click${ns}`, "[data-action='cancel']", async () => {
        await this.close();
      });
      $el.on(`click${ns}`, "[data-action='confirm']", async () => {
        await this._applyPendingUpdates();
      });
    }

    _applyRowClasses($el) {
      $el.find(".dx3rd-equipment-change__row").each((_i, li) => {
        if (!(li instanceof HTMLElement)) return;
        const itemId = String(li.dataset.itemId ?? "").trim();
        if (!itemId) return;
        const next = this._pending.get(itemId);
        li.classList.toggle("dx3rd-equipment-change__row--equipped", next === true);
      });
    }

    async _applyPendingUpdates() {
      const actor = this.actor;
      if (!actor?.items) return;
      if (!actor.canUserModify(game.user, "update")) return;

      /** @type {{_id: string, "system.equipment": boolean}[]} */
      const patches = [];
      for (const [itemId, next] of this._pending.entries()) {
        const it = actor.items.get(itemId);
        if (!it) continue;
        if (it.type !== this.mode) continue;
        const prev = Boolean(it.system?.equipment);
        if (prev === next) continue;
        patches.push({ _id: itemId, "system.equipment": next });
      }
      if (!patches.length) {
        await this.close();
        return;
      }
      try {
        await actor.updateEmbeddedDocuments("Item", patches);
        await this.close();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        ui.notifications?.error?.(msg);
      }
    }

    static openForWeapon(actor) {
      return new DX3rdEquipmentChangeDialog({ actor, mode: MODES.weapon }).render(true);
    }
    static openForProtect(actor) {
      return new DX3rdEquipmentChangeDialog({ actor, mode: MODES.protect }).render(true);
    }
    static openForVehicle(actor) {
      return new DX3rdEquipmentChangeDialog({ actor, mode: MODES.vehicle }).render(true);
    }
  }

  window.DX3rdEquipmentChangeDialog = DX3rdEquipmentChangeDialog;
})();

