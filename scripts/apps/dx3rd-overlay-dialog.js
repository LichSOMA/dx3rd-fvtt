/* global foundry, game */

(function () {
  const SYSTEM_ID = "dx3rd-fvtt";
  const NO_CLOSE = Symbol("DX3rdOverlayDialog.NO_CLOSE");

  function removeExisting(id) {
    if (!id) return;
    document.getElementById(id)?.remove();
  }

  function esc(s) {
    return foundry.utils.escapeHTML(String(s ?? ""));
  }

  /**
   * DX3rd-Overlay-Dialog
   * - Foundry DialogV2 대신 DOM 오버레이로 간단 선택 UI 제공
   * - 드래그/리사이즈 없음, 폭 고정(기본 320px)
   */
  async function wait(options = {}) {
    const id = String(options.id ?? "dx3rd-overlay-dialog").trim() || "dx3rd-overlay-dialog";
    const title = String(options.title ?? "").trim();
    const content = String(options.content ?? "");
    const width = Math.max(200, Math.trunc(Number(options.width ?? 320) || 320));
    const closeOnEsc = options.closeOnEsc === true;
    const buttons = Array.isArray(options.buttons) ? options.buttons : [];
    const buttonsInBodySelector = String(options.buttonsInBodySelector ?? "").trim();
    const onRender = typeof options.onRender === "function" ? options.onRender : null;

    removeExisting(id);

    return await new Promise((resolve) => {
      const root = document.createElement("div");
      root.id = id;
      root.className = "dx3rd-overlay-dialog dx3rd-system-window";
      root.setAttribute("data-system", SYSTEM_ID);

      const panel = document.createElement("div");
      panel.className = "dx3rd-overlay-dialog__panel";
      panel.style.width = `${width}px`;

      const head = document.createElement("div");
      head.className = "dx3rd-overlay-dialog__head";

      const headTitle = document.createElement("div");
      headTitle.className = "dx3rd-overlay-dialog__title";
      headTitle.textContent = title;

      const headClose = document.createElement("button");
      headClose.type = "button";
      headClose.className = "dx3rd-overlay-dialog__close";
      headClose.setAttribute("aria-label", "Close");
      headClose.innerHTML = `<i class="fas fa-xmark" aria-hidden="true"></i>`;

      head.appendChild(headTitle);
      head.appendChild(headClose);

      const hasBody = Boolean(String(content ?? "").trim());
      const body = hasBody ? document.createElement("div") : null;
      if (body) {
        body.className = "dx3rd-overlay-dialog__body";
        body.innerHTML = content;
      }

      const foot = document.createElement("div");
      foot.className = "dx3rd-overlay-dialog__buttons";

      /** @type {Function[]} */
      const cleanupFns = [];

      const cleanup = (result) => {
        document.removeEventListener("keydown", onKeyDown, true);
        for (const fn of cleanupFns) {
          try {
            fn();
          } catch (_e) {
            // ignore
          }
        }
        root.remove();
        resolve(result);
      };

      const onKeyDown = (ev) => {
        if (!closeOnEsc) return;
        if (ev.key === "Escape") {
          ev.preventDefault();
          cleanup(null);
        }
      };

      for (const b of buttons) {
        if (b?.divider === true || b?.kind === "divider") {
          const hr = document.createElement("div");
          hr.className = "dx3rd-overlay-dialog__divider";
          foot.appendChild(hr);
          continue;
        }
        const label = String(b?.label ?? "").trim();
        if (!label) continue;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "dx3rd-overlay-dialog__button";
        btn.textContent = label;
        btn.addEventListener("click", async () => {
          try {
            const v = typeof b?.callback === "function" ? await b.callback() : b?.value;
            if (v === NO_CLOSE) return;
            cleanup(v === undefined ? null : v);
          } catch (_e) {
            cleanup(null);
          }
        });
        foot.appendChild(btn);
      }

      headClose.addEventListener("click", () => cleanup(null));

      panel.appendChild(head);
      if (body) panel.appendChild(body);
      if (body && buttonsInBodySelector) {
        const slot = body.querySelector(buttonsInBodySelector);
        if (slot) {
          foot.classList.add("dx3rd-overlay-dialog__buttons--in-body");
          slot.appendChild(foot);
        } else {
          panel.appendChild(foot);
        }
      } else {
        panel.appendChild(foot);
      }
      root.appendChild(panel);

      document.body.appendChild(root);
      document.addEventListener("keydown", onKeyDown, true);

      if (onRender) {
        try {
          const maybeCleanup = onRender({ root, panel, body, foot });
          if (typeof maybeCleanup === "function") cleanupFns.push(maybeCleanup);
        } catch (_e) {
          // ignore
        }
      }
    });
  }

  window.DX3rdOverlayDialog = { wait, esc, NO_CLOSE };
})();

