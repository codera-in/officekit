import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Regression: officekitShowCalculatorError called officekitDisableCalculationActions, which is defined
// nowhere. Every calculator error threw a ReferenceError before the message was shown, so the screen
// kept the previous valid result (found by calculator-flow.spec.mjs VAT malformed-response test in CI).
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const source = html.match(/function officekitShowCalculatorError\(container, error, options = \{\}\) \{[\s\S]*?\n        \}/)?.[0];

function fakeElement() {
  const element = {
    children: [], attributes: {}, className: '', textContent: '',
    classList: { remove() {}, add() {} },
    setAttribute(name, value) { element.attributes[name] = value; },
    removeAttribute(name) { delete element.attributes[name]; },
    append(...nodes) { element.children.push(...nodes); },
    appendChild(node) { element.children.push(node); return node; },
    replaceChildren(...nodes) { element.children = nodes; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest() { return null; },
    remove() {},
  };
  return element;
}

test('a calculator error renders its message even when no action-disabling helper exists', () => {
  assert.ok(source, 'error renderer found');
  const document = { createElement: () => fakeElement() };
  const window = {};
  const render = new Function('document', 'window', `${source}; return officekitShowCalculatorError;`)(document, window);
  const container = fakeElement();
  assert.doesNotThrow(() => render(container, new Error('Malformed response')));
  assert.equal(container.attributes.role, 'alert');
  const text = JSON.stringify(container.children.map(child => child.textContent));
  assert.match(text, /This calculation could not be completed\./);
});
