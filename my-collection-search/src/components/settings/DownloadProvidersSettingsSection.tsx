"use client";

import React, { useRef, useState } from "react";
import { Box, Button, Checkbox, Flex, Input, NativeSelect, Spinner, Text } from "@chakra-ui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  ProviderSettingsField,
  ProviderSettingsResponse,
  ProviderStatus,
} from "@groovenet/contracts";
import { StatusTag } from "@/components/ui/RoleTags";
import { toaster } from "@/components/ui/toaster";
import { useDownloadProviders, withSettings } from "@/hooks/useDownloadProviders";
import { useUsername } from "@/providers/UsernameProvider";
import {
  deleteProviderFile,
  fetchProviderSettings,
  saveProviderSettings,
  uploadProviderFile,
} from "@/services/internalApi/providers";
import SettingsRow from "./SettingsRow";

export const DOWNLOAD_PROVIDERS_INTRO =
  "Settings that each installed download provider asks for. Providers run as their own containers and are set up in your install’s compose overlay.";

const TONES = {
  ok: "success",
  degraded: "analysis",
  down: "missing",
  incompatible: "missing",
} as const;

/** "signed_out" → "signed out": the provider's own words. */
const words = (value: string) => value.replace(/_/g, " ");

const formatDate = (value: string) =>
  new Date(value).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

const settingsKey = (id: string, friendId: number) => ["provider-settings", id, friendId] as const;

