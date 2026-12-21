import { defineConfig } from "vite";

// The Storybook output is served from public/storybook. Storybook 11 reads
// publicDir from this file (not from viteFinal) to decide what to copy into the
// build, so disable it here or it copies public into its own child.
export default defineConfig({ publicDir: false });
