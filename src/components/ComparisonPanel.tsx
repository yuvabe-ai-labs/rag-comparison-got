"use client";

import { ArrowRight, Quote, Trophy } from "lucide-react";
import VectorScatter from "./VectorScatter";
import KgSubgraph from "./KgSubgraph";
import RunProgress, { type StageState } from "./RunProgress";
import { MethodIcon } from "./rag/MethodIcon";
import { MAX_TOTAL } from "@/lib/display";
import { methods, type MethodKey } from "@/data/rag-comparison";
import type { ComparisonResult, MethodResult, ScatterData, Subgraph } from "@/lib/webTypes";

export type PartialAnswers = Partial<Record<MethodKey, string>>;

function winners(result: ComparisonResult): Set<MethodKey> {
  const totals: Record<MethodKey, number | null> = {
    vector: result.methods.vector.total,
    graph: result.methods.graph.total,
    hybrid: result.methods.hybrid.total,
  };
  const valued = Object.entries(totals).filter(([, v]) => typeof v === "number") as [MethodKey, number][];
  if (!valued.length) return new Set();
  const top = Math.max(...valued.map(([, v]) => v));
  return new Set(valued.filter(([, v]) => v === top).map(([k]) => k));
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-xs font-semibold tracking-[0.16em] text-muted-foreground uppercase">{children}</p>
  );
}

function Processing({ height = 220 }: { height?: number }) {
  return (
    <div
      className="flex items-center justify-center rounded-xl border border-dashed border-primary/30 bg-white/60 text-sm text-primary"
      style={{ height }}
    >
      <span className="animate-pulse">Processing…</span>
    </div>
  );
}

function ScoreCard({
  method,
  isWinner,
  result,
  answer,
}: {
  method: MethodKey;
  isWinner: boolean;
  result?: MethodResult;
  answer?: string;
}) {
  const info = methods.find((m) => m.key === method)!;
  const text = result?.answer || answer;
  return (
    <article className="surface-card interactive-card flex flex-col gap-6 p-8">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="gradient-purple h-3 w-3 rounded-full" />
          <h3 className="text-xl font-semibold text-foreground">{info.name}</h3>
          {isWinner && <Trophy size={18} className="text-primary" />}
        </div>
        {result && (
          <p className="text-lg font-semibold text-primary">
            {typeof result.total === "number" ? result.total : "—"}{" "}
            <span className="text-muted-foreground">/ {MAX_TOTAL}</span>
          </p>
        )}
      </div>
      <p className="text-sm font-medium text-muted-foreground">Answer</p>
      {text ? (
        <div className="surface-lavender max-h-[320px] flex-1 overflow-y-auto p-6 text-[15px] leading-relaxed whitespace-pre-wrap text-foreground/85 shadow-none">
          {text}
        </div>
      ) : (
        <Processing />
      )}
    </article>
  );
}

