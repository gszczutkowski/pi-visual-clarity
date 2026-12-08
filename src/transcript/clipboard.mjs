import { copyToClipboard } from '@earendil-works/pi-coding-agent';
import { getNativeClipboard } from '@earendil-works/pi-tui';

// A successful OSC 52 send is not a clipboard acknowledgement.
export async function copySource(text, native = getNativeClipboard(), fallback = copyToClipboard) {
  const remote = process.env.SSH_CONNECTION || process.env.SSH_CLIENT || process.env.MOSH_CONNECTION || process.env.PI_CLIPBOARD_OSC52 === '1';
  if (!remote && native?.setText && native?.getText) {
    try {
      await native.setText(text);
      if (await native.getText() === text) return 'confirmed';
    } catch { /* Let the host try its other supported transports. */ }
  }
  try { await fallback(text); return 'unconfirmed'; }
  catch { return 'failed'; }
}
