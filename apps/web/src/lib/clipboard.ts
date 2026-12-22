/**
 * Copies text with the async clipboard API when the browser allows it, and
 * falls back to a hidden textarea (plain http or older browsers). Resolves
 * false when neither path works, so the caller can say so.
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Permission refused or insecure context: try the fallback below.
  }

  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '0';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const copied =
      typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
    area.remove();
    return copied;
  } catch {
    return false;
  }
}
