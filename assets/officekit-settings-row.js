/* The settings row: one component for every Settings screen (2026-12-10).
   Anatomy (styled once in officekit-setup.css): .ok-gs-row = .ok-setup-copy (title in <strong>, optional note in
   <small>) + controls. The copy grows and may shrink; controls keep their natural width and wrap below the copy
   when the row is narrow. Markup builders return strings with every text and attribute value escaped; the
   `controls`, `after` and `before` arguments are markup from these builders. The *Element builders make DOM nodes
   for screens that never parse markup. Wiring: a select's copy is its <label for>, a note it needs read with it is
   its aria-describedby, a switch is named by its label (aria-label), a segmented group by the copy title
   (aria-labelledby). */
(function (global) {
  'use strict';

  const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const ATTRIBUTE_NAME = /^[a-z][a-z0-9-]*$/;
  const COPY_TAGS = new Set(['span', 'label', 'div']);
  const SUB_TAGS = new Set(['div', 'h3']);

  const escape = value => String(value).replace(/[&<>"']/g, ch => ESCAPES[ch]);
  const given = value => value !== undefined && value !== null;

  function checkTag(tag, allowed) {
    if (!allowed.has(tag)) throw new TypeError(`Unsupported settings row tag: ${tag}`);
    return tag;
  }

  /** ` name="value"` pairs in order; true is a bare attribute; null, undefined and false are left out. */
  function attrs(map = {}) {
    return Object.entries(map || {}).map(([name, value]) => {
      if (!ATTRIBUTE_NAME.test(name)) throw new TypeError(`Unsupported attribute name: ${name}`);
      if (!given(value) || value === false) return '';
      return value === true ? ` ${name}` : ` ${name}="${escape(value)}"`;
    }).join('');
  }

  /** The copy: a title and an optional note. noteClass '' is kept as class="" (rows that toggle it to warn). */
  function copy({ label, note, noteClass, noteId, labelId, tag = 'span', htmlFor } = {}) {
    checkTag(tag, COPY_TAGS);
    const open = tag === 'label' && given(htmlFor) ? `<label for="${escape(htmlFor)}" class="ok-setup-copy">` : `<${tag} class="ok-setup-copy">`;
    const small = given(note) ? `<small${attrs({ id: noteId, class: noteClass })}>${escape(note)}</small>` : '';
    return `${open}<strong${attrs({ id: labelId })}>${escape(label)}</strong>${small}</${tag}>`;
  }

  function row({ copy: copyMarkup = '', controls = '', rowAttrs, className } = {}) {
    return `<div class="ok-gs-row${className ? ` ${escape(className)}` : ''}"${attrs(rowAttrs)}>${copyMarkup}${controls}</div>`;
  }

  /** A switch: the whole row is the label of the toggle (its accessible name is the title). */
  function switchRow({ label, note, noteClass, key, input, checked = false, disabled = false, after = '', rowAttrs } = {}) {
    const keyMarkup = key ? `<span class="ok-setup-key">${escape(key)}</span>` : '';
    const toggle = `<input class="toggle" type="checkbox"${attrs(input)}${attrs({ 'aria-label': label, checked, disabled })}>`;
    return `<div class="ok-gs-row"${attrs(rowAttrs)}><label class="ok-gs-tool">${copy({ label, note, noteClass })}${keyMarkup}${toggle}</label>${after}</div>`;
  }

  /** options: [[value, text], …]; the option equal to `value` is selected. */
  function select({ options = [], value, className = 'select select-sm', attrs: selectAttrs } = {}) {
    const items = options.map(([optionValue, text]) => `<option value="${escape(optionValue)}"${given(value) && String(optionValue) === String(value) ? ' selected' : ''}>${escape(text)}</option>`).join('');
    return `<select class="${escape(className)}"${attrs(selectAttrs)}>${items}</select>`;
  }

  function selectRow({ id, label, note, noteId, options, value, className = 'select select-sm ok-gs-select', attrs: selectAttrs, rowAttrs } = {}) {
    const describedBy = given(note) && noteId ? noteId : undefined;
    return row({
      rowAttrs,
      copy: copy({ tag: 'label', htmlFor: id, label, note, noteId: describedBy }),
      controls: select({ options, value, className, attrs: { id, 'aria-describedby': describedBy, ...selectAttrs } }),
    });
  }

  /** A row action: small, outlined, never one of the page's counted buttons (AGENTS.md button limit). */
  function actionButton({ text, attrs: buttonAttrs, className } = {}) {
    return `<button type="button" class="btn btn-sm ok-row-action${className ? ` ${escape(className)}` : ''}"${attrs(buttonAttrs)}>${escape(text)}</button>`;
  }

  function actionRow({ label, note, noteClass, labelId, button, before = '', rowAttrs, className } = {}) {
    return row({ className, rowAttrs, copy: copy({ label, note, noteClass, labelId }), controls: `${before}${button ? actionButton(button) : ''}` });
  }

  /** buttons: [{ text, attrs }]; pass aria-pressed as the string 'true' or 'false'. */
  function segmented({ labelledBy, buttons = [] } = {}) {
    const items = buttons.map(button => `<button type="button" class="ok-segment"${attrs(button.attrs)}>${escape(button.text)}</button>`).join('');
    return `<div class="ok-segmented" role="group"${attrs({ 'aria-labelledby': labelledBy })}>${items}</div>`;
  }

  function subHeading(text, { tag = 'div' } = {}) {
    checkTag(tag, SUB_TAGS);
    return `<${tag} class="ok-gs-sub">${escape(text)}</${tag}>`;
  }

  // DOM builders: text only through textContent.
  function element(tag, text, className) {
    const node = global.document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  /** control: one node or a list. A label copy points at the control with htmlFor (labelFor). */
  function rowElement({ id, label, note, control, copyTag = 'label', labelFor } = {}) {
    checkTag(copyTag, COPY_TAGS);
    const wrap = element('div', '', 'ok-gs-row');
    if (id) wrap.id = id;
    const copyNode = element(copyTag, '', 'ok-setup-copy');
    if (copyTag === 'label' && labelFor) copyNode.htmlFor = labelFor;
    copyNode.append(element('strong', label));
    if (note) copyNode.append(element('small', note));
    wrap.append(copyNode, ...[].concat(control ?? []));
    return wrap;
  }

  function subHeadingElement(text, tag = 'h3') {
    return element(checkTag(tag, SUB_TAGS), text, 'ok-gs-sub');
  }

  global.OfficeKitSettingsRow = Object.freeze({
    escape, attrs, copy, row, switchRow, select, selectRow, actionButton, actionRow, segmented, subHeading,
    rowElement, subHeadingElement,
  });
})(window);
