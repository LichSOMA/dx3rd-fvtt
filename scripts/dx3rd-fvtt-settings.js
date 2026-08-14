/* global Hooks, game, ui, foundry, CONFIG */

const DX3RD_SETTINGS_SYSTEM_ID = "dx3rd-fvtt";
const DX3RD_ACTION_HUD_WEBFONT_SETTING = "actionHudWebfontCSS";
const DX3RD_ACTION_UI_WEBFONT_SETTING = "actionUiWebfontCSS";

function stripDx3rdWebfontComments(cssText) {
  return String(cssText ?? "").replace(/\/\*[\s\S]*?\*\//g, " ");
}

function extractDx3rdPreferredWebfontBlock(cssText) {
  const css = stripDx3rdWebfontComments(cssText);
  const marker = css.match(/\.(?:lichsoma-webfont-settings|dx3rd-webfont-settings)\s*\{([\s\S]*?)\}/i);
  return marker?.[1] || "";
}

function extractDx3rdWebfontDeclaration(cssText, propertyName) {
  const css = stripDx3rdWebfontComments(cssText);
  const escaped = String(propertyName).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`${escaped}\\s*:\\s*([^;}{]+)`, "i");
  const preferred = extractDx3rdPreferredWebfontBlock(css);
  const match = (preferred && preferred.match(pattern)) || css.match(pattern);
  return String(match?.[1] ?? "").replace(/\s*!important\s*$/i, "").trim();
}

function normalizeDx3rdWebfontFamily(value) {
  let text = String(value ?? "").split(",")[0]?.trim() ?? "";
  while (text.length >= 2) {
    const first = text[0];
    const last = text[text.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) text = text.slice(1, -1).trim();
    else break;
  }
  return text;
}

function quoteDx3rdWebfontFamily(value) {
  const family = normalizeDx3rdWebfontFamily(value);
  return family ? `"${family.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"` : "";
}

function normalizeDx3rdWebfontWeight(value) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  if (/^(?:normal|bold|bolder|lighter)$/i.test(text)) return text.toLowerCase();
  if (/^var\(.+\)$/i.test(text)) return text;
  if (/^\d{1,4}$/.test(text)) {
    const numeric = Number(text);
    return numeric >= 1 && numeric <= 1000 ? String(numeric) : "";
  }
  return "";
}

function normalizeDx3rdWebfontStyle(value) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  if (/^(?:normal|italic)$/i.test(text)) return text.toLowerCase();
  if (/^oblique(?:\s+-?(?:\d+(?:\.\d+)?|\.\d+)(?:deg|grad|rad|turn))?$/i.test(text)) return text;
  if (/^var\(.+\)$/i.test(text)) return text;
  return "";
}

function normalizeDx3rdWebfontVariationSettings(value) {
  const text = String(value ?? "").trim();
  if (!text || /[{};]/.test(text)) return "";
  return text;
}

function extractDx3rdWebfontPresentation(cssText) {
  return {
    family: normalizeDx3rdWebfontFamily(extractDx3rdWebfontDeclaration(cssText, "font-family")),
    weight: normalizeDx3rdWebfontWeight(extractDx3rdWebfontDeclaration(cssText, "font-weight")),
    style: normalizeDx3rdWebfontStyle(extractDx3rdWebfontDeclaration(cssText, "font-style")),
    variationSettings: normalizeDx3rdWebfontVariationSettings(
      extractDx3rdWebfontDeclaration(cssText, "font-variation-settings")
    )
  };
}

function buildDx3rdWebfontPresentationCSS(kind, profile) {
  const declarations = [];
  if (profile?.family) declarations.push(`font-family: ${quoteDx3rdWebfontFamily(profile.family)} !important;`);
  if (profile?.weight) declarations.push(`font-weight: ${profile.weight} !important;`);
  if (profile?.style) declarations.push(`font-style: ${profile.style} !important;`);
  if (profile?.variationSettings) declarations.push(`font-variation-settings: ${profile.variationSettings} !important;`);
  if (!declarations.length) return "";

  const textNodes = ":where(a, button, input, select, option, textarea, label, legend, span, div, p, small, strong, em, h1, h2, h3, h4, h5, h6)";
  const roots = kind === "hud"
    ? ["#dx3rd-player-hud", "#dx3rd-enemy-hud"]
    : ["#dx3rd-action-ui-side-control", ".dx3rd-action-ui-window"];
  const selectors = roots.flatMap((root) => [root, `${root} ${textNodes}`]);
  return `${selectors.join(",\n")} {\n  ${declarations.join("\n  ")}\n}`;
}

