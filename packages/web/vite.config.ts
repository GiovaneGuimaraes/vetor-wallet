import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

// Regra de ticker com fonte única: o web consome o TS do validation-core
// (puro, sem I/O) em vez de manter uma cópia — mesmo caminho em tsconfig/vitest.
const validationCore = fileURLToPath(new URL('../validation-core/src/index.ts', import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@vetor-wallet/validation-core': validationCore } },
});
