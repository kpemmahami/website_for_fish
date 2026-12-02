import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {test} from 'node:test';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const source = readFileSync(new URL('../src/apiErrors.tsx', import.meta.url), 'utf8')
  .replaceAll('import.meta.env.DEV', 'false');
const {outputText} = ts.transpileModule(source, {
  compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX},
});
const exports = {};
new Function('require', 'exports', outputText)(require, exports);
const {friendlyApiError} = exports;

test('institution login shows the approved credential and lifecycle messages', () => {
  const path = '/auth/institution/login';
  assert.equal(friendlyApiError(path, 'POST', 401, 'Internal authentication detail'),
    'Invalid login credentials. Please check your details and try again.');
  for (const message of [
    'Your financial institution is awaiting approval. Please contact the platform administrator.',
    'Your financial institution is awaiting activation. Please contact the Super Admin.',
    'Your account has not yet been activated. Please contact the Super Admin.',
    'Your account has been deactivated. Please contact the administrator.',
    'Your temporary password has expired. Please contact the administrator for assistance.',
  ]) {
    assert.equal(friendlyApiError(path, 'POST', 403, message), message);
  }
  assert.equal(friendlyApiError(path, 'POST', 403, 'Internal authentication detail'),
    'You do not have permission to perform this action.');
});

test('institution password change shows validation and expired-session guidance', () => {
  const path = '/auth/institution/initial-password';
  const message = 'The current temporary password is incorrect.';
  assert.equal(friendlyApiError(path, 'POST', 422, message), message);
  assert.match(friendlyApiError(path, 'POST', 400, 'Expired'), /Return to sign in/);
});
