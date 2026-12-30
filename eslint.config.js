import js from '@eslint/js';
import hooks from 'eslint-plugin-react-hooks';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig([
  globalIgnores(['dist', 'node_modules']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, tseslint.configs.recommended, hooks.configs.flat.recommended],
    rules: {
      // Rules for the React Compiler, which this app does not use. Forms are reset when their window opens, and
      // handlers read the latest state through a ref written during render.
      'react-hooks/set-state-in-effect': 'off',
      'react-hooks/refs': 'off',
      // A leading underscore marks a value that is taken out on purpose
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none', ignoreRestSiblings: true }],
    },
  },
]);
