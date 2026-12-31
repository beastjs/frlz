// Test-only alternate entry. Do not use this config for staging or production.
import { mergeRsbuildConfig } from '@rsbuild/core'
import base from './rsbuild.config'

export default mergeRsbuildConfig(base, {
  source: { entry: { index: './e2e-auth/mockSignedIn.ts' } },
})
