// Keyboard and VoiceOver access to the window's action links, and focus in its dialog (#sheet).
//
// The pages write their small actions as <a class="link" data-…> with no href (about 700 of them: "Get a key",
// "Activate", "Choose other files", "Show in Finder"), and one click listener on the document answers them. An anchor
// with no href is not a control to the keyboard or to VoiceOver: Tab passes it, Return and Space do nothing, and it is
// read as plain text. The same goes for an element given a control's role (button, checkbox, switch, radio, menu
// item) with no tabindex. Here, in one place, each of them becomes one: role="button" unless the page gave a role,
// tabindex="0", and Return or Space sends the click the pointer sends, so the page's own listener answers it and
// nothing is handled twice. Space does not scroll the page. A control that says it is disabled keeps out of the Tab
// order and answers no key. No look changes: the focus ring is base.css's :focus-visible.
//
// A control the page already made focusable (it has a tabindex) is left alone: its page has its own keys for it
// (ui/look/plain.js, the settings rows, the checkboxes). What this file took on carries data-ok-key.
//
// Markup put in later is found by one MutationObserver, which looks only inside what was added (never the whole
// document again) and at two attributes (disabled, aria-disabled). Nothing runs per frame.
//
// The dialog: sheet() (ui/proto/core.js) and the files that wrap it only switch #sheet's "on" class and its content, so
// that is what is watched. When it opens, focus goes into it and everything beside it (but the scrim, which closes it)
// is inert; Tab stays inside; when it closes, focus goes back to what opened it. Escape closes a sheet as before
// (ui/proto/main.js). The could-not-start notice (ui/data/wiring.js) is not a sheet and is not touched.
(function (window) {
  'use strict';
  const OWN = 'data-ok-key';
  const NATIVE = 'button,input,select,textarea,summary,a[href]';
  const ROLES = ['button', 'checkbox', 'switch', 'radio', 'menuitem', 'menuitemcheckbox', 'menuitemradio'];
  const CONTROL = ['a:not([href]):not([download])', ...ROLES.map(role => `[role="${role}"]:not(${NATIVE})`)].map(s => `${s}:not([tabindex])`).join(',');
  const STOPS = 'a[href],button,input,select,textarea,summary,[tabindex],[contenteditable]';
  const DISABLED = ['disabled', 'aria-disabled'];

  const off = el => el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true';
  const reach = el => { const want = off(el) ? '-1' : '0'; if (el.getAttribute('tabindex') !== want) el.setAttribute('tabindex', want); };
  function own(el) {
    if (!el.hasAttribute('role')) el.setAttribute('role', 'button');
    el.setAttribute(OWN, '');
    reach(el);
  }
  // Every control in `root` (and `root` itself) that is not yet one to the keyboard. Returns how many it took on.
  function mark(root) {
    let taken = 0;
    if (typeof root.matches === 'function' && root.matches(CONTROL)) { own(root); taken++; }
    for (const el of root.querySelectorAll(CONTROL)) { own(el); taken++; }
    return taken;
  }

  // Return and Space on a control this file took on: the click the pointer sends, once. Listened for on <html> in the
  // capture phase: after the window's and the document's own capture listeners (the free-version guard, the closed
  // window, the pressed-control note in polish.js) and before the page's, which then never see the key.
  function keys(document) {
    document.documentElement.addEventListener('keydown', event => {
      if ((event.key !== 'Enter' && event.key !== ' ') || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
      const el = event.target;
      if (!el || el.nodeType !== 1 || !el.hasAttribute(OWN)) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat && !off(el)) el.click();
    }, true);
  }

  function watch(document) {
    const seen = new window.MutationObserver(records => {
      for (const record of records) {
        if (record.type === 'attributes') { if (record.target.hasAttribute(OWN)) reach(record.target); continue; }
        for (const node of record.addedNodes) if (node.nodeType === 1) mark(node);
      }
    });
    seen.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: DISABLED });
    return seen;
  }

  // A way back to a control: itself while it is still in the page. Pages are often drawn anew while a dialog is open,
  // so failing that, the control that stands where it stood: the same tag, id and data-* values, at the same place
  // among those. Nothing, when the page no longer has one.
  function again(document, el) {
    const quote = value => `"${String(value).replace(/["\\]/g, '\\$&')}"`;
    const like = el.id ? `[id=${quote(el.id)}]`
      : el.tagName.toLowerCase() + [...el.attributes].filter(a => /^data-/.test(a.name) && a.name !== OWN).map(a => `[${a.name}=${quote(a.value)}]`).join('');
    const place = [...document.querySelectorAll(like)].indexOf(el);
    return () => (el.isConnected ? el : place < 0 ? null : document.querySelectorAll(like)[place] || null);
  }

  // What Tab can stop on inside the dialog, in order.
  const stops = box => [...box.querySelectorAll(STOPS)].filter(el => !el.disabled && !off(el) && el.getAttribute('tabindex') !== '-1' && !el.closest('[hidden],[inert]') && el.getClientRects().length > 0);
  function dialog(document, box) {
    let open = false, opener = null, held = [];
    const inside = () => box.contains(document.activeElement);
    const enter = () => {
      // The dialog itself, not a control in it: VoiceOver reads the dialog, Tab goes to its first control, a Return
      // still on its way presses nothing, and no field is entered that the person did not choose (a focused field
      // lights up, and letting go of it can move the page under a click). A field the page chose itself is left.
      if (inside()) return;
      if (!box.hasAttribute('tabindex')) box.setAttribute('tabindex', '-1');
      box.focus({ preventScroll: true });
    };
    // After the key that opened it has run its course: a Return still on its way must not land on the dialog's button.
    const soon = () => window.setTimeout(() => { if (open) enter(); }, 0);
    const sync = () => {
      const on = box.classList.contains('on');
      if (on && !open) {
        open = true;
        const from = document.activeElement;
        opener = from && from !== document.body && !box.contains(from) ? again(document, from) : null;
        held = [...box.parentElement.children].filter(el => el !== box && el.id !== 'scrim' && !el.inert);
        for (const el of held) el.inert = true;
        soon();
      } else if (on) soon(); // another sheet took this one's place
      else if (open) {
        open = false;
        for (const el of held) el.inert = false;
        held = [];
        const to = opener && opener(), now = document.activeElement;
        opener = null;
        if (to && (!now || now === document.body || box.contains(now))) to.focus({ preventScroll: true });
      }
    };
    new window.MutationObserver(sync).observe(box, { attributes: true, attributeFilter: ['class'], childList: true });
    document.documentElement.addEventListener('keydown', event => {
      if (!open || event.key !== 'Tab' || event.metaKey || event.ctrlKey || event.altKey) return;
      // Every stop in turn, round and round. The step is taken here and not left to the browser: the Mac's web view
      // passes over buttons on Tab unless "Keyboard navigation" is on, and from the last stop it would leave the dialog.
      const all = stops(box), at = all.indexOf(document.activeElement), n = all.length;
      event.preventDefault();
      if (!n) return enter();
      all[event.shiftKey ? (at <= 0 ? n - 1 : at - 1) : (at + 1) % n].focus({ preventScroll: true });
    }, true);
    sync();
  }

  // The action bar's status line (#status) is a polite live region, as 1.0.190's dock status was. A screen reader is
  // told a live region each time it is written, also when the words are the same, and every tool writes the line on
  // every redraw. So a write that changes nothing is dropped here, in one place for all of them, as noticeHtml
  // (ui/proto/parity-pages.js) does for the notice: the same markup as the last write, or the same plain words as
  // are there now. Words that went and came back are written, and so said, again.
  function quiet(el) {
    const own = name => { for (let o = el; o; o = Object.getPrototypeOf(o)) { const d = Object.getOwnPropertyDescriptor(o, name); if (d) return d; } return null; };
    const html = own('innerHTML'), text = own('textContent');
    if (!html || !html.set || !html.get || !text || !text.set || !text.get || Object.prototype.hasOwnProperty.call(el, 'innerHTML')) return false;
    let last = null; // the markup last written, while nothing else has been written since
    Object.defineProperty(el, 'innerHTML', { configurable: true, get() { return html.get.call(this); },
      set(value) { const v = String(value); if (v === last) return; last = v; html.set.call(this, v); } });
    Object.defineProperty(el, 'textContent', { configurable: true, get() { return text.get.call(this); },
      set(value) { const v = value == null ? '' : String(value); if (!this.firstElementChild && text.get.call(this) === v) return; last = null; text.set.call(this, v); } });
    return true;
  }

  const started = new WeakSet();
  function start(document) {
    if (!document || !document.body || !document.documentElement || started.has(document)) return false;
    started.add(document);
    mark(document.body);
    keys(document);
    watch(document);
    const sheet = document.getElementById('sheet');
    if (sheet) dialog(document, sheet);
    const status = document.getElementById('status');
    if (status) quiet(status);
    return true;
  }

  window.OfficeKitKeys = Object.freeze({ OWN, CONTROL, mark, quiet, start });
  // Before the app's own start-up, so the links in the window's markup and everything drawn after are covered.
  const document = window.document;
  if (document && typeof document.addEventListener === 'function') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => start(document));
    else start(document);
  }
})(window);
