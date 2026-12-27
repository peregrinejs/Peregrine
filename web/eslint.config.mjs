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
          defaultProject: 'tsconfig.test.json',
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
])
