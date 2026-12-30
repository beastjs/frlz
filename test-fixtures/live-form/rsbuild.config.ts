import { defineConfig } from '@rsbuild/core'
import base from '../../rsbuild.config'

export default defineConfig({
  ...base,
  source: { entry: { index: './test-fixtures/live-form/main.ts' } },
})
