/* global foundry, game, $, Handlebars, ui */

/**
 * 마도서 — 상세(종별·해독 난이도·매입·매입/상비화·경험점·해설) / 술식(월드 술식 UUID 목록).
 */

/**
 * @param {string} uuid
 * @returns {Item | null}
 */
function dx3rdGrimoireResolveWorldItem(uuid) {
  const u = String(uuid ?? "").trim();
  if (!u) return null;
  try {
    const doc = foundry.utils.fromUuidSync(u);
    return doc instanceof Item ? doc : null;
  } catch {
    return null;
  }
}

/**
 * @returns {Item[]}
 */
function dx3rdGrimoireWorldSpellItems() {
  return game.items.filter((i) => i.type === "spell" && !i.isEmbedded);
}

/**
 * `spellUuids`에서 해석되지 않거나 술식이 아닌 참조를 제거합니다. 수정 권한이 있을 때만 DB에 반영합니다.
 * @param {foundry.documents.Item | undefined} item
 */
async function dx3rdPruneGrimoireSpellUuids(item) {
  if (!item?.canUserModify?.(game.user, "update")) return;
  const raw = item.system?.spellUuids;
  if (!Array.isArray(raw) || !raw.length) return;
  const cleaned = raw.filter((uuid) => {
    const u = String(uuid ?? "").trim();
    if (!u) return false;
    const doc = dx3rdGrimoireResolveWorldItem(u);
    return !!(doc && doc.type === "spell");
  });
  if (cleaned.length === raw.length) return;
  try {
    await item.update({ "system.spellUuids": cleaned });
  } catch (err) {
    console.error("dx3rd-fvtt: grimoire spellUuids prune failed", err);
  }
}

class DX3rdGrimoireSheet extends window.DX3rdSheets.DX3rdBaseItemSheet {
  static DEFAULT_OPTIONS = (() => {
    const opts = foundry.utils.duplicate(window.DX3rdSheets.DX3rdBaseItemSheet.DEFAULT_OPTIONS);
    opts.classes = ["dx3rd-fvtt", "sheet", "item", "grimoire"];
    opts.position = { width: 600, height: 620 };
    return opts;
  })();

  static PARTS = {
    content: { template: "systems/dx3rd-fvtt/templates/items/items-sheet-grimoire.hbs" }
  };

  async _prepareContext(options) {
    const context = await foundry.applications.api.HandlebarsApplicationMixin(
      foundry.applications.sheets.ItemSheetV2
    ).prototype._prepareContext.call(this, options);
    const item = context.document ?? this.item;
    context.item = item;
    if (item) {
      await dx3rdPruneGrimoireSpellUuids(item);
      context.system = item.system ?? {};
    } else {
      context.system ??= {};
    }
    window.DX3rdItemUtils?.ensureGrimoireSystemDefaults?.(context.system, item);
    context.canEdit = this._isSheetEditing();
    context.owner = item?.isOwner ?? false;
    context.editable = this._isSheetEditing();
    context.canUpdateItem = this.isEditable;

    const TextEditor = foundry.applications.ux.TextEditor;
    const rawDesc = context.system.description ?? "";
    context.enrichedDescription = await TextEditor.enrichHTML(rawDesc, {
      async: true,
      relativeTo: item,
      secrets: item.isOwner
    });

    const PM = foundry.applications.elements?.HTMLProseMirrorElement;
    context.descriptionField = null;
    if (this._isSheetEditing() && PM?.create) {
      const el = PM.create({
        name: "system.description",
        value: rawDesc,
        toggled: false,
        disabled: false,
        collaborate: false,
        rootId: context.rootId,
        classes: "dx3rd-desc__editor editor sized",
        dataset: {
          documentUuid: item.uuid
        }
      });
      context.descriptionField = new Handlebars.SafeString(el.outerHTML);
    }

    context.grimoireSpellRows = (context.system.spellUuids ?? []).map((uuid) => {
      const spell = dx3rdGrimoireResolveWorldItem(uuid);
      const ok = spell && spell.type === "spell";
      const sys = ok ? foundry.utils.duplicate(spell.system ?? {}) : {};
      if (ok) window.DX3rdItemUtils?.ensureSpellSystemDefaults?.(sys, spell);
      return {
        uuid,
        name: ok ? spell.name : String(uuid),
        img: ok ? spell.img : "icons/svg/mystery-man.svg",
        missing: !ok,
        spelltype: ok ? sys.spelltype : "",
        timing: ok ? sys.timing : "",
        invokeValue: ok ? String(sys.invoke?.value ?? "") : "",
        evocationValue: ok ? String(sys.evocation?.value ?? "-") : "-",
        encroachValue: ok ? String(sys.encroach?.value ?? "") : ""
      };
    });

    return context;
  }

  /**
   * 체크 해제 시 `system.buy`가 폼에서 빠지므로 명시적으로 `false` 반영.
   * `spellUuids`는 폼 밖에서 관리하므로 병합 시 유지.
   * @override
   */
  async _updateObject(event, formData) {
    const expanded = foundry.utils.expandObject(formData);
    expanded.system ??= {};
    if (expanded.system.buy === undefined) expanded.system.buy = false;
    if (expanded.system.spellUuids === undefined) {
      expanded.system.spellUuids = foundry.utils.duplicate(this.item.system?.spellUuids ?? []);
    }
    window.DX3rdItemUtils?.ensureGrimoireSystemDefaults?.(expanded.system, this.item);
    const flattened = foundry.utils.flattenObject(expanded);
    return super._updateObject(event, flattened);
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const el = this.element;
    if (!el) return;
    const $el = el.jquery ? el : $(el);
    this._bindGrimoireTabs($el);
    this._bindGrimoireSpellTab($el);
  }

