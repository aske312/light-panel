import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

async function view(file,dependencies={}) {
  const source=await readFile(new URL(file,import.meta.url),'utf8');
  let code=ts.transpileModule(source,{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
  for (const name of ['react/jsx-runtime','react','react-dom']) code=code.replaceAll(JSON.stringify(name),JSON.stringify(import.meta.resolve(name)));
  for (const [name,url] of Object.entries(dependencies)) code=code.replaceAll(JSON.stringify(name),JSON.stringify(url));
  return 'data:text/javascript;base64,'+Buffer.from(code).toString('base64');
}
const { BusyRegion }=await import(await view('../app/busy-region.tsx',{'../src/body-scroll':new URL('../src/body-scroll.ts',import.meta.url).href}));
const branding=await view('../src/product-brand.tsx',{'./product-name':new URL('../src/product-name.ts',import.meta.url).href});
const { ProductBrand }=await import(branding);
const { ErrorScreen }=await import(await view('../app/error-screen.tsx',{'../src/product-brand':branding}));

test('a busy region makes its content inert; a background or finished operation leaves it usable',()=>{
  const child=createElement('button',null,'fixture action');
  const busy=renderToStaticMarkup(createElement(BusyRegion,{active:true,label:'fixture operation'},child));
  const idle=renderToStaticMarkup(createElement(BusyRegion,{active:false},child));
  assert.match(busy,/inert=""/);assert.match(busy,/aria-busy="true"/);assert.match(busy,/role="status"/);
  assert.doesNotMatch(idle,/inert=/);assert.match(idle,/aria-busy="false"/);
});

test('the error screen retains domain branding and exposes only a safe correlation ID',()=>{
  const render=reference=>renderToStaticMarkup(createElement(ProductBrand,{initialName:'panel.example.net'},createElement(ErrorScreen,{code:500,reference})));
  assert.match(render('a'.repeat(32)),/panel\.example\.net/);
  assert.match(render('a'.repeat(32)),new RegExp('a'.repeat(32)));
  assert.doesNotMatch(render('private-fixture-password'),/private-fixture-password/);
});
