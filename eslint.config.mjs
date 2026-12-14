import js from '@eslint/js';
import ts from 'typescript-eslint';
import globals from 'globals';
export default [
  js.configs.recommended,
  ...ts.configs.recommended,
  { languageOptions: { globals: {...globals.node, ...globals.browser} } },
  {files:['tests/**/*.cjs'],rules:{'@typescript-eslint/no-require-imports':'off'}}
];
