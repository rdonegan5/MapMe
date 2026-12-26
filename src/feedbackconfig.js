// CloudLink feedback (feedback.js, copied from the Cortex repo; don't edit it here).
// Paste the "Feedback address" from Cortex > Settings > CloudLink into FEEDBACK_ENDPOINT.
// While it is empty the button stays hidden and nothing is sent.
export const FEEDBACK_ENDPOINT = 'https://cortex-cloudlink.rdonegan2005.workers.dev/api/feedback/63a319df911593f7962f6989';
export const FEEDBACK_APP = 'mapme';
export const FEEDBACK_VERSION = '0.1.0'; // bump with package.json when shipping

// MapMe's look for the feedback form. The widget lives in a shadow root, but CSS custom
// properties inherit into it, so these use the app's own tokens (and follow its dark mode).
// The widget's floating tab is hidden: the "Feedback" button sits in the panel's bottom row
// beside Settings, so nothing floats over the map, the stops or the bottom sheet.
export const FEEDBACK_CSS = `
.tab { display: none !important; }
* { font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
.panel {
  left: 416px; right: auto;
  bottom: calc(16px + env(safe-area-inset-bottom, 0px));
  width: min(340px, calc(100vw - 32px));
  background: var(--panel, #e7e3db); color: var(--ink, #24272b);
  border-radius: var(--radius, 22px); box-shadow: var(--shadow, 0 10px 34px rgba(20,24,30,.14));
  border: 1px solid var(--line, #d3cec5);
  padding: 16px 18px; font-size: 14px; z-index: 30;
}
.head { font-size: 16px; font-weight: 650; }
.x { color: var(--muted, #5d6066); border-radius: 999px; padding: 2px 8px; }
.x:hover { background: var(--field, #dcd8cf); }
select, textarea {
  background: var(--field, #dcd8cf); color: var(--ink, #24272b);
  border: 1px solid var(--field-line, #c7c1b6); border-radius: 12px; padding: 9px 11px;
}
select:focus, textarea:focus { outline: none; border-color: var(--accent, #34d399);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent, #34d399) 22%, transparent); }
button:focus-visible { outline: 2px solid var(--accent, #34d399); outline-offset: 2px; }
.fine { color: var(--muted, #5d6066); }
.msg { color: var(--error-ink, #8f2a20); }
.send { border-radius: 999px; padding: 9px 18px; background: var(--accent-strong, #34d399); color: var(--accent-ink, #053d2a); }
.send:hover { background: var(--accent-hover, #2bc48b); }
@media (max-width: 760px) {
  .panel { left: 50%; transform: translateX(-50%); bottom: auto;
    top: calc(12px + env(safe-area-inset-top, 0px)); max-height: calc(100dvh - 24px - env(safe-area-inset-top, 0px)); overflow-y: auto; }
}
`;

export function mountFeedback(win = globalThis) {
  const fb = win.CortexFeedback;
  if (!FEEDBACK_ENDPOINT || !fb || !fb.mount) return false;
  const inst = fb.mount({ endpoint: FEEDBACK_ENDPOINT, app: FEEDBACK_APP, version: FEEDBACK_VERSION });
  const root = inst && inst.host && inst.host.shadowRoot;
  if (root) {
    try {
      const sheet = new win.CSSStyleSheet();
      sheet.replaceSync(FEEDBACK_CSS);
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
    } catch {
      const s = win.document.createElement('style');
      s.textContent = FEEDBACK_CSS;
      root.appendChild(s);
    }
  }
  const btn = win.document && win.document.getElementById('feedbackbtn');
  if (btn && inst) {
    btn.hidden = false;
    btn.addEventListener('click', () => (inst.parts.panel.hidden ? inst.open() : inst.close()));
    // keep the button's pressed state in step with the form (Esc, ×, auto-close after sending)
    new win.MutationObserver(() => btn.setAttribute('aria-expanded', String(!inst.parts.panel.hidden)))
      .observe(inst.parts.panel, { attributes: true, attributeFilter: ['hidden'] });
  }
  return true;
}
