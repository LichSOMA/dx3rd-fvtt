/* Theme only DX3rd-owned windows; shared applications keep their own styles. */
(() => {
  const THEMES = Object.freeze({
    "dark-simple": "DX3rd.Settings.systemThemeDark",
    "simple-light": "DX3rd.Settings.systemThemeLight",
    "retro-terminal": "DX3rd.Settings.systemThemeTerminal",
    "terminal-red": "DX3rd.Settings.systemThemeTerminalRed"
  });
  const ROOTS = ':is(.application.dx3rd-fvtt, .window-app.dx3rd-fvtt, .dx3rd-system-window)';
  function apply(theme = null) {
    const value = theme ?? game.settings.get("dx3rd-fvtt", "systemTheme");
    if (document.body) document.body.dataset.dx3rdSystemTheme = Object.hasOwn(THEMES, value) ? value : "dark-simple";
  }
  function orderSettings(app, html) {
    const supplied = html ?? app?.element;
    const root = supplied?.jquery ? supplied[0] : supplied;
    if (!root?.querySelector) return;
    const anchor = root.querySelector('[data-key="dx3rd-fvtt.actionHudWebfontCSSMenu"]')?.closest('.form-group')
      ?? root.querySelector('[data-action="actionHudWebfontCSSMenu"]')?.closest('.form-group')
      ?? root.querySelector('[data-key="dx3rd-fvtt.actionUiWebfontCSSMenu"]')?.closest('.form-group')
      ?? root.querySelector('[data-action="actionUiWebfontCSSMenu"]')?.closest('.form-group');
    const theme = root.querySelector('[name="dx3rd-fvtt.systemTheme"]')?.closest('.form-group');
    const font = root.querySelector('[data-key="dx3rd-fvtt.systemWebfontCSSMenu"]')?.closest('.form-group')
      ?? root.querySelector('[data-action="systemWebfontCSSMenu"]')?.closest('.form-group');
    const cardFont = root.querySelector('[data-key="dx3rd-fvtt.chatCardWebfontCSSMenu"]')?.closest('.form-group')
      ?? root.querySelector('[data-action="chatCardWebfontCSSMenu"]')?.closest('.form-group');
    if (anchor && theme && theme.parentElement === anchor.parentElement) {
      anchor.before(theme);
      if (font?.parentElement === anchor.parentElement) theme.after(font);
      if (cardFont?.parentElement === anchor.parentElement) {
        (font?.parentElement === anchor.parentElement ? font : theme).after(cardFont);
      }
    }
  }
  window.DX3rdSystemAppearance = Object.freeze({ THEMES, ROOTS, apply, orderSettings });
  Hooks.once("ready", () => apply());
  Hooks.on("renderSettingsConfig", orderSettings);
})();
