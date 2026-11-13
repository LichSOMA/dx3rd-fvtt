/* global game, ui, foundry, $ */

(function () {
  const SYSTEM_ID = "dx3rd-fvtt";
  const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

  function defaultSkillDefinitions() {
    const defs = {
      melee: { name: "DX3rd.melee", base: "body", delete: false },
      evade: { name: "DX3rd.evade", base: "body", delete: false },
      shot: { name: "DX3rd.shot", base: "sense", delete: false },
      perception: { name: "DX3rd.perception", base: "sense", delete: false },
      rc: { name: "DX3rd.rc", base: "mind", delete: false },
      will: { name: "DX3rd.will", base: "mind", delete: false },
      negotiation: { name: "DX3rd.negotiation", base: "social", delete: false },
      procure: { name: "DX3rd.procure", base: "social", delete: false }
    };
    if (game.settings.get(SYSTEM_ID, "crcMode")) {
      defs.cthulhu = { name: "DX3rd.cthulhu", base: "mind", delete: false };
    }
    return defs;
  }

  function getActorSkillNameField(key) {
    const defs = defaultSkillDefinitions();
    if (defs[key]) return defs[key].name;
    const cs = game.settings.get(SYSTEM_ID, "customSkills")?.[key];
    if (typeof cs === "object" && cs?.name != null) return String(cs.name).trim() || key;
    if (typeof cs === "string") return cs.trim() || key;
    return key;
  }

  function getBaseForSkillKey(key) {
    const defs = defaultSkillDefinitions();
    if (defs[key]) return defs[key].base;
    const cs = game.settings.get(SYSTEM_ID, "customSkills")?.[key];
    if (typeof cs === "object" && cs?.base) return cs.base;
    return "body";
  }

  function resolveDisplayLabel(key) {
    const nameField = getActorSkillNameField(key);
    if (String(nameField).startsWith("DX3rd.")) return game.i18n.localize(nameField);
    return nameField;
  }

  /** 액터에 저장된 스킬 행으로부터 알림용 표시 이름 */
  function getDisplayNameForActorSkill(key, sk) {
    const rawName = sk?.name ?? "";
    if (String(rawName).startsWith("DX3rd.")) return game.i18n.localize(rawName);
    if (rawName != null && String(rawName).trim() !== "") return String(rawName).trim();
    return resolveDisplayLabel(key);
  }

  /** 능력치별 룰북 기본 2기능 키 — 추가 다이얼로그 후보에서 제외 */
  function getBuiltinPairKeysForAbility(abilityId) {
    const map = window.DX3rdActorUtils?.DX3RD_ABILITY_SKILLS;
    const row = map?.[abilityId];
    return row ? [...row] : [];
  }

  /**
   * 선택한 Base에 속한 기능 중, 액터에 없고 룰북 기본 2종이 아닌 항목(월드 기능 관리와 동일 키 소스).
   */
  function getAvailableSkillsToAdd(actor, baseId) {
    const keys = window.DX3rdActorUtils.getSkillKeysForAbility(baseId);
    const skills = actor.system?.attributes?.skills ?? {};
    const excludeDefaults = new Set(getBuiltinPairKeysForAbility(baseId));
    const out = [];
    for (const key of keys) {
      if (skills[key]) continue;
      if (excludeDefaults.has(key)) continue;
      out.push({
        key,
        label: resolveDisplayLabel(key),
        base: getBaseForSkillKey(key)
      });
    }
    return out.map((o, i) => ({ ...o, selected: i === 0 }));
  }

  function hasAnySkillAddable(actor) {
    for (const id of ["body", "sense", "mind", "social"]) {
      if (getAvailableSkillsToAdd(actor, id).length > 0) return true;
    }
    return false;
  }

  /**
   * DB에 가까운 skills 맵 복사. `actor.system`(준비된 DataModel)만 duplicate 하면
   * 스키마에 없는 커스텀 스킬 키가 빠져, 삭제 후 객체가 원본과 동일해지는 경우가 있다.
   */
  function getSkillsMapForUpdate(actor) {
    const fromSource = actor._source?.system?.attributes?.skills;
    if (fromSource && typeof fromSource === "object") {
      return foundry.utils.duplicate(fromSource);
    }
    const fromToObject =
      typeof actor.toObject === "function" ? actor.toObject()?.system?.attributes?.skills : undefined;
    if (fromToObject && typeof fromToObject === "object") {
      return foundry.utils.duplicate(fromToObject);
    }
    return foundry.utils.duplicate(actor.system?.attributes?.skills ?? {});
  }

  /**
   * `system.attributes.skills` 갱신 시 깊은 병합으로 삭제 키가 남지 않도록,
   * 이전 맵과 목표 맵을 비교해 ForcedDeletion 또는 레거시 `.-=` 를 넣는다.
   * @see `scripts/sheets/items/item-sheet-works.js` — `mergeWorksSkillsWithForcedDeletions` / `buildWorksSkillsUpdateDiff`
   * @param {object|undefined} previousSkills
   * @param {object} nextSkills
   * @returns {Record<string, unknown>}
   */
  function buildSkillsUpdateRemovingKeys(previousSkills, nextSkills) {
    const prev =
      previousSkills && typeof previousSkills === "object" && !Array.isArray(previousSkills)
        ? previousSkills
        : {};
    const next =
      nextSkills && typeof nextSkills === "object" && !Array.isArray(nextSkills)
        ? foundry.utils.duplicate(nextSkills)
        : {};
    const FD = foundry.data?.operators?.ForcedDeletion;
    if (FD) {
      const out = foundry.utils.duplicate(next);
      for (const k of Object.keys(prev)) {
        if (!Object.prototype.hasOwnProperty.call(next, k)) {
          out[k] = FD.create();
        }
      }
      return { "system.attributes.skills": out };
    }
    /** @type {Record<string, unknown>} */
    const updates = { "system.attributes.skills": next };
    for (const k of Object.keys(prev)) {
      if (!Object.prototype.hasOwnProperty.call(next, k)) {
        updates[`system.attributes.skills.-=${k}`] = null;
      }
    }
    return updates;
  }

  /** 삭제 후에도 키가 남으면 실패 처리 */
  function skillKeyStillPresent(actor, skillKey) {
    const s = actor._source?.system?.attributes?.skills ?? actor.system?.attributes?.skills;
    return s != null && Object.prototype.hasOwnProperty.call(s, skillKey);
  }

  /**
   * 액터의 system.attributes.skills에서 키를 제거한다.
   * 한 번의 `update`로 끝내려면 삭제분에 ForcedDeletion(또는 `.-=`)을 포함한다.
   */
  async function removeSkillKeyFromActor(actor, skillKey) {
    const prev = getSkillsMapForUpdate(actor);
    const keysBefore = Object.keys(prev);
    if (!Object.prototype.hasOwnProperty.call(prev, skillKey) && prev[skillKey] === undefined) {
      console.warn("DX3rd | skill-delete: 키가 직렬화된 skills에 없음 (이름·키 불일치 가능)", { skillKey, keysBefore });
    }

    const next = foundry.utils.duplicate(prev);
    delete next[skillKey];

    await actor.update(buildSkillsUpdateRemovingKeys(prev, next), { diff: false });

    if (skillKeyStillPresent(actor, skillKey)) {
      console.error("DX3rd | skill-delete: 실패 (여전히 키 존재)", {
        skillKey,
        keysAfter: Object.keys(actor._source?.system?.attributes?.skills ?? actor.system?.attributes?.skills ?? {})
      });
      throw new Error(
        game.i18n.format("DX3rd.Error.SkillDeleteNotPersisted", { skill: skillKey })
      );
    }

  }

  class DX3rdSkillDialog extends HandlebarsApplicationMixin(ApplicationV2) {
    /** @inheritDoc */
    static DEFAULT_OPTIONS = {
      id: "dx3rd-fvtt-skill-dialog",
      classes: ["dx3rd-fvtt", "dialog", "skill-dialog"],
      position: { width: 920, height: "auto" },
      window: {
        resizable: true,
        contentClasses: ["standard-form"]
      },
      actions: {}
    };

    /** @inheritDoc */
    static PARTS = {
      content: {
        root: true,
        template: `systems/${SYSTEM_ID}/templates/dialogs/skill-dialog.hbs`
      }
    };

    constructor(options = {}) {
      const mode = options.mode ?? "create";
      const actor = options.document;
      const actorName = actor?.name ?? "";
      let title;
      if (mode === "create") {
        title = game.i18n.format("Dialogs.Skills.WindowTitleCreate", { actor: actorName });
      } else {
        const key = options.skillKey;
        const sk = actor?.system?.attributes?.skills?.[key];
        const skillName = getDisplayNameForActorSkill(key, sk);
        title = game.i18n.format("Dialogs.Skills.WindowTitleEdit", { skill: skillName, actor: actorName });
      }
      super(
        foundry.utils.mergeObject(
          {
            window: { title }
          },
          options
        )
      );
      this.mode = mode;
      this.abilityId = options.abilityId;
      this.skillKey = options.skillKey;
    }

    get actor() {
      return this.options.document;
    }

    /** @override */
    async _prepareContext(options) {
      const base = await super._prepareContext(options);
      const data = await this._buildRenderContext();
      return foundry.utils.mergeObject(base ?? {}, data);
    }

    async _buildRenderContext() {
      const actor = this.actor;
      const isNpc = actor.type === "npc";
      if (this.mode === "create") {
        const abilityId = this.abilityId;
        const skillKeyOptions = getAvailableSkillsToAdd(actor, abilityId);
        const first = skillKeyOptions[0];
        const key = first?.key ?? "";
        const works =
          typeof window.DX3rdActorUtils?.getEmbeddedWorksSkillBonusForKey === "function"
            ? window.DX3rdActorUtils.getEmbeddedWorksSkillBonusForKey(actor, key)
            : 0;
        const point = 0;
        const add = 0;
        const item = 0;
        const value = isNpc ? works + item + add : works + item + point + add;
        return {
          mode: "create",
          isNpc,
          abilityId,
          skillKeyOptions,
          hasOptions: skillKeyOptions.length > 0,
          skill: {
            key,
            name: first?.label ?? "",
            value,
            works,
            item,
            point,
            add,
            base: abilityId
          }
        };
      }

      const key = this.skillKey;
      const sk = foundry.utils.duplicate(actor.system?.attributes?.skills?.[key] ?? {});
      const rawName = sk.name ?? "";
      let nameDisplay = rawName;
      if (String(rawName).startsWith("DX3rd.")) nameDisplay = game.i18n.localize(rawName);

      const baseId = sk.base ?? "body";
      const baseLabelKey =
        baseId === "body"
          ? "DX3rd.Body"
          : baseId === "sense"
            ? "DX3rd.Sense"
            : baseId === "mind"
              ? "DX3rd.Mind"
              : "DX3rd.Social";
      const baseDisplay = game.i18n.localize(baseLabelKey);

      return {
        mode: "edit",
        isNpc,
        skill: {
          ...sk,
          key,
          rawName,
          nameDisplay,
          baseDisplay,
          value: sk.value ?? 0,
          works: sk.works ?? 0,
          item: sk.item ?? 0,
          point: sk.point ?? 0,
          add: sk.add ?? 0,
          base: sk.base ?? "body",
          delete: sk.delete
        }
      };
    }

    /** @override */
    async _onRender(context, options) {
      await super._onRender(context, options);
      const root = this.element;
      if (!root) return;
      const $root = $(root);

      $root.find('button[data-button="cancel"]').off("click.dx3rdFvttSkill").on("click.dx3rdFvttSkill", () => this.close());

      if (this.mode === "create") {
        const actor = this.actor;
        const isNpc = actor.type === "npc";
        const syncDerivedPreview = () => {
          const key = String($root.find("#skill-name-select").val() ?? "").trim();
          const works =
            typeof window.DX3rdActorUtils?.getEmbeddedWorksSkillBonusForKey === "function"
              ? window.DX3rdActorUtils.getEmbeddedWorksSkillBonusForKey(actor, key)
              : 0;
          $root.find("#skill-works").val(works);
          const item = Number.parseInt(String($root.find("#skill-item").val() ?? "0"), 10) || 0;
          const add = Number.parseInt(String($root.find("#skill-add").val() ?? "0"), 10) || 0;
          let value;
          if (isNpc) {
            value = works + item + add;
          } else {
            const point = Number.parseInt(String($root.find("#skill-point").val() ?? "0"), 10) || 0;
            value = works + item + point + add;
          }
          $root.find("#skill-value").val(value);
        };
        const syncKeyFromNameSelect = () => {
          const sel = $root.find("#skill-name-select")[0];
          const key = sel?.value ?? "";
          $root.find("#skill-key").val(key);
        };
        $root.find("#skill-base").off("change.dx3rdFvttSkill").on("change.dx3rdFvttSkill", () => {
          const baseId = String($root.find("#skill-base").val() ?? "body");
          const opts = getAvailableSkillsToAdd(this.actor, baseId);
          const $name = $root.find("#skill-name-select");
          $name.empty();
          for (const o of opts) {
            $name.append(
              $("<option></option>").attr("value", o.key).attr("data-label", o.label).text(o.label)
            );
          }
          syncKeyFromNameSelect();
          syncDerivedPreview();
        });
        $root
          .find("#skill-name-select")
          .off("change.dx3rdFvttSkill")
          .on("change.dx3rdFvttSkill", () => {
            syncKeyFromNameSelect();
            syncDerivedPreview();
          });
        $root
          .find("#skill-add, #skill-item")
          .off("input.dx3rdFvttSkillPreview change.dx3rdFvttSkillPreview")
          .on("input.dx3rdFvttSkillPreview change.dx3rdFvttSkillPreview", syncDerivedPreview);
        if (!isNpc) {
          $root
            .find("#skill-point")
            .off("input.dx3rdFvttSkillPreview change.dx3rdFvttSkillPreview")
            .on("input.dx3rdFvttSkillPreview change.dx3rdFvttSkillPreview", syncDerivedPreview);
        }
        syncKeyFromNameSelect();
        syncDerivedPreview();
        $root.find('button[data-button="create"]').off("click.dx3rdFvttSkill").on("click.dx3rdFvttSkill", () => this._onCreate($root));
      } else {
        const actor = this.actor;
        const isNpc = actor.type === "npc";
        const syncEditPreview = () => {
          const works = Number.parseInt(String($root.find("#skill-works").val() ?? "0"), 10) || 0;
          const item = Number.parseInt(String($root.find("#skill-item").val() ?? "0"), 10) || 0;
          const add = Number.parseInt(String($root.find("#skill-add").val() ?? "0"), 10) || 0;
          let value;
          if (isNpc) {
            value = works + item + add;
          } else {
            const point = Number.parseInt(String($root.find("#skill-point").val() ?? "0"), 10) || 0;
            value = works + item + point + add;
          }
          $root.find("#skill-value").val(value);
        };
        $root
          .find("#skill-add")
          .off("input.dx3rdFvttSkillEditPreview change.dx3rdFvttSkillEditPreview")
          .on("input.dx3rdFvttSkillEditPreview change.dx3rdFvttSkillEditPreview", syncEditPreview);
        if (!isNpc) {
          $root
            .find("#skill-point")
            .off("input.dx3rdFvttSkillEditPreview change.dx3rdFvttSkillEditPreview")
            .on("input.dx3rdFvttSkillEditPreview change.dx3rdFvttSkillEditPreview", syncEditPreview);
        }
        syncEditPreview();

        $root.find('button[data-button="save"]').off("click.dx3rdFvttSkill").on("click.dx3rdFvttSkill", () => this._onSaveEdit($root));
        $root.find(".skill-delete:not(.disabled)").off("click.dx3rdFvttSkill").on("click.dx3rdFvttSkill", () => this._onDeleteSkill());
      }
    }

    async _onCreate($root) {
      const key = String($root.find("#skill-name-select").val() ?? "").trim();
      if (!key) {
        ui.notifications.warn(game.i18n.localize("Dialogs.Skills.SkillSelectKeyRequired"));
        return;
      }
      const defs = defaultSkillDefinitions();
      const def = defs[key];
      const deleteFlag = def ? def.delete : true;
      const nameField = getActorSkillNameField(key);
      const base = String($root.find("#skill-base").val() ?? getBaseForSkillKey(key));

      const actor = this.actor;
      const skills = foundry.utils.duplicate(actor.system?.attributes?.skills ?? {});
      skills[key] = {
        name: nameField,
        point: 0,
        add: 0,
        value: 0,
        works: 0,
        base,
        delete: deleteFlag
      };
      await actor.update({ "system.attributes.skills": skills });
      const addedDisplayName = getDisplayNameForActorSkill(key, skills[key]);
      ui.notifications.info(game.i18n.format("Dialogs.Skills.SkillAddedToActor", { name: addedDisplayName }));
      this.close();
    }

    async _onSaveEdit($root) {
      const key = this.skillKey;
      const add = Number.parseInt(String($root.find("#skill-add").val() ?? "0"), 10) || 0;

      const actor = this.actor;
      const skills = foundry.utils.duplicate(actor.system?.attributes?.skills ?? {});
      if (!skills[key]) return;
      if (actor.type !== "npc") {
        const point = Number.parseInt(String($root.find("#skill-point").val() ?? "0"), 10) || 0;
        skills[key].point = point;
      }
      skills[key].add = add;
      await actor.update({ "system.attributes.skills": skills });
      ui.notifications.info(game.i18n.localize("Dialogs.Skills.SkillDialogSaved"));
      this.close();
    }

    async _onDeleteSkill() {
      const key = this.skillKey;
      const sk = this.actor.system?.attributes?.skills?.[key];
      if (!sk?.delete) return;

      const displayName = getDisplayNameForActorSkill(key, sk);
      const confirmed = await DialogV2.confirm({
        classes: ["dx3rd-fvtt", "dx3rd-system-dialog"],
        window: { title: game.i18n.localize("Dialogs.Skills.SkillDeleteConfirmTitle") },
        content: `<p>${game.i18n.format("Dialogs.Skills.SkillDeleteConfirmContent", { Name: displayName })}</p>`,
        modal: true,
        rejectClose: false,
        yes: { label: game.i18n.localize("Basic.Confirm") },
        no: { label: game.i18n.localize("Basic.Cancel"), default: true }
      });
      if (!confirmed) return;

      const actor = this.actor;
      try {
        await removeSkillKeyFromActor(actor, key);
        ui.notifications.info(game.i18n.format("Dialogs.Skills.SkillDeleted", { name: displayName }));
        this.close();
      } catch (err) {
        console.error("DX3rd | skill-delete", err);
        ui.notifications.error(err?.message ?? String(err));
      }
    }
  }

  function openCreate(actor, abilityId) {
    if (!hasAnySkillAddable(actor)) {
      ui.notifications.warn(game.i18n.localize("Dialogs.Skills.NoSkillsToAdd"));
      return;
    }
    const dlg = new DX3rdSkillDialog({
      document: actor,
      mode: "create",
      abilityId
    });
    void dlg.render({ force: true });
  }

  function openEdit(actor, skillKey) {
    if (!actor.system?.attributes?.skills?.[skillKey]) return;
    const dlg = new DX3rdSkillDialog({
      document: actor,
      mode: "edit",
      skillKey
    });
    void dlg.render({ force: true });
  }

  window.DX3rdSkillDialog = {
    openCreate,
    openEdit,
    DX3rdSkillDialog
  };
})();
