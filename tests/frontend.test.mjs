import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { activate } from '../src/main.mjs';

function fixture(t, initialRoute = '/chat/chat_a') {
  const dom = new JSDOM(`<main data-attachment-composer><form><div data-file-path-input contenteditable="true" data-empty="false">Teach me about topology</div><button type="button" data-testid="attach-files" aria-expanded="true">Attach files</button></form></main>
    <div data-testid="attachment-popup" role="menu"><button role="menuitem">Files</button><button role="menuitem">Folder</button></div>
    <div data-page-main-body data-testid="page-main"></div>`, { url: 'https://localhost/' });
  const { window } = dom;
  const previous = { document: globalThis.document, MutationObserver: globalThis.MutationObserver, window: globalThis.window };
  globalThis.window = window;
  globalThis.document = window.document;
  globalThis.MutationObserver = window.MutationObserver;
  let route = initialRoute;
  let definition, accepted, rows, closeDialog, dialogOpener;
  let calls = 0;
  let actions = [];
  const controller = new AbortController();
  const input = { type: 'text', content: { text: 'Teach me about topology `/home/me/notes.pdf`', images: [] } };
  const paths = ['/home/me/Wikipedia - Topology (13).md', '/home/me/v`2/Wikipedia - Manifold (14).md'];
  function turn(sessionId = 'chat_a', messages = []) {
    accepted = undefined;
    return definition.intercept(input, { signal: controller.signal, sessionId, messages, onAccepted(next) { accepted = next; } });
  }
  const context = {
    signal: controller.signal, app: { pathname: () => route },
    ui: {
      openDialog(props) {
        const content = document.createElement('div');
        document.body.append(content);
        dialogOpener = document.activeElement;
        const disposeContent = props.content(content, controller.signal);
        let disposed = false;
        const dispose = () => {
          if (disposed) return;
          disposed = true;
          disposeContent?.();
          content.remove();
          if (dialogOpener && dialogOpener.isConnected && typeof dialogOpener.focus === 'function') dialogOpener.focus();
        };
        closeDialog = () => { props.onClose(); dispose(); };
        return { dispose };
      },
      mountSettingsRows(container, schema) {
        let current = schema;
        const buttons = new Map();
        const render = () => {
          rows = current.rows;
          const ordered = [];
          for (const row of current.rows) {
            let button = buttons.get(row.key);
            if (!button) {
              button = document.createElement('button');
              button.type = 'button';
              button.dataset.rowKey = row.key;
              button.addEventListener('click', () => {
                const now = current.rows.find(entry => entry.key === row.key);
                if (!now || now.disabled) return;
                if (now.type === 'toggle') now.onChange(!now.value);
              });
              buttons.set(row.key, button);
            }
            button.disabled = Boolean(row.disabled);
            button.textContent = row.label;
            ordered.push(button);
          }
          const children = [...container.children];
          if (children.length !== ordered.length || children.some((child, index) => child !== ordered[index])) container.replaceChildren(...ordered);
        };
        render();
        return { update(value) { current = value; render(); }, dispose() { rows = undefined; container.replaceChildren(); buttons.clear(); } };
      },
    },
    registerAction(action) {
      actions.push(action);
      return () => { actions = actions.filter(item => item !== action); };
    },
    registerSubmissionInterceptor(value) { definition = value; return () => { definition = undefined; }; },
    async call(operation, payload) {
      calls++;
      assert.equal(operation, 'attach');
      assert.equal(payload.text, input.content.text);
      assert.deepEqual([payload.min, payload.max, payload.split], [1, 3, true]);
      return { paths };
    },
  };
  let cleanup = activate(context);
  t.after(() => { cleanup(); dom.window.close(); Object.assign(globalThis, previous); });
  return {
    input, paths, turn, window,
    cleanup() { cleanup(); },
    reactivate() { cleanup(); cleanup = activate(context); },
    get option() { return document.querySelector('.lh-wikipedia-menu-item'); },
    get actions() { return actions; },
    action(id = 'open-options') { return actions.find(action => action.id === id); },
    runAction(id = 'open-options') {
      return this.action(id)?.run({ placement: 'keyboard', surface: 'app', pathname: route });
    },
    open() { this.option.click(); },
    close() { closeDialog(); },
    arm() { this.open(); this.row('enabled').onChange(true); this.close(); },
    row(key) { return rows?.find(row => row.key === key); },
    button(key) { return document.querySelector(`button[data-row-key="${key}"]`); },
    get anchor() { return document.querySelector('button[data-testid="attach-files"]'); },
    get inputField() { return document.querySelector('[data-file-path-input]'); },
    get pageMain() { return document.querySelector('[data-page-main-body]'); },
    get calls() { return calls; },
    get opener() { return dialogOpener; },
    accept() { accepted(); },
    setRoute(next) { route = next; },
  };
}

