// LearnHarness 0.7.0 compatibility adapter: the public SDK has no paperclip
// contribution point. Host DOM selectors are confined to the desktop
// paperclip/composer compatibility adapter and its opener lookup.
const MENU = '[data-testid="attachment-popup"][role="menu"]';
const COMPOSER = '[data-attachment-composer]';
const OPTIONS_CONTROL_SELECTOR = 'button, input, select, textarea, [role="switch"], [role="combobox"]';
const INTERACTIVE_CONTROL_SELECTOR = `${OPTIONS_CONTROL_SELECTOR}, a[href], [role="button"], [role="menuitem"]`;
const NATIVE_FOCUSABLE_SELECTOR = 'button, input, select, textarea, a[href]';
const ARMED = 'data-learnharness-wikipedia-armed';
const OPENING_DRAFT = path => path === '/' || path === '/chat/new';
const CHAT_ROUTE = /^\/chat\/([^/]+)$/;
const SETTINGS_KEY = 'learnharness-wikipedia.preferences';
const COUNTS = Array.from({ length: 10 }, (_, index) => index + 1);
const ARTICLE_COUNTS = COUNTS.slice(0, 5);
const OPTIONS_NAV_KEYS = new Set(['ArrowDown', 'ArrowUp', 'Home', 'End']);

function isInteractiveControl(element) {
  return !!element && typeof element.matches === 'function' && element.matches(INTERACTIVE_CONTROL_SELECTOR);
}

// One eligibility rule for keyboard traversal, options controls, and focus-return lookup.
function isEligibleControl(element) {
  return !!element &&
    element !== document.body && element !== document.documentElement &&
    element.isConnected !== false &&
    typeof element.focus === 'function' &&
    !element.matches?.('[disabled], [aria-disabled="true"]') &&
    !element.closest?.('[hidden], [inert], [aria-disabled="true"]');
}

function optionsControls(fields) {
  return [...fields.querySelectorAll(OPTIONS_CONTROL_SELECTOR)].filter(isEligibleControl);
}

function ensureFocusableFallback(element) {
  if (!element.matches?.(NATIVE_FOCUSABLE_SELECTOR) && !element.hasAttribute('tabindex')) {
    element.setAttribute('tabindex', '-1');
  }
  return element;
}

