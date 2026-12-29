import apiClient, { parseResponse } from "./apiConfig";
import {
  UserProfileSchema,
  UserProfileResponseSchema,
  FollowUserSchema,
} from "@/lib/types/userSchema";
import { PaginatedResponseSchema } from "@/lib/types/sharedSchema";
import type {
  PaginatedResponse,
  UserProfile,
  FollowUser,
} from "@/lib/types";

// Paginator schemas built once at module load. Search returns
// `UserProfileResource` collections; follow listings return the
// lighter `FollowResource` shape — two different paginators despite
// both showing users on the surface.
const PaginatedUserProfilesResponseSchema =
  PaginatedResponseSchema(UserProfileSchema);
const PaginatedFollowUsersResponseSchema =
  PaginatedResponseSchema(FollowUserSchema);

// NOTE: The auth user's own profile is updated via `updateAuthProfile` in
// `lib/api/auth.ts` (PUT /auth/user). The function below was removed because
// it pointed at the same route — having two helpers for the same endpoint is
// confusing. All Phase 8+ callers should use `updateAuthProfile`.

/**
 * Searches users by username substring. The backend returns
 * `UserProfileResource` collections — NOT the authenticated-self `User`
 * shape — so consumers get `{id, username, bio, counts, ...}` fields.
 * Drift caught in Phase 8.3: the prior `PaginatedResponse<User>` type
 * was wrong, and any consumer reading `user.email` got undefined.
 */
export const searchUsers = async (params: {
  search: string;
  page?: number;
}) => {
  const res = await apiClient.get<PaginatedResponse<UserProfile>>("/users", {
    params,
  });
  res.data = parseResponse(
    PaginatedUserProfilesResponseSchema,
    res.data,
    "GET /users"
  );
  return res;
};

export const getUserProfile = async (username: string) => {
  const res = await apiClient.get<{ data: UserProfile }>(
    `/users/${encodeURIComponent(username)}`
  );
  parseResponse(
    UserProfileResponseSchema,
    res.data,
    "GET /users/:username"
  );
  return res;
};

export const follow = (username: string) =>
  apiClient.post(`/users/${encodeURIComponent(username)}/follow`);

export const unfollow = (username: string) =>
  apiClient.delete(`/users/${encodeURIComponent(username)}/follow`);

export const getFollowers = async (
  username: string,
  params?: { page?: number; per_page?: number }
) => {
  const res = await apiClient.get<PaginatedResponse<FollowUser>>(
    `/users/${encodeURIComponent(username)}/followers`,
    { params }
  );
  res.data = parseResponse(
    PaginatedFollowUsersResponseSchema,
    res.data,
    "GET /users/:username/followers"
  );
  return res;
};

export const getFollowing = async (
  username: string,
  params?: { page?: number; per_page?: number }
) => {
  const res = await apiClient.get<PaginatedResponse<FollowUser>>(
    `/users/${encodeURIComponent(username)}/following`,
    { params }
  );
  res.data = parseResponse(
    PaginatedFollowUsersResponseSchema,
    res.data,
    "GET /users/:username/following"
  );
  return res;
};

