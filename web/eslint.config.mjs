import recommended from '@imhoff/eslint-config/recommended'
import { defineConfig } from 'eslint/config'

export default defineConfig([
  { ignores: ['dist/'] },
  recommended,
  {
    languageOptions: {
      parserOptions: {
        // The first one that includes a file is used, so only tests have Node types.
        project: ['tsconfig.json', 'tsconfig.test.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
])
