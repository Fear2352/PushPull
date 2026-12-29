"use client";

import { useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { Checkbox } from "@/components/ui/Checkbox";
import { Select } from "@/components/ui/select";
import {
  useMuscles,
  useMuscleGroups,
  useCategories,
} from "@/lib/hooks/useLookups";

/**
 * Grouped multi-select muscle picker with per-muscle engagement category.
 * Feature 04 — muscle hierarchy: atomic muscles are grouped under their
 * muscle_group with a prominent "Select all [Group]" checkbox at the
 * top of each group. Checking it assigns every muscle in that group at
 * primary engagement (skipping already-selected muscles so user-set
 * categories aren't clobbered); unchecking drops every muscle in the
 * group from the selection.
 *
 * The component is fully controlled — the parent owns the selection
 * state and passes it in via `value`. Each selection is
 * `{ muscle_id, category_id }`.
 */
export interface MuscleSelection {
  muscle_id: number;
  category_id: number;
}

export function ExerciseMuscleSelector({
  value,
  onChange,
  disabled = false,
}: {
  value: MuscleSelection[];
  onChange: (next: MuscleSelection[]) => void;
  disabled?: boolean;
}) {
  const muscles = useMuscles();
  const muscleGroups = useMuscleGroups();
  const categories = useCategories();
  const [search, setSearch] = useState("");

  // Muscle lookup by id (drives the selected-chip display label).
  const muscleById = useMemo(() => {
    const map = new Map<number, { name: string; groupName?: string }>();
    muscles.data?.forEach((m) =>
      map.set(m.id, {
        name: m.name,
        groupName: m.muscle_group?.name,
      })
    );
    return map;
  }, [muscles.data]);

  const selectedIds = useMemo(
    () => new Set(value.map((v) => v.muscle_id)),
    [value]
  );

  const defaultCategoryId = useMemo(() => {
    if (!categories.data || categories.data.length === 0) return 0;
    const primary = categories.data.find(
      (c) => c.name.toLowerCase() === "primary"
    );
    return primary?.id ?? categories.data[0].id;
  }, [categories.data]);

  // Bucket muscles by group id + apply search filter. Search matches the
  // atomic muscle name OR the group name so typing "chest" surfaces every
  // Chest-group muscle even though "Chest" is not an atomic muscle.
  const groupedMuscles = useMemo(() => {
    const term = search.trim().toLowerCase();
    const byGroup = new Map<
      number,
      {
        groupId: number;
        groupName: string;
        matchesGroup: boolean;
        muscles: { id: number; name: string }[];
      }
    >();

    // Seed the buckets in muscle_groups sort order so the rendered list
    // is deterministic regardless of the muscles response order.
    muscleGroups.data?.forEach((g) => {
      const matchesGroup = term === "" || g.name.toLowerCase().includes(term);
      byGroup.set(g.id, {
        groupId: g.id,
        groupName: g.name,
        matchesGroup,
        muscles: [],
      });
    });

    muscles.data?.forEach((m) => {
      const bucket = byGroup.get(m.muscle_group_id);
      if (!bucket) return;
      if (term === "") {
        bucket.muscles.push({ id: m.id, name: m.name });
        return;
      }
      if (bucket.matchesGroup || m.name.toLowerCase().includes(term)) {
        bucket.muscles.push({ id: m.id, name: m.name });
      }
    });

    return Array.from(byGroup.values()).filter(
      (g) => g.muscles.length > 0 || (term !== "" && g.matchesGroup)
    );
  }, [muscles.data, muscleGroups.data, search]);

  const addMuscle = (muscleId: number) => {
    if (disabled) return;
    if (selectedIds.has(muscleId)) return;
    if (!defaultCategoryId) return;
    onChange([
      ...value,
      { muscle_id: muscleId, category_id: defaultCategoryId },
    ]);
  };

  const removeMuscle = (muscleId: number) => {
    if (disabled) return;
    onChange(value.filter((v) => v.muscle_id !== muscleId));
  };

  const setCategory = (muscleId: number, categoryId: number) => {
    if (disabled) return;
    onChange(
      value.map((v) =>
        v.muscle_id === muscleId ? { ...v, category_id: categoryId } : v
      )
    );
  };

  // "Select all [Group]" — adds every muscle in the group at primary
  // engagement (skipping those already selected so user-set category
  // assignments aren't clobbered), OR removes every muscle in the group
  // if all of them are already selected. Drives the prominent checkbox
  // row at the top of each group.
  const toggleWholeGroup = (groupId: number) => {
    if (disabled) return;
    if (!defaultCategoryId) return;
    const groupMuscleIds = (muscles.data ?? [])
      .filter((m) => m.muscle_group_id === groupId)
      .map((m) => m.id);
    if (groupMuscleIds.length === 0) return;
    const allSelected = groupMuscleIds.every((id) => selectedIds.has(id));
    if (allSelected) {
      const drop = new Set(groupMuscleIds);
      onChange(value.filter((v) => !drop.has(v.muscle_id)));
      return;
    }
    const additions: MuscleSelection[] = [];
    groupMuscleIds.forEach((id) => {
      if (!selectedIds.has(id)) {
        additions.push({ muscle_id: id, category_id: defaultCategoryId });
      }
    });
    if (additions.length === 0) return;
    onChange([...value, ...additions]);
  };

  return (
    <div className="muscle-selector">
      <div className="muscle-selector-search">
        <Search size={14} aria-hidden="true" />
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search muscles or groups…"
          aria-label="Search muscles or groups"
          disabled={disabled}
        />
      </div>

      <ul className="muscle-selector-list" aria-label="Available muscles">
        {muscles.isLoading || muscleGroups.isLoading ? (
          <li className="muscle-selector-list-empty">Loading muscles…</li>
        ) : groupedMuscles.length === 0 ? (
          <li className="muscle-selector-list-empty">No muscles match.</li>
        ) : (
          groupedMuscles.map((group) => {
            const allIds = group.muscles.map((m) => m.id);
            const allSelected =
              allIds.length > 0 && allIds.every((id) => selectedIds.has(id));
            const someSelected =
              !allSelected && allIds.some((id) => selectedIds.has(id));
            return (
              <li key={group.groupId} className="muscle-selector-group">
                <label className="muscle-selector-group-selectall">
                  <Checkbox
                    checked={allSelected}
                    ref={(el) => {
                      if (el !== null) el.indeterminate = someSelected;
                    }}
                    onChange={() => toggleWholeGroup(group.groupId)}
                    disabled={disabled || allIds.length === 0}
                    aria-label={`Select all ${group.groupName} muscles`}
                  />
                  <span className="muscle-selector-group-selectall-label">
                    Select all <strong>{group.groupName}</strong>
                  </span>
                </label>
                <ul className="muscle-selector-group-muscles">
                  {group.muscles.map((m) => {
                    const already = selectedIds.has(m.id);
                    return (
                      <li key={m.id}>
                        <button
                          type="button"
                          className="muscle-selector-list-item"
                          onClick={() => addMuscle(m.id)}
                          disabled={already || disabled}
                          aria-pressed={already}
                        >
                          <span>{m.name}</span>
                          {already ? <span aria-hidden="true">✓</span> : null}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </li>
            );
          })
        )}
      </ul>

      {value.length === 0 ? (
        <p className="muscle-selector-empty">
          No muscles selected yet. Pick at least one from the list above.
        </p>
      ) : (
        <div
          className="muscle-selector-selected"
          aria-label="Selected muscles"
        >
          {value.map((sel) => {
            const entry = muscleById.get(sel.muscle_id);
            const name = entry?.name ?? `#${sel.muscle_id}`;
            return (
              <div key={sel.muscle_id} className="muscle-selector-chip">
                <span className="muscle-selector-chip-name">{name}</span>
                {entry?.groupName ? (
                  <span className="muscle-selector-chip-group">
                    {entry.groupName}
                  </span>
                ) : null}
                <Select
                  className="muscle-selector-chip-select"
                  valueType="number"
                  options={
                    categories.data?.map((c) => ({
                      value: String(c.id),
                      label: c.name,
                    })) ?? []
                  }
                  value={sel.category_id}
                  onValueChange={(next) => setCategory(sel.muscle_id, next)}
                  disabled={disabled || categories.isLoading}
                  aria-label={`Category for ${name}`}
                />
                <button
                  type="button"
                  className="muscle-selector-chip-remove"
                  onClick={() => removeMuscle(sel.muscle_id)}
                  aria-label={`Remove ${name}`}
                  disabled={disabled}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