export default function ComparisonPanel({
  result,
  question,
  answers = {},
  scatter: partialScatter = null,
  subgraph: partialSubgraph = null,
  stages,
  error = "",
  onReset,
}: {
  result: ComparisonResult | null;
  question: string;
  answers?: PartialAnswers;
  scatter?: ScatterData | null;
  subgraph?: Subgraph | null;
  stages?: StageState;
  error?: string;
  onReset: () => void;
}) {
  const win = result ? winners(result) : new Set<MethodKey>();
  const winnerName = methods.find((m) => win.has(m.key))?.name.toLowerCase() ?? "";
  const heading = result?.question || question;
  const judging = stages?.judge === "running";
  const anyRunning = stages && Object.values(stages).some((s) => s !== "done");

  // Evidence may arrive (own stream event) before the final result.
  const scatter = result?.scatter ?? partialScatter;
  const subgraph = result?.subgraph ?? partialSubgraph;
  const hasScatter = Boolean(scatter && scatter.points?.length);
  const hasSubgraph = Boolean(subgraph && subgraph.nodes?.length);

  return (
    <div className="animate-reveal flex flex-col gap-24">
      {heading && (
        <section className="flex flex-col gap-8">
          <SectionLabel>Selected question</SectionLabel>
          <div className="surface-lavender flex items-center gap-6 p-8">
            <span className="gradient-purple flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-primary-foreground">
              <Quote size={20} />
            </span>
            <p className="text-xl font-semibold text-foreground">{heading}</p>
          </div>
          {stages && anyRunning && !result && <RunProgress stages={stages} />}
          {(error || result?.error) && (
            <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-6 text-sm text-destructive">
              Pipeline failed: {error || result?.error}
            </div>
          )}
        </section>
      )}

      <section className="flex flex-col gap-8">
        <header className="flex flex-col gap-2">
          <SectionLabel>Score cards</SectionLabel>
          <p className="text-sm text-muted-foreground">
            Overall performance of each method across key evaluation metrics.
          </p>
        </header>
        <div className="grid gap-8 lg:grid-cols-3">
          {methods.map((m) => (
            <ScoreCard
              key={m.key}
              method={m.key}
              isWinner={win.has(m.key)}
              result={result?.methods[m.key]}
              answer={answers[m.key]}
            />
          ))}
        </div>
      </section>

      {(hasScatter || hasSubgraph) && (
        <section className="flex flex-col gap-8">
          <header className="flex flex-col gap-2">
            <SectionLabel>Visual evidence</SectionLabel>
            <p className="text-sm text-muted-foreground">
              See how each method retrieved information to answer the question.
            </p>
          </header>
          <div className="grid gap-8 lg:grid-cols-2">
            {hasScatter && (
              <div className="surface-lavender flex flex-col gap-6 p-8">
                <div className="flex items-center gap-3">
                  <span className="gradient-purple h-3 w-3 rounded-full" />
                  <h3 className="text-base font-semibold text-foreground">
                    Vector — Embedding Space (PCA 2D)
                  </h3>
                </div>
                <VectorScatter data={scatter!} />
              </div>
            )}
            {hasSubgraph && (
              <div className="surface-lavender flex flex-col gap-6 p-8">
                <div className="flex items-center gap-3">
                  <span className="gradient-purple h-3 w-3 rounded-full" />
                  <h3 className="text-base font-semibold text-foreground">Graph — Knowledge Subgraph</h3>
                </div>
                <KgSubgraph subgraph={subgraph!} />
              </div>
            )}
          </div>
        </section>
      )}

      {judging && !result && (
        <section className="flex flex-col gap-8">
          <SectionLabel>Verdict</SectionLabel>
          <div className="surface-card p-8">
            <p className="text-center text-sm text-primary">
              <span className="animate-pulse">Evaluating all three methods…</span>
            </p>
          </div>
        </section>
      )}

      {result?.verdict && (
        <section className="flex flex-col gap-8">
          <SectionLabel>Verdict</SectionLabel>
          <div className="surface-card flex flex-col items-start gap-8 p-10 md:flex-row md:items-center">
            <span className="gradient-purple flex h-24 w-24 shrink-0 items-center justify-center rounded-full text-primary-foreground shadow-[var(--shadow-glow)]">
              <Trophy size={40} strokeWidth={1.6} />
            </span>
            <div className="flex flex-col gap-4">
              <h3 className="text-2xl font-semibold text-foreground">
                For this question, <span className="text-primary capitalize">{winnerName}</span>{" "}
                produced the most complete and reliable answer.
              </h3>
              <p className="text-base leading-relaxed text-muted-foreground">{result.verdict}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onReset}
            className="inline-flex w-fit items-center gap-2 rounded-full border border-primary bg-transparent px-7 py-3 text-sm font-semibold text-primary transition-colors duration-200 ease-out hover:bg-[#F5F0FF]"
          >
            Compare Another Question
            <ArrowRight size={16} />
          </button>
        </section>
      )}

      <section className="flex flex-col gap-10">
        <SectionLabel>Conclusion</SectionLabel>
        <h2 className="max-w-3xl text-3xl font-bold tracking-tight text-foreground md:text-4xl">
          No single retrieval method is universally best.
        </h2>
        <div className="grid gap-10 lg:grid-cols-3">
          {methods.map((m, idx) => (
            <div
              key={m.key}
              className={idx < methods.length - 1 ? "lg:border-r lg:border-border/30 lg:pr-10" : ""}
            >
              <article className="flex flex-col gap-4">
                <div className="flex items-start gap-4">
                  <MethodIcon method={m.key} size={48} />
                  <div className="flex flex-col gap-0.5">
                    <h3 className="text-lg font-semibold text-primary">{m.name}</h3>
                    <p className="text-sm text-muted-foreground">Key Takeaway</p>
                  </div>
                </div>
                <p className="text-[15px] leading-relaxed text-foreground/80">{m.takeaway}</p>
              </article>
            </div>
          ))}
        </div>
        <p className="max-w-3xl text-base leading-relaxed text-muted-foreground">
          No single retrieval method is universally best. The right choice depends on the type of
          question and the structure of your data.
        </p>
      </section>
    </div>
  );
}
