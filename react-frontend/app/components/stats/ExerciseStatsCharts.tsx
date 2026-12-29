"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { ExerciseStats } from "@/lib/api/stats";
import { useWeightUnit } from "@/lib/hooks/useWeightUnit";

/**
 * Chart + PR list + recent sets table for the expanded exercise stats
 * card. Loaded lazily via `next/dynamic({ ssr: false })` from
 * `ExerciseStatsCard` so the Recharts bundle only ships to users who
 * actually expand a card (plan 18.10 — "Recharts via `next/dynamic`").
 *
 * Weight axis labels + table values convert to the user's preferred
 * unit via `useWeightUnit`. The stored values on every data point stay
 * kg — only the display conversion happens here.
 */

export function ExerciseStatsCharts({ stats }: { stats: ExerciseStats }) {
  const { unit, fromKg, formatWeight } = useWeightUnit();

  const oneRmSeries = stats.estimated_1rm_progression.map((entry) => ({
    date: entry.date,
    estimated_1rm: Number(fromKg(entry.estimated_1rm).toFixed(1)),
  }));

  const volumeSeries = stats.volume_over_time.map((entry) => ({
    date: entry.date,
    // Volume is a derived aggregate (weight × reps). Converting the
    // units means multiplying by the conversion factor linearly, which
    // preserves the shape of the chart while matching the axis label.
    total_volume: Number(fromKg(entry.total_volume).toFixed(1)),
  }));

  return (
    <div className="exercise-stats-charts">
      <section className="exercise-stats-chart-section">
        <h4 className="exercise-stats-chart-title">
          Estimated 1RM progression
        </h4>
        {oneRmSeries.length === 0 ? (
          <div className="exercise-stats-chart-empty">
            No 1RM data in the selected range.
          </div>
        ) : (
          <div className="exercise-stats-chart-wrap">
            <ResponsiveContainer width="100%" height={180}>
              <LineChart data={oneRmSeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis
                  dataKey="date"
                  stroke="var(--text-muted)"
                  fontSize={11}
                />
                <YAxis
                  stroke="var(--text-muted)"
                  fontSize={11}
                  label={{
                    value: unit,
                    position: "insideLeft",
                    angle: -90,
                    fill: "var(--text-muted)",
                    fontSize: 11,
                  }}
                />
                <Tooltip
                  contentStyle={{
                    background: "var(--surface-2)",
                    border: "1px solid var(--border)",
                    borderRadius: 6,
                    fontSize: 12,
                  }}
                  labelStyle={{ color: "var(--text)" }}
                />
                <Line
                  type="monotone"
                  dataKey="estimated_1rm"
                  stroke="var(--accent)"
                  strokeWidth={2}
                  dot={{ r: 3, fill: "var(--accent)" }}
                  activeDot={{ r: 5 }}
                  name="Est. 1RM"
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      <section className="exercise-stats-chart-section">
        <h4 className="exercise-stats-chart-title">Volume per session</h4>
        {volumeSeries.length === 0 ? (
          <div className="exercise-stats-chart-empty">
            No volume data in the selected range.
          </div>
        ) : (
          <div className="exercise-stats-chart-wrap">
            <ResponsiveContainer width="100%" height={180}>
              <BarChart data={volumeSeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis
                  dataKey="date"
                  stroke="var(--text-muted)"
                  fontSize={11}
                />
                <YAxis stroke="var(--text-muted)" fontSize={11} />
                <Tooltip
                  contentStyle={{
                    background: "var(--surface-2)",
                    border: "1px solid var(--border)",
                    borderRadius: 6,
                    fontSize: 12,
                  }}
                  labelStyle={{ color: "var(--text)" }}
                />
                <Bar
                  dataKey="total_volume"
                  fill="var(--accent-dim)"
                  name="Volume"
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      <section className="exercise-stats-pr-section">
        <h4 className="exercise-stats-chart-title">Personal records</h4>
        <dl className="exercise-stats-pr-list">
          <div>
            <dt>Heaviest weight</dt>
            <dd>
              {stats.personal_records.heaviest_weight
                ? `${formatWeight(
                    stats.personal_records.heaviest_weight.weight,
                  )} × ${stats.personal_records.heaviest_weight.reps}`
                : "—"}
            </dd>
          </div>
          <div>
            <dt>Most reps</dt>
            <dd>
              {stats.personal_records.most_reps
                ? `${stats.personal_records.most_reps.reps} @ ${formatWeight(
                    stats.personal_records.most_reps.weight,
                  )}`
                : "—"}
            </dd>
          </div>
          <div>
            <dt>Highest volume set</dt>
            <dd>
              {stats.personal_records.highest_volume_set
                ? `${formatWeight(
                    stats.personal_records.highest_volume_set.weight,
                  )} × ${stats.personal_records.highest_volume_set.reps}`
                : "—"}
            </dd>
          </div>
          <div>
            <dt>Best est. 1RM</dt>
            <dd>
              {stats.personal_records.best_estimated_1rm
                ? formatWeight(
                    stats.personal_records.best_estimated_1rm.estimated_1rm,
                  )
                : "—"}
            </dd>
          </div>
        </dl>
      </section>

      <section className="exercise-stats-recent-section">
        <h4 className="exercise-stats-chart-title">Recent sets</h4>
        {stats.recent_sets.length === 0 ? (
          <div className="exercise-stats-chart-empty">
            No recent sets logged.
          </div>
        ) : (
          <table className="exercise-stats-recent-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Reps</th>
                <th>Weight</th>
                <th>RIR</th>
              </tr>
            </thead>
            <tbody>
              {stats.recent_sets.map((set, index) => (
                <tr key={`${set.date}-${set.set_index}-${index}`}>
                  <td>{set.date}</td>
                  <td>{set.reps}</td>
                  <td>{formatWeight(set.weight)}</td>
                  <td>{set.rir ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