  /**
   * @param {JQuery} $el
   */
  _bindGrimoireTabs($el) {
    const g = "grimoire";
    const $nav = $el.find(`nav.dx3rd-sheet-tabs[data-group='${g}']`);
    if (!$nav.length) return;
    const $panels = $el.find(`[data-group='${g}'][data-tab].dx3rd-sheet-tab-panel`);
    $nav
      .find("a.item")
      .off("click.dx3rdFvttGrimoireTabs")
      .on("click.dx3rdFvttGrimoireTabs", (ev) => {
        ev.preventDefault();
        const name = ev.currentTarget?.dataset?.tab;
        if (!name) return;
        $nav.find("a.item").removeClass("active");
        $(ev.currentTarget).addClass("active");
        $panels.each((_, panel) => {
          const on = panel.dataset.tab === name;
          panel.classList.toggle("active", on);
        });
        this._activeGrimoireTab = name;
      });

    const activeName = this._activeGrimoireTab ?? "detail";
    $nav.find("a.item").removeClass("active");
    $nav.find(`a.item[data-tab='${activeName}']`).addClass("active");
    $panels.each((_, panel) => {
      const on = panel.dataset.tab === activeName;
      panel.classList.toggle("active", on);
    });
  }

  /**
   * 술식 탭: 월드 술식 검색·추가·목록 제거.
   * @param {JQuery} $el
   */
  _bindGrimoireSpellTab($el) {
    const $panel = $el.find('.dx3rd-sheet-tab-panel[data-group="grimoire"][data-tab="spell"]');
    if (!$panel.length) return;

    const $input = $panel.find("input.dx3rd-grimoire-spell-search-input");
    const $results = $panel.find(".dx3rd-grimoire-spell-search-results");
    if (!$input.length || !$results.length) return;

    const addAria = game.i18n.localize("Basic.Add");
    const noneLabel = game.i18n.localize("Basic.NoSearchResults");

    const renderResults = () => {
      const q = String($input.val() ?? "")
        .trim()
        .toLowerCase();
      const current = new Set(
        (this.item.system?.spellUuids ?? []).map((u) => String(u).trim()).filter(Boolean)
      );
      const spells = dx3rdGrimoireWorldSpellItems() ?? [];
      const matches = !q
        ? []
        : spells
            .filter(
              (s) =>
                !current.has(s.uuid) && String(s.name ?? "").toLowerCase().includes(q)
            )
            .slice(0, 40);

      $results.empty();
      if (!q) {
        $results.attr("hidden", "hidden");
        return;
      }
      $results.removeAttr("hidden");

      if (!matches.length) {
        $results.append(
          `<li class="dx3rd-grimoire-spell-search-empty">${foundry.utils.escapeHTML(noneLabel)}</li>`
        );
        return;
      }
      const addAriaEsc = foundry.utils.escapeHTML(addAria);
      for (const sp of matches) {
        const uuid = sp.uuid;
        const title = foundry.utils.escapeHTML(sp.name ?? "");
        const img = foundry.utils.escapeHTML(sp.img ?? "icons/svg/unknown.svg");
        const $li = $(`<li class="dx3rd-grimoire-spell-search-row" data-uuid="${foundry.utils.escapeHTML(uuid)}"></li>`);
        $li.append(`<img class="dx3rd-grimoire-spell-search-icon" src="${img}" alt="" />`);
        $li.append(`<span class="dx3rd-grimoire-spell-search-name">${title}</span>`);
        const $btn = $(
          `<button type="button" class="dx3rd-grimoire-spell-add-btn" aria-label="${addAriaEsc}"><i class="fas fa-plus" aria-hidden="true"></i></button>`
        );
        $li.append($btn);
        $results.append($li);
      }
    };

    $input.off("input.dx3rdGrimoireSpellSearch").on("input.dx3rdGrimoireSpellSearch", () => renderResults());
    $panel
      .off("click.dx3rdGrimoireSpellAdd")
      .on("click.dx3rdGrimoireSpellAdd", ".dx3rd-grimoire-spell-add-btn", async (ev) => {
        ev.preventDefault();
        const $row = $(ev.currentTarget).closest(".dx3rd-grimoire-spell-search-row");
        const uuid = String($row.data("uuid") ?? "").trim();
        if (!uuid || !this.isEditable) return;
        const spell = dx3rdGrimoireResolveWorldItem(uuid);
        if (!spell || spell.type !== "spell") return;
        const uuids = foundry.utils.duplicate(this.item.system?.spellUuids ?? []);
        if (uuids.includes(uuid)) return;
        uuids.push(uuid);
        try {
          await this.item.update({ "system.spellUuids": uuids });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          ui.notifications?.error?.(msg);
        }
      });

    $panel
      .off("click.dx3rdGrimoireSpellRemove")
      .on("click.dx3rdGrimoireSpellRemove", ".dx3rd-grimoire-spell-remove-btn", async (ev) => {
        ev.preventDefault();
        const uuid = String($(ev.currentTarget).closest("[data-uuid]").data("uuid") ?? "").trim();
        if (!uuid || !this.isEditable) return;
        const uuids = (this.item.system?.spellUuids ?? []).filter((u) => String(u) !== uuid);
        try {
          await this.item.update({ "system.spellUuids": uuids });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          ui.notifications?.error?.(msg);
        }
      });

    renderResults();
  }
}

window.DX3rdSheets = window.DX3rdSheets || {};
window.DX3rdSheets.DX3rdGrimoireSheet = DX3rdGrimoireSheet;
