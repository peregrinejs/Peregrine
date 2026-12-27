import { defineConfig, type OutputOptions } from 'rolldown'

const output: OutputOptions = {
  sourcemap: true,
  sourcemapExcludeSources: true, // The package includes them.
  // Only remove whitespace.
  minify: { compress: false, mangle: false },
  postBanner: `
// Peregrine for Web: native container for hybrid apps
// Copyright (C) 2022 Caracal LLC
  `.trim(),
}

export default defineConfig({
  input: 'src/index.ts',
  transform: { target: 'es2022' },
  // Tree shaking also rewrites the code that it keeps, even if `compress` is off.
  treeshake: false,
  output: [
    {
      ...output,
      dir: 'dist',
      format: 'es',
    },
    {
      ...output,
      file: 'dist/peregrine.bundle.min.js',
      format: 'iife',
      name: 'Peregrine',
      codeSplitting: false,
      esModule: true,
      generatedCode: { symbols: false },
      // `strict: true` would affect other scripts if the file is concatenated.
      intro: '"use strict";',
    },
  ],
})
