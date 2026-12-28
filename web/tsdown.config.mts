import { defineConfig, type UserConfig } from 'tsdown'

const outputOptions = {
  sourcemapExcludeSources: true, // The package includes them.
  postBanner: `
// Peregrine for Web: native container for hybrid apps
// Copyright (C) 2022 Caracal LLC
  `.trim(),
}

const config: UserConfig = {
  entry: 'src/index.ts',
  platform: 'browser',
  sourcemap: true,
  // Tree shaking also rewrites the code that it keeps, even if `compress` is off.
  treeshake: false,
  // Only remove whitespace.
  minify: { compress: false, mangle: false },
}

export default defineConfig([
  {
    ...config,
    format: 'es',
    fixedExtension: true,
    dts: { sourcemap: true, compilerOptions: { stripInternal: true } },
    outputOptions,
  },
  {
    ...config,
    format: 'iife',
    globalName: 'Peregrine',
    dts: false,
    outputOptions: {
      ...outputOptions,
      entryFileNames: 'peregrine.bundle.min.js',
      codeSplitting: false,
      esModule: true,
      generatedCode: { symbols: false },
      // `strict: true` would affect other scripts if the file is concatenated.
      intro: '"use strict";',
    },
  },
])
