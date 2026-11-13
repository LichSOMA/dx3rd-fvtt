/* global foundry, game, $, ui */

/**
 * 데미지 적용 요청 수신 — 공격자가 채팅에서 보낸 굴림을, 피해 대상 액터의 단일 처리자(할당 유저 우선, 아니면 GM)가 확인 (ApplicationV2).
 * 소켓은 `dx3rd-fvtt-socket.js`에서 전달.
 */
(function () {
  const SYSTEM_ID = "dx3rd-fvtt";
  const FLAG_SCOPE = "dx3rd-fvtt";
  const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

  /**
   * `attackerId`가 비어 있을 때(화자/버튼 dataset 누락) 데미지 굴림 메시지로 가해자 id 복원.
   * @param {object} p
   * @returns {string}
   */
  function resolveAfterDamageAttackerId(p) {
    let id = String(p?.attackerId ?? "").trim();
    if (id) return id;
    const mid = String(p?.sourceChatMessageId ?? "").trim();
    if (!mid) return "";
    const msg = game.messages.get(mid);
    if (!msg) return "";
    const fromSpeaker = String(msg.speaker?.actor ?? "").trim();
    if (fromSpeaker) return fromSpeaker;
    const fl = msg.flags?.[FLAG_SCOPE] ?? {};
    return String(fl.sheetDamageAttackerActorId ?? "").trim();
  }

  /**
   * @typedef {object} DX3rdApplyDamagePayload
   * @property {string} [attackerId] 빈 문자열 가능(채팅 `sheetDamageAttackerActorId`·화자 액터 없음)
   * @property {string} [sourceChatMessageId] `dx3rdApplyDamageFromChat`의 굴림 메시지 id(가해자 id 복원용)
   * @property {string} attackerName 액터 조회 실패 시 플래그 `sheetDamageAttackerName` 또는 빈 문자열
   * @property {string} [defenderId]
   * @property {string} defenderName
   * @property {number} damageTotal
   * @property {number} penetrate
   * @property {boolean} [ignoreArmor] 채팅 `sheetDamageIgnoreArmor` — true면 장갑 미적용·표시「장갑 무시」
   * @property {boolean} [ignoreReduce] 채팅 `sheetDamageIgnoreReduce` — true면 경감을 항상 0으로 계산·표시
   * @property {boolean} [ignoreGuard] 채팅 `sheetDamageIgnoreGuard` — true면 가드 미적용·체크 불가
   * @property {string} [afterDamageBatchId] 복수 타겟 데미지 적용 묶음 id(가해자 afterDamage는 모두 확정 후 1회)
   * @property {string[]} [afterDamageBatchDefenderIds] 묶음에 포함된 방어자 액터 id
   * @property {string} [combatId] 데미지 롤이 생성된 Main의 Combat id
   * @property {number|null} [initiativeEpoch] 데미지 롤이 생성된 Main의 initiative epoch
   */

  /**
   * @param {HTMLInputElement | null} el
   * @param {number} fallback
   * @returns {number}
   */
  function readIntInput(el, fallback) {
    if (!(el instanceof HTMLInputElement)) return fallback;
    const raw = String(el.value ?? "").trim();
    if (raw === "") return fallback;
    const n = Number(raw);
    return Number.isFinite(n) ? Math.trunc(n) : fallback;
  }

  /**
   * 빈 칸은 0. 음수 허용(장갑·경감 가감용).
   * @param {HTMLInputElement | null} el
   * @returns {number}
   */
  function readDeltaInput(el) {
    if (!(el instanceof HTMLInputElement)) return 0;
    const raw = String(el.value ?? "").trim();
    if (raw === "") return 0;
    const n = Number(raw);
    return Number.isFinite(n) ? Math.trunc(n) : 0;
  }

  /**
   * @param {number} pen
   * @param {boolean} ignoreArmorEff
   * @returns {string}
   */
  function formatArmorPenetrateDisplay(pen, ignoreArmorEff) {
    if (ignoreArmorEff) return "";
    const n = Number.isFinite(pen) ? Math.max(0, Math.trunc(Number(pen))) : 0;
    return game.i18n.format("Dialogs.ApplyDamage.ArmorPenetrateParen", { n });
  }

  /**
   * @param {foundry.documents.Actor | null | undefined} actor
   * @param {number} finalDamage
   * @returns {{ hpLineDisplay: string, hpAfterLow: boolean }}
   */
  function computeHpPreview(actor, finalDamage) {
    const hp = actor?.system?.attributes?.hp;
    const raw = hp?.value;
    const rawMax = hp?.max;
    const cur = Number(raw);
    const max = Number(rawMax);
    const curSafe = Number.isFinite(cur) ? Math.trunc(cur) : null;
    const maxSafe = Number.isFinite(max) ? Math.trunc(max) : null;
    const maxStr = maxSafe !== null ? String(maxSafe) : "";

    let hpLineDisplay = "";
    let hpAfterLow = false;
    if (curSafe !== null && Number.isFinite(finalDamage)) {
      const after = Math.max(0, curSafe - Math.trunc(finalDamage));
      hpAfterLow = after <= 0;
      hpLineDisplay = game.i18n.format("Basic.HpPreviewFormat", {
        after: String(after),
        max: maxStr
      });
    }
    return { hpLineDisplay, hpAfterLow };
  }

  class DX3rdApplyDamageDialog extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
      id: "dx3rd-fvtt-apply-damage-dialog",
      classes: ["dx3rd-fvtt", "dialog", "apply-damage-dialog"],
      position: { width: 480, height: "auto" },
      window: {
        resizable: true,
        contentClasses: ["standard-form"]
      },
      actions: {}
    };

    static PARTS = {
      content: {
        root: true,
        template: `systems/${SYSTEM_ID}/templates/dialogs/apply-damage-dialog.hbs`
      }
    };

    /**
     * @param {object} options
     * @param {DX3rdApplyDamagePayload} options.payload
     * @param {string} [options.id] — 복수 대상 시 동일 id면 창이 덮어씌워지므로 `defenderId` 기준으로 구분
     */
    constructor(options = {}) {
      const payload = options.payload ?? {};
      const defenderDisplay = String(payload.defenderName ?? "").trim() || "";
      const title = game.i18n.format("Dialogs.ApplyDamage.WindowTitle", {
        defender: defenderDisplay
      });
      const defenderId = String(payload.defenderId ?? "").trim();
      /** @type {string} */
      const uniqueAppId =
        typeof options.id === "string" && options.id.trim()
          ? options.id.trim()
          : defenderId
            ? `dx3rd-fvtt-apply-damage-dialog-${defenderId}`
            : `dx3rd-fvtt-apply-damage-dialog-${foundry.utils.randomID()}`;
      /** 문서를 넘기면 코어가 앵커 기준으로 `position`을 잡다 깨질 수 있어 제외. `position`은 인스턴스 옵션에 명시(코어 `#applyPosition`에서 `undefined.width` 방지). */
      super({
        id: uniqueAppId,
        window: { title },
        position: { width: 480, height: "auto" }
      });
      /** @type {DX3rdApplyDamagePayload} */
      this.payload = payload;
      /** 확인으로 HP 반영 완료 시 true — 닫기만 하면 배치에 hp 0 기록 */
      this._applyDamageConfirmed = false;
      /** 확인 더블클릭/연타로 비용·데미지가 중복 적용되는 것을 방지한다. */
      this._confirmInProgress = false;
      /** 채팅 플래그 초기값 — 하단 제한 체크로 임의 변경 가능 */
      this._effective = {
        ignoreArmor: this.payload.ignoreArmor === true,
        ignoreGuard: this.payload.ignoreGuard === true,
        ignoreReduce: this.payload.ignoreReduce === true
      };
    }

    /**
     * `_effective`에 맞춰 가드·장갑·경감 입력 비활성 및 placeholder 동기화
     * @param {HTMLElement} root
     */
    _syncRestrictionControls(root) {
      const a = this._effective.ignoreArmor;
      const g = this._effective.ignoreGuard;
      const r = this._effective.ignoreReduce;
      const L = game.i18n.localize.bind(game.i18n);

      const guardUse = root.querySelector('[name="dx3rd-use-guard"]');
      if (guardUse instanceof HTMLInputElement) guardUse.disabled = g;

      const gDelta = root.querySelector('[name="dx3rd-guard-delta"]');
      if (gDelta instanceof HTMLInputElement) {
        gDelta.disabled = g;
        gDelta.placeholder = g ? L("DX3rd.Attributes.IgnoreGuard") : L("Dialogs.ApplyDamage.GuardEdit");
      }
      root.querySelectorAll('input[name="dx3rd-guard-weapon"]').forEach((el) => {
        if (el instanceof HTMLInputElement) el.disabled = g;
      });

      const aDelta = root.querySelector('[name="dx3rd-armor-delta"]');
      if (aDelta instanceof HTMLInputElement) {
        aDelta.disabled = a;
        aDelta.placeholder = a ? L("DX3rd.Attributes.Penetrate") : L("Dialogs.ApplyDamage.ArmorEdit");
      }

      const rDelta = root.querySelector('[name="dx3rd-reduce-delta"]');
      if (rDelta instanceof HTMLInputElement) {
        rDelta.disabled = r;
        rDelta.placeholder = r ? L("DX3rd.Attributes.IgnoreReduce") : L("Dialogs.ApplyDamage.ReduceEdit");
      }
    }

    /**
     * @param {HTMLElement} root
     * @returns {number}
     */
    _readFinalDamageFromForm(root) {
      const Utils = window.DX3rdActorUtils;
      const compute = Utils?.dx3rdComputeFinalDamageTaken;
      const p = this.payload;
      const base = typeof p.damageTotal === "number" ? p.damageTotal : Number(p.damageTotal);
      if (!Number.isFinite(base) || typeof compute !== "function") return NaN;

      const ignoreGuard = this._effective.ignoreGuard === true;
      const useGuard =
        !ignoreGuard && root.querySelector('[name="dx3rd-use-guard"]')?.checked === true;
      let weaponGuardSum = 0;
      root.querySelectorAll('input[name="dx3rd-guard-weapon"]:checked').forEach((inp) => {
        if (!(inp instanceof HTMLInputElement)) return;
        const g = Number(inp.dataset.guard);
        if (Number.isFinite(g)) weaponGuardSum += Math.max(0, Math.trunc(g));
      });
      const snap = this._damageSnapshot ?? {
        armorBase: 0,
        reduceBase: 0,
        penetrate: 0,
        guardEffectBase: 0
      };
      const guardDelta = ignoreGuard ? 0 : readDeltaInput(root.querySelector('[name="dx3rd-guard-delta"]'));
      const guardSubtract = useGuard
        ? Math.max(0, snap.guardEffectBase + weaponGuardSum + guardDelta)
        : 0;
      const ignoreArmor = this._effective.ignoreArmor === true;
      const armorDelta = ignoreArmor ? 0 : readDeltaInput(root.querySelector('[name="dx3rd-armor-delta"]'));
      const ignoreReduce = this._effective.ignoreReduce === true;
      const reduceDelta = ignoreReduce ? 0 : readDeltaInput(root.querySelector('[name="dx3rd-reduce-delta"]'));
      const armor = ignoreArmor ? 0 : Math.max(0, snap.armorBase + armorDelta);
      const penetrate = Math.max(0, snap.penetrate);
      const covering = Math.max(0, readIntInput(root.querySelector('[name="dx3rd-covering"]'), 0));
      const reduce = ignoreReduce ? 0 : Math.max(0, snap.reduceBase + reduceDelta);

      return compute(base, {
        useGuard,
        guardSubtract,
        armor,
        penetrate,
        coveringCount: covering,
        reduce
      });
    }

    /**
     * @param {HTMLElement} root
     */
    _recalcPreview(root) {
      const finalDmg = this._readFinalDamageFromForm(root);
      const finalStr = Number.isFinite(finalDmg) ? String(finalDmg) : "";

      const dmgEl = root.querySelector('[data-dx3rd-apply-damage="damage"]');
      if (dmgEl) dmgEl.textContent = finalStr;

      const snap = this._damageSnapshot ?? {
        armorBase: 0,
        reduceBase: 0,
        penetrate: 0,
        guardEffectBase: 0
      };
      const ignoreGuard = this._effective.ignoreGuard === true;
      const useGuard =
        !ignoreGuard && root.querySelector('[name="dx3rd-use-guard"]')?.checked === true;
      let weaponGuardSum = 0;
      root.querySelectorAll('input[name="dx3rd-guard-weapon"]:checked').forEach((inp) => {
        if (!(inp instanceof HTMLInputElement)) return;
        const g = Number(inp.dataset.guard);
        if (Number.isFinite(g)) weaponGuardSum += Math.max(0, Math.trunc(g));
      });
      const guardDelta = ignoreGuard ? 0 : readDeltaInput(root.querySelector('[name="dx3rd-guard-delta"]'));
      const guardEff = useGuard
        ? Math.max(0, snap.guardEffectBase + weaponGuardSum + guardDelta)
        : 0;
      const guardPrev = root.querySelector("[data-dx3rd-guard-total-preview]");
      if (guardPrev instanceof HTMLInputElement) {
        guardPrev.value = ignoreGuard ? "-" : String(guardEff);
      }

      const pen = Math.max(0, snap.penetrate);
      const ignoreArmor = this._effective.ignoreArmor === true;
      const armorDelta = ignoreArmor ? 0 : readDeltaInput(root.querySelector('[name="dx3rd-armor-delta"]'));
      const ignoreReduce = this._effective.ignoreReduce === true;
      const reduceDelta = ignoreReduce ? 0 : readDeltaInput(root.querySelector('[name="dx3rd-reduce-delta"]'));
      const armorEff = ignoreArmor ? 0 : Math.max(0, snap.armorBase + armorDelta);
      const reduceEff = ignoreReduce ? 0 : Math.max(0, snap.reduceBase + reduceDelta);
      const armorValEl = root.querySelector("[data-dx3rd-armor-value]");
      if (armorValEl) armorValEl.textContent = ignoreArmor ? "-" : String(armorEff);
      const armorPenEl = root.querySelector("[data-dx3rd-armor-penetrate-text]");
      if (armorPenEl) {
        armorPenEl.textContent = formatArmorPenetrateDisplay(pen, ignoreArmor);
        armorPenEl.classList.toggle("dx3rd-apply-damage-dialog__armor-penetrate--hidden", ignoreArmor);
      }
      const rpEl = root.querySelector("[data-dx3rd-reduce-preview]");
      if (rpEl instanceof HTMLInputElement) rpEl.value = ignoreReduce ? "-" : String(reduceEff);

      const defId = String(this.payload.defenderId ?? "").trim();
      const defenderActor = defId ? game.actors.get(defId) : null;
      const { hpLineDisplay, hpAfterLow } = computeHpPreview(defenderActor, finalDmg);

      const hpEl = root.querySelector('[data-hp="after"]');
      if (hpEl) {
        hpEl.textContent = hpLineDisplay;
        hpEl.classList.toggle("dx3rd-apply-damage-dialog__hp-remain--danger", hpAfterLow);
      }

    }

    /** @inheritDoc */
    async _prepareContext(options) {
      const base = await super._prepareContext(options);
      const p = this.payload;
      const dmg = p.damageTotal;
      const pen = p.penetrate;
      const ignoreReduce = this._effective.ignoreReduce === true;
      const ignoreGuard = this._effective.ignoreGuard === true;

      const defId = String(p.defenderId ?? "").trim();
      const defenderActor = defId ? game.actors.get(defId) : null;
      const attackerId = resolveAfterDamageAttackerId(p);
      const attackerActor = attackerId ? game.actors.get(attackerId) : null;
      const attackerName = String(p.attackerName ?? "").trim() || String(attackerActor?.name ?? "").trim();
      const showAttackerName = Boolean(attackerName);

      const Utils = window.DX3rdActorUtils;
      const defenseTotals =
        defenderActor && typeof Utils?.dx3rdDefenseTotalsForActor === "function"
          ? Utils.dx3rdDefenseTotalsForActor(defenderActor)
          : { armor: 0, guard: 0, reduce: 0 };
      const weaponRowsRaw =
        defenderActor && typeof Utils?.dx3rdWeaponGuardRowsForActor === "function"
          ? Utils.dx3rdWeaponGuardRowsForActor(defenderActor)
          : [];
      const weaponRows = weaponRowsRaw.map((r) => ({
        ...r,
        guardColonText: game.i18n.format("Dialogs.ApplyDamage.WeaponGuardColon", { n: r.guard })
      }));

      const penInit = Number.isFinite(pen) ? Math.max(0, Math.trunc(pen)) : 0;
      const ignoreArmor = this._effective.ignoreArmor === true;
      this._damageSnapshot = {
        armorBase: defenseTotals.armor,
        reduceBase: defenseTotals.reduce,
        penetrate: penInit,
        guardEffectBase: defenseTotals.guard
      };
      const armorValueInitial = ignoreArmor ? "-" : String(defenseTotals.armor);
      const armorPenetrateTextInitial = formatArmorPenetrateDisplay(penInit, ignoreArmor);
      const reduceBaseDisplay = ignoreReduce ? "-" : String(defenseTotals.reduce);
      const reduceForInitial = ignoreReduce ? 0 : defenseTotals.reduce;
      const armorForInitial = ignoreArmor ? 0 : defenseTotals.armor;
      const initialFinal =
        typeof Utils?.dx3rdComputeFinalDamageTaken === "function" && Number.isFinite(dmg)
          ? Utils.dx3rdComputeFinalDamageTaken(dmg, {
              useGuard: false,
              guardSubtract: 0,
              armor: armorForInitial,
              penetrate: penInit,
              coveringCount: 0,
              reduce: reduceForInitial
            })
          : NaN;
      const finalDisplay = Number.isFinite(initialFinal) ? String(initialFinal) : "";
      const { hpLineDisplay, hpAfterLow } = computeHpPreview(defenderActor, initialFinal);

      return foundry.utils.mergeObject(base ?? {}, {
        attackerName,
        showAttackerName,
        defenderName: String(p.defenderName ?? ""),
        finalDamageDisplay: finalDisplay,
        hpLineDisplay,
        hpAfterLow,
        weaponRows,
        hasWeaponRows: weaponRows.length > 0,
        guardTotalInitial: ignoreGuard ? "-" : String(defenseTotals.guard),
        coveringDefault: 0,
        armorLabel: game.i18n.localize("DX3rd.Attributes.Armor"),
        reduceLabel: game.i18n.localize("DX3rd.Attributes.Reduce"),
        guardLabel: game.i18n.localize("DX3rd.Attributes.Guard"),
        armorValueInitial,
        armorPenetrateTextInitial,
        reduceBaseDisplay,
        ignoreReduce,
        ignoreArmor,
        ignoreGuard
      });
    }

    /**
     * 확인 — 최종 데미지만큼 방어자 HP를 감소시킨 뒤 다이얼로그를 닫는다.
     */
    async _confirmApplyDamage() {
      if (this._confirmInProgress) return;
      this._confirmInProgress = true;
      try {
        return await this._confirmApplyDamageOnce();
      } finally {
        this._confirmInProgress = false;
      }
    }

    async _confirmApplyDamageOnce() {
      const root = this.element;
      if (!root) return;

      const finalDmg = this._readFinalDamageFromForm(root);
      if (!Number.isFinite(finalDmg) || finalDmg < 0) {
        console.warn("dx3rd-fvtt: apply damage invalid final damage", finalDmg);
        return;
      }

      const defId = String(this.payload.defenderId ?? "").trim();
      const actor = defId ? game.actors.get(defId) : null;
      if (!actor) {
        console.warn("dx3rd-fvtt: apply damage defender actor missing", defId);
        return;
      }

      // 실제 가드를 확정한 경우에만 체크된 무기들의 가드 비용을 별도로 처리한다.
      // 콤보/이펙트 비용에는 합산하지 않으며, 미리보기 변경 시에도 비용을 평가하지 않는다.
      const useGuard =
        this._effective.ignoreGuard !== true &&
        root.querySelector('[name="dx3rd-use-guard"]')?.checked === true;
      const selectedGuardWeaponIds = [];
      if (useGuard) {
        const seen = new Set();
        root.querySelectorAll('input[name="dx3rd-guard-weapon"]:checked').forEach((inp) => {
          if (!(inp instanceof HTMLInputElement)) return;
          const id = String(inp.value ?? "").trim();
          if (!id || seen.has(id)) return;
          seen.add(id);
          selectedGuardWeaponIds.push(id);
        });
      }

      if (selectedGuardWeaponIds.length) {
        const Utils = window.DX3rdActorUtils;
        if (
          typeof Utils?.dx3rdApplyItemCost !== "function" ||
          typeof Utils?.dx3rdCommitPreparedItemCosts !== "function"
        ) {
          console.warn("dx3rd-fvtt: guard weapon cost helpers unavailable");
          ui.notifications?.error?.(game.i18n.localize("Dialogs.ApplyDamage.Block"));
          return;
        }

        const preparedGuardCosts = [];
        try {
          for (const itemId of selectedGuardWeaponIds) {
            const item = actor.items?.get?.(itemId);
            if (!item || item.type !== "weapon") {
              console.warn("dx3rd-fvtt: selected guard weapon missing", itemId);
              ui.notifications?.error?.(game.i18n.localize("Dialogs.ApplyDamage.Block"));
              return;
            }
            const result = await Utils.dx3rdApplyItemCost(actor, item, {
              mode: "guard",
              prepareOnly: true
            });
            if (result?.ok === false) return;
            preparedGuardCosts.push({ item, result });
          }

          const committed = await Utils.dx3rdCommitPreparedItemCosts(actor, preparedGuardCosts, { phase: "all" });
          if (committed?.ok === false) return;

          if (typeof Utils.dx3rdPostPreparedItemCostInfo === "function") {
            for (const entry of preparedGuardCosts) {
              try {
                await Utils.dx3rdPostPreparedItemCostInfo(actor, entry.item, entry.result);
              } catch (e) {
                console.warn("dx3rd-fvtt | guard weapon cost info chat failed", entry.item?.id, e);
              }
            }
          }
        } catch (e) {
          console.warn("dx3rd-fvtt | guard weapon costs failed", e);
          ui.notifications?.error?.(game.i18n.localize("Dialogs.ApplyDamage.Block"));
          return;
        }
      }

      // 가드 HP 비용이 먼저 적용될 수 있으므로, 데미지 계산 직전에 현재 HP를 다시 읽는다.
      const raw = actor.system?.attributes?.hp?.value;
      const cur = Number(raw);
      const curSafe = Number.isFinite(cur) ? Math.trunc(cur) : 0;
      const dmg = Math.trunc(finalDmg);
      const newHp = Math.max(0, curSafe - dmg);
      const hpActuallyLost = Math.min(dmg, Math.max(0, curSafe));

      try {
        if (dmg > 0) {
          await actor.update({ "system.attributes.hp.value": newHp });
        } else if (typeof window.DX3rdSystemChat?.postHpChange === "function") {
          // 장갑/가드/경감 등으로 최종 HP 데미지가 0이 되어도 적용 결과는 시스템 채팅에 남긴다.
          await window.DX3rdSystemChat.postHpChange(actor, curSafe, curSafe, { forceChat: true });
        }

        /** 변이 폭주【증오】 — 타인으로부터 HP 피해 1+ 적용 시 즉시 [증오(대상: 피해 원인)] 적용/갱신. */
        try {
          const attackerAid = resolveAfterDamageAttackerId(this.payload);
          const attacker = attackerAid ? game.actors.get(attackerAid) : null;
          const attackerName = String(attacker?.name ?? "").trim() || String(this.payload?.attackerName ?? "").trim();
          if (
            hpActuallyLost >= 1 &&
            newHp > 0 &&
            attackerAid &&
            attackerAid !== actor.id &&
            actor.system?.conditions?.berserk?.active === true &&
            String(actor.system?.conditions?.berserk?.type ?? "").trim().toLowerCase() === "hatred"
          ) {
            // 가해자 정보를 알 수 없으면 적용하지 않는다.
            if (!attackerName) return;
            if (actor.canUserModify(game.user, "update")) {
              // 기존 증오가 있어도 대상은 항상 갱신한다(해제 메시지 없이).
              await actor.update(
                {
                  "system.conditions.hatred.active": true,
                  "system.conditions.hatred.target": attackerName
                },
                { dx3rdSilentConditionDialog: true }
              );
            }
            // 증오 적용 메시지는(기존 규칙상) 다이얼로그 저장 시에만 자동 출력되므로, 여기서는 수동으로 출력한다.
            // (기존 증오가 있어도 "갱신"으로 다시 고지한다. 해제 메시지는 출력하지 않는다.)
            if (typeof window.DX3rdSystemChat?.post === "function") {
              const line = game.i18n.format("DX3rd.Conditions.ChatHatredApplied", {
                name: foundry.utils.escapeHTML(String(actor.name ?? "")),
                target: foundry.utils.escapeHTML(attackerName)
              });
              await window.DX3rdSystemChat.post(line, { variant: "status-apply", actor });
            }
            // 토큰 HUD 상태이상도 켜서 시각적으로도 반영한다.
            if (typeof actor.toggleStatusEffect === "function") {
              try {
                await actor.toggleStatusEffect("hatred", { active: true });
              } catch (_e) {
                /* ignore */
              }
            }
          }
        } catch (_e) {
          /* ignore */
        }

      } catch (err) {
        console.error(err);
        ui.notifications?.error?.(game.i18n.localize("Dialogs.ApplyDamage.Block"));
        return;
      }

      // 가해자 afterDamage: 단일 타겟은 HP 1+ 감소 시 즉시. 복수 타겟은 각 창에서 hpLost를 기록하고 모두 끝나면 가해자 측에서 1회 처리.
      try {
        const batchId = String(this.payload?.afterDamageBatchId ?? "").trim();
        const batchDefIds = this.payload?.afterDamageBatchDefenderIds;
        const isBatch = Boolean(batchId && Array.isArray(batchDefIds) && batchDefIds.length > 1);

        if (isBatch) {
          Hooks.callAll("dx3rdAfterDamageApplied", {
            attackerId: resolveAfterDamageAttackerId(this.payload),
            sourceChatMessageId: String(this.payload?.sourceChatMessageId ?? "").trim(),
            sourceItemId: String(this.payload?.sourceItemId ?? "").trim(),
            useId: String(this.payload?.useId ?? "").trim(),
            weaponItemIds: Array.isArray(this.payload?.weaponItemIds) ? this.payload.weaponItemIds.map(String) : [],
            defenderId: actor.id,
            hpLost: hpActuallyLost,
            afterDamageBatchId: batchId,
            afterDamageBatchDefenderIds: batchDefIds,
            combatId: String(this.payload?.combatId ?? "").trim(),
            initiativeEpoch: Number.isFinite(Number(this.payload?.initiativeEpoch)) ? Math.trunc(Number(this.payload.initiativeEpoch)) : null
          });
        } else if (hpActuallyLost >= 1) {
          Hooks.callAll("dx3rdAfterDamageApplied", {
            attackerId: resolveAfterDamageAttackerId(this.payload),
            sourceChatMessageId: String(this.payload?.sourceChatMessageId ?? "").trim(),
            sourceItemId: String(this.payload?.sourceItemId ?? "").trim(),
            useId: String(this.payload?.useId ?? "").trim(),
            weaponItemIds: Array.isArray(this.payload?.weaponItemIds) ? this.payload.weaponItemIds.map(String) : [],
            defenderId: actor.id,
            hpLost: hpActuallyLost,
            combatId: String(this.payload?.combatId ?? "").trim(),
            initiativeEpoch: Number.isFinite(Number(this.payload?.initiativeEpoch)) ? Math.trunc(Number(this.payload.initiativeEpoch)) : null
          });
        }
      } catch (e) {
        console.warn("dx3rd-fvtt | afterDamage hook emit failed", e);
      }

      this._applyDamageConfirmed = true;
      await this.close();
    }

    /** @inheritDoc */
    async close(options) {
      if (!this._applyDamageConfirmed) {
        const p = this.payload ?? {};
        const batchId = String(p.afterDamageBatchId ?? "").trim();
        const batchDefIds = p.afterDamageBatchDefenderIds;
        if (batchId && Array.isArray(batchDefIds) && batchDefIds.length > 1) {
          const defId = String(p.defenderId ?? "").trim();
          if (defId) {
            try {
              Hooks.callAll("dx3rdAfterDamageApplied", {
                attackerId: resolveAfterDamageAttackerId(p),
                sourceChatMessageId: String(p.sourceChatMessageId ?? "").trim(),
                sourceItemId: String(p.sourceItemId ?? "").trim(),
                useId: String(p.useId ?? "").trim(),
                weaponItemIds: Array.isArray(p.weaponItemIds) ? p.weaponItemIds.map(String) : [],
                defenderId: defId,
                hpLost: 0,
                afterDamageBatchId: batchId,
                afterDamageBatchDefenderIds: batchDefIds,
                combatId: String(p.combatId ?? "").trim(),
                initiativeEpoch: Number.isFinite(Number(p.initiativeEpoch)) ? Math.trunc(Number(p.initiativeEpoch)) : null
              });
            } catch (e) {
              console.warn("dx3rd-fvtt | afterDamage batch abandon hook failed", e);
            }
          }
        }
      }
      return super.close(options);
    }

    /**
     * 코어 `ApplicationV2._updatePosition`은 `el.parentElement.offsetWidth` 등을 쓴다. 렌더 중 아직 부모에 붙기 전이면
     * `parentElement`가 null이라 터진다. 또한 이 메서드는 **반드시** 해석된 위치 객체를 반환해야 `setPosition` → `#applyPosition`에
     * 유효한 인자가 넘어간다(반환 누락 시 `undefined.width`).
     * @inheritDoc
     */
    _updatePosition(position) {
      if (!this.element?.parentElement) return position;
      return super._updatePosition(position);
    }

    /** @inheritDoc */
    async _onRender(context, options) {
      await super._onRender(context, options);
      queueMicrotask(() => {
        if (this.rendered && this.element?.parentElement) this.setPosition({});
      });
      const root = this.element;
      if (!root) return;

      const guardFields = root.querySelector("[data-dx3rd-guard-fields]");
      const syncGuardHidden = () => {
        const on =
          !this._effective.ignoreGuard &&
          root.querySelector('[name="dx3rd-use-guard"]')?.checked === true;
        if (guardFields instanceof HTMLElement) guardFields.hidden = !on;
      };
      this._syncRestrictionControls(root);
      syncGuardHidden();

      const onChange = () => {
        syncGuardHidden();
        this._recalcPreview(root);
      };

      $(root)
        .find('[data-action="applyDamageConfirm"]')
        .off("click.dx3rdApplyDamageDlg")
        .on("click.dx3rdApplyDamageDlg", (ev) => {
          ev.preventDefault();
          void this._confirmApplyDamage();
        });

      $(root)
        .find('[data-dx3rd-restriction-flag]')
        .off("change.dx3rdApplyDmgRestriction")
        .on("change.dx3rdApplyDmgRestriction", (ev) => {
          const t = ev.currentTarget;
          if (!(t instanceof HTMLInputElement)) return;
          const k = t.getAttribute("data-dx3rd-restriction-flag");
          if (k === "ignoreArmor") this._effective.ignoreArmor = t.checked;
          else if (k === "ignoreGuard") this._effective.ignoreGuard = t.checked;
          else if (k === "ignoreReduce") this._effective.ignoreReduce = t.checked;
          this._syncRestrictionControls(root);
          syncGuardHidden();
          this._recalcPreview(root);
        });

      $(root)
        .find(
          '[name="dx3rd-use-guard"], [name="dx3rd-guard-delta"], [name="dx3rd-armor-delta"], [name="dx3rd-covering"], [name="dx3rd-reduce-delta"], input[name="dx3rd-guard-weapon"]'
        )
        .off("input.dx3rdApplyDmg change.dx3rdApplyDmg")
        .on("input.dx3rdApplyDmg change.dx3rdApplyDmg", onChange);

      this._recalcPreview(root);
    }
  }

  /**
   * @param {DX3rdApplyDamagePayload} payload
   */
  function open(payload) {
    if (!payload || typeof payload !== "object") return;
    // HP 0(전투불능 포함) 캐릭터에게는 데미지 적용 다이얼로그를 띄우지 않는다.
    // (소켓/채팅 버튼 등 모든 진입점을 한 곳에서 일관되게 차단)
    try {
      const defId = String(payload.defenderId ?? "").trim();
      const defender = defId ? game.actors.get(defId) : null;
      if (defender?.type === "character") {
        const hp = Math.trunc(Number(defender.system?.attributes?.hp?.value) || 0);
        if (hp <= 0) return;
      }
    } catch (_e) {
      /* ignore */
    }
    const dlg = new DX3rdApplyDamageDialog({ payload });
    void dlg.render({ force: true });
  }

  window.DX3rdApplyDamageDialog = {
    open,
    DX3rdApplyDamageDialog
  };
})();
