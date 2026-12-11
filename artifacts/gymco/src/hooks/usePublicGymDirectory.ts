import {
  getListGymsQueryKey,
  useListGyms,
} from "@workspace/api-client-react";

export function usePublicGymDirectory() {
  const query = useListGyms(undefined, {
    query: {
      queryKey: getListGymsQueryKey(),
      staleTime: 0,
      refetchOnMount: "always",
      refetchInterval: 60_000,
    },
  });

  return {
    gyms: query.data ?? [],
    gymCount: query.data?.length ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: query.refetch,
  };
}
