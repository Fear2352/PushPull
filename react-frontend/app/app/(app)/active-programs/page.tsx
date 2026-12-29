"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CalendarClock, CalendarDays, Pencil, Plus, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/assets/EmptyState";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { ActivateProgramDialog } from "@/components/active-programs/ActivateProgramDialog";
import { EditActiveProgramDialog } from "@/components/active-programs/EditActiveProgramDialog";
import {
  createActiveProgram,
  deleteActiveProgram,
  getActivePrograms,
  updateActiveProgram,
} from "@/lib/api/activePrograms";
import { newIdempotencyKey } from "@/lib/api/apiConfig";
import { STALE_TIMES } from "@/lib/queryClient";
import type {
  CreateActiveProgramPayload,
  UpdateActiveProgramPayload,
  UserActiveProgram,
  ValidationErrors,
} from "@/lib/types";
import { AxiosError } from "axios";
import { repoUrl } from "@/lib/urls/repoUrls";

export default function ActiveProgramsPage() {
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ["active-programs", "list"],
    queryFn: () =>
      getActivePrograms({ page: 1, per_page: 100 }).then((res) => res.data),
    staleTime: STALE_TIMES.library,
  });

  const [activateOpen, setActivateOpen] = useState(false);
  const [activateErrors, setActivateErrors] = useState<ValidationErrors>();
  const [activateFormError, setActivateFormError] = useState<string | undefined>();

  const [editTarget, setEditTarget] = useState<UserActiveProgram | null>(null);
  const [editErrors, setEditErrors] = useState<ValidationErrors>();

  const [deactivateTarget, setDeactivateTarget] =
    useState<UserActiveProgram | null>(null);

  const activateMutation = useMutation({
    mutationFn: (vars: {
      data: CreateActiveProgramPayload;
      idempotencyKey: string;
    }) => createActiveProgram(vars.data, vars.idempotencyKey),
    onSuccess: () => {
      toast.success("Program activated.");
      setActivateOpen(false);
      setActivateErrors(undefined);
      setActivateFormError(undefined);
      queryClient.invalidateQueries({ queryKey: ["active-programs"] });
    },
    onError: (error) => {
      // 422 is silenced at the global MutationCache (`lib/queryClient.ts`).
      // We extract field errors here for inline rendering in the dialog.
      if (error instanceof AxiosError && error.response?.status === 422) {
        setActivateErrors(error.response.data?.errors ?? {});
        setActivateFormError(undefined);
        return;
      }
      // Non-422 (most often 5xx from a corrupt-merge program commit
      // before the Phase D.2 data-fix migration runs in prod) — keep
      // the dialog open and surface a clearer inline message instead
      // of relying on the global error toast (vcs_engine_fixes.md
      // Phase D.3).
      setActivateErrors(undefined);
      setActivateFormError(
        "Couldn't activate this program. Try again, or pick a different version.",
      );
    },
  });

  const updateMutation = useMutation({
    mutationFn: (vars: { id: number; data: UpdateActiveProgramPayload }) =>
      updateActiveProgram(vars.id, vars.data),
    onSuccess: () => {
      toast.success("Active program updated.");
      setEditTarget(null);
      setEditErrors(undefined);
      queryClient.invalidateQueries({ queryKey: ["active-programs"] });
    },
    onError: (error) => {
      if (error instanceof AxiosError && error.response?.status === 422) {
        setEditErrors(error.response.data?.errors ?? {});
      }
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => deleteActiveProgram(id),
    onSuccess: () => {
      toast.success("Program deactivated.");
      setDeactivateTarget(null);
      queryClient.invalidateQueries({ queryKey: ["active-programs"] });
    },
  });

  const activePrograms = query.data?.data ?? [];

  return (
    <section className="app-page active-programs-page">
      <PageHeader
        title="Active Programs"
        description="Pin a program version to your schedule. Each active program drives your Today view and month calendar."
        actions={
          <>
            <Link href="/schedule" className="btn-ghost">
              <CalendarDays size={14} aria-hidden="true" /> View Schedule
            </Link>
            <button
              type="button"
              className="btn-primary"
              onClick={() => {
                setActivateErrors(undefined);
                setActivateFormError(undefined);
                setActivateOpen(true);
              }}
            >
              <Plus size={14} aria-hidden="true" /> Activate Program
            </button>
          </>
        }
      />

      {query.isError ? (
        <div className="library-error" role="alert">
          Couldn&apos;t load active programs. Please try again.
        </div>
      ) : null}

      {query.isLoading ? (
        <div className="library-loading" role="status" aria-busy="true">
          Loading active programs...
        </div>
      ) : activePrograms.length === 0 ? (
        <EmptyState
          icon={<CalendarClock size={32} aria-hidden="true" />}
          title="No active programs"
          message="Activate a program to see today's workout and your upcoming schedule."
          action={{
            label: "Activate Program",
            onClick: () => setActivateOpen(true),
          }}
        />
      ) : (
        <ul className="active-programs-list">
          {activePrograms.map((ap) => (
            <ActiveProgramCard
              key={ap.id}
              activeProgram={ap}
              onEdit={() => {
                setEditErrors(undefined);
                setEditTarget(ap);
              }}
              onDeactivate={() => setDeactivateTarget(ap)}
            />
          ))}
        </ul>
      )}

      <ActivateProgramDialog
        isOpen={activateOpen}
        isSubmitting={activateMutation.isPending}
        fieldErrors={activateErrors}
        formError={activateFormError}
        onCancel={() => {
          if (activateMutation.isPending) return;
          setActivateOpen(false);
          setActivateErrors(undefined);
          setActivateFormError(undefined);
        }}
        onConfirm={(payload) => {
          if (activateMutation.isPending) return;
          setActivateErrors(undefined);
          setActivateFormError(undefined);
          activateMutation.mutate({
            data: payload,
            idempotencyKey: newIdempotencyKey(),
          });
        }}
      />

      <EditActiveProgramDialog
        isOpen={editTarget !== null}
        activeProgram={editTarget}
        isSubmitting={updateMutation.isPending}
        fieldErrors={editErrors}
        onCancel={() => {
          if (updateMutation.isPending) return;
          setEditTarget(null);
          setEditErrors(undefined);
        }}
        onConfirm={(payload) => {
          if (!editTarget || updateMutation.isPending) return;
          setEditErrors(undefined);
          updateMutation.mutate({ id: editTarget.id, data: payload });
        }}
      />

      {deactivateTarget ? (
        <ConfirmDialog
          title="Deactivate program?"
          message={`"${
            deactivateTarget.program_commit?.program_name ?? "This program"
          }" will stop appearing in your schedule. Your workout logs are kept.`}
          confirmLabel={deleteMutation.isPending ? "Deactivating..." : "Deactivate"}
          cancelLabel="Cancel"
          variant="danger"
          confirmDisabled={deleteMutation.isPending}
          onConfirm={() => {
            if (deleteMutation.isPending) return;
            deleteMutation.mutate(deactivateTarget.id);
          }}
          onCancel={() => {
            if (deleteMutation.isPending) return;
            setDeactivateTarget(null);
          }}
        />
      ) : null}
    </section>
  );
}

