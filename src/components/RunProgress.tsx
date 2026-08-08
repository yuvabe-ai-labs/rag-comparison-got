"use client";

import { Check, Loader2 } from "lucide-react";

export type StageStatus = "pending" | "running" | "done";

export interface StageState {
  vector: StageStatus;
  graph: StageStatus;
  hybrid: StageStatus;
  judge: StageStatus;
}

const STAGES: { key: keyof StageState; label: string }[] = [
  { key: "vector", label: "Vector RAG" },
  { key: "graph", label: "Graph RAG" },
  { key: "hybrid", label: "Hybrid RAG" },
  { key: "judge", label: "Judging" },
];

function StageMark({ status }: { status: StageStatus }) {
  if (status === "done") {
    return (
      <span className="gradient-purple flex h-5 w-5 items-center justify-center rounded-full text-primary-foreground">
        <Check size={12} strokeWidth={3} />
      </span>
    );
  }
  if (status === "running") {
    return (
      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary/10 text-primary">
        <Loader2 size={12} className="animate-spin" />
      </span>
    );
  }
  return <span className="flex h-5 w-5 items-center justify-center rounded-full border border-border" />;
}

export default function RunProgress({ stages }: { stages: StageState }) {
  const done = STAGES.filter(({ key }) => stages[key] === "done").length;
  const pct = Math.round((done / STAGES.length) * 100);
  return (
    <div className="surface-card flex flex-col gap-4 p-6">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold tracking-[0.16em] text-muted-foreground uppercase">
          Running pipelines…
        </p>
        <span className="text-xs font-semibold text-primary">
          {done}/{STAGES.length}
        </span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
        <div
          className="gradient-purple h-full rounded-full transition-[width] duration-500 ease-out"
          style={{ width: `${pct}%` }}
        />
      </div>
      <ul className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
        {STAGES.map(({ key, label }) => {
          const status = stages[key];
          const tone =
            status === "done"
              ? "text-foreground"
              : status === "running"
                ? "text-primary font-medium"
                : "text-muted-foreground";
          return (
            <li key={key} className={`flex items-center gap-2 ${tone}`}>
              <StageMark status={status} />
              <span>{label}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
