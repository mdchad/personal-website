import { additionalFiles } from '@trigger.dev/build/extensions/core'
import { defineConfig } from '@trigger.dev/sdk'

// Trigger.dev tasks for this site (see trigger/aqilah-og.ts).
//   bunx trigger.dev@latest login
//   bunx trigger.dev@latest deploy
export default defineConfig({
  // your project's ref: Trigger.dev dashboard → Project settings
  project: 'proj_jifxuxdutnudtxrrvvdv',
  dirs: ['./trigger'],
  maxDuration: 600,
  // process.cwd() is the build folder, where additionalFiles puts the assets
  legacyDevProcessCwdBehaviour: false,
  build: {
    // native image renderer: installed in the build rather than bundled
    external: ['@resvg/resvg-js'],
    extensions: [
      additionalFiles({ files: ['./scripts/aqilah-og/base.png', './scripts/aqilah-og/cormorant-garamond-500.ttf'] }),
    ],
  },
})