test('native options are opt-in; original attachments are preserved and only acceptance disarms', async t => {
  const f = fixture(t);
  assert.equal(f.option.textContent, 'Wikipedia…');
  f.open();
  assert.equal(f.row('enabled').value, false);
  assert.equal(f.row('split').value, true);
  assert.equal(await f.turn(), undefined);
  assert.equal(f.calls, 0);
  f.row('enabled').onChange(true);
  assert.equal(f.row('enabled').value, true);
  f.close();
  assert.ok(f.anchor.hasAttribute('data-learnharness-wikipedia-armed'));
  const prepared = await f.turn();
  assert.equal(prepared.content.text, `${f.input.content.text}\n\n\`${f.paths[0]}\`\n\`\`${f.paths[1]}\`\``);
  assert.equal(f.option.dataset.enabled, 'true');
  f.accept();
  assert.equal(f.option.dataset.enabled, 'false');
  f.cleanup();
  assert.equal(f.option, null);
  assert.equal(f.anchor.hasAttribute('data-learnharness-wikipedia-armed'), false);
  assert.equal(document.querySelectorAll('button[role="menuitem"]').length, 2);
});

test('lookup settings are disabled when off and selections survive reactivation', t => {
  const f = fixture(t);
  const keys = ['min', 'max', 'perSearch', 'split'];
  f.open();
  assert.ok(keys.every(key => f.row(key).disabled));
  assert.ok(!f.row('enabled').disabled);
  f.row('enabled').onChange(true);
  assert.ok(keys.every(key => !f.row(key).disabled));
  f.row('max').onChange('8');
  f.row('min').onChange('4');
  f.row('perSearch').onChange('3');
  f.row('split').onChange(false);
  f.row('enabled').onChange(false);
  assert.ok(keys.every(key => f.row(key).disabled));
  f.close();
  f.reactivate();
  f.open();
  assert.equal(f.row('enabled').value, false);
  assert.ok(keys.every(key => f.row(key).disabled));
  assert.deepEqual(keys.map(key => f.row(key).value), ['4', '8', '3', false]);
});

test('home selection carries across a native submit only into a fresh opening and does not leak to other chats', async t => {
  const f = fixture(t, '/');
  f.arm();
  document.querySelector('form').dispatchEvent(new f.window.Event('submit', { bubbles: true }));
  f.window.sessionStorage.setItem('lh.openingPrompt.chat_a', JSON.stringify({ text: f.input.content.text, attempted: true }));
  f.setRoute('/chat/chat_a');
  assert.ok((await f.turn()).content.text.includes('Wikipedia'));
  f.setRoute('/chat/chat_b');
  assert.equal(await f.turn('chat_b'), undefined);
  assert.equal(f.calls, 1);
});

