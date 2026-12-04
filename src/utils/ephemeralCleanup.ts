export const EPHEMERAL_MAX_TTL_MS = 5 * 60 * 1000;

export interface DeletableInteractionLike {
  readonly id?: string;
  readonly ephemeral?: boolean | null;
  readonly replied?: boolean;
  readonly deferred?: boolean;
  deleteReply?(): Promise<unknown>;
}

export interface DeletableMessageLike {
  readonly id?: string;
  delete?(): Promise<unknown>;
}

interface TrackedTimerEntry {
  readonly timer: ReturnType<typeof setTimeout>;
  readonly deleteFn: () => Promise<unknown>;
}

const activeTimers = new Map<string, TrackedTimerEntry>();
const pendingPickers = new Map<string, { timerKey: string; interaction: DeletableInteractionLike }>();
const scheduledObjects = new WeakSet<object>();

function clearTimer(timerKey: string): void {
  const existing = activeTimers.get(timerKey);
  if (existing) {
    clearTimeout(existing.timer);
    activeTimers.delete(timerKey);
  }
}

/**
 * Schedule automatic deletion of an ephemeral interaction reply within at most 5 minutes.
 */
export function scheduleEphemeralAutoDelete(
  interaction: DeletableInteractionLike,
  delayMs = EPHEMERAL_MAX_TTL_MS,
): boolean {
  if (
    !interaction.ephemeral ||
    typeof interaction.deleteReply !== 'function' ||
    scheduledObjects.has(interaction)
  ) {
    return false;
  }
  scheduledObjects.add(interaction);

  const timerKey = interaction.id ? `int:${interaction.id}` : `int:${Date.now()}:${Math.random()}`;
  clearTimer(timerKey);

  const deleteFn = () => interaction.deleteReply!().catch(() => undefined);
  const timer = setTimeout(() => {
    activeTimers.delete(timerKey);
    void deleteFn();
  }, Math.max(1, delayMs));
  timer.unref();

  activeTimers.set(timerKey, { timer, deleteFn });
  return true;
}

/**
 * Schedule automatic deletion of a sent/follow-up ephemeral message within at most 5 minutes.
 */
export function scheduleMessageAutoDelete(
  message: DeletableMessageLike,
  delayMs = EPHEMERAL_MAX_TTL_MS,
): boolean {
  if (typeof message.delete !== 'function') {
    return false;
  }

  const timerKey = message.id ? `msg:${message.id}` : `msg:${Date.now()}:${Math.random()}`;
  clearTimer(timerKey);

  const deleteFn = () => message.delete!().catch(() => undefined);
  const timer = setTimeout(() => {
    activeTimers.delete(timerKey);
    void deleteFn();
  }, Math.max(1, delayMs));
  timer.unref();

  activeTimers.set(timerKey, { timer, deleteFn });
  return true;
}

/**
 * Track an ephemeral selector card (e.g. "Select What to Review" or "Choose your plan") so it:
 * 1) auto-deletes after max 5 minutes if unused, AND
 * 2) can be dismissed immediately once its follow-up modal completes.
 */
export function trackPendingPickerInteraction(
  pickerKey: string,
  interaction: DeletableInteractionLike,
  delayMs = EPHEMERAL_MAX_TTL_MS,
): void {
  const previous = pendingPickers.get(pickerKey);
  if (previous) {
    clearTimer(previous.timerKey);
    pendingPickers.delete(pickerKey);
    void previous.interaction.deleteReply?.().catch(() => undefined);
  }

  if (typeof interaction.deleteReply !== 'function') {
    return;
  }
  scheduledObjects.add(interaction);

  const timerKey = `picker:${pickerKey}`;
  clearTimer(timerKey);

  const deleteFn = () => {
    const current = pendingPickers.get(pickerKey);
    if (current?.timerKey === timerKey) {
      pendingPickers.delete(pickerKey);
    }
    return interaction.deleteReply!().catch(() => undefined);
  };

  const timer = setTimeout(() => {
    activeTimers.delete(timerKey);
    void deleteFn();
  }, Math.max(1, delayMs));
  timer.unref();

  activeTimers.set(timerKey, { timer, deleteFn });
  pendingPickers.set(pickerKey, { timerKey, interaction });
}

/**
 * Immediately delete a pending picker interaction after the user finishes using it.
 */
export async function dismissPendingPickerInteraction(pickerKey: string): Promise<void> {
  const entry = pendingPickers.get(pickerKey);
  if (!entry) {
    return;
  }
  clearTimer(entry.timerKey);
  pendingPickers.delete(pickerKey);
  await entry.interaction.deleteReply?.().catch(() => undefined);
}

/**
 * Clear all scheduled ephemeral cleanup timers cleanly (for graceful shutdown or test isolation).
 */
export function clearAllEphemeralTimers(): void {
  for (const entry of activeTimers.values()) {
    clearTimeout(entry.timer);
  }
  activeTimers.clear();
  pendingPickers.clear();
}

export function getActiveEphemeralTimerCount(): number {
  return activeTimers.size;
}
