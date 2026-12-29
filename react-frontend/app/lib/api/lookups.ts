import apiClient, { parseResponse } from "./apiConfig";
import {
  MusclesResponseSchema,
  MuscleGroupsResponseSchema,
  CategoriesResponseSchema,
  BlockTypesResponseSchema,
  VisibilityTypesResponseSchema,
} from "@/lib/types/lookupsSchema";
import type {
  Muscle,
  MuscleGroup,
  Category,
  BlockType,
  VisibilityType,
} from "@/lib/types";

export const getMuscles = async () => {
  const res = await apiClient.get<{ data: Muscle[] }>("/muscles");
  parseResponse(MusclesResponseSchema, res.data, "GET /muscles");
  return res;
};

export const getMuscleGroups = async () => {
  const res = await apiClient.get<{ data: MuscleGroup[] }>("/muscle-groups");
  parseResponse(MuscleGroupsResponseSchema, res.data, "GET /muscle-groups");
  return res;
};

export const getCategories = async () => {
  const res = await apiClient.get<{ data: Category[] }>("/categories");
  parseResponse(CategoriesResponseSchema, res.data, "GET /categories");
  return res;
};

export const getBlockTypes = async () => {
  const res = await apiClient.get<{ data: BlockType[] }>("/block-types");
  parseResponse(BlockTypesResponseSchema, res.data, "GET /block-types");
  return res;
};

export const getVisibilityTypes = async () => {
  const res = await apiClient.get<{ data: VisibilityType[] }>(
    "/visibility-types"
  );
  parseResponse(
    VisibilityTypesResponseSchema,
    res.data,
    "GET /visibility-types"
  );
  return res;
};
