// CloudLink feedback tab (feedback.js, copied from the Cortex repo; don't edit it here).
// Paste the "Feedback address" from Cortex > Settings > CloudLink into FEEDBACK_ENDPOINT.
// While it is empty the tab stays hidden and nothing is sent.
export const FEEDBACK_ENDPOINT = 'https://cortex-cloudlink.rdonegan2005.workers.dev/api/feedback/63a319df911593f7962f6989';
export const FEEDBACK_APP = 'mapme';
export const FEEDBACK_VERSION = '0.1.0'; // bump with package.json when shipping

export function mountFeedback(win = globalThis) {
  const fb = win.CortexFeedback;
  if (!FEEDBACK_ENDPOINT || !fb || !fb.mount) return false;
  fb.mount({ endpoint: FEEDBACK_ENDPOINT, app: FEEDBACK_APP, version: FEEDBACK_VERSION });
  return true;
}