test('an unrelated existing chat cannot consume an armed opening', async t => {
  const f = fixture(t, '/');
  f.arm();
  document.querySelector('[data-file-path-input]').dispatchEvent(new f.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  f.window.sessionStorage.setItem('lh.openingPrompt.chat_a', JSON.stringify({ text: f.input.content.text, attempted: true }));
  f.setRoute('/chat/chat_a');
  assert.equal(await f.turn('chat_a', [{ role: 'assistant' }]), undefined);
  assert.equal(f.calls, 0);
});

test('the app-wide action opens keyboard options and returns focus to the active composer field', t => {
  const f = fixture(t);
  const action = f.action();
  assert.ok(action);
  assert.equal(action.name, 'Wikipedia options');
  assert.deepEqual(action.shortcut, { scope: 'app', defaultBinding: 'alt+shift+w' });
  f.anchor.setAttribute('aria-expanded', 'false');
  f.inputField.focus();
  assert.equal(document.activeElement, f.inputField);
  f.runAction();
  assert.ok(f.row('enabled'));
  assert.equal(f.row('enabled').value, false);
  assert.equal(f.opener, f.inputField);
  assert.equal(document.activeElement, f.button('enabled'));
  f.close();
  assert.equal(document.activeElement, f.inputField);
  assert.ok(f.option, 'the paperclip menu integration is preserved');
});

test('the action seeds the paperclip as opener when body had focus', t => {
  const f = fixture(t);
  f.anchor.setAttribute('aria-expanded', 'false');
  assert.equal(document.activeElement, document.body);
  f.runAction();
  assert.equal(f.opener, f.anchor);
  f.close();
  assert.equal(document.activeElement, f.anchor);
});

test('the action disables arming on a plugin view without a composer and keeps a valid return target', t => {
  const f = fixture(t, '/plugins/learnharness-wikipedia/demo');
  document.querySelector('[data-attachment-composer]').remove();
  document.querySelector('[data-testid="attachment-popup"]').remove();
  assert.equal(document.activeElement, document.body);
  f.runAction();
  assert.ok(f.row('enabled'));
  assert.equal(f.row('enabled').value, false);
  assert.equal(f.row('enabled').disabled, true);
  assert.equal(f.row('split').disabled, true);
  assert.equal(f.button('enabled').disabled, true);
  assert.match(document.querySelector('.lh-wikipedia-options-unavailable').textContent, /message composer/);
  f.row('enabled').onChange(true);
  assert.equal(f.row('enabled').value, false);
  assert.equal(document.querySelector('[data-learnharness-wikipedia-armed]'), null);
  assert.equal(f.opener, f.pageMain);
  assert.equal(document.activeElement, f.pageMain);
  f.close();
  assert.equal(document.activeElement, f.pageMain);
});

test('the options dialog moves focus with arrows and leaves Enter/Space to native controls', t => {
  const f = fixture(t);
  f.open();
  const enabled = f.button('enabled');
  assert.equal(document.activeElement, enabled);

  const send = key => {
    const event = new f.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    document.activeElement.dispatchEvent(event);
    return event;
  };

  // While off, only the Enable switch is an enabled control.
  const blocked = send('ArrowDown');
  assert.equal(blocked.defaultPrevented, true);
  assert.equal(document.activeElement, enabled);

  f.row('enabled').onChange(true);
  assert.ok(!f.button('min').disabled);
  f.button('enabled').focus();
  send('ArrowDown');
  assert.equal(document.activeElement, f.button('min'));
  send('ArrowDown');
  assert.equal(document.activeElement, f.button('max'));
  send('ArrowDown');
  assert.equal(document.activeElement, f.button('perSearch'));
  send('ArrowDown');
  assert.equal(document.activeElement, f.button('split'));
  send('ArrowDown');
  assert.equal(document.activeElement, f.button('enabled'));
  send('ArrowUp');
  assert.equal(document.activeElement, f.button('split'));
  send('Home');
  assert.equal(document.activeElement, f.button('enabled'));
  send('End');
  assert.equal(document.activeElement, f.button('split'));

  const enter = send('Enter');
  assert.equal(enter.defaultPrevented, false);
  const space = send(' ');
  assert.equal(space.defaultPrevented, false);

  const altDown = new f.window.KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true, cancelable: true });
  f.button('enabled').focus();
  f.button('enabled').dispatchEvent(altDown);
  assert.equal(altDown.defaultPrevented, false);
  assert.equal(document.activeElement, f.button('enabled'));
});

