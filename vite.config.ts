import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  base:'./',
  plugins:[react()],
  resolve:{alias:{'@':fileURLToPath(new URL('.',import.meta.url))}},
  server:{host:'127.0.0.1',port:4427,strictPort:true},
  preview:{host:'127.0.0.1',port:4427,strictPort:true},
  build:{outDir:'dist',chunkSizeWarningLimit:1800},
});
