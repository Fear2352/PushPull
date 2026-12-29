// API response wrapper types

export interface ApiError {
  message: string;
  errors?: ValidationErrors;
}

export type ValidationErrors = Record<string, string[]>;

export interface PaginatedResponse<T> {
  data: T[];
  current_page: number;
  last_page: number;
  per_page: number;
  total: number;
  from?: number | null;
  to?: number | null;
}

export interface CursorPaginatedResponse<T> {
  data: T[];
  next_cursor: string | null;
  has_more: boolean;
}
