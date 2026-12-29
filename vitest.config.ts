import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// Unit test (*.spec.ts trong src): vitest + swc để transform decorator metadata (NestJS 12 là ESM-only, ts-jest CJS không làm được).
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.spec.ts'],
    root: './',
  },
  plugins: [
    // swc đọc .swcrc để bật legacyDecorator + decoratorMetadata.
    swc.vite(),
  ],
});
