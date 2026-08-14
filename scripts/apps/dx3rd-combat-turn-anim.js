/* global game */

(function () {
  const ROOT_ID = "dx3rd-combat-turn-anim";

  function removeExisting() {
    document.getElementById(ROOT_ID)?.remove();
  }

  /**
   * 메인 프로세스 시작 애니메이션(액터 포트레잇 기반) — 모든 유저 화면 표시용.
   * @param {{ imgSrc?: string, actorName?: string }} options
   */
  function show(options = {}) {
    const imgSrc = String(options.imgSrc ?? "").trim();
    const actorName = String(options.actorName ?? "").trim();
    removeExisting();

    const root = document.createElement("div");
    root.id = ROOT_ID;
    root.className = "dx3rd-turn-anim";

    const frame = document.createElement("div");
    frame.className = "dx3rd-turn-anim__frame";

    const img = document.createElement("img");
    img.className = "dx3rd-turn-anim__img";
    img.alt = actorName;
    img.src = imgSrc || "icons/svg/mystery-man.svg";

    const labelTop = document.createElement("div");
    labelTop.className = "dx3rd-turn-anim__label dx3rd-turn-anim__label--top";
    labelTop.textContent = game?.i18n?.localize?.("DX3rd.Combat.MainProcess") ?? "DX3rd.Combat.MainProcess";

    const labelBottom = document.createElement("div");
    labelBottom.className = "dx3rd-turn-anim__label dx3rd-turn-anim__label--bottom";
    labelBottom.textContent = actorName;

    frame.appendChild(img);
    root.appendChild(frame);
    root.appendChild(labelTop);
    root.appendChild(labelBottom);

    document.body.appendChild(root);

    const SHOW_MS = 1200;
    const FADE_MS = 350;
    window.setTimeout(() => {
      root.classList.add("dx3rd-turn-anim--out");
      window.setTimeout(() => {
        root.remove();
      }, FADE_MS);
    }, SHOW_MS);
  }

  window.DX3rdCombatTurnAnim = { show };
})();

