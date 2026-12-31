// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const api = vi.hoisted(() => ({ fetchDownloadProviders: vi.fn() }));
vi.mock("@/services/internalApi/providers", () => api);

import {
  canUpgradeFiles,
  useDownloadProviders,
  useUpgradeSupported,
  withSettings,
} from "./useDownloadProviders";

const provider = (patch: Record<string, unknown> = {}) =>
  ({ id: "p", name: "P", routable: true, ...patch }) as never;

function wrapper({ children }: { children: React.ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => vi.resetAllMocks());

describe("download provider helpers (#1724)", () => {
  it("keeps the providers that declare settings", () => {
    const withFields = provider({ settings_schema: { fields: [{ type: "boolean" }] } });
    expect(
      withSettings([withFields, provider(), provider({ settings_schema: { fields: [] } })]),
    ).toEqual([withFields]);
    expect(withSettings(undefined)).toEqual([]);
  });

  it("allows upgrades only from a routable provider that says so", () => {
    const can = { capabilities: { upgrade: true } };
    expect(canUpgradeFiles([provider(can)])).toBe(true);
    expect(canUpgradeFiles([provider({ ...can, routable: false })])).toBe(false);
    expect(canUpgradeFiles([provider({ capabilities: { upgrade: false } })])).toBe(false);
    expect(canUpgradeFiles([provider({ capabilities: {} }), provider()])).toBe(false);
    expect(canUpgradeFiles(undefined)).toBe(false);
  });

  it("reads the registry once and says whether upgrades are supported", async () => {
    api.fetchDownloadProviders.mockResolvedValue({
      providers: [provider({ capabilities: { upgrade: true } })],
    });
    const { result } = renderHook(
      () => ({ list: useDownloadProviders(), up: useUpgradeSupported() }),
      {
        wrapper,
      },
    );
    expect(result.current.up).toBe(false);
    await waitFor(() => expect(result.current.up).toBe(true));
    expect(result.current.list.data).toHaveLength(1);
  });
});
