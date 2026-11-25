import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The host supplies these modules at run time, so none of them is bundled.
// @kirocrew/app-sdk is not installed here.
const HOST_MODULES = [
  'react',
  'react-dom',
  'react/jsx-runtime',
  'lucide-react',
  '@kirocrew/app-sdk',
  '@kirocrew/app-sdk/ui',
]

export default defineConfig({
  plugins: [react()],
  build: {
    lib: {
      entry: 'src/App.tsx',
      formats: ['es'],
      fileName: () => 'index.mjs',
    },
    outDir: 'dist',
    emptyOutDir: true,
    minify: false,
    sourcemap: false,
    rollupOptions: {
      external: HOST_MODULES,
    },
  },
})
