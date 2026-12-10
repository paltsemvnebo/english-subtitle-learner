/** Telegram WebApp Haptics & user context helpers */

function getTg(): any {
  return (window as any).Telegram?.WebApp || null;
}

export function getTelegramUserId(): number | null {
  const id = getTg()?.initDataUnsafe?.user?.id;
  return typeof id === 'number' ? id : null;
}

/** Extracts a 6-digit sync code passed via ?startapp=XXXXXX or tgWebAppStartParam */
export function getStartParamSyncCode(): string | null {
  try {
    const raw =
      getTg()?.initDataUnsafe?.start_param ||
      new URLSearchParams(window.location.search).get('tgWebAppStartParam') ||
      '';
    const clean = String(raw).trim();
    return /^\d{6}$/.test(clean) ? clean : null;
  } catch {
    return null;
  }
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
