import React from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ApiUsageCard from "@/components/system/ApiUsageCard";
import { emptyUsage, usageFixture } from "./fixtures/apiUsage";

// Reads are intercepted; stories never touch a server.
const meta: Meta<typeof ApiUsageCard> = {
  title: "System/API usage",
  component: ApiUsageCard,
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
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input), "http://localhost");
      if (!url.pathname.endsWith("/api/telemetry/usage")) return original(input, init);
      if (parameters.loading) return new Promise<Response>(() => {});
      if (parameters.apiError)
        return Response.json({ error: "Failed to read usage" }, { status: 500 });
      const groupBy = url.searchParams.get("groupBy") ?? "provider";
      const granularity = url.searchParams.get("granularity") ?? "hour";
      if (parameters.empty)
        return Response.json(emptyUsage(groupBy as "provider", granularity as "hour"));
      const spanMs =
        new Date(url.searchParams.get("to") ?? 0).getTime() -
        new Date(url.searchParams.get("from") ?? 0).getTime();
      return Response.json(
        usageFixture({ groupBy, granularity, today: spanMs < 86_400_000, shape: parameters.shape }),
      );
    };
    return () => {
      globalThis.fetch = original;
    };
  },
};
export default meta;
type Story = StoryObj<typeof ApiUsageCard>;
export const Default: Story = {};
export const Phone: Story = { parameters: { viewport: { defaultViewport: "mobile1" } } };
export const Loading: Story = { parameters: { loading: true } };
export const Empty: Story = { parameters: { empty: true } };
export const Error: Story = { parameters: { apiError: true } };
export const SingleProvider: Story = { parameters: { shape: "single" } };
export const QuotaOnly: Story = { parameters: { shape: "quota-only" } };
export const PhoneSingleProvider: Story = {
  parameters: { shape: "single", viewport: { defaultViewport: "mobile1" } },
};
