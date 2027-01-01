import type { StorybookConfig } from "@storybook/nextjs-vite";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));

function getAbsolutePath(value: string) {
  return dirname(fileURLToPath(import.meta.resolve(`${value}/package.json`)));
}

const config: StorybookConfig = {
  stories: ["../src/stories/**/*.stories.@(js|jsx|mjs|ts|tsx)"],
  addons: [],
  framework: {
    name: getAbsolutePath("@storybook/nextjs-vite"),
    // There is no project-level Vite config; this one only disables publicDir.
    options: { builder: { viteConfigPath: resolve(__dirname, "vite.config.ts") } },
  },
  viteFinal: async (config) => {
    config.resolve = config.resolve ?? {};
    config.resolve.alias = {
      ...config.resolve.alias,
      "@/providers/PlaylistPlayerProvider": resolve(
        __dirname,
        "../src/__storybook__/mocks/PlaylistPlayerProvider.tsx",
      ),
      // After the mock above, which must match first. Vite 8.4.4 no longer
      // resolves tsconfig's "@/*" path for .storybook/preview.tsx on its own.
      "@": resolve(__dirname, "../src"),
    };
    return config;
  },
};
export default config;
