import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

// Render the real TSX views without a browser or generated bitmap fixtures.
async function view(file, dependencies = {}) {
  const source = await readFile(new URL(file, import.meta.url), 'utf8');
  let code = ts.transpileModule(source, { compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
  } }).outputText;
  code = code.replaceAll('"react/jsx-runtime"', JSON.stringify(import.meta.resolve('react/jsx-runtime')));
  for (const [name, url] of Object.entries(dependencies)) code = code.replaceAll(JSON.stringify(name), JSON.stringify(url));
  return 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
}
const graphics = await view('../app/interface-graphics.tsx');
const { Metric, TrendGraph } = await import(await view('../app/resource-metrics.tsx', { './interface-graphics': graphics }));
const render = (component, props) => renderToStaticMarkup(createElement(component, props));

test('an unavailable resource does not render a zero reading or an active gauge', () => {
  const markup = render(Metric, { title: 'CPU', value: '0%', percent: null, detail: 'CPU', history: [], resolutionSeconds: 1, facts: [] });
  assert.ok(markup.includes('нет данных'));
  assert.ok(!markup.includes('<h2>0%</h2>'));
  assert.ok(!markup.includes('stroke-dasharray="0 100"'));
});

test('a measured zero remains a real reading and excessive percentages stay within the gauge', () => {
  const props = { title: 'CPU', detail: 'CPU', history: [0], resolutionSeconds: 1, facts: [] };
  assert.ok(render(Metric, { ...props, value: '0%', percent: 0 }).includes('stroke-dasharray="0 100"'));
  assert.ok(render(Metric, { ...props, value: '100%', percent: 150 }).includes('stroke-dasharray="100 100"'));
});

test('missing samples do not become current values or connect gaps in the chart', () => {
  const props = { ariaLabel: 'History', resolutionSeconds: 1 };
  const missing = render(TrendGraph, { ...props, values: [10, null] });
  assert.ok(missing.includes('Сейчас —'));
  assert.ok(missing.includes('Пик 10%'));
  const gap = render(TrendGraph, { ...props, values: [10, null, 20] });
  assert.ok(!gap.includes('<path'));
});
