"use client";

import {
  useInfiniteQuery,
  type QueryKey,
} from "@tanstack/react-query";
import type { AxiosResponse } from "axios";
import type { CursorPaginatedResponse } from "@/lib/types";

interface UseCursorPaginationOptions<T> {
  queryKey: QueryKey;
  queryFn: (
    cursor?: string
  ) => Promise<AxiosResponse<CursorPaginatedResponse<T>>>;
  staleTime?: number;
  enabled?: boolean;
}

export function useCursorPagination<T>({
  queryKey,
  queryFn,
  staleTime,
  enabled = true,
}: UseCursorPaginationOptions<T>) {
  const query = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) =>
      queryFn(pageParam as string | undefined).then((res) => res.data),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) =>
      lastPage.has_more ? lastPage.next_cursor ?? undefined : undefined,
    staleTime,
    enabled,
  });

  const data = query.data?.pages.flatMap((page) => page.data) ?? [];

  return {
    data,
    fetchNextPage: query.fetchNextPage,
    hasNextPage: query.hasNextPage,
    isFetchingNextPage: query.isFetchingNextPage,
    isLoading: query.isLoading,
    error: query.error,
  };
}
