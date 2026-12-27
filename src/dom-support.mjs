/** Host-DOM compatibility helpers shared by the options dialog and action entry. */
export const ANCHOR = 'button[data-testid="attach-files"]';
export const MENU = '[data-testid="attachment-popup"][role="menu"]';
export const COMPOSER = '[data-attachment-composer]';
export const OPTIONS_CONTROL_SELECTOR = 'button, input, select, textarea, [role="switch"], [role="combobox"]';
export const INTERACTIVE_CONTROL_SELECTOR = `${OPTIONS_CONTROL_SELECTOR}, a[href], [role="button"], [role="menuitem"]`;
const NATIVE_FOCUSABLE_SELECTOR = 'button, input, select, textarea, a[href]';

export function isInteractiveControl(element) {
  return !!element && typeof element.matches === 'function' && element.matches(INTERACTIVE_CONTROL_SELECTOR);
}

// One eligibility rule for keyboard traversal, options controls, and focus-return lookup.
export function isEligibleControl(element) {
  return !!element &&
    element !== document.body && element !== document.documentElement &&
    element.isConnected !== false &&
    typeof element.focus === 'function' &&
    !element.matches?.('[disabled], [aria-disabled="true"]') &&
    !element.closest?.('[hidden], [inert], [aria-disabled="true"]');
}

export function optionsControls(fields) {
  return [...fields.querySelectorAll(OPTIONS_CONTROL_SELECTOR)].filter(isEligibleControl);
}

export function ensureFocusableFallback(element) {
  if (!element.matches?.(NATIVE_FOCUSABLE_SELECTOR) && !element.hasAttribute('tabindex')) {
    element.setAttribute('tabindex', '-1');
  }
  return element;
}

export function findFocusReturnFallback(anchor, composer) {
  const candidates = [
    anchor,
    composer?.querySelector?.('[data-file-path-input], input, textarea'),
    document.querySelector('[data-page-main-body]'),
    document.querySelector('main'),
    ...document.querySelectorAll(INTERACTIVE_CONTROL_SELECTOR),
  ];
  for (const element of candidates) {
    if (!isEligibleControl(element)) continue;
    return ensureFocusableFallback(element);
  }
  return null;
}

export function composerAnchors() {
  return [...document.querySelectorAll(`${COMPOSER} ${ANCHOR}:not([aria-disabled="true"])`)];
}

export function nearestComposer(element) {
  return element && typeof element.closest === 'function' ? element.closest(COMPOSER) : null;
}

/** Resolve the action's active composer/anchor pair once for both open and reconcile paths. */
export function resolveComposerContext() {
  const anchors = composerAnchors();
  const activeComposer = nearestComposer(document.activeElement);
  const anchor = anchors.find(button => nearestComposer(button) === activeComposer) ?? anchors[0] ?? null;
  const composer = nearestComposer(anchor) ?? activeComposer ?? document.querySelector(COMPOSER) ?? null;
  return { anchors, anchor, composer };
}
