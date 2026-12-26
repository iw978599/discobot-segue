import { mixScore } from './mix/mixScore';
import type { MixSet, Plan } from './mix/plan';

// Hands a finished mix to Mirrorball, in a tab beside this one on the same site. It goes from tab to tab and is
// never uploaded, which is why this tab has to stay open until it has arrived.
const MIRRORBALL = new URL('/discobot-mirrorball/', location.href);
export function watch(set: MixSet, plan: Plan, sound: Blob, say: (text: string) => void) {
  const id = [...crypto.getRandomValues(new Uint8Array(8))].map(byte => byte.toString(16).padStart(2, '0')).join('');
  const channel = new BroadcastChannel(`mirrorball-mix-${id}`), over = setTimeout(() => channel.close(), 120000);
  channel.onmessage = ({ data }) => {
    if (data?.type === 'ready') channel.postMessage({ type: 'mix', score: mixScore(set, plan), sound });
    else if (data?.type === 'taken') { clearTimeout(over); channel.close(); say('Mirrorball has the mix. Press Play there, or make a video of it.'); }
  };
  if (!open(`${MIRRORBALL}#mix=${id}`, '_blank', 'popup=no')) { clearTimeout(over); channel.close(); say('The browser stopped the new tab. Allow pop-ups for this page and press it again.'); return; }
  say('Opening Mirrorball. Keep this tab open until the mix is there.');
}
