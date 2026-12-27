import js from '@eslint/js'
import globals from 'globals'
import hooks from 'eslint-plugin-react-hooks'
import refresh from 'eslint-plugin-react-refresh'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist', '.openai', '.sites-runtime']),
  {
    files: ['src/**/*.{js,jsx}', 'tests/**/*.js'],
    extends: [js.configs.recommended],
    languageOptions: {
      globals: { ...globals.browser, __DEMO__: 'readonly' },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: { 'react-hooks': hooks, 'react-refresh': refresh },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
      'react-refresh/only-export-components': 'error',
    },
  },
  {
    files: ['server/**/*.{js,mjs}', 'scripts/*.mjs', 'vite.config.js', 'worker/build.mjs'],
    extends: [js.configs.recommended],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['worker/*.js'],
    extends: [js.configs.recommended],
    languageOptions: { globals: { ...globals.worker, __ASSETS__: 'readonly' } },
  },
])
