import recommended from '@imhoff/eslint-config/recommended'
import { defineConfig } from 'eslint/config'

export default defineConfig([
  { ignores: ['dist/'] },
  recommended,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          // tsconfig.json excludes the tests
          allowDefaultProject: ['src/__tests__/*.ts', 'src/lib/__tests__/*.ts'],
          defaultProject: 'tsconfig.json',
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    rules: {
      // Setting `onmessage` also starts a MessagePort; addEventListener() does not
      'unicorn/prefer-add-event-listener': 'off',
      // Keep the published types as they are
      '@typescript-eslint/consistent-indexed-object-style': 'off',
      // Array.fromAsync() is newer than the ES2022 target
      'unicorn/prefer-array-from-async': 'off',
    },
  },
  {
    // Exports a proxy around the class of the same name
    files: ['src/ProxyClient.ts'],
    rules: { 'canonical/filename-match-exported': 'off' },
  },
])
