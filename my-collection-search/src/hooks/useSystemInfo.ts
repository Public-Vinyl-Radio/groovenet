import { useQuery } from "@tanstack/react-query";

import { queryKeys } from "@/lib/queryKeys";
import {
  fetchStatusInfo,
  fetchStorageInfo,
  fetchUpdateInfo,
  fetchVersionInfo,
} from "@/services/internalApi/system";
import { fetchApiUsage } from "@/services/internalApi/usage";

export function useVersionInfo() {
  return useQuery({
    queryKey: queryKeys.version(),
    queryFn: fetchVersionInfo,
    staleTime: Infinity, // build info doesn't change while the app runs
  });
}

export function useStatusInfo() {
  return useQuery({
    queryKey: queryKeys.status(),
    queryFn: fetchStatusInfo,
    refetchInterval: 30_000,
    staleTime: 15_000,
  });
}

export function useUpdateInfo() {
  return useQuery({
    queryKey: queryKeys.updateCheck(),
    queryFn: fetchUpdateInfo,
    staleTime: 60 * 60_000, // upstream is cached ~1h; no need to poll faster
  });
}

export function useStorageInfo() {
  return useQuery({
    queryKey: queryKeys.storage(),
    queryFn: fetchStorageInfo,
    staleTime: 60_000,
  });
}

export function useApiUsage() {
  return useQuery({
    queryKey: queryKeys.apiUsage(),
    queryFn: () => fetchApiUsage(),
    staleTime: 60_000, // the rollup is written about once a minute
  });
}
