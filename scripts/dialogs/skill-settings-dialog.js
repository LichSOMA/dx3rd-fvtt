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

  function defaultSkillBasesMap() {
    return {
      melee: "body",
      evade: "body",
      shot: "sense",
      perception: "sense",
      rc: "mind",
      will: "mind",
      negotiation: "social",
      procure: "social",
      cthulhu: "mind"
    };
  }

  /** 커스텀 기능의 능력치별 고정 key 접두와 로컬라이즈 표시명. */
  const CUSTOM_SKILL_GROUPS = Object.freeze({
    body: { keyPrefix: "drive", labelKey: "DX3rd.drive" },
    sense: { keyPrefix: "ars", labelKey: "DX3rd.ars" },
    mind: { keyPrefix: "know", labelKey: "DX3rd.know" },
    social: { keyPrefix: "info", labelKey: "DX3rd.info" }
  });

  function normalizeTextNfkc(value) {
    const raw = String(value ?? "");
    return typeof raw.normalize === "function" ? raw.normalize("NFKC") : raw;
  }

  /**
   * 새 커스텀 기능 key를 능력치별 접두 + 소문자로 정규화한다.
   * 예: body에서 car / Car / CAR / DriveCar / drivecar -> drivecar
   * 이미 접두가 있으면 중복해서 붙이지 않는다.
   */
  function normalizeCustomSkillKey(rawKey, attribute) {
    const group = CUSTOM_SKILL_GROUPS[attribute];
    if (!group) return normalizeTextNfkc(rawKey).trim().replace(/\s+/g, "").toLowerCase();
    const compact = normalizeTextNfkc(rawKey).trim().replace(/\s+/g, "");
    if (!compact) return "";
    const lowered = compact.toLowerCase();
    return lowered.startsWith(group.keyPrefix) ? lowered : `${group.keyPrefix}${lowered}`;
  }

  /**
   * 새 커스텀 기능 이름에 현재 언어의 기능군 표시명을 붙인다.
   * 예: ko/body에서 사륜 -> 운전: 사륜, en/body에서 Car -> Drive: Car.
   * 이미 현재 언어 접두가 붙어 있으면 그대로 둔다.
   */
  function formatCustomSkillName(rawName, attribute) {
    // 표시 이름 자체는 사용자가 입력한 표기를 보존하고, 비교할 때만 NFKC를 사용한다.
    const name = String(rawName ?? "").trim();
    if (!name) return "";
    const group = CUSTOM_SKILL_GROUPS[attribute];
    if (!group) return name;

    const prefixName = game.i18n.localize(group.labelKey);
    const normalizedName = normalizeTextNfkc(name).replace(/\s*[:：]\s*/g, ":").toLowerCase();
    const normalizedPrefix = normalizeTextNfkc(prefixName).trim().toLowerCase();
    if (normalizedName === normalizedPrefix || normalizedName.startsWith(`${normalizedPrefix}:`)) return name;

    const prefix = game.i18n.format("DX3rd.SkillPrefixPlaceholderFormat", { name: prefixName });
    return `${prefix}${name}`;
  }

  /** 대소문자/NFKC 차이만 있는 기존 key도 중복으로 본다. */
  function hasEquivalentSkillKey(skillKey, definitions, customSkills) {
    const target = normalizeTextNfkc(skillKey).trim().toLowerCase();
    if (!target) return false;
    const allKeys = [...Object.keys(definitions || {}), ...Object.keys(customSkills || {})];
    return allKeys.some((key) => normalizeTextNfkc(key).trim().toLowerCase() === target);
  }

  /** 기능 관리 다이얼로그에서 스킬 행의 표시 이름 (입력값 → 설정 → 기본 로컬라이즈) */
  function resolveSkillSettingsDisplayName(skillKey, dialogEl) {
    const form = dialogEl?.querySelector?.("form");
    const input = form?.querySelector(`input[name="skill-name-${skillKey}"]`);
    const fromInput = input?.value?.trim();
    if (fromInput) return fromInput;

    const customSkills = game.settings.get(SYSTEM_ID, "customSkills") || {};
    const defs = defaultSkillDefinitions();
    const cs = customSkills[skillKey];
    if (cs) {
      const raw = typeof cs === "object" ? cs.name : cs;
      if (raw != null && String(raw).trim() !== "") {
        const s = String(raw).trim();
        return s.startsWith("DX3rd.") ? game.i18n.localize(s) : s;
      }
    }
    if (defs[skillKey]?.name) return game.i18n.localize(defs[skillKey].name);
    return skillKey;
  }

  class DX3rdSkillSettingsDialog extends HandlebarsApplicationMixin(ApplicationV2) {
    /** @inheritDoc */
    static DEFAULT_OPTIONS = {
      id: "dx3rd-fvtt-skills-settings-dialog",
      classes: ["dx3rd-fvtt", "dialog", "skills-settings-dialog"],
      position: { width: 1000, height: "auto" },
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
        template: `systems/${SYSTEM_ID}/templates/dialogs/skill-settings-dialog.hbs`
      }
    };

    constructor(options = {}) {
      super(
        foundry.utils.mergeObject(
          {
            window: {
              title: game.i18n.localize("DX3rd.Settings.skilSetting")
            }
          },
          options
        )
      );
    }

    /** @override */
    async _prepareContext(options) {
      const base = await super._prepareContext(options);
      return foundry.utils.mergeObject(base ?? {}, await this._buildRenderContext());
    }

    async _buildRenderContext() {
      const defaultSkills = defaultSkillDefinitions();
      const customSkills = game.settings.get(SYSTEM_ID, "customSkills") || {};

      const prefixLabelKeys = {
        body: "DX3rd.drive",
        sense: "DX3rd.ars",
        mind: "DX3rd.know",
        social: "DX3rd.info"
      };
      const attributeGroups = [
        { key: "body", name: game.i18n.localize("DX3rd.Body") },
        { key: "sense", name: game.i18n.localize("DX3rd.Sense") },
        { key: "mind", name: game.i18n.localize("DX3rd.Mind") },
        { key: "social", name: game.i18n.localize("DX3rd.Social") }
      ];

      const skillsByAttribute = attributeGroups.map((group) => {
        const groupSkills = Object.entries(defaultSkills)
          .filter(([, skill]) => skill.base === group.key)
          .map(([key, skill]) => {
            let displayName;
            if (customSkills[key]) {
              const raw = typeof customSkills[key] === "object" ? customSkills[key].name : customSkills[key];
              displayName = raw != null && String(raw).trim() !== "" ? String(raw).trim() : game.i18n.localize(skill.name);
            } else {
              displayName = game.i18n.localize(skill.name);
            }
            return {
              key,
              name: skill.name,
              localizedName: displayName,
              base: skill.base,
              delete: skill.delete,
              isDefault: true
            };
          });

        Object.entries(customSkills).forEach(([key, data]) => {
          if (!defaultSkills[key] && key !== "cthulhu") {
            const rawName = typeof data === "object" ? data.name : data;
            const skillName = rawName != null && String(rawName).trim() !== "" ? String(rawName).trim() : key;
            const skillBase = typeof data === "object" ? data.base : "body";
            if (skillBase === group.key) {
              groupSkills.push({
                key,
                name: skillName,
                localizedName: skillName,
                base: skillBase,
                delete: true
              });
            }
          }
        });

        const prefixName = game.i18n.localize(prefixLabelKeys[group.key]);
        return {
          attributeKey: group.key,
          attributeName: group.name,
          newSkillNamePlaceholder: game.i18n.format("DX3rd.SkillPrefixPlaceholderFormat", { name: prefixName }),
          skills: groupSkills
        };
      });

      return {
        skillsByAttribute,
        skillNamePlaceholder: game.i18n.localize("DX3rd.SkillNamePlaceholder"),
        crcModeEnabled: game.settings.get(SYSTEM_ID, "crcMode")
      };
    }

    /** @override */
    async _onRender(context, options) {
      await super._onRender(context, options);
      const root = this.element;
      if (!root) return;
      const $root = $(root);

      $root.find("form").off("submit.dx3rdFvttSkillSettings").on("submit.dx3rdFvttSkillSettings", (ev) => ev.preventDefault());
      $root.find(".save-skills").off("click.dx3rdFvttSkillSettings").on("click.dx3rdFvttSkillSettings", (e) => this._onSaveSkills(e));
      $root.find(".add-skill").off("click.dx3rdFvttSkillSettings").on("click.dx3rdFvttSkillSettings", (e) => this._onAddSkill(e));
      $root.find(".delete-skill").off("click.dx3rdFvttSkillSettings").on("click.dx3rdFvttSkillSettings", (e) => this._onDeleteSkill(e));

      // 새 기능 입력은 포커스를 벗어날 때 정규화해 사용자가 실제 저장될 형태를 미리 확인할 수 있게 한다.
      $root.find(".new-skill-key").off("change.dx3rdFvttSkillSettings").on("change.dx3rdFvttSkillSettings", (e) => {
        const $input = $(e.currentTarget);
        const row = $input.closest(".add-skill-row");
        const attribute = row.find(".add-skill").data("attribute");
        $input.val(normalizeCustomSkillKey($input.val(), attribute));
      });
      $root.find(".new-skill-name").off("change.dx3rdFvttSkillSettings").on("change.dx3rdFvttSkillSettings", (e) => {
        const $input = $(e.currentTarget);
        const row = $input.closest(".add-skill-row");
        const attribute = row.find(".add-skill").data("attribute");
        $input.val(formatCustomSkillName($input.val(), attribute));
      });
    }

    getOriginalSkillName(skillKey) {
      const map = {
        melee: "DX3rd.melee",
        evade: "DX3rd.evade",
        shot: "DX3rd.shot",
        perception: "DX3rd.perception",
        rc: "DX3rd.rc",
        will: "DX3rd.will",
        negotiation: "DX3rd.negotiation",
        procure: "DX3rd.procure",
        cthulhu: "DX3rd.cthulhu"
      };
      const k = map[skillKey];
      return k ? game.i18n.localize(k) : null;
    }

    /**
     * ApplicationV2에서 루트가 `<form>`이면 `element.querySelector("form")`은 자손만 찾아 null이 된다.
     * 그 경우 저장 버튼이 조용히 무시되므로, 폼 요소 자신·shadowRoot까지 포함해 탐색한다.
     * @returns {{ root: HTMLElement, inputs: NodeListOf<HTMLInputElement> } | null}
     */
    _getSkillSettingsNameInputs() {
      const raw = this.element?.jquery ? this.element[0] : this.element;
      if (!raw) return null;
      const shell = raw.shadowRoot ?? raw;
      const form =
        (shell.matches?.("form") ? shell : null) ??
        shell.querySelector?.("form.skills-settings-form") ??
        shell.querySelector?.("form");
      const scope = form ?? shell;
      const inputs = scope.querySelectorAll("input[name^='skill-name-']");
      return { root: scope, inputs };
    }

    async _onSaveSkills(event) {
      event.preventDefault();
      const defaultSkillBases = defaultSkillBasesMap();
      const defaultSkills = defaultSkillDefinitions();
      const picked = this._getSkillSettingsNameInputs();
      if (!picked?.inputs?.length) {
        ui.notifications?.warn?.(game.i18n.localize("DX3rd.SkillSettingsSaveNoInputs"));
        return;
      }

      const customSkills = foundry.utils.deepClone(game.settings.get(SYSTEM_ID, "customSkills") || {});
      const inputs = picked.inputs;

      for (const input of inputs) {
        const nameAttr = input.getAttribute("name") || "";
        if (!nameAttr.startsWith("skill-name-")) continue;
        const skillKey = nameAttr.replace(/^skill-name-/, "");
        const trimmedValue = String(input.value ?? "").trim();
        const originalName = this.getOriginalSkillName(skillKey);

        if (originalName) {
          if (!trimmedValue) {
            delete customSkills[skillKey];
            continue;
          }
          if (trimmedValue === originalName) {
            delete customSkills[skillKey];
          } else {
            const skillBase = defaultSkillBases[skillKey] || "mind";
            customSkills[skillKey] = { name: trimmedValue, base: skillBase };
          }
        } else {
          if (!trimmedValue) {
            delete customSkills[skillKey];
            continue;
          }
          const prev = customSkills[skillKey];
          const base =
            typeof prev === "object" && prev?.base ? prev.base : defaultSkillBases[skillKey] || "body";
          customSkills[skillKey] = { name: trimmedValue, base };
        }
      }

      try {
        await game.settings.set(SYSTEM_ID, "customSkills", customSkills);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        ui.notifications?.error?.(msg);
        return;
      }

      const defaultSkillKeys = Object.keys(defaultSkills);
      let updatedActorCount = 0;

      for (const actor of game.actors.filter((a) => a.type === "character")) {
        const updates = {};
        let hasUpdates = false;

        for (const skillKey of defaultSkillKeys) {
          const actorSkill = actor.system?.attributes?.skills?.[skillKey];
          if (actorSkill) {
            if (actorSkill.point === undefined) {
              updates[`system.attributes.skills.${skillKey}.point`] = 0;
              hasUpdates = true;
            }
            if (actorSkill.works === undefined) {
              updates[`system.attributes.skills.${skillKey}.works`] = 0;
              hasUpdates = true;
            }
            if (actorSkill.value === undefined) {
              updates[`system.attributes.skills.${skillKey}.value`] = 0;
              hasUpdates = true;
            }
            if (actorSkill.add === undefined) {
              updates[`system.attributes.skills.${skillKey}.add`] = 0;
              hasUpdates = true;
            }
            if (actorSkill.base === undefined) {
              updates[`system.attributes.skills.${skillKey}.base`] = defaultSkillBases[skillKey] || "mind";
              hasUpdates = true;
            }
            if (actorSkill.delete === undefined) {
              updates[`system.attributes.skills.${skillKey}.delete`] = false;
              hasUpdates = true;
            }
          }
        }

        if (hasUpdates) {
          await actor.update(updates);
          updatedActorCount++;
        }
      }

      ui.notifications.info(game.i18n.format("DX3rd.SkillSettingsSaveInfo", { count: updatedActorCount }));
      this.close();
    }

    async _onAddSkill(event) {
      const button = $(event.currentTarget);
      const attribute = button.data("attribute");
      const row = button.closest(".add-skill-row");
      const skillKey = normalizeCustomSkillKey(row.find(".new-skill-key").val(), attribute);
      const skillName = formatCustomSkillName(row.find(".new-skill-name").val(), attribute);

      // 클릭 시에도 한 번 더 정규화하여 change 이벤트를 거치지 않은 입력을 안전하게 처리한다.
      row.find(".new-skill-key").val(skillKey);
      row.find(".new-skill-name").val(skillName);

      if (!skillName) {
        ui.notifications.warn(game.i18n.localize("DX3rd.SkillNameRequired"));
        return;
      }
      const groupPrefix = CUSTOM_SKILL_GROUPS[attribute]?.keyPrefix ?? "";
      if (!skillKey || skillKey === groupPrefix) {
        ui.notifications.warn(game.i18n.localize("DX3rd.SkillKeyRequired"));
        return;
      }

      const customSkills = foundry.utils.deepClone(game.settings.get(SYSTEM_ID, "customSkills") || {});
      const defs = defaultSkillDefinitions();
      if (hasEquivalentSkillKey(skillKey, defs, customSkills)) {
        ui.notifications.warn(game.i18n.format("DX3rd.SkillKeyDuplicate", { key: skillKey }));
        return;
      }

      customSkills[skillKey] = { name: skillName, base: attribute };
      await game.settings.set(SYSTEM_ID, "customSkills", customSkills);

      void this.render({ force: true });
      ui.notifications.info(game.i18n.format("DX3rd.SkillAdded", { name: skillName, key: skillKey }));
    }

    async _onDeleteSkill(event) {
      const button = $(event.currentTarget);
      if (button.hasClass("disabled")) return;

      const skillKey = button.data("skill-key");
      if (!skillKey) return;

      const defs = defaultSkillDefinitions();
      if (defs[skillKey] && defs[skillKey].delete === false) return;

      const displayName = resolveSkillSettingsDisplayName(skillKey, this.element);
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

      const customSkills = foundry.utils.deepClone(game.settings.get(SYSTEM_ID, "customSkills") || {});
      delete customSkills[skillKey];
      await game.settings.set(SYSTEM_ID, "customSkills", customSkills);

      void this.render({ force: true });
      ui.notifications.info(game.i18n.format("Dialogs.Skills.SkillDeleted", { name: displayName }));
    }
  }

  window.DX3rdSkillSettingsDialog = DX3rdSkillSettingsDialog;
})();