function findFocusReturnFallback(anchor, composer) {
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

function composerAnchors() {
  return [...document.querySelectorAll(`${COMPOSER} [data-testid="attach-files"]:not([aria-disabled="true"])`)];
}

function nearestComposer(element) {
  return element && typeof element.closest === 'function' ? element.closest(COMPOSER) : null;
}

/** Resolve the action's active composer/anchor pair once for both open and reconcile paths. */
function resolveComposerContext() {
  const anchors = composerAnchors();
  const activeComposer = nearestComposer(document.activeElement);
  const anchor = anchors.find(button => nearestComposer(button) === activeComposer) ?? anchors[0] ?? null;
  const composer = nearestComposer(anchor) ?? activeComposer ?? document.querySelector(COMPOSER) ?? null;
  return { anchors, anchor, composer };
}

function readPreferences() {
  try {
    const value = JSON.parse(window.localStorage.getItem(SETTINGS_KEY));
    if (COUNTS.includes(value?.min) && COUNTS.includes(value?.max) && value.min <= value.max && typeof value.split === 'boolean') {
      return { min: value.min, max: value.max, split: value.split, perSearch: ARTICLE_COUNTS.includes(value.perSearch) ? value.perSearch : 1 };
    }
  } catch { /* storage is optional */ }
  return { min: 1, max: 3, perSearch: 1, split: true };
}

function hasNativeOpening(route) {
  const id = CHAT_ROUTE.exec(route)?.[1];
  if (!id) return false;
  try {
    // Only inherit the toggle when the host has written a same-tab handoff.
    const entry = JSON.parse(window.sessionStorage.getItem(`lh.openingPrompt.${id}`));
    return typeof entry?.text === 'string' && Boolean(entry.text.trim()) && typeof entry.attempted === 'boolean';
  } catch {
    return false;
  }
}

function quotePath(path) {
  if (typeof path !== 'string' || !(/^(?:\/|~\/|[a-z]:[\\/]|\\\\)/i.test(path)) || /[\x00-\x1f\x7f-\x9f\u2028\u2029]/u.test(path)) {
    throw new Error('Wikipedia did not return a valid attachment path.');
  }
  const width = Math.max(1, ...Array.from(path.matchAll(/`+/g), match => match[0].length + 1));
  const fence = '`'.repeat(width);
  const pad = path.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${path}${pad}${fence}`;
}

export function activate(ctx) {
  let armed;
  let lastRoute = ctx.app.pathname();
  let item;
  let marked;
  let dialog;
  let updateOptions;
  let fallbackInvoker;
  let preferences = readPreferences();

  function ensureFallbackInvoker() {
    if (fallbackInvoker?.isConnected) return fallbackInvoker;
    fallbackInvoker = document.createElement('div');
    fallbackInvoker.tabIndex = -1;
    fallbackInvoker.setAttribute('data-learnharness-wikipedia-invoker', '');
    fallbackInvoker.style.cssText = 'position:fixed;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;clip-path:inset(50%);';
    document.body.append(fallbackInvoker);
    return fallbackInvoker;
  }

  function openOptions({ anchor = null, route = syncRoute(), composer = null, fromMenu = false } = {}) {
    if (dialog) return;
    if (anchor && (fromMenu || anchor.getAttribute?.('aria-expanded') === 'true')) {
      anchor.click(); // close the host paperclip popup before opening the modal
      anchor.focus({ preventScroll: true }); // host dialog restores focus to the surviving paperclip
    }
    const canArm = Boolean(composer && composer.isConnected !== false);
    if (!canArm && armed?.route === route) {
      armed = undefined;
      reconcile();
    }
    // If the action was invoked from body focus (e.g. a controller shortcut),
    // seed a real invoker before openDialog captures the opener.
    if (!isEligibleControl(document.activeElement)) {
      const fallback = findFocusReturnFallback(anchor, composer) ?? ensureFallbackInvoker();
      fallback.focus({ preventScroll: true });
    }
    const openerAtOpen = document.activeElement;
    dialog = ctx.ui.openDialog({
      title: 'Wikipedia',
      onClose() { dialog = undefined; },
      content(container, signal) {
        const doc = container.ownerDocument;
        const root = doc.createElement('div');
        root.className = 'lh-wikipedia-options';
        const heading = doc.createElement('h2');
        heading.className = 'lh-wikipedia-dialog-title';
        heading.textContent = 'Wikipedia';
        const fields = doc.createElement('div');
        fields.className = 'lh-wikipedia-options-fields';
        const hint = doc.createElement('p');
        hint.className = 'lh-wikipedia-options-hint';
        hint.textContent = '↑/↓ move · Enter/Space change · Esc close';
        root.append(heading);
        if (!canArm) {
          const unavailable = doc.createElement('p');
          unavailable.className = 'lh-wikipedia-options-unavailable';
          unavailable.textContent = 'Wikipedia can only be enabled from a message composer. Open options from a chat, Home, or New session.';
          root.append(unavailable);
        }
        root.append(fields, hint);
        container.append(root);
        let rows;
        const publish = () => rows.update(schema());
        const set = patch => {
          if (armed?.route !== route) return;
          preferences = { ...preferences, ...patch };
          try { window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(preferences)); } catch { /* prefer in-memory settings */ }
          publish();
        };
        const options = values => values.map(value => ({ value: String(value), label: String(value) }));
        const schema = () => ({ rows: [
          { key: 'enabled', type: 'toggle', label: 'Enable Wikipedia', description: canArm ? 'Look up sources for your next message. Search terms are sent to Wikipedia.' : 'Unavailable without a message composer. Open options from a chat, Home, or New session to enable it.', disabled: !canArm, value: canArm && armed?.route === route, onChange(value) {
            if (!canArm) return;
            if (syncRoute() !== route) return;
            if (value && !armed) armed = { route, composer };
            if (!value) armed = undefined;
            reconcile();
            publish();
          } },
          { key: 'min', type: 'dropdown', label: 'Minimum searches', description: 'The fewest distinct search terms the model must find before looking up articles.', value: String(preferences.min), options: options(COUNTS.filter(n => n <= preferences.max)), onChange(value) { set({ min: Number(value) }); } },
          { key: 'max', type: 'dropdown', label: 'Maximum searches', description: 'The most distinct search terms to try.', value: String(preferences.max), options: options(COUNTS.filter(n => n >= preferences.min)), onChange(value) { set({ max: Number(value) }); } },
          { key: 'perSearch', type: 'dropdown', label: 'Articles per search', description: 'How many unique articles to pull for each search term, before splitting files.', value: String(preferences.perSearch), options: options(ARTICLE_COUNTS), onChange(value) { set({ perSearch: Number(value) }); } },
          { key: 'split', type: 'toggle', label: 'Deconstruct files', description: 'Save the introduction and each main section as separate Markdown files. Subsections stay with their parent.', value: preferences.split, onChange(value) { set({ split: value }); } },
        ].map(row => row.key === 'enabled' ? row : { ...row, disabled: armed?.route !== route }) });
        rows = ctx.ui.mountSettingsRows(fields, schema(), { signal });
        updateOptions = publish;

        let initialFocusDone = false;
        let timer;
        let disposed = false;
        const controls = () => optionsControls(fields);
        const focusFirstControl = () => {
          if (disposed || signal.aborted || initialFocusDone) return;
          const list = controls();
          if (!list.length) return;
          const active = doc.activeElement;
          const inContent = !!active && root.contains(active);
          if (inContent && list.some(control => control === active || control.contains(active))) {
            initialFocusDone = true;
            return;
          }
          // Replace body/opener/heading/surface-frame focus, but do not steal
          // focus from another interactive host-dialog control.
          if (active && active !== doc.body && active !== doc.documentElement && active !== openerAtOpen && !inContent) {
            if (isInteractiveControl(active)) return;
          }
          initialFocusDone = true;
          list[0].focus({ preventScroll: true });
        };
        const scheduleInitialFocus = () => {
          if (disposed || signal.aborted || initialFocusDone || timer !== undefined) return;
          timer = setTimeout(() => { timer = undefined; focusFirstControl(); }, 0);
        };
        const observer = new MutationObserver(() => { focusFirstControl(); });
        observer.observe(fields, { childList: true, subtree: true });
        const onKeyDown = event => {
          if (disposed || signal.aborted || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
          if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !OPTIONS_NAV_KEYS.has(event.key)) return;
          const target = event.target;
          if (!target || typeof target.closest !== 'function' || !root.contains(target)) return;
          if (target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
          const list = controls();
          if (!list.length) return;
          const index = list.findIndex(control => control === target || control.contains(target));
          let next;
          if (event.key === 'Home') next = 0;
          else if (event.key === 'End') next = list.length - 1;
          else if (event.key === 'ArrowDown') next = index < 0 ? 0 : (index + 1) % list.length;
          else next = index < 0 ? list.length - 1 : (index - 1 + list.length) % list.length;
          event.preventDefault();
          event.stopPropagation();
          initialFocusDone = true;
          list[next].focus({ preventScroll: true });
        };
        root.addEventListener('keydown', onKeyDown);
        const cleanup = () => {
          if (disposed) return;
          disposed = true;
          if (timer !== undefined) { clearTimeout(timer); timer = undefined; }
          observer.disconnect();
          root.removeEventListener('keydown', onKeyDown);
          signal.removeEventListener('abort', cleanup);
          if (updateOptions === publish) updateOptions = undefined;
          rows.dispose();
          root.remove();
        };
        signal.addEventListener('abort', cleanup, { once: true });
        scheduleInitialFocus();
        focusFirstControl();
        return cleanup;
      },
    }, { signal: ctx.signal });
  }

  function openOptionsFromAction() {
    if (dialog) return;
    const route = syncRoute();
    const { anchor, composer } = resolveComposerContext();
    openOptions({ anchor, route, composer });
  }

  function syncRoute() {
    const route = ctx.app.pathname();
    if (route !== lastRoute) {
      dialog?.dispose();
      dialog = undefined;
      const launchAge = Date.now() - (armed?.launchedAt ?? 0);
      if (armed?.route === lastRoute && OPENING_DRAFT(lastRoute) && launchAge < 120_000 && !OPENING_DRAFT(route) && hasNativeOpening(route)) {
        // Tentative handoff; only a fresh session's opening submission may use it.
        armed.route = route;
        armed.opening = true;
      } else {
        armed = undefined;
      }
      lastRoute = route;
    }
    return route;
  }

  function recordLaunch(event) {
    const route = syncRoute();
    if (!armed || armed.route !== route || !OPENING_DRAFT(route)) return;
    // Home handles unmodified Enter itself, rather than dispatching submit.
    const composer = event.target?.closest?.(COMPOSER);
    if (composer !== armed.composer) return;
    if (event.type === 'submit' || (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.target.closest('[data-file-path-input]'))) {
      const draft = composer.querySelector('[data-file-path-input]');
      if (draft?.getAttribute('data-empty') === 'false') armed.launchedAt = Date.now();
    }
  }

  function reconcile() {
    if (ctx.signal.aborted) return;
    const route = syncRoute();
    const anchors = composerAnchors();
    const anchor = anchors.find(button => button.getAttribute('aria-expanded') === 'true');
    const selectedAnchor = armed?.route === route ? anchors.find(button => !OPENING_DRAFT(route) || button.closest(COMPOSER) === armed.composer) : undefined;
    if (marked !== selectedAnchor) {
      marked?.removeAttribute(ARMED);
      selectedAnchor?.setAttribute(ARMED, '');
      marked = selectedAnchor;
    }
    const menus = document.querySelectorAll(MENU);
    const menu = anchor && menus.length === 1 ? menus[0] : undefined;
    if (!menu || menu.querySelectorAll('button[role="menuitem"]:not(.lh-wikipedia-menu-item)').length !== 2) {
      item?.remove();
      return;
    }
    if (item?.parentElement !== menu) {
      item?.remove();
      item = document.createElement('button');
      item.type = 'button';
      item.setAttribute('role', 'menuitem');
      item.setAttribute('aria-haspopup', 'dialog');
      item.className = 'lh-wikipedia-menu-item';
      item.textContent = 'Wikipedia…';
      item.addEventListener('click', () => {
        const current = syncRoute();
        const composer = nearestComposer(anchor);
        if (current !== route || !composer || !anchor.isConnected || anchor.getAttribute('aria-expanded') !== 'true') return;
        openOptions({ anchor, route, composer, fromMenu: true });
      });
      menu.append(item);
    }
    const checked = String(armed?.route === route);
    if (item.dataset.enabled !== checked) item.dataset.enabled = checked;
  }

  const unregister = ctx.registerSubmissionInterceptor({
    id: 'wikipedia-attachment',
    async intercept(input, context) {
      if (input.type !== 'text' || !input.content.text.trim()) return;
      const route = syncRoute();
      const selection = armed;
      if (!selection || selection.route !== route || CHAT_ROUTE.exec(route)?.[1] !== context.sessionId) return;
      if (selection.opening && context.messages.some(message => message.role === 'user' || message.role === 'assistant')) {
        armed = undefined;
        reconcile();
        return;
      }
      context.signal.throwIfAborted();
      const result = await ctx.call('attach', { text: input.content.text, ...preferences });
      context.signal.throwIfAborted();
      if (armed !== selection || syncRoute() !== route) throw new Error('Wikipedia was toggled off. Send again without it.');
      if (!Array.isArray(result?.paths) || !result.paths.length) throw new Error('Wikipedia did not return any attachment paths.');
      const references = result.paths.map(quotePath).join('\n');
      context.onAccepted(() => {
        if (armed === selection) { armed = undefined; reconcile(); updateOptions?.(); }
      });
      return { ...input, content: { ...input.content, text: `${input.content.text}\n\n${references}` } };
    },
  });

  const unregisterAction = typeof ctx.registerAction === 'function'
    ? ctx.registerAction({
      id: 'open-options',
      name: 'Wikipedia options',
      shortcut: { scope: 'app', defaultBinding: 'alt+shift+w' },
      run() { openOptionsFromAction(); },
    })
    : () => {};

  const observer = new MutationObserver(reconcile);
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-expanded'] });
  document.addEventListener('submit', recordLaunch, true);
  document.addEventListener('keydown', recordLaunch, true);
  reconcile();
  return () => {
    observer.disconnect();
    document.removeEventListener('submit', recordLaunch, true);
    document.removeEventListener('keydown', recordLaunch, true);
    unregister();
    unregisterAction();
    dialog?.dispose();
    dialog = undefined;
    item?.remove();
    marked?.removeAttribute(ARMED);
    fallbackInvoker?.remove();
    fallbackInvoker = undefined;
    armed = undefined;
  };
}