function applyDx3rdWebfontCSS(kind, cssText = null) {
  try {
    const isHud = kind === "hud";
    const settingKey = isHud ? DX3RD_ACTION_HUD_WEBFONT_SETTING : DX3RD_ACTION_UI_WEBFONT_SETTING;
    const styleId = isHud ? "dx3rd-action-hud-webfont-css" : "dx3rd-action-ui-webfont-css";
    const variableName = isHud ? "--dx3rd-font-hud" : "--dx3rd-font-ui";
    const css = String(cssText ?? game.settings.get(DX3RD_SETTINGS_SYSTEM_ID, settingKey) ?? "").trim();
    const profile = extractDx3rdWebfontPresentation(css);
    let style = document.getElementById(styleId);
    if (!style) {
      style = document.createElement("style");
      style.id = styleId;
      document.head.appendChild(style);
    }
    const presentation = buildDx3rdWebfontPresentationCSS(kind, profile);
    style.textContent = [css, presentation].filter(Boolean).join("\n\n");

    const root = document.documentElement;
    if (profile.family) root?.style.setProperty(variableName, quoteDx3rdWebfontFamily(profile.family));
    else root?.style.removeProperty(variableName);

    if (profile.family && document.fonts?.load) {
      const weight = profile.weight || "400";
      void document.fonts.load(`${weight} 16px ${quoteDx3rdWebfontFamily(profile.family)}`).catch(() => {});
    }
  } catch (error) {
    console.error(`DX3rd | Failed to apply ${kind} webfont CSS`, error);
  }
}

class DX3rdWebfontCSSEditor extends foundry.applications.api.ApplicationV2 {
  static settingKey = "";
  static titleKey = "";
  static savedKey = "";
  static kind = "hud";

  static DEFAULT_OPTIONS = {
    id: "dx3rd-webfont-css-editor",
    classes: ["dx3rd-webfont-css-editor"],
    tag: "div",
    window: {
      frame: true,
      positioned: true,
      resizable: true,
      minimizable: false
    },
    position: { width: 800, height: 600 }
  };

  editor = null;
  _resizeObserver = null;

  get title() {
    return game.i18n.localize(this.constructor.titleKey);
  }

  async _prepareContext(_options) {
    return {
      css: game.settings.get(DX3RD_SETTINGS_SYSTEM_ID, this.constructor.settingKey) || "",
      label: game.i18n.localize("DX3rd.Settings.webfontCSSCodeLabel"),
      save: game.i18n.localize("Basic.Save"),
      cancel: game.i18n.localize("Basic.Cancel")
    };
  }

  async _renderHTML(context, _options) {
    const form = document.createElement("form");
    form.classList.add("dx3rd-webfont-css-editor__form");
    form.innerHTML = `
      <div class="dx3rd-webfont-css-editor__main">
        <label>${context.label}</label>
        <textarea name="css" rows="20" spellcheck="false"></textarea>
      </div>
      <div class="dx3rd-webfont-css-editor__actions">
        <button type="button" class="save-css"><i class="fa-solid fa-floppy-disk"></i> ${context.save}</button>
        <button type="button" class="cancel-css"><i class="fa-solid fa-xmark"></i> ${context.cancel}</button>
      </div>
    `;
    const textarea = form.querySelector('textarea[name="css"]');
    if (textarea) textarea.value = context.css ?? "";
    return form;
  }

  _replaceHTML(result, content, _options) {
    content.replaceChildren(result);
  }

  async _onFirstRender(_context, _options) {
    const form = this.element.querySelector("form.dx3rd-webfont-css-editor__form");
    const textarea = form?.querySelector('textarea[name="css"]');
    if (!form || !textarea) return;

    const CodeMirrorClass = window.CodeMirror || CONFIG.CM?.CodeMirror;
    if (CodeMirrorClass) {
      const editor = CodeMirrorClass.fromTextArea(textarea, {
        mode: "css",
        theme: "foundry",
        lineNumbers: true,
        indentUnit: 2,
        tabSize: 2,
        lineWrapping: true,
        autofocus: true,
        extraKeys: {
          "Ctrl-S": () => void this._onSave(),
          "Cmd-S": () => void this._onSave()
        }
      });
      this.editor = editor;
      this._resizeObserver = new ResizeObserver(() => setTimeout(() => editor.refresh(), 100));
      this._resizeObserver.observe(this.element);
    }

    form.querySelector(".save-css")?.addEventListener("click", (event) => {
      event.preventDefault();
      void this._onSave();
    });
    form.querySelector(".cancel-css")?.addEventListener("click", (event) => {
      event.preventDefault();
      void this.close();
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void this._onSave();
    });
  }

