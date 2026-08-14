/* global game */

/**
 * DX3rd mutation authority helpers.
 *
 * Principles:
 * - Actor mutations prefer an active non-GM user whose assigned character (User.character) is the actor
 *   and who can actually update that actor.
 * - If the initiating user is one of those assigned users, keep the work on that user.
 * - If no assigned user can execute it, an initiating GM executes locally; otherwise the first active GM
 *   by stable id ordering is the socket fallback.
 * - GM-only tasks are executed by the initiating GM, or by the first active GM for non-GM requests.
 */
(function () {
  function stableUserSort(a, b) {
    return String(a?.id ?? "").localeCompare(String(b?.id ?? ""));
  }

  function userById(userId) {
    const id = String(userId ?? "").trim();
    if (!id) return null;
    return game.users?.get?.(id) ?? game.users?.find?.((u) => String(u?.id ?? "") === id) ?? null;
  }

  function assignedActorIdForUser(user) {
    if (!user) return "";
    const ch = user.character;
    return String(ch?.id ?? ch ?? user?._source?.character ?? "").trim();
  }

  function actorIdentityIds(actor) {
    return new Set(
      [actor?.id, actor?.token?.actorId, actor?._source?._id]
        .map((v) => String(v ?? "").trim())
        .filter(Boolean)
    );
  }

  function isUserAssignedToActor(user, actor) {
    if (!user || !actor) return false;
    const assignedId = assignedActorIdForUser(user);
    return !!assignedId && actorIdentityIds(actor).has(assignedId);
  }

  function canUserUpdateActor(user, actor) {
    if (!user || !actor) return false;
    try {
      return actor.canUserModify?.(user, "update") === true;
    } catch (_e) {
      return false;
    }
  }

  function getActiveAssignedUsers(actor, { requireModify = true } = {}) {
    if (!actor) return [];
    return [...(game.users ?? [])]
      .filter((u) => u?.active === true && u?.isGM !== true)
      .filter((u) => isUserAssignedToActor(u, actor))
      .filter((u) => !requireModify || canUserUpdateActor(u, actor))
      .sort(stableUserSort);
  }

  function getPrimaryActiveGm() {
    return [...(game.users ?? [])]
      .filter((u) => u?.active === true && u?.isGM === true)
      .sort(stableUserSort)[0] ?? null;
  }

  function getPrimaryActiveGmUserId() {
    return String(getPrimaryActiveGm()?.id ?? "");
  }

  /**
   * Resolve exactly one user who may mutate an Actor for a delegated/system action.
   * @param {Actor} actor
   * @param {{ initiatorUserId?: string, allowInitiatorGm?: boolean }} [options]
   * @returns {User|null}
   */
  function getActorMutationExecutor(actor, options = {}) {
    if (!actor) return null;
    const initiatorId = String(options.initiatorUserId ?? game.userId ?? game.user?.id ?? "").trim();
    const allowInitiatorGm = options.allowInitiatorGm !== false;
    const assigned = getActiveAssignedUsers(actor, { requireModify: true });

    // A user operating their own assigned actor keeps the mutation local.
    const initiatingAssigned = assigned.find((u) => String(u.id) === initiatorId);
    if (initiatingAssigned) return initiatingAssigned;

    // Otherwise the actor's assigned active user is authoritative, independent of OWNER fan-out.
    if (assigned.length) return assigned[0];

    // If no assigned user can handle it, an initiating GM should not bounce the work to another GM.
    const initiator = userById(initiatorId);
    if (allowInitiatorGm && initiator?.active === true && initiator?.isGM === true && canUserUpdateActor(initiator, actor)) return initiator;

    // Socket fallback: one deterministic active GM only.
    return getPrimaryActiveGm();
  }

  function getActorMutationExecutorId(actor, options = {}) {
    return String(getActorMutationExecutor(actor, options)?.id ?? "");
  }

  function getActorMutationRecipientIds(actor, options = {}) {
    const id = getActorMutationExecutorId(actor, options);
    return id ? [id] : [];
  }

  function isCurrentActorMutationExecutor(actor, options = {}) {
    const id = getActorMutationExecutorId(actor, options);
    return !!id && id === String(game.userId ?? game.user?.id ?? "");
  }

  /**
   * GM-only task authority: initiating GM first, otherwise one deterministic active GM.
   * @param {string} [initiatorUserId]
   * @returns {User|null}
   */
  function getGmTaskExecutor(initiatorUserId = game.userId ?? game.user?.id ?? "") {
    const initiator = userById(initiatorUserId);
    if (initiator?.active === true && initiator?.isGM === true) return initiator;
    return getPrimaryActiveGm();
  }

  function getGmTaskExecutorId(initiatorUserId = game.userId ?? game.user?.id ?? "") {
    return String(getGmTaskExecutor(initiatorUserId)?.id ?? "");
  }

  function isCurrentGmTaskExecutor(initiatorUserId = game.userId ?? game.user?.id ?? "") {
    const id = getGmTaskExecutorId(initiatorUserId);
    return !!id && id === String(game.userId ?? game.user?.id ?? "");
  }

  window.DX3rdAuthority = {
    assignedActorIdForUser,
    isUserAssignedToActor,
    canUserUpdateActor,
    getActiveAssignedUsers,
    getPrimaryActiveGm,
    getPrimaryActiveGmUserId,
    getActorMutationExecutor,
    getActorMutationExecutorId,
    getActorMutationRecipientIds,
    isCurrentActorMutationExecutor,
    getGmTaskExecutor,
    getGmTaskExecutorId,
    isCurrentGmTaskExecutor
  };
})();
