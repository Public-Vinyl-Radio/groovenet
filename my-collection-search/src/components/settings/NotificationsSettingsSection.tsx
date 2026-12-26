"use client";

import React from "react";
import { Switch, Text, VStack, VisuallyHidden } from "@chakra-ui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/queryKeys";
import {
  fetchNotificationPreferences,
  updateNotificationPreference,
} from "@/services/internalApi/settings";
import SettingsRow from "./SettingsRow";

export const NOTIFICATIONS_INTRO =
  "Banners on the iOS app, for the profile you're using. Turn the iPhone's permission on in the app's Settings; here you choose what is worth an interruption.";

/**
 * Settings → Notifications (#1579): one switch per banner category for the
 * current profile. The list, labels and descriptions come from the server's
 * category registry, so a new category appears here with no change.
 */
export default function NotificationsSettingsSection(): React.JSX.Element {
  const cache = useQueryClient();
  const key = queryKeys.notificationPreferences();
  const query = useQuery({ queryKey: key, queryFn: fetchNotificationPreferences });
  const mutation = useMutation({
    mutationFn: (change: { category: string; enabled: boolean }) =>
      updateNotificationPreference(change.category, change.enabled),
    onSuccess: (data) => cache.setQueryData(key, data),
  });
  if (!query.data) {
    return (
      <Text role={query.error ? "alert" : "status"}>{query.error?.message ?? "Loading…"}</Text>
    );
  }
  return (
    <VStack align="stretch" gap={0}>
      {query.data.preferences.map((preference, index) => (
        <SettingsRow
          key={preference.category}
          label={preference.label}
          help={
            preference.notice
              ? `${preference.description} ${preference.notice}`
              : preference.description
          }
          divider={index > 0}
        >
          <Switch.Root
            size="sm"
            checked={preference.enabled}
            disabled={mutation.isPending}
            onCheckedChange={(details) =>
              mutation.mutate({ category: preference.category, enabled: details.checked })
            }
          >
            <Switch.HiddenInput />
            <Switch.Control />
            <Switch.Label fontSize="sm">
              <VisuallyHidden>{preference.label} </VisuallyHidden>
              {preference.enabled ? "On" : "Off"}
            </Switch.Label>
          </Switch.Root>
        </SettingsRow>
      ))}
      {mutation.error ? (
        <Text role="alert" color="fg.error" fontSize="sm" pb={2}>
          {mutation.error.message}
        </Text>
      ) : null}
    </VStack>
  );
}