  async _onClose(_options) {
    this._resizeObserver?.disconnect();
    this._resizeObserver = null;
    if (this.editor) {
      try { this.editor.toTextArea(); } catch (_error) { /* no-op */ }
      this.editor = null;
    }
  }

  async _onSave() {
    try {
      const css = this.editor?.getValue?.()
        ?? this.element.querySelector('textarea[name="css"]')?.value
        ?? "";
      await game.settings.set(DX3RD_SETTINGS_SYSTEM_ID, this.constructor.settingKey, css);
      applyDx3rdWebfontCSS(this.constructor.kind, css);
      ui.notifications.info(game.i18n.localize(this.constructor.savedKey));
      await this.close();
    } catch (error) {
      console.error("DX3rd | Webfont CSS save failed", error);
      ui.notifications.error(game.i18n.localize("DX3rd.Settings.webfontCSSSaveFailed"));
    }
  }
}

class DX3rdActionHudWebfontCSSEditor extends DX3rdWebfontCSSEditor {
  static settingKey = DX3RD_ACTION_HUD_WEBFONT_SETTING;
  static titleKey = "DX3rd.Settings.actionHudWebfontCSS";
  static savedKey = "DX3rd.Settings.actionHudWebfontCSSSaved";
  static kind = "hud";
  static DEFAULT_OPTIONS = foundry.utils.mergeObject(super.DEFAULT_OPTIONS, {
    id: "dx3rd-action-hud-webfont-css-editor",
    window: { title: "DX3rd.Settings.actionHudWebfontCSS" }
  }, { inplace: false });
}

class DX3rdActionUiWebfontCSSEditor extends DX3rdWebfontCSSEditor {
  static settingKey = DX3RD_ACTION_UI_WEBFONT_SETTING;
  static titleKey = "DX3rd.Settings.actionUiWebfontCSS";
  static savedKey = "DX3rd.Settings.actionUiWebfontCSSSaved";
  static kind = "ui";
  static DEFAULT_OPTIONS = foundry.utils.mergeObject(super.DEFAULT_OPTIONS, {
    id: "dx3rd-action-ui-webfont-css-editor",
    window: { title: "DX3rd.Settings.actionUiWebfontCSS" }
  }, { inplace: false });
}

