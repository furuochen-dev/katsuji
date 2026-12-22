/** 逐行熟语探针与候选行探针共用。避免在副本中构造、连接作者的自定义元素。 */
export const metricProperties = [
  'font-family', 'font-size', 'font-style', 'font-weight', 'font-stretch', 'font-size-adjust',
  'font-kerning', 'font-feature-settings', 'font-variation-settings', 'font-optical-sizing',
  'font-variant-alternates', 'font-variant-caps', 'font-variant-east-asian', 'font-variant-ligatures',
  'font-variant-numeric', 'font-variant-position', 'font-synthesis', 'line-height',
  'letter-spacing', 'word-spacing', 'white-space-collapse', 'text-wrap-mode', 'text-transform',
  'tab-size', 'writing-mode', 'text-orientation', 'text-combine-upright', 'direction', 'unicode-bidi',
  'text-rendering', 'text-spacing-trim', 'text-autospace',
];

// A partial Range, particularly one spanning several sideways lines, may
// include a rounded pixel at each edge. Confirm a suspected overrun using
// the natural advance of the unbroken run, outside the author's paragraph.
export function naturalAdvance(run, vertical) {
  const parent = run.node.parentElement;
  const doc = parent.ownerDocument;
  const root = doc.body || doc.documentElement;
  const css = doc.defaultView.getComputedStyle(parent);
  const sample = doc.createElement('div');
  sample.style.cssText = 'all:initial!important;position:absolute!important;visibility:hidden!important;' +
    'display:block!important;inline-size:max-content!important;inset:0 auto auto 0!important';
  for (const name of metricProperties) sample.style.setProperty(name, css.getPropertyValue(name), 'important');
  sample.style.setProperty('text-wrap-mode', 'nowrap', 'important');
  sample.style.setProperty('zoom', (parent.currentCSSZoom || 1) / (root.currentCSSZoom || 1), 'important');
  sample.lang = parent.closest('[lang]')?.lang || '';
  sample.textContent = run.node.data.slice(run.from, run.to);
  root.append(sample);
  try {
    return sample.getBoundingClientRect()[vertical ? 'height' : 'width'];
  } finally {
    sample.remove();
  }
}

export const inlineProperties = [
  ...metricProperties, 'zoom', 'display', 'vertical-align', 'box-decoration-break',
  'margin-inline-start', 'margin-inline-end', 'padding-inline-start', 'padding-inline-end',
  'border-inline-start-width', 'border-inline-start-style',
  'border-inline-end-width', 'border-inline-end-style',
];

export function isCustomElement(el) {
  return el.localName.includes('-') || el.hasAttribute('is');
}

export function cloneProbeElement(el) {
  if (!isCustomElement(el)) return el.cloneNode(false);
  const replacement = el.ownerDocument.createElement(el.localName.includes('-') ? 'span' : el.localName);
  for (const { name, value } of el.attributes) {
    if (name !== 'is') replacement.setAttribute(name, value);
  }
  return replacement;
}

export function hasCustomDescendants(root) {
  return Array.prototype.some.call(root.querySelectorAll('*'), isCustomElement);
}

function copyChildren(target, source, cloneElement, range) {
  for (const node of source.childNodes) {
    if (range && !range.intersectsNode(node)) continue;
    if (node.nodeType === 3) {
      const from = node === range?.startContainer ? range.startOffset : 0;
      const to = node === range?.endContainer ? range.endOffset : node.length;
      if (from < to) target.append(node.data.slice(from, to));
    } else if (node.nodeType === 1) {
      const copy = cloneElement(node);
      copyChildren(copy, node, cloneElement, range);
      target.append(copy);
    }
  }
}

export function copyProbeTree(root) {
  if (!isCustomElement(root) && !hasCustomDescendants(root)) return root.cloneNode(true);
  const view = root.ownerDocument.defaultView;
  function cloneElement(el) {
    const copy = cloneProbeElement(el);
    if (isCustomElement(el)) {
      const css = view.getComputedStyle(el);
      for (const name of inlineProperties) {
        const value = css.getPropertyValue(name);
        if (value) copy.style.setProperty(name, value, 'important');
      }
    }
    return copy;
  }
  const copy = cloneElement(root);
  copyChildren(copy, root, cloneElement);
  return copy;
}

export function copyLine(range, block, cloneElement) {
  let common = range.commonAncestorContainer;
  if (common.nodeType === 3) common = common.parentNode;
  const fragment = cloneElement ? block.ownerDocument.createDocumentFragment() : range.cloneContents();
  if (cloneElement) copyChildren(fragment, common, cloneElement, range);
  let result = fragment;
  while (common && common !== block) {
    const wrapper = cloneElement ? cloneElement(common) : cloneProbeElement(common);
    wrapper.appendChild(result);
    result = wrapper;
    common = common.parentNode;
  }
  return result;
}