/** A secret file: what is stored, what the provider says of it, and upload / replace / remove. */
function SecretFileControl({
  provider,
  field,
  info,
  onChange,
}: {
  provider: ProviderStatus;
  field: Extract<ProviderSettingsField, { type: "secret_file" }>;
  info: ProviderSettingsResponse["files"][string] | undefined;
  onChange: (next: ProviderSettingsResponse["files"][string]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const upload = useMutation({
    mutationFn: (file: File) => uploadProviderFile(provider.id, field.key, file),
  });
  const remove = useMutation({ mutationFn: () => deleteProviderFile(provider.id, field.key) });
  const present = Boolean(info?.present);
  // The provider says whether the file works: a health check named for the field.
  const check = provider.health.checks?.find((c) => c.id === field.key);

  const pick = (event: React.ChangeEvent<HTMLInputElement>) => {
    const picker = event.target;
    const file = picker.files?.[0];
    if (!file) return;
    // So choosing the same file again still fires a change.
    const clear = () => {
      picker.value = "";
    };
    upload.mutate(file, {
      onSuccess: (data) => {
        onChange(data.file);
        toaster.create({ title: `${field.label} uploaded`, type: "success" });
        clear();
      },
      onError: (error) => {
        toaster.create({ title: "Upload failed", description: error.message, type: "error" });
        clear();
      },
    });
  };

  return (
    <Flex align="center" gap={3} flexWrap="wrap">
      <StatusTag
        tone={present ? (check && check.state !== "ok" ? "analysis" : "success") : "missing"}
      >
        {present
          ? check
            ? `${check.label}: ${words(check.state)}`
            : info?.updated_at
              ? `Uploaded ${formatDate(info.updated_at)}`
              : "Uploaded"
          : "No file"}
      </StatusTag>
      <Button
        size="sm"
        variant="outline"
        loading={upload.isPending}
        onClick={() => input.current?.click()}
      >
        {present ? "Replace file" : "Upload file"}
      </Button>
      {present ? (
        <Button
          size="sm"
          variant="ghost"
          colorPalette="danger"
          loading={remove.isPending}
          onClick={() =>
            remove.mutate(undefined, {
              onSuccess: (data) => {
                onChange(data.file);
                toaster.create({ title: `${field.label} removed`, type: "success" });
              },
              onError: (error) =>
                toaster.create({
                  title: "Remove failed",
                  description: error.message,
                  type: "error",
                }),
            })
          }
        >
          Remove
        </Button>
      ) : null}
      <input
        ref={input}
        type="file"
        accept={field.accept?.join(",")}
        aria-label={field.label}
        style={{ display: "none" }}
        onChange={pick}
      />
    </Flex>
  );
}

/** An integer field: committed when it loses focus, and only inside its bounds. */
function IntegerControl({
  field,
  value,
  disabled,
  onCommit,
}: {
  field: Extract<ProviderSettingsField, { type: "integer" }>;
  value: number;
  disabled: boolean;
  onCommit: (next: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setDraft(String(value));
  }
  const parsed = Number(draft);
  const valid =
    draft.trim() !== "" &&
    Number.isInteger(parsed) &&
    (field.min === undefined || parsed >= field.min) &&
    (field.max === undefined || parsed <= field.max);
  return (
    <Input
      type="number"
      size="sm"
      maxW="140px"
      aria-label={field.label}
      aria-invalid={!valid}
      value={draft}
      min={field.min}
      max={field.max}
      disabled={disabled}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => (valid && parsed !== value ? onCommit(parsed) : setDraft(String(value)))}
    />
  );
}

function ProviderForm({ provider, friendId }: { provider: ProviderStatus; friendId: number }) {
  const client = useQueryClient();
  const key = settingsKey(provider.id, friendId);
  const query = useQuery({
    queryKey: key,
    queryFn: () => fetchProviderSettings(provider.id, friendId),
  });
  const save = useMutation({
    mutationFn: (values: Record<string, unknown>) =>
      saveProviderSettings(provider.id, friendId, values),
    onSuccess: (form) => client.setQueryData(key, form),
  });

  if (query.isPending) return <Spinner aria-label={`Loading ${provider.name} settings`} />;
  if (query.isError) return <Text role="alert">Could not load {provider.name} settings.</Text>;
  const form = query.data;
  const setFile = (fieldKey: string) => (next: ProviderSettingsResponse["files"][string]) =>
    client.setQueryData(key, { ...form, files: { ...form.files, [fieldKey]: next } });
  const set = (fieldKey: string, value: unknown) => save.mutate({ [fieldKey]: value });

  return (
    <Box borderWidth="outline" borderColor="border.ink" borderRadius="md" px={{ base: 4, md: 5 }}>
      {form.schema.fields.map((field, index) => {
        const row = { label: field.label, help: field.help, divider: index > 0 };
        switch (field.type) {
          case "enum":
            return (
              <SettingsRow key={field.key} {...row}>
                <NativeSelect.Root disabled={save.isPending}>
                  <NativeSelect.Field
                    aria-label={field.label}
                    value={String(form.values[field.key] ?? field.default)}
                    onChange={(event) => set(field.key, event.target.value)}
                  >
                    {field.options.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </NativeSelect.Field>
                  <NativeSelect.Indicator />
                </NativeSelect.Root>
              </SettingsRow>
            );
          case "boolean":
            return (
              <SettingsRow key={field.key} {...row}>
                <Checkbox.Root
                  checked={Boolean(form.values[field.key] ?? field.default)}
                  disabled={save.isPending}
                  onCheckedChange={(event) => set(field.key, event.checked === true)}
                >
                  <Checkbox.HiddenInput aria-label={field.label} />
                  <Checkbox.Control />
                </Checkbox.Root>
              </SettingsRow>
            );
          case "integer":
            return (
              <SettingsRow key={field.key} {...row}>
                <IntegerControl
                  field={field}
                  value={Number(form.values[field.key] ?? field.default)}
                  disabled={save.isPending}
                  onCommit={(next) => set(field.key, next)}
                />
              </SettingsRow>
            );
          case "secret_file":
            return (
              <SettingsRow key={field.key} {...row}>
                <SecretFileControl
                  provider={provider}
                  field={field}
                  info={form.files[field.key]}
                  onChange={setFile(field.key)}
                />
              </SettingsRow>
            );
        }
      })}
      {save.isError ? (
        <Text role="alert">Could not save {provider.name} settings. Try again.</Text>
      ) : null}
    </Box>
  );
}

/**
 * Settings → Downloads (#1724): one block per registered provider that declares settings,
 * built from its `settings_schema`. The app knows nothing about what a provider downloads
 * from; with none installed the section is not in the navigation at all.
 */
export default function DownloadProvidersSettingsSection(): React.JSX.Element {
  const { friend } = useUsername();
  const friendId = friend?.id ?? 0;
  const providers = useDownloadProviders();

  if (providers.isPending) return <Spinner aria-label="Loading download providers" />;
  if (providers.isError) return <Text role="alert">Could not load download providers.</Text>;
  const configurable = withSettings(providers.data);
  if (configurable.length === 0) {
    return <Text color="fg.muted">No download providers with settings are installed.</Text>;
  }
  return (
    <Flex direction="column" gap={8}>
      {configurable.map((provider) => (
        <Box key={provider.id} as="section" aria-label={provider.name} data-provider={provider.id}>
          <Flex align="center" gap={3} mb={2} flexWrap="wrap">
            <Text fontSize="lg" fontWeight="semibold">
              {provider.name}
            </Text>
            <StatusTag tone={TONES[provider.state]}>{provider.state}</StatusTag>
          </Flex>
          {provider.detail ? (
            <Text mb={3} fontSize="sm" color="fg.muted">
              {provider.detail}
            </Text>
          ) : null}
          {friendId ? (
            <ProviderForm provider={provider} friendId={friendId} />
          ) : (
            <Text>Select a library to change its download settings.</Text>
          )}
        </Box>
      ))}
    </Flex>
  );
}
