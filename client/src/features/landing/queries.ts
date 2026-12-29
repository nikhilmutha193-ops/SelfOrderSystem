import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { instagramApi, type InstagramSettings, type InstagramState } from "./api";

const instagramKey = ["landing", "instagram"] as const;

export function useInstagram() {
  return useQuery({ queryKey: instagramKey, queryFn: instagramApi.get });
}

/** Settings and fetch answer with the whole state (settings, status and reels), so the screen is replaced by it. */
function useStateMutation<TVars, TData extends InstagramState>(fn: (vars: TVars) => Promise<TData>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (state) => queryClient.setQueryData(instagramKey, { feed: state.feed, reels: state.reels, posts: state.posts, connection: state.connection, serpApi: state.serpApi }),
  });
}

export const useSaveInstagram = () => useStateMutation((settings: InstagramSettings) => instagramApi.save(settings));

export const useFetchInstagram = () => useStateMutation(() => instagramApi.fetchNow());

export const useConnectInstagramToken = () => useStateMutation((token: string) => instagramApi.connectToken(token));

export const useSaveSerpApiKey = () => useStateMutation((key: string) => instagramApi.saveSerpApiKey(key));

export const useSaveInstagramProfile = () =>
  useStateMutation((details: Parameters<typeof instagramApi.saveProfile>[0]) => instagramApi.saveProfile(details));

export const useRemoveInstagramToken = () => useStateMutation(() => instagramApi.removeToken());

export function useSetReelHidden() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, hidden }: { id: string; hidden: boolean }) => instagramApi.setHidden(id, hidden),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: instagramKey }),
  });
}
