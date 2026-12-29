"use client";

import { useQuery } from "@tanstack/react-query";
import {
  getMuscles,
  getMuscleGroups,
  getCategories,
  getBlockTypes,
  getVisibilityTypes,
} from "@/lib/api/lookups";
import { STALE_TIMES } from "@/lib/queryClient";

export function useMuscles() {
  return useQuery({
    queryKey: ["muscles"],
    queryFn: () => getMuscles().then((res) => res.data.data),
    staleTime: STALE_TIMES.lookups,
  });
}

export function useMuscleGroups() {
  return useQuery({
    queryKey: ["muscle-groups"],
    queryFn: () => getMuscleGroups().then((res) => res.data.data),
    staleTime: STALE_TIMES.lookups,
  });
}

export function useCategories() {
  return useQuery({
    queryKey: ["categories"],
    queryFn: () => getCategories().then((res) => res.data.data),
    staleTime: STALE_TIMES.lookups,
  });
}

export function useBlockTypes() {
  return useQuery({
    queryKey: ["blockTypes"],
    queryFn: () => getBlockTypes().then((res) => res.data.data),
    staleTime: STALE_TIMES.lookups,
  });
}

export function useVisibilityTypes() {
  return useQuery({
    queryKey: ["visibilityTypes"],
    queryFn: () => getVisibilityTypes().then((res) => res.data.data),
    staleTime: STALE_TIMES.lookups,
  });
}
