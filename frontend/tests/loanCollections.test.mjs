import {equal} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {test} from 'node:test';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const source = readFileSync(new URL('../src/loanCollections.tsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX},
});
const exports = {};
new Function('require', 'exports', compiled.outputText)(require, exports);
const {depositStatementDifference} = exports;

test('daily deposit comparisons use whole pesewas and preserve the direction of discrepancies', () => {
  equal(depositStatementDifference('75.01', 75), 1);
  equal(depositStatementDifference('74.99', 75), -1);
  equal(depositStatementDifference('0.30', 0.1 + 0.2), 0);
  equal(depositStatementDifference('0', 0), 0);
  for (const input of ['', '-2', 'Infinity', '1e2', '75.001']) {
    equal(depositStatementDifference(input, 75), null);
  }
});
