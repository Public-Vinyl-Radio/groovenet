import React from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import SystemPage from "@/components/system/SystemPage";
import SystemStatus from "@/components/system/SystemStatus";
import SystemBackups from "@/components/system/SystemBackups";
import DatabaseRestore from "@/components/settings/DatabaseRestore";
import { usageFixture } from "./fixtures/apiUsage";

// All operations are intercepted, including backup and restore. Stories never write to a server.
const meta: Meta<typeof SystemPage> = {
  title: "System/Page",
  component: SystemPage,
  parameters: { layout: "padded" },
  decorators: [
    (Story) => {
      const [client] = React.useState(
        () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
      );
      return (
        <QueryClientProvider client={client}>
          <Story />
        </QueryClientProvider>
      );
    },
  ],
  beforeEach: ({ parameters }) => {
    const original = globalThis.fetch;
    let policy = {
      enabled: true,
      provider: "restic-b2",
      schedule_cron: parameters.customCron ? "0 3 * * *" : "0 */6 * * *",
      retention_preset: "balanced",
      remote: {
        enabled: true,
        include_database: true,
        include_album_covers: true,
        include_aac_audio: true,
        include_lossless_audio: false,
      },
      local: {
        enabled: true,
        include_database: false,
        include_album_covers: false,
        include_aac_audio: false,
        include_lossless_audio: true,
      },
      include_discogs_exports: true,
      include_essentia_files: true,
      include_uploads: true,
      updated_at: "2026-11-01T12:00:00Z",
    };
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (!url.includes("/api/")) return original(input, init);
      if (parameters.apiError)
        return Response.json({ error: "Server unavailable. Please try again." }, { status: 503 });
      if (url.endsWith("/api/version"))
        return Response.json({
          version: "0.3.15",
          gitSha: "abc1234",
          builtAt: "2026-11-01T12:00:00Z",
          nodeEnv: "production",
        });
      if (url.endsWith("/api/status"))
        return Response.json({
          services: [
            "app",
            "database",
            "redis",
            "essentia",
            "ga-service",
            "embeddings",
            "embedding_queue",
          ].map((service, i) => ({ service, status: "up", latencyMs: i * 8 })),
          checkedAt: "2026-11-01T12:00:00Z",
        });
      if (url.endsWith("/api/system/storage"))
        return Response.json({
          totals: {
            tracks: 120,
            files: 90,
            size_bytes: 4.2e9,
            lossless_files: 30,
            lossless_size_bytes: 3e9,
            unprobed_files: 10,
          },
          by_source: [
            { source: "apple_music", files: 60, size_bytes: 3e9 },
            { source: "upload", files: 20, size_bytes: 1.2e9 },
            { source: null, files: 10, size_bytes: 0 },
          ],
          by_codec: [
            { codec: "flac", lossless: true, files: 30, size_bytes: 3e9 },
            { codec: "aac", lossless: false, files: 50, size_bytes: 1.2e9 },
            { codec: null, lossless: null, files: 10, size_bytes: 0 },
          ],
          disk: { total_bytes: 5e11, audio_bytes: 4.2e9, other_bytes: 1e11, free_bytes: 3.9e11 },
        });
      if (url.includes("/api/telemetry/usage")) {
        const q = new URL(url, "http://localhost").searchParams;
        const span = new Date(q.get("to") ?? 0).getTime() - new Date(q.get("from") ?? 0).getTime();
        return Response.json(
          usageFixture({
            groupBy: q.get("groupBy") ?? "provider",
            granularity: q.get("granularity") ?? "hour",
            today: span < 86_400_000,
          }),
        );
      }
      if (url.endsWith("/api/update-check"))
        return Response.json({ comparable: true, updateAvailable: false, error: null });
      if (url.endsWith("/api/settings/backup")) {
        if (init?.method === "PUT") policy = { ...policy, ...JSON.parse(String(init.body)) };
        return Response.json({ policy });
      }
      if (url.includes("/api/settings/backup/")) {
        const ok = { status: "success", finished_at: "2026-11-01T12:00:00Z" };
        // A host with a mounted backup disk adds a `local` block; without one it is absent.
        return Response.json({
          status: ok,
          health: { healthy: true, status: "ok", age_hours: 1 },
          max_age_hours: 12,
          ...(parameters.localBackup
            ? {
                local: {
                  status: ok,
                  health: { healthy: true, status: "ok", age_hours: 1 },
                  metrics: {
                    captured_at: "2026-11-01T12:00:00Z",
                    local_source_bytes: 3e9,
                    snapshot_count: 12,
                    remote_repository_bytes: 3.1e9,
                    recent_snapshots: [],
                  },
                },
              }
            : {}),
        });
      }
      if (url.endsWith("/api/backups")) return Response.json({ backups: [], files: [] });
      return Response.json({ message: "Demo operation complete" });
    };
    return () => {
      globalThis.fetch = original;
    };
  },
};
export default meta;
type Story = StoryObj<typeof SystemPage>;
export const Desktop: Story = {};
export const Phone: Story = { parameters: { viewport: { defaultViewport: "mobile1" } } };
export const CustomSchedule: Story = { parameters: { customCron: true } };
export const Errors: Story = { parameters: { apiError: true } };
export const Status: Story = { render: () => <SystemStatus /> };
export const Backups: Story = { render: () => <SystemBackups /> };
export const Restore: Story = { render: () => <DatabaseRestore /> };
export const WithLocalDisk: Story = { parameters: { localBackup: true } };
