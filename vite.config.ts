import { defineConfig } from 'vite';

export default defineConfig({
	worker: { format: 'es' },
	server: { port: 5173, strictPort: true },
	build: {
		outDir: '../shadowcode',
		emptyOutDir: true,
		target: 'esnext',
		reportCompressedSize: false,
		chunkSizeWarningLimit: 20000
	}
});
