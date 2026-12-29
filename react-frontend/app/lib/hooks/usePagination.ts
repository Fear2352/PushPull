"use client";

import { useQuery, type QueryKey } from "@tanstack/react-query";
import type { AxiosResponse } from "axios";
import { useState } from "react";
import type { PaginatedResponse } from "@/lib/types";

interface UsePaginationOptions<T> {
  queryKey: QueryKey;
  queryFn: (page: number) => Promise<AxiosResponse<PaginatedResponse<T>>>;
  initialPage?: number;
  staleTime?: number;
  enabled?: boolean;
}

export function usePagination<T>({
  queryKey,
  queryFn,
  initialPage = 1,
  staleTime,
  enabled = true,
}: UsePaginationOptions<T>) {
  const [page, setPage] = useState(initialPage);

  const query = useQuery({
    queryKey: [...queryKey, { page }],
    queryFn: () => queryFn(page).then((res) => res.data),
    staleTime,
    enabled,
    placeholderData: (previousData) => previousData,
  });

  return {
    data: query.data?.data ?? [],
    page,
    setPage,
    totalPages: query.data?.last_page ?? 1,
    total: query.data?.total ?? 0,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    error: query.error,
  };
}
