"use client";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Box, Heading, Text } from "@chakra-ui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ProfilePicker, shouldShowPicker } from "@/components/ProfilePicker";
import { profilesApi, type ProfilesResponse } from "@/services/internalApi/profiles";
import { queryKeys } from "@/lib/queryKeys";
import { useTrackStore } from "@/stores/trackStore";

type HouseholdContext = { data?: ProfilesResponse; switchProfile: () => void };
const Context = createContext<HouseholdContext>({ switchProfile: () => {} });
export const useHousehold = () => useContext(Context);
export function HouseholdProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const profiles = useQuery({
    queryKey: queryKeys.household(),
    queryFn: profilesApi.list,
    staleTime: 60_000,
    // A 401 is the answer, not a hiccup: do not make the visitor wait through retries for it.
    retry: (count, error) => (error as { status?: number }).status !== 401 && count < 3,
  });
  const [switching, setSwitching] = useState(false);
  const selection = useMutation({
    mutationFn: profilesApi.select,
    onSuccess: async () => {
      setSwitching(false);
      // Ratings are per profile (#1283). The store keeps a local rating over a
      // refetched one, so drop the previous profile's tracks before refetching.
      useTrackStore.getState().clearTracks();
      await client.invalidateQueries();
    },
  });
  const attempted = useRef<string | null>(null);
  const data = profiles.data;
  // Persist the sole or automatically mapped profile too, allowing opt-in API enforcement on LAN browsers.
  useEffect(() => {
    if (data?.current && !data.selected && attempted.current !== data.current.id) {
      attempted.current = data.current.id;
      selection.mutate(data.current.id);
    }
  }, [data, selection]);
  // AUTH_PROFILE_PICKER=false (#1657) and no token: every API call is refused, so say why.
  if ((profiles.error as { status?: number } | null)?.status === 401)
    return (
      <Box role="alert" p={8} maxW="md" mx="auto" mt={24} textAlign="center">
        <Heading size="lg" mb={3}>
          This server requires an API token
        </Heading>
        <Text color="fg.muted">
          Open the Groovenet app and pair with this server&apos;s address and a token, or use a
          client that sends one.
        </Text>
      </Box>
    );
  return (
    <Context.Provider value={{ data, switchProfile: () => setSwitching(true) }}>
      {children}
      <ProfilePicker
        profiles={data?.users ?? []}
        open={switching || (!!data && shouldShowPicker(data.users, data.current))}
        dismissible={switching && !!data?.current}
        pending={selection.isPending}
        error={selection.error?.message}
        onSelect={(id) => selection.mutate(id)}
        onClose={() => setSwitching(false)}
      />
    </Context.Provider>
  );
}
