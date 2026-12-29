"use client";

import { Moon, Sun, Scale } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { useTheme } from "@/lib/hooks/useTheme";
import { useWeightUnit } from "@/lib/hooks/useWeightUnit";

export default function AppearanceSettingsPage() {
  const { theme, setTheme } = useTheme();
  const { unit, setUnit } = useWeightUnit();

  return (
    <>
      <PageHeader
        title="Appearance"
        description="Theme and unit preferences. Stored locally on this device."
      />

      <section className="settings-section">
        <h2 className="settings-section-title">Theme</h2>
        <p className="settings-section-description">
          Switch between dark and light mode. The change takes effect
          immediately and is saved on this device.
        </p>
        <div
          className="settings-toggle-group"
          role="group"
          aria-label="Theme"
        >
          <button
            type="button"
            className="settings-toggle"
            data-active={theme === "dark"}
            aria-pressed={theme === "dark"}
            onClick={() => setTheme("dark")}
          >
            <Moon size={14} aria-hidden="true" />
            Dark
          </button>
          <button
            type="button"
            className="settings-toggle"
            data-active={theme === "light"}
            aria-pressed={theme === "light"}
            onClick={() => setTheme("light")}
          >
            <Sun size={14} aria-hidden="true" />
            Light
          </button>
        </div>
      </section>

      <hr className="settings-divider" />

      <section className="settings-section">
        <h2 className="settings-section-title">
          <Scale size={16} aria-hidden="true" /> Weight unit
        </h2>
        <p className="settings-section-description">
          Display weights in kilograms or pounds. Backed by the same value
          internally — switching never affects your logs.
        </p>
        <div
          className="settings-toggle-group"
          role="group"
          aria-label="Weight unit"
        >
          <button
            type="button"
            className="settings-toggle"
            data-active={unit === "kg"}
            aria-pressed={unit === "kg"}
            onClick={() => setUnit("kg")}
          >
            kg
          </button>
          <button
            type="button"
            className="settings-toggle"
            data-active={unit === "lbs"}
            aria-pressed={unit === "lbs"}
            onClick={() => setUnit("lbs")}
          >
            lbs
          </button>
        </div>
      </section>

    </>
  );
}
