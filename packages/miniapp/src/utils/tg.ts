/** Telegram WebApp Haptics & user context helpers */

function getTg(): any {
  return (window as any).Telegram?.WebApp || null;
}

export function getTelegramUserId(): number | null {
  const id = getTg()?.initDataUnsafe?.user?.id;
  return typeof id === 'number' ? id : null;
}

export function hapticTap(): void {
  try {
    getTg()?.HapticFeedback?.impactOccurred('light');
  } catch {}
}

export function hapticSuccess(): void {
  try {
    getTg()?.HapticFeedback?.notificationOccurred('success');
  } catch {}
}

export function hapticWarning(): void {
  try {
    getTg()?.HapticFeedback?.notificationOccurred('warning');
  } catch {}
}
