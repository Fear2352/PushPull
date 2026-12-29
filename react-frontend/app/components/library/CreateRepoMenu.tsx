"use client";

import Link from "next/link";
import { Popover } from "radix-ui";
import { CalendarDays, ClipboardList, Dumbbell, Layers, Plus } from "lucide-react";

/**
 * + New repo menu — top-level affordance on `/library` (Repos hub).
 *
 * Branches to the four per-type `/library/{type}/new` pages. Chosen over
 * a wizard modal (Phase 8.1.1 option A) because each `/new` page already
 * owns its full validation + submission flow; a dropdown keeps a single
 * source of truth for repo-creation UI.
 */

interface RepoTypeOption {
  type: "exercises" | "bundles" | "workouts" | "programs";
  label: string;
  description: string;
  href: string;
  icon: React.ReactNode;
}

const REPO_OPTIONS: readonly RepoTypeOption[] = [
  {
    type: "exercises",
    label: "New exercise",
    description: "A single movement with targeted muscles.",
    href: "/library/exercises/new",
    icon: <Dumbbell size={16} aria-hidden="true" />,
  },
  {
    type: "bundles",
    label: "New bundle",
    description: "A reusable collection of exercises.",
    href: "/library/bundles/new",
    icon: <Layers size={16} aria-hidden="true" />,
  },
  {
    type: "workouts",
    label: "New workout",
    description: "A session with a versioned block tree.",
    href: "/library/workouts/new",
    icon: <ClipboardList size={16} aria-hidden="true" />,
  },
  {
    type: "programs",
    label: "New program",
    description: "A multi-week training program.",
    href: "/library/programs/new",
    icon: <CalendarDays size={16} aria-hidden="true" />,
  },
];

export function CreateRepoMenu() {
  return (
    <Popover.Root>
      <Popover.Trigger className="btn-primary create-repo-trigger" aria-label="Create a new repo">
        <Plus size={16} aria-hidden="true" />
        <span>New repo</span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="create-repo-menu"
          align="end"
          sideOffset={8}
          collisionPadding={12}
        >
          <ul className="create-repo-menu-list" role="menu" aria-label="Create a repo">
            {REPO_OPTIONS.map((opt) => (
              <li key={opt.type} role="none">
                <Popover.Close asChild>
                  <Link
                    href={opt.href}
                    role="menuitem"
                    className="create-repo-menu-option"
                    data-type={opt.type}
                  >
                    <span className="create-repo-menu-icon" aria-hidden="true">
                      {opt.icon}
                    </span>
                    <span className="create-repo-menu-option-text">
                      <span className="create-repo-menu-option-label">{opt.label}</span>
                      <span className="create-repo-menu-option-desc">{opt.description}</span>
                    </span>
                  </Link>
                </Popover.Close>
              </li>
            ))}
          </ul>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export { REPO_OPTIONS };
