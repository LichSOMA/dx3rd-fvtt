/* global foundry, game, $, ui */

/**
 * 장비 수정(적용 대상 선택) 다이얼로그(v2).
 * - 무기/방어구/비클 중 1개만 선택해서 확장 "수정" 효과를 적용한다.
 * - 장착/피로(exhausted)/파괴(broken) 정렬 및 색상은 장비 변경 다이얼로그와 동일 규칙을 따른다.
 */
(function () {
  const MODES = Object.freeze({
    weapon: "weapon",
    protect: "protect",
    vehicle: "vehicle",
    weaponAndVehicle: "weaponAndVehicle"
  });

  function _isBroken(item) {
    return Boolean(item?.system?.broken);
  }

  function _isExhausted(item) {
    if (item?.type === "lois" && item.system?.sublimation === true) return true;
    if (item?.type === "weapon" && item.system?.broken === true) return true;
    if (item?.type === "vehicle" && item.system?.broken === true) return true;
    if (item?.type === "protect" && item.system?.broken === true) return true;

    const u = item?.system?.used;
    if (!u || typeof u !== "object") return false;

    // 무기: "공격 횟수"를 다 소모했는지로만 소진 판단(used.state 소진은 무기 선택 필터링에 사용하지 않음)
    if (item?.type === "weapon") {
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
      return attackTracked && attackMaxN > 0 && attackState >= attackMaxN;
    }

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

    return useExhausted;
  }

  function _sortEquipmentUpdateItems(items) {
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

  /**
   * weaponAndVehicle 모드 전용: 소진·파괴 아이템을 제외하고 무기 → 비클 순으로 정렬.
   * 같은 타입 내에서는 장착(equipment=true) 우선, 그 다음 sort 순.
   * @param {foundry.documents.Item[]} items
   * @returns {foundry.documents.Item[]}
   */
  function _sortAndFilterWeaponAndVehicleItems(items) {
    const valid = (Array.isArray(items) ? items : []).filter(
      (it) => !_isExhausted(it) && !_isBroken(it)
    );
    return valid.sort((a, b) => {
      const aGroup = a.type === "weapon" ? 0 : 1;
      const bGroup = b.type === "weapon" ? 0 : 1;
      if (aGroup !== bGroup) return aGroup - bGroup;
      const aEq = a.system?.equipment === true ? 0 : 1;
      const bEq = b.system?.equipment === true ? 0 : 1;
      if (aEq !== bEq) return aEq - bEq;
      return (Number(a.sort) || 0) - (Number(b.sort) || 0);
    });
  }

  function _modeType(mode) {
    const m = String(mode ?? "").trim();
    if (
      m === MODES.weapon ||
      m === MODES.protect ||
      m === MODES.vehicle ||
      m === MODES.weaponAndVehicle
    )
      return m;
    return MODES.weapon;
  }

  class DX3rdEquipmentUpdateDialog extends foundry.applications.api.HandlebarsApplicationMixin(
    foundry.applications.api.ApplicationV2
  ) {
    static DEFAULT_OPTIONS = (() => {
      const opts = foundry.utils.duplicate(foundry.applications.api.ApplicationV2.DEFAULT_OPTIONS);
      opts.id = "dx3rd-equipment-update-dialog";
      opts.classes = ["dx3rd-fvtt", "sheet", "dx3rd-equipment-update"];
      opts.position = { width: 600, height: 620 };
      opts.window = { resizable: true };
      return opts;
    })();

    static PARTS = {
      content: { template: "systems/dx3rd-fvtt/templates/dialogs/equipment-update-dialog.hbs" }
    };

    /**
     * @param {object} [options]
     * @param {foundry.documents.Actor} [options.actor]
     * @param {"weapon"|"protect"|"vehicle"} [options.mode]
     * @param {(item: foundry.documents.Item|null) => Promise<void>} [options.onConfirm]
     */
    constructor(options = {}) {
      super(options);
      this.actor = options.actor ?? null;
      this.mode = _modeType(options.mode);
      this._titleKey =
        this.mode === MODES.weapon
          ? "Dialogs.EquipmentChange.TitleWeapon"
          : this.mode === MODES.protect
            ? "Dialogs.EquipmentChange.TitleProtect"
            : this.mode === MODES.vehicle
              ? "Dialogs.EquipmentChange.TitleVehicle"
              : "Dialogs.EquipmentUpdate.TitleWeaponAndVehicle";
      /** 단일 선택 모드용 */
      this.selectedItemId = "";
      /** weaponAndVehicle 모드용 다중 선택 */
      this.selectedItemIds = new Set();
      this._onConfirm = typeof options.onConfirm === "function" ? options.onConfirm : null;
    }

    async _prepareContext(options) {
      const ctx = await super._prepareContext(options);
      const actor = this.actor;
      ctx.actor = actor;
      ctx.mode = this.mode;
      ctx.selectedItemId = this.selectedItemId;

      const titleKey =
        this.mode === MODES.weapon
          ? "Dialogs.EquipmentChange.TitleWeapon"
          : this.mode === MODES.protect
            ? "Dialogs.EquipmentChange.TitleProtect"
            : this.mode === MODES.vehicle
              ? "Dialogs.EquipmentChange.TitleVehicle"
              : "Dialogs.EquipmentUpdate.TitleWeaponAndVehicle";
      this._titleKey = titleKey;

      const rawItems = actor?.items
        ? this.mode === MODES.weaponAndVehicle
          ? Array.from(actor.items.filter((i) => i.type === "weapon" || i.type === "vehicle"))
          : Array.from(actor.items.filter((i) => i.type === this.mode))
        : [];
      ctx.items =
        this.mode === MODES.weaponAndVehicle
          ? _sortAndFilterWeaponAndVehicleItems(rawItems)
          : _sortEquipmentUpdateItems(rawItems);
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
      this._bindSelection($el);
      this._bindFooterButtons($el);
    }

    _bindSelection($el) {
      const ns = ".dx3rdEquipUpdate";
      $el.off(`change${ns}`).on(`change${ns}`, "input.dx3rd-equip-update__checkbox", async (ev) => {
        const input = ev.currentTarget;
        if (!(input instanceof HTMLInputElement)) return;
        const itemId = String(input.dataset.itemId ?? "").trim();
        if (!itemId) return;

        const checked = input.checked === true;

        if (this.mode === MODES.weaponAndVehicle) {
          // weaponAndVehicle: 다중 선택 허용 — 다른 체크박스를 건드리지 않음
          if (checked) this.selectedItemIds.add(itemId);
          else this.selectedItemIds.delete(itemId);
        } else {
          // 그 외 모드: 단일 선택
          this.selectedItemId = checked ? itemId : "";
          if (checked) {
            $el.find("input.dx3rd-equip-update__checkbox").each((_i, el) => {
              if (!(el instanceof HTMLInputElement)) return;
              const otherId = String(el.dataset.itemId ?? "").trim();
              if (!otherId) return;
              el.checked = otherId === itemId;
            });
          }
        }
      });
    }

    _bindFooterButtons($el) {
      const ns = ".dx3rdEquipUpdateFooter";
      $el.off(`click${ns}`);
      $el.on(`click${ns}`, "[data-action='cancel']", async () => {
        await this.close();
      });
      $el.on(`click${ns}`, "[data-action='confirm']", async () => {
        const actor = this.actor;
        if (!actor?.items) return;
        if (typeof this._onConfirm === "function") {
          try {
            if (this.mode === MODES.weaponAndVehicle) {
              // 다중 선택: Item[] 배열로 콜백
              const items = [...this.selectedItemIds]
                .map((id) => actor.items.get(id))
                .filter(Boolean);
              await this._onConfirm(items);
            } else {
              // 단일 선택: Item | null 로 콜백 (기존 방식)
              const id = String(this.selectedItemId ?? "").trim();
              const item = id ? actor.items.get(id) : null;
              await this._onConfirm(item ?? null);
            }
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            ui.notifications?.error?.(msg);
          }
        }
        await this.close();
      });
    }

    static openForWeapon(actor, onConfirm) {
      return new DX3rdEquipmentUpdateDialog({ actor, mode: MODES.weapon, onConfirm }).render(true);
    }
    static openForProtect(actor, onConfirm) {
      return new DX3rdEquipmentUpdateDialog({ actor, mode: MODES.protect, onConfirm }).render(true);
    }
    static openForVehicle(actor, onConfirm) {
      return new DX3rdEquipmentUpdateDialog({ actor, mode: MODES.vehicle, onConfirm }).render(true);
    }
    static openForWeaponOrVehicle(actor, onConfirm) {
      return new DX3rdEquipmentUpdateDialog({
        actor,
        mode: MODES.weaponAndVehicle,
        onConfirm
      }).render(true);
    }
  }

  window.DX3rdEquipmentUpdateDialog = DX3rdEquipmentUpdateDialog;
})();