Hooks.once("init", () => {
  game.settings.register(DX3RD_SETTINGS_SYSTEM_ID, "customSkills", {
    name: "DX3rd.CustomSkills",
    scope: "world",
    config: false,
    type: Object,
    default: {},
    restricted: true
  });

  // 장면 관리(장면 열기): 이번 세션의 지난 장면 기록(새로고침에도 유지)
  // - UI에서 "세션 종료"를 누르기 전까지 유지되도록 world scope에 저장한다.
  game.settings.register(DX3RD_SETTINGS_SYSTEM_ID, "openSceneHistory", {
    scope: "world",
    config: false,
    type: Object,
    default: [],
    restricted: true
  });

  game.settings.registerMenu(DX3RD_SETTINGS_SYSTEM_ID, "skillSettingsMenu", {
    name: "DX3rd.Settings.skilSetting",
    label: "DX3rd.Settings.skilSetting",
    hint: "DX3rd.Settings.skilSettingHint",
    icon: "fas fa-tasks",
    type: window.DX3rdSkillSettingsDialog,
    restricted: true
  });

  game.settings.register(DX3RD_SETTINGS_SYSTEM_ID, "defaultEncroachmentRule", {
    name: "DX3rd.Settings.encroachmentRuleSetting",
    hint: "DX3rd.Settings.encroachmentRuleSettingHint",
    scope: "world",
    config: true,
    type: String,
    choices: {
      "-": "DX3rd.EncroachmentCore",
      ea: "DX3rd.EncroachmentEA",
      origin: "DX3rd.EncroachmentOrigin"
    },
    default: "-",
    requiresReload: true,
    restricted: true
  });

  game.settings.register(DX3RD_SETTINGS_SYSTEM_ID, "crcMode", {
    name: "DX3rd.Settings.crcMode",
    hint: "DX3rd.Settings.crcModeHint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
    requiresReload: true,
    restricted: true
  });

  game.settings.register(DX3RD_SETTINGS_SYSTEM_ID, "crcEncroachOption", {
    name: "DX3rd.Settings.crcEncroachOption",
    hint: "DX3rd.Settings.crcEncroachOptionHint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
    requiresReload: true,
    restricted: true
  });

  game.settings.register(DX3RD_SETTINGS_SYSTEM_ID, "defaultCritical", {
    name: "DX3rd.Settings.DefaultCritValue",
    hint: "DX3rd.Settings.DefaultCritValueHint",
    scope: "world",
    config: true,
    type: Number,
    choices: {
      10: "10",
      11: "11"
    },
    default: 10,
    requiresReload: true,
    restricted: true
  });

  game.settings.register(DX3RD_SETTINGS_SYSTEM_ID, "simplifiedDistance", {
    name: "DX3rd.Settings.SimplifiedDistanceOption",
    hint: "DX3rd.Settings.SimplifiedDistanceOptionHint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
    requiresReload: true,
    restricted: true
  });

  game.settings.register(DX3RD_SETTINGS_SYSTEM_ID, "vehicleOption", {
    name: "DX3rd.Settings.VehicleOption",
    hint: "DX3rd.Settings.VehicleOptionHint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
    requiresReload: true,
    restricted: true
  });

  game.settings.register(DX3RD_SETTINGS_SYSTEM_ID, "urgeOption", {
    name: "DX3rd.Settings.UrgeOption",
    hint: "DX3rd.Settings.UrgeOptionHint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
    requiresReload: true,
    restricted: true
  });

  game.settings.register(DX3RD_SETTINGS_SYSTEM_ID, "ColorLoisOption", {
    name: "DX3rd.Settings.ColorLoisOption",
    hint: "DX3rd.Settings.ColorLoisOptionHint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
    requiresReload: true,
    restricted: true,
    onChange: (value) => {
      if (value !== false) return;
      const fn = window.DX3rdItemUtils?.resetLoisColorsWhenColorRuleDisabled;
      if (typeof fn === "function") void fn();
    }
  });

  game.settings.register(DX3RD_SETTINGS_SYSTEM_ID, "ItemToChatWithIcon", {
    name: "DX3rd.Settings.ItemToChatWithIcon",
    hint: "DX3rd.Settings.ItemToChatWithIconHint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
    requiresReload: true,
    restricted: true
  });

  game.settings.register(DX3RD_SETTINGS_SYSTEM_ID, "combatCarouselEnabled", {
    name: "DX3rd.Settings.combatCarouselEnabled",
    hint: "DX3rd.Settings.combatCarouselEnabledHint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
    requiresReload: false,
    restricted: true,
    onChange: () => {
      if (typeof window.DX3rdCombatCarousel?.scheduleRender === "function") {
        window.DX3rdCombatCarousel.scheduleRender();
      }
    }
  });

  game.settings.register(DX3RD_SETTINGS_SYSTEM_ID, "combatCarouselSlotCount", {
    name: "DX3rd.Settings.combatCarouselSlotCount",
    hint: "DX3rd.Settings.combatCarouselSlotCountHint",
    scope: "world",
    config: true,
    type: Number,
    choices: {
      5: "DX3rd.Settings.combatCarouselSlotCount5",
      7: "DX3rd.Settings.combatCarouselSlotCount7"
    },
    default: 5,
    requiresReload: false,
    restricted: true,
    onChange: () => {
      if (typeof window.DX3rdCombatCarousel?.scheduleRender === "function") {
        window.DX3rdCombatCarousel.scheduleRender();
      }
    }
  });

  game.settings.register(DX3RD_SETTINGS_SYSTEM_ID, "actionHudAutoOpenOnReady", {
    name: "DX3rd.Settings.actionHudAutoOpenOnReady",
    hint: "DX3rd.Settings.actionHudAutoOpenOnReadyHint",
    scope: "client",
    config: true,
    type: Boolean,
    default: false,
    requiresReload: false
  });

  game.settings.register(DX3RD_SETTINGS_SYSTEM_ID, "actionHudAutoOpenOnCombatStart", {
    name: "DX3rd.Settings.actionHudAutoOpenOnCombatStart",
    hint: "DX3rd.Settings.actionHudAutoOpenOnCombatStartHint",
    scope: "client",
    config: true,
    type: Boolean,
    default: false,
    requiresReload: false
  });

  game.settings.register(DX3RD_SETTINGS_SYSTEM_ID, "actionHudAutoCloseOnCombatEnd", {
    name: "DX3rd.Settings.actionHudAutoCloseOnCombatEnd",
    hint: "DX3rd.Settings.actionHudAutoCloseOnCombatEndHint",
    scope: "client",
    config: true,
    type: Boolean,
    default: false,
    requiresReload: false
  });

  game.settings.registerMenu(DX3RD_SETTINGS_SYSTEM_ID, "actionHudWebfontCSSMenu", {
    name: "DX3rd.Settings.actionHudWebfontCSS",
    label: "DX3rd.Settings.actionHudWebfontCSSEdit",
    hint: "DX3rd.Settings.actionHudWebfontCSSHint",
    icon: "fa-solid fa-font",
    type: DX3rdActionHudWebfontCSSEditor,
    restricted: true
  });

  game.settings.register(DX3RD_SETTINGS_SYSTEM_ID, DX3RD_ACTION_HUD_WEBFONT_SETTING, {
    name: "DX3rd.Settings.actionHudWebfontCSS",
    hint: "DX3rd.Settings.actionHudWebfontCSSHint",
    scope: "world",
    config: false,
    type: String,
    default: "",
    requiresReload: false,
    restricted: true,
    onChange: (value) => applyDx3rdWebfontCSS("hud", value)
  });

  game.settings.registerMenu(DX3RD_SETTINGS_SYSTEM_ID, "actionUiWebfontCSSMenu", {
    name: "DX3rd.Settings.actionUiWebfontCSS",
    label: "DX3rd.Settings.actionUiWebfontCSSEdit",
    hint: "DX3rd.Settings.actionUiWebfontCSSHint",
    icon: "fa-solid fa-font",
    type: DX3rdActionUiWebfontCSSEditor,
    restricted: true
  });

  game.settings.register(DX3RD_SETTINGS_SYSTEM_ID, DX3RD_ACTION_UI_WEBFONT_SETTING, {
    name: "DX3rd.Settings.actionUiWebfontCSS",
    hint: "DX3rd.Settings.actionUiWebfontCSSHint",
    scope: "world",
    config: false,
    type: String,
    default: "",
    requiresReload: false,
    restricted: true,
    onChange: (value) => applyDx3rdWebfontCSS("ui", value)
  });

  game.settings.register(DX3RD_SETTINGS_SYSTEM_ID, "actionUiSoundsEnabled", {
    name: "DX3rd.Settings.actionUiSoundsEnabled",
    hint: "DX3rd.Settings.actionUiSoundsEnabledHint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true,
    requiresReload: false
  });

  game.settings.register(DX3RD_SETTINGS_SYSTEM_ID, "sublimationCutInEnabled", {
    name: "DX3rd.Settings.sublimationCutInEnabled",
    hint: "DX3rd.Settings.sublimationCutInEnabledHint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
    requiresReload: false,
    restricted: true
  });

  game.settings.register(DX3RD_SETTINGS_SYSTEM_ID, "sublimationCutInSound", {
    name: "DX3rd.Settings.sublimationCutInSound",
    hint: "DX3rd.Settings.sublimationCutInSoundHint",
    scope: "world",
    config: true,
    type: String,
    filePicker: "audio",
    default: "",
    requiresReload: false,
    restricted: true
  });

  game.settings.register(DX3RD_SETTINGS_SYSTEM_ID, "sublimationCutInSoundVolume", {
    name: "DX3rd.Settings.sublimationCutInSoundVolume",
    hint: "DX3rd.Settings.sublimationCutInSoundVolumeHint",
    scope: "world",
    config: true,
    type: Number,
    default: 0.8,
    range: { min: 0, max: 1, step: 0.05 },
    requiresReload: false,
    restricted: true
  });

});

Hooks.once("ready", () => {
  applyDx3rdWebfontCSS("hud");
  applyDx3rdWebfontCSS("ui");
});
