import { defineConfig } from 'vite';

export default defineConfig(({mode}) => ({
	// The web version is in a folder next to the game
	base: mode === 'web' ? './' : '/',
	worker: { format: 'es' },
	server: { port: 5173, strictPort: true },
	build: {
		outDir: mode === 'web' ? '../export/web/site' : '../shadowcode',
		emptyOutDir: true,
		target: 'esnext',
		reportCompressedSize: false,
		chunkSizeWarningLimit: 20000
	}
}));