test('options traversal skips disabled, hidden, inert, and aria-disabled controls', t => {
  const f = fixture(t);
  f.open();
  f.row('enabled').onChange(true);
  const fields = document.querySelector('.lh-wikipedia-options-fields');
  const disabled = document.createElement('button');
  disabled.disabled = true;
  disabled.textContent = 'Disabled';
  const hiddenWrap = document.createElement('div');
  hiddenWrap.hidden = true;
  const hiddenButton = document.createElement('button');
  hiddenButton.textContent = 'Hidden';
  hiddenWrap.append(hiddenButton);
  const inertWrap = document.createElement('div');
  inertWrap.setAttribute('inert', '');
  const inertButton = document.createElement('button');
  inertButton.textContent = 'Inert';
  inertWrap.append(inertButton);
  const ariaWrap = document.createElement('div');
  ariaWrap.setAttribute('aria-disabled', 'true');
  const ariaButton = document.createElement('button');
  ariaButton.textContent = 'Aria disabled';
  ariaWrap.append(ariaButton);
  fields.append(disabled, hiddenWrap, inertWrap, ariaWrap);
  const send = key => {
    const event = new f.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    document.activeElement.dispatchEvent(event);
    return event;
  };
  f.button('split').focus();
  send('ArrowDown');
  assert.equal(document.activeElement, f.button('enabled'));
  f.button('enabled').focus();
  send('ArrowDown');
  assert.equal(document.activeElement, f.button('min'));
});

test('focus fallback skips disabled, hidden, inert, and aria-disabled controls and makes custom controls tabbable', t => {
  const f = fixture(t, '/plugins/learnharness-wikipedia/demo');
  document.querySelector('[data-attachment-composer]').remove();
  document.querySelector('[data-testid="attachment-popup"]').remove();
  f.pageMain.setAttribute('hidden', '');
  const disabled = document.createElement('button');
  disabled.disabled = true;
  disabled.textContent = 'Disabled';
  const hiddenWrap = document.createElement('div');
  hiddenWrap.hidden = true;
  const hiddenButton = document.createElement('button');
  hiddenButton.textContent = 'Hidden';
  hiddenWrap.append(hiddenButton);
  const inertWrap = document.createElement('div');
  inertWrap.setAttribute('inert', '');
  const inertButton = document.createElement('button');
  inertButton.textContent = 'Inert';
  inertWrap.append(inertButton);
  const ariaWrap = document.createElement('div');
  ariaWrap.setAttribute('aria-disabled', 'true');
  const ariaButton = document.createElement('button');
  ariaButton.textContent = 'Aria disabled';
  ariaWrap.append(ariaButton);
  const candidate = document.createElement('div');
  candidate.setAttribute('role', 'button');
  candidate.textContent = 'Usable fallback';
  document.body.append(disabled, hiddenWrap, inertWrap, ariaWrap, candidate);
  assert.equal(document.activeElement, document.body);
  f.runAction();
  assert.equal(f.opener, candidate);
  assert.equal(candidate.getAttribute('tabindex'), '-1');
  assert.equal(document.activeElement, candidate);
  f.close();
  assert.equal(document.activeElement, candidate);
});

test('arming through the keyboard action preserves the next-message attachment round trip', async t => {
  const f = fixture(t);
  f.anchor.setAttribute('aria-expanded', 'false');
  f.inputField.focus();
  f.runAction();
  f.row('enabled').onChange(true);
  f.close();
  assert.ok(f.anchor.hasAttribute('data-learnharness-wikipedia-armed'));
  const prepared = await f.turn();
  assert.equal(prepared.content.text, `${f.input.content.text}\n\n\`${f.paths[0]}\`\n\`\`${f.paths[1]}\`\``);
  assert.equal(f.calls, 1);
  f.accept();
  assert.equal(f.anchor.hasAttribute('data-learnharness-wikipedia-armed'), false);
});

test('arming through the keyboard action from a new-session draft carries into the fresh session', async t => {
  const f = fixture(t, '/chat/new');
  f.anchor.setAttribute('aria-expanded', 'false');
  assert.equal(document.activeElement, document.body);
  f.runAction();
  assert.equal(f.opener, f.anchor);
  assert.equal(f.row('enabled').value, false);
  f.row('enabled').onChange(true);
  f.close();
  assert.ok(f.anchor.hasAttribute('data-learnharness-wikipedia-armed'));
  document.querySelector('form').dispatchEvent(new f.window.Event('submit', { bubbles: true }));
  f.window.sessionStorage.setItem('lh.openingPrompt.chat_a', JSON.stringify({ text: f.input.content.text, attempted: true }));
  f.setRoute('/chat/chat_a');
  const prepared = await f.turn();
  assert.ok(prepared.content.text.includes('Wikipedia'));
  assert.equal(f.calls, 1);
  f.accept();
  assert.equal(f.anchor.hasAttribute('data-learnharness-wikipedia-armed'), false);
});
