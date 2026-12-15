import { testSafety } from './scripts/test-safety.mjs';
import js from '@eslint/js';
import ts from 'typescript-eslint';
import globals from 'globals';
export default [
  js.configs.recommended,
  ...ts.configs.recommended,
  testSafety,
  { languageOptions: { globals: { ...globals.node, ...globals.browser } } },
  { files: ['tests/**/*.cjs'], rules: { '@typescript-eslint/no-require-imports': 'off' } },
];
