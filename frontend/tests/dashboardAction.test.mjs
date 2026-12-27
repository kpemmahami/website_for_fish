import {match, doesNotMatch} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {test} from 'node:test';
import {Fish} from 'lucide-react';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import ts from 'typescript';

const source = readFileSync(new URL('../src/dashboardAction.tsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX},
});
const exports = {};
new Function('require', 'exports', compiled.outputText)(createRequire(import.meta.url), exports);

test('a dashboard route is a native link with its full label and decorative icons', () => {
  const html = renderToStaticMarkup(createElement(exports.DashboardAction, {
    icon: Fish, title: 'Accounts', description: 'Review accounts', href: '#admin/accounts', tone: 'blue',
  }));
  match(html, /^<a [^>]*href="#admin\/accounts"/);
  match(html, /dashboard-action-blue/);
  match(html, /<strong>Accounts<\/strong><span>Review accounts<\/span>/);
  doesNotMatch(html, /<svg(?![^>]*aria-hidden="true")/);
});

test('an in-page action is a non-submitting button with a default tone', () => {
  const html = renderToStaticMarkup(createElement(exports.DashboardAction, {
    icon: Fish, title: 'Production', onClick() {},
  }));
  match(html, /^<button type="button" class="dashboard-action dashboard-action-green">/);
  match(html, /<strong>Production<\/strong>/);
  doesNotMatch(html, /href=|<span><\/span>/);
});
