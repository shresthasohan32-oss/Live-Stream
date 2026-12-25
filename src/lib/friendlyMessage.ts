/**
 * Converts raw technical errors, HTTP statuses, and updater/ADB strings into
 * calm, concise, human-friendly product copy across Exclusive Mirror Pro.
 */

const NO_UPDATE_PATTERN =
  /no published versions on github|cannot find (latest|beta|alpha|rc)[\w.-]*\.yml|no published (stable|beta|release)|404.*releases/i;

export function isNoUpdateMessage(raw: unknown): boolean {
  const text = extractText(raw);
  return NO_UPDATE_PATTERN.test(text);
}

function extractText(raw: unknown): string {
  if (raw instanceof Error) return raw.message || '';
  if (typeof raw === 'string') return raw;
  return '';
}

export function toFriendlyMessage(
  raw: unknown,
  fallback = 'Something went wrong. Please try again.'
): string {
  const original = extractText(raw).trim();
  if (!original) return fallback;

  // Strip noisy technical prefixes
  let text = original
    .replace(/^(update error|error|domexception|typeerror|syntaxerror|referenceerror)\s*:\s*/i, '')
    .replace(/^mirror stopped\s*:\s*/i, '')
    .trim();

  if (!text) return fallback;

  // Calm update messages
  if (NO_UPDATE_PATTERN.test(text)) {
    return 'Exclusive Mirror Pro is up to date.';
  }
  if (/unable to check or download update|updater.*(inactive|unconfigured)|no github releases repository/i.test(text)) {
    return 'Updates are unavailable right now. Please try again later.';
  }

  // Browser / Electron capability & permission errors
  if (/^not supported$|not ?supportederror|display capture is unsupported|direct desktop capture is unavailable/i.test(text)) {
    return 'Direct screen capture is unavailable here. Connect your phone via USB or Wi-Fi to mirror in the app.';
  }
  if (/notallowederror|permission denied|permission was cancelled/i.test(text)) {
    return 'Permission was not granted. Try again and allow access when prompted.';
  }

  // Network / HTTP / Backend errors
  if (/failed to fetch|networkerror|network error|load failed|econnrefused|enotfound|etimedout/i.test(text)) {
    return 'Unable to connect right now. Check your connection and try again.';
  }
  if (/\bhttp\s*(502|503|504|500)\b|service is temporarily unavailable/i.test(text)) {
    return 'This service is temporarily unavailable. Please try again in a moment.';
  }
  if (/\bhttp\s*401\b|invalid or expired session|unauthorized/i.test(text)) {
    return 'Your session expired. Please sign in again.';
  }
  if (/\bhttp\s*403\b|forbidden/i.test(text)) {
    return 'You do not have permission to perform this action.';
  }

  // Android / ADB errors
  if (/device unauthorized|unauthorized/i.test(text)) {
    return 'Unlock your phone and tap Allow on the USB Debugging prompt.';
  }
  if (/device offline|no devices|device .* not found|enoent.*adb|adb is not available/i.test(text)) {
    return 'No ready Android device found. Check your cable or wireless connection.';
  }
  if (/empty frame received/i.test(text)) {
    return 'Waiting for your phone screen to respond. Make sure the screen is unlocked.';
  }
  if (/mediarecorder/i.test(text)) {
    return 'Recording could not start with the current settings. Try another format in Settings.';
  }
  if (/clipboard api unavailable/i.test(text)) {
    return 'Clipboard access is unavailable right now.';
  }

  // Drop raw multiline stack traces / giant stderr dumps
  if (text.includes('\n') && text.length > 160) {
    return fallback;
  }
  if (/command failed:|spawn |execfile|at\s+\w+\s*\(/i.test(text)) {
    return fallback;
  }
  if (text.length > 220) {
    return fallback;
  }

  return text;
}