function ActiveProgramCard({
  activeProgram,
  onEdit,
  onDeactivate,
}: {
  activeProgram: UserActiveProgram;
  onEdit: () => void;
  onDeactivate: () => void;
}) {
  const name = activeProgram.program_commit?.program_name ?? "Program";
  const commitHash = activeProgram.program_commit?.hash?.slice(0, 7);
  const totalDays = activeProgram.total_days;
  const dayIndex = activeProgram.current_day_index;
  const progressPct =
    totalDays > 0 && dayIndex !== null
      ? Math.min(100, Math.round(((dayIndex + 1) / totalDays) * 100))
      : 0;

  const dateRange = activeProgram.repeat_forever
    ? `${activeProgram.start_date} · repeating`
    : activeProgram.end_date
      ? `${activeProgram.start_date} → ${activeProgram.end_date}`
      : `${activeProgram.start_date} · no end date`;

  return (
    <li className="active-program-card">
      <div className="active-program-card-header">
        <div className="active-program-card-title-row">
          <h2 className="active-program-card-title">
            {activeProgram.program_commit?.program_slug && activeProgram.program_commit?.program_creator ? (
              <Link href={repoUrl("programs", activeProgram.program_commit.program_creator.username, activeProgram.program_commit.program_slug)}>{name}</Link>
            ) : (
              name
            )}
          </h2>
          {commitHash ? (
            <code className="active-program-card-hash" title="Pinned version">
              {commitHash}
            </code>
          ) : null}
        </div>
        <p className="active-program-card-dates">{dateRange}</p>
      </div>

      <div className="active-program-card-progress" aria-label="Program progress">
        <div className="active-program-card-progress-bar">
          <div
            className="active-program-card-progress-fill"
            style={{ width: `${progressPct}%` }}
            aria-hidden="true"
          />
        </div>
        <p className="active-program-card-progress-text">
          {activeProgram.is_complete ? (
            <span>Program complete</span>
          ) : dayIndex === null ? (
            <span>Not started</span>
          ) : (
            <span>
              Day {dayIndex + 1} of {totalDays}
            </span>
          )}
        </p>
      </div>

      <div className="active-program-card-actions">
        <button type="button" className="btn-ghost" onClick={onEdit}>
          <Pencil size={14} aria-hidden="true" /> Edit
        </button>
        <button
          type="button"
          className="btn-ghost active-program-card-deactivate"
          onClick={onDeactivate}
        >
          <Trash2 size={14} aria-hidden="true" /> Deactivate
        </button>
      </div>
    </li>
  );
}
